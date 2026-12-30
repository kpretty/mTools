use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Metadata describing an isolated backend tool module.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolMetadata {
    pub id: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub description: &'static str,
    pub version: &'static str,
}

/// Core contract implemented by every independent tool crate.
/// `mtools-core` must never depend on any concrete tool crate.
pub trait ToolModule: Send + Sync {
    fn metadata(&self) -> ToolMetadata;
}

/// Common indentation preference shared across formatting/diff tools.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum IndentStyle {
    #[default]
    Space2,
    Space4,
    Tab,
}

impl IndentStyle {
    pub fn as_bytes(self) -> &'static [u8] {
        match self {
            IndentStyle::Space2 => b"  ",
            IndentStyle::Space4 => b"    ",
            IndentStyle::Tab => b"\t",
        }
    }
}

/// Unified core error taxonomy for mTools modules.
#[derive(Debug, Error)]
pub enum MtoolsError {
    #[error("Invalid input: {0}")]
    InvalidInput(String),

    #[error("Parse error at line {line}, column {column}: {message}")]
    ParseError {
        message: String,
        line: usize,
        column: usize,
    },

    #[error("Query error: {0}")]
    QueryError(String),

    #[error("Internal error: {0}")]
    Internal(String),
}
