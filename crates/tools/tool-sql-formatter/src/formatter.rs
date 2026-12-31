use crate::case_convert::should_treat_as_keyword;
use crate::dialect::SqlDialect;
use crate::lexer::{tokenize, Token, TokenKind};
use crate::minifier::needs_space;
use crate::template::{AliasAlignment, CommaStyle, FormatTemplateConfig, KeywordCase};

/// Token wrapped with line-break metadata relative to the previous non-whitespace token.
#[derive(Debug, Clone)]
struct FmtToken {
    token: Token,
    /// True if there was at least one newline between the previous non-whitespace token and this one.
    preceded_by_newline: bool,
}

struct FormatCtx<'a> {
    config: &'a FormatTemplateConfig,
    dialect: SqlDialect,
    keyword_case: KeywordCase,
}

impl<'a> FormatCtx<'a> {
    fn indent(&self, level: usize) -> String {
        self.config.indent_unit.repeat(level)
    }

    fn format_keyword(&self, raw: &str) -> String {
        match self.keyword_case {
            KeywordCase::Upper => raw.to_ascii_uppercase(),
            KeywordCase::Lower => raw.to_ascii_lowercase(),
            KeywordCase::Preserve => raw.to_string(),
        }
    }

    fn format_token_text(
        &self,
        tok: &Token,
        prev_sig: Option<&Token>,
        next_sig: Option<&Token>,
        in_cast: bool,
    ) -> String {
        if tok.kind == TokenKind::Word
            && should_treat_as_keyword(tok, prev_sig, next_sig, self.dialect, in_cast)
        {
            self.format_keyword(&tok.text)
        } else {
            tok.text.clone()
        }
    }
}

/// Format one or more SQL statements according to the selected template, dialect, and keyword case.
pub fn format_sql_with_template(
    input: &str,
    dialect: SqlDialect,
    config: &FormatTemplateConfig,
    keyword_case: KeywordCase,
) -> String {
    if input.trim().is_empty() {
        return String::new();
    }

    let raw_tokens = tokenize(input);
    let mut fmt_tokens: Vec<FmtToken> = Vec::with_capacity(raw_tokens.len());
    let mut saw_newline = true;

    for tok in raw_tokens {
        if tok.kind == TokenKind::Whitespace {
            if tok.text.contains('\n') {
                saw_newline = true;
            }
            continue;
        }
        if !config.preserve_comments && tok.is_comment() {
            continue;
        }
        fmt_tokens.push(FmtToken {
            token: tok,
            preceded_by_newline: saw_newline,
        });
        saw_newline = false;
    }

    if fmt_tokens.is_empty() {
        return String::new();
    }

    let ctx = FormatCtx {
        config,
        dialect,
        keyword_case,
    };

    // Split top-level statements on `;` at paren depth 0
    struct StatementChunk<'a> {
        tokens: &'a [FmtToken],
        has_semicolon: bool,
        trailing_comments: Vec<&'a FmtToken>,
    }

    let mut chunks: Vec<StatementChunk> = Vec::new();
    let mut start = 0usize;
    let mut depth = 0usize;
    let mut i = 0usize;

    while i < fmt_tokens.len() {
        match fmt_tokens[i].token.kind {
            TokenKind::LParen => depth += 1,
            TokenKind::RParen => depth = depth.saturating_sub(1),
            TokenKind::Semicolon if depth == 0 => {
                let mut trailing = Vec::new();
                let mut j = i + 1;
                // Attach same-line trailing comment right after `;` to this statement
                while j < fmt_tokens.len()
                    && fmt_tokens[j].token.is_comment()
                    && !fmt_tokens[j].preceded_by_newline
                {
                    trailing.push(&fmt_tokens[j]);
                    j += 1;
                }
                chunks.push(StatementChunk {
                    tokens: &fmt_tokens[start..i],
                    has_semicolon: true,
                    trailing_comments: trailing,
                });
                start = j;
                i = j;
                continue;
            }
            _ => {}
        }
        i += 1;
    }

    if start < fmt_tokens.len() {
        chunks.push(StatementChunk {
            tokens: &fmt_tokens[start..],
            has_semicolon: false,
            trailing_comments: Vec::new(),
        });
    }

    let mut formatted_statements: Vec<String> = Vec::new();
    for chunk in chunks {
        let has_code = chunk.tokens.iter().any(|ft| !ft.token.is_comment());
        if !has_code && !chunk.has_semicolon {
            // Standalone trailing comments block
            let comment_block = chunk
                .tokens
                .iter()
                .map(|ft| ft.token.text.as_str())
                .collect::<Vec<_>>()
                .join("\n");
            if !comment_block.trim().is_empty() {
                formatted_statements.push(comment_block);
            }
            continue;
        }
        if !has_code && chunk.has_semicolon {
            // Empty `;` statement
            continue;
        }

        let mut stmt_str = format_statement(chunk.tokens, 0, &ctx);
        if chunk.has_semicolon {
            // If statement ends with a `--` line comment, put `;` before that comment
            stmt_str = append_semicolon_safely(&stmt_str);
        }
        for tc in chunk.trailing_comments {
            stmt_str.push(' ');
            stmt_str.push_str(&tc.token.text);
        }
        formatted_statements.push(stmt_str);
    }

    // Rule h: separate adjacent statements with `blank_lines_between_statements` blank lines (default: 1)
    let separator = format!("\n{}", "\n".repeat(config.blank_lines_between_statements));
    formatted_statements.join(&separator)
}

fn append_semicolon_safely(stmt: &str) -> String {
    if let Some(last_nl) = stmt.rfind('\n') {
        let last_line = &stmt[last_nl + 1..];
        if let Some(comment_pos) = find_line_comment_start(last_line) {
            let before = last_line[..comment_pos].trim_end();
            let comment = &last_line[comment_pos..];
            if !before.is_empty() {
                return format!("{}\n{}; {}", &stmt[..last_nl], before, comment);
            }
        }
    } else if let Some(comment_pos) = find_line_comment_start(stmt) {
        let before = stmt[..comment_pos].trim_end();
        let comment = &stmt[comment_pos..];
        if !before.is_empty() {
            return format!("{before}; {comment}");
        }
    }
    format!("{stmt};")
}

fn find_line_comment_start(line: &str) -> Option<usize> {
    let bytes = line.as_bytes();
    let mut i = 0;
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    while i < bytes.len() {
        let b = bytes[i];
        if in_single {
            if b == b'\\' {
                i += 2;
                continue;
            }
            if b == b'\'' {
                in_single = false;
            }
        } else if in_double {
            if b == b'\\' {
                i += 2;
                continue;
            }
            if b == b'"' {
                in_double = false;
            }
        } else if in_backtick {
            if b == b'`' {
                in_backtick = false;
            }
        } else if b == b'\'' {
            in_single = true;
        } else if b == b'"' {
            in_double = true;
        } else if b == b'`' {
            in_backtick = true;
        } else if b == b'-' && i + 1 < bytes.len() && bytes[i + 1] == b'-' {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn format_statement(tokens: &[FmtToken], indent_level: usize, ctx: &FormatCtx<'_>) -> String {
    let indent = ctx.indent(indent_level);
    let mut prefix_lines: Vec<String> = Vec::new();
    let mut idx = 0usize;

    // Preserve leading comments before the statement
    while idx < tokens.len() && tokens[idx].token.is_comment() {
        prefix_lines.push(format!("{indent}{}", tokens[idx].token.text));
        idx += 1;
    }

    let body = &tokens[idx..];
    if body.is_empty() {
        return prefix_lines.join("\n");
    }

    let formatted_body = format_statement_body(body, indent_level, ctx);

    if prefix_lines.is_empty() {
        formatted_body
    } else {
        format!("{}\n{}", prefix_lines.join("\n"), formatted_body)
    }
}

fn format_statement_body(tokens: &[FmtToken], indent_level: usize, ctx: &FormatCtx<'_>) -> String {
    // Check for top-level set operators (`UNION [ALL|DISTINCT]`, `INTERSECT`, `EXCEPT`, `MINUS`)
    if let Some((op_start, op_end)) = find_top_level_set_operator(tokens) {
        let left = format_statement(&tokens[..op_start], indent_level, ctx);
        let op_text = tokens[op_start..op_end]
            .iter()
            .filter(|ft| !ft.token.is_comment())
            .map(|ft| ctx.format_keyword(&ft.token.text))
            .collect::<Vec<_>>()
            .join(" ");
        let right = format_statement(&tokens[op_end..], indent_level, ctx);
        let indent = ctx.indent(indent_level);
        return format!("{left}\n{indent}{op_text}\n{right}");
    }

    let first = &tokens[0].token;
    let first_upper = first.upper();

    // 1. `WITH [RECURSIVE] cte AS (...), ... SELECT ...`
    if first_upper == "WITH" {
        return format_with_statement(tokens, indent_level, ctx);
    }

    // 2. `INSERT INTO / INSERT OVERWRITE [TABLE] ... [PARTITION (...)] SELECT / WITH / VALUES`
    if first_upper == "INSERT" {
        return format_insert_statement(tokens, indent_level, ctx);
    }

    // 3. `CREATE ...` (including `CREATE ... AS SELECT ...` and Hive/Spark DDL clauses)
    if first_upper == "CREATE" {
        return format_create_statement(tokens, indent_level, ctx);
    }

    // 4. `SELECT ...`
    if first_upper == "SELECT" {
        return format_select_query(tokens, indent_level, ctx);
    }

    // 5. `UPDATE ... SET ... WHERE ...`
    if first_upper == "UPDATE" {
        return format_update_statement(tokens, indent_level, ctx);
    }

    // 6. `DELETE FROM ... WHERE ...`
    if first_upper == "DELETE" {
        return format_delete_statement(tokens, indent_level, ctx);
    }

    // 7. Parenthesized query `(SELECT ...)`
    if first.kind == TokenKind::LParen {
        if let Some(close) = find_matching_rparen(tokens, 0) {
            if close == tokens.len() - 1 && is_subquery_tokens(&tokens[1..close]) {
                let indent = ctx.indent(indent_level);
                let inner = format_statement(&tokens[1..close], indent_level + 1, ctx);
                return format!("{indent}(\n{inner}\n{indent})");
            }
        }
    }

    // 8. Generic / utility / DDL statement (`SET`, `SHOW`, `ALTER`, `DROP`, `REFRESH`, `INVALIDATE METADATA`, etc.)
    let indent = ctx.indent(indent_level);
    let expr = format_inline_expr(tokens, indent_level, ctx);
    format!("{indent}{expr}")
}

fn format_with_statement(tokens: &[FmtToken], indent_level: usize, ctx: &FormatCtx<'_>) -> String {
    let indent = ctx.indent(indent_level);
    // Locate main query starter (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) at paren depth 0
    let mut depth = 0usize;
    let mut main_idx = None;
    for (i, ft) in tokens.iter().enumerate().skip(1) {
        match ft.token.kind {
            TokenKind::LParen => depth += 1,
            TokenKind::RParen => depth = depth.saturating_sub(1),
            TokenKind::Word
                if depth == 0
                    && (ft.token.is_word_ci("SELECT")
                        || ft.token.is_word_ci("INSERT")
                        || ft.token.is_word_ci("UPDATE")
                        || ft.token.is_word_ci("DELETE")) =>
            {
                main_idx = Some(i);
                break;
            }
            _ => {}
        }
    }

    let Some(main_start) = main_idx else {
        return format!("{indent}{}", format_inline_expr(tokens, indent_level, ctx));
    };

    // Determine if `WITH RECURSIVE`
    let mut cte_body_start = 1usize;
    let mut with_header = ctx.format_keyword(&tokens[0].token.text);
    if cte_body_start < main_start && tokens[cte_body_start].token.is_word_ci("RECURSIVE") {
        with_header.push(' ');
        with_header.push_str(&ctx.format_keyword(&tokens[cte_body_start].token.text));
        cte_body_start += 1;
    }

    let cte_slice = &tokens[cte_body_start..main_start];
    let cte_items = split_top_level_commas(cte_slice);

    let mut out = String::new();
    for (idx, item) in cte_items.iter().enumerate() {
        let formatted_cte = format_inline_expr(item, indent_level, ctx);
        if idx == 0 {
            out.push_str(&format!("{indent}{with_header} {formatted_cte}"));
        } else {
            out.push_str(&format!("\n{indent}{formatted_cte}"));
        }
        if idx + 1 < cte_items.len() {
            out.push(',');
        }
    }

    let main_formatted = format_statement(&tokens[main_start..], indent_level, ctx);
    format!("{out}\n{main_formatted}")
}

fn format_insert_statement(tokens: &[FmtToken], indent_level: usize, ctx: &FormatCtx<'_>) -> String {
    let indent = ctx.indent(indent_level);
    // Find `SELECT`, `WITH`, or `VALUES` at paren depth 0
    let mut depth = 0usize;
    let mut source_idx = None;
    for (i, ft) in tokens.iter().enumerate().skip(1) {
        match ft.token.kind {
            TokenKind::LParen => depth += 1,
            TokenKind::RParen => depth = depth.saturating_sub(1),
            TokenKind::Word
                if depth == 0
                    && (ft.token.is_word_ci("SELECT")
                        || ft.token.is_word_ci("WITH")
                        || ft.token.is_word_ci("VALUES")) =>
            {
                source_idx = Some(i);
                break;
            }
            _ => {}
        }
    }

    let Some(src_start) = source_idx else {
        return format!("{indent}{}", format_inline_expr(tokens, indent_level, ctx));
    };

    let header = format_inline_expr(&tokens[..src_start], indent_level, ctx);
    let src_tok = &tokens[src_start].token;
    if src_tok.is_word_ci("VALUES") {
        let values_expr = format_inline_expr(&tokens[src_start..], indent_level, ctx);
        format!("{indent}{header}\n{indent}{values_expr}")
    } else {
        let query_str = format_statement(&tokens[src_start..], indent_level, ctx);
        format!("{indent}{header}\n{query_str}")
    }
}

fn format_create_statement(tokens: &[FmtToken], indent_level: usize, ctx: &FormatCtx<'_>) -> String {
    let indent = ctx.indent(indent_level);
    // Check for `CREATE ... AS SELECT ...` or `CREATE ... AS WITH ...`
    let mut depth = 0usize;
    for i in 1..tokens.len() {
        match tokens[i].token.kind {
            TokenKind::LParen => depth += 1,
            TokenKind::RParen => depth = depth.saturating_sub(1),
            TokenKind::Word
                if depth == 0
                    && (tokens[i].token.is_word_ci("SELECT")
                        || tokens[i].token.is_word_ci("WITH")) =>
            {
                let header = format_inline_expr(&tokens[..i], indent_level, ctx);
                let query = format_statement(&tokens[i..], indent_level, ctx);
                return format!("{indent}{header}\n{query}");
            }
            _ => {}
        }
    }

    // Format Hive/Spark DDL table options onto new lines for readability
    let mut sections: Vec<(usize, usize)> = Vec::new();
    let mut sec_start = 0usize;
    depth = 0;
    for i in 1..tokens.len() {
        match tokens[i].token.kind {
            TokenKind::LParen => depth += 1,
            TokenKind::RParen => depth = depth.saturating_sub(1),
            TokenKind::Word if depth == 0 && is_ddl_clause_starter(tokens, i) => {
                sections.push((sec_start, i));
                sec_start = i;
            }
            _ => {}
        }
    }
    sections.push((sec_start, tokens.len()));

    let lines: Vec<String> = sections
        .into_iter()
        .map(|(s, e)| format!("{indent}{}", format_inline_expr(&tokens[s..e], indent_level, ctx)))
        .collect();
    lines.join("\n")
}

fn is_ddl_clause_starter(tokens: &[FmtToken], i: usize) -> bool {
    let w = tokens[i].token.upper();
    match w.as_str() {
        "PARTITIONED" | "CLUSTERED" | "SORTED" => {
            i + 1 < tokens.len() && tokens[i + 1].token.is_word_ci("BY")
        }
        "ROW" => i + 1 < tokens.len() && tokens[i + 1].token.is_word_ci("FORMAT"),
        "STORED" => i + 1 < tokens.len() && tokens[i + 1].token.is_word_ci("AS"),
        "LOCATION" | "TBLPROPERTIES" | "SERDEPROPERTIES" => true,
        _ => false,
    }
}

fn format_update_statement(tokens: &[FmtToken], indent_level: usize, ctx: &FormatCtx<'_>) -> String {
    let indent = ctx.indent(indent_level);
    let set_idx = find_top_level_fmt_word(tokens, "SET");
    let where_idx = find_top_level_fmt_word(tokens, "WHERE");

    let mut lines = Vec::new();
    let first_end = set_idx.or(where_idx).unwrap_or(tokens.len());
    lines.push(format!(
        "{indent}{}",
        format_inline_expr(&tokens[..first_end], indent_level, ctx)
    ));

    if let Some(si) = set_idx {
        let set_end = where_idx.unwrap_or(tokens.len());
        lines.push(format!(
            "{indent}{}",
            format_inline_expr(&tokens[si..set_end], indent_level, ctx)
        ));
    }

    if let Some(wi) = where_idx {
        let where_kw = ctx.format_keyword(&tokens[wi].token.text);
        lines.push(format_condition_clause(
            &where_kw,
            &tokens[wi + 1..],
            indent_level,
            ctx,
        ));
    }

    lines.join("\n")
}

fn format_delete_statement(tokens: &[FmtToken], indent_level: usize, ctx: &FormatCtx<'_>) -> String {
    let indent = ctx.indent(indent_level);
    let where_idx = find_top_level_fmt_word(tokens, "WHERE");
    let first_end = where_idx.unwrap_or(tokens.len());
    let mut lines = vec![format!(
        "{indent}{}",
        format_inline_expr(&tokens[..first_end], indent_level, ctx)
    )];

    if let Some(wi) = where_idx {
        let where_kw = ctx.format_keyword(&tokens[wi].token.text);
        lines.push(format_condition_clause(
            &where_kw,
            &tokens[wi + 1..],
            indent_level,
            ctx,
        ));
    }

    lines.join("\n")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SelectClauseKind {
    Select,
    From,
    LateralView,
    Join,
    Where,
    GroupBy,
    Having,
    Window,
    Qualify,
    OrderBy,
    DistributeBy,
    SortBy,
    ClusterBy,
    Limit,
    Offset,
    Fetch,
}

struct ParsedClause<'a> {
    kind: SelectClauseKind,
    kw_tokens: &'a [FmtToken],
    body: &'a [FmtToken],
}

fn format_select_query(tokens: &[FmtToken], indent_level: usize, ctx: &FormatCtx<'_>) -> String {
    let mut clauses: Vec<ParsedClause> = Vec::new();
    let mut depth = 0usize;
    let mut i = 0usize;

    let mut cur_kind: Option<SelectClauseKind> = None;
    let mut cur_kw_start = 0usize;
    let mut cur_kw_end = 0usize;

    while i < tokens.len() {
        let tok = &tokens[i].token;
        match tok.kind {
            TokenKind::LParen => {
                depth += 1;
                i += 1;
                continue;
            }
            TokenKind::RParen => {
                depth = depth.saturating_sub(1);
                i += 1;
                continue;
            }
            TokenKind::Word if depth == 0 => {
                let prev_is_dot = prev_sig_token(tokens, i).is_some_and(|t| t.kind == TokenKind::Dot);
                if !prev_is_dot {
                    if let Some((kind, kw_len)) = match_select_clause(tokens, i) {
                        if let Some(prev_kind) = cur_kind {
                            clauses.push(ParsedClause {
                                kind: prev_kind,
                                kw_tokens: &tokens[cur_kw_start..cur_kw_end],
                                body: &tokens[cur_kw_end..i],
                            });
                        }
                        cur_kind = Some(kind);
                        cur_kw_start = i;
                        cur_kw_end = i + kw_len;
                        i += kw_len;
                        continue;
                    }
                }
            }
            _ => {}
        }
        i += 1;
    }

    if let Some(prev_kind) = cur_kind {
        clauses.push(ParsedClause {
            kind: prev_kind,
            kw_tokens: &tokens[cur_kw_start..cur_kw_end],
            body: &tokens[cur_kw_end..],
        });
    }

    let mut rendered_clauses: Vec<String> = Vec::with_capacity(clauses.len());
    for clause in clauses {
        // Detach any standalone leading comments that belong to the NEXT clause?
        // Actually, comments at the end of `clause.body` that started on a new line stay right before the next clause,
        // which naturally renders them on their own line between clauses!
        let (clean_body, trailing_standalone_comments) = split_trailing_standalone_comments(clause.body);

        let kw_str = clause
            .kw_tokens
            .iter()
            .filter(|ft| !ft.token.is_comment())
            .map(|ft| ctx.format_keyword(&ft.token.text))
            .collect::<Vec<_>>()
            .join(" ");

        let rendered = match clause.kind {
            SelectClauseKind::Select => {
                format_select_clause(&kw_str, clean_body, indent_level, ctx)
            }
            SelectClauseKind::From => {
                format_from_clause(&kw_str, clean_body, indent_level, ctx)
            }
            SelectClauseKind::Join => {
                format_join_clause(&kw_str, clean_body, indent_level, ctx)
            }
            SelectClauseKind::Where | SelectClauseKind::Having => {
                format_condition_clause(&kw_str, clean_body, indent_level, ctx)
            }
            _ => {
                let indent = ctx.indent(indent_level);
                if clean_body.is_empty() {
                    format!("{indent}{kw_str}")
                } else {
                    let body_str = format_inline_expr(clean_body, indent_level, ctx);
                    format!("{indent}{kw_str} {body_str}")
                }
            }
        };

        rendered_clauses.push(rendered);

        if !trailing_standalone_comments.is_empty() {
            let indent = ctx.indent(indent_level);
            for c in trailing_standalone_comments {
                rendered_clauses.push(format!("{indent}{}", c.token.text));
            }
        }
    }

    if ctx.config.newline_before_major_clauses {
        rendered_clauses.join("\n")
    } else {
        rendered_clauses
            .into_iter()
            .map(|s| s.trim().to_string())
            .collect::<Vec<_>>()
            .join(" ")
    }
}

fn split_trailing_standalone_comments(body: &[FmtToken]) -> (&[FmtToken], &[FmtToken]) {
    let mut split = body.len();
    while split > 0 {
        let ft = &body[split - 1];
        if ft.token.is_comment() && ft.preceded_by_newline {
            split -= 1;
        } else {
            break;
        }
    }
    (&body[..split], &body[split..])
}

/// Format `SELECT` clause enforcing Rules b, f, g, i.
fn format_select_clause(
    kw_str: &str,
    body: &[FmtToken],
    indent_level: usize,
    ctx: &FormatCtx<'_>,
) -> String {
    let indent = ctx.indent(indent_level);
    let mut idx = 0usize;
    let mut header = kw_str.to_string();

    // Preserve optimizer hints `/*+ BROADCAST(t) */` or `DISTINCT` / `ALL` right after `SELECT`
    while idx < body.len() {
        let t = &body[idx].token;
        if t.kind == TokenKind::BlockComment && t.text.starts_with("/*+") {
            header.push(' ');
            header.push_str(&t.text);
            idx += 1;
        } else if t.is_word_ci("DISTINCT") || t.is_word_ci("ALL") {
            header.push(' ');
            header.push_str(&ctx.format_keyword(&t.text));
            idx += 1;
        } else {
            break;
        }
    }

    let items_slice = &body[idx..];
    if items_slice.is_empty() {
        return format!("{indent}{header}");
    }

    let raw_items = split_select_items(items_slice);
    let field_count = raw_items.len();

    // Check if inline is permitted: Rule b (<= 3 columns) AND no embedded line comments or subqueries
    let last_idx = raw_items.len().saturating_sub(1);
    let has_line_comment_or_multiline = raw_items.iter().enumerate().any(|(item_idx, item)| {
        let is_last = item_idx == last_idx;
        item.leading_comments.iter().any(|c| c.token.is_comment())
            || (!is_last
                && item
                    .trailing_comments
                    .iter()
                    .any(|c| c.token.kind == TokenKind::LineComment))
            || item.code.iter().any(|ft| ft.token.kind == TokenKind::LineComment)
            || contains_subquery(item.code)
    });

    // Rule b: <= 3 fields stay on the SAME line as SELECT
    if field_count <= ctx.config.select_inline_max_columns && !has_line_comment_or_multiline {
        let formatted_items: Vec<String> = raw_items
            .iter()
            .map(|item| {
                let mut s = format_inline_expr(item.code, indent_level, ctx);
                for tc in &item.trailing_comments {
                    s.push(' ');
                    s.push_str(&tc.token.text);
                }
                s
            })
            .collect();
        return format!("{indent}{header} {}", formatted_items.join(", "));
    }

    // Rule b (> 3 fields): SELECT on its own line, each field indented on its own line
    let item_indent = ctx.indent(indent_level + 1);

    struct RenderedSelectItem {
        leading_comments: Vec<String>,
        expr: String,
        as_kw: Option<String>,
        alias: Option<String>,
        trailing_comments: Vec<String>,
    }

    let mut rendered_items: Vec<RenderedSelectItem> = Vec::with_capacity(raw_items.len());
    for item in raw_items {
        let leading_comments: Vec<String> = item
            .leading_comments
            .into_iter()
            .map(|c| c.token.text.clone())
            .collect();
        let trailing_comments: Vec<String> = item
            .trailing_comments
            .into_iter()
            .map(|c| c.token.text.clone())
            .collect();

        if let Some((expr_slice, as_tok, alias_slice)) = split_top_level_as_alias(item.code) {
            let expr = format_inline_expr(expr_slice, indent_level + 1, ctx);
            let as_kw = ctx.format_keyword(&as_tok.token.text);
            let alias = format_inline_expr(alias_slice, indent_level + 1, ctx);
            rendered_items.push(RenderedSelectItem {
                leading_comments,
                expr,
                as_kw: Some(as_kw),
                alias: Some(alias),
                trailing_comments,
            });
        } else {
            let expr = format_inline_expr(item.code, indent_level + 1, ctx);
            rendered_items.push(RenderedSelectItem {
                leading_comments,
                expr,
                as_kw: None,
                alias: None,
                trailing_comments,
            });
        }
    }

    // Rule f: compute Tab-stop alignment column for `AS` aliases across all items (including
    // complex window/CASE expressions and multi-line scalar subqueries).
    let tab_width = ctx.config.tab_width.max(1);
    let max_width_cap = ctx.config.alias_align_max_width;

    let item_last_line_col = |idx: usize, expr: &str| -> usize {
        if let Some(last_nl) = expr.rfind('\n') {
            visual_col(&expr[last_nl + 1..], tab_width)
        } else {
            let leading_comma_prefix =
                if ctx.config.comma_style == CommaStyle::Leading && idx > 0 {
                    ", "
                } else {
                    ""
                };
            let prefix = format!("{item_indent}{leading_comma_prefix}{expr}");
            visual_col(&prefix, tab_width)
        }
    };

    let max_col = rendered_items
        .iter()
        .enumerate()
        .filter(|(_, it)| it.as_kw.is_some())
        .map(|(idx, it)| item_last_line_col(idx, &it.expr))
        .filter(|&col| max_width_cap.is_none_or(|cap| col <= cap))
        .max()
        .unwrap_or(0);

    let target_col = ((max_col / tab_width) + 1) * tab_width;

    let mut lines = Vec::with_capacity(rendered_items.len() + 1);
    lines.push(format!("{indent}{header}"));

    let total = rendered_items.len();
    for (idx, item) in rendered_items.into_iter().enumerate() {
        for lc in item.leading_comments {
            lines.push(format!("{item_indent}{lc}"));
        }

        let is_last = idx + 1 == total;
        let mut line = String::new();
        line.push_str(&item_indent);

        if ctx.config.comma_style == CommaStyle::Leading && idx > 0 {
            line.push_str(", ");
        }

        if let (Some(as_kw), Some(alias)) = (item.as_kw, item.alias) {
            let col = item_last_line_col(idx, &item.expr);
            let within_cap = max_width_cap.is_none_or(|cap| col <= cap);
            let sep = match ctx.config.alias_alignment {
                AliasAlignment::Tab => {
                    if within_cap && target_col > col {
                        let needed_tabs = (target_col - col).div_ceil(tab_width);
                        "\t".repeat(needed_tabs.max(1))
                    } else {
                        "\t".to_string()
                    }
                }
                AliasAlignment::Space => {
                    if within_cap && max_col >= col {
                        " ".repeat(max_col - col + 1)
                    } else {
                        " ".to_string()
                    }
                }
                AliasAlignment::None => " ".to_string(),
            };
            line.push_str(&item.expr);
            line.push_str(&sep);
            line.push_str(&as_kw);
            line.push(' ');
            line.push_str(&alias);
        } else {
            line.push_str(&item.expr);
        }

        // Rule g: trailing comma right after field/alias (before trailing comment)
        if ctx.config.comma_style == CommaStyle::Trailing && !is_last {
            line.push(',');
        }

        for tc in item.trailing_comments {
            line.push(' ');
            line.push_str(&tc);
        }

        lines.push(line);
    }

    lines.join("\n")
}

struct SelectItemSlice<'a> {
    leading_comments: Vec<&'a FmtToken>,
    code: &'a [FmtToken],
    trailing_comments: Vec<&'a FmtToken>,
}

fn split_select_items(tokens: &[FmtToken]) -> Vec<SelectItemSlice<'_>> {
    let mut items = Vec::new();
    let mut depth = 0usize;
    let mut start = 0usize;
    let mut i = 0usize;

    while i < tokens.len() {
        match tokens[i].token.kind {
            TokenKind::LParen => depth += 1,
            TokenKind::RParen => depth = depth.saturating_sub(1),
            TokenKind::Comma if depth == 0 => {
                // Attach any same-line comment right after `,` to this item!
                let mut trailing = Vec::new();
                let mut next_start = i + 1;
                while next_start < tokens.len()
                    && tokens[next_start].token.is_comment()
                    && !tokens[next_start].preceded_by_newline
                {
                    trailing.push(&tokens[next_start]);
                    next_start += 1;
                }
                items.push(build_select_item(&tokens[start..i], trailing));
                start = next_start;
                i = next_start;
                continue;
            }
            _ => {}
        }
        i += 1;
    }

    if start < tokens.len() {
        items.push(build_select_item(&tokens[start..], Vec::new()));
    }

    items
        .into_iter()
        .filter(|it| !it.code.is_empty() || !it.leading_comments.is_empty() || !it.trailing_comments.is_empty())
        .collect()
}

fn build_select_item<'a>(
    raw: &'a [FmtToken],
    mut after_comma_comments: Vec<&'a FmtToken>,
) -> SelectItemSlice<'a> {
    let mut lead = 0usize;
    let mut leading_comments = Vec::new();
    while lead < raw.len() && raw[lead].token.is_comment() {
        leading_comments.push(&raw[lead]);
        lead += 1;
    }

    let mut end = raw.len();
    let mut trailing_before_comma = Vec::new();
    while end > lead && raw[end - 1].token.is_comment() {
        trailing_before_comma.push(&raw[end - 1]);
        end -= 1;
    }
    trailing_before_comma.reverse();
    trailing_before_comma.append(&mut after_comma_comments);

    SelectItemSlice {
        leading_comments,
        code: &raw[lead..end],
        trailing_comments: trailing_before_comma,
    }
}

/// Detect top-level `AS <alias>` at the end of a SELECT item (ignoring `AS` inside parens like `CAST(x AS INT)`).
fn split_top_level_as_alias(
    code: &[FmtToken],
) -> Option<(&[FmtToken], &FmtToken, &[FmtToken])> {
    let mut depth = 0usize;
    let mut case_depth = 0usize;
    let mut last_as_idx = None;

    for (i, ft) in code.iter().enumerate() {
        match ft.token.kind {
            TokenKind::LParen => depth += 1,
            TokenKind::RParen => depth = depth.saturating_sub(1),
            TokenKind::Word if depth == 0 => {
                if ft.token.is_word_ci("CASE") {
                    case_depth += 1;
                } else if ft.token.is_word_ci("END") {
                    case_depth = case_depth.saturating_sub(1);
                } else if case_depth == 0 && ft.token.is_word_ci("AS") {
                    last_as_idx = Some(i);
                }
            }
            _ => {}
        }
    }

    let as_idx = last_as_idx?;
    if as_idx == 0 || as_idx + 1 >= code.len() {
        return None;
    }
    Some((&code[..as_idx], &code[as_idx], &code[as_idx + 1..]))
}

/// Rule c: `FROM` and table name stay on the same line.
fn format_from_clause(
    kw_str: &str,
    body: &[FmtToken],
    indent_level: usize,
    ctx: &FormatCtx<'_>,
) -> String {
    let indent = ctx.indent(indent_level);
    if body.is_empty() {
        return format!("{indent}{kw_str}");
    }
    if ctx.config.from_inline_table {
        let body_str = format_inline_expr(body, indent_level, ctx);
        format!("{indent}{kw_str} {body_str}")
    } else {
        let item_indent = ctx.indent(indent_level + 1);
        let body_str = format_inline_expr(body, indent_level + 1, ctx);
        format!("{indent}{kw_str}\n{item_indent}{body_str}")
    }
}

/// Format `JOIN` clause; if `ON` has >= 3 conditions, wrap extra `AND`/`OR` conditions neatly.
fn format_join_clause(
    kw_str: &str,
    body: &[FmtToken],
    indent_level: usize,
    ctx: &FormatCtx<'_>,
) -> String {
    let indent = ctx.indent(indent_level);
    if body.is_empty() {
        return format!("{indent}{kw_str}");
    }

    if let Some(on_idx) = find_top_level_fmt_word(body, "ON") {
        let table_part = format_inline_expr(&body[..on_idx], indent_level, ctx);
        let on_kw = ctx.format_keyword(&body[on_idx].token.text);
        let conds = split_top_level_conditions(&body[on_idx + 1..]);
        if conds.len() <= ctx.config.where_inline_max_conditions
            && !body[on_idx + 1..].iter().any(|ft| ft.token.kind == TokenKind::LineComment)
        {
            let cond_str = format_inline_expr(&body[on_idx + 1..], indent_level, ctx);
            return format!("{indent}{kw_str} {table_part} {on_kw} {cond_str}");
        }
        let cond_indent = ctx.indent(indent_level + 1);
        let mut lines = Vec::new();
        for (idx, cond) in conds.iter().enumerate() {
            let expr = format_inline_expr(
                cond.tokens,
                if idx == 0 { indent_level } else { indent_level + 1 },
                ctx,
            );
            if idx == 0 {
                lines.push(format!("{indent}{kw_str} {table_part} {on_kw} {expr}"));
            } else {
                let op = ctx.format_keyword(cond.connector.unwrap_or("AND"));
                lines.push(format!("{cond_indent}{op} {expr}"));
            }
        }
        return lines.join("\n");
    }

    let body_str = format_inline_expr(body, indent_level, ctx);
    format!("{indent}{kw_str} {body_str}")
}

/// Rule d: `WHERE` / `HAVING` conditions formatting.
/// - <= 2 conditions: all on the same line as `WHERE`.
/// - >= 3 conditions: first condition on `WHERE` line, each remaining condition on its own indented line.
fn format_condition_clause(
    kw_str: &str,
    body: &[FmtToken],
    indent_level: usize,
    ctx: &FormatCtx<'_>,
) -> String {
    let indent = ctx.indent(indent_level);
    if body.is_empty() {
        return format!("{indent}{kw_str}");
    }

    let conds = split_top_level_conditions(body);
    let has_line_comment_between = conds.len() > 1
        && (conds[..conds.len() - 1]
            .iter()
            .any(|c| c.tokens.iter().any(|ft| ft.token.kind == TokenKind::LineComment))
            || conds[1..]
                .iter()
                .any(|c| c.tokens.first().is_some_and(|ft| ft.token.kind == TokenKind::LineComment)));

    if conds.len() <= ctx.config.where_inline_max_conditions && !has_line_comment_between {
        let expr = format_inline_expr(body, indent_level, ctx);
        return format!("{indent}{kw_str} {expr}");
    }

    let cond_indent = ctx.indent(indent_level + 1);
    let mut lines = Vec::with_capacity(conds.len());

    for (idx, cond) in conds.iter().enumerate() {
        let (lead_comments, clean_toks) = split_leading_comments(cond.tokens);
        if idx == 0 && ctx.config.where_first_condition_inline {
            for lc in lead_comments {
                lines.push(format!("{indent}{}", lc.token.text));
            }
            let expr = format_inline_expr(clean_toks, indent_level, ctx);
            lines.push(format!("{indent}{kw_str} {expr}"));
        } else if idx == 0 {
            lines.push(format!("{indent}{kw_str}"));
            for lc in lead_comments {
                lines.push(format!("{cond_indent}{}", lc.token.text));
            }
            let expr = format_inline_expr(clean_toks, indent_level + 1, ctx);
            lines.push(format!("{cond_indent}{expr}"));
        } else {
            for lc in lead_comments {
                lines.push(format!("{cond_indent}{}", lc.token.text));
            }
            let op = ctx.format_keyword(cond.connector.unwrap_or("AND"));
            let expr = format_inline_expr(clean_toks, indent_level + 1, ctx);
            lines.push(format!("{cond_indent}{op} {expr}"));
        }
    }

    lines.join("\n")
}

fn split_leading_comments(tokens: &[FmtToken]) -> (&[FmtToken], &[FmtToken]) {
    let mut idx = 0usize;
    while idx < tokens.len() && tokens[idx].token.is_comment() {
        idx += 1;
    }
    (&tokens[..idx], &tokens[idx..])
}

struct ConditionItem<'a> {
    connector: Option<&'a str>,
    tokens: &'a [FmtToken],
}

/// Split conditions by top-level `AND` / `OR`, properly ignoring `AND` inside `BETWEEN a AND b`
/// and ignoring `AND`/`OR` inside parentheses or `CASE ... END`.
fn split_top_level_conditions(tokens: &[FmtToken]) -> Vec<ConditionItem<'_>> {
    let mut result = Vec::new();
    let mut depth = 0usize;
    let mut case_depth = 0usize;
    let mut expect_between_and = false;

    let mut current_start = 0usize;
    let mut current_connector: Option<&str> = None;

    for (i, ft) in tokens.iter().enumerate() {
        let tok = &ft.token;
        match tok.kind {
            TokenKind::LParen => depth += 1,
            TokenKind::RParen => depth = depth.saturating_sub(1),
            TokenKind::Word if depth == 0 => {
                if tok.is_word_ci("CASE") {
                    case_depth += 1;
                } else if tok.is_word_ci("END") {
                    case_depth = case_depth.saturating_sub(1);
                } else if case_depth == 0 {
                    if tok.is_word_ci("BETWEEN") {
                        expect_between_and = true;
                    } else if tok.is_word_ci("AND") {
                        if expect_between_and {
                            // Consumes the `AND` of `BETWEEN x AND y` — stays in the same condition!
                            expect_between_and = false;
                        } else {
                            result.push(ConditionItem {
                                connector: current_connector,
                                tokens: &tokens[current_start..i],
                            });
                            current_connector = Some(&tok.text);
                            current_start = i + 1;
                        }
                    } else if tok.is_word_ci("OR") {
                        expect_between_and = false;
                        result.push(ConditionItem {
                            connector: current_connector,
                            tokens: &tokens[current_start..i],
                        });
                        current_connector = Some(&tok.text);
                        current_start = i + 1;
                    }
                }
            }
            _ => {}
        }
    }

    if current_start <= tokens.len() {
        let tail = &tokens[current_start..];
        if !tail.is_empty() || result.is_empty() {
            result.push(ConditionItem {
                connector: current_connector,
                tokens: tail,
            });
        }
    }

    result
}

/// Format an expression token slice, recursively indenting any embedded subqueries `(SELECT ...)` / `(WITH ...)`.
fn format_inline_expr(tokens: &[FmtToken], base_indent: usize, ctx: &FormatCtx<'_>) -> String {
    if tokens.is_empty() {
        return String::new();
    }

    let mut out = String::new();
    let mut prev_emitted: Option<&Token> = None;
    let mut prev_sig: Option<&Token> = None;
    let mut cast_depths: Vec<usize> = Vec::new();
    let mut paren_depth: usize = 0;

    let mut i = 0usize;
    while i < tokens.len() {
        let ft = &tokens[i];
        let tok = &ft.token;
        let next_sig = next_sig_token(tokens, i);

        // Handle parenthesized subquery `(SELECT ...)` / `(WITH ...)`
        if tok.kind == TokenKind::LParen && ctx.config.indent_subqueries {
            if let Some(close) = find_matching_rparen(tokens, i) {
                let inner = &tokens[i + 1..close];
                if is_subquery_tokens(inner) {
                    if let Some(p) = prev_emitted {
                        if p.kind == TokenKind::LineComment {
                            out.push('\n');
                            out.push_str(&ctx.indent(base_indent));
                        } else if needs_space(p, tok, prev_sig, next_sig) {
                            out.push(' ');
                        }
                    }
                    let inner_formatted = format_statement(inner, base_indent + 1, ctx);
                    let close_indent = ctx.indent(base_indent);
                    out.push_str("(\n");
                    out.push_str(&inner_formatted);
                    out.push('\n');
                    out.push_str(&close_indent);
                    out.push(')');
                    prev_emitted = Some(&tokens[close].token);
                    prev_sig = Some(&tokens[close].token);
                    i = close + 1;
                    continue;
                }
            }
        }

        // Spacing between previous token and current token
        if let Some(p) = prev_emitted {
            if p.kind == TokenKind::LineComment
                || (tok.is_comment() && ft.preceded_by_newline)
            {
                out.push('\n');
                out.push_str(&ctx.indent(base_indent));
            } else if needs_space(p, tok, prev_sig, next_sig) {
                out.push(' ');
            }
        }

        // Track CAST(...) paren depth so type keywords inside CAST get proper casing
        if tok.kind == TokenKind::LParen {
            paren_depth += 1;
            if prev_sig.is_some_and(|p| p.is_word_ci("CAST")) {
                cast_depths.push(paren_depth);
            }
        } else if tok.kind == TokenKind::RParen {
            if cast_depths.last().copied() == Some(paren_depth) {
                cast_depths.pop();
            }
            paren_depth = paren_depth.saturating_sub(1);
        }

        let formatted = ctx.format_token_text(tok, prev_sig, next_sig, !cast_depths.is_empty());
        out.push_str(&formatted);

        prev_emitted = Some(tok);
        if !tok.is_comment() {
            prev_sig = Some(tok);
        }
        i += 1;
    }

    out
}

fn contains_subquery(tokens: &[FmtToken]) -> bool {
    for (i, ft) in tokens.iter().enumerate() {
        if ft.token.kind == TokenKind::LParen {
            if let Some(close) = find_matching_rparen(tokens, i) {
                if is_subquery_tokens(&tokens[i + 1..close]) {
                    return true;
                }
            }
        }
    }
    false
}

fn is_subquery_tokens(inner: &[FmtToken]) -> bool {
    for ft in inner {
        if ft.token.is_comment() {
            continue;
        }
        if ft.token.kind == TokenKind::Word {
            return ft.token.is_word_ci("SELECT") || ft.token.is_word_ci("WITH");
        }
        if ft.token.kind == TokenKind::LParen {
            // Nested parenthesized subquery like `((SELECT 1) UNION (SELECT 2))`
            continue;
        }
        return false;
    }
    false
}

fn find_matching_rparen(tokens: &[FmtToken], lparen_idx: usize) -> Option<usize> {
    let mut depth = 0usize;
    for (i, ft) in tokens.iter().enumerate().skip(lparen_idx) {
        match ft.token.kind {
            TokenKind::LParen => depth += 1,
            TokenKind::RParen => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return Some(i);
                }
            }
            _ => {}
        }
    }
    None
}

fn find_top_level_set_operator(tokens: &[FmtToken]) -> Option<(usize, usize)> {
    let mut depth = 0usize;
    for (i, ft) in tokens.iter().enumerate() {
        match ft.token.kind {
            TokenKind::LParen => depth += 1,
            TokenKind::RParen => depth = depth.saturating_sub(1),
            TokenKind::Word
                if depth == 0
                    && (ft.token.is_word_ci("UNION")
                        || ft.token.is_word_ci("INTERSECT")
                        || ft.token.is_word_ci("EXCEPT")
                        || ft.token.is_word_ci("MINUS")) =>
            {
                let mut end = i + 1;
                if end < tokens.len()
                    && (tokens[end].token.is_word_ci("ALL")
                        || tokens[end].token.is_word_ci("DISTINCT"))
                {
                    end += 1;
                }
                if i > 0 && end < tokens.len() {
                    return Some((i, end));
                }
            }
            _ => {}
        }
    }
    None
}

fn find_top_level_fmt_word(tokens: &[FmtToken], target_upper: &str) -> Option<usize> {
    let mut depth = 0usize;
    for (i, ft) in tokens.iter().enumerate() {
        match ft.token.kind {
            TokenKind::LParen => depth += 1,
            TokenKind::RParen => depth = depth.saturating_sub(1),
            TokenKind::Word if depth == 0 && ft.token.is_word_ci(target_upper) => return Some(i),
            _ => {}
        }
    }
    None
}

fn split_top_level_commas(tokens: &[FmtToken]) -> Vec<&[FmtToken]> {
    let mut parts = Vec::new();
    let mut depth = 0usize;
    let mut start = 0usize;
    for (i, ft) in tokens.iter().enumerate() {
        match ft.token.kind {
            TokenKind::LParen => depth += 1,
            TokenKind::RParen => depth = depth.saturating_sub(1),
            TokenKind::Comma if depth == 0 => {
                parts.push(&tokens[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    if start < tokens.len() {
        parts.push(&tokens[start..]);
    }
    parts
}

fn match_select_clause(tokens: &[FmtToken], i: usize) -> Option<(SelectClauseKind, usize)> {
    let w = tokens[i].token.upper();
    match w.as_str() {
        "SELECT" if i == 0 => Some((SelectClauseKind::Select, 1)),
        "FROM" => Some((SelectClauseKind::From, 1)),
        "LATERAL" => {
            if i + 1 < tokens.len() && tokens[i + 1].token.is_word_ci("VIEW") {
                let len = if i + 2 < tokens.len() && tokens[i + 2].token.is_word_ci("OUTER") {
                    3
                } else {
                    2
                };
                Some((SelectClauseKind::LateralView, len))
            } else {
                None
            }
        }
        "JOIN" | "STRAIGHT_JOIN" => Some((SelectClauseKind::Join, 1)),
        "INNER" | "CROSS" | "SEMI" | "ANTI" => {
            if i + 1 < tokens.len() && tokens[i + 1].token.is_word_ci("JOIN") {
                Some((SelectClauseKind::Join, 2))
            } else {
                None
            }
        }
        "LEFT" | "RIGHT" | "FULL" => {
            if i + 1 < tokens.len() && tokens[i + 1].token.is_word_ci("JOIN") {
                Some((SelectClauseKind::Join, 2))
            } else if i + 2 < tokens.len()
                && (tokens[i + 1].token.is_word_ci("OUTER")
                    || tokens[i + 1].token.is_word_ci("SEMI")
                    || tokens[i + 1].token.is_word_ci("ANTI"))
                && tokens[i + 2].token.is_word_ci("JOIN")
            {
                Some((SelectClauseKind::Join, 3))
            } else {
                None
            }
        }
        "NATURAL" => {
            if i + 1 < tokens.len() && tokens[i + 1].token.is_word_ci("JOIN") {
                Some((SelectClauseKind::Join, 2))
            } else if i + 2 < tokens.len()
                && (tokens[i + 1].token.is_word_ci("LEFT")
                    || tokens[i + 1].token.is_word_ci("RIGHT")
                    || tokens[i + 1].token.is_word_ci("FULL")
                    || tokens[i + 1].token.is_word_ci("INNER"))
                && tokens[i + 2].token.is_word_ci("JOIN")
            {
                Some((SelectClauseKind::Join, 3))
            } else if i + 3 < tokens.len()
                && tokens[i + 2].token.is_word_ci("OUTER")
                && tokens[i + 3].token.is_word_ci("JOIN")
            {
                Some((SelectClauseKind::Join, 4))
            } else {
                None
            }
        }
        "WHERE" => Some((SelectClauseKind::Where, 1)),
        "GROUP" if i + 1 < tokens.len() && tokens[i + 1].token.is_word_ci("BY") => {
            Some((SelectClauseKind::GroupBy, 2))
        }
        "HAVING" => Some((SelectClauseKind::Having, 1)),
        "WINDOW" => Some((SelectClauseKind::Window, 1)),
        "QUALIFY" => Some((SelectClauseKind::Qualify, 1)),
        "ORDER" if i + 1 < tokens.len() && tokens[i + 1].token.is_word_ci("BY") => {
            Some((SelectClauseKind::OrderBy, 2))
        }
        "DISTRIBUTE" if i + 1 < tokens.len() && tokens[i + 1].token.is_word_ci("BY") => {
            Some((SelectClauseKind::DistributeBy, 2))
        }
        "SORT" if i + 1 < tokens.len() && tokens[i + 1].token.is_word_ci("BY") => {
            Some((SelectClauseKind::SortBy, 2))
        }
        "CLUSTER" if i + 1 < tokens.len() && tokens[i + 1].token.is_word_ci("BY") => {
            Some((SelectClauseKind::ClusterBy, 2))
        }
        "LIMIT" => Some((SelectClauseKind::Limit, 1)),
        "OFFSET" => Some((SelectClauseKind::Offset, 1)),
        "FETCH" => Some((SelectClauseKind::Fetch, 1)),
        _ => None,
    }
}

fn prev_sig_token(tokens: &[FmtToken], idx: usize) -> Option<&Token> {
    let mut j = idx;
    while j > 0 {
        j -= 1;
        if !tokens[j].token.is_comment() {
            return Some(&tokens[j].token);
        }
    }
    None
}

fn next_sig_token(tokens: &[FmtToken], idx: usize) -> Option<&Token> {
    for ft in tokens.iter().skip(idx + 1) {
        if !ft.token.is_comment() {
            return Some(&ft.token);
        }
    }
    None
}

/// Visual column from column 0, expanding `\t` to the next `tab_width` stop
/// and counting CJK / fullwidth characters as width 2.
fn visual_col(s: &str, tab_width: usize) -> usize {
    let mut col = 0usize;
    for ch in s.chars() {
        if ch == '\t' {
            col = ((col / tab_width) + 1) * tab_width;
        } else {
            col += char_display_width(ch);
        }
    }
    col
}

fn char_display_width(c: char) -> usize {
    if c.is_ascii() {
        1
    } else if ('\u{1100}'..='\u{115F}').contains(&c)
        || ('\u{2E80}'..='\u{A4CF}').contains(&c)
        || ('\u{AC00}'..='\u{D7A3}').contains(&c)
        || ('\u{F900}'..='\u{FAFF}').contains(&c)
        || ('\u{FE10}'..='\u{FE6F}').contains(&c)
        || ('\u{FF00}'..='\u{FF60}').contains(&c)
        || ('\u{20000}'..='\u{2FFFD}').contains(&c)
    {
        2
    } else {
        1
    }
}
