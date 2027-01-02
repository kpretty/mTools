use crate::fonts::{list_installed_fonts, ShellListFontsResponse};
use mtools_core::{IndentStyle, ToolMetadata, ToolModule};
use tool_json_diff::{
    diff_json, format_side_json, FormatSingleJsonResponse, JsonDiffRequest, JsonDiffResponse,
    JsonDiffTool,
};
use tool_json_format::{
    format_json, query_json_path, suggest_json_path, JsonFormatRequest, JsonFormatResponse,
    JsonFormatTool, JsonPathQueryRequest, JsonPathQueryResponse, JsonPathSuggestRequest,
    JsonPathSuggestResponse,
};
use tool_md5::{compute_md5, Md5HashRequest, Md5HashResponse, Md5Tool};
use tool_sql_formatter::{
    format_sql, list_templates as list_sql_templates, minify_sql, toggle_keyword_case,
    validate_sql, SqlFormatRequest, SqlFormatResponse, SqlFormatterTool, SqlKeywordCaseRequest,
    SqlKeywordCaseResponse, SqlMinifyRequest, SqlMinifyResponse, SqlTemplateInfo,
    SqlValidateRequest, SqlValidateResponse,
};
use tool_timestamp_converter::{
    batch_convert_timestamps, convert_timestamp, list_timezones, TimestampBatchRequest,
    TimestampBatchResponse, TimestampConvertRequest, TimestampConvertResponse,
    TimestampConverterTool, TimezoneOption,
};

/// Central registry for all independent backend tool crates.
///
/// Adding a new tool module only requires:
/// 1. Creating `crates/tools/tool-<name>/` implementing `mtools_core::ToolModule`
/// 2. Registering its module instance and IPC commands here (no other tool crate needs edits).
pub fn registered_modules() -> Vec<Box<dyn ToolModule>> {
    vec![
        Box::new(JsonFormatTool),
        Box::new(JsonDiffTool),
        Box::new(TimestampConverterTool),
        Box::new(SqlFormatterTool),
        Box::new(Md5Tool),
    ]
}

#[tauri::command]
pub fn list_tool_modules() -> Vec<ToolMetadata> {
    registered_modules()
        .into_iter()
        .map(|module| module.metadata())
        .collect()
}

// --- Shell Platform Commands ---

#[tauri::command]
pub async fn shell_list_fonts() -> ShellListFontsResponse {
    match tauri::async_runtime::spawn_blocking(list_installed_fonts).await {
        Ok(resp) => resp,
        Err(err) => ShellListFontsResponse::failure(
            "FONT_ENUMERATION_TASK_ERROR",
            format!("后台字体读取任务执行失败: {err}"),
        ),
    }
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

#[tauri::command]
pub fn json_suggest_path(request: JsonPathSuggestRequest) -> JsonPathSuggestResponse {
    suggest_json_path(request)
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

// --- Module 3: tool-timestamp-converter ---

#[tauri::command]
pub fn timestamp_list_timezones() -> Vec<TimezoneOption> {
    list_timezones()
}

#[tauri::command]
pub fn timestamp_convert(request: TimestampConvertRequest) -> TimestampConvertResponse {
    convert_timestamp(request)
}

#[tauri::command]
pub fn timestamp_batch_convert(request: TimestampBatchRequest) -> TimestampBatchResponse {
    batch_convert_timestamps(request)
}

// --- Module 4: tool-sql-formatter ---

#[tauri::command]
pub fn sql_list_templates() -> Vec<SqlTemplateInfo> {
    list_sql_templates()
}

#[tauri::command]
pub fn sql_format(request: SqlFormatRequest) -> SqlFormatResponse {
    format_sql(request)
}

#[tauri::command]
pub fn sql_minify(request: SqlMinifyRequest) -> SqlMinifyResponse {
    minify_sql(request)
}

#[tauri::command]
pub fn sql_toggle_keyword_case(request: SqlKeywordCaseRequest) -> SqlKeywordCaseResponse {
    toggle_keyword_case(request)
}

#[tauri::command]
pub fn sql_validate(request: SqlValidateRequest) -> SqlValidateResponse {
    validate_sql(request)
}

// --- Module 5: tool-md5 ---

#[tauri::command]
pub async fn md5_hash(request: Md5HashRequest) -> Md5HashResponse {
    match tauri::async_runtime::spawn_blocking(move || compute_md5(request)).await {
        Ok(resp) => resp,
        Err(err) => Md5HashResponse::internal_error(format!("后台 MD5 计算任务执行失败: {err}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn registry_contains_unique_modules() {
        let modules = registered_modules();
        assert_eq!(modules.len(), 5);
        let ids: HashSet<&'static str> = modules.iter().map(|m| m.metadata().id).collect();
        assert!(ids.contains("json-formatter"));
        assert!(ids.contains("json-diff"));
        assert!(ids.contains("timestamp-converter"));
        assert!(ids.contains("sql-formatter"));
        assert!(ids.contains("md5"));
    }
}
