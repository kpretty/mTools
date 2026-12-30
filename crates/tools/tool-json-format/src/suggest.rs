use std::collections::{HashMap, HashSet, VecDeque};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use serde_json_path::JsonPath;

const MAX_SUGGESTIONS: usize = 50;
const MAX_DESCENDANT_NODES: usize = 4_000;
const MAX_SAMPLE_VALUES: usize = 20;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JsonPathSuggestRequest {
    pub input: String,
    pub expression: String,
    #[serde(default)]
    pub cursor: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum JsonPathSuggestionKind {
    Key,
    RecursiveKey,
    Operator,
    Value,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JsonPathSuggestItem {
    pub label: String,
    pub insert_text: String,
    pub kind: JsonPathSuggestionKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    pub replace_start: usize,
    pub replace_end: usize,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JsonPathSuggestResponse {
    pub ok: bool,
    pub auto_highlight: bool,
    pub items: Vec<JsonPathSuggestItem>,
}

fn empty_response() -> JsonPathSuggestResponse {
    JsonPathSuggestResponse {
        ok: true,
        auto_highlight: false,
        items: Vec::new(),
    }
}

/// Convert a UTF-16 code unit offset (JS `selectionStart`) into a valid UTF-8 byte offset.
fn utf16_to_byte_offset(s: &str, utf16_offset: usize) -> usize {
    let mut u16_count = 0;
    for (byte_idx, ch) in s.char_indices() {
        if u16_count >= utf16_offset {
            return byte_idx;
        }
        u16_count += ch.len_utf16();
    }
    s.len()
}

/// Convert a UTF-8 byte offset into a UTF-16 code unit offset.
fn byte_to_utf16_offset(s: &str, byte_offset: usize) -> usize {
    s[..byte_offset.min(s.len())].encode_utf16().count()
}

/// RFC 9535 `member-name-shorthand = name-first *name-char`.
fn is_shorthand_key(key: &str) -> bool {
    let mut chars = key.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    let is_name_first = |c: char| c.is_ascii_alphabetic() || c == '_' || c as u32 >= 0x80;
    if !is_name_first(first) {
        return false;
    }
    chars.all(|c| is_name_first(c) || c.is_ascii_digit())
}

fn escape_quoted_key(key: &str, quote: char) -> String {
    let mut out = String::with_capacity(key.len());
    for ch in key.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '\'' if quote == '\'' => out.push_str("\\'"),
            '"' if quote == '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out
}

fn format_key_segment(key: &str) -> String {
    if is_shorthand_key(key) {
        format!(".{key}")
    } else {
        format!("['{}']", escape_quoted_key(key, '\''))
    }
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut iter = s.chars();
    let mut out = String::new();
    for _ in 0..max_chars {
        match iter.next() {
            Some(c) => out.push(c),
            None => return out,
        }
    }
    if iter.next().is_some() {
        out.push('…');
    }
    out
}

fn value_kind_label(val: &Value) -> &'static str {
    match val {
        Value::Object(_) => "object",
        Value::Array(_) => "array",
        Value::String(_) => "string",
        Value::Number(_) => "number",
        Value::Bool(_) => "boolean",
        Value::Null => "null",
    }
}

fn preview_single_value(val: &Value) -> String {
    match val {
        Value::Object(map) => {
            if map.is_empty() {
                "{}（空对象）".to_string()
            } else {
                let keys: Vec<&str> = map.keys().take(3).map(String::as_str).collect();
                let suffix = if map.len() > 3 { ", …" } else { "" };
                format!("{{ {}{} }} ({} 键)", keys.join(", "), suffix, map.len())
            }
        }
        Value::Array(arr) => format!("{} 项", arr.len()),
        Value::String(s) => format!("\"{}\"", truncate_chars(s, 30)),
        Value::Number(n) => truncate_chars(&n.to_string(), 32),
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".to_string(),
    }
}

fn summarize_values(values: &[&Value]) -> (Option<String>, Option<String>) {
    let Some(first) = values.first() else {
        return (None, None);
    };

    let first_kind = value_kind_label(first);
    let all_same_kind = values.iter().all(|v| value_kind_label(v) == first_kind);

    if values.len() == 1 {
        let vt = match first {
            Value::Array(arr) => format!("array[{}]", arr.len()),
            _ => first_kind.to_string(),
        };
        return (Some(vt), Some(preview_single_value(first)));
    }

    if !all_same_kind {
        return (
            Some("mixed".to_string()),
            Some(format!("多种类型（{} 处）", values.len())),
        );
    }

    let detail = match first {
        Value::Object(_) => format!("{} 个对象 · {}", values.len(), preview_single_value(first)),
        Value::Array(arr) => format!("{} 个数组 · 首项 {} 项", values.len(), arr.len()),
        _ => format!("例: {} 等 {} 项", preview_single_value(first), values.len()),
    };

    (Some(first_kind.to_string()), Some(detail))
}

struct KeyEntry<'a> {
    key: String,
    values: Vec<&'a Value>,
}

/// Collect direct object keys across the given nodes in encounter order.
fn collect_object_keys<'a>(nodes: &[&'a Value]) -> Vec<KeyEntry<'a>> {
    let mut order: Vec<String> = Vec::new();
    let mut map: HashMap<String, Vec<&'a Value>> = HashMap::new();

    for node in nodes {
        if let Value::Object(obj) = node {
            for (k, v) in obj {
                if let Some(list) = map.get_mut(k) {
                    if list.len() < MAX_SAMPLE_VALUES {
                        list.push(v);
                    }
                } else {
                    order.push(k.clone());
                    map.insert(k.clone(), vec![v]);
                }
            }
        }
    }

    order
        .into_iter()
        .map(|key| {
            let values = map.remove(&key).unwrap_or_default();
            KeyEntry { key, values }
        })
        .collect()
}

/// Collect keys from objects inside array elements of the given nodes.
fn collect_array_element_keys<'a>(nodes: &[&'a Value]) -> Vec<KeyEntry<'a>> {
    let mut elem_nodes: Vec<&'a Value> = Vec::new();
    for node in nodes {
        if let Value::Array(arr) = node {
            for item in arr.iter().take(200) {
                elem_nodes.push(item);
            }
        }
    }
    collect_object_keys(&elem_nodes)
}

/// Collect all descendant object keys (BFS with visit cap) for `..` recursive descent.
fn collect_descendant_keys<'a>(roots: &[&'a Value]) -> Vec<KeyEntry<'a>> {
    let mut queue: VecDeque<&'a Value> = VecDeque::new();
    for &r in roots {
        queue.push_back(r);
    }

    let mut order: Vec<String> = Vec::new();
    let mut map: HashMap<String, Vec<&'a Value>> = HashMap::new();
    let mut visited = 0usize;

    while let Some(curr) = queue.pop_front() {
        visited += 1;
        if visited > MAX_DESCENDANT_NODES {
            break;
        }
        match curr {
            Value::Object(obj) => {
                for (k, v) in obj {
                    if let Some(list) = map.get_mut(k) {
                        if list.len() < MAX_SAMPLE_VALUES {
                            list.push(v);
                        }
                    } else {
                        order.push(k.clone());
                        map.insert(k.clone(), vec![v]);
                    }
                    queue.push_back(v);
                }
            }
            Value::Array(arr) => {
                for item in arr {
                    queue.push_back(item);
                }
            }
            _ => {}
        }
    }

    order
        .into_iter()
        .map(|key| {
            let values = map.remove(&key).unwrap_or_default();
            KeyEntry { key, values }
        })
        .collect()
}

fn match_score(candidate: &str, partial: &str) -> Option<u8> {
    if partial.is_empty() {
        return Some(0);
    }
    if candidate.starts_with(partial) {
        return Some(0);
    }
    let cand_lower = candidate.to_lowercase();
    let part_lower = partial.to_lowercase();
    if cand_lower.starts_with(&part_lower) {
        return Some(1);
    }
    if cand_lower.contains(&part_lower) {
        return Some(2);
    }
    None
}

fn filter_and_rank_keys<'a>(entries: Vec<KeyEntry<'a>>, partial: &str) -> Vec<KeyEntry<'a>> {
    if partial.is_empty() {
        return entries.into_iter().take(MAX_SUGGESTIONS).collect();
    }

    let mut scored: Vec<(u8, usize, KeyEntry<'a>)> = entries
        .into_iter()
        .enumerate()
        .filter_map(|(idx, entry)| {
            match_score(&entry.key, partial).map(|score| (score, idx, entry))
        })
        .collect();

    scored.sort_by_key(|(score, idx, _)| (*score, *idx));
    scored
        .into_iter()
        .take(MAX_SUGGESTIONS)
        .map(|(_, _, entry)| entry)
        .collect()
}

/// Evaluate a JSONPath string against a set of root nodes.
fn eval_path<'a>(roots: &[&'a Value], path_str: &str) -> Vec<&'a Value> {
    let trimmed = path_str.trim();
    if trimmed.is_empty() || trimmed == "$" {
        return roots.to_vec();
    }
    let Ok(parsed) = JsonPath::parse(trimmed) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for &r in roots {
        let matched = parsed.query(r);
        out.extend(matched.all());
    }
    out
}

/// Find the byte index of the innermost unclosed `[` in `prefix`, ignoring quoted strings.
fn find_unclosed_bracket(prefix: &str) -> Option<usize> {
    let mut stack: Vec<usize> = Vec::new();
    let mut in_quote: Option<char> = None;
    let mut escaped = false;

    for (idx, ch) in prefix.char_indices() {
        if let Some(q) = in_quote {
            if escaped {
                escaped = false;
                continue;
            }
            if ch == '\\' {
                escaped = true;
            } else if ch == q {
                in_quote = None;
            }
            continue;
        }

        match ch {
            '\'' | '"' => in_quote = Some(ch),
            '[' => stack.push(idx),
            ']' => {
                stack.pop();
            }
            _ => {}
        }
    }

    stack.pop()
}

/// Build array operator suggestions (e.g. `[*]`, `[0]`, `[-1]`, `[0:2]`, `[?(@.`).
fn build_array_operator_suggestions(
    nodes: &[&Value],
    replace_start_u16: usize,
    replace_end_u16: usize,
    partial_inside_bracket: Option<&str>,
) -> Vec<JsonPathSuggestItem> {
    let arrays: Vec<&Vec<Value>> = nodes
        .iter()
        .filter_map(|v| match v {
            Value::Array(arr) => Some(arr),
            _ => None,
        })
        .collect();
    if arrays.is_empty() {
        return Vec::new();
    }

    let first_arr = arrays[0];
    let has_objects = arrays
        .iter()
        .any(|arr| arr.iter().any(|item| matches!(item, Value::Object(_))));

    let mut ops: Vec<(&str, &str, String)> = vec![
        (
            "[*]",
            "*",
            if arrays.len() == 1 {
                format!("匹配所有数组元素（共 {} 项）", first_arr.len())
            } else {
                format!("匹配 {} 个数组的所有元素", arrays.len())
            },
        ),
        (
            "[0]",
            "0",
            first_arr
                .first()
                .map(|v| format!("首项 · {}", preview_single_value(v)))
                .unwrap_or_else(|| "提取第 1 项".to_string()),
        ),
        (
            "[-1]",
            "-1",
            first_arr
                .last()
                .map(|v| format!("末项 · {}", preview_single_value(v)))
                .unwrap_or_else(|| "提取最后 1 项".to_string()),
        ),
        ("[0:2]", "0:2", "数组切片（前 2 项）".to_string()),
    ];

    if has_objects {
        ops.push(("[?(@.", "?(@.", "按字段条件过滤数组元素".to_string()));
    }

    ops.into_iter()
        .filter(|(label, inner, _)| match partial_inside_bracket {
            Some(p) if !p.is_empty() => {
                inner.starts_with(p) || label.starts_with(&format!("[{p}"))
            }
            _ => true,
        })
        .map(|(label, _, detail)| JsonPathSuggestItem {
            label: label.to_string(),
            insert_text: label.to_string(),
            kind: JsonPathSuggestionKind::Operator,
            value_type: Some("operator".to_string()),
            detail: Some(detail),
            replace_start: replace_start_u16,
            replace_end: replace_end_u16,
        })
        .collect()
}

/// Build next-step continuations after a complete node path (e.g. `$.store`, `$.store.book[*]`).
fn build_next_step_suggestions(
    nodes: &[&Value],
    cursor_u16: usize,
    include_recursive_hint: bool,
) -> Vec<JsonPathSuggestItem> {
    let mut items = Vec::new();

    // Direct object keys
    let obj_keys = collect_object_keys(nodes);
    for entry in obj_keys.into_iter().take(MAX_SUGGESTIONS) {
        let seg = format_key_segment(&entry.key);
        let (value_type, detail) = summarize_values(&entry.values);
        items.push(JsonPathSuggestItem {
            label: seg.clone(),
            insert_text: seg,
            kind: JsonPathSuggestionKind::Key,
            value_type,
            detail,
            replace_start: cursor_u16,
            replace_end: cursor_u16,
        });
    }

    // Array operators
    items.extend(build_array_operator_suggestions(
        nodes, cursor_u16, cursor_u16, None,
    ));

    if include_recursive_hint && items.len() < MAX_SUGGESTIONS {
        items.push(JsonPathSuggestItem {
            label: "..".to_string(),
            insert_text: "..".to_string(),
            kind: JsonPathSuggestionKind::Operator,
            value_type: Some("operator".to_string()),
            detail: Some("递归搜索任意层级字段".to_string()),
            replace_start: cursor_u16,
            replace_end: cursor_u16,
        });
    }

    items.truncate(MAX_SUGGESTIONS);
    items
}

/// Suggest completions inside an unclosed `[?` filter expression.
fn suggest_inside_filter(
    full_expr: &str,
    prefix: &str,
    bracket_pos: usize,
    cursor_byte: usize,
    root: &Value,
) -> JsonPathSuggestResponse {
    let base_path = prefix[..bracket_pos].trim();
    let container_nodes = eval_path(&[root], if base_path.is_empty() { "$" } else { base_path });

    // `@` refers to each element of an array or each property value of an object.
    let mut at_nodes: Vec<&Value> = Vec::new();
    for node in &container_nodes {
        match node {
            Value::Array(arr) => {
                for item in arr.iter().take(200) {
                    at_nodes.push(item);
                }
            }
            Value::Object(obj) => {
                for v in obj.values().take(200) {
                    at_nodes.push(v);
                }
            }
            _ => {}
        }
    }

    if at_nodes.is_empty() {
        return empty_response();
    }

    let inside_start = bracket_pos + 2; // right after `[?`
    let inside = &prefix[inside_start..];
    let cursor_u16 = byte_to_utf16_offset(full_expr, cursor_byte);

    // 1. Check if the user is typing a comparison RHS value, e.g. `@.active == ` or `@.author == "Ma`
    if let Some(resp) = try_suggest_filter_rhs_values(full_expr, inside, inside_start, cursor_u16, &at_nodes) {
        return resp;
    }

    // 2. Check if the user just finished a `@.field ` followed by space -> suggest comparison operators
    if inside.ends_with(' ') {
        let trimmed_end = inside.trim_end();
        if let Some(at_rel) = extract_trailing_at_path(trimmed_end) {
            let field_values = eval_path(&at_nodes, &format!("${at_rel}"));
            let mut ops = build_filter_comparison_operators(&field_values, cursor_u16);
            if !ops.is_empty() {
                ops.truncate(MAX_SUGGESTIONS);
                return JsonPathSuggestResponse {
                    ok: true,
                    auto_highlight: true,
                    items: ops,
                };
            }
        }
    }

    // 3. Check if the user is actively typing an `@...` path at the end of `inside`
    if let Some(at_rel_start) = find_active_at_start(inside) {
        let at_abs_start = inside_start + at_rel_start;
        let at_slice = &prefix[at_abs_start..]; // starts with '@'
        let synthetic = format!("${}", &at_slice[1..]);
        let mut resp = suggest_path_segments(&synthetic, &synthetic, synthetic.len(), &at_nodes);
        // Remap UTF-16 offsets from `synthetic` back to `full_expr`
        let base_u16 = byte_to_utf16_offset(full_expr, at_abs_start);
        for item in &mut resp.items {
            item.replace_start += base_u16;
            item.replace_end += base_u16;
        }
        // Inside unclosed `[?`, keep auto_highlight true if items are keys/operators to complete
        if !resp.items.is_empty() && !resp.auto_highlight {
            // If user completed `@.field` (e.g., `@.price`), also offer comparison operators as next steps!
            let field_values = eval_path(&at_nodes, &synthetic);
            if !field_values.is_empty() {
                let comp_ops = build_filter_comparison_operators(&field_values, cursor_u16);
                for op in comp_ops {
                    let mut spaced = op;
                    spaced.insert_text = format!(" {}", spaced.insert_text);
                    spaced.label = spaced.insert_text.trim().to_string();
                    resp.items.push(spaced);
                }
                resp.items.truncate(MAX_SUGGESTIONS);
            }
        } else if resp.items.is_empty() {
            // Leaf field like `@.price` -> suggest comparison operators directly!
            let field_values = eval_path(&at_nodes, &synthetic);
            if !field_values.is_empty() {
                let mut items = Vec::new();
                for op in build_filter_comparison_operators(&field_values, cursor_u16) {
                    let mut spaced = op;
                    spaced.insert_text = format!(" {}", spaced.insert_text);
                    items.push(spaced);
                }
                return JsonPathSuggestResponse {
                    ok: true,
                    auto_highlight: false,
                    items,
                };
            }
        }
        return resp;
    }

    // 4. Right after `[?`, `[?(`, `&& `, `|| ` -> suggest `@.<key>` for element fields
    let trimmed = inside.trim_end();
    if trimmed.is_empty()
        || trimmed.ends_with('(')
        || trimmed.ends_with("&&")
        || trimmed.ends_with("||")
        || trimmed.ends_with('!')
    {
        let keys = collect_object_keys(&at_nodes);
        let items: Vec<JsonPathSuggestItem> = keys
            .into_iter()
            .take(MAX_SUGGESTIONS)
            .map(|entry| {
                let seg = format_key_segment(&entry.key);
                let text = format!("@{seg}");
                let (value_type, detail) = summarize_values(&entry.values);
                JsonPathSuggestItem {
                    label: text.clone(),
                    insert_text: text,
                    kind: JsonPathSuggestionKind::Key,
                    value_type,
                    detail,
                    replace_start: cursor_u16,
                    replace_end: cursor_u16,
                }
            })
            .collect();
        return JsonPathSuggestResponse {
            ok: true,
            auto_highlight: !items.is_empty(),
            items,
        };
    }

    empty_response()
}

/// Find the byte offset of an active `@...` token at the end of a filter snippet, if any.
fn find_active_at_start(inside: &str) -> Option<usize> {
    let mut in_single = false;
    let mut in_double = false;

    // Scan from start tracking the last `@` outside quotes whose tail has no
    // comparison/logical delimiters outside quotes/brackets.
    let mut last_at: Option<usize> = None;
    let mut escaped = false;
    for (idx, ch) in inside.char_indices() {
        if in_single || in_double {
            if escaped {
                escaped = false;
                continue;
            }
            if ch == '\\' {
                escaped = true;
            } else if (in_single && ch == '\'') || (in_double && ch == '"') {
                in_single = false;
                in_double = false;
            }
            continue;
        }
        match ch {
            '\'' => in_single = true,
            '"' => in_double = true,
            '@' => last_at = Some(idx),
            ' ' | '\t' | '=' | '!' | '<' | '>' | '&' | '|' | ')' | ',' => {
                last_at = None;
            }
            _ => {}
        }
    }
    last_at
}

/// Extract trailing `@.foo.bar` relative path (without `@`) from a trimmed filter expression.
fn extract_trailing_at_path(trimmed: &str) -> Option<&str> {
    let start = find_active_at_start(trimmed)?;
    let slice = &trimmed[start..];
    if slice.len() > 1 && slice.starts_with('@') {
        Some(&slice[1..])
    } else {
        None
    }
}

/// Suggest comparison operators tailored to the field's observed value types.
fn build_filter_comparison_operators(
    field_values: &[&Value],
    cursor_u16: usize,
) -> Vec<JsonPathSuggestItem> {
    let has_bool = field_values.iter().any(|v| matches!(v, Value::Bool(_)));
    let has_num = field_values.iter().any(|v| matches!(v, Value::Number(_)));
    let has_str = field_values.iter().any(|v| matches!(v, Value::String(_)));

    let mut ops: Vec<(&str, &str)> = Vec::new();
    if has_bool {
        ops.push(("== true", "等于 true"));
        ops.push(("== false", "等于 false"));
    } else if has_num {
        ops.push(("== ", "等于"));
        ops.push(("!= ", "不等于"));
        ops.push(("> ", "大于"));
        ops.push((">= ", "大于等于"));
        ops.push(("< ", "小于"));
        ops.push(("<= ", "小于等于"));
    } else if has_str {
        ops.push(("== ", "等于字符串"));
        ops.push(("!= ", "不等于字符串"));
    } else {
        ops.push(("== ", "等于"));
        ops.push(("!= ", "不等于"));
    }

    ops.into_iter()
        .map(|(op, desc)| JsonPathSuggestItem {
            label: op.trim().to_string(),
            insert_text: op.to_string(),
            kind: JsonPathSuggestionKind::Operator,
            value_type: Some("operator".to_string()),
            detail: Some(desc.to_string()),
            replace_start: cursor_u16,
            replace_end: cursor_u16,
        })
        .collect()
}

/// If `inside` ends with `<@path> <op> <partial_val>`, suggest distinct sample values from the JSON.
fn try_suggest_filter_rhs_values(
    full_expr: &str,
    inside: &str,
    inside_start: usize,
    cursor_u16: usize,
    at_nodes: &[&Value],
) -> Option<JsonPathSuggestResponse> {
    let operators = ["==", "!=", ">=", "<=", ">", "<"];
    let mut best: Option<(usize, &str)> = None;

    for op in operators {
        if let Some(pos) = inside.rfind(op) {
            let after = &inside[pos + op.len()..];
            // Must not have logical connectors after this operator
            if after.contains("&&") || after.contains("||") || after.contains(')') {
                continue;
            }
            // Must have a whitespace boundary or non-empty value after op (avoid matching `=` inside `==`)
            if best.map_or(true, |(prev_pos, prev_op)| {
                pos > prev_pos || (pos == prev_pos && op.len() > prev_op.len())
            }) {
                best = Some((pos, op));
            }
        }
    }

    let (op_pos, op) = best?;
    let lhs_trimmed = inside[..op_pos].trim_end();
    let at_rel = extract_trailing_at_path(lhs_trimmed)?;
    let rhs_raw = &inside[op_pos + op.len()..];
    // Require at least one space after operator OR some typed value so `=` alone doesn't trigger prematurely
    if rhs_raw.is_empty() {
        return None;
    }

    let rhs_leading_ws = rhs_raw.len() - rhs_raw.trim_start().len();
    let partial_val = rhs_raw.trim_start();
    let replace_start_byte = inside_start + op_pos + op.len() + rhs_leading_ws;
    let replace_start_u16 = byte_to_utf16_offset(full_expr, replace_start_byte);

    let field_values = eval_path(at_nodes, &format!("${at_rel}"));
    let mut seen: HashSet<String> = HashSet::new();
    let mut items: Vec<JsonPathSuggestItem> = Vec::new();

    for val in field_values {
        let (literal, vtype) = match val {
            Value::String(s) => (
                format!("\"{}\"", escape_quoted_key(s, '"')),
                "string".to_string(),
            ),
            Value::Number(n) => (n.to_string(), "number".to_string()),
            Value::Bool(b) => (b.to_string(), "boolean".to_string()),
            Value::Null => ("null".to_string(), "null".to_string()),
            _ => continue,
        };

        if !seen.insert(literal.clone()) {
            continue;
        }

        if !partial_val.is_empty() {
            let p_clean = partial_val.trim_matches(|c| c == '"' || c == '\'');
            let l_clean = literal.trim_matches('"');
            if !literal.to_lowercase().contains(&partial_val.to_lowercase())
                && !l_clean.to_lowercase().contains(&p_clean.to_lowercase())
            {
                continue;
            }
        }

        items.push(JsonPathSuggestItem {
            label: literal.clone(),
            insert_text: literal,
            kind: JsonPathSuggestionKind::Value,
            value_type: Some(vtype),
            detail: Some("来自当前 JSON 的样本值".to_string()),
            replace_start: replace_start_u16,
            replace_end: cursor_u16,
        });

        if items.len() >= MAX_SUGGESTIONS {
            break;
        }
    }

    if items.is_empty() {
        return None;
    }

    Some(JsonPathSuggestResponse {
        ok: true,
        auto_highlight: true,
        items,
    })
}

/// Core segment completion for `$...` paths outside unclosed brackets.
fn suggest_path_segments(
    full_expr: &str,
    prefix: &str,
    cursor_byte: usize,
    roots: &[&Value],
) -> JsonPathSuggestResponse {
    let cursor_u16 = byte_to_utf16_offset(full_expr, cursor_byte);
    let trimmed = prefix.trim_start();

    // Case 1: Empty input
    if trimmed.is_empty() {
        let mut items = Vec::new();
        let obj_keys = collect_object_keys(roots);
        for entry in obj_keys.into_iter().take(MAX_SUGGESTIONS) {
            let seg = format_key_segment(&entry.key);
            let full = format!("${seg}");
            let (value_type, detail) = summarize_values(&entry.values);
            items.push(JsonPathSuggestItem {
                label: full.clone(),
                insert_text: full,
                kind: JsonPathSuggestionKind::Key,
                value_type,
                detail,
                replace_start: 0,
                replace_end: cursor_u16,
            });
        }
        for mut op in build_array_operator_suggestions(roots, 0, cursor_u16, None) {
            op.label = format!("${}", op.label);
            op.insert_text = format!("${}", op.insert_text);
            items.push(op);
        }
        if !items.is_empty() && items.len() < MAX_SUGGESTIONS {
            items.push(JsonPathSuggestItem {
                label: "$..".to_string(),
                insert_text: "$..".to_string(),
                kind: JsonPathSuggestionKind::Operator,
                value_type: Some("operator".to_string()),
                detail: Some("递归搜索任意层级字段".to_string()),
                replace_start: 0,
                replace_end: cursor_u16,
            });
        }
        items.truncate(MAX_SUGGESTIONS);
        return JsonPathSuggestResponse {
            ok: true,
            auto_highlight: false,
            items,
        };
    }

    // Case 2: User omitted leading `$` (e.g. typed `st` or `store`)
    if !trimmed.starts_with('$') {
        let obj_keys = filter_and_rank_keys(collect_object_keys(roots), trimmed);
        let items: Vec<JsonPathSuggestItem> = obj_keys
            .into_iter()
            .map(|entry| {
                let full = format!("${}", format_key_segment(&entry.key));
                let (value_type, detail) = summarize_values(&entry.values);
                JsonPathSuggestItem {
                    label: full.clone(),
                    insert_text: full,
                    kind: JsonPathSuggestionKind::Key,
                    value_type,
                    detail,
                    replace_start: 0,
                    replace_end: cursor_u16,
                }
            })
            .collect();
        return JsonPathSuggestResponse {
            ok: true,
            auto_highlight: !items.is_empty(),
            items,
        };
    }

    // Case 3: Ends with `..` (recursive descent)
    if let Some(base_str) = prefix.strip_suffix("..") {
        let dot_start_u16 = byte_to_utf16_offset(full_expr, prefix.len() - 2);
        let base_nodes = eval_path(roots, if base_str.trim().is_empty() { "$" } else { base_str });
        let desc_keys = collect_descendant_keys(&base_nodes);
        let items: Vec<JsonPathSuggestItem> = desc_keys
            .into_iter()
            .take(MAX_SUGGESTIONS)
            .map(|entry| {
                let (label, insert_text) = if is_shorthand_key(&entry.key) {
                    (entry.key.clone(), format!("..{}", entry.key))
                } else {
                    let escaped = format!("['{}']", escape_quoted_key(&entry.key, '\''));
                    (escaped.clone(), format!("..{escaped}"))
                };
                let (value_type, detail) = summarize_values(&entry.values);
                JsonPathSuggestItem {
                    label,
                    insert_text,
                    kind: JsonPathSuggestionKind::RecursiveKey,
                    value_type,
                    detail,
                    replace_start: dot_start_u16,
                    replace_end: cursor_u16,
                }
            })
            .collect();
        return JsonPathSuggestResponse {
            ok: true,
            auto_highlight: !items.is_empty(),
            items,
        };
    }

    // Case 4: Ends with single `.`
    if let Some(base_str) = prefix.strip_suffix('.') {
        let dot_start_u16 = byte_to_utf16_offset(full_expr, prefix.len() - 1);
        let base_nodes = eval_path(roots, base_str);
        let mut items = Vec::new();

        // Direct object keys
        let obj_keys = collect_object_keys(&base_nodes);
        for entry in obj_keys.into_iter().take(MAX_SUGGESTIONS) {
            let insert_text = format_key_segment(&entry.key);
            let label = if is_shorthand_key(&entry.key) {
                entry.key.clone()
            } else {
                insert_text.clone()
            };
            let (value_type, detail) = summarize_values(&entry.values);
            items.push(JsonPathSuggestItem {
                label,
                insert_text,
                kind: JsonPathSuggestionKind::Key,
                value_type,
                detail,
                replace_start: dot_start_u16,
                replace_end: cursor_u16,
            });
        }

        // If base_nodes contain Arrays (e.g. user typed `$.store.book.`), helpfully offer `[*]` and `[*].<field>`
        let arr_elem_keys = collect_array_element_keys(&base_nodes);
        if !arr_elem_keys.is_empty() || base_nodes.iter().any(|n| matches!(n, Value::Array(_))) {
            let array_ops = build_array_operator_suggestions(&base_nodes, dot_start_u16, cursor_u16, None);
            if let Some(wildcard) = array_ops.into_iter().next() {
                items.push(wildcard);
            }
            for entry in arr_elem_keys.into_iter().take(MAX_SUGGESTIONS) {
                let seg = format!("[*]{}", format_key_segment(&entry.key));
                let (value_type, detail) = summarize_values(&entry.values);
                items.push(JsonPathSuggestItem {
                    label: seg.clone(),
                    insert_text: seg,
                    kind: JsonPathSuggestionKind::Key,
                    value_type,
                    detail,
                    replace_start: dot_start_u16,
                    replace_end: cursor_u16,
                });
            }
        }

        items.truncate(MAX_SUGGESTIONS);
        return JsonPathSuggestResponse {
            ok: true,
            auto_highlight: !items.is_empty(),
            items,
        };
    }

    // Case 5: Ends with `$`, `]`, or `*` -> complete node path; suggest next-step continuations
    if prefix.ends_with('$') || prefix.ends_with(']') || prefix.ends_with('*') {
        let matched = eval_path(roots, prefix);
        let items = build_next_step_suggestions(&matched, cursor_u16, prefix.trim() == "$");
        return JsonPathSuggestResponse {
            ok: true,
            auto_highlight: false,
            items,
        };
    }

    // Case 6: Trailing identifier after `.` or `..` (e.g. `$.st`, `$.store`, `$..pri`)
    let ident_start = prefix
        .rfind(['.', '[', ']', '$'])
        .map(|i| i + 1)
        .unwrap_or(0);
    let partial = &prefix[ident_start..];

    // Check if preceded by `..` (UTF-8 safe check)
    if prefix[..ident_start].ends_with("..") {
        let dot_start_byte = ident_start - 2;
        let dot_start_u16 = byte_to_utf16_offset(full_expr, dot_start_byte);
        let base_str = &prefix[..dot_start_byte];
        let base_nodes = eval_path(roots, if base_str.trim().is_empty() { "$" } else { base_str });
        let all_desc = collect_descendant_keys(&base_nodes);
        let exact_exists = all_desc.iter().any(|e| e.key == partial);

        if !exact_exists {
            let filtered = filter_and_rank_keys(all_desc, partial);
            let items: Vec<JsonPathSuggestItem> = filtered
                .into_iter()
                .map(|entry| {
                    let (label, insert_text) = if is_shorthand_key(&entry.key) {
                        (entry.key.clone(), format!("..{}", entry.key))
                    } else {
                        let escaped = format!("['{}']", escape_quoted_key(&entry.key, '\''));
                        (escaped.clone(), format!("..{escaped}"))
                    };
                    let (value_type, detail) = summarize_values(&entry.values);
                    JsonPathSuggestItem {
                        label,
                        insert_text,
                        kind: JsonPathSuggestionKind::RecursiveKey,
                        value_type,
                        detail,
                        replace_start: dot_start_u16,
                        replace_end: cursor_u16,
                    }
                })
                .collect();
            return JsonPathSuggestResponse {
                ok: true,
                auto_highlight: !items.is_empty(),
                items,
            };
        }

        // Exact recursive match: show any longer matching keys + next-step continuations, with auto_highlight = false
        let mut items = Vec::new();
        for entry in filter_and_rank_keys(all_desc, partial) {
            if entry.key == partial {
                continue;
            }
            let (label, insert_text) = if is_shorthand_key(&entry.key) {
                (entry.key.clone(), format!("..{}", entry.key))
            } else {
                let escaped = format!("['{}']", escape_quoted_key(&entry.key, '\''));
                (escaped.clone(), format!("..{escaped}"))
            };
            let (value_type, detail) = summarize_values(&entry.values);
            items.push(JsonPathSuggestItem {
                label,
                insert_text,
                kind: JsonPathSuggestionKind::RecursiveKey,
                value_type,
                detail,
                replace_start: dot_start_u16,
                replace_end: cursor_u16,
            });
        }
        let current_nodes = eval_path(roots, prefix);
        items.extend(build_next_step_suggestions(&current_nodes, cursor_u16, false));
        items.truncate(MAX_SUGGESTIONS);
        return JsonPathSuggestResponse {
            ok: true,
            auto_highlight: false,
            items,
        };
    }

    // Preceded by single `.` (UTF-8 safe check)
    if prefix[..ident_start].ends_with('.') {
        let dot_start_byte = ident_start - 1;
        let dot_start_u16 = byte_to_utf16_offset(full_expr, dot_start_byte);
        let base_str = &prefix[..dot_start_byte];
        let base_nodes = eval_path(roots, base_str);
        let all_keys = collect_object_keys(&base_nodes);
        let exact_exists = all_keys.iter().any(|e| e.key == partial);

        if !exact_exists {
            let mut items = Vec::new();
            for entry in filter_and_rank_keys(all_keys, partial) {
                let insert_text = format_key_segment(&entry.key);
                let label = if is_shorthand_key(&entry.key) {
                    entry.key.clone()
                } else {
                    insert_text.clone()
                };
                let (value_type, detail) = summarize_values(&entry.values);
                items.push(JsonPathSuggestItem {
                    label,
                    insert_text,
                    kind: JsonPathSuggestionKind::Key,
                    value_type,
                    detail,
                    replace_start: dot_start_u16,
                    replace_end: cursor_u16,
                });
            }

            // Also check array element keys if user typed `$.store.book.au`
            let arr_keys = filter_and_rank_keys(collect_array_element_keys(&base_nodes), partial);
            for entry in arr_keys {
                let seg = format!("[*]{}", format_key_segment(&entry.key));
                let (value_type, detail) = summarize_values(&entry.values);
                items.push(JsonPathSuggestItem {
                    label: seg.clone(),
                    insert_text: seg,
                    kind: JsonPathSuggestionKind::Key,
                    value_type,
                    detail,
                    replace_start: dot_start_u16,
                    replace_end: cursor_u16,
                });
            }

            items.truncate(MAX_SUGGESTIONS);
            return JsonPathSuggestResponse {
                ok: true,
                auto_highlight: !items.is_empty(),
                items,
            };
        }

        // Exact key match (e.g. `$.store` or `$.store.book` or `$.store.book[*].author`)
        let mut items = Vec::new();
        for entry in filter_and_rank_keys(all_keys, partial) {
            if entry.key == partial {
                continue;
            }
            let insert_text = format_key_segment(&entry.key);
            let label = if is_shorthand_key(&entry.key) {
                entry.key.clone()
            } else {
                insert_text.clone()
            };
            let (value_type, detail) = summarize_values(&entry.values);
            items.push(JsonPathSuggestItem {
                label,
                insert_text,
                kind: JsonPathSuggestionKind::Key,
                value_type,
                detail,
                replace_start: dot_start_u16,
                replace_end: cursor_u16,
            });
        }

        let current_nodes = eval_path(roots, prefix);
        items.extend(build_next_step_suggestions(&current_nodes, cursor_u16, false));
        items.truncate(MAX_SUGGESTIONS);

        return JsonPathSuggestResponse {
            ok: true,
            auto_highlight: false,
            items,
        };
    }

    empty_response()
}

/// Generate context-aware JSONPath completion suggestions from the actual JSON document.
pub fn suggest_json_path(req: JsonPathSuggestRequest) -> JsonPathSuggestResponse {
    if req.input.trim().is_empty() {
        return empty_response();
    }

    let root = match serde_json::from_str::<Value>(&req.input) {
        Ok(v) => v,
        Err(_) => return empty_response(),
    };

    let expr = req.expression.as_str();
    let cursor_byte = match req.cursor {
        Some(u16_off) => utf16_to_byte_offset(expr, u16_off),
        None => expr.len(),
    };
    let prefix = &expr[..cursor_byte];

    // Check if cursor is inside an unclosed `[`
    if let Some(bracket_pos) = find_unclosed_bracket(prefix) {
        let inside = &prefix[bracket_pos + 1..];

        // Inside filter `[?...`
        if inside.starts_with('?') {
            return suggest_inside_filter(expr, prefix, bracket_pos, cursor_byte, &root);
        }

        let base_path = prefix[..bracket_pos].trim();
        let base_nodes = eval_path(&[&root], if base_path.is_empty() { "$" } else { base_path });
        let bracket_u16 = byte_to_utf16_offset(expr, bracket_pos);
        let cursor_u16 = byte_to_utf16_offset(expr, cursor_byte);

        // Quoted key inside bracket: `$['st` or `$["st`
        if let Some(first_ch) = inside.chars().next() {
            if first_ch == '\'' || first_ch == '"' {
                let partial = &inside[1..];
                let keys = filter_and_rank_keys(collect_object_keys(&base_nodes), partial);
                let items: Vec<JsonPathSuggestItem> = keys
                    .into_iter()
                    .map(|entry| {
                        let escaped = escape_quoted_key(&entry.key, first_ch);
                        let insert_text = format!("[{first_ch}{escaped}{first_ch}]");
                        let (value_type, detail) = summarize_values(&entry.values);
                        JsonPathSuggestItem {
                            label: entry.key,
                            insert_text,
                            kind: JsonPathSuggestionKind::Key,
                            value_type,
                            detail,
                            replace_start: bracket_u16,
                            replace_end: cursor_u16,
                        }
                    })
                    .collect();
                return JsonPathSuggestResponse {
                    ok: true,
                    auto_highlight: !items.is_empty(),
                    items,
                };
            }
        }

        // Unquoted bracket: `$[` or `$.store.book[` or `$.store.book[0`
        let mut items = build_array_operator_suggestions(
            &base_nodes,
            bracket_u16,
            cursor_u16,
            Some(inside),
        );

        let obj_keys = filter_and_rank_keys(collect_object_keys(&base_nodes), inside);
        for entry in obj_keys {
            let escaped = escape_quoted_key(&entry.key, '\'');
            let insert_text = format!("['{escaped}']");
            let (value_type, detail) = summarize_values(&entry.values);
            items.push(JsonPathSuggestItem {
                label: insert_text.clone(),
                insert_text,
                kind: JsonPathSuggestionKind::Key,
                value_type,
                detail,
                replace_start: bracket_u16,
                replace_end: cursor_u16,
            });
        }

        // If object nodes exist and user hasn't typed anything after `[`, also offer `[*]`
        if inside.is_empty()
            && base_nodes.iter().any(|n| matches!(n, Value::Object(_)))
            && !items.iter().any(|i| i.insert_text == "[*]")
        {
            items.push(JsonPathSuggestItem {
                label: "[*]".to_string(),
                insert_text: "[*]".to_string(),
                kind: JsonPathSuggestionKind::Operator,
                value_type: Some("operator".to_string()),
                detail: Some("匹配对象的所有属性值".to_string()),
                replace_start: bracket_u16,
                replace_end: cursor_u16,
            });
        }

        items.truncate(MAX_SUGGESTIONS);
        return JsonPathSuggestResponse {
            ok: true,
            auto_highlight: !items.is_empty(),
            items,
        };
    }

    suggest_path_segments(expr, prefix, cursor_byte, &[&root])
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_DOC: &str = r#"{
        "requestId": "req_mtools_demo",
        "snowflakeId": 1234567890123456789,
        "key with space": 42,
        "first-name": "Ada",
        "中文键": "你好",
        "store": {
            "book": [
                { "id": 1234567890123456789, "author": "Martin Kleppmann", "title": "DDIA", "price": 8.95, "active": true },
                { "id": 1844674407370955161, "author": "Steve Klabnik", "title": "The Rust Book", "price": 14.5, "active": false }
            ],
            "storeInfo": { "open": true }
        },
        "items": [
            { "name": "Keyboard", "count": 1, "price": 199 }
        ]
    }"#;

    fn apply_item(expr: &str, item: &JsonPathSuggestItem) -> String {
        let u16s: Vec<u16> = expr.encode_utf16().collect();
        let mut out: Vec<u16> = Vec::new();
        out.extend_from_slice(&u16s[..item.replace_start]);
        out.extend(item.insert_text.encode_utf16());
        out.extend_from_slice(&u16s[item.replace_end..]);
        String::from_utf16(&out).unwrap()
    }

    #[test]
    fn suggests_root_keys_and_escapes_special_keys() {
        let resp = suggest_json_path(JsonPathSuggestRequest {
            input: SAMPLE_DOC.to_string(),
            expression: "$.".to_string(),
            cursor: None,
        });
        assert!(resp.ok);
        assert!(resp.auto_highlight);

        let labels: Vec<&str> = resp.items.iter().map(|i| i.label.as_str()).collect();
        assert!(labels.contains(&"requestId"));
        assert!(labels.contains(&"store"));
        assert!(labels.contains(&"中文键"));
        assert!(labels.contains(&"['key with space']"));
        assert!(labels.contains(&"['first-name']"));

        // Every suggested completion must produce valid RFC 9535 JSONPath!
        for item in &resp.items {
            let completed = apply_item("$.", item);
            assert!(
                JsonPath::parse(&completed).is_ok(),
                "invalid JSONPath generated: {completed}"
            );
        }
    }

    #[test]
    fn filters_partial_keys_and_preserves_snowflake_preview() {
        let resp = suggest_json_path(JsonPathSuggestRequest {
            input: SAMPLE_DOC.to_string(),
            expression: "$.snow".to_string(),
            cursor: None,
        });
        assert!(resp.ok);
        assert!(resp.auto_highlight);
        assert_eq!(resp.items.len(), 1);
        assert_eq!(resp.items[0].label, "snowflakeId");
        assert_eq!(resp.items[0].value_type.as_deref(), Some("number"));
        assert_eq!(
            resp.items[0].detail.as_deref(),
            Some("1234567890123456789")
        );
        assert_eq!(apply_item("$.snow", &resp.items[0]), "$.snowflakeId");
    }

    #[test]
    fn exact_match_shows_continuations_without_auto_highlight() {
        let resp = suggest_json_path(JsonPathSuggestRequest {
            input: SAMPLE_DOC.to_string(),
            expression: "$.store".to_string(),
            cursor: None,
        });
        assert!(resp.ok);
        assert!(!resp.auto_highlight);
        let labels: Vec<&str> = resp.items.iter().map(|i| i.label.as_str()).collect();
        assert!(labels.contains(&".book"));
        assert!(labels.contains(&".storeInfo"));
        assert_eq!(
            apply_item("$.store", resp.items.iter().find(|i| i.label == ".book").unwrap()),
            "$.store.book"
        );
    }

    #[test]
    fn leaf_exact_match_returns_empty_suggestions() {
        let resp = suggest_json_path(JsonPathSuggestRequest {
            input: SAMPLE_DOC.to_string(),
            expression: "$.store.book[*].author".to_string(),
            cursor: None,
        });
        assert!(resp.ok);
        assert!(!resp.auto_highlight);
        assert!(resp.items.is_empty());
    }

    #[test]
    fn suggests_array_operators_and_dot_fallback_on_arrays() {
        let resp_bracket = suggest_json_path(JsonPathSuggestRequest {
            input: SAMPLE_DOC.to_string(),
            expression: "$.store.book[".to_string(),
            cursor: None,
        });
        assert!(resp_bracket.ok);
        assert!(resp_bracket.auto_highlight);
        let labels: Vec<&str> = resp_bracket.items.iter().map(|i| i.label.as_str()).collect();
        assert!(labels.contains(&"[*]"));
        assert!(labels.contains(&"[0]"));
        assert!(labels.contains(&"[-1]"));
        assert!(labels.contains(&"[?(@."));

        // User typed `$.store.book.` -> helpfully suggests `[*]` and `[*].author` etc.
        let resp_dot = suggest_json_path(JsonPathSuggestRequest {
            input: SAMPLE_DOC.to_string(),
            expression: "$.store.book.".to_string(),
            cursor: None,
        });
        assert!(resp_dot.ok);
        assert!(resp_dot.auto_highlight);
        let dot_labels: Vec<&str> = resp_dot.items.iter().map(|i| i.label.as_str()).collect();
        assert!(dot_labels.contains(&"[*]"));
        assert!(dot_labels.contains(&"[*].author"));
        let author_item = resp_dot
            .items
            .iter()
            .find(|i| i.label == "[*].author")
            .unwrap();
        assert_eq!(apply_item("$.store.book.", author_item), "$.store.book[*].author");
    }

    #[test]
    fn suggests_recursive_descent_keys() {
        let resp = suggest_json_path(JsonPathSuggestRequest {
            input: SAMPLE_DOC.to_string(),
            expression: "$..pri".to_string(),
            cursor: None,
        });
        assert!(resp.ok);
        assert!(resp.auto_highlight);
        assert_eq!(resp.items.len(), 1);
        assert_eq!(resp.items[0].label, "price");
        assert_eq!(resp.items[0].kind, JsonPathSuggestionKind::RecursiveKey);
        assert_eq!(apply_item("$..pri", &resp.items[0]), "$..price");
    }

    #[test]
    fn suggests_quoted_bracket_keys() {
        let resp = suggest_json_path(JsonPathSuggestRequest {
            input: SAMPLE_DOC.to_string(),
            expression: "$['key".to_string(),
            cursor: None,
        });
        assert!(resp.ok);
        assert!(resp.auto_highlight);
        assert_eq!(resp.items.len(), 1);
        assert_eq!(resp.items[0].label, "key with space");
        assert_eq!(apply_item("$['key", &resp.items[0]), "$['key with space']");
    }

    #[test]
    fn suggests_filter_fields_and_rhs_values() {
        let resp_fields = suggest_json_path(JsonPathSuggestRequest {
            input: SAMPLE_DOC.to_string(),
            expression: "$.store.book[?(@.".to_string(),
            cursor: None,
        });
        assert!(resp_fields.ok);
        assert!(resp_fields.auto_highlight);
        let field_labels: Vec<&str> = resp_fields.items.iter().map(|i| i.label.as_str()).collect();
        assert!(field_labels.contains(&"author"));
        assert!(field_labels.contains(&"price"));
        assert!(field_labels.contains(&"active"));

        let author_item = resp_fields.items.iter().find(|i| i.label == "author").unwrap();
        assert_eq!(
            apply_item("$.store.book[?(@.", author_item),
            "$.store.book[?(@.author"
        );

        // Chained condition after `&& @.`
        let resp_chained = suggest_json_path(JsonPathSuggestRequest {
            input: SAMPLE_DOC.to_string(),
            expression: "$.store.book[?(@.price < 10 && @.ac".to_string(),
            cursor: None,
        });
        assert!(resp_chained.ok);
        assert_eq!(resp_chained.items.len(), 1);
        assert_eq!(
            apply_item("$.store.book[?(@.price < 10 && @.ac", &resp_chained.items[0]),
            "$.store.book[?(@.price < 10 && @.active"
        );

        // RHS sample value suggestion
        let resp_val = suggest_json_path(JsonPathSuggestRequest {
            input: SAMPLE_DOC.to_string(),
            expression: "$.store.book[?(@.active == ".to_string(),
            cursor: None,
        });
        assert!(resp_val.ok);
        let vals: Vec<&str> = resp_val.items.iter().map(|i| i.label.as_str()).collect();
        assert!(vals.contains(&"true"));
        assert!(vals.contains(&"false"));
    }

    #[test]
    fn handles_unicode_utf16_cursor_offsets_accurately() {
        let doc = r#"{"中文对象":{"子字段":123}}"#;
        let expr = "$.中文对象.子";
        let cursor_u16 = expr.encode_utf16().count();
        let resp = suggest_json_path(JsonPathSuggestRequest {
            input: doc.to_string(),
            expression: expr.to_string(),
            cursor: Some(cursor_u16),
        });
        assert!(resp.ok);
        assert_eq!(resp.items.len(), 1);
        assert_eq!(apply_item(expr, &resp.items[0]), "$.中文对象.子字段");
    }

    #[test]
    fn handles_invalid_json_gracefully() {
        let resp = suggest_json_path(JsonPathSuggestRequest {
            input: "{invalid json".to_string(),
            expression: "$.".to_string(),
            cursor: None,
        });
        assert!(resp.ok);
        assert!(resp.items.is_empty());
    }
}
