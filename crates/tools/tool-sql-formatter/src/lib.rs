mod case_convert;
mod dialect;
mod formatter;
mod lexer;
mod minifier;
mod template;
mod validator;

pub use case_convert::{AppliedKeywordCase, KeywordCaseAction};
pub use dialect::SqlDialect;
pub use template::{list_templates, KeywordCase, SqlTemplateInfo, DEFAULT_TEMPLATE_ID};
pub use validator::SqlSyntaxError;

use mtools_core::{ToolMetadata, ToolModule};
use serde::{Deserialize, Serialize};

/// Independent module: Universal SQL Formatter & Beautifier (Spark / Hive / Impala).
pub struct SqlFormatterTool;

impl ToolModule for SqlFormatterTool {
    fn metadata(&self) -> ToolMetadata {
        ToolMetadata {
            id: "sql-formatter",
            name: "SQL 美化",
            category: "sql",
            description: "通用 SQL 格式化与美化，支持 Spark/Hive/Impala 方言、模板扩展、语法校验与子查询折叠",
            version: env!("CARGO_PKG_VERSION"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlStats {
    pub bytes: usize,
    pub lines: usize,
}

impl SqlStats {
    fn from_text(text: &str) -> Self {
        let lines = if text.is_empty() {
            0
        } else {
            text.lines().count()
        };
        Self {
            bytes: text.len(),
            lines,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlFormatRequest {
    pub input: String,
    #[serde(default)]
    pub dialect: SqlDialect,
    #[serde(default)]
    pub template_id: Option<String>,
    #[serde(default)]
    pub keyword_case: KeywordCase,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlFormatResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stats: Option<SqlStats>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlMinifyRequest {
    pub input: String,
    #[serde(default)]
    pub dialect: SqlDialect,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlMinifyResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stats: Option<SqlStats>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlKeywordCaseRequest {
    pub input: String,
    #[serde(default)]
    pub dialect: SqlDialect,
    #[serde(default)]
    pub action: KeywordCaseAction,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlKeywordCaseResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub applied_case: Option<AppliedKeywordCase>,
    pub changed_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlValidateRequest {
    pub input: String,
    #[serde(default)]
    pub dialect: SqlDialect,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlValidateResponse {
    pub ok: bool,
    pub valid: bool,
    pub errors: Vec<SqlSyntaxError>,
    pub stats: SqlStats,
}

pub fn format_sql(request: SqlFormatRequest) -> SqlFormatResponse {
    if request.input.trim().is_empty() {
        return SqlFormatResponse {
            ok: true,
            output: Some(String::new()),
            warning: None,
            error: None,
            stats: Some(SqlStats::from_text("")),
        };
    }

    let tpl = match template::resolve_template(request.template_id.as_deref()) {
        Ok(t) => t,
        Err(msg) => {
            return SqlFormatResponse {
                ok: false,
                output: None,
                warning: None,
                error: Some(msg),
                stats: None,
            };
        }
    };

    let output = formatter::format_sql_with_template(
        &request.input,
        request.dialect,
        tpl,
        request.keyword_case,
    );
    let stats = SqlStats::from_text(&output);

    SqlFormatResponse {
        ok: true,
        output: Some(output),
        warning: None,
        error: None,
        stats: Some(stats),
    }
}

pub fn minify_sql(request: SqlMinifyRequest) -> SqlMinifyResponse {
    if request.input.trim().is_empty() {
        return SqlMinifyResponse {
            ok: true,
            output: Some(String::new()),
            warning: None,
            error: None,
            stats: Some(SqlStats::from_text("")),
        };
    }

    let result = minifier::minify_sql(&request.input, request.dialect);
    let stats = SqlStats::from_text(&result.output);
    SqlMinifyResponse {
        ok: true,
        output: Some(result.output),
        warning: result.warning,
        error: None,
        stats: Some(stats),
    }
}

pub fn toggle_keyword_case(request: SqlKeywordCaseRequest) -> SqlKeywordCaseResponse {
    if request.input.trim().is_empty() {
        return SqlKeywordCaseResponse {
            ok: true,
            output: Some(String::new()),
            applied_case: None,
            changed_count: 0,
            error: None,
        };
    }

    let result =
        case_convert::convert_keyword_case(&request.input, request.dialect, request.action);
    SqlKeywordCaseResponse {
        ok: true,
        output: Some(result.output),
        applied_case: Some(result.applied_case),
        changed_count: result.changed_count,
        error: None,
    }
}

pub fn validate_sql(request: SqlValidateRequest) -> SqlValidateResponse {
    let stats = SqlStats::from_text(&request.input);
    let errors = validator::validate_sql(&request.input, request.dialect);
    let valid = errors.is_empty();
    SqlValidateResponse {
        ok: true,
        valid,
        errors,
        stats,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fmt(sql: &str) -> String {
        let resp = format_sql(SqlFormatRequest {
            input: sql.to_string(),
            dialect: SqlDialect::Spark,
            template_id: Some("default".to_string()),
            keyword_case: KeywordCase::Upper,
        });
        assert!(resp.ok, "format failed: {:?}", resp.error);
        resp.output.unwrap()
    }

    #[test]
    fn metadata_matches_contract() {
        let meta = SqlFormatterTool.metadata();
        assert_eq!(meta.id, "sql-formatter");
        assert_eq!(meta.category, "sql");
    }

    #[test]
    fn prd_example_1_select_le_3_and_where_eq_2() {
        let input = "select id, name, status from users where status = 1 and deleted = 0";
        let expected = "\
SELECT id, name, status
FROM users
WHERE status = 1 AND deleted = 0";
        assert_eq!(fmt(input), expected);
    }

    #[test]
    fn prd_rule_b_select_2_3_4_fields() {
        assert_eq!(
            fmt("SELECT a, b FROM t"),
            "SELECT a, b\nFROM t"
        );
        assert_eq!(
            fmt("SELECT a, b, c FROM t"),
            "SELECT a, b, c\nFROM t"
        );
        assert_eq!(
            fmt("SELECT a, b, c, d FROM t"),
            "SELECT\n\ta,\n\tb,\n\tc,\n\td\nFROM t"
        );
    }

    #[test]
    fn prd_example_2_select_gt_3_tab_aligned_as_where_gt_2_and_subquery() {
        let input = "select u.id as user_id, u.name as user_name, u.email as user_email, u.created_at as create_time from users u where u.status = 1 and u.deleted = 0 and u.id in (select o.user_id from orders o where o.amount > 100 and o.paid = 1)";
        let output = fmt(input);
        let expected = "\
SELECT
\tu.id\t\t\tAS user_id,
\tu.name\t\t\tAS user_name,
\tu.email\t\t\tAS user_email,
\tu.created_at\tAS create_time
FROM users u
WHERE u.status = 1
\tAND u.deleted = 0
\tAND u.id IN (
\t\tSELECT o.user_id
\t\tFROM orders o
\t\tWHERE o.amount > 100 AND o.paid = 1
\t)";
        assert_eq!(output, expected);
    }

    #[test]
    fn prd_rule_d_between_and_counts_as_single_condition() {
        let input = "SELECT id FROM t WHERE status = 1 AND dt BETWEEN '2026-01-01' AND '2026-01-31'";
        assert_eq!(
            fmt(input),
            "SELECT id\nFROM t\nWHERE status = 1 AND dt BETWEEN '2026-01-01' AND '2026-01-31'"
        );

        let input3 = "SELECT id FROM t WHERE status = 1 AND dt BETWEEN '2026-01-01' AND '2026-01-31' AND deleted = 0";
        assert_eq!(
            fmt(input3),
            "SELECT id\nFROM t\nWHERE status = 1\n\tAND dt BETWEEN '2026-01-01' AND '2026-01-31'\n\tAND deleted = 0"
        );
    }

    #[test]
    fn prd_rule_h_multiple_statements_separated_by_blank_line() {
        let input = "SELECT id FROM a; SELECT name FROM b; SELECT total FROM c;";
        let expected = "\
SELECT id
FROM a;

SELECT name
FROM b;

SELECT total
FROM c;";
        assert_eq!(fmt(input), expected);
    }

    #[test]
    fn prd_rule_i_preserves_line_and_block_comments() {
        let input = "\
-- query active users
SELECT
  u.id AS user_id, -- primary key
  u.name AS user_name,
  u.email AS user_email,
  /* creation time */ u.created_at AS create_time
FROM users u
WHERE u.status = 1 AND u.deleted = 0";
        let output = fmt(input);
        assert!(output.contains("-- query active users"));
        assert!(output.contains("-- primary key"));
        assert!(output.contains("/* creation time */"));
        // Trailing comma must be placed before trailing `-- primary key`
        assert!(output.contains("AS user_id, -- primary key"));
    }

    #[test]
    fn spark_hive_impala_dialect_format_and_validate() {
        let sql = "\
INSERT OVERWRITE TABLE `dw`.`user_tags` PARTITION (dt = '${dt}')
SELECT
  u.user_id AS uid,
  t.tag AS tag_name,
  COUNT(*) AS cnt,
  SUM(u.amount) AS total_amount
FROM `ods`.`user_events` u
LATERAL VIEW OUTER EXPLODE(u.tags) t AS tag
WHERE u.dt = '${hivevar:biz_date}'
  AND u.status = 'ACTIVE'
  AND u.amount > 0
GROUP BY u.user_id, t.tag
DISTRIBUTE BY u.user_id
SORT BY total_amount DESC";

        let validation = validate_sql(SqlValidateRequest {
            input: sql.to_string(),
            dialect: SqlDialect::Spark,
        });
        assert!(validation.valid, "unexpected errors: {:?}", validation.errors);

        let formatted = fmt(sql);
        assert!(formatted.contains("INSERT OVERWRITE TABLE `dw`.`user_tags` PARTITION (dt = '${dt}')"));
        assert!(formatted.contains("LATERAL VIEW OUTER EXPLODE(u.tags) t AS tag"));
        assert!(formatted.contains("DISTRIBUTE BY u.user_id"));
        assert!(formatted.contains("SORT BY total_amount DESC"));
        assert!(formatted.contains("'${hivevar:biz_date}'"));
    }

    #[test]
    fn impala_commands_validate_without_false_positives() {
        let sql = "INVALIDATE METADATA dw.orders; REFRESH dw.orders; COMPUTE STATS dw.orders; SELECT /*+ STRAIGHT_JOIN */ id FROM `dw`.`orders` LIMIT 10;";
        let resp = validate_sql(SqlValidateRequest {
            input: sql.to_string(),
            dialect: SqlDialect::Impala,
        });
        assert!(resp.valid, "unexpected errors: {:?}", resp.errors);
    }

    #[test]
    fn minify_single_line_and_preserves_strings_and_handles_line_comments() {
        let sql = "\
SELECT
\tu.id\tAS user_id,
\t'hello   world' AS greeting
FROM users u
WHERE u.status = 1 AND u.deleted = 0";
        let resp = minify_sql(SqlMinifyRequest {
            input: sql.to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(resp.ok);
        assert!(resp.warning.is_none());
        let out = resp.output.unwrap();
        assert!(!out.contains('\n'));
        assert!(out.contains("'hello   world'"));
        assert_eq!(
            out,
            "SELECT u.id AS user_id, 'hello   world' AS greeting FROM users u WHERE u.status = 1 AND u.deleted = 0"
        );

        // With line comment before remaining SQL: must keep newline after comment + warn
        let with_comment = "SELECT id -- user id\nFROM users";
        let resp2 = minify_sql(SqlMinifyRequest {
            input: with_comment.to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(resp2.warning.is_some());
        assert_eq!(resp2.output.unwrap(), "SELECT id -- user id\nFROM users");
    }

    #[test]
    fn keyword_case_toggle_only_changes_keywords_preserves_identifiers_and_strings() {
        let sql = "SELECT `select`, \"from\", 'WHERE AND OR', u.order, u.UserName AS SelectAlias, CAST(u.Amount AS BIGINT) FROM MyUsers u WHERE u.Name = 'Select' AND u.dt = '${dt}'";
        let lower_resp = toggle_keyword_case(SqlKeywordCaseRequest {
            input: sql.to_string(),
            dialect: SqlDialect::Spark,
            action: KeywordCaseAction::Toggle,
        });
        assert_eq!(lower_resp.applied_case, Some(AppliedKeywordCase::Lower));
        let lowered = lower_resp.output.unwrap();
        assert_eq!(
            lowered,
            "select `select`, \"from\", 'WHERE AND OR', u.order, u.UserName as SelectAlias, cast(u.Amount as bigint) from MyUsers u where u.Name = 'Select' and u.dt = '${dt}'"
        );

        // Toggling back restores uppercase keywords while keeping all identifiers/strings untouched
        let upper_resp = toggle_keyword_case(SqlKeywordCaseRequest {
            input: lowered,
            dialect: SqlDialect::Spark,
            action: KeywordCaseAction::Toggle,
        });
        assert_eq!(upper_resp.applied_case, Some(AppliedKeywordCase::Upper));
        assert_eq!(upper_resp.output.unwrap(), sql);
    }

    #[test]
    fn validator_detects_syntax_errors_with_accurate_line_numbers() {
        // 1. Trailing comma before FROM
        let r1 = validate_sql(SqlValidateRequest {
            input: "SELECT\n\tid,\n\tname,\nFROM users".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r1.valid);
        assert_eq!(r1.errors[0].line, 3);

        // 2. Unclosed parenthesis
        let r2 = validate_sql(SqlValidateRequest {
            input: "SELECT id\nFROM (\n\tSELECT id\n\tFROM orders".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r2.valid);
        assert_eq!(r2.errors[0].code, "UNCLOSED_PAREN");
        assert_eq!(r2.errors[0].line, 2);

        // 3. Unterminated string literal
        let r3 = validate_sql(SqlValidateRequest {
            input: "SELECT id\nFROM users\nWHERE name = 'alice".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r3.valid);
        assert_eq!(r3.errors[0].code, "UNTERMINATED_STRING");
        assert_eq!(r3.errors[0].line, 3);

        // 4. Trailing AND in WHERE
        let r4 = validate_sql(SqlValidateRequest {
            input: "SELECT id\nFROM users\nWHERE status = 1\nAND".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r4.valid);
        assert_eq!(r4.errors[0].line, 4);

        // 5. Missing BY after GROUP
        let r5 = validate_sql(SqlValidateRequest {
            input: "SELECT id FROM users\nGROUP id".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r5.valid);
        assert_eq!(r5.errors[0].code, "MISSING_BY");
        assert_eq!(r5.errors[0].line, 2);

        // 6. Unclosed CASE expression
        let r6 = validate_sql(SqlValidateRequest {
            input: "SELECT CASE WHEN a = 1 THEN 'yes'\nFROM users".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r6.valid);
        assert_eq!(r6.errors[0].code, "UNCLOSED_CASE");
        assert_eq!(r6.errors[0].line, 1);
    }

    #[test]
    fn deeply_nested_subqueries_align_cleanly() {
        let sql = "SELECT a.id FROM (SELECT b.id FROM (SELECT c.id FROM raw_tbl c WHERE c.x = 1) b) a";
        let out = fmt(sql);
        let expected = "\
SELECT a.id
FROM (
\tSELECT b.id
\tFROM (
\t\tSELECT c.id
\t\tFROM raw_tbl c
\t\tWHERE c.x = 1
\t) b
) a";
        assert_eq!(out, expected);
    }

    #[test]
    fn cast_as_inside_select_does_not_break_alias_alignment() {
        let sql = "SELECT CAST(a AS BIGINT) AS total, u.id AS uid, u.name AS uname, u.status AS st FROM t u";
        let out = fmt(sql);
        assert!(out.contains("CAST(a AS BIGINT)\tAS total,"));
        assert!(out.contains("u.id\t\t\t\tAS uid,"));
        assert!(out.contains("u.name\t\t\t\tAS uname,"));
        assert!(out.contains("u.status\t\t\tAS st"));
    }

    #[test]
    fn empty_input_returns_ok_without_error() {
        let f = format_sql(SqlFormatRequest {
            input: "   ".to_string(),
            dialect: SqlDialect::Standard,
            template_id: None,
            keyword_case: KeywordCase::Upper,
        });
        assert!(f.ok);
        assert_eq!(f.output.as_deref(), Some(""));

        let m = minify_sql(SqlMinifyRequest {
            input: "".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(m.ok);

        let k = toggle_keyword_case(SqlKeywordCaseRequest {
            input: "".to_string(),
            dialect: SqlDialect::Standard,
            action: KeywordCaseAction::Toggle,
        });
        assert!(k.ok);

        let v = validate_sql(SqlValidateRequest {
            input: "".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(v.ok && v.valid);
    }

    #[test]
    fn cte_union_window_and_idempotency() {
        let sql = "\
with active_users as (
    select u.id, u.name, u.dept_id, u.created_at
    from `dw`.`users` u
    where u.status = 1 and u.deleted = 0
),
dept_sales as (
    select o.dept_id, sum(o.amount) as total_amt
    from `dw`.`orders` o
    where o.dt = '${dt}' and o.paid = 1 and o.amount > 0
    group by o.dept_id
)
select
    a.id as user_id,
    a.name as user_name,
    d.total_amt as dept_total,
    row_number() over (partition by a.dept_id order by a.created_at desc) as rn
from active_users a
left join dept_sales d on a.dept_id = d.dept_id
union all
select id, name, 0, 1
from archive_users
where archived = 1";

        let validation = validate_sql(SqlValidateRequest {
            input: sql.to_string(),
            dialect: SqlDialect::Spark,
        });
        assert!(validation.valid, "unexpected errors: {:?}", validation.errors);

        let once = fmt(sql);
        let twice = fmt(&once);
        assert_eq!(once, twice, "formatter must be idempotent");
        assert!(once.contains("WITH active_users AS ("));
        assert!(once.contains("UNION ALL"));
        assert!(once.contains("OVER (PARTITION BY a.dept_id ORDER BY a.created_at DESC)"));
    }

    #[test]
    fn cjk_alias_and_unicode_comments_preserved() {
        let sql = "-- 查询订单汇总\nSELECT u.id AS 用户ID, u.name AS 用户名, u.email AS 邮箱, u.created_at AS 创建时间 FROM users u WHERE u.status = 1 AND u.deleted = 0";
        let out = fmt(sql);
        assert!(out.contains("-- 查询订单汇总"));
        assert!(out.contains("AS 用户ID,"));
        assert!(out.contains("AS 创建时间"));
        assert_eq!(out, fmt(&out));
    }

    #[test]
    fn unknown_template_returns_clear_error() {
        let resp = format_sql(SqlFormatRequest {
            input: "SELECT 1".to_string(),
            dialect: SqlDialect::Standard,
            template_id: Some("nonexistent".to_string()),
            keyword_case: KeywordCase::Upper,
        });
        assert!(!resp.ok);
        assert!(resp.error.is_some());
    }

    #[test]
    fn with_cte_before_insert_overwrite_and_trailing_comments() {
        let sql = "\
WITH base AS (SELECT id, name FROM `ods`.`users` WHERE dt = '${dt}' AND status = 1 -- active
)
INSERT OVERWRITE TABLE `dw`.`users` PARTITION (dt = '${dt}')
SELECT id, name -- kept inline
FROM base
WHERE status = 1 AND deleted = 0 -- trailing comment";

        let val = validate_sql(SqlValidateRequest {
            input: sql.to_string(),
            dialect: SqlDialect::Hive,
        });
        assert!(val.valid, "unexpected errors: {:?}", val.errors);

        let out = fmt(sql);
        assert!(out.contains("WITH base AS ("));
        assert!(out.contains("INSERT OVERWRITE TABLE `dw`.`users` PARTITION (dt = '${dt}')"));
        assert!(out.contains("SELECT id, name -- kept inline"));
        assert!(out.contains("WHERE status = 1 AND deleted = 0 -- trailing comment"));
    }

    #[test]
    fn validator_catches_incomplete_expression_inside_parens() {
        let r = validate_sql(SqlValidateRequest {
            input: "SELECT id FROM users WHERE (status = 1 AND )".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r.valid);
        assert_eq!(r.errors[0].code, "TRAILING_LOGICAL_OP");
        assert_eq!(r.errors[0].line, 1);
    }

    #[test]
    fn large_sql_formats_and_validates_quickly() {
        let chunk = "SELECT u.id AS user_id, u.name AS user_name, u.email AS user_email, u.created_at AS create_time FROM `dw`.`users` u WHERE u.status = 1 AND u.deleted = 0 AND u.dt = '${dt}';\n";
        let large_sql = chunk.repeat(500);
        let start = std::time::Instant::now();
        let val = validate_sql(SqlValidateRequest {
            input: large_sql.clone(),
            dialect: SqlDialect::Spark,
        });
        let fmt_resp = format_sql(SqlFormatRequest {
            input: large_sql,
            dialect: SqlDialect::Spark,
            template_id: Some("default".to_string()),
            keyword_case: KeywordCase::Upper,
        });
        let elapsed = start.elapsed();
        assert!(val.valid);
        assert!(fmt_resp.ok);
        assert!(
            elapsed.as_millis() < 500,
            "large SQL format+validate took {}ms",
            elapsed.as_millis()
        );
    }

    /// Helper: compute the visual 0-based column of top-level `AS ` on a formatted line (tab_width = 4).
    fn visual_as_col(line: &str, tab_width: usize) -> Option<usize> {
        let mut col = 0usize;
        let bytes = line.as_bytes();
        let mut i = 0usize;
        while i < bytes.len() {
            if bytes[i] == b'\t' {
                col = ((col / tab_width) + 1) * tab_width;
                i += 1;
                // Check if `AS ` / `as ` starts right after tab(s)
                if line[i..].starts_with("AS ") || line[i..].starts_with("as ") {
                    return Some(col);
                }
            } else {
                let ch = line[i..].chars().next()?;
                col += if ch.is_ascii() { 1 } else { 2 };
                i += ch.len_utf8();
            }
        }
        None
    }

    #[test]
    fn bug_015_validator_catches_duplicate_select_and_preserves_quoted_ident() {
        let r1 = validate_sql(SqlValidateRequest {
            input: "SELECT SELECT id FROM users;".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r1.valid);
        assert_eq!(r1.errors[0].code, "INVALID_SELECT_ITEM");
        assert_eq!(r1.errors[0].line, 1);
        assert_eq!(r1.errors[0].column, 8);

        let r2 = validate_sql(SqlValidateRequest {
            input: "SELECT id SELECT name FROM users;".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r2.valid);
        assert_eq!(r2.errors[0].code, "INVALID_SELECT_ITEM");
        assert_eq!(r2.errors[0].line, 1);
        assert_eq!(r2.errors[0].column, 11);

        // Quoted identifiers named `select` must NOT trigger false positives
        let valid_backtick = validate_sql(SqlValidateRequest {
            input: "SELECT `select` FROM t;".to_string(),
            dialect: SqlDialect::Spark,
        });
        assert!(valid_backtick.valid, "{:?}", valid_backtick.errors);

        let valid_double = validate_sql(SqlValidateRequest {
            input: "SELECT \"select\" FROM t;".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(valid_double.valid, "{:?}", valid_double.errors);
    }

    #[test]
    fn bug_016_validator_catches_where_missing_left_operand() {
        let r1 = validate_sql(SqlValidateRequest {
            input: "SELECT id FROM users WHERE = 1;".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r1.valid);
        assert_eq!(r1.errors[0].code, "MISSING_LEFT_OPERAND");
        assert_eq!(r1.errors[0].line, 1);

        let r2 = validate_sql(SqlValidateRequest {
            input: "SELECT id\nFROM users\nWHERE = 1;".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r2.valid);
        assert_eq!(r2.errors[0].code, "MISSING_LEFT_OPERAND");
        assert_eq!(r2.errors[0].line, 3);

        let r3 = validate_sql(SqlValidateRequest {
            input: "SELECT id FROM users WHERE a = 1 AND = 2;".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r3.valid);
        assert_eq!(r3.errors[0].code, "MISSING_LEFT_OPERAND");

        let r4 = validate_sql(SqlValidateRequest {
            input: "SELECT id FROM users WHERE a = 1 AND (> 2);".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r4.valid);
        assert_eq!(r4.errors[0].code, "MISSING_LEFT_OPERAND");

        // Missing right operand must keep reporting TRAILING_OPERATOR
        let r5 = validate_sql(SqlValidateRequest {
            input: "SELECT id FROM users WHERE a = ;".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r5.valid);
        assert_eq!(r5.errors[0].code, "TRAILING_OPERATOR");

        // Valid conditions with unary minus, BETWEEN, IS NULL, COUNT(*), subquery must NOT false-positive
        let valid = validate_sql(SqlValidateRequest {
            input: "SELECT id FROM users WHERE a = -1 AND b BETWEEN 1 AND 10 AND c IS NULL AND (SELECT COUNT(*) FROM orders) > 0;".to_string(),
            dialect: SqlDialect::Spark,
        });
        assert!(valid.valid, "unexpected errors: {:?}", valid.errors);
    }

    #[test]
    fn bug_017_complex_select_expressions_and_scalar_subquery_align_as_column() {
        // 1. Complex window function + CASE WHEN + simple columns (6 items)
        let complex_sql = "\
select u.id as user_id, u.name as user_name, u.email as user_email, u.created_at as create_time,
       row_number() over (partition by u.region order by u.created_at desc) as rn,
       case when u.status = 1 then 'active' else 'inactive' end as user_status
from users u;";
        let formatted = fmt(complex_sql);
        let as_cols: Vec<usize> = formatted
            .lines()
            .filter_map(|line| visual_as_col(line, 4))
            .collect();
        assert_eq!(as_cols.len(), 6, "formatted:\n{formatted}");
        assert!(
            as_cols.iter().all(|&c| c == as_cols[0]),
            "AS columns not aligned: {as_cols:?}\n{formatted}"
        );

        // 2. Scalar subquery + CASE WHEN + regular columns
        let subquery_sql = "\
select
    u.id as user_id,
    (select max(o.amount) from orders o where o.user_id = u.id) as max_amount,
    case when u.status = 1 then 'Y' else 'N' end as active,
    u.name as user_name
from users u;";
        let formatted_sq = fmt(subquery_sql);
        let sq_as_cols: Vec<usize> = formatted_sq
            .lines()
            .filter_map(|line| visual_as_col(line, 4))
            .collect();
        assert_eq!(sq_as_cols.len(), 4, "formatted:\n{formatted_sq}");
        assert!(
            sq_as_cols.iter().all(|&c| c == sq_as_cols[0]),
            "AS columns not aligned in scalar subquery SQL: {sq_as_cols:?}\n{formatted_sq}"
        );
    }

    #[test]
    fn sqlparser_catches_from_typo_and_complex_grammar_errors() {
        // User-reported typo: `frm` instead of `from`
        let typo_sql = "\
select a.id, b.name, c.city frm t1 a
inner join t2 b on a.id = b.id and b.status = 1
left join t3 c on b.cid = c.id
where case when a.type = 1 and a.flag = 2 then 1 else 0 end = 1 and a.dt = '2026-12-31';";
        let r1 = validate_sql(SqlValidateRequest {
            input: typo_sql.to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r1.valid, "expected typo `frm` to fail validation");
        assert_eq!(r1.errors[0].line, 1);

        // Correct version of the same query must pass cleanly
        let fixed_sql = typo_sql.replace(" frm ", " from ");
        let r1_ok = validate_sql(SqlValidateRequest {
            input: fixed_sql,
            dialect: SqlDialect::Standard,
        });
        assert!(r1_ok.valid, "unexpected errors: {:?}", r1_ok.errors);

        // Missing THEN in CASE expression
        let r2 = validate_sql(SqlValidateRequest {
            input: "SELECT CASE WHEN a = 1 1 ELSE 0 END FROM t;".to_string(),
            dialect: SqlDialect::Standard,
        });
        assert!(!r2.valid);
        assert_eq!(r2.errors[0].line, 1);

        // Unquoted template variables `${db}.users` and `LIMIT ${limit}` must pass cleanly
        let r3 = validate_sql(SqlValidateRequest {
            input: "SELECT id FROM ${db}.users WHERE dt = ${dt} LIMIT ${limit};".to_string(),
            dialect: SqlDialect::Spark,
        });
        assert!(r3.valid, "unexpected errors: {:?}", r3.errors);
    }
}
