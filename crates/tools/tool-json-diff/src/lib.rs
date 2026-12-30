use mtools_core::{IndentStyle, ToolMetadata, ToolModule};
use serde::{Deserialize, Serialize};
use serde_json::ser::{PrettyFormatter, Serializer};
use serde_json::{Map, Value};
use similar::{ChangeTag, DiffOp, TextDiff};

/// Independent module 2: JSON smart diff (non-strict key-order-insensitive default & strict mode).
pub struct JsonDiffTool;

impl ToolModule for JsonDiffTool {
    fn metadata(&self) -> ToolMetadata {
        ToolMetadata {
            id: "json-diff",
            name: "JSON 智能对比",
            category: "json",
            description: "类 Git Diff 颜色高亮对比，支持不严格/严格 Key 顺序模式",
            version: env!("CARGO_PKG_VERSION"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum DiffMode {
    /// Semantic mode (default): ignores object key order recursively.
    #[default]
    NonStrict,
    /// Order-sensitive mode: preserves original key order.
    Strict,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JsonDiffRequest {
    pub left: String,
    pub right: String,
    #[serde(default)]
    pub mode: DiffMode,
    /// Only takes effect in `strict` mode. When true, compares raw whitespace & line breaks too.
    #[serde(default)]
    pub strict_preserve_whitespace: bool,
    /// Advanced option in `non_strict` mode: ignores array element ordering when true (default false).
    #[serde(default)]
    pub ignore_array_order: bool,
    #[serde(default)]
    pub indent: IndentStyle,
    /// Context lines hint (frontend folding uses this, defaults to 3).
    #[serde(default)]
    pub context_lines: Option<usize>,
    /// When true, bypasses JSON validation and performs a raw plain-text Git-style diff.
    #[serde(default)]
    pub fallback_plain_text: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DiffLineKind {
    Equal,
    Insert,
    Delete,
    Replace,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum InlineHighlightKind {
    Insert,
    Delete,
}

/// Inline highlight range measured in UTF-16 code units so JS `String.prototype.slice` aligns 1:1.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InlineHighlight {
    pub start: usize,
    pub end: usize,
    pub kind: InlineHighlightKind,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: DiffLineKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub left_line_no: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub right_line_no: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub left_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub right_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub left_highlights: Option<Vec<InlineHighlight>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub right_highlights: Option<Vec<InlineHighlight>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DiffStats {
    pub added: usize,
    pub removed: usize,
    pub modified: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DiffErrorSide {
    Left,
    Right,
    Both,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsonDiffError {
    pub side: DiffErrorSide,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub column: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub right_line: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub right_column: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsonDiffResponse {
    pub ok: bool,
    pub is_identical: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ignored_order_or_format: Option<bool>,
    pub stats: DiffStats,
    pub lines: Vec<DiffLine>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonDiffError>,
}

fn format_pretty(value: &Value, indent: IndentStyle) -> Result<String, serde_json::Error> {
    let mut buf = Vec::new();
    let formatter = PrettyFormatter::with_indent(indent.as_bytes());
    let mut serializer = Serializer::with_formatter(&mut buf, formatter);
    value.serialize(&mut serializer)?;
    Ok(String::from_utf8(buf).expect("serde_json output must be valid UTF-8"))
}

fn canonicalize_value(value: Value, ignore_array_order: bool) -> Value {
    match value {
        Value::Object(map) => {
            let mut entries: Vec<(String, Value)> = map
                .into_iter()
                .map(|(k, v)| (k, canonicalize_value(v, ignore_array_order)))
                .collect();
            entries.sort_by(|a, b| a.0.cmp(&b.0));
            let mut sorted = Map::with_capacity(entries.len());
            for (k, v) in entries {
                sorted.insert(k, v);
            }
            Value::Object(sorted)
        }
        Value::Array(items) => {
            let mut canonical_items: Vec<Value> = items
                .into_iter()
                .map(|item| canonicalize_value(item, ignore_array_order))
                .collect();
            if ignore_array_order {
                canonical_items.sort_by_cached_key(|v| serde_json::to_string(v).unwrap_or_default());
            }
            Value::Array(canonical_items)
        }
        other => other,
    }
}

fn push_merged_highlight(
    target: &mut Vec<InlineHighlight>,
    start: usize,
    end: usize,
    kind: InlineHighlightKind,
) {
    if start >= end {
        return;
    }
    if let Some(last) = target.last_mut() {
        if last.kind == kind && last.end == start {
            last.end = end;
            return;
        }
    }
    target.push(InlineHighlight { start, end, kind });
}

fn compute_inline_highlights(
    left_line: &str,
    right_line: &str,
) -> (Vec<InlineHighlight>, Vec<InlineHighlight>) {
    let char_diff = TextDiff::from_chars(left_line, right_line);
    let mut left_highlights = Vec::new();
    let mut right_highlights = Vec::new();

    let mut left_utf16_pos = 0usize;
    let mut right_utf16_pos = 0usize;

    for change in char_diff.iter_all_changes() {
        let len_utf16 = change.value().encode_utf16().count();
        match change.tag() {
            ChangeTag::Equal => {
                left_utf16_pos += len_utf16;
                right_utf16_pos += len_utf16;
            }
            ChangeTag::Delete => {
                let start = left_utf16_pos;
                left_utf16_pos += len_utf16;
                push_merged_highlight(
                    &mut left_highlights,
                    start,
                    left_utf16_pos,
                    InlineHighlightKind::Delete,
                );
            }
            ChangeTag::Insert => {
                let start = right_utf16_pos;
                right_utf16_pos += len_utf16;
                push_merged_highlight(
                    &mut right_highlights,
                    start,
                    right_utf16_pos,
                    InlineHighlightKind::Insert,
                );
            }
        }
    }

    (left_highlights, right_highlights)
}

fn strip_line_ending(s: &str) -> String {
    s.trim_end_matches(&['\r', '\n'][..]).to_string()
}

fn compute_line_diff(left_text: &str, right_text: &str) -> (Vec<DiffLine>, DiffStats) {
    let diff = TextDiff::from_lines(left_text, right_text);
    let old_slices = diff.old_slices();
    let new_slices = diff.new_slices();

    let mut lines = Vec::new();
    let mut stats = DiffStats::default();

    for op in diff.ops() {
        match *op {
            DiffOp::Equal {
                old_index,
                new_index,
                len,
            } => {
                for i in 0..len {
                    let text = strip_line_ending(old_slices[old_index + i]);
                    lines.push(DiffLine {
                        kind: DiffLineKind::Equal,
                        left_line_no: Some(old_index + i + 1),
                        right_line_no: Some(new_index + i + 1),
                        left_text: Some(text.clone()),
                        right_text: Some(text),
                        left_highlights: None,
                        right_highlights: None,
                    });
                }
            }
            DiffOp::Delete {
                old_index,
                old_len,
                ..
            } => {
                for i in 0..old_len {
                    stats.removed += 1;
                    lines.push(DiffLine {
                        kind: DiffLineKind::Delete,
                        left_line_no: Some(old_index + i + 1),
                        right_line_no: None,
                        left_text: Some(strip_line_ending(old_slices[old_index + i])),
                        right_text: None,
                        left_highlights: None,
                        right_highlights: None,
                    });
                }
            }
            DiffOp::Insert {
                new_index,
                new_len,
                ..
            } => {
                for i in 0..new_len {
                    stats.added += 1;
                    lines.push(DiffLine {
                        kind: DiffLineKind::Insert,
                        left_line_no: None,
                        right_line_no: Some(new_index + i + 1),
                        left_text: None,
                        right_text: Some(strip_line_ending(new_slices[new_index + i])),
                        left_highlights: None,
                        right_highlights: None,
                    });
                }
            }
            DiffOp::Replace {
                old_index,
                old_len,
                new_index,
                new_len,
            } => {
                let paired = old_len.min(new_len);
                for i in 0..paired {
                    stats.modified += 1;
                    let left_line = strip_line_ending(old_slices[old_index + i]);
                    let right_line = strip_line_ending(new_slices[new_index + i]);
                    let (left_hl, right_hl) = compute_inline_highlights(&left_line, &right_line);
                    lines.push(DiffLine {
                        kind: DiffLineKind::Replace,
                        left_line_no: Some(old_index + i + 1),
                        right_line_no: Some(new_index + i + 1),
                        left_text: Some(left_line),
                        right_text: Some(right_line),
                        left_highlights: if left_hl.is_empty() {
                            None
                        } else {
                            Some(left_hl)
                        },
                        right_highlights: if right_hl.is_empty() {
                            None
                        } else {
                            Some(right_hl)
                        },
                    });
                }
                for i in paired..old_len {
                    stats.removed += 1;
                    lines.push(DiffLine {
                        kind: DiffLineKind::Delete,
                        left_line_no: Some(old_index + i + 1),
                        right_line_no: None,
                        left_text: Some(strip_line_ending(old_slices[old_index + i])),
                        right_text: None,
                        left_highlights: None,
                        right_highlights: None,
                    });
                }
                for i in paired..new_len {
                    stats.added += 1;
                    lines.push(DiffLine {
                        kind: DiffLineKind::Insert,
                        left_line_no: None,
                        right_line_no: Some(new_index + i + 1),
                        left_text: None,
                        right_text: Some(strip_line_ending(new_slices[new_index + i])),
                        left_highlights: None,
                        right_highlights: None,
                    });
                }
            }
        }
    }

    (lines, stats)
}

/// Compare two JSON strings with either non-strict (key-order-insensitive) or strict mode.
/// Supports falling back to raw plain-text Git-style diff when requested.
pub fn diff_json(req: JsonDiffRequest) -> JsonDiffResponse {
    let _context_lines = req.context_lines.unwrap_or(3);

    if req.fallback_plain_text {
        let (lines, stats) = compute_line_diff(&req.left, &req.right);
        let is_identical = stats.added == 0 && stats.removed == 0 && stats.modified == 0;
        return JsonDiffResponse {
            ok: true,
            is_identical,
            ignored_order_or_format: None,
            stats,
            lines,
            error: None,
        };
    }

    let left_parse = serde_json::from_str::<Value>(&req.left);
    let right_parse = serde_json::from_str::<Value>(&req.right);

    let (left_val, right_val) = match (left_parse, right_parse) {
        (Ok(l), Ok(r)) => (l, r),
        (Err(le), Err(re)) => {
            return JsonDiffResponse {
                ok: false,
                is_identical: false,
                ignored_order_or_format: None,
                stats: DiffStats::default(),
                lines: Vec::new(),
                error: Some(JsonDiffError {
                    side: DiffErrorSide::Both,
                    message: format!(
                        "左右两侧均存在 JSON 语法错误 — 左侧（第 {} 行第 {} 列）：{}；右侧（第 {} 行第 {} 列）：{}",
                        le.line(),
                        le.column(),
                        le,
                        re.line(),
                        re.column(),
                        re
                    ),
                    line: Some(le.line()),
                    column: Some(le.column()),
                    right_line: Some(re.line()),
                    right_column: Some(re.column()),
                }),
            };
        }
        (Err(le), Ok(_)) => {
            return JsonDiffResponse {
                ok: false,
                is_identical: false,
                ignored_order_or_format: None,
                stats: DiffStats::default(),
                lines: Vec::new(),
                error: Some(JsonDiffError {
                    side: DiffErrorSide::Left,
                    message: format!(
                        "左侧 JSON 语法错误（第 {} 行，第 {} 列）：{}",
                        le.line(),
                        le.column(),
                        le
                    ),
                    line: Some(le.line()),
                    column: Some(le.column()),
                    right_line: None,
                    right_column: None,
                }),
            };
        }
        (Ok(_), Err(re)) => {
            return JsonDiffResponse {
                ok: false,
                is_identical: false,
                ignored_order_or_format: None,
                stats: DiffStats::default(),
                lines: Vec::new(),
                error: Some(JsonDiffError {
                    side: DiffErrorSide::Right,
                    message: format!(
                        "右侧 JSON 语法错误（第 {} 行，第 {} 列）：{}",
                        re.line(),
                        re.column(),
                        re
                    ),
                    line: Some(re.line()),
                    column: Some(re.column()),
                    right_line: Some(re.line()),
                    right_column: Some(re.column()),
                }),
            };
        }
    };

    let (left_prepared, right_prepared) = match req.mode {
        DiffMode::NonStrict => {
            let l_canon = canonicalize_value(left_val, req.ignore_array_order);
            let r_canon = canonicalize_value(right_val, req.ignore_array_order);
            let l_str = format_pretty(&l_canon, req.indent).unwrap_or_default();
            let r_str = format_pretty(&r_canon, req.indent).unwrap_or_default();
            (l_str, r_str)
        }
        DiffMode::Strict => {
            if req.strict_preserve_whitespace {
                (req.left.clone(), req.right.clone())
            } else {
                // `serde_json` workspace feature `preserve_order` preserves exact key order.
                let l_str = format_pretty(&left_val, req.indent).unwrap_or_default();
                let r_str = format_pretty(&right_val, req.indent).unwrap_or_default();
                (l_str, r_str)
            }
        }
    };

    let (lines, stats) = compute_line_diff(&left_prepared, &right_prepared);
    let is_identical = stats.added == 0 && stats.removed == 0 && stats.modified == 0;
    let ignored_order_or_format = if is_identical && req.left != req.right {
        Some(true)
    } else {
        None
    };

    JsonDiffResponse {
        ok: true,
        is_identical,
        ignored_order_or_format,
        stats,
        lines,
        error: None,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FormatSingleJsonResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Format a single side's JSON while preserving exact key order and 64-bit integer precision.
pub fn format_side_json(input: &str, indent: IndentStyle) -> FormatSingleJsonResponse {
    match serde_json::from_str::<Value>(input) {
        Ok(val) => match format_pretty(&val, indent) {
            Ok(output) => FormatSingleJsonResponse {
                ok: true,
                output: Some(output),
                error: None,
            },
            Err(err) => FormatSingleJsonResponse {
                ok: false,
                output: None,
                error: Some(err.to_string()),
            },
        },
        Err(err) => FormatSingleJsonResponse {
            ok: false,
            output: None,
            error: Some(format!(
                "JSON 语法错误（第 {} 行，第 {} 列）：{}",
                err.line(),
                err.column(),
                err
            )),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_req(left: &str, right: &str, mode: DiffMode) -> JsonDiffRequest {
        JsonDiffRequest {
            left: left.to_string(),
            right: right.to_string(),
            mode,
            strict_preserve_whitespace: false,
            ignore_array_order: false,
            indent: IndentStyle::Space2,
            context_lines: Some(3),
            fallback_plain_text: false,
        }
    }

    #[test]
    fn non_strict_treats_reordered_nested_keys_as_identical() {
        let resp = diff_json(base_req(
            r#"{"a":1,"b":{"d":4,"c":3}}"#,
            r#"{"b":{"c":3,"d":4},"a":1}"#,
            DiffMode::NonStrict,
        ));
        assert!(resp.ok);
        assert!(resp.is_identical);
        assert_eq!(resp.ignored_order_or_format, Some(true));
        assert_eq!(resp.stats, DiffStats::default());
    }

    #[test]
    fn non_strict_treats_reordered_keys_inside_arrays_as_identical_but_preserves_array_order() {
        let same_array = diff_json(base_req(
            r#"[{"b":2,"a":1}]"#,
            r#"[{"a":1,"b":2}]"#,
            DiffMode::NonStrict,
        ));
        assert!(same_array.ok);
        assert!(same_array.is_identical);

        let diff_array = diff_json(base_req("[1, 2]", "[2, 1]", DiffMode::NonStrict));
        assert!(diff_array.ok);
        assert!(!diff_array.is_identical);
        assert!(diff_array.stats.modified > 0 || diff_array.stats.added > 0);

        let mut ignore_arr_req = base_req("[1, 2]", "[2, 1]", DiffMode::NonStrict);
        ignore_arr_req.ignore_array_order = true;
        let same_when_ignored = diff_json(ignore_arr_req);
        assert!(same_when_ignored.ok);
        assert!(same_when_ignored.is_identical);
    }

    #[test]
    fn strict_mode_detects_key_order_differences() {
        let resp = diff_json(base_req(
            r#"{"a":1,"b":2}"#,
            r#"{"b":2,"a":1}"#,
            DiffMode::Strict,
        ));
        assert!(resp.ok);
        assert!(!resp.is_identical);
        assert!(resp.stats.added + resp.stats.removed + resp.stats.modified > 0);
    }

    #[test]
    fn strict_mode_preserves_whitespace_when_enabled() {
        let mut req = base_req("{\"a\":1}", "{\n  \"a\": 1\n}", DiffMode::Strict);
        req.strict_preserve_whitespace = true;
        let resp = diff_json(req);
        assert!(resp.ok);
        assert!(!resp.is_identical);
    }

    #[test]
    fn preserves_64bit_integer_precision_in_diff() {
        let resp = diff_json(base_req(
            r#"{"id":1234567890123456789}"#,
            r#"{"id":1234567890123456788}"#,
            DiffMode::NonStrict,
        ));
        assert!(resp.ok);
        assert!(!resp.is_identical);
        let replaced = resp
            .lines
            .iter()
            .find(|l| l.kind == DiffLineKind::Replace)
            .expect("should have modified line");
        assert!(replaced.left_text.as_deref().unwrap().contains("1234567890123456789"));
        assert!(replaced.right_text.as_deref().unwrap().contains("1234567890123456788"));

        let huge = diff_json(base_req(
            r#"{"big":123456789012345678901234567890,"fp":0.1234567890123456789}"#,
            r#"{"big":123456789012345678901234567891,"fp":0.1234567890123456789}"#,
            DiffMode::NonStrict,
        ));
        assert!(huge.ok);
        assert!(!huge.is_identical);
        let huge_rep = huge
            .lines
            .iter()
            .find(|l| l.kind == DiffLineKind::Replace)
            .expect("should diff 30-digit numbers");
        assert!(huge_rep.left_text.as_deref().unwrap().contains("123456789012345678901234567890"));
        assert!(huge_rep.right_text.as_deref().unwrap().contains("123456789012345678901234567891"));
    }

    #[test]
    fn computes_utf16_inline_highlights_accurately_with_unicode() {
        let resp = diff_json(base_req(
            r#"{"title":"你好🚀世界"}"#,
            r#"{"title":"你好✨世界"}"#,
            DiffMode::NonStrict,
        ));
        assert!(resp.ok);
        let replaced = resp
            .lines
            .iter()
            .find(|l| l.kind == DiffLineKind::Replace)
            .unwrap();
        let left_text = replaced.left_text.as_deref().unwrap();
        let left_hl = replaced.left_highlights.as_ref().unwrap();
        let utf16: Vec<u16> = left_text.encode_utf16().collect();
        let highlighted_slice = String::from_utf16(&utf16[left_hl[0].start..left_hl[0].end]).unwrap();
        assert_eq!(highlighted_slice, "🚀");
    }

    #[test]
    fn detects_invalid_json_side_and_supports_plain_text_fallback() {
        let left_err = diff_json(base_req("{invalid", r#"{"a":1}"#, DiffMode::NonStrict));
        assert!(!left_err.ok);
        assert_eq!(left_err.error.as_ref().unwrap().side, DiffErrorSide::Left);

        let right_err = diff_json(base_req(r#"{"a":1}"#, "{invalid", DiffMode::NonStrict));
        assert!(!right_err.ok);
        assert_eq!(right_err.error.as_ref().unwrap().side, DiffErrorSide::Right);

        let both_err = diff_json(base_req("{bad1", "{bad2", DiffMode::NonStrict));
        assert!(!both_err.ok);
        assert_eq!(both_err.error.as_ref().unwrap().side, DiffErrorSide::Both);

        let mut fallback_req = base_req("line1\nline2", "line1\nline3", DiffMode::NonStrict);
        fallback_req.fallback_plain_text = true;
        let fallback_resp = diff_json(fallback_req);
        assert!(fallback_resp.ok);
        assert_eq!(fallback_resp.stats.modified, 1);

        let formatted = format_side_json(r#"{"z":1,"id":1234567890123456789,"a":2}"#, IndentStyle::Space2);
        assert!(formatted.ok);
        assert_eq!(
            formatted.output.unwrap(),
            "{\n  \"z\": 1,\n  \"id\": 1234567890123456789,\n  \"a\": 2\n}"
        );
    }
}
