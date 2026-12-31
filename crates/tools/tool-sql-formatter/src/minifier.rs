use crate::dialect::SqlDialect;
use crate::lexer::{tokenize, Token, TokenKind};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MinifyResult {
    pub output: String,
    pub warning: Option<String>,
}

/// Compress multi-line SQL into a compact single-line SQL string.
/// Preserves string literals, quoted identifiers, template variables, and syntax validity.
/// If `--` line comments appear before further SQL tokens, preserves the mandatory newline
/// after the line comment and returns a warning so subsequent SQL is never accidentally commented out.
pub fn minify_sql(input: &str, _dialect: SqlDialect) -> MinifyResult {
    let tokens = tokenize(input);
    let non_ws: Vec<&Token> = tokens
        .iter()
        .filter(|t| t.kind != TokenKind::Whitespace)
        .collect();

    if non_ws.is_empty() {
        return MinifyResult {
            output: String::new(),
            warning: None,
        };
    }

    let mut out = String::with_capacity(input.len());
    let mut preserved_comment_newline = false;
    let mut prev_sig: Option<&Token> = None;

    for (idx, tok) in non_ws.iter().enumerate() {
        let prev = if idx > 0 { Some(non_ws[idx - 1]) } else { None };
        let next = if idx + 1 < non_ws.len() {
            Some(non_ws[idx + 1])
        } else {
            None
        };

        if let Some(p) = prev {
            if p.kind == TokenKind::LineComment {
                out.push('\n');
                preserved_comment_newline = true;
            } else if needs_space(p, tok, prev_sig, next) {
                out.push(' ');
            }
        }

        out.push_str(&tok.text);

        if !tok.is_comment() {
            prev_sig = Some(tok);
        }
    }

    let warning = if preserved_comment_newline {
        Some("检测到单行注释 (--)：为避免注释掉后续有效 SQL，已保留注释后的必要换行".to_string())
    } else {
        None
    };

    MinifyResult { output: out, warning }
}

pub(crate) fn needs_space(
    prev: &Token,
    curr: &Token,
    prev_sig: Option<&Token>,
    _next: Option<&Token>,
) -> bool {
    // Comments always breathe with a space before/after (except line comment handled above)
    if prev.is_comment() || curr.is_comment() {
        return !matches!(curr.kind, TokenKind::Comma | TokenKind::Semicolon | TokenKind::RParen);
    }

    // No space around dot `.` or Postgres/Spark cast `::`
    if prev.kind == TokenKind::Dot || curr.kind == TokenKind::Dot {
        return false;
    }
    if (prev.kind == TokenKind::Operator && prev.text == "::")
        || (curr.kind == TokenKind::Operator && curr.text == "::")
    {
        return false;
    }

    // No space before closing delimiters, comma, semicolon, or `[` (array/map indexing `arr[0]`)
    if matches!(
        curr.kind,
        TokenKind::Comma | TokenKind::Semicolon | TokenKind::RParen | TokenKind::RBracket | TokenKind::LBracket
    ) {
        return false;
    }

    // No space right after opening delimiters
    if matches!(prev.kind, TokenKind::LParen | TokenKind::LBracket) {
        return false;
    }

    // Space after comma or semicolon
    if matches!(prev.kind, TokenKind::Comma | TokenKind::Semicolon) {
        return true;
    }

    // Function calls `COUNT(*)`, `EXPLODE(tags)`, `SUM(a)`: no space before `(`
    // Clause/operator keywords before `(` (`IN (`, `EXISTS (`, `OVER (`, `AS (`, `AND (`): keep 1 space
    if curr.kind == TokenKind::LParen {
        if prev.kind == TokenKind::Word {
            return keyword_takes_space_before_paren(&prev.text);
        }
        return !matches!(
            prev.kind,
            TokenKind::BacktickIdent | TokenKind::DoubleQuoted | TokenKind::TemplateVar
        );
    }

    // Unary `+` / `-` / `~` / `!`: attach directly to following number/ident/paren
    if prev.kind == TokenKind::Operator
        && matches!(prev.text.as_str(), "-" | "+" | "~" | "!")
        && is_unary_operator_context(prev_sig)
    {
        return false;
    }

    // Space around `*` except `table.*` (already handled by Dot) and `(*)` (already handled by LParen/RParen)
    true
}

pub(crate) fn keyword_takes_space_before_paren(word: &str) -> bool {
    let upper = word.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "SELECT"
            | "DISTINCT"
            | "ALL"
            | "FROM"
            | "WHERE"
            | "AND"
            | "OR"
            | "NOT"
            | "IN"
            | "EXISTS"
            | "AS"
            | "ON"
            | "USING"
            | "VALUES"
            | "SET"
            | "CASE"
            | "WHEN"
            | "THEN"
            | "ELSE"
            | "JOIN"
            | "OVER"
            | "PARTITION"
            | "BY"
            | "HAVING"
            | "QUALIFY"
            | "UNION"
            | "INTERSECT"
            | "EXCEPT"
            | "INTO"
            | "TABLE"
            | "BETWEEN"
            | "LIKE"
            | "RLIKE"
            | "ILIKE"
            | "LIMIT"
            | "OFFSET"
            | "IS"
    )
}

pub(crate) fn is_unary_operator_context(before_op: Option<&Token>) -> bool {
    match before_op {
        None => true,
        Some(t) => matches!(
            t.kind,
            TokenKind::LParen
                | TokenKind::LBracket
                | TokenKind::Comma
                | TokenKind::Semicolon
                | TokenKind::Operator
        ) || (t.kind == TokenKind::Word && is_unary_prefix_keyword(&t.text)),
    }
}

fn is_unary_prefix_keyword(word: &str) -> bool {
    let upper = word.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "SELECT"
            | "WHERE"
            | "AND"
            | "OR"
            | "NOT"
            | "IN"
            | "BETWEEN"
            | "CASE"
            | "WHEN"
            | "THEN"
            | "ELSE"
            | "HAVING"
            | "ON"
            | "LIMIT"
            | "OFFSET"
            | "SET"
            | "VALUES"
            | "RETURN"
            | "RETURNING"
    )
}
