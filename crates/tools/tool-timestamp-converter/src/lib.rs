use chrono::{DateTime, LocalResult, NaiveDate, NaiveDateTime, Offset, SecondsFormat, TimeZone, Utc};
use chrono_tz::{Tz, TZ_VARIANTS};
use mtools_core::{ToolMetadata, ToolModule};
use serde::{Deserialize, Serialize};

pub const DEFAULT_TIMEZONE: &str = "Asia/Shanghai";
pub const DEFAULT_DATE_FORMAT: &str = "yyyy-MM-dd HH:mm:ss";
pub const MAX_BATCH_LINES: usize = 10_000;

/// Independent module: Timestamp & date bidirectional converter with IANA timezone support.
pub struct TimestampConverterTool;

impl ToolModule for TimestampConverterTool {
    fn metadata(&self) -> ToolMetadata {
        ToolMetadata {
            id: "timestamp-converter",
            name: "时间戳转换",
            category: "time",
            description: "时间戳与日期双向互转，支持自动识别单位、时区搜索与批量转换",
            version: env!("CARGO_PKG_VERSION"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum TimestampUnit {
    #[default]
    Ms,
    S,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ConvertDirection {
    TsToDate,
    DateToTs,
    #[default]
    Auto,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DetectedDirection {
    TsToDate,
    DateToTs,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimezoneOption {
    pub id: String,
    pub offset: String,
    pub label: String,
}

fn default_timezone() -> String {
    DEFAULT_TIMEZONE.to_string()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimestampConvertRequest {
    pub input: String,
    #[serde(default)]
    pub direction: ConvertDirection,
    #[serde(default = "default_timezone")]
    pub timezone: String,
    #[serde(default)]
    pub output_unit: Option<TimestampUnit>,
    #[serde(default)]
    pub date_format: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TimestampErrorCode {
    EmptyInput,
    InvalidFormat,
    InvalidTimezone,
    OutOfRange,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TimestampError {
    pub code: TimestampErrorCode,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TimestampConvertResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detected_direction: Option<DetectedDirection>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detected_input_unit: Option<TimestampUnit>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<TimestampError>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimestampBatchRequest {
    pub lines: Vec<String>,
    #[serde(default = "default_timezone")]
    pub timezone: String,
    #[serde(default)]
    pub output_unit: TimestampUnit,
    #[serde(default)]
    pub date_format: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TimestampBatchItem {
    pub index: usize,
    pub input: String,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detected_direction: Option<DetectedDirection>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detected_input_unit: Option<TimestampUnit>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TimestampBatchResponse {
    pub items: Vec<TimestampBatchItem>,
    pub success_count: usize,
    pub error_count: usize,
}

fn format_utc_offset(total_secs: i32) -> String {
    let sign = if total_secs < 0 { '-' } else { '+' };
    let abs = total_secs.unsigned_abs();
    let hours = abs / 3600;
    let minutes = (abs % 3600) / 60;
    format!("UTC{}{:02}:{:02}", sign, hours, minutes)
}

/// Return all IANA timezones with their current UTC offset (DST-aware).
pub fn list_timezones() -> Vec<TimezoneOption> {
    let now_utc = Utc::now().naive_utc();
    let mut list: Vec<TimezoneOption> = TZ_VARIANTS
        .iter()
        .map(|tz| {
            let offset_secs = tz.offset_from_utc_datetime(&now_utc).fix().local_minus_utc();
            let offset = format_utc_offset(offset_secs);
            let id = tz.name().to_string();
            let label = format!("{} ({})", id, offset);
            TimezoneOption { id, offset, label }
        })
        .collect();
    list.sort_by(|a, b| a.id.cmp(&b.id));
    list
}

fn parse_timezone(tz_name: &str) -> Result<Tz, TimestampError> {
    let trimmed = tz_name.trim();
    if trimmed.is_empty() {
        return Ok(chrono_tz::Asia::Shanghai);
    }
    trimmed.parse::<Tz>().map_err(|_| TimestampError {
        code: TimestampErrorCode::InvalidTimezone,
        message: format!("不支持的时区：{}", trimmed),
    })
}

fn is_integer_candidate(s: &str) -> bool {
    let digits = s
        .strip_prefix('-')
        .or_else(|| s.strip_prefix('+'))
        .unwrap_or(s);
    !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())
}

/// Auto-detect timestamp unit according to PRD §3.1:
/// - digits length <= 11 (e.g. 10-digit seconds, or signed <= 11 chars): Seconds
/// - digits length >= 12 (typically 13-digit ms): Milliseconds
fn detect_timestamp_unit(trimmed: &str) -> TimestampUnit {
    let digits = trimmed
        .strip_prefix('-')
        .or_else(|| trimmed.strip_prefix('+'))
        .unwrap_or(trimmed);
    if digits.len() >= 12 {
        TimestampUnit::Ms
    } else {
        TimestampUnit::S
    }
}

fn format_datetime_with_spec(dt: DateTime<Tz>, date_format: Option<&str>) -> String {
    let spec = date_format
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_DATE_FORMAT);

    match spec {
        "yyyy-MM-dd HH:mm:ss" => dt.format("%Y-%m-%d %H:%M:%S").to_string(),
        "yyyy-MM-dd HH:mm:ss.SSS" => dt.format("%Y-%m-%d %H:%M:%S%.3f").to_string(),
        "ISO 8601" | "iso8601" | "ISO8601" => {
            let use_z = dt.offset().fix().local_minus_utc() == 0;
            let sec_fmt = if dt.timestamp_subsec_millis() == 0 {
                SecondsFormat::Secs
            } else {
                SecondsFormat::Millis
            };
            dt.to_rfc3339_opts(sec_fmt, use_z)
        }
        other => {
            // Translate common date pattern tokens safely to chrono strftime tokens.
            let chrono_fmt = other
                .replace("yyyy", "%Y")
                .replace("MM", "%m")
                .replace("dd", "%d")
                .replace("HH", "%H")
                .replace("mm", "%M")
                .replace("ss", "%S")
                .replace("SSS", "%3f");
            dt.format(&chrono_fmt).to_string()
        }
    }
}

fn convert_ts_to_date(
    trimmed: &str,
    tz: Tz,
    date_format: Option<&str>,
) -> TimestampConvertResponse {
    if !is_integer_candidate(trimmed) {
        return TimestampConvertResponse {
            ok: false,
            detected_direction: Some(DetectedDirection::TsToDate),
            detected_input_unit: None,
            output: None,
            error: Some(TimestampError {
                code: TimestampErrorCode::InvalidFormat,
                message: "无法识别的时间戳格式，请输入整数时间戳（秒或毫秒）".to_string(),
            }),
        };
    }

    let unit = detect_timestamp_unit(trimmed);
    let value = match trimmed.parse::<i64>() {
        Ok(v) => v,
        Err(_) => {
            return TimestampConvertResponse {
                ok: false,
                detected_direction: Some(DetectedDirection::TsToDate),
                detected_input_unit: Some(unit),
                output: None,
                error: Some(TimestampError {
                    code: TimestampErrorCode::OutOfRange,
                    message: "时间戳超出可支持范围".to_string(),
                }),
            };
        }
    };

    let utc_dt = match unit {
        TimestampUnit::S => DateTime::<Utc>::from_timestamp(value, 0),
        TimestampUnit::Ms => DateTime::<Utc>::from_timestamp_millis(value),
    };

    let Some(utc_dt) = utc_dt else {
        return TimestampConvertResponse {
            ok: false,
            detected_direction: Some(DetectedDirection::TsToDate),
            detected_input_unit: Some(unit),
            output: None,
            error: Some(TimestampError {
                code: TimestampErrorCode::OutOfRange,
                message: "时间戳超出可支持范围".to_string(),
            }),
        };
    };

    let local_dt = utc_dt.with_timezone(&tz);
    let output = format_datetime_with_spec(local_dt, date_format);

    TimestampConvertResponse {
        ok: true,
        detected_direction: Some(DetectedDirection::TsToDate),
        detected_input_unit: Some(unit),
        output: Some(output),
        error: None,
    }
}

/// Parse an input string that includes an explicit timezone offset (e.g. ISO 8601 `Z` / `+09:00`).
fn try_parse_with_explicit_offset(trimmed: &str) -> Option<Result<DateTime<Utc>, chrono::ParseError>> {
    // Fast path for RFC 3339 / ISO 8601 (supports T or space separator in chrono? RFC3339 requires T or space)
    if let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) {
        return Some(Ok(dt.with_timezone(&Utc)));
    }

    // Check if string ends with explicit timezone indicator (Z/z or +/-HH:MM or +/-HHMM)
    let has_tz_suffix = trimmed.ends_with('Z')
        || trimmed.ends_with('z')
        || has_numeric_offset_suffix(trimmed);

    if !has_tz_suffix {
        return None;
    }

    // Normalize lowercase 'z' to 'Z' and slash date separators to '-'
    let mut normalized = trimmed.to_string();
    if normalized.ends_with('z') {
        normalized.pop();
        normalized.push('Z');
    }
    if normalized.len() >= 10
        && normalized.as_bytes()[4] == b'/'
        && normalized.as_bytes()[7] == b'/'
    {
        let mut chars: Vec<char> = normalized.chars().collect();
        chars[4] = '-';
        chars[7] = '-';
        normalized = chars.into_iter().collect();
    }

    if let Ok(dt) = DateTime::parse_from_rfc3339(&normalized) {
        return Some(Ok(dt.with_timezone(&Utc)));
    }

    let formats = [
        "%Y-%m-%d %H:%M:%S%.f%:z",
        "%Y-%m-%d %H:%M:%S%:z",
        "%Y-%m-%d %H:%M:%S%.f%#z",
        "%Y-%m-%d %H:%M:%S%#z",
        "%Y-%m-%dT%H:%M:%S%.f%#z",
        "%Y-%m-%dT%H:%M:%S%#z",
        "%Y-%m-%d %H:%M:%S%.fZ",
        "%Y-%m-%d %H:%M:%SZ",
    ];

    let mut last_err = None;
    for fmt in formats {
        match DateTime::parse_from_str(&normalized, fmt) {
            Ok(dt) => return Some(Ok(dt.with_timezone(&Utc))),
            Err(err) => {
                // Handle literal 'Z' formats by parsing naive + UTC
                if fmt.ends_with('Z') && normalized.ends_with('Z') {
                    let without_z = &normalized[..normalized.len() - 1];
                    let naive_fmt = &fmt[..fmt.len() - 1];
                    match NaiveDateTime::parse_from_str(without_z, naive_fmt) {
                        Ok(naive) => return Some(Ok(Utc.from_utc_datetime(&naive))),
                        Err(e) => last_err = Some(e),
                    }
                } else {
                    last_err = Some(err);
                }
            }
        }
    }

    last_err.map(Err)
}

fn has_numeric_offset_suffix(s: &str) -> bool {
    let bytes = s.as_bytes();
    let len = bytes.len();
    // Matches +HH:MM or -HH:MM at end (length 6) after date part
    if len >= 16 {
        let tail6 = &bytes[len - 6..];
        if (tail6[0] == b'+' || tail6[0] == b'-')
            && tail6[1].is_ascii_digit()
            && tail6[2].is_ascii_digit()
            && tail6[3] == b':'
            && tail6[4].is_ascii_digit()
            && tail6[5].is_ascii_digit()
        {
            return true;
        }
    }
    // Matches +HHMM or -HHMM at end (length 5)
    if len >= 15 {
        let tail5 = &bytes[len - 5..];
        if (tail5[0] == b'+' || tail5[0] == b'-')
            && tail5[1].is_ascii_digit()
            && tail5[2].is_ascii_digit()
            && tail5[3].is_ascii_digit()
            && tail5[4].is_ascii_digit()
        {
            return true;
        }
    }
    false
}

/// Checks whether a string looks structurally like a date/datetime (e.g. `2026-02-30 12:00:00`)
/// so we can tell the user "日期不存在" instead of a generic format error.
fn looks_like_date_syntax(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() < 8 {
        return false;
    }
    // Starts with 4 digits followed by '-' or '/'
    b[0].is_ascii_digit()
        && b[1].is_ascii_digit()
        && b[2].is_ascii_digit()
        && b[3].is_ascii_digit()
        && (b[4] == b'-' || b[4] == b'/')
}

fn try_parse_naive_datetime(trimmed: &str) -> Result<NaiveDateTime, chrono::ParseError> {
    let dt_formats = [
        "%Y-%m-%d %H:%M:%S%.f",
        "%Y-%m-%d %H:%M:%S",
        "%Y/%m/%d %H:%M:%S%.f",
        "%Y/%m/%d %H:%M:%S",
        "%Y-%m-%dT%H:%M:%S%.f",
        "%Y-%m-%dT%H:%M:%S",
        "%Y/%m/%dT%H:%M:%S%.f",
        "%Y/%m/%dT%H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y/%m/%d %H:%M",
        "%Y-%m-%dT%H:%M",
    ];

    let mut out_of_range_err: Option<chrono::ParseError> = None;
    let mut last_err: Option<chrono::ParseError> = None;

    for fmt in dt_formats {
        match NaiveDateTime::parse_from_str(trimmed, fmt) {
            Ok(dt) => return Ok(dt),
            Err(e) => {
                if e.kind() == chrono::format::ParseErrorKind::OutOfRange {
                    out_of_range_err = Some(e);
                }
                last_err = Some(e);
            }
        }
    }

    let date_formats = ["%Y-%m-%d", "%Y/%m/%d"];
    for fmt in date_formats {
        match NaiveDate::parse_from_str(trimmed, fmt) {
            Ok(date) => {
                if let Some(dt) = date.and_hms_opt(0, 0, 0) {
                    return Ok(dt);
                }
            }
            Err(e) => {
                if e.kind() == chrono::format::ParseErrorKind::OutOfRange {
                    out_of_range_err = Some(e);
                }
                last_err = Some(e);
            }
        }
    }

    Err(out_of_range_err.or(last_err).unwrap())
}

fn convert_date_to_ts(
    trimmed: &str,
    tz: Tz,
    output_unit: TimestampUnit,
) -> TimestampConvertResponse {
    // 1. Check explicit timezone offset first (ISO 8601 with Z or +/-HH:MM)
    if let Some(explicit_res) = try_parse_with_explicit_offset(trimmed) {
        match explicit_res {
            Ok(utc_dt) => {
                let output = match output_unit {
                    TimestampUnit::Ms => utc_dt.timestamp_millis().to_string(),
                    TimestampUnit::S => utc_dt.timestamp().to_string(),
                };
                return TimestampConvertResponse {
                    ok: true,
                    detected_direction: Some(DetectedDirection::DateToTs),
                    detected_input_unit: None,
                    output: Some(output),
                    error: None,
                };
            }
            Err(err) => {
                let msg = if err.kind() == chrono::format::ParseErrorKind::OutOfRange
                    || looks_like_date_syntax(trimmed)
                {
                    "日期不存在或时间数值越界，请检查输入"
                } else {
                    "无法识别的时间格式，请使用 yyyy-MM-dd HH:mm:ss 或 ISO 8601 格式"
                };
                return TimestampConvertResponse {
                    ok: false,
                    detected_direction: Some(DetectedDirection::DateToTs),
                    detected_input_unit: None,
                    output: None,
                    error: Some(TimestampError {
                        code: TimestampErrorCode::InvalidFormat,
                        message: msg.to_string(),
                    }),
                };
            }
        }
    }

    // 2. Parse naive local datetime and apply selected timezone
    let naive = match try_parse_naive_datetime(trimmed) {
        Ok(dt) => dt,
        Err(err) => {
            let msg = if err.kind() == chrono::format::ParseErrorKind::OutOfRange {
                "日期不存在，请检查月/日/时/分/秒是否有效"
            } else if looks_like_date_syntax(trimmed) {
                "无法识别的日期格式或日期不存在，支持 yyyy-MM-dd HH:mm:ss、yyyy/MM/dd HH:mm:ss 等"
            } else {
                "无法识别的时间格式，支持 yyyy-MM-dd HH:mm:ss、yyyy-MM-dd 及 ISO 8601"
            };
            return TimestampConvertResponse {
                ok: false,
                detected_direction: Some(DetectedDirection::DateToTs),
                detected_input_unit: None,
                output: None,
                error: Some(TimestampError {
                    code: TimestampErrorCode::InvalidFormat,
                    message: msg.to_string(),
                }),
            };
        }
    };

    let zoned = match tz.from_local_datetime(&naive) {
        LocalResult::Single(dt) => dt,
        LocalResult::Ambiguous(earliest, _) => earliest,
        LocalResult::None => {
            return TimestampConvertResponse {
                ok: false,
                detected_direction: Some(DetectedDirection::DateToTs),
                detected_input_unit: None,
                output: None,
                error: Some(TimestampError {
                    code: TimestampErrorCode::InvalidFormat,
                    message: format!("该本地时间在时区 {} 的夏令时切换期间不存在", tz.name()),
                }),
            };
        }
    };

    let output = match output_unit {
        TimestampUnit::Ms => zoned.timestamp_millis().to_string(),
        TimestampUnit::S => zoned.timestamp().to_string(),
    };

    TimestampConvertResponse {
        ok: true,
        detected_direction: Some(DetectedDirection::DateToTs),
        detected_input_unit: None,
        output: Some(output),
        error: None,
    }
}

/// Convert a single timestamp or date string.
pub fn convert_timestamp(request: TimestampConvertRequest) -> TimestampConvertResponse {
    let trimmed = request.input.trim();
    if trimmed.is_empty() {
        return TimestampConvertResponse {
            ok: false,
            detected_direction: None,
            detected_input_unit: None,
            output: None,
            error: Some(TimestampError {
                code: TimestampErrorCode::EmptyInput,
                message: "请输入时间戳或日期字符串".to_string(),
            }),
        };
    }

    let tz = match parse_timezone(&request.timezone) {
        Ok(tz) => tz,
        Err(err) => {
            return TimestampConvertResponse {
                ok: false,
                detected_direction: None,
                detected_input_unit: None,
                output: None,
                error: Some(err),
            };
        }
    };

    let output_unit = request.output_unit.unwrap_or(TimestampUnit::Ms);
    let date_format = request.date_format.as_deref();

    match request.direction {
        ConvertDirection::TsToDate => convert_ts_to_date(trimmed, tz, date_format),
        ConvertDirection::DateToTs => convert_date_to_ts(trimmed, tz, output_unit),
        ConvertDirection::Auto => {
            if is_integer_candidate(trimmed) {
                convert_ts_to_date(trimmed, tz, date_format)
            } else {
                convert_date_to_ts(trimmed, tz, output_unit)
            }
        }
    }
}

/// Batch-convert multiple lines with automatic per-line detection and fault tolerance.
pub fn batch_convert_timestamps(request: TimestampBatchRequest) -> TimestampBatchResponse {
    let tz = match parse_timezone(&request.timezone) {
        Ok(tz) => tz,
        Err(err) => {
            let mut items = Vec::with_capacity(request.lines.len());
            let mut error_count = 0;
            for (index, line) in request.lines.into_iter().take(MAX_BATCH_LINES).enumerate() {
                if line.trim().is_empty() {
                    items.push(TimestampBatchItem {
                        index,
                        input: line,
                        ok: true,
                        detected_direction: None,
                        detected_input_unit: None,
                        output: None,
                        error_message: None,
                    });
                } else {
                    error_count += 1;
                    items.push(TimestampBatchItem {
                        index,
                        input: line,
                        ok: false,
                        detected_direction: None,
                        detected_input_unit: None,
                        output: None,
                        error_message: Some(err.message.clone()),
                    });
                }
            }
            return TimestampBatchResponse {
                items,
                success_count: 0,
                error_count,
            };
        }
    };

    let date_format = request.date_format.as_deref();
    let total = request.lines.len().min(MAX_BATCH_LINES);
    let mut items = Vec::with_capacity(total);
    let mut success_count = 0;
    let mut error_count = 0;

    for (index, line) in request.lines.into_iter().take(MAX_BATCH_LINES).enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            items.push(TimestampBatchItem {
                index,
                input: line,
                ok: true,
                detected_direction: None,
                detected_input_unit: None,
                output: None,
                error_message: None,
            });
            continue;
        }

        let res = if is_integer_candidate(trimmed) {
            convert_ts_to_date(trimmed, tz, date_format)
        } else {
            convert_date_to_ts(trimmed, tz, request.output_unit)
        };

        if res.ok {
            success_count += 1;
            items.push(TimestampBatchItem {
                index,
                input: line,
                ok: true,
                detected_direction: res.detected_direction,
                detected_input_unit: res.detected_input_unit,
                output: res.output,
                error_message: None,
            });
        } else {
            error_count += 1;
            items.push(TimestampBatchItem {
                index,
                input: line,
                ok: false,
                detected_direction: res.detected_direction,
                detected_input_unit: res.detected_input_unit,
                output: None,
                error_message: res.error.map(|e| e.message),
            });
        }
    }

    TimestampBatchResponse {
        items,
        success_count,
        error_count,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metadata_matches_prd_spec() {
        let meta = TimestampConverterTool.metadata();
        assert_eq!(meta.id, "timestamp-converter");
        assert_eq!(meta.category, "time");
    }

    #[test]
    fn list_timezones_includes_major_iana_zones() {
        let zones = list_timezones();
        assert!(zones.len() > 300);
        let shanghai = zones.iter().find(|z| z.id == "Asia/Shanghai").unwrap();
        assert_eq!(shanghai.offset, "UTC+08:00");
        assert_eq!(shanghai.label, "Asia/Shanghai (UTC+08:00)");
        assert!(zones.iter().any(|z| z.id == "UTC"));
        assert!(zones.iter().any(|z| z.id == "America/New_York"));
        assert!(zones.iter().any(|z| z.id == "Asia/Tokyo"));
    }

    #[test]
    fn ts_to_date_auto_detects_seconds_and_milliseconds() {
        let res_s = convert_timestamp(TimestampConvertRequest {
            input: "  1735560000  ".to_string(),
            direction: ConvertDirection::TsToDate,
            timezone: "Asia/Shanghai".to_string(),
            output_unit: None,
            date_format: None,
        });
        assert!(res_s.ok);
        assert_eq!(res_s.detected_input_unit, Some(TimestampUnit::S));
        assert_eq!(res_s.output.as_deref(), Some("2024-12-30 20:00:00"));

        let res_utc = convert_timestamp(TimestampConvertRequest {
            input: "1735560000".to_string(),
            direction: ConvertDirection::TsToDate,
            timezone: "UTC".to_string(),
            output_unit: None,
            date_format: None,
        });
        assert!(res_utc.ok);
        assert_eq!(res_utc.output.as_deref(), Some("2024-12-30 12:00:00"));

        let res_ms = convert_timestamp(TimestampConvertRequest {
            input: "1735560000123".to_string(),
            direction: ConvertDirection::TsToDate,
            timezone: "Asia/Shanghai".to_string(),
            output_unit: None,
            date_format: Some("yyyy-MM-dd HH:mm:ss.SSS".to_string()),
        });
        assert!(res_ms.ok);
        assert_eq!(res_ms.detected_input_unit, Some(TimestampUnit::Ms));
        assert_eq!(res_ms.output.as_deref(), Some("2024-12-30 20:00:00.123"));
    }

    #[test]
    fn supports_zero_and_negative_timestamps() {
        let zero = convert_timestamp(TimestampConvertRequest {
            input: "0".to_string(),
            direction: ConvertDirection::TsToDate,
            timezone: "UTC".to_string(),
            output_unit: None,
            date_format: None,
        });
        assert!(zero.ok);
        assert_eq!(zero.detected_input_unit, Some(TimestampUnit::S));
        assert_eq!(zero.output.as_deref(), Some("1970-01-01 00:00:00"));

        let neg_s = convert_timestamp(TimestampConvertRequest {
            input: "-86400".to_string(),
            direction: ConvertDirection::TsToDate,
            timezone: "UTC".to_string(),
            output_unit: None,
            date_format: None,
        });
        assert!(neg_s.ok);
        assert_eq!(neg_s.detected_input_unit, Some(TimestampUnit::S));
        assert_eq!(neg_s.output.as_deref(), Some("1969-12-31 00:00:00"));

        let neg_ms = convert_timestamp(TimestampConvertRequest {
            input: "-100000000000".to_string(),
            direction: ConvertDirection::TsToDate,
            timezone: "UTC".to_string(),
            output_unit: None,
            date_format: None,
        });
        assert!(neg_ms.ok);
        assert_eq!(neg_ms.detected_input_unit, Some(TimestampUnit::Ms));
        assert_eq!(neg_ms.output.as_deref(), Some("1966-10-31 14:13:20"));
    }

    #[test]
    fn date_to_ts_supports_default_ms_and_seconds_switch() {
        let res_ms = convert_timestamp(TimestampConvertRequest {
            input: "2024-12-30 20:00:00".to_string(),
            direction: ConvertDirection::DateToTs,
            timezone: "Asia/Shanghai".to_string(),
            output_unit: Some(TimestampUnit::Ms),
            date_format: None,
        });
        assert!(res_ms.ok);
        assert_eq!(res_ms.output.as_deref(), Some("1735560000000"));

        let res_s = convert_timestamp(TimestampConvertRequest {
            input: "2024-12-30 20:00:00".to_string(),
            direction: ConvertDirection::DateToTs,
            timezone: "Asia/Shanghai".to_string(),
            output_unit: Some(TimestampUnit::S),
            date_format: None,
        });
        assert!(res_s.ok);
        assert_eq!(res_s.output.as_deref(), Some("1735560000"));
    }

    #[test]
    fn date_to_ts_compatible_formats_and_explicit_iso_offset() {
        // Slash format
        let slash = convert_timestamp(TimestampConvertRequest {
            input: "2024/12/30 20:00:00".to_string(),
            direction: ConvertDirection::DateToTs,
            timezone: "Asia/Shanghai".to_string(),
            output_unit: Some(TimestampUnit::S),
            date_format: None,
        });
        assert!(slash.ok);
        assert_eq!(slash.output.as_deref(), Some("1735560000"));

        // Date only -> 00:00:00
        let date_only = convert_timestamp(TimestampConvertRequest {
            input: "2024-12-30".to_string(),
            direction: ConvertDirection::DateToTs,
            timezone: "UTC".to_string(),
            output_unit: Some(TimestampUnit::S),
            date_format: None,
        });
        assert!(date_only.ok);
        assert_eq!(date_only.output.as_deref(), Some("1735516800"));

        // With milliseconds
        let with_ms = convert_timestamp(TimestampConvertRequest {
            input: "2024-12-30 20:00:00.456".to_string(),
            direction: ConvertDirection::DateToTs,
            timezone: "Asia/Shanghai".to_string(),
            output_unit: Some(TimestampUnit::Ms),
            date_format: None,
        });
        assert!(with_ms.ok);
        assert_eq!(with_ms.output.as_deref(), Some("1735560000456"));

        // Explicit ISO 8601 offset overrides selected timezone (PRD §3.2)
        let iso_tokyo = convert_timestamp(TimestampConvertRequest {
            input: "2024-12-30T21:00:00+09:00".to_string(),
            direction: ConvertDirection::DateToTs,
            timezone: "America/New_York".to_string(),
            output_unit: Some(TimestampUnit::S),
            date_format: None,
        });
        assert!(iso_tokyo.ok);
        assert_eq!(iso_tokyo.output.as_deref(), Some("1735560000"));

        let iso_z = convert_timestamp(TimestampConvertRequest {
            input: "2024-12-30T12:00:00Z".to_string(),
            direction: ConvertDirection::DateToTs,
            timezone: "Asia/Shanghai".to_string(),
            output_unit: Some(TimestampUnit::S),
            date_format: None,
        });
        assert!(iso_z.ok);
        assert_eq!(iso_z.output.as_deref(), Some("1735560000"));
    }

    #[test]
    fn dst_timezone_conversion_is_accurate() {
        // America/New_York in winter (EST = UTC-5) vs summer (EDT = UTC-4)
        let winter = convert_timestamp(TimestampConvertRequest {
            input: "2024-01-15 12:00:00".to_string(),
            direction: ConvertDirection::DateToTs,
            timezone: "America/New_York".to_string(),
            output_unit: Some(TimestampUnit::S),
            date_format: None,
        });
        assert_eq!(winter.output.as_deref(), Some("1705338000")); // 17:00 UTC

        let summer = convert_timestamp(TimestampConvertRequest {
            input: "2024-07-15 12:00:00".to_string(),
            direction: ConvertDirection::DateToTs,
            timezone: "America/New_York".to_string(),
            output_unit: Some(TimestampUnit::S),
            date_format: None,
        });
        assert_eq!(summer.output.as_deref(), Some("1721059200")); // 16:00 UTC
    }

    #[test]
    fn handles_invalid_dates_overflow_and_empty_input() {
        let feb30 = convert_timestamp(TimestampConvertRequest {
            input: "2026-02-30 12:00:00".to_string(),
            direction: ConvertDirection::DateToTs,
            timezone: "Asia/Shanghai".to_string(),
            output_unit: Some(TimestampUnit::Ms),
            date_format: None,
        });
        assert!(!feb30.ok);
        assert_eq!(
            feb30.error.as_ref().map(|e| e.code),
            Some(TimestampErrorCode::InvalidFormat)
        );
        assert!(feb30.error.as_ref().unwrap().message.contains("日期不存在"));

        let overflow = convert_timestamp(TimestampConvertRequest {
            input: "999999999999999999999999".to_string(),
            direction: ConvertDirection::TsToDate,
            timezone: "UTC".to_string(),
            output_unit: None,
            date_format: None,
        });
        assert!(!overflow.ok);
        assert_eq!(
            overflow.error.as_ref().map(|e| e.code),
            Some(TimestampErrorCode::OutOfRange)
        );

        let empty = convert_timestamp(TimestampConvertRequest {
            input: "   ".to_string(),
            direction: ConvertDirection::Auto,
            timezone: "UTC".to_string(),
            output_unit: None,
            date_format: None,
        });
        assert!(!empty.ok);
        assert_eq!(
            empty.error.as_ref().map(|e| e.code),
            Some(TimestampErrorCode::EmptyInput)
        );
    }

    #[test]
    fn batch_convert_handles_mixed_valid_invalid_and_empty_lines() {
        let resp = batch_convert_timestamps(TimestampBatchRequest {
            lines: vec![
                "1735560000".to_string(),
                "1735560000000".to_string(),
                "".to_string(),
                "2024-12-30 20:00:00".to_string(),
                "not-a-valid-date".to_string(),
            ],
            timezone: "Asia/Shanghai".to_string(),
            output_unit: TimestampUnit::Ms,
            date_format: None,
        });

        assert_eq!(resp.success_count, 3);
        assert_eq!(resp.error_count, 1);
        assert_eq!(resp.items.len(), 5);
        assert_eq!(resp.items[0].output.as_deref(), Some("2024-12-30 20:00:00"));
        assert_eq!(resp.items[0].detected_input_unit, Some(TimestampUnit::S));
        assert_eq!(resp.items[1].output.as_deref(), Some("2024-12-30 20:00:00"));
        assert_eq!(resp.items[1].detected_input_unit, Some(TimestampUnit::Ms));
        assert!(resp.items[2].ok);
        assert!(resp.items[2].output.is_none());
        assert_eq!(resp.items[3].output.as_deref(), Some("1735560000000"));
        assert!(!resp.items[4].ok);
        assert!(resp.items[4].error_message.is_some());
    }

    #[test]
    fn iso_8601_output_and_dst_nonexistent_time_and_large_batch() {
        let iso_shanghai = convert_timestamp(TimestampConvertRequest {
            input: "1735560000".to_string(),
            direction: ConvertDirection::Auto,
            timezone: "Asia/Shanghai".to_string(),
            output_unit: None,
            date_format: Some("ISO 8601".to_string()),
        });
        assert!(iso_shanghai.ok);
        assert_eq!(iso_shanghai.detected_direction, Some(DetectedDirection::TsToDate));
        assert_eq!(iso_shanghai.output.as_deref(), Some("2024-12-30T20:00:00+08:00"));

        let iso_utc = convert_timestamp(TimestampConvertRequest {
            input: "1735560000".to_string(),
            direction: ConvertDirection::Auto,
            timezone: "UTC".to_string(),
            output_unit: None,
            date_format: Some("ISO 8601".to_string()),
        });
        assert!(iso_utc.ok);
        assert_eq!(iso_utc.output.as_deref(), Some("2024-12-30T12:00:00Z"));

        // Nonexistent spring-forward wall clock time in America/New_York
        let dst_gap = convert_timestamp(TimestampConvertRequest {
            input: "2026-03-08 02:30:00".to_string(),
            direction: ConvertDirection::DateToTs,
            timezone: "America/New_York".to_string(),
            output_unit: Some(TimestampUnit::Ms),
            date_format: None,
        });
        assert!(!dst_gap.ok);
        assert_eq!(
            dst_gap.error.as_ref().map(|e| e.code),
            Some(TimestampErrorCode::InvalidFormat)
        );

        // 1,000-line batch conversion succeeds smoothly
        let lines: Vec<String> = (0..1000)
            .map(|i| (1735560000i64 + i).to_string())
            .collect();
        let batch = batch_convert_timestamps(TimestampBatchRequest {
            lines,
            timezone: "Asia/Shanghai".to_string(),
            output_unit: TimestampUnit::Ms,
            date_format: None,
        });
        assert_eq!(batch.success_count, 1000);
        assert_eq!(batch.error_count, 0);
        assert_eq!(batch.items.len(), 1000);
    }
}
