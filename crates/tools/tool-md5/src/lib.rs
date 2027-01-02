mod md5_core;

use mtools_core::{ToolMetadata, ToolModule};
use serde::{Deserialize, Serialize};

/// Hard upper bound for a single MD5 hash request (10 MiB, UTF-8 bytes).
/// Requests with `input.len() >= MAX_INPUT_BYTES` are rejected with `INPUT_TOO_LARGE`.
pub const MAX_INPUT_BYTES: usize = 10 * 1024 * 1024;

/// Independent module: Local MD5 calculator with 32/16-bit case variants and MD5(MD5).
pub struct Md5Tool;

impl ToolModule for Md5Tool {
    fn metadata(&self) -> ToolMetadata {
        ToolMetadata {
            id: "md5",
            name: "MD5 计算",
            category: "encoding",
            description: "输入文本实时计算 MD5，支持多种输出格式",
            version: env!("CARGO_PKG_VERSION"),
        }
    }
}

/// Supported MD5 output presentation variants.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum Md5Variant {
    #[default]
    #[serde(rename = "hex32_lower")]
    Hex32Lower,
    #[serde(rename = "hex32_upper")]
    Hex32Upper,
    #[serde(rename = "hex16_lower")]
    Hex16Lower,
    #[serde(rename = "hex16_upper")]
    Hex16Upper,
}

impl Md5Variant {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "hex32_lower" => Some(Self::Hex32Lower),
            "hex32_upper" => Some(Self::Hex32Upper),
            "hex16_lower" => Some(Self::Hex16Lower),
            "hex16_upper" => Some(Self::Hex16Upper),
            _ => None,
        }
    }

    /// Formats a standard 32-character lowercase hex MD5 string into the requested variant.
    ///
    /// 16-bit MD5 takes the middle 16 hex characters (0-based `[8..24]`), per PRD §3.2.
    pub fn format_from_canonical(self, canonical_hex32_lower: &str) -> String {
        match self {
            Self::Hex32Lower => canonical_hex32_lower.to_string(),
            Self::Hex32Upper => canonical_hex32_lower.to_ascii_uppercase(),
            Self::Hex16Lower => canonical_hex32_lower[8..24].to_string(),
            Self::Hex16Upper => canonical_hex32_lower[8..24].to_ascii_uppercase(),
        }
    }
}

fn default_variant_string() -> String {
    "hex32_lower".to_string()
}

/// Request payload for the `md5_hash` Tauri command.
///
/// `variant` is kept as a `String` at deserialization time so unknown variants
/// are validated and returned as a structured `INVALID_VARIANT` error instead of
/// failing Tauri argument deserialization with a raw string error.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Md5HashRequest {
    pub input: String,
    #[serde(default = "default_variant_string")]
    pub variant: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Md5ErrorCode {
    InvalidVariant,
    InputTooLarge,
    InternalError,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Md5Error {
    pub code: Md5ErrorCode,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Md5HashResult {
    pub variant: Md5Variant,
    pub value: String,
    pub md5_canonical: String,
    pub md5_of_md5: String,
    pub input_bytes: usize,
    pub input_chars: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Md5HashResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Md5HashResult>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<Md5Error>,
}

impl Md5HashResponse {
    pub fn success(result: Md5HashResult) -> Self {
        Self {
            ok: true,
            result: Some(result),
            error: None,
        }
    }

    pub fn failure(code: Md5ErrorCode, message: impl Into<String>) -> Self {
        Self {
            ok: false,
            result: None,
            error: Some(Md5Error {
                code,
                message: message.into(),
            }),
        }
    }

    pub fn internal_error(message: impl Into<String>) -> Self {
        Self::failure(Md5ErrorCode::InternalError, message)
    }
}

/// Computes MD5 and `MD5(MD5)` for the exact UTF-8 bytes of `request.input`
/// without trimming, normalizing whitespace, or rewriting line endings.
pub fn compute_md5(request: Md5HashRequest) -> Md5HashResponse {
    let Some(variant) = Md5Variant::parse(&request.variant) else {
        return Md5HashResponse::failure(
            Md5ErrorCode::InvalidVariant,
            format!(
                "不支持的输出格式变体 \"{}\"，请选择 32 位或 16 位大小写格式",
                request.variant
            ),
        );
    };

    let bytes = request.input.as_bytes();
    let input_bytes = bytes.len();
    if input_bytes >= MAX_INPUT_BYTES {
        let size_mb = input_bytes as f64 / (1024.0 * 1024.0);
        return Md5HashResponse::failure(
            Md5ErrorCode::InputTooLarge,
            format!(
                "输入内容大小（{size_mb:.2} MB）已达到或超过 10 MB 上限，请缩减内容后重试"
            ),
        );
    }

    let input_chars = request.input.chars().count();
    let md5_canonical = md5_core::md5_hex_lower(bytes);
    let value = variant.format_from_canonical(&md5_canonical);
    // PRD §3.3: MD5(MD5) is always computed on the canonical 32-char lowercase hex ASCII bytes
    // and always output as a 32-char lowercase hex string regardless of the selected variant.
    let md5_of_md5 = md5_core::md5_hex_lower(md5_canonical.as_bytes());

    Md5HashResponse::success(Md5HashResult {
        variant,
        value,
        md5_canonical,
        md5_of_md5,
        input_bytes,
        input_chars,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn metadata_matches_prd_spec() {
        let meta = Md5Tool.metadata();
        assert_eq!(meta.id, "md5");
        assert_eq!(meta.name, "MD5 计算");
        assert_eq!(meta.category, "encoding");
        assert_eq!(meta.description, "输入文本实时计算 MD5，支持多种输出格式");
    }

    #[test]
    fn rfc1321_official_test_vectors() {
        let vectors = [
            ("", "d41d8cd98f00b204e9800998ecf8427e"),
            ("a", "0cc175b9c0f1b6a831c399e269772661"),
            ("abc", "900150983cd24fb0d6963f7d28e17f72"),
            ("message digest", "f96b697d7cb7938d525a2f31aaf161d0"),
            (
                "abcdefghijklmnopqrstuvwxyz",
                "c3fcd3d76192e4007dfb496cca67e13b",
            ),
            (
                "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
                "d174ab98d277d9f5a5611c2c9f419d9f",
            ),
            (
                "12345678901234567890123456789012345678901234567890123456789012345678901234567890",
                "57edf4a22be3c955ac49da2e2107b67a",
            ),
        ];

        for (input, expected) in vectors {
            let resp = compute_md5(Md5HashRequest {
                input: input.to_string(),
                variant: "hex32_lower".to_string(),
            });
            assert!(resp.ok, "expected ok for input {:?}", input);
            let result = resp.result.expect("result present");
            assert_eq!(result.value, expected, "mismatch for {:?}", input);
            assert_eq!(result.md5_canonical, expected);
        }
    }

    #[test]
    fn qa_hello_all_variants_and_stable_md5_of_md5() {
        let cases = [
            (
                "hex32_lower",
                Md5Variant::Hex32Lower,
                "5d41402abc4b2a76b9719d911017c592",
            ),
            (
                "hex32_upper",
                Md5Variant::Hex32Upper,
                "5D41402ABC4B2A76B9719D911017C592",
            ),
            ("hex16_lower", Md5Variant::Hex16Lower, "bc4b2a76b9719d91"),
            ("hex16_upper", Md5Variant::Hex16Upper, "BC4B2A76B9719D91"),
        ];

        for (variant_str, expected_variant, expected_value) in cases {
            let resp = compute_md5(Md5HashRequest {
                input: "hello".to_string(),
                variant: variant_str.to_string(),
            });
            assert!(resp.ok);
            assert!(resp.error.is_none());
            let result = resp.result.expect("result present");
            assert_eq!(result.variant, expected_variant);
            assert_eq!(result.value, expected_value);
            assert_eq!(result.md5_canonical, "5d41402abc4b2a76b9719d911017c592");
            assert_eq!(result.md5_of_md5, "69a329523ce1ec88bf63061863d9cb14");
            assert_eq!(result.input_bytes, 5);
            assert_eq!(result.input_chars, 5);
        }
    }

    #[test]
    fn qa_empty_string_and_whitespace_preservation() {
        let empty = compute_md5(Md5HashRequest {
            input: String::new(),
            variant: "hex32_lower".to_string(),
        });
        assert!(empty.ok);
        let empty_res = empty.result.expect("empty result");
        assert_eq!(empty_res.value, "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(empty_res.md5_of_md5, "74be16979710d4c4e7c6647856088456");
        assert_eq!(empty_res.input_bytes, 0);
        assert_eq!(empty_res.input_chars, 0);

        let single_space = compute_md5(Md5HashRequest {
            input: " ".to_string(),
            variant: "hex32_lower".to_string(),
        });
        assert!(single_space.ok);
        let space_res = single_space.result.expect("space result");
        assert_eq!(space_res.value, "7215ee9c7d9dc229d2921a40e899ec5f");
        assert_ne!(space_res.value, empty_res.value);
        assert_eq!(space_res.input_bytes, 1);
        assert_eq!(space_res.input_chars, 1);

        let padded = compute_md5(Md5HashRequest {
            input: " a ".to_string(),
            variant: "hex32_lower".to_string(),
        });
        assert!(padded.ok);
        assert_eq!(
            padded.result.expect("padded result").value,
            "e49736f09a17efd3daec360132426f43"
        );
    }

    #[test]
    fn qa_utf8_chinese_emoji_and_raw_newlines() {
        let cn = compute_md5(Md5HashRequest {
            input: "你好".to_string(),
            variant: "hex32_lower".to_string(),
        });
        assert!(cn.ok);
        let cn_res = cn.result.expect("cn result");
        assert_eq!(cn_res.value, "7eca689f0d3389d9dea66ae112e5cfd7");
        assert_eq!(cn_res.md5_of_md5, "a2764036fbe87b5880a6fbeb158af5b5");
        assert_eq!(cn_res.input_bytes, 6);
        assert_eq!(cn_res.input_chars, 2);

        let lf = compute_md5(Md5HashRequest {
            input: "hello\n".to_string(),
            variant: "hex32_lower".to_string(),
        });
        assert!(lf.ok);
        assert_eq!(
            lf.result.expect("lf result").value,
            "b1946ac92492d2347c6235b4d2611184"
        );

        let crlf = compute_md5(Md5HashRequest {
            input: "hello\r\n".to_string(),
            variant: "hex32_lower".to_string(),
        });
        assert!(crlf.ok);
        // Raw CRLF must not be normalized to LF
        assert_ne!(
            crlf.result.expect("crlf result").value,
            "b1946ac92492d2347c6235b4d2611184"
        );

        let emoji = compute_md5(Md5HashRequest {
            input: "😀".to_string(),
            variant: "hex32_lower".to_string(),
        });
        assert!(emoji.ok);
        let emoji_res = emoji.result.expect("emoji result");
        assert_eq!(emoji_res.input_bytes, 4);
        assert_eq!(emoji_res.input_chars, 1);
    }

    #[test]
    fn padding_block_boundary_lengths_55_56_63_64_65() {
        // Verify padding edge cases around 56/64 byte MD5 block boundaries.
        let expected = [
            (55usize, "ef1772b6dff9a122358552954ad0df65"),
            (56usize, "3b0c8ac703f828b04c6c197006d17218"),
            (63usize, "b06521f39153d618550606be297466d5"),
            (64usize, "014842d480b571495a4a0363793f7367"),
            (65usize, "c743a45e0d2e6a95cb859adae0248435"),
        ];
        for (len, digest) in expected {
            let resp = compute_md5(Md5HashRequest {
                input: "a".repeat(len),
                variant: "hex32_lower".to_string(),
            });
            assert!(resp.ok);
            assert_eq!(
                resp.result.expect("result").value,
                digest,
                "boundary length {len}"
            );
        }
    }

    #[test]
    fn rejects_invalid_variant_and_oversized_input() {
        let invalid = compute_md5(Md5HashRequest {
            input: "hello".to_string(),
            variant: "sha256".to_string(),
        });
        assert!(!invalid.ok);
        assert!(invalid.result.is_none());
        let err = invalid.error.expect("invalid variant error");
        assert_eq!(err.code, Md5ErrorCode::InvalidVariant);
        assert!(!err.message.is_empty());

        let exact_limit = compute_md5(Md5HashRequest {
            input: "x".repeat(MAX_INPUT_BYTES),
            variant: "hex32_lower".to_string(),
        });
        assert!(!exact_limit.ok);
        assert!(exact_limit.result.is_none());
        assert_eq!(
            exact_limit.error.expect("oversize error").code,
            Md5ErrorCode::InputTooLarge
        );
    }

    #[test]
    fn one_megabyte_input_computes_cleanly_within_budget() {
        let payload = "a".repeat(1024 * 1024);
        let started = Instant::now();
        let resp = compute_md5(Md5HashRequest {
            input: payload,
            variant: "hex32_lower".to_string(),
        });
        let elapsed = started.elapsed();
        assert!(resp.ok);
        let res = resp.result.expect("1mb result");
        assert_eq!(res.input_bytes, 1024 * 1024);
        assert_eq!(res.input_chars, 1024 * 1024);
        assert_eq!(res.value, "7202826a7791073fe2787f0c94603278");
        // Generous ceiling in debug builds while ensuring no pathological slowdown
        assert!(
            elapsed.as_millis() < 2000,
            "1MB MD5 took unexpectedly long: {:?}",
            elapsed
        );
    }

    #[test]
    fn serde_json_contract_uses_expected_field_names() {
        let req: Md5HashRequest =
            serde_json::from_str(r#"{"input":"hello","variant":"hex16_upper"}"#).unwrap();
        let resp = compute_md5(req);
        let json = serde_json::to_value(&resp).unwrap();
        assert_eq!(json["ok"], true);
        assert_eq!(json["result"]["variant"], "hex16_upper");
        assert_eq!(json["result"]["value"], "BC4B2A76B9719D91");
        assert_eq!(
            json["result"]["md5Canonical"],
            "5d41402abc4b2a76b9719d911017c592"
        );
        assert_eq!(
            json["result"]["md5OfMd5"],
            "69a329523ce1ec88bf63061863d9cb14"
        );
        assert_eq!(json["result"]["inputBytes"], 5);
        assert_eq!(json["result"]["inputChars"], 5);
        assert!(json.get("error").is_none());

        let err_resp = compute_md5(Md5HashRequest {
            input: "hello".to_string(),
            variant: "bad".to_string(),
        });
        let err_json = serde_json::to_value(&err_resp).unwrap();
        assert_eq!(err_json["ok"], false);
        assert!(err_json.get("result").is_none());
        assert_eq!(err_json["error"]["code"], "INVALID_VARIANT");
    }
}
