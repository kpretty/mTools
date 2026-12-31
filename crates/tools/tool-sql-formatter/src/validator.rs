use crate::dialect::SqlDialect;
use crate::lexer::{tokenize, Token, TokenKind};
use serde::Serialize;
use sqlparser::dialect::{DatabricksDialect, Dialect, GenericDialect, HiveDialect};
use sqlparser::parser::{Parser, ParserError};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlSyntaxError {
    pub code: String,
    pub message: String,
    pub line: usize,
    pub column: usize,
}

/// Production-grade SQL syntax validator powered by Apache DataFusion `sqlparser`.
///
/// Pipeline:
/// 1. Fast lexical & bracket balance pre-check (exact opening line/column in Chinese).
/// 2. Split into top-level `;`-separated statements (preserving exact line/column coordinates).
/// 3. Span-preserving substitution for unquoted `${var}` / `${hivevar:...}` placeholders.
/// 4. Recognize warehouse utility statements (`INVALIDATE METADATA`, `COMPUTE STATS`, `REFRESH`,
///    `MSCK REPAIR TABLE`, dotted `SET hive.foo=bar`) without false positives.
/// 5. Parse each statement using `sqlparser` with dialect-appropriate grammar (`HiveDialect`,
///    `DatabricksDialect`, `GenericDialect`) and translate parser errors with exact line/column.
pub fn validate_sql(input: &str, dialect: SqlDialect) -> Vec<SqlSyntaxError> {
    if input.trim().is_empty() {
        return Vec::new();
    }

    let tokens = tokenize(input);
    let mut errors = Vec::new();

    // 1. Lexical error check (exact opening line & column)
    for tok in &tokens {
        match tok.kind {
            TokenKind::UnterminatedSingleString => errors.push(SqlSyntaxError {
                code: "UNTERMINATED_STRING".to_string(),
                message: "单引号字符串未闭合".to_string(),
                line: tok.line,
                column: tok.column,
            }),
            TokenKind::UnterminatedDoubleString => errors.push(SqlSyntaxError {
                code: "UNTERMINATED_STRING".to_string(),
                message: "双引号字符串/标识符未闭合".to_string(),
                line: tok.line,
                column: tok.column,
            }),
            TokenKind::UnterminatedBacktick => errors.push(SqlSyntaxError {
                code: "UNTERMINATED_BACKTICK".to_string(),
                message: "反引号标识符未闭合".to_string(),
                line: tok.line,
                column: tok.column,
            }),
            TokenKind::UnterminatedBlockComment => errors.push(SqlSyntaxError {
                code: "UNTERMINATED_COMMENT".to_string(),
                message: "多行注释 /* ... */ 未闭合".to_string(),
                line: tok.line,
                column: tok.column,
            }),
            TokenKind::UnterminatedTemplateVar => errors.push(SqlSyntaxError {
                code: "UNTERMINATED_VAR".to_string(),
                message: "变量占位符 ${...} 缺少闭合花括号 }".to_string(),
                line: tok.line,
                column: tok.column,
            }),
            _ => {}
        }
    }
    if !errors.is_empty() {
        return errors;
    }

    // 2. Parenthesis & bracket balance check (gives opening line/column for unclosed parens)
    let sig: Vec<&Token> = tokens.iter().filter(|t| !t.is_trivia()).collect();
    if sig.is_empty() {
        return Vec::new();
    }

    let mut paren_stack: Vec<&Token> = Vec::new();
    let mut bracket_stack: Vec<&Token> = Vec::new();
    for tok in &sig {
        match tok.kind {
            TokenKind::LParen => paren_stack.push(tok),
            TokenKind::RParen => {
                if paren_stack.pop().is_none() {
                    errors.push(SqlSyntaxError {
                        code: "UNMATCHED_RPAREN".to_string(),
                        message: "多余的右括号 )，缺少匹配的左括号 (".to_string(),
                        line: tok.line,
                        column: tok.column,
                    });
                }
            }
            TokenKind::LBracket => bracket_stack.push(tok),
            TokenKind::RBracket => {
                if bracket_stack.pop().is_none() {
                    errors.push(SqlSyntaxError {
                        code: "UNMATCHED_RBRACKET".to_string(),
                        message: "多余的右方括号 ]，缺少匹配的左方括号 [".to_string(),
                        line: tok.line,
                        column: tok.column,
                    });
                }
            }
            _ => {}
        }
    }
    for unclosed in paren_stack {
        errors.push(SqlSyntaxError {
            code: "UNCLOSED_PAREN".to_string(),
            message: "左括号 ( 未闭合，缺少匹配的右括号 )".to_string(),
            line: unclosed.line,
            column: unclosed.column,
        });
    }
    for unclosed in bracket_stack {
        errors.push(SqlSyntaxError {
            code: "UNCLOSED_BRACKET".to_string(),
            message: "左方括号 [ 未闭合，缺少匹配的右方括号 ]".to_string(),
            line: unclosed.line,
            column: unclosed.column,
        });
    }
    if !errors.is_empty() {
        errors.sort_by_key(|e| (e.line, e.column));
        return errors;
    }

    // 3. Preprocess unquoted `${...}` template variables with exact byte/line/col preservation
    let sanitized = sanitize_template_vars(input, &tokens);

    // 4. Split top-level statements by `;` and run fast pre-checks (CASE balance, duplicate SELECT, trailing comma)
    let stmt_ranges = split_statement_byte_ranges(&tokens, input.len());
    let mut has_utility_stmt = false;
    for (_, _, sig_tokens) in &stmt_ranges {
        if sig_tokens.is_empty() {
            continue;
        }
        validate_case_balance(sig_tokens, &mut errors);
        validate_select_guards(sig_tokens, &mut errors);
        if is_supported_warehouse_utility(sig_tokens) {
            has_utility_stmt = true;
        }
    }
    if !errors.is_empty() {
        errors.sort_by_key(|e| (e.line, e.column));
        errors.dedup_by(|a, b| a.line == b.line && a.column == b.column && a.message == b.message);
        return errors;
    }

    // 5. Fast path: parse the whole script in a single `sqlparser` pass when no utility commands are present.
    if !has_utility_stmt && parse_with_dialects(&sanitized, dialect).is_ok() {
        return Vec::new();
    }

    // 6. Per-statement parsing for exact error reporting and mixed utility/SQL scripts.
    for (byte_start, byte_end, sig_tokens) in stmt_ranges {
        if sig_tokens.is_empty() || is_supported_warehouse_utility(&sig_tokens) {
            continue;
        }

        // Slice starting at the first significant token so `(start_line, start_col)` is O(1) directly from the lexer!
        let first_tok = sig_tokens[0];
        let stmt_slice = &sanitized[first_tok.start.max(byte_start)..byte_end];

        if let Err(err) = parse_with_dialects(stmt_slice, dialect) {
            errors.push(translate_parser_error(
                &err,
                &sig_tokens,
                first_tok.line,
                first_tok.column,
            ));
        }
    }

    errors.sort_by_key(|e| (e.line, e.column));
    errors.dedup_by(|a, b| a.line == b.line && a.column == b.column && a.message == b.message);
    errors
}

/// Replace unquoted `${var}` / `${hivevar:x}` tokens and Hive/Spark `SORT BY ... ASC/DESC`
/// modifiers with same-byte-length placeholders so `sqlparser` parses warehouse SQL cleanly
/// while preserving 1:1 line and column offsets.
fn sanitize_template_vars(input: &str, tokens: &[Token]) -> String {
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0usize;
    let mut prev_sig: Option<&Token> = None;
    let mut in_sort_by = false;
    let mut depth = 0usize;

    for (idx, tok) in tokens.iter().enumerate() {
        match tok.kind {
            TokenKind::LParen => depth += 1,
            TokenKind::RParen => depth = depth.saturating_sub(1),
            TokenKind::Semicolon if depth == 0 => in_sort_by = false,
            TokenKind::Word if depth == 0 => {
                if tok.is_word_ci("SORT")
                    && next_non_trivia(tokens, idx).is_some_and(|n| n.is_word_ci("BY"))
                {
                    in_sort_by = true;
                } else if in_sort_by
                    && (tok.is_word_ci("LIMIT")
                        || tok.is_word_ci("OFFSET")
                        || tok.is_word_ci("UNION")
                        || tok.is_word_ci("INTERSECT")
                        || tok.is_word_ci("EXCEPT")
                        || tok.is_word_ci("DISTRIBUTE")
                        || tok.is_word_ci("CLUSTER")
                        || tok.is_word_ci("ORDER"))
                {
                    in_sort_by = false;
                }
            }
            _ => {}
        }

        // Hive/Spark allow `SORT BY col DESC/ASC [NULLS FIRST|LAST]`, whereas sqlparser 0.53's
        // HiveDialect parses `SORT BY` as bare `Expr` items. Blank out ASC/DESC with equal-length
        // spaces inside `SORT BY` only, keeping exact line/column positions intact.
        if in_sort_by
            && depth == 0
            && tok.kind == TokenKind::Word
            && (tok.is_word_ci("ASC")
                || tok.is_word_ci("DESC")
                || tok.is_word_ci("NULLS")
                || (prev_sig.is_some_and(|p| p.is_word_ci("NULLS"))
                    && (tok.is_word_ci("FIRST") || tok.is_word_ci("LAST"))))
        {
            out.push_str(&input[cursor..tok.start]);
            out.push_str(&" ".repeat(tok.end - tok.start));
            cursor = tok.end;
            prev_sig = Some(tok);
            continue;
        }

        if tok.kind == TokenKind::TemplateVar {
            out.push_str(&input[cursor..tok.start]);
            let byte_len = tok.end - tok.start;
            let is_numeric_ctx = prev_sig
                .is_some_and(|p| p.is_word_ci("LIMIT") || p.is_word_ci("OFFSET"));
            if is_numeric_ctx {
                if byte_len > 1 {
                    out.push_str(&" ".repeat(byte_len - 1));
                }
                out.push('1');
            } else {
                // Valid SQL identifier of exact same byte length (`_v___`)
                out.push('_');
                if byte_len > 1 {
                    out.push('v');
                }
                for _ in 2..byte_len {
                    out.push('_');
                }
            }
            cursor = tok.end;
        }
        if !tok.is_trivia() {
            prev_sig = Some(tok);
        }
    }
    out.push_str(&input[cursor..]);
    out
}

fn next_non_trivia(tokens: &[Token], idx: usize) -> Option<&Token> {
    tokens.iter().skip(idx + 1).find(|t| !t.is_trivia())
}

/// Guards for SQL edge cases where permissive dialects in `sqlparser` can accept invalid SQL:
/// 1. Duplicate bare `SELECT` keyword inside a `SELECT` projection list (BUG-015).
/// 2. Trailing comma right before `FROM` / `WHERE` / `GROUP` / `ORDER` / `LIMIT` (reports exact comma line).
fn validate_select_guards(sig: &[&Token], errors: &mut Vec<SqlSyntaxError>) {
    let mut i = 0usize;
    while i < sig.len() {
        if sig[i].is_word_ci("SELECT") {
            let mut j = i + 1;
            let mut depth = 0usize;
            let mut case_depth = 0usize;

            // Skip optional `DISTINCT` / `ALL`
            if j < sig.len() && (sig[j].is_word_ci("DISTINCT") || sig[j].is_word_ci("ALL")) {
                j += 1;
            }

            while j < sig.len() {
                let tok = sig[j];
                match tok.kind {
                    TokenKind::LParen => {
                        depth += 1;
                    }
                    TokenKind::RParen => {
                        if depth == 0 {
                            break;
                        }
                        depth -= 1;
                    }
                    TokenKind::Word if depth == 0 => {
                        let prev_is_dot = j > 0 && sig[j - 1].kind == TokenKind::Dot;
                        let prev_is_as = j > 0 && sig[j - 1].is_word_ci("AS");
                        if !prev_is_dot && !prev_is_as {
                            if tok.is_word_ci("CASE") {
                                case_depth += 1;
                            } else if tok.is_word_ci("END") {
                                case_depth = case_depth.saturating_sub(1);
                            } else if case_depth == 0 {
                                if is_select_terminator(tok) {
                                    // Check trailing comma immediately before clause keyword
                                    if j > i + 1 && sig[j - 1].kind == TokenKind::Comma {
                                        errors.push(SqlSyntaxError {
                                            code: "TRAILING_COMMA".to_string(),
                                            message: "`SELECT` 查询列表末尾存在多余逗号 `,`".to_string(),
                                            line: sig[j - 1].line,
                                            column: sig[j - 1].column,
                                        });
                                    }
                                    break;
                                }
                                if tok.is_word_ci("SELECT") {
                                    errors.push(SqlSyntaxError {
                                        code: "INVALID_SELECT_ITEM".to_string(),
                                        message: "`SELECT` 查询列表中出现非法关键字 `SELECT`，缺少有效查询字段表达式".to_string(),
                                        line: tok.line,
                                        column: tok.column,
                                    });
                                }
                            }
                        }
                    }
                    _ => {}
                }
                j += 1;
            }
            i = j;
            continue;
        }
        i += 1;
    }
}

fn is_select_terminator(tok: &Token) -> bool {
    let upper = tok.upper();
    matches!(
        upper.as_str(),
        "FROM"
            | "WHERE"
            | "GROUP"
            | "HAVING"
            | "ORDER"
            | "LIMIT"
            | "OFFSET"
            | "UNION"
            | "INTERSECT"
            | "EXCEPT"
            | "MINUS"
            | "DISTRIBUTE"
            | "SORT"
            | "CLUSTER"
            | "WINDOW"
            | "QUALIFY"
    )
}

/// Split input into `(byte_start, byte_end, significant_tokens)` chunks separated by top-level `;`.
fn split_statement_byte_ranges(
    tokens: &[Token],
    total_len: usize,
) -> Vec<(usize, usize, Vec<&Token>)> {
    let mut chunks = Vec::new();
    let mut chunk_start = 0usize;
    let mut depth = 0usize;
    let mut current_sig: Vec<&Token> = Vec::new();

    for tok in tokens {
        match tok.kind {
            TokenKind::LParen => {
                depth += 1;
                current_sig.push(tok);
            }
            TokenKind::RParen => {
                depth = depth.saturating_sub(1);
                current_sig.push(tok);
            }
            TokenKind::Semicolon if depth == 0 => {
                chunks.push((chunk_start, tok.start, std::mem::take(&mut current_sig)));
                chunk_start = tok.end;
            }
            _ if !tok.is_trivia() => {
                current_sig.push(tok);
            }
            _ => {}
        }
    }

    if chunk_start < total_len && !current_sig.is_empty() {
        chunks.push((chunk_start, total_len, current_sig));
    }
    chunks
}

/// Recognize Spark / Hive / Impala administrative & session utility commands that are valid
/// in data-warehouse workflows even when not part of ANSI SQL grammar.
fn is_supported_warehouse_utility(sig: &[&Token]) -> bool {
    let Some(first) = sig.first() else {
        return false;
    };
    if first.kind != TokenKind::Word {
        return false;
    }
    let w0 = first.upper();
    match w0.as_str() {
        // Impala metadata/stats commands:
        // `INVALIDATE METADATA [db.tbl]`, `REFRESH db.tbl`, `COMPUTE [INCREMENTAL] STATS db.tbl`
        "INVALIDATE" => sig.get(1).is_some_and(|t| t.is_word_ci("METADATA")),
        "REFRESH" => sig.len() >= 2,
        "COMPUTE" => {
            sig.get(1).is_some_and(|t| t.is_word_ci("STATS"))
                || (sig.get(1).is_some_and(|t| t.is_word_ci("INCREMENTAL"))
                    && sig.get(2).is_some_and(|t| t.is_word_ci("STATS")))
        }
        // Hive / Spark partition repair & resource commands:
        // `MSCK REPAIR TABLE db.tbl`, `ADD JAR '...'`, `ADD FILE '...'`
        "MSCK" => sig.get(1).is_some_and(|t| t.is_word_ci("REPAIR")),
        "ADD" => sig.get(1).is_some_and(|t| {
            t.is_word_ci("JAR") || t.is_word_ci("FILE") || t.is_word_ci("ARCHIVE")
        }),
        // Hive/Spark `SET hive.exec.dynamic.partition.mode=nonstrict` (dotted config key with `=`)
        "SET" => sig.iter().any(|t| t.kind == TokenKind::Operator && t.text == "="),
        _ => false,
    }
}

fn parse_with_dialects(sql: &str, dialect: SqlDialect) -> Result<(), ParserError> {
    let dialects: Vec<Box<dyn Dialect>> = match dialect {
        SqlDialect::Spark => vec![
            Box::new(DatabricksDialect {}),
            Box::new(HiveDialect {}),
            Box::new(GenericDialect {}),
        ],
        SqlDialect::Hive => vec![
            Box::new(HiveDialect {}),
            Box::new(DatabricksDialect {}),
            Box::new(GenericDialect {}),
        ],
        SqlDialect::Impala => vec![
            Box::new(HiveDialect {}),
            Box::new(GenericDialect {}),
            Box::new(DatabricksDialect {}),
        ],
        SqlDialect::Standard => vec![
            Box::new(GenericDialect {}),
            Box::new(HiveDialect {}),
            Box::new(DatabricksDialect {}),
        ],
    };

    let mut first_err: Option<ParserError> = None;
    for d in dialects {
        match Parser::parse_sql(d.as_ref(), sql) {
            Ok(_) => return Ok(()),
            Err(err) => {
                if first_err.is_none() {
                    first_err = Some(err);
                }
            }
        }
    }

    Err(first_err.unwrap_or_else(|| ParserError::ParserError("SQL 语法解析失败".to_string())))
}

fn validate_case_balance(tokens: &[&Token], errors: &mut Vec<SqlSyntaxError>) {
    let mut stack: Vec<&Token> = Vec::new();
    for (i, tok) in tokens.iter().enumerate() {
        let prev_is_dot = i > 0 && tokens[i - 1].kind == TokenKind::Dot;
        if prev_is_dot {
            continue;
        }
        if tok.is_word_ci("CASE") {
            stack.push(tok);
        } else if tok.is_word_ci("END") {
            let prev_is_as = i > 0 && tokens[i - 1].is_word_ci("AS");
            if prev_is_as {
                continue;
            }
            if stack.pop().is_none() {
                errors.push(SqlSyntaxError {
                    code: "UNMATCHED_END".to_string(),
                    message: "多余的 `END`，缺少匹配的 `CASE`".to_string(),
                    line: tok.line,
                    column: tok.column,
                });
            }
        }
    }
    for unclosed in stack {
        errors.push(SqlSyntaxError {
            code: "UNCLOSED_CASE".to_string(),
            message: "`CASE` 表达式未闭合，缺少对应的 `END`".to_string(),
            line: unclosed.line,
            column: unclosed.column,
        });
    }
}

fn translate_parser_error(
    err: &ParserError,
    sig_tokens: &[&Token],
    stmt_start_line: usize,
    stmt_start_col: usize,
) -> SqlSyntaxError {
    let raw = match err {
        ParserError::TokenizerError(m) | ParserError::ParserError(m) => m.as_str(),
        ParserError::RecursionLimitExceeded => "SQL 嵌套层级过深，超出解析限制",
    };

    let (body, parsed_line, parsed_col) = split_line_col_suffix(raw);
    let resolve_pos = |prefer_end: bool| -> (usize, usize) {
        if let (Some(rel_line), Some(rel_col)) = (parsed_line, parsed_col) {
            let abs_line = stmt_start_line + rel_line.saturating_sub(1);
            let abs_col = if rel_line <= 1 {
                stmt_start_col + rel_col.saturating_sub(1)
            } else {
                rel_col
            };
            return (abs_line, abs_col);
        }
        let fallback_tok = if prefer_end {
            sig_tokens.last()
        } else {
            sig_tokens.first()
        };
        fallback_tok.map_or((stmt_start_line, stmt_start_col), |t| (t.line, t.column))
    };

    // Format friendly Chinese error message from sqlparser's structured `Expected: X, found: Y`
    if let Some(rest) = body
        .strip_prefix("Expected: ")
        .or_else(|| body.strip_prefix("Expected "))
    {
        if let Some((expected, found)) = rest.split_once(", found: ") {
            let expected_zh = localize_expected(expected.trim());
            let found_trimmed = found.trim();

            if found_trimmed == "EOF" {
                let (line, column) = resolve_pos(true);
                let code = infer_eof_code(sig_tokens);
                let message = format!("SQL 语句不完整，意外到达结尾（期望：{expected_zh}）");
                return SqlSyntaxError {
                    code,
                    message,
                    line,
                    column,
                };
            }

            let (line, column) = resolve_pos(false);
            let code = infer_found_code(expected.trim(), found_trimmed, sig_tokens);
            let message = format!("语法错误：意外的标记 `{found_trimmed}`（期望：{expected_zh}）");
            return SqlSyntaxError {
                code,
                message,
                line,
                column,
            };
        }
    }

    let (line, column) = resolve_pos(false);
    SqlSyntaxError {
        code: "SYNTAX_ERROR".to_string(),
        message: format!("SQL 语法错误：{body}"),
        line,
        column,
    }
}

fn split_line_col_suffix(raw: &str) -> (&str, Option<usize>, Option<usize>) {
    if let Some((head, tail)) = raw.rsplit_once(" at Line: ") {
        if let Some((line_str, col_str)) = tail.split_once(", Column: ") {
            if let (Ok(line), Ok(col)) = (
                line_str.trim().parse::<usize>(),
                col_str.trim().parse::<usize>(),
            ) {
                return (head.trim(), Some(line), Some(col));
            }
        }
    }
    (raw.trim(), None, None)
}

fn localize_expected(expected: &str) -> String {
    match expected {
        "an expression" => "有效的表达式".to_string(),
        "an identifier" => "标识符（字段名/表名/别名）".to_string(),
        "end of statement" => "语句结束、逗号或合法子句关键字（如 FROM / WHERE）".to_string(),
        "a SQL statement" => "有效的 SQL 语句".to_string(),
        "BY" => "关键字 `BY`".to_string(),
        "FROM" => "关键字 `FROM`".to_string(),
        "TABLE" => "关键字 `TABLE`".to_string(),
        "THEN" => "关键字 `THEN`".to_string(),
        "END" => "关键字 `END`".to_string(),
        other => other.to_string(),
    }
}

fn infer_eof_code(sig_tokens: &[&Token]) -> String {
    if let Some(last) = sig_tokens.last() {
        if last.is_word_ci("AND") || last.is_word_ci("OR") || last.is_word_ci("NOT") {
            return "TRAILING_LOGICAL_OP".to_string();
        }
        if last.kind == TokenKind::Operator {
            return "TRAILING_OPERATOR".to_string();
        }
    }
    "UNEXPECTED_EOF".to_string()
}

fn infer_found_code(expected: &str, found: &str, sig_tokens: &[&Token]) -> String {
    if expected == "BY"
        || sig_tokens.windows(2).any(|w| {
            (w[0].is_word_ci("GROUP")
                || w[0].is_word_ci("ORDER")
                || w[0].is_word_ci("DISTRIBUTE")
                || w[0].is_word_ci("SORT")
                || w[0].is_word_ci("CLUSTER"))
                && !w[1].is_word_ci("BY")
                && (w[0].text.eq_ignore_ascii_case(found) || w[1].text.eq_ignore_ascii_case(found))
        })
    {
        return "MISSING_BY".to_string();
    }
    if found == ")" && sig_tokens.iter().any(|t| t.is_word_ci("AND") || t.is_word_ci("OR")) {
        return "TRAILING_LOGICAL_OP".to_string();
    }
    if expected == "an expression"
        && matches!(
            found,
            "=" | "==" | "<>" | "!=" | "<" | ">" | "<=" | ">=" | "<=>" | "*" | "/" | "%" | "||"
        )
    {
        return "MISSING_LEFT_OPERAND".to_string();
    }
    if expected == "an expression" && found.eq_ignore_ascii_case("SELECT") {
        return "INVALID_SELECT_ITEM".to_string();
    }
    "SYNTAX_ERROR".to_string()
}
