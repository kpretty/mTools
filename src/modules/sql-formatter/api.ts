import { invokeBackend } from "@/core/tauri-bridge";

export type SqlDialect = "standard" | "spark" | "hive" | "impala";
export type SqlKeywordCase = "upper" | "lower" | "preserve";
export type SqlKeywordCaseAction = "toggle" | "upper" | "lower";
export type AppliedKeywordCase = "upper" | "lower";

export interface SqlTemplateInfo {
  id: string;
  name: string;
  description: string;
  isDefault: boolean;
}

export interface SqlStats {
  bytes: number;
  lines: number;
}

export interface SqlSyntaxError {
  code: string;
  message: string;
  line: number;
  column: number;
}

export interface SqlFormatRequest {
  input: string;
  dialect: SqlDialect;
  templateId?: string;
  keywordCase: SqlKeywordCase;
}

export interface SqlFormatResponse {
  ok: boolean;
  output?: string;
  warning?: string;
  error?: string;
  stats?: SqlStats;
}

export interface SqlMinifyRequest {
  input: string;
  dialect: SqlDialect;
}

export interface SqlMinifyResponse {
  ok: boolean;
  output?: string;
  warning?: string;
  error?: string;
  stats?: SqlStats;
}

export interface SqlKeywordCaseRequest {
  input: string;
  dialect: SqlDialect;
  action: SqlKeywordCaseAction;
}

export interface SqlKeywordCaseResponse {
  ok: boolean;
  output?: string;
  appliedCase?: AppliedKeywordCase;
  changedCount: number;
  error?: string;
}

export interface SqlValidateRequest {
  input: string;
  dialect: SqlDialect;
}

export interface SqlValidateResponse {
  ok: boolean;
  valid: boolean;
  errors: SqlSyntaxError[];
  stats: SqlStats;
}

export function callSqlListTemplates(): Promise<SqlTemplateInfo[]> {
  return invokeBackend<SqlTemplateInfo[]>("sql_list_templates");
}

export function callSqlFormat(
  request: SqlFormatRequest,
): Promise<SqlFormatResponse> {
  return invokeBackend<SqlFormatResponse>("sql_format", { request });
}

export function callSqlMinify(
  request: SqlMinifyRequest,
): Promise<SqlMinifyResponse> {
  return invokeBackend<SqlMinifyResponse>("sql_minify", { request });
}

export function callSqlToggleKeywordCase(
  request: SqlKeywordCaseRequest,
): Promise<SqlKeywordCaseResponse> {
  return invokeBackend<SqlKeywordCaseResponse>("sql_toggle_keyword_case", {
    request,
  });
}

export function callSqlValidate(
  request: SqlValidateRequest,
): Promise<SqlValidateResponse> {
  return invokeBackend<SqlValidateResponse>("sql_validate", { request });
}
