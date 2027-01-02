import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  Calculator,
  Check,
  Copy,
  Hash,
  Info,
  Loader2,
  Trash2,
} from "lucide-react";
import { ActionToast, type ToastNotice } from "@/components/ActionToast";
import { loadToolPrefs, saveToolPrefs } from "@/core/storage";
import { isTauriRuntime } from "@/core/tauri-bridge";
import { useIsToolActive } from "@/core/tool-context";
import {
  callMd5Hash,
  type Md5HashError,
  type Md5HashResult,
  type Md5Variant,
} from "./api";
import { VariantSelector, type VariantOption } from "./VariantSelector";

const TOOL_ID = "md5";
const DEBOUNCE_MS = 150;
const LARGE_INPUT_BYTES = 2 * 1024 * 1024; // 2 MiB: pause live debounced recompute
const MAX_INPUT_BYTES = 10 * 1024 * 1024; // 10 MiB: backend upper bound

interface Md5Prefs extends Record<string, unknown> {
  variant: Md5Variant;
  autoCompute: boolean;
}

const DEFAULT_PREFS: Md5Prefs = {
  variant: "hex32_lower",
  autoCompute: true,
};

const VARIANT_OPTIONS: readonly VariantOption[] = [
  {
    value: "hex32_lower",
    label: "32 位小写",
    badge: "32 位小写 hex",
    hint: "32 hex",
  },
  {
    value: "hex32_upper",
    label: "32 位大写",
    badge: "32 位大写 hex",
    hint: "32 HEX",
  },
  {
    value: "hex16_lower",
    label: "16 位小写",
    badge: "16 位小写 hex（中间 16 位）",
    hint: "中间 16 hex",
  },
  {
    value: "hex16_upper",
    label: "16 位大写",
    badge: "16 位大写 hex（中间 16 位）",
    hint: "中间 16 HEX",
  },
];

const VARIANT_SET = new Set<string>(VARIANT_OPTIONS.map((v) => v.value));

function isMd5Variant(value: unknown): value is Md5Variant {
  return typeof value === "string" && VARIANT_SET.has(value);
}

function loadSanitizedPrefs(): Md5Prefs {
  const raw = loadToolPrefs<Md5Prefs>(TOOL_ID, DEFAULT_PREFS);
  return {
    variant: isMd5Variant(raw.variant) ? raw.variant : DEFAULT_PREFS.variant,
    autoCompute:
      typeof raw.autoCompute === "boolean"
        ? raw.autoCompute
        : DEFAULT_PREFS.autoCompute,
  };
}

/**
 * Counts Unicode scalar values and UTF-8 byte length in a single zero-allocation pass,
 * matching Rust `str::chars().count()` and `str::len()`.
 */
function measureUtf8Stats(text: string): { chars: number; bytes: number } {
  let chars = 0;
  let bytes = 0;
  const len = text.length;
  for (let i = 0; i < len; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
      chars += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
      chars += 1;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < len) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        chars += 1;
        i += 1;
      } else {
        bytes += 3;
        chars += 1;
      }
    } else {
      bytes += 3;
      chars += 1;
    }
  }
  return { chars, bytes };
}

function formatSizeMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy execCommand fallback
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export default function Md5Module() {
  const isToolActive = useIsToolActive();
  const [prefs, setPrefs] = useState<Md5Prefs>(loadSanitizedPrefs);

  // Ephemeral in-memory state only (PRD §2.1 & §3.4: never persisted to storage)
  const [input, setInput] = useState<string>("");
  const [result, setResult] = useState<Md5HashResult | null>(null);
  const [lastComputedInput, setLastComputedInput] = useState<string | null>(
    null,
  );
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [error, setError] = useState<Md5HashError | null>(null);
  const [runtimeNotice, setRuntimeNotice] = useState<string | null>(null);
  const [isComputing, setIsComputing] = useState<boolean>(false);

  // Copy feedback & Toast
  const [copiedTarget, setCopiedTarget] = useState<"primary" | "secondary" | null>(
    null,
  );
  const [toast, setToast] = useState<ToastNotice | null>(null);

  const requestSeqRef = useRef(0);
  const debounceTimerRef = useRef<number | null>(null);
  const pasteTriggeredRef = useRef(false);
  const copiedTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);

  const inputStats = useMemo(() => measureUtf8Stats(input), [input]);
  const isLargeInput =
    inputStats.bytes > LARGE_INPUT_BYTES && inputStats.bytes < MAX_INPUT_BYTES;
  const isOverLimit = inputStats.bytes >= MAX_INPUT_BYTES;
  const isStale =
    result !== null && lastComputedInput !== null && lastComputedInput !== input;

  const activeVariantMeta =
    VARIANT_OPTIONS.find((v) => v.value === (result?.variant ?? prefs.variant)) ??
    VARIANT_OPTIONS[0];

  const updatePrefs = useCallback((patch: Partial<Md5Prefs>) => {
    setPrefs((prev) => {
      const next: Md5Prefs = {
        variant: isMd5Variant(patch.variant) ? patch.variant : prev.variant,
        autoCompute:
          typeof patch.autoCompute === "boolean"
            ? patch.autoCompute
            : prev.autoCompute,
      };
      saveToolPrefs(TOOL_ID, next);
      return next;
    });
  }, []);

  const showToast = useCallback(
    (notice: Omit<ToastNotice, "id">, durationMs = 2400) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      const id = ++toastIdRef.current;
      setToast({ ...notice, id });
      toastTimerRef.current = window.setTimeout(() => {
        setToast((cur) => (cur?.id === id ? null : cur));
      }, durationMs);
    },
    [],
  );

  const clearPendingDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) {
      setRuntimeNotice(
        "当前处于纯浏览器预览模式，本地 MD5 计算命令 md5_hash 需在 Tauri 桌面端 (pnpm tauri dev) 中运行。",
      );
    }
    return () => {
      clearPendingDebounce();
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [clearPendingDebounce]);

  const executeHash = useCallback(
    async (
      text: string,
      variant: Md5Variant,
      allowVariantFallback = true,
    ): Promise<void> => {
      clearPendingDebounce();
      const seq = ++requestSeqRef.current;
      setIsComputing(true);
      const startedAt = performance.now();

      try {
        const resp = await callMd5Hash({ input: text, variant });
        if (seq !== requestSeqRef.current) return;

        setIsComputing(false);
        setRuntimeNotice(null);

        if (resp.ok && resp.result) {
          setResult(resp.result);
          setLastComputedInput(text);
          setElapsedMs(Math.max(0, Math.round(performance.now() - startedAt)));
          setError(null);
          return;
        }

        const err = resp.error ?? {
          code: "INTERNAL_ERROR" as const,
          message: "计算失败，请重试",
        };

        // PRD §3.4 & §5: on INVALID_VARIANT, notify and fall back to hex32_lower
        if (
          err.code === "INVALID_VARIANT" &&
          allowVariantFallback &&
          variant !== "hex32_lower"
        ) {
          updatePrefs({ variant: "hex32_lower" });
          showToast(
            {
              tone: "error",
              message: `${err.message}，已自动回退至 32 位小写`,
            },
            3200,
          );
          await executeHash(text, "hex32_lower", false);
          return;
        }

        // Preserve user input and previous valid result on error (PRD §3.4 & §5)
        setError(err);
      } catch (caught) {
        if (seq !== requestSeqRef.current) return;
        setIsComputing(false);
        const msg = caught instanceof Error ? caught.message : String(caught);
        if (!isTauriRuntime()) {
          setRuntimeNotice(msg);
        } else {
          setError({
            code: "INTERNAL_ERROR",
            message: "计算失败，请重试",
          });
        }
      }
    },
    [clearPendingDebounce, showToast, updatePrefs],
  );

  const handleComputeNow = useCallback(() => {
    void executeHash(input, prefs.variant);
  }, [executeHash, input, prefs.variant]);

  // Global Cmd/Ctrl + Enter explicit compute shortcut (scoped to active tab)
  useEffect(() => {
    if (!isToolActive) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        void executeHash(input, prefs.variant);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isToolActive, executeHash, input, prefs.variant]);

  const handleInputChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      const nextValue = event.target.value;
      const wasPaste = pasteTriggeredRef.current;
      pasteTriggeredRef.current = false;

      setInput(nextValue);

      // Empty input returns to calm empty state without error (PRD §2.3 & §3.4)
      if (nextValue.length === 0) {
        clearPendingDebounce();
        requestSeqRef.current += 1;
        setIsComputing(false);
        setResult(null);
        setLastComputedInput(null);
        setElapsedMs(null);
        setError(null);
        return;
      }

      if (!prefs.autoCompute) {
        clearPendingDebounce();
        return;
      }

      // Paste triggers immediately (including one-shot paste for >2MB per PRD §3.4)
      if (wasPaste) {
        clearPendingDebounce();
        void executeHash(nextValue, prefs.variant);
        return;
      }

      const { bytes } = measureUtf8Stats(nextValue);
      if (bytes > LARGE_INPUT_BYTES) {
        // Pause debounced auto-recompute when >2MB (PRD §2.2 & §3.4)
        clearPendingDebounce();
        return;
      }

      clearPendingDebounce();
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void executeHash(nextValue, prefs.variant);
      }, DEBOUNCE_MS);
    },
    [clearPendingDebounce, executeHash, prefs.autoCompute, prefs.variant],
  );

  const handlePaste = useCallback(() => {
    pasteTriggeredRef.current = true;
    // Reset flag on next animation frame if paste produces no change event
    window.requestAnimationFrame(() => {
      pasteTriggeredRef.current = false;
    });
  }, []);

  const handleVariantChange = useCallback(
    (nextVariant: Md5Variant) => {
      updatePrefs({ variant: nextVariant });
      // Immediately recompute/reformat primary result when input exists or a result is currently shown
      if (input.length > 0 || result !== null) {
        void executeHash(input, nextVariant);
      }
    },
    [executeHash, input, result, updatePrefs],
  );

  const handleToggleAutoCompute = useCallback(() => {
    const nextAuto = !prefs.autoCompute;
    updatePrefs({ autoCompute: nextAuto });
    if (
      nextAuto &&
      input.length > 0 &&
      inputStats.bytes <= LARGE_INPUT_BYTES &&
      lastComputedInput !== input
    ) {
      void executeHash(input, prefs.variant);
    }
  }, [
    executeHash,
    input,
    inputStats.bytes,
    lastComputedInput,
    prefs.autoCompute,
    prefs.variant,
    updatePrefs,
  ]);

  const handleClear = useCallback(() => {
    clearPendingDebounce();
    requestSeqRef.current += 1;
    setIsComputing(false);
    setInput("");
    setResult(null);
    setLastComputedInput(null);
    setElapsedMs(null);
    setError(null);
    setCopiedTarget(null);
  }, [clearPendingDebounce]);

  const handleCopy = useCallback(
    async (
      target: "primary" | "secondary",
      value: string,
      successMessage: string,
    ) => {
      const ok = await copyTextToClipboard(value);
      if (ok) {
        setCopiedTarget(target);
        if (copiedTimerRef.current !== null) {
          window.clearTimeout(copiedTimerRef.current);
        }
        copiedTimerRef.current = window.setTimeout(() => {
          setCopiedTarget((cur) => (cur === target ? null : cur));
        }, 1600);
        showToast({ tone: "success", message: successMessage });
      } else {
        showToast(
          { tone: "error", message: "复制失败，请手动选择文本复制" },
          3400,
        );
      }
    },
    [showToast],
  );

  return (
    <div className="h-full w-full flex flex-col overflow-y-auto p-3.5">
      <div className="flex-1 min-h-0 w-full max-w-[1200px] mx-auto flex flex-col gap-3">
        {/* Section 2.1: Toolbar (L2 Floating Glass Card) */}
        <div className="glass-l2 rounded-[14px] px-3 py-2 flex items-center flex-wrap justify-between gap-2 shrink-0 relative z-20">
          <div className="flex items-center flex-wrap gap-2">
            {/* Output Format Variant Dropdown (Custom L2 Glass Popover) */}
            <div className="inline-flex items-center gap-2">
              <span
                id="md5-variant-label"
                className="text-fs-label font-medium leading-none shrink-0"
                style={{ color: "var(--text-secondary)" }}
              >
                输出格式
              </span>
              <VariantSelector
                id="md5-variant-select"
                labelId="md5-variant-label"
                value={prefs.variant}
                options={VARIANT_OPTIONS}
                onChange={handleVariantChange}
                isToolActive={isToolActive}
              />
            </div>

            <div
              aria-hidden="true"
              className="hidden sm:block w-px h-5"
              style={{ background: "var(--glass-l3-border)" }}
            />

            {/* Auto-compute Toggle Switch */}
            <button
              type="button"
              role="switch"
              aria-checked={prefs.autoCompute}
              onClick={handleToggleAutoCompute}
              className={`glass-btn ${prefs.autoCompute ? "glass-btn-active" : ""}`}
              title="开启后输入防抖自动计算、粘贴立即计算；关闭后需点击计算或按 ⌘/Ctrl + Enter"
            >
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full transition-colors"
                style={{
                  background: prefs.autoCompute
                    ? "var(--accent)"
                    : "var(--text-tertiary)",
                }}
              />
              <span>输入时自动计算</span>
            </button>
          </div>

          <div className="flex items-center flex-wrap gap-2">
            {/* Explicit Compute Action */}
            <button
              type="button"
              onClick={handleComputeNow}
              disabled={isComputing}
              className="glass-btn glass-btn-primary"
              title="按当前输入与输出格式计算 MD5 (⌘/Ctrl + Enter)"
            >
              {isComputing ? (
                <Loader2 size={13.5} className="animate-spin" />
              ) : (
                <Calculator size={13.5} />
              )}
              <span>计算</span>
            </button>

            {/* Copy Primary Result */}
            <button
              type="button"
              disabled={!result}
              onClick={() => {
                if (result) {
                  void handleCopy("primary", result.value, "已复制主结果");
                }
              }}
              className={`glass-btn ${copiedTarget === "primary" ? "glass-btn-active" : ""}`}
              title="复制当前主 MD5 结果"
            >
              {copiedTarget === "primary" ? (
                <Check size={13.5} />
              ) : (
                <Copy size={13.5} />
              )}
              <span>{copiedTarget === "primary" ? "已复制" : "复制主结果"}</span>
            </button>

            {/* Clear */}
            <button
              type="button"
              disabled={!input && !result && !error}
              onClick={handleClear}
              className="glass-btn"
              title="清空输入内容与结果"
            >
              <Trash2 size={13.5} />
              <span>清空</span>
            </button>
          </div>
        </div>

        {/* Runtime Notice (browser preview fallback) */}
        {runtimeNotice && (
          <div
            role="status"
            className="glass-l2 rounded-[12px] px-3.5 py-2 flex items-center gap-2 text-fs-label shrink-0"
            style={{
              background: "var(--status-warn-bg)",
              borderColor: "var(--status-warn-border)",
              color: "var(--status-warn-text)",
            }}
          >
            <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
            <span className="select-text">{runtimeNotice}</span>
          </div>
        )}

        {/* Structured Error Banner (e.g. INPUT_TOO_LARGE / INTERNAL_ERROR) */}
        {error && (
          <div
            role="alert"
            className="glass-l2 rounded-[12px] px-3.5 py-2.5 flex items-start gap-2 text-fs-label shrink-0"
            style={{
              background:
                error.code === "INPUT_TOO_LARGE"
                  ? "var(--status-warn-bg)"
                  : "var(--status-error-bg)",
              borderColor:
                error.code === "INPUT_TOO_LARGE"
                  ? "var(--status-warn-border)"
                  : "var(--status-error-border)",
              color:
                error.code === "INPUT_TOO_LARGE"
                  ? "var(--status-warn-text)"
                  : "var(--status-error-text)",
            }}
          >
            <AlertCircle
              size={15}
              className="shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="flex-1 min-w-0 select-text">
              <span className="font-medium">{error.message}</span>
              <span className="ml-2 opacity-75 font-mono-code text-fs-xs">
                ({error.code})
              </span>
            </div>
          </div>
        )}

        {/* Section 2.2: Input Area (L3 Content Workspace) */}
        <section
          aria-label="输入文本区"
          className="glass-l3 flex-1 min-h-[220px] flex flex-col overflow-hidden"
        >
          <div
            className="px-3.5 py-2 flex items-center justify-between gap-2 border-b shrink-0"
            style={{ borderColor: "var(--glass-l3-border)" }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="text-fs-label font-medium"
                style={{ color: "var(--text-primary)" }}
              >
                输入文本
              </span>
              <span
                className="text-fs-xs"
                style={{ color: "var(--text-tertiary)" }}
              >
                UTF-8 原文计算 · 不裁剪空白与换行
              </span>
            </div>
            {isComputing && (
              <span
                className="inline-flex items-center gap-1 text-fs-xs shrink-0"
                style={{ color: "var(--accent)" }}
              >
                <Loader2 size={12} className="animate-spin" />
                <span>计算中…</span>
              </span>
            )}
          </div>

          <textarea
            value={input}
            onChange={handleInputChange}
            onPaste={handlePaste}
            placeholder="输入或粘贴要计算 MD5 的文本…"
            aria-label="输入要计算 MD5 的文本"
            spellCheck={false}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            className="flex-1 w-full min-h-[140px] resize-none bg-transparent border-none outline-none px-3.5 py-3 font-mono-code text-fs-body leading-relaxed"
            style={{ color: "var(--text-primary)" }}
          />

          {/* Large Input (> 2MB) Lightweight Notice */}
          {(isLargeInput || isOverLimit) && (
            <div
              className="mx-3.5 mb-2 rounded-[10px] px-3 py-1.5 flex items-center gap-2 text-fs-caption"
              style={{
                background: "var(--status-warn-bg)",
                border: "1px solid var(--status-warn-border)",
                color: "var(--status-warn-text)",
              }}
            >
              <AlertTriangle size={13.5} className="shrink-0" aria-hidden="true" />
              <span>
                {isOverLimit
                  ? `当前文本 ${formatSizeMb(inputStats.bytes)} 已达到或超过 10 MB 上限，请缩减内容后再计算`
                  : `文本较大（${formatSizeMb(inputStats.bytes)}），已暂停实时自动计算，按 ⌘/Ctrl + Enter 或点击「计算」`}
              </span>
            </div>
          )}

          {/* Input Stats Footer */}
          <div
            className="px-3.5 py-1.5 flex items-center justify-between gap-2 border-t shrink-0 text-fs-caption"
            style={{
              borderColor: "var(--glass-l3-border)",
              color: "var(--text-tertiary)",
            }}
          >
            <span className="truncate">
              快捷键 <kbd className="font-mono-code">⌘/Ctrl + Enter</kbd> 立即计算
            </span>
            <span className="font-mono-code shrink-0 tabular-nums">
              {inputStats.chars.toLocaleString()} 字符 ·{" "}
              {inputStats.bytes.toLocaleString()} 字节 (UTF-8)
              {inputStats.bytes >= 1024 * 1024
                ? ` · ${formatSizeMb(inputStats.bytes)}`
                : ""}
            </span>
          </div>
        </section>

        {/* Section 2.3: Result Area (L3 Content Workspace, Primary + Secondary Hierarchy) */}
        <section
          aria-label="MD5 计算结果"
          className="glass-l3 px-4 py-4 shrink-0 flex flex-col gap-3"
        >
          {!result ? (
            <div className="py-5 flex flex-col items-center justify-center text-center gap-1.5">
              <div
                className="w-9 h-9 rounded-[11px] flex items-center justify-center mb-0.5"
                style={{
                  background: "var(--control-bg)",
                  border: "1px solid var(--control-border)",
                  color: "var(--text-tertiary)",
                }}
              >
                <Hash size={18} aria-hidden="true" />
              </div>
              <p
                className="m-0 text-fs-body font-medium"
                style={{ color: "var(--text-secondary)" }}
              >
                {prefs.autoCompute
                  ? "输入文本后自动计算 MD5"
                  : "输入文本后点击「计算」或按 ⌘/Ctrl + Enter 计算 MD5"}
              </p>
              <p
                className="m-0 text-fs-caption"
                style={{ color: "var(--text-tertiary)" }}
              >
                空文本默认保持空态；点击「计算」可查看空字符串摘要
              </p>
            </div>
          ) : (
            <>
              {/* Primary MD5 Result (Visual Focus) */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                  <div
                    className="font-mono-code text-fs-xl font-semibold tracking-[0.02em] break-all select-text leading-snug"
                    style={{ color: "var(--text-primary)" }}
                    data-testid="md5-primary-value"
                  >
                    {result.value}
                  </div>
                  <div className="flex items-center flex-wrap gap-2 text-fs-caption">
                    <span
                      className="px-2 py-0.5 rounded-full font-medium"
                      style={{
                        background: "var(--accent-soft)",
                        border: "1px solid var(--accent-border)",
                        color: "var(--accent)",
                      }}
                    >
                      {activeVariantMeta.badge}
                    </span>
                    <span
                      className="font-mono-code tabular-nums"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      {result.inputBytes.toLocaleString()} 字节
                      {elapsedMs !== null ? ` · ${elapsedMs} ms` : ""}
                    </span>
                    {isStale && (
                      <span
                        className="px-2 py-0.5 rounded-full"
                        style={{
                          background: "var(--status-warn-bg)",
                          border: "1px solid var(--status-warn-border)",
                          color: "var(--status-warn-text)",
                        }}
                      >
                        输入已变更，点击计算更新
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    void handleCopy("primary", result.value, "已复制主结果")
                  }
                  className={`glass-btn shrink-0 ${copiedTarget === "primary" ? "glass-btn-active" : ""}`}
                  title="复制当前主 MD5 结果"
                >
                  {copiedTarget === "primary" ? (
                    <Check size={14} />
                  ) : (
                    <Copy size={14} />
                  )}
                  <span>{copiedTarget === "primary" ? "已复制" : "复制"}</span>
                </button>
              </div>

              {/* Secondary Info: MD5(MD5) — deliberately subtle, small, low-contrast */}
              <div
                className="pt-2.5 border-t flex items-center justify-between gap-2"
                style={{ borderColor: "var(--glass-l3-border)" }}
              >
                <div className="flex items-center flex-wrap gap-x-2 gap-y-1 min-w-0 flex-1">
                  <span
                    className="inline-flex items-center gap-1 text-fs-caption font-normal shrink-0"
                    style={{ color: "var(--text-tertiary)" }}
                    title="对主 MD5 的标准 32 位小写值再取一次 MD5"
                  >
                    <span>MD5 的 MD5</span>
                    <Info size={12} aria-hidden="true" />
                  </span>
                  <span
                    className="font-mono-code text-fs-caption font-normal break-all select-text"
                    style={{ color: "var(--text-secondary)" }}
                    data-testid="md5-secondary-value"
                  >
                    {result.md5OfMd5}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    void handleCopy(
                      "secondary",
                      result.md5OfMd5,
                      "已复制 MD5 的 MD5",
                    )
                  }
                  aria-label="复制 MD5 的 MD5"
                  title="复制 MD5 的 MD5（固定 32 位小写）"
                  className="w-7 h-7 rounded-[8px] flex items-center justify-center border border-transparent bg-transparent cursor-pointer shrink-0 transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                  style={{
                    color:
                      copiedTarget === "secondary"
                        ? "var(--accent)"
                        : "var(--text-tertiary)",
                  }}
                >
                  {copiedTarget === "secondary" ? (
                    <Check size={13} />
                  ) : (
                    <Copy size={13} />
                  )}
                </button>
              </div>
            </>
          )}
        </section>
      </div>

      <ActionToast notice={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
