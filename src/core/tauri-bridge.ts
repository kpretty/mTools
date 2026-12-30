import { invoke } from "@tauri-apps/api/core";

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

/**
 * Invoke a Rust backend Tauri command.
 * All heavy JSON parsing, 64-bit integer handling, JSONPath queries, and Diff
 * computation run exclusively inside the Rust backend.
 */
export async function invokeBackend<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error(
      `当前运行在纯浏览器预览模式，Rust 本地命令 "${command}" 需要通过 Tauri 桌面端 (pnpm tauri dev) 执行。`,
    );
  }
  return invoke<T>(command, args);
}
