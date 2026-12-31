use serde::{Deserialize, Serialize};

pub const DEFAULT_TEMPLATE_ID: &str = "default";

/// Comma placement style for multi-line lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum CommaStyle {
    #[default]
    Trailing,
    Leading,
}

/// Alignment strategy for `AS <alias>` columns in multi-line `SELECT` lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum AliasAlignment {
    #[default]
    Tab,
    Space,
    None,
}

/// Keyword casing mode during formatting or explicit keyword-case toggle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum KeywordCase {
    #[default]
    Upper,
    Lower,
    Preserve,
}

/// Public metadata describing an available formatting template.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlTemplateInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub is_default: bool,
}

/// Declarative, extensible rule configuration for a SQL formatting template.
///
/// Adding future templates (e.g. compact / team-specific styles) only requires
/// registering a new `FormatTemplateConfig` entry in `BUILTIN_TEMPLATES`.
#[derive(Debug, Clone)]
pub struct FormatTemplateConfig {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    /// Unit indentation string (e.g. `"\t"`, `"  "`, `"    "`).
    pub indent_unit: &'static str,
    /// Visual width of a Tab stop used for vertical `AS` alias Tab alignment.
    pub tab_width: usize,
    /// Rule a: major clause keywords start on a new line.
    pub newline_before_major_clauses: bool,
    /// Rule b: maximum number of SELECT items kept inline with `SELECT`.
    /// When `items.len() <= select_inline_max_columns`, keep on same line;
    /// when `items.len() > select_inline_max_columns`, put `SELECT` on its own line
    /// and indent each field on its own line.
    pub select_inline_max_columns: usize,
    /// Rule c: keep `FROM` and primary table reference on the same line.
    pub from_inline_table: bool,
    /// Rule d: maximum number of top-level WHERE/HAVING conditions kept on one line.
    /// When `conditions.len() <= where_inline_max_conditions`, keep all inline;
    /// otherwise keep first condition on `WHERE` line and each remaining condition on its own line.
    pub where_inline_max_conditions: usize,
    /// Rule d: keep the first condition on the same line as `WHERE` when wrapping.
    pub where_first_condition_inline: bool,
    /// Rule e: recursively indent nested subqueries with clean closing alignment.
    pub indent_subqueries: bool,
    /// Rule f: alignment strategy for `AS` aliases in multi-line SELECT lists.
    pub alias_alignment: AliasAlignment,
    /// Optional width cap for `AS` alias alignment (`None` aligns all expressions consistently).
    pub alias_align_max_width: Option<usize>,
    /// Rule g: comma position in multi-line SELECT lists (`Trailing` = end of line).
    pub comma_style: CommaStyle,
    /// Rule h: blank lines inserted between consecutive `;`-terminated statements.
    pub blank_lines_between_statements: usize,
    /// Rule i: preserve `--` line comments and `/* ... */` block comments.
    pub preserve_comments: bool,
}

const DEFAULT_TEMPLATE: FormatTemplateConfig = FormatTemplateConfig {
    id: DEFAULT_TEMPLATE_ID,
    name: "默认模板",
    description: "≤3字段同行 / WHERE≤2条件同行 / AS 制表符对齐 / 子查询缩进 / 语句间空行",
    indent_unit: "\t",
    tab_width: 4,
    newline_before_major_clauses: true,
    select_inline_max_columns: 3,
    from_inline_table: true,
    where_inline_max_conditions: 2,
    where_first_condition_inline: true,
    indent_subqueries: true,
    alias_alignment: AliasAlignment::Tab,
    alias_align_max_width: None,
    comma_style: CommaStyle::Trailing,
    blank_lines_between_statements: 1,
    preserve_comments: true,
};

const BUILTIN_TEMPLATES: &[FormatTemplateConfig] = &[DEFAULT_TEMPLATE];

pub fn list_templates() -> Vec<SqlTemplateInfo> {
    BUILTIN_TEMPLATES
        .iter()
        .map(|tpl| SqlTemplateInfo {
            id: tpl.id.to_string(),
            name: tpl.name.to_string(),
            description: tpl.description.to_string(),
            is_default: tpl.id == DEFAULT_TEMPLATE_ID,
        })
        .collect()
}

pub fn resolve_template(template_id: Option<&str>) -> Result<&'static FormatTemplateConfig, String> {
    let target = template_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_TEMPLATE_ID);

    BUILTIN_TEMPLATES
        .iter()
        .find(|tpl| tpl.id == target)
        .ok_or_else(|| format!("未找到格式化模板：{target}"))
}
