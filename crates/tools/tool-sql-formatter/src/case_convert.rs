use crate::dialect::{is_sql_keyword, is_sql_type_keyword, SqlDialect};
use crate::lexer::{tokenize, Token, TokenKind};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum KeywordCaseAction {
    #[default]
    Toggle,
    Upper,
    Lower,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AppliedKeywordCase {
    Upper,
    Lower,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeywordCaseResult {
    pub output: String,
    pub applied_case: AppliedKeywordCase,
    pub changed_count: usize,
}

/// Convert ONLY SQL keywords between uppercase and lowercase while keeping
/// table names, column names, aliases, backtick/double-quoted identifiers,
/// string literals, template variables, comments, and whitespace untouched.
pub fn convert_keyword_case(
    input: &str,
    dialect: SqlDialect,
    action: KeywordCaseAction,
) -> KeywordCaseResult {
    let tokens = tokenize(input);
    let sig_indices: Vec<usize> = tokens
        .iter()
        .enumerate()
        .filter_map(|(idx, tok)| if tok.is_trivia() { None } else { Some(idx) })
        .collect();

    let mut keyword_token_indices = Vec::new();
    let mut cast_paren_depths: Vec<usize> = Vec::new();
    let mut paren_depth: usize = 0;

    for (pos, &tok_idx) in sig_indices.iter().enumerate() {
        let tok = &tokens[tok_idx];
        match tok.kind {
            TokenKind::LParen => {
                paren_depth += 1;
                if pos > 0 && tokens[sig_indices[pos - 1]].is_word_ci("CAST") {
                    cast_paren_depths.push(paren_depth);
                }
                continue;
            }
            TokenKind::RParen => {
                if cast_paren_depths.last().copied() == Some(paren_depth) {
                    cast_paren_depths.pop();
                }
                paren_depth = paren_depth.saturating_sub(1);
                continue;
            }
            TokenKind::Word => {}
            _ => continue,
        }

        let prev = if pos > 0 {
            Some(&tokens[sig_indices[pos - 1]])
        } else {
            None
        };
        let next = if pos + 1 < sig_indices.len() {
            Some(&tokens[sig_indices[pos + 1]])
        } else {
            None
        };

        if should_treat_as_keyword(tok, prev, next, dialect, !cast_paren_depths.is_empty()) {
            keyword_token_indices.push(tok_idx);
        }
    }

    let applied_case = match action {
        KeywordCaseAction::Upper => AppliedKeywordCase::Upper,
        KeywordCaseAction::Lower => AppliedKeywordCase::Lower,
        KeywordCaseAction::Toggle => {
            let mut upper_count = 0usize;
            let mut lower_count = 0usize;
            for &idx in &keyword_token_indices {
                let text = &tokens[idx].text;
                let has_upper = text.chars().any(|c| c.is_ascii_uppercase());
                let has_lower = text.chars().any(|c| c.is_ascii_lowercase());
                if has_upper && !has_lower {
                    upper_count += 1;
                } else if has_lower && !has_upper {
                    lower_count += 1;
                } else if has_upper {
                    upper_count += 1;
                }
            }
            if upper_count >= lower_count {
                AppliedKeywordCase::Lower
            } else {
                AppliedKeywordCase::Upper
            }
        }
    };

    if keyword_token_indices.is_empty() {
        return KeywordCaseResult {
            output: input.to_string(),
            applied_case,
            changed_count: 0,
        };
    }

    let mut output = String::with_capacity(input.len());
    let mut cursor = 0usize;
    let mut changed_count = 0usize;

    for &idx in &keyword_token_indices {
        let tok = &tokens[idx];
        output.push_str(&input[cursor..tok.start]);
        let converted = match applied_case {
            AppliedKeywordCase::Upper => tok.text.to_ascii_uppercase(),
            AppliedKeywordCase::Lower => tok.text.to_ascii_lowercase(),
        };
        if converted != tok.text {
            changed_count += 1;
        }
        output.push_str(&converted);
        cursor = tok.end;
    }
    output.push_str(&input[cursor..]);

    KeywordCaseResult {
        output,
        applied_case,
        changed_count,
    }
}

/// Determines whether a `Word` token is genuinely acting as a SQL keyword (not a column/table/alias).
pub fn should_treat_as_keyword(
    tok: &Token,
    prev: Option<&Token>,
    next: Option<&Token>,
    dialect: SqlDialect,
    in_cast: bool,
) -> bool {
    if tok.kind != TokenKind::Word {
        return false;
    }

    // Never convert qualified member names (`u.order`, `db.table`) or table/struct prefixes (`order.id`).
    if let Some(p) = prev {
        if p.kind == TokenKind::Dot {
            return false;
        }
    }
    if let Some(n) = next {
        if n.kind == TokenKind::Dot {
            return false;
        }
    }

    // Right after `AS`:
    // - Inside `CAST(x AS BIGINT)`, type names ARE keywords.
    // - Outside `CAST`, the token right after `AS` is an alias (e.g. `AS status`, `AS comment`, `AS order`),
    //   UNLESS it is `SELECT` / `WITH` (`CREATE VIEW v AS SELECT ...`).
    if let Some(p) = prev {
        if p.is_word_ci("AS") {
            if in_cast {
                return is_sql_type_keyword(&tok.text);
            }
            return tok.is_word_ci("SELECT") || tok.is_word_ci("WITH");
        }
    }

    // Right after `FROM`, `JOIN`, `UPDATE`, `INTO`, `TABLE`:
    // Usually a table identifier, except specific structural keywords that legally follow them.
    if let Some(p) = prev {
        if p.is_word_ci("FROM") || p.is_word_ci("JOIN") || p.is_word_ci("UPDATE") {
            return tok.is_word_ci("LATERAL") || tok.is_word_ci("ONLY");
        }
        if p.is_word_ci("INTO") {
            return tok.is_word_ci("TABLE");
        }
        if p.is_word_ci("OVERWRITE") {
            return tok.is_word_ci("TABLE")
                || tok.is_word_ci("DIRECTORY")
                || tok.is_word_ci("LOCAL");
        }
        if p.is_word_ci("TABLE") {
            return tok.is_word_ci("IF") || tok.is_word_ci("EXISTS");
        }
    }

    if in_cast && is_sql_type_keyword(&tok.text) {
        return true;
    }

    is_sql_keyword(&tok.text, dialect)
}
