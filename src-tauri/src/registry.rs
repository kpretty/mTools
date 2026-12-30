use mtools_core::{IndentStyle, ToolMetadata, ToolModule};
use tool_json_diff::{
    diff_json, format_side_json, FormatSingleJsonResponse, JsonDiffRequest, JsonDiffResponse,
    JsonDiffTool,
};
use tool_json_format::{
    format_json, query_json_path, JsonFormatRequest, JsonFormatResponse, JsonFormatTool,
    JsonPathQueryRequest, JsonPathQueryResponse,
};

/// Central registry for all independent backend tool crates.
///
/// Adding a new tool module only requires:
/// 1. Creating `crates/tools/tool-<name>/` implementing `mtools_core::ToolModule`
/// 2. Registering its module instance and IPC commands here (no other tool crate needs edits).
pub fn registered_modules() -> Vec<Box<dyn ToolModule>> {
    vec![Box::new(JsonFormatTool), Box::new(JsonDiffTool)]
}

#[tauri::command]
pub fn list_tool_modules() -> Vec<ToolMetadata> {
    registered_modules()
        .into_iter()
        .map(|module| module.metadata())
        .collect()
}

// --- Module 1: tool-json-format ---

#[tauri::command]
pub fn json_format(request: JsonFormatRequest) -> JsonFormatResponse {
    format_json(request)
}

#[tauri::command]
pub fn json_query_path(request: JsonPathQueryRequest) -> JsonPathQueryResponse {
    query_json_path(request)
}

// --- Module 2: tool-json-diff ---

#[tauri::command]
pub fn json_diff(request: JsonDiffRequest) -> JsonDiffResponse {
    diff_json(request)
}

#[tauri::command]
pub fn json_diff_format_side(input: String, indent: IndentStyle) -> FormatSingleJsonResponse {
    format_side_json(&input, indent)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn registry_contains_unique_mvp_modules() {
        let modules = registered_modules();
        assert_eq!(modules.len(), 2);
        let ids: HashSet<&'static str> = modules.iter().map(|m| m.metadata().id).collect();
        assert!(ids.contains("json-formatter"));
        assert!(ids.contains("json-diff"));
    }
}
