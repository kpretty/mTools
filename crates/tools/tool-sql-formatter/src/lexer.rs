/// Full-fidelity SQL lexer with exact byte offsets and 1-based line/column tracking.
/// Supports Standard SQL, Spark SQL, Hive SQL, and Impala SQL constructs including
/// backtick identifiers, `${var}` / `${hivevar:...}` placeholders, `--` & `/* ... */` comments,
/// single/double quoted strings with `''` and `\'` escapes, and numeric literals.

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TokenKind {
    Whitespace,
    LineComment,
    BlockComment,
    SingleQuotedString,
    DoubleQuoted,
    BacktickIdent,
    TemplateVar,
    Number,
    Word,
    LParen,
    RParen,
    LBracket,
    RBracket,
    Comma,
    Semicolon,
    Dot,
    Operator,
    // Lexical error tokens (validator reports exact line/column; formatter never panics)
    UnterminatedSingleString,
    UnterminatedDoubleString,
    UnterminatedBacktick,
    UnterminatedBlockComment,
    UnterminatedTemplateVar,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Token {
    pub kind: TokenKind,
    pub text: String,
    pub start: usize,
    pub end: usize,
    pub line: usize,
    pub column: usize,
}

impl Token {
    pub fn is_trivia(&self) -> bool {
        matches!(
            self.kind,
            TokenKind::Whitespace | TokenKind::LineComment | TokenKind::BlockComment
        )
    }

    pub fn is_comment(&self) -> bool {
        matches!(self.kind, TokenKind::LineComment | TokenKind::BlockComment)
    }

    pub fn is_word_ci(&self, target_upper: &str) -> bool {
        self.kind == TokenKind::Word && self.text.eq_ignore_ascii_case(target_upper)
    }

    pub fn upper(&self) -> String {
        self.text.to_ascii_uppercase()
    }
}

pub fn tokenize(input: &str) -> Vec<Token> {
    let mut tokens = Vec::new();
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut i = 0;
    let mut line = 1usize;
    let mut col = 1usize;

    let advance_char = |idx: &mut usize, ln: &mut usize, cl: &mut usize| -> Option<char> {
        if *idx >= len {
            return None;
        }
        let ch = input[*idx..].chars().next()?;
        *idx += ch.len_utf8();
        if ch == '\n' {
            *ln += 1;
            *cl = 1;
        } else {
            *cl += 1;
        }
        Some(ch)
    };

    while i < len {
        let start = i;
        let start_line = line;
        let start_col = col;
        let b = bytes[i];

        // 1. Whitespace
        if b.is_ascii_whitespace() {
            while i < len && bytes[i].is_ascii_whitespace() {
                advance_char(&mut i, &mut line, &mut col);
            }
            tokens.push(Token {
                kind: TokenKind::Whitespace,
                text: input[start..i].to_string(),
                start,
                end: i,
                line: start_line,
                column: start_col,
            });
            continue;
        }

        // 2. Line comment: `-- ...`
        if b == b'-' && i + 1 < len && bytes[i + 1] == b'-' {
            while i < len && bytes[i] != b'\n' && bytes[i] != b'\r' {
                advance_char(&mut i, &mut line, &mut col);
            }
            tokens.push(Token {
                kind: TokenKind::LineComment,
                text: input[start..i].to_string(),
                start,
                end: i,
                line: start_line,
                column: start_col,
            });
            continue;
        }

        // 3. Block comment: `/* ... */` (includes Spark/Hive optimizer hints `/*+ ... */`)
        if b == b'/' && i + 1 < len && bytes[i + 1] == b'*' {
            advance_char(&mut i, &mut line, &mut col);
            advance_char(&mut i, &mut line, &mut col);
            let mut closed = false;
            while i < len {
                if bytes[i] == b'*' && i + 1 < len && bytes[i + 1] == b'/' {
                    advance_char(&mut i, &mut line, &mut col);
                    advance_char(&mut i, &mut line, &mut col);
                    closed = true;
                    break;
                }
                advance_char(&mut i, &mut line, &mut col);
            }
            tokens.push(Token {
                kind: if closed {
                    TokenKind::BlockComment
                } else {
                    TokenKind::UnterminatedBlockComment
                },
                text: input[start..i].to_string(),
                start,
                end: i,
                line: start_line,
                column: start_col,
            });
            continue;
        }

        // 4. Single-quoted string literal `'...'` (handles both `''` and `\'` escapes)
        if b == b'\'' {
            advance_char(&mut i, &mut line, &mut col);
            let mut closed = false;
            while i < len {
                if bytes[i] == b'\\' && i + 1 < len {
                    advance_char(&mut i, &mut line, &mut col);
                    advance_char(&mut i, &mut line, &mut col);
                    continue;
                }
                if bytes[i] == b'\'' {
                    advance_char(&mut i, &mut line, &mut col);
                    if i < len && bytes[i] == b'\'' {
                        // SQL doubled quote escape ''
                        advance_char(&mut i, &mut line, &mut col);
                        continue;
                    }
                    closed = true;
                    break;
                }
                advance_char(&mut i, &mut line, &mut col);
            }
            tokens.push(Token {
                kind: if closed {
                    TokenKind::SingleQuotedString
                } else {
                    TokenKind::UnterminatedSingleString
                },
                text: input[start..i].to_string(),
                start,
                end: i,
                line: start_line,
                column: start_col,
            });
            continue;
        }

        // 5. Double-quoted string/identifier `"..."` (handles both `""` and `\"`)
        if b == b'"' {
            advance_char(&mut i, &mut line, &mut col);
            let mut closed = false;
            while i < len {
                if bytes[i] == b'\\' && i + 1 < len {
                    advance_char(&mut i, &mut line, &mut col);
                    advance_char(&mut i, &mut line, &mut col);
                    continue;
                }
                if bytes[i] == b'"' {
                    advance_char(&mut i, &mut line, &mut col);
                    if i < len && bytes[i] == b'"' {
                        advance_char(&mut i, &mut line, &mut col);
                        continue;
                    }
                    closed = true;
                    break;
                }
                advance_char(&mut i, &mut line, &mut col);
            }
            tokens.push(Token {
                kind: if closed {
                    TokenKind::DoubleQuoted
                } else {
                    TokenKind::UnterminatedDoubleString
                },
                text: input[start..i].to_string(),
                start,
                end: i,
                line: start_line,
                column: start_col,
            });
            continue;
        }

        // 6. Backtick identifier `` `...` `` (Spark / Hive / Impala)
        if b == b'`' {
            advance_char(&mut i, &mut line, &mut col);
            let mut closed = false;
            while i < len {
                if bytes[i] == b'`' {
                    advance_char(&mut i, &mut line, &mut col);
                    if i < len && bytes[i] == b'`' {
                        advance_char(&mut i, &mut line, &mut col);
                        continue;
                    }
                    closed = true;
                    break;
                }
                advance_char(&mut i, &mut line, &mut col);
            }
            tokens.push(Token {
                kind: if closed {
                    TokenKind::BacktickIdent
                } else {
                    TokenKind::UnterminatedBacktick
                },
                text: input[start..i].to_string(),
                start,
                end: i,
                line: start_line,
                column: start_col,
            });
            continue;
        }

        // 7. Template variable `${dt}`, `${hivevar:biz_date}`, `${hiveconf:x}`
        if b == b'$' && i + 1 < len && bytes[i + 1] == b'{' {
            advance_char(&mut i, &mut line, &mut col);
            advance_char(&mut i, &mut line, &mut col);
            let mut closed = false;
            while i < len {
                if bytes[i] == b'}' {
                    advance_char(&mut i, &mut line, &mut col);
                    closed = true;
                    break;
                }
                if bytes[i] == b'\n' || bytes[i] == b'\r' {
                    break;
                }
                advance_char(&mut i, &mut line, &mut col);
            }
            tokens.push(Token {
                kind: if closed {
                    TokenKind::TemplateVar
                } else {
                    TokenKind::UnterminatedTemplateVar
                },
                text: input[start..i].to_string(),
                start,
                end: i,
                line: start_line,
                column: start_col,
            });
            continue;
        }

        // 8. Numbers (integers, decimals, scientific notation, hex, Hive/Spark suffixes like 10L / 10BD)
        if b.is_ascii_digit() || (b == b'.' && i + 1 < len && bytes[i + 1].is_ascii_digit()) {
            if b == b'0' && i + 1 < len && (bytes[i + 1] == b'x' || bytes[i + 1] == b'X') {
                advance_char(&mut i, &mut line, &mut col);
                advance_char(&mut i, &mut line, &mut col);
                while i < len && bytes[i].is_ascii_hexdigit() {
                    advance_char(&mut i, &mut line, &mut col);
                }
            } else {
                let mut seen_dot = b == b'.';
                advance_char(&mut i, &mut line, &mut col);
                while i < len {
                    if bytes[i].is_ascii_digit() {
                        advance_char(&mut i, &mut line, &mut col);
                    } else if bytes[i] == b'.' && !seen_dot {
                        seen_dot = true;
                        advance_char(&mut i, &mut line, &mut col);
                    } else {
                        break;
                    }
                }
                // Scientific notation exponent
                if i < len && (bytes[i] == b'e' || bytes[i] == b'E') {
                    let save_i = i;
                    let save_line = line;
                    let save_col = col;
                    advance_char(&mut i, &mut line, &mut col);
                    if i < len && (bytes[i] == b'+' || bytes[i] == b'-') {
                        advance_char(&mut i, &mut line, &mut col);
                    }
                    if i < len && bytes[i].is_ascii_digit() {
                        while i < len && bytes[i].is_ascii_digit() {
                            advance_char(&mut i, &mut line, &mut col);
                        }
                    } else {
                        i = save_i;
                        line = save_line;
                        col = save_col;
                    }
                }
                // Optional Hive/Spark typed numeric suffix (L, S, Y, D, F, BD)
                if i < len && bytes[i].is_ascii_alphabetic() {
                    let rem = &input[i..];
                    if rem.starts_with("BD") || rem.starts_with("bd") {
                        let after = i + 2;
                        if after >= len || !is_ident_continue(input[after..].chars().next().unwrap_or(' ')) {
                            advance_char(&mut i, &mut line, &mut col);
                            advance_char(&mut i, &mut line, &mut col);
                        }
                    } else if matches!(bytes[i], b'L' | b'l' | b'D' | b'd' | b'F' | b'f' | b'S' | b's' | b'Y' | b'y') {
                        let after = i + 1;
                        if after >= len || !is_ident_continue(input[after..].chars().next().unwrap_or(' ')) {
                            advance_char(&mut i, &mut line, &mut col);
                        }
                    }
                }
            }
            tokens.push(Token {
                kind: TokenKind::Number,
                text: input[start..i].to_string(),
                start,
                end: i,
                line: start_line,
                column: start_col,
            });
            continue;
        }

        // 9. Single-character structural tokens
        match b {
            b'(' => {
                advance_char(&mut i, &mut line, &mut col);
                tokens.push(Token {
                    kind: TokenKind::LParen,
                    text: "(".to_string(),
                    start,
                    end: i,
                    line: start_line,
                    column: start_col,
                });
                continue;
            }
            b')' => {
                advance_char(&mut i, &mut line, &mut col);
                tokens.push(Token {
                    kind: TokenKind::RParen,
                    text: ")".to_string(),
                    start,
                    end: i,
                    line: start_line,
                    column: start_col,
                });
                continue;
            }
            b'[' => {
                advance_char(&mut i, &mut line, &mut col);
                tokens.push(Token {
                    kind: TokenKind::LBracket,
                    text: "[".to_string(),
                    start,
                    end: i,
                    line: start_line,
                    column: start_col,
                });
                continue;
            }
            b']' => {
                advance_char(&mut i, &mut line, &mut col);
                tokens.push(Token {
                    kind: TokenKind::RBracket,
                    text: "]".to_string(),
                    start,
                    end: i,
                    line: start_line,
                    column: start_col,
                });
                continue;
            }
            b',' => {
                advance_char(&mut i, &mut line, &mut col);
                tokens.push(Token {
                    kind: TokenKind::Comma,
                    text: ",".to_string(),
                    start,
                    end: i,
                    line: start_line,
                    column: start_col,
                });
                continue;
            }
            b';' => {
                advance_char(&mut i, &mut line, &mut col);
                tokens.push(Token {
                    kind: TokenKind::Semicolon,
                    text: ";".to_string(),
                    start,
                    end: i,
                    line: start_line,
                    column: start_col,
                });
                continue;
            }
            b'.' => {
                advance_char(&mut i, &mut line, &mut col);
                tokens.push(Token {
                    kind: TokenKind::Dot,
                    text: ".".to_string(),
                    start,
                    end: i,
                    line: start_line,
                    column: start_col,
                });
                continue;
            }
            _ => {}
        }

        // 10. Multi-character operators
        if let Some(op_len) = match_multi_char_op(&input[i..]) {
            for _ in 0..op_len {
                advance_char(&mut i, &mut line, &mut col);
            }
            tokens.push(Token {
                kind: TokenKind::Operator,
                text: input[start..i].to_string(),
                start,
                end: i,
                line: start_line,
                column: start_col,
            });
            continue;
        }

        // 11. Single-character operators
        if matches!(
            b,
            b'=' | b'<'
                | b'>'
                | b'+'
                | b'-'
                | b'*'
                | b'/'
                | b'%'
                | b'&'
                | b'|'
                | b'^'
                | b'~'
                | b'!'
                | b'?'
                | b':'
                | b'@'
                | b'#'
        ) {
            advance_char(&mut i, &mut line, &mut col);
            tokens.push(Token {
                kind: TokenKind::Operator,
                text: input[start..i].to_string(),
                start,
                end: i,
                line: start_line,
                column: start_col,
            });
            continue;
        }

        // 12. Word (SQL keyword or unquoted identifier, including Unicode identifiers)
        let ch = input[i..].chars().next().unwrap();
        if is_ident_start(ch) {
            advance_char(&mut i, &mut line, &mut col);
            while i < len {
                let next_ch = input[i..].chars().next().unwrap();
                if is_ident_continue(next_ch) {
                    advance_char(&mut i, &mut line, &mut col);
                } else {
                    break;
                }
            }
            tokens.push(Token {
                kind: TokenKind::Word,
                text: input[start..i].to_string(),
                start,
                end: i,
                line: start_line,
                column: start_col,
            });
            continue;
        }

        // 13. Fallback unknown character
        advance_char(&mut i, &mut line, &mut col);
        tokens.push(Token {
            kind: TokenKind::Unknown,
            text: input[start..i].to_string(),
            start,
            end: i,
            line: start_line,
            column: start_col,
        });
    }

    tokens
}

fn match_multi_char_op(s: &str) -> Option<usize> {
    if s.starts_with("<=>") || s.starts_with("->>") {
        return Some(3);
    }
    if s.starts_with("<>")
        || s.starts_with("!=")
        || s.starts_with("<=")
        || s.starts_with(">=")
        || s.starts_with("||")
        || s.starts_with("&&")
        || s.starts_with("::")
        || s.starts_with("->")
        || s.starts_with("=>")
        || s.starts_with(":=")
        || s.starts_with("<<")
        || s.starts_with(">>")
        || s.starts_with("==")
    {
        return Some(2);
    }
    None
}

fn is_ident_start(ch: char) -> bool {
    ch.is_alphabetic() || ch == '_' || ch == '$'
}

fn is_ident_continue(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_' || ch == '$'
}
