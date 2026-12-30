import { invokeBackend } from "@/core/tauri-bridge";

export type DiffMode = "non_strict" | "strict";
export type DiffIndent = "space2" | "space4";
export type DiffLineKind = "equal" | "insert" | "delete" | "replace";

export interface InlineHighlight {
  start: number;
  end: number;
  kind: "insert" | "delete";
}

export interface DiffLine {
  kind: DiffLineKind;
  leftLineNo?: number;
  rightLineNo?: number;
  leftText?: string;
  rightText?: string;
  leftHighlights?: InlineHighlight[];
  rightHighlights?: InlineHighlight[];
}

export interface JsonDiffRequest {
  left: string;
  right: string;
  mode: DiffMode;
  strictPreserveWhitespace?: boolean;
  ignoreArrayOrder?: boolean;
  indent: DiffIndent;
  contextLines?: number;
  fallbackPlainText?: boolean;
}

export interface JsonDiffResponse {
  ok: boolean;
  isIdentical: boolean;
  ignoredOrderOrFormat?: boolean;
  stats: {
    added: number;
    removed: number;
    modified: number;
  };
  lines: DiffLine[];
  error?: {
    side: "left" | "right" | "both";
    message: string;
    line?: number;
    column?: number;
    rightLine?: number;
    rightColumn?: number;
  };
}

export interface FormatSingleJsonResponse {
  ok: boolean;
  output?: string;
  error?: string;
}

export function callJsonDiff(
  request: JsonDiffRequest,
): Promise<JsonDiffResponse> {
  return invokeBackend<JsonDiffResponse>("json_diff", { request });
}

export function callDiffFormatSide(
  input: string,
  indent: DiffIndent,
): Promise<FormatSingleJsonResponse> {
  return invokeBackend<FormatSingleJsonResponse>("json_diff_format_side", {
    input,
    indent,
  });
}
