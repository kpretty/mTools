mod suggest;

pub use suggest::{
    suggest_json_path, JsonPathSuggestItem, JsonPathSuggestRequest, JsonPathSuggestResponse,
    JsonPathSuggestionKind,
};

use mtools_core::{IndentStyle, ToolMetadata, ToolModule};
use serde::{Deserialize, Serialize};
use serde_json::ser::{PrettyFormatter, Serializer};
use serde_json::{Map, Value};
use serde_json_path::JsonPath;

/// Independent module 1: JSON formatter & RFC 9535 JSONPath filter.
pub struct JsonFormatTool;

impl ToolModule for JsonFormatTool {
    fn metadata(&self) -> ToolMetadata {
        ToolMetadata {
            id: "json-formatter",
            name: "JSON 格式化与筛选",
            category: "json",
            description: "自动格式化校验、压缩反转义与 JSONPath 智能补全筛选",
            version: env!("CARGO_PKG_VERSION"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum FormatMode {
    #[default]
    Pretty,
    Minify,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JsonFormatRequest {
    pub input: String,
    #[serde(default)]
    pub mode: FormatMode,
    #[serde(default)]
    pub indent: IndentStyle,
    #[serde(default)]
    pub sort_keys: bool,
    #[serde(default)]
    pub unescape: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JsonFormatError {
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub column: Option<usize>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JsonFormatStats {
    pub bytes: usize,
    pub lines: usize,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JsonFormatResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonFormatError>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stats: Option<JsonFormatStats>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JsonPathQueryRequest {
    pub input: String,
    pub expression: String,
    #[serde(default)]
    pub indent: IndentStyle,
    #[serde(default)]
    pub unwrap_single: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum JsonPathErrorType {
    InvalidJson,
    InvalidJsonpath,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JsonPathQueryError {
    #[serde(rename = "type")]
    pub error_type: JsonPathErrorType,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JsonPathQueryResponse {
    pub ok: bool,
    pub match_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonPathQueryError>,
}

fn serialize_value<T: Serialize + ?Sized>(
    value: &T,
    mode: FormatMode,
    indent: IndentStyle,
) -> Result<String, serde_json::Error> {
    match mode {
        FormatMode::Minify => serde_json::to_string(value),
        FormatMode::Pretty => {
            let mut buf = Vec::new();
            let formatter = PrettyFormatter::with_indent(indent.as_bytes());
            let mut serializer = Serializer::with_formatter(&mut buf, formatter);
            value.serialize(&mut serializer)?;
            // serde_json always emits valid UTF-8.
            Ok(String::from_utf8(buf).expect("serde_json output must be valid UTF-8"))
        }
    }
}

fn sort_value_keys(value: Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut entries: Vec<(String, Value)> = map
                .into_iter()
                .map(|(k, v)| (k, sort_value_keys(v)))
                .collect();
            entries.sort_by(|a, b| a.0.cmp(&b.0));
            let mut sorted = Map::with_capacity(entries.len());
            for (k, v) in entries {
                sorted.insert(k, v);
            }
            Value::Object(sorted)
        }
        Value::Array(items) => Value::Array(items.into_iter().map(sort_value_keys).collect()),
        other => other,
    }
}

fn try_unescape_raw_json(raw: &str) -> Option<Value> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    // Attempt 1: wrap unquoted escaped JSON string (e.g. `{\"a\": 1}`) in quotes and parse as JSON string.
    let wrapped = format!("\"{}\"", trimmed.replace('\r', "\\r").replace('\n', "\\n"));
    if let Ok(unescaped) = serde_json::from_str::<String>(&wrapped) {
        if let Ok(parsed) = serde_json::from_str::<Value>(&unescaped) {
            return Some(parsed);
        }
    }

    None
}

fn parse_with_optional_unescape(input: &str, unescape: bool) -> Result<Value, serde_json::Error> {
    let direct = serde_json::from_str::<Value>(input);
    if !unescape {
        return direct;
    }

    match direct {
        Ok(mut val) => {
            // Unwrap JSON-encoded string layers (e.g., `"{\"a\":1}"` -> `{"a":1}`), up to 5 layers.
            for _ in 0..5 {
                match &val {
                    Value::String(inner) => {
                        let inner_trimmed = inner.trim();
                        if inner_trimmed.is_empty() {
                            break;
                        }
                        if let Ok(parsed_inner) = serde_json::from_str::<Value>(inner_trimmed) {
                            val = parsed_inner;
                        } else {
                            break;
                        }
                    }
                    _ => break,
                }
            }
            Ok(val)
        }
        Err(original_err) => {
            if let Some(mut val) = try_unescape_raw_json(input) {
                for _ in 0..4 {
                    if let Value::String(inner) = &val {
                        if let Ok(parsed_inner) = serde_json::from_str::<Value>(inner.trim()) {
                            val = parsed_inner;
                            continue;
                        }
                    }
                    break;
                }
                Ok(val)
            } else {
                Err(original_err)
            }
        }
    }
}

/// Format, minify, validate, sort keys, or unescape a JSON string.
pub fn format_json(req: JsonFormatRequest) -> JsonFormatResponse {
    if req.input.trim().is_empty() {
        return JsonFormatResponse {
            ok: false,
            output: None,
            error: Some(JsonFormatError {
                message: "输入内容为空，请粘贴或输入 JSON 字符串".to_string(),
                line: Some(1),
                column: Some(1),
            }),
            stats: None,
        };
    }

    let parsed = match parse_with_optional_unescape(&req.input, req.unescape) {
        Ok(v) => v,
        Err(err) => {
            return JsonFormatResponse {
                ok: false,
                output: None,
                error: Some(JsonFormatError {
                    message: err.to_string(),
                    line: Some(err.line()),
                    column: Some(err.column()),
                }),
                stats: None,
            };
        }
    };

    let processed = if req.sort_keys {
        sort_value_keys(parsed)
    } else {
        parsed
    };

    match serialize_value(&processed, req.mode, req.indent) {
        Ok(output) => {
            let bytes = output.len();
            let lines = output.lines().count().max(1);
            JsonFormatResponse {
                ok: true,
                output: Some(output),
                error: None,
                stats: Some(JsonFormatStats { bytes, lines }),
            }
        }
        Err(err) => JsonFormatResponse {
            ok: false,
            output: None,
            error: Some(JsonFormatError {
                message: err.to_string(),
                line: None,
                column: None,
            }),
            stats: None,
        },
    }
}

/// Execute an RFC 9535 JSONPath expression against a JSON document.
pub fn query_json_path(req: JsonPathQueryRequest) -> JsonPathQueryResponse {
    let value = match serde_json::from_str::<Value>(&req.input) {
        Ok(v) => v,
        Err(err) => {
            return JsonPathQueryResponse {
                ok: false,
                match_count: 0,
                output: None,
                error: Some(JsonPathQueryError {
                    error_type: JsonPathErrorType::InvalidJson,
                    message: format!(
                        "JSON 语法错误（第 {} 行，第 {} 列）：{}",
                        err.line(),
                        err.column(),
                        err
                    ),
                }),
            };
        }
    };

    let trimmed_expr = req.expression.trim();
    if trimmed_expr.is_empty() {
        let output = serialize_value(&value, FormatMode::Pretty, req.indent).ok();
        return JsonPathQueryResponse {
            ok: true,
            match_count: 1,
            output,
            error: None,
        };
    }

    let path = match JsonPath::parse(trimmed_expr) {
        Ok(p) => p,
        Err(err) => {
            return JsonPathQueryResponse {
                ok: false,
                match_count: 0,
                output: None,
                error: Some(JsonPathQueryError {
                    error_type: JsonPathErrorType::InvalidJsonpath,
                    message: format!("JSONPath 语法错误：{err}"),
                }),
            };
        }
    };

    let matched = path.query(&value);
    let nodes = matched.all();
    let match_count = nodes.len();

    let serialized = if match_count == 1 && req.unwrap_single {
        serialize_value(nodes[0], FormatMode::Pretty, req.indent)
    } else {
        serialize_value(&nodes, FormatMode::Pretty, req.indent)
    };

    match serialized {
        Ok(output) => JsonPathQueryResponse {
            ok: true,
            match_count,
            output: Some(output),
            error: None,
        },
        Err(err) => JsonPathQueryResponse {
            ok: false,
            match_count: 0,
            output: None,
            error: Some(JsonPathQueryError {
                error_type: JsonPathErrorType::InvalidJson,
                message: err.to_string(),
            }),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_pretty_and_preserves_key_order_by_default() {
        let resp = format_json(JsonFormatRequest {
            input: r#"{"z":1,"a":2,"m":{"b":true,"a":null}}"#.to_string(),
            mode: FormatMode::Pretty,
            indent: IndentStyle::Space2,
            sort_keys: false,
            unescape: false,
        });
        assert!(resp.ok);
        let out = resp.output.unwrap();
        let expected = "{\n  \"z\": 1,\n  \"a\": 2,\n  \"m\": {\n    \"b\": true,\n    \"a\": null\n  }\n}";
        assert_eq!(out, expected);
        assert_eq!(resp.stats.unwrap().lines, 8);
    }

    #[test]
    fn sorts_keys_recursively_including_objects_inside_arrays() {
        let resp = format_json(JsonFormatRequest {
            input: r#"{"b":1,"a":[{"d":4,"c":3}]}"#.to_string(),
            mode: FormatMode::Pretty,
            indent: IndentStyle::Space2,
            sort_keys: true,
            unescape: false,
        });
        assert!(resp.ok);
        let expected = "{\n  \"a\": [\n    {\n      \"c\": 3,\n      \"d\": 4\n    }\n  ],\n  \"b\": 1\n}";
        assert_eq!(resp.output.unwrap(), expected);
    }

    #[test]
    fn preserves_64bit_integer_precision() {
        let resp = format_json(JsonFormatRequest {
            input: r#"{"id":1234567890123456789,"snowflake":1844674407370955161,"maxU64":18446744073709551615,"minI64":-9223372036854775808}"#.to_string(),
            mode: FormatMode::Pretty,
            indent: IndentStyle::Space2,
            sort_keys: false,
            unescape: false,
        });
        assert!(resp.ok);
        let out = resp.output.unwrap();
        assert!(out.contains("1234567890123456789"));
        assert!(out.contains("1844674407370955161"));
        assert!(out.contains("18446744073709551615"));
        assert!(out.contains("-9223372036854775808"));
    }

    #[test]
    fn preserves_beyond_64bit_numbers_and_high_precision_decimals() {
        let resp = format_json(JsonFormatRequest {
            input: r#"{"big":123456789012345678901234567890,"fp":0.1234567890123456789}"#.to_string(),
            mode: FormatMode::Pretty,
            indent: IndentStyle::Space2,
            sort_keys: false,
            unescape: false,
        });
        assert!(resp.ok);
        let out = resp.output.unwrap();
        assert!(out.contains("123456789012345678901234567890"), "got: {out}");
        assert!(out.contains("0.1234567890123456789"), "got: {out}");
    }

    #[test]
    fn queries_jsonpath_with_bracket_quotes_spaces_and_unicode_keys() {
        let doc = r#"{"alpha":1,"key with space":2,"中文":"你好","big":123456789012345678901234567890}"#;

        for (expr, expected) in [
            ("$['alpha']", "[\n  1\n]"),
            ("$[\"alpha\"]", "[\n  1\n]"),
            ("$['key with space']", "[\n  2\n]"),
            ("$['中文']", "[\n  \"你好\"\n]"),
            ("$['big']", "[\n  123456789012345678901234567890\n]"),
        ] {
            let res = query_json_path(JsonPathQueryRequest {
                input: doc.to_string(),
                expression: expr.to_string(),
                indent: IndentStyle::Space2,
                unwrap_single: false,
            });
            assert!(res.ok, "expr failed: {expr}, err: {:?}", res.error);
            assert_eq!(res.output.as_deref(), Some(expected), "expr: {expr}");
        }
    }

    #[test]
    fn minifies_and_supports_tab_indent() {
        let minified = format_json(JsonFormatRequest {
            input: "{\n  \"a\": 1,\n  \"b\": [2, 3]\n}".to_string(),
            mode: FormatMode::Minify,
            indent: IndentStyle::Space2,
            sort_keys: false,
            unescape: false,
        });
        assert!(minified.ok);
        assert_eq!(minified.output.unwrap(), r#"{"a":1,"b":[2,3]}"#);

        let tabbed = format_json(JsonFormatRequest {
            input: r#"{"a":1}"#.to_string(),
            mode: FormatMode::Pretty,
            indent: IndentStyle::Tab,
            sort_keys: false,
            unescape: false,
        });
        assert!(tabbed.ok);
        assert_eq!(tabbed.output.unwrap(), "{\n\t\"a\": 1\n}");
    }

    #[test]
    fn unescapes_quoted_and_raw_escaped_json() {
        let quoted = format_json(JsonFormatRequest {
            input: r#""{\"a\":1,\"msg\":\"hello\"}""#.to_string(),
            mode: FormatMode::Pretty,
            indent: IndentStyle::Space2,
            sort_keys: false,
            unescape: true,
        });
        assert!(quoted.ok);
        assert_eq!(quoted.output.unwrap(), "{\n  \"a\": 1,\n  \"msg\": \"hello\"\n}");

        let raw = format_json(JsonFormatRequest {
            input: r#"{\"a\":1,\"nested\":{\"ok\":true}}"#.to_string(),
            mode: FormatMode::Minify,
            indent: IndentStyle::Space2,
            sort_keys: false,
            unescape: true,
        });
        assert!(raw.ok);
        assert_eq!(raw.output.unwrap(), r#"{"a":1,"nested":{"ok":true}}"#);
    }

    #[test]
    fn reports_exact_line_and_column_on_invalid_json() {
        let resp = format_json(JsonFormatRequest {
            input: "{\n  \"a\": 1,\n  \"b\": \n}".to_string(),
            mode: FormatMode::Pretty,
            indent: IndentStyle::Space2,
            sort_keys: false,
            unescape: false,
        });
        assert!(!resp.ok);
        let err = resp.error.unwrap();
        assert_eq!(err.line, Some(4));
        assert_eq!(err.column, Some(1));
    }

    #[test]
    fn queries_jsonpath_expressions_and_unwrap_single() {
        let doc = r#"{
            "store": {
                "book": [
                    { "author": "Alice", "price": 8.5, "active": true, "id": 1234567890123456789 },
                    { "author": "Bob", "price": 15.0, "active": true, "id": 2 },
                    { "author": "Carol", "price": 6.0, "active": false, "id": 3 }
                ]
            },
            "items": [
                { "name": "pen", "count": 1 },
                { "name": "notebook", "count": 5 }
            ]
        }"#;

        // Wildcard
        let authors = query_json_path(JsonPathQueryRequest {
            input: doc.to_string(),
            expression: "$.store.book[*].author".to_string(),
            indent: IndentStyle::Space2,
            unwrap_single: false,
        });
        assert!(authors.ok);
        assert_eq!(authors.match_count, 3);
        assert!(authors.output.unwrap().contains("\"Alice\""));

        // Recursive descent
        let prices = query_json_path(JsonPathQueryRequest {
            input: doc.to_string(),
            expression: "$..price".to_string(),
            indent: IndentStyle::Space2,
            unwrap_single: false,
        });
        assert!(prices.ok);
        assert_eq!(prices.match_count, 3);

        // Filter expression with parentheses and boolean logic
        let filtered = query_json_path(JsonPathQueryRequest {
            input: doc.to_string(),
            expression: "$.store.book[?(@.price < 10 && @.active == true)].id".to_string(),
            indent: IndentStyle::Space2,
            unwrap_single: true,
        });
        assert!(filtered.ok);
        assert_eq!(filtered.match_count, 1);
        assert_eq!(filtered.output.unwrap(), "1234567890123456789");

        // Filter expression on items
        let items = query_json_path(JsonPathQueryRequest {
            input: doc.to_string(),
            expression: "$.items[?(@.count > 1)]".to_string(),
            indent: IndentStyle::Space2,
            unwrap_single: false,
        });
        assert!(items.ok);
        assert_eq!(items.match_count, 1);
        assert!(items.output.unwrap().contains("\"notebook\""));

        // Invalid JSONPath
        let bad = query_json_path(JsonPathQueryRequest {
            input: doc.to_string(),
            expression: "$.store.book[?invalid".to_string(),
            indent: IndentStyle::Space2,
            unwrap_single: false,
        });
        assert!(!bad.ok);
        assert_eq!(bad.error.unwrap().error_type, JsonPathErrorType::InvalidJsonpath);

        // Verify IPC JSON deserialization + numeric filter comparisons with `arbitrary_precision`
        let ipc_req: JsonPathQueryRequest = serde_json::from_str(
            r#"{"input":"{\"items\":[{\"v\":1},{\"v\":5},{\"v\":10}]}","expression":"$.items[?(@.v >= 5 && @.v <= 10)].v","indent":"space2","unwrapSingle":false}"#,
        )
        .expect("IPC request must deserialize cleanly under arbitrary_precision");
        let ipc_res = query_json_path(ipc_req);
        assert!(ipc_res.ok);
        assert_eq!(ipc_res.match_count, 2);
        assert_eq!(ipc_res.output.as_deref(), Some("[\n  5,\n  10\n]"));
    }
}
