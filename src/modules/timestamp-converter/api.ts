import { invokeBackend } from "@/core/tauri-bridge";

export type TimestampUnit = "ms" | "s";
export type ConvertDirection = "ts_to_date" | "date_to_ts" | "auto";
export type DetectedDirection = "ts_to_date" | "date_to_ts";

export interface TimezoneOption {
  id: string;
  offset: string;
  label: string;
}

export interface TimestampConvertRequest {
  input: string;
  direction: ConvertDirection;
  timezone: string;
  outputUnit?: TimestampUnit;
  dateFormat?: string;
}

export interface TimestampConvertError {
  code: "EMPTY_INPUT" | "INVALID_FORMAT" | "INVALID_TIMEZONE" | "OUT_OF_RANGE";
  message: string;
}

export interface TimestampConvertResponse {
  ok: boolean;
  detectedDirection?: DetectedDirection;
  detectedInputUnit?: TimestampUnit;
  output?: string;
  error?: TimestampConvertError;
}

export interface TimestampBatchRequest {
  lines: string[];
  timezone: string;
  outputUnit: TimestampUnit;
  dateFormat?: string;
}

export interface TimestampBatchItem {
  index: number;
  input: string;
  ok: boolean;
  detectedDirection?: DetectedDirection;
  detectedInputUnit?: TimestampUnit;
  output?: string;
  errorMessage?: string;
}

export interface TimestampBatchResponse {
  items: TimestampBatchItem[];
  successCount: number;
  errorCount: number;
}

export function callListTimezones(): Promise<TimezoneOption[]> {
  return invokeBackend<TimezoneOption[]>("timestamp_list_timezones");
}

export function callTimestampConvert(
  request: TimestampConvertRequest,
): Promise<TimestampConvertResponse> {
  return invokeBackend<TimestampConvertResponse>("timestamp_convert", {
    request,
  });
}

export function callTimestampBatchConvert(
  request: TimestampBatchRequest,
): Promise<TimestampBatchResponse> {
  return invokeBackend<TimestampBatchResponse>("timestamp_batch_convert", {
    request,
  });
}
