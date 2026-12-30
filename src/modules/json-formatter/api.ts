import { invokeBackend } from "@/core/tauri-bridge";

export type JsonIndent = "space2" | "space4" | "tab";
export type JsonFormatMode = "pretty" | "minify";

export interface JsonFormatRequest {
  input: string;
  mode: JsonFormatMode;
  indent: JsonIndent;
  sortKeys: boolean;
  unescape: boolean;
}

export interface JsonFormatResponse {
  ok: boolean;
  output?: string;
  error?: {
    message: string;
    line?: number;
    column?: number;
  };
  stats?: {
    bytes: number;
    lines: number;
  };
}

export interface JsonPathQueryRequest {
  input: string;
  expression: string;
  indent: JsonIndent;
  unwrapSingle: boolean;
}

export interface JsonPathQueryResponse {
  ok: boolean;
  matchCount: number;
  output?: string;
  error?: {
    type: "INVALID_JSON" | "INVALID_JSONPATH";
    message: string;
  };
}

export type JsonPathSuggestionKind =
  | "key"
  | "recursiveKey"
  | "operator"
  | "value";

export interface JsonPathSuggestRequest {
  input: string;
  expression: string;
  cursor?: number;
}

export interface JsonPathSuggestItem {
  label: string;
  insertText: string;
  kind: JsonPathSuggestionKind;
  valueType?: string;
  detail?: string;
  replaceStart: number;
  replaceEnd: number;
}

export interface JsonPathSuggestResponse {
  ok: boolean;
  autoHighlight: boolean;
  items: JsonPathSuggestItem[];
}

export function callJsonFormat(
  request: JsonFormatRequest,
): Promise<JsonFormatResponse> {
  return invokeBackend<JsonFormatResponse>("json_format", { request });
}

export function callJsonPathQuery(
  request: JsonPathQueryRequest,
): Promise<JsonPathQueryResponse> {
  return invokeBackend<JsonPathQueryResponse>("json_query_path", { request });
}

export function callJsonPathSuggest(
  request: JsonPathSuggestRequest,
): Promise<JsonPathSuggestResponse> {
  return invokeBackend<JsonPathSuggestResponse>("json_suggest_path", {
    request,
  });
}
