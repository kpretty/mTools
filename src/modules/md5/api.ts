import { invokeBackend } from "@/core/tauri-bridge";

export type Md5Variant =
  | "hex32_lower"
  | "hex32_upper"
  | "hex16_lower"
  | "hex16_upper";

export type Md5ErrorCode =
  | "INVALID_VARIANT"
  | "INPUT_TOO_LARGE"
  | "INTERNAL_ERROR";

export interface Md5HashRequest {
  input: string;
  variant: Md5Variant;
}

export interface Md5HashResult {
  variant: Md5Variant;
  value: string;
  md5Canonical: string;
  md5OfMd5: string;
  inputBytes: number;
  inputChars: number;
}

export interface Md5HashError {
  code: Md5ErrorCode;
  message: string;
}

export interface Md5HashResponse {
  ok: boolean;
  result?: Md5HashResult;
  error?: Md5HashError;
}

export function callMd5Hash(request: Md5HashRequest): Promise<Md5HashResponse> {
  return invokeBackend<Md5HashResponse>("md5_hash", { request });
}
