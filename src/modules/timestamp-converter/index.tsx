import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ListChecks,
  Pause,
  Play,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { ActionToast, type ToastNotice } from "@/components/ActionToast";
import { loadToolPrefs, saveToolPrefs } from "@/core/storage";
import { isTauriRuntime } from "@/core/tauri-bridge";
import { useIsToolActive } from "@/core/tool-context";
import {
  callListTimezones,
  callTimestampBatchConvert,
  callTimestampConvert,
  type TimestampBatchResponse,
  type TimestampConvertResponse,
  type TimestampUnit,
  type TimezoneOption,
} from "./api";
import { TimezoneSelector } from "./TimezoneSelector";

const TOOL_ID = "timestamp-converter";
const DEFAULT_TIMEZONE = "Asia/Shanghai";
const MAX_BATCH_LINES = 10_000;

type DateFormatPreset =
  | "yyyy-MM-dd HH:mm:ss"
  | "yyyy-MM-dd HH:mm:ss.SSS"
  | "ISO 8601";

type BatchViewMode = "paired" | "outputOnly";

interface TimestampPrefs extends Record<string, unknown> {
  timezone: string;
  liveUnit: TimestampUnit;
  dateToTsUnit: TimestampUnit;
  dateFormat: DateFormatPreset;
  batchOutputUnit: TimestampUnit;
  batchViewMode: BatchViewMode;
  batchExpanded: boolean;
}

const DEFAULT_PREFS: TimestampPrefs = {
  timezone: DEFAULT_TIMEZONE,
  liveUnit: "ms",
  dateToTsUnit: "ms",
  dateFormat: "yyyy-MM-dd HH:mm:ss",
  batchOutputUnit: "ms",
  batchViewMode: "paired",
  batchExpanded: false,
};

const FORMAT_OPTIONS: Array<{ value: DateFormatPreset; label: string }> = [
  { value: "yyyy-MM-dd HH:mm:ss", label: "标准" },
  { value: "yyyy-MM-dd HH:mm:ss.SSS", label: "含毫秒" },
  { value: "ISO 8601", label: "ISO 8601" },
];

const FALLBACK_TIMEZONES: TimezoneOption[] = [
  {
    id: "Asia/Shanghai",
    offset: "UTC+08:00",
    label: "Asia/Shanghai (UTC+08:00)",
  },
  { id: "UTC", offset: "UTC+00:00", label: "UTC (UTC+00:00)" },
  { id: "Asia/Tokyo", offset: "UTC+09:00", label: "Asia/Tokyo (UTC+09:00)" },
  {
    id: "America/New_York",
    offset: "UTC-05:00",
    label: "America/New_York (UTC-05:00)",
  },
  {
    id: "Europe/London",
    offset: "UTC+00:00",
    label: "Europe/London (UTC+00:00)",
  },
];

/**
 * Format a JS epoch millisecond value into `yyyy-MM-dd HH:mm:ss` for live clock preview.
 * Returns null if the browser's Intl engine does not recognize a legacy IANA alias,
 * allowing callers to fall back to the Rust backend.
 */
function formatEpochMsInTimezone(
  epochMs: number,
  timezone: string,
): string | null {
  try {
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    const parts = formatter.formatToParts(new Date(epochMs));
    const map: Record<string, string> = {};
    for (const part of parts) {
      if (part.type !== "literal") {
        map[part.type] = part.value;
      }
    }
    if (!map.year || !map.month || !map.day) return null;
    return `${map.year}-${map.month}-${map.day} ${map.hour ?? "00"}:${map.minute ?? "00"}:${map.second ?? "00"}`;
  } catch {
    return null;
  }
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

export default function TimestampConverterModule() {
  const isToolActive = useIsToolActive();
  const [prefs, setPrefs] = useState<TimestampPrefs>(() =>
    loadToolPrefs<TimestampPrefs>(TOOL_ID, DEFAULT_PREFS),
  );

  // Timezone catalog loaded from Rust IANA tzdb
  const [timezones, setTimezones] = useState<TimezoneOption[]>(FALLBACK_TIMEZONES);
  const [runtimeNotice, setRuntimeNotice] = useState<string | null>(null);

  // Section 2.1: Live current timestamp state
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [fallbackLiveDate, setFallbackLiveDate] = useState<string>("");

  // Section 2.3 A: Timestamp -> Date
  const [tsInput, setTsInput] = useState<string>("");
  const [tsResult, setTsResult] = useState<TimestampConvertResponse | null>(null);

  // Section 2.3 B: Date -> Timestamp
  const [dateInput, setDateInput] = useState<string>("");
  const [dateResult, setDateResult] = useState<TimestampConvertResponse | null>(
    null,
  );

  // Section 2.4: Batch conversion (collapsed by default)
  const [batchInput, setBatchInput] = useState<string>("");
  const [batchResult, setBatchResult] = useState<TimestampBatchResponse | null>(
    null,
  );
  const [batchTotalLines, setBatchTotalLines] = useState<number>(0);

  // Copy feedback & Toast
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastNotice | null>(null);

  const tsSeqRef = useRef(0);
  const dateSeqRef = useRef(0);
  const batchSeqRef = useRef(0);
  const copiedTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);

  const updatePrefs = useCallback((patch: Partial<TimestampPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveToolPrefs(TOOL_ID, next);
      return next;
    });
  }, []);

  const showToast = useCallback(
    (notice: Omit<ToastNotice, "id">, durationMs = 2600) => {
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

  const handleCopy = useCallback(
    async (key: string, value: string, label: string) => {
      const ok = await copyTextToClipboard(value);
      if (ok) {
        setCopiedKey(key);
        if (copiedTimerRef.current !== null) {
          window.clearTimeout(copiedTimerRef.current);
        }
        copiedTimerRef.current = window.setTimeout(() => {
          setCopiedKey((cur) => (cur === key ? null : cur));
        }, 1600);
        showToast({ tone: "success", message: `已复制${label}` });
      } else {
        showToast(
          { tone: "error", message: "剪贴板写入失败，请手动选中复制" },
          3600,
        );
      }
    },
    [showToast],
  );

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Load full IANA timezone list from Rust backend
  useEffect(() => {
    if (!isTauriRuntime()) {
      setRuntimeNotice(
        "当前处于纯浏览器预览模式，核心 Rust 时间转换与完整 IANA 时区库需在 Tauri 桌面端 (pnpm tauri dev) 中运行。",
      );
      return;
    }

    let cancelled = false;
    callListTimezones()
      .then((list) => {
        if (!cancelled && list.length > 0) {
          setTimezones(list);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setRuntimeNotice(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Live clock timer: completely stopped when paused, tab is not active, or window is hidden
  useEffect(() => {
    if (isPaused || !isToolActive) return;

    let timer: number | null = null;
    const intervalMs = prefs.liveUnit === "ms" ? 100 : 500;

    const startTicking = () => {
      if (timer !== null) return;
      setNowMs(Date.now());
      timer = window.setInterval(() => {
        setNowMs(Date.now());
      }, intervalMs);
    };

    const stopTicking = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        startTicking();
      } else {
        stopTicking();
      }
    };

    if (document.visibilityState === "visible") {
      startTicking();
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stopTicking();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [isPaused, isToolActive, prefs.liveUnit]);

  const liveTimestampStr = useMemo(() => {
    return prefs.liveUnit === "ms"
      ? String(nowMs)
      : String(Math.floor(nowMs / 1000));
  }, [nowMs, prefs.liveUnit]);

  const intlLivePreview = useMemo(
    () => formatEpochMsInTimezone(nowMs, prefs.timezone),
    [nowMs, prefs.timezone],
  );

  // Fallback to Rust formatting only when active and Intl doesn't recognize a legacy IANA alias
  const nowSecBucket = Math.floor(nowMs / 1000);
  useEffect(() => {
    if (!isToolActive || intlLivePreview !== null || !isTauriRuntime()) return;
    let cancelled = false;
    callTimestampConvert({
      input: String(nowSecBucket),
      direction: "ts_to_date",
      timezone: prefs.timezone,
      dateFormat: "yyyy-MM-dd HH:mm:ss",
    })
      .then((res) => {
        if (!cancelled && res.ok && res.output) {
          setFallbackLiveDate(res.output);
        }
      })
      .catch(() => {
        // Silent fallback
      });
    return () => {
      cancelled = true;
    };
  }, [isToolActive, intlLivePreview, nowSecBucket, prefs.timezone]);

  const liveDatePreview = intlLivePreview ?? fallbackLiveDate;

  // Section 2.3 A: Timestamp -> Date real-time conversion via Rust
  useEffect(() => {
    const trimmed = tsInput.trim();
    if (!trimmed) {
      tsSeqRef.current += 1;
      setTsResult(null);
      return;
    }

    const seq = ++tsSeqRef.current;
    callTimestampConvert({
      input: tsInput,
      direction: "ts_to_date",
      timezone: prefs.timezone,
      dateFormat: prefs.dateFormat,
    })
      .then((res) => {
        if (seq !== tsSeqRef.current) return;
        setTsResult(res);
      })
      .catch((err) => {
        if (seq !== tsSeqRef.current) return;
        setTsResult({
          ok: false,
          error: {
            code: "INVALID_FORMAT",
            message: err instanceof Error ? err.message : String(err),
          },
        });
      });
  }, [tsInput, prefs.timezone, prefs.dateFormat]);

  // Section 2.3 B: Date -> Timestamp real-time conversion via Rust
  useEffect(() => {
    const trimmed = dateInput.trim();
    if (!trimmed) {
      dateSeqRef.current += 1;
      setDateResult(null);
      return;
    }

    const seq = ++dateSeqRef.current;
    callTimestampConvert({
      input: dateInput,
      direction: "date_to_ts",
      timezone: prefs.timezone,
      outputUnit: prefs.dateToTsUnit,
    })
      .then((res) => {
        if (seq !== dateSeqRef.current) return;
        setDateResult(res);
      })
      .catch((err) => {
        if (seq !== dateSeqRef.current) return;
        setDateResult({
          ok: false,
          error: {
            code: "INVALID_FORMAT",
            message: err instanceof Error ? err.message : String(err),
          },
        });
      });
  }, [dateInput, prefs.timezone, prefs.dateToTsUnit]);

  // Section 2.4: Batch conversion via Rust (debounced lightly for large pastes)
  useEffect(() => {
    if (!batchInput.trim()) {
      batchSeqRef.current += 1;
      setBatchResult(null);
      setBatchTotalLines(0);
      return;
    }

    const rawLines = batchInput.split(/\r?\n/);
    setBatchTotalLines(rawLines.length);
    const linesToProcess = rawLines.slice(0, MAX_BATCH_LINES);
    const seq = ++batchSeqRef.current;

    const timer = window.setTimeout(() => {
      callTimestampBatchConvert({
        lines: linesToProcess,
        timezone: prefs.timezone,
        outputUnit: prefs.batchOutputUnit,
        dateFormat: prefs.dateFormat,
      })
        .then((res) => {
          if (seq !== batchSeqRef.current) return;
          setBatchResult(res);
        })
        .catch((err) => {
          if (seq !== batchSeqRef.current) return;
          showToast(
            {
              tone: "error",
              message: err instanceof Error ? err.message : String(err),
            },
            3600,
          );
        });
    }, rawLines.length > 500 ? 120 : 40);

    return () => window.clearTimeout(timer);
  }, [
    batchInput,
    prefs.timezone,
    prefs.batchOutputUnit,
    prefs.dateFormat,
    showToast,
  ]);

  const handleFillCurrentTimestamp = () => {
    const current = Date.now();
    const val =
      prefs.liveUnit === "ms"
        ? String(current)
        : String(Math.floor(current / 1000));
    setTsInput(val);
  };

  const handleFillCurrentDate = async () => {
    const current = Date.now();
    const formatted = formatEpochMsInTimezone(current, prefs.timezone);
    if (formatted) {
      setDateInput(formatted);
      return;
    }
    if (isTauriRuntime()) {
      try {
        const res = await callTimestampConvert({
          input: String(Math.floor(current / 1000)),
          direction: "ts_to_date",
          timezone: prefs.timezone,
          dateFormat: "yyyy-MM-dd HH:mm:ss",
        });
        if (res.ok && res.output) {
          setDateInput(res.output);
        }
      } catch {
        // Ignore
      }
    }
  };

  const handleToggleDateToTsUnit = () => {
    updatePrefs({
      dateToTsUnit: prefs.dateToTsUnit === "ms" ? "s" : "ms",
    });
  };

  const handleCopyAllBatch = () => {
    if (!batchResult) return;
    const validOutputs = batchResult.items
      .filter((item) => item.ok && item.output !== undefined)
      .map((item) => item.output as string);
    if (validOutputs.length === 0) return;
    void handleCopy(
      "batch-all",
      validOutputs.join("\n"),
      `全部 ${validOutputs.length} 条转换结果`,
    );
  };

  const selectedTzOption = useMemo(
    () => timezones.find((z) => z.id === prefs.timezone),
    [timezones, prefs.timezone],
  );

  return (
    <div className="h-full w-full overflow-y-auto px-5 py-4">
      <div className="max-w-[1260px] mx-auto flex flex-col gap-4 pb-8">
        {/* Runtime notice in browser preview mode */}
        {runtimeNotice && (
          <div
            role="status"
            aria-live="polite"
            className="glass-l2 rounded-[12px] px-3.5 py-2.5 flex items-center gap-2 text-fs-label"
            style={{
              background: "var(--status-warn-bg)",
              borderColor: "var(--status-warn-border)",
              color: "var(--status-warn-text)",
            }}
          >
            <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
            <span className="select-text">{runtimeNotice}</span>
          </div>
        )}

        {/* Section 2.1 + 2.2: Live Current Timestamp Bar & Global Timezone Selector (L2) */}
        <section
          aria-label="实时当前时间戳与全局时区"
          className="glass-l2 relative z-20 rounded-[16px] px-4.5 py-3.5 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex flex-col gap-1 min-w-[240px]">
            <div className="flex items-center gap-2">
              <span
                className="inline-flex items-center gap-1.5 text-fs-caption font-medium px-2 py-0.5 rounded-full"
                style={{
                  background: isPaused
                    ? "var(--status-warn-bg)"
                    : "var(--status-success-bg)",
                  border: `1px solid ${
                    isPaused
                      ? "var(--status-warn-border)"
                      : "var(--status-success-border)"
                  }`,
                  color: isPaused
                    ? "var(--status-warn-text)"
                    : "var(--status-success-text)",
                }}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isPaused ? "" : "animate-pulse"
                  }`}
                  style={{
                    background: isPaused
                      ? "var(--status-warn-text)"
                      : "var(--status-success-text)",
                  }}
                  aria-hidden="true"
                />
                <span>{isPaused ? "已暂停" : "实时时间戳"}</span>
              </span>
              {liveDatePreview && (
                <span
                  className="font-mono-code text-fs-label"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {liveDatePreview}
                </span>
              )}
            </div>

            <div className="flex items-baseline gap-2.5 flex-wrap">
              <span
                aria-label={`当前${prefs.liveUnit === "ms" ? "毫秒" : "秒"}时间戳`}
                className="font-mono-code text-fs-2xl font-semibold tracking-tight tabular-nums leading-tight"
                style={{ color: "var(--text-primary)" }}
              >
                {liveTimestampStr}
              </span>
              <span
                className="text-fs-caption font-mono-code px-1.5 py-0.5 rounded"
                style={{
                  background: "var(--control-bg)",
                  color: "var(--text-tertiary)",
                }}
              >
                {prefs.liveUnit === "ms" ? "13 位 · 毫秒 (ms)" : "10 位 · 秒 (s)"}
              </span>
            </div>
          </div>

          {/* Controls: Unit switch, Pause/Resume, Copy, Global Timezone */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="glass-segment"
              role="group"
              aria-label="实时时间戳单位切换"
            >
              <button
                type="button"
                data-active={prefs.liveUnit === "ms"}
                aria-pressed={prefs.liveUnit === "ms"}
                onClick={() => updatePrefs({ liveUnit: "ms" })}
                className="glass-segment-item"
              >
                毫秒 (ms)
              </button>
              <button
                type="button"
                data-active={prefs.liveUnit === "s"}
                aria-pressed={prefs.liveUnit === "s"}
                onClick={() => updatePrefs({ liveUnit: "s" })}
                className="glass-segment-item"
              >
                秒 (s)
              </button>
            </div>

            <button
              type="button"
              aria-pressed={isPaused}
              onClick={() => setIsPaused((p) => !p)}
              className={`glass-btn !min-h-9 ${isPaused ? "glass-btn-active" : ""}`}
            >
              {isPaused ? <Play size={13.5} /> : <Pause size={13.5} />}
              <span>{isPaused ? "继续" : "暂停"}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                void handleCopy("live", liveTimestampStr, "当前时间戳")
              }
              className="glass-btn glass-btn-primary !min-h-9"
            >
              {copiedKey === "live" ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedKey === "live" ? "已复制" : "复制"}</span>
            </button>

            <div
              className="h-5 w-px mx-0.5 hidden sm:block"
              style={{ background: "var(--glass-l1-hairline)" }}
              aria-hidden="true"
            />

            <TimezoneSelector
              value={prefs.timezone}
              options={timezones}
              onChange={(tzId) => updatePrefs({ timezone: tzId })}
            />
          </div>
        </section>

        {/* Section 2.3: Core Single Bidirectional Conversion (L3 Primary Focus) */}
        <section
          aria-label="单条双向转换"
          className="grid grid-cols-1 lg:grid-cols-2 gap-4"
        >
          {/* Card A: Timestamp -> Date String */}
          <div className="glass-l3 p-4.5 flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <span
                  className="w-7 h-7 rounded-[9px] flex items-center justify-center shrink-0"
                  style={{
                    background: "var(--accent-soft)",
                    color: "var(--accent)",
                  }}
                  aria-hidden="true"
                >
                  <Clock size={14.5} />
                </span>
                <h2
                  className="text-fs-md font-semibold m-0"
                  style={{ color: "var(--text-primary)" }}
                >
                  时间戳 → 日期字符串
                </h2>
              </div>

              <div
                className="glass-segment"
                role="group"
                aria-label="日期输出格式"
              >
                {FORMAT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    data-active={prefs.dateFormat === opt.value}
                    aria-pressed={prefs.dateFormat === opt.value}
                    onClick={() => updatePrefs({ dateFormat: opt.value })}
                    className="glass-segment-item !px-2.5 !text-fs-caption"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Input Row */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <div className="relative flex-1 flex items-center">
                  <input
                    type="text"
                    value={tsInput}
                    onChange={(e) => setTsInput(e.target.value)}
                    aria-label="输入 Unix 时间戳"
                    placeholder="输入或粘贴秒 / 毫秒时间戳，如 1735560000"
                    spellCheck={false}
                    className="glass-input font-mono-code w-full !min-h-10 !pr-8 !text-fs-body-lg"
                  />
                  {tsInput && (
                    <button
                      type="button"
                      onClick={() => setTsInput("")}
                      aria-label="清空时间戳输入"
                      className="absolute right-2 w-5 h-5 rounded-full flex items-center justify-center border-none bg-transparent cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleFillCurrentTimestamp}
                  className="glass-btn !min-h-10 shrink-0"
                  title="填入当前系统时间戳"
                >
                  <Sparkles size={13.5} style={{ color: "var(--accent)" }} />
                  <span>当前时间</span>
                </button>
              </div>

              {/* Auto-detected unit indicator */}
              <div className="min-h-[20px] flex items-center justify-between gap-2 text-fs-caption">
                {tsResult?.detectedInputUnit ? (
                  <span
                    role="status"
                    aria-live="polite"
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full font-medium"
                    style={{
                      background: "var(--accent-soft)",
                      color: "var(--accent)",
                    }}
                  >
                    <span>
                      已识别：
                      {tsResult.detectedInputUnit === "ms"
                        ? "毫秒 (ms)"
                        : "秒 (s)"}
                    </span>
                  </span>
                ) : (
                  <span style={{ color: "var(--text-tertiary)" }}>
                    自动识别 10 位秒 / 13 位毫秒及负时间戳
                  </span>
                )}
                <span
                  className="font-mono-code truncate"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  {selectedTzOption?.offset ?? ""}
                </span>
              </div>
            </div>

            {/* Result Area */}
            <div
              className="rounded-[12px] px-3.5 py-3 min-h-[72px] flex items-center justify-between gap-3"
              style={{
                background:
                  tsResult && !tsResult.ok
                    ? "var(--status-error-bg)"
                    : "var(--control-bg)",
                border: `1px solid ${
                  tsResult && !tsResult.ok
                    ? "var(--status-error-border)"
                    : "var(--control-border)"
                }`,
              }}
            >
              {!tsInput.trim() ? (
                <span
                  className="text-fs-body"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  输入时间戳后实时显示转换后的日期字符串
                </span>
              ) : tsResult?.ok && tsResult.output ? (
                <>
                  <div className="min-w-0 flex-1">
                    <div
                      className="text-fs-sm mb-0.5"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      转换结果（{prefs.timezone}）
                    </div>
                    <div
                      className="font-mono-code text-fs-xl font-semibold break-all select-text"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {tsResult.output}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        "ts-to-date",
                        tsResult.output ?? "",
                        "日期结果",
                      )
                    }
                    className="glass-btn shrink-0"
                  >
                    {copiedKey === "ts-to-date" ? (
                      <Check size={13.5} style={{ color: "var(--status-success-text)" }} />
                    ) : (
                      <Copy size={13.5} />
                    )}
                    <span>{copiedKey === "ts-to-date" ? "已复制" : "复制"}</span>
                  </button>
                </>
              ) : tsResult && !tsResult.ok ? (
                <div
                  role="alert"
                  aria-live="assertive"
                  className="flex items-center gap-2 text-fs-body"
                  style={{ color: "var(--status-error-text)" }}
                >
                  <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
                  <span>{tsResult.error?.message ?? "无法识别的时间戳格式"}</span>
                </div>
              ) : (
                <span
                  className="text-fs-body"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  正在转换…
                </span>
              )}
            </div>
          </div>

          {/* Card B: Date String -> Timestamp */}
          <div className="glass-l3 p-4.5 flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <span
                  className="w-7 h-7 rounded-[9px] flex items-center justify-center shrink-0"
                  style={{
                    background: "var(--accent-soft)",
                    color: "var(--accent)",
                  }}
                  aria-hidden="true"
                >
                  <ArrowLeftRight size={14.5} />
                </span>
                <h2
                  className="text-fs-md font-semibold m-0"
                  style={{ color: "var(--text-primary)" }}
                >
                  日期字符串 → 时间戳
                </h2>
              </div>

              <span
                className="text-fs-caption px-2 py-0.5 rounded-full"
                style={{
                  background: "var(--control-bg)",
                  color: "var(--text-secondary)",
                }}
              >
                默认输出：{prefs.dateToTsUnit === "ms" ? "毫秒 (ms)" : "秒 (s)"}
              </span>
            </div>

            {/* Input Row */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <div className="relative flex-1 flex items-center">
                  <input
                    type="text"
                    value={dateInput}
                    onChange={(e) => setDateInput(e.target.value)}
                    aria-label="输入日期字符串"
                    placeholder="yyyy-MM-dd HH:mm:ss（支持斜杠、仅日期与 ISO 8601）"
                    spellCheck={false}
                    className="glass-input font-mono-code w-full !min-h-10 !pr-8 !text-fs-body-lg"
                  />
                  {dateInput && (
                    <button
                      type="button"
                      onClick={() => setDateInput("")}
                      aria-label="清空日期输入"
                      className="absolute right-2 w-5 h-5 rounded-full flex items-center justify-center border-none bg-transparent cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleFillCurrentDate()}
                  className="glass-btn !min-h-10 shrink-0"
                  title="按当前选定时区填入当前日期时间"
                >
                  <Sparkles size={13.5} style={{ color: "var(--accent)" }} />
                  <span>当前时间</span>
                </button>
              </div>

              <div className="min-h-[20px] flex items-center justify-between gap-2 text-fs-caption">
                <span style={{ color: "var(--text-tertiary)" }}>
                  按所选时区解析；若含 ISO 8601 偏移（如 Z / +09:00）以输入为准
                </span>
              </div>
            </div>

            {/* Result Area with One-Click ms ⇄ s Toggle */}
            <div
              className="rounded-[12px] px-3.5 py-3 min-h-[72px] flex items-center justify-between gap-2.5"
              style={{
                background:
                  dateResult && !dateResult.ok
                    ? "var(--status-error-bg)"
                    : "var(--control-bg)",
                border: `1px solid ${
                  dateResult && !dateResult.ok
                    ? "var(--status-error-border)"
                    : "var(--control-border)"
                }`,
              }}
            >
              {!dateInput.trim() ? (
                <div className="flex items-center justify-between gap-2 w-full">
                  <span
                    className="text-fs-body"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    输入日期字符串后实时输出时间戳
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleDateToTsUnit}
                    aria-pressed={prefs.dateToTsUnit === "s"}
                    aria-label={
                      prefs.dateToTsUnit === "ms"
                        ? "当前输出毫秒，点击切换为秒"
                        : "当前输出秒，点击切换为毫秒"
                    }
                    className="glass-btn shrink-0"
                  >
                    <ArrowLeftRight size={13} />
                    <span>
                      {prefs.dateToTsUnit === "ms" ? "切为秒 (s)" : "切为毫秒 (ms)"}
                    </span>
                  </button>
                </div>
              ) : dateResult?.ok && dateResult.output ? (
                <>
                  <div className="min-w-0 flex-1">
                    <div
                      className="text-fs-sm mb-0.5 flex items-center gap-1.5"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      <span>转换结果</span>
                      <span
                        className="font-mono-code px-1.5 py-0.2 rounded"
                        style={{
                          background: "var(--accent-soft)",
                          color: "var(--accent)",
                        }}
                      >
                        {prefs.dateToTsUnit}
                      </span>
                    </div>
                    <div
                      className="font-mono-code text-fs-xl font-semibold break-all select-text tabular-nums"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {dateResult.output}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleToggleDateToTsUnit}
                      aria-pressed={prefs.dateToTsUnit === "s"}
                      aria-label={
                        prefs.dateToTsUnit === "ms"
                          ? "当前输出毫秒，点击切换为秒"
                          : "当前输出秒，点击切换为毫秒"
                      }
                      className="glass-btn"
                      title="一键在毫秒与秒之间切换"
                    >
                      <ArrowLeftRight size={13} />
                      <span>
                        {prefs.dateToTsUnit === "ms" ? "切为秒" : "切为毫秒"}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          "date-to-ts",
                          dateResult.output ?? "",
                          "时间戳结果",
                        )
                      }
                      className="glass-btn"
                    >
                      {copiedKey === "date-to-ts" ? (
                        <Check
                          size={13.5}
                          style={{ color: "var(--status-success-text)" }}
                        />
                      ) : (
                        <Copy size={13.5} />
                      )}
                      <span>
                        {copiedKey === "date-to-ts" ? "已复制" : "复制"}
                      </span>
                    </button>
                  </div>
                </>
              ) : dateResult && !dateResult.ok ? (
                <div
                  role="alert"
                  aria-live="assertive"
                  className="flex items-center gap-2 text-fs-body"
                  style={{ color: "var(--status-error-text)" }}
                >
                  <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
                  <span>{dateResult.error?.message ?? "无法识别的日期格式"}</span>
                </div>
              ) : (
                <span
                  className="text-fs-body"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  正在转换…
                </span>
              )}
            </div>
          </div>
        </section>

        {/* Section 2.4: Secondary Collapsible Batch Conversion Area */}
        <section
          aria-label="批量转换"
          className="glass-l2 rounded-[14px] overflow-hidden"
        >
          <button
            type="button"
            aria-expanded={prefs.batchExpanded}
            onClick={() =>
              updatePrefs({ batchExpanded: !prefs.batchExpanded })
            }
            className="w-full px-4 py-3 flex items-center justify-between gap-3 bg-transparent border-none cursor-pointer text-left transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {prefs.batchExpanded ? (
                <ChevronDown
                  size={15}
                  style={{ color: "var(--text-secondary)" }}
                />
              ) : (
                <ChevronRight
                  size={15}
                  style={{ color: "var(--text-secondary)" }}
                />
              )}
              <ListChecks
                size={15}
                style={{ color: "var(--text-secondary)" }}
                aria-hidden="true"
              />
              <span
                className="text-fs-body-lg font-medium"
                style={{ color: "var(--text-primary)" }}
              >
                批量转换（按行分隔）
              </span>
              <span
                className="text-fs-sub truncate hidden sm:inline"
                style={{ color: "var(--text-tertiary)" }}
              >
                支持混合粘贴时间戳与日期，逐行自动识别与单行容错
              </span>
            </div>

            {batchResult && (batchResult.successCount > 0 || batchResult.errorCount > 0) && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2 text-fs-caption shrink-0"
              >
                <span
                  className="px-2 py-0.5 rounded-full"
                  style={{
                    background: "var(--status-success-bg)",
                    color: "var(--status-success-text)",
                  }}
                >
                  成功 {batchResult.successCount}
                </span>
                {batchResult.errorCount > 0 && (
                  <span
                    className="px-2 py-0.5 rounded-full"
                    style={{
                      background: "var(--status-error-bg)",
                      color: "var(--status-error-text)",
                    }}
                  >
                    失败 {batchResult.errorCount}
                  </span>
                )}
              </div>
            )}
          </button>

          {prefs.batchExpanded && (
            <div
              className="px-4 pb-4 pt-3 border-t flex flex-col gap-3"
              style={{ borderColor: "var(--glass-l1-hairline)" }}
            >
              {/* Batch Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className="glass-segment"
                    role="group"
                    aria-label="批量日期转时间戳输出单位"
                  >
                    <button
                      type="button"
                      data-active={prefs.batchOutputUnit === "ms"}
                      aria-pressed={prefs.batchOutputUnit === "ms"}
                      onClick={() => updatePrefs({ batchOutputUnit: "ms" })}
                      className="glass-segment-item !text-fs-caption"
                    >
                      日期→毫秒 (ms)
                    </button>
                    <button
                      type="button"
                      data-active={prefs.batchOutputUnit === "s"}
                      aria-pressed={prefs.batchOutputUnit === "s"}
                      onClick={() => updatePrefs({ batchOutputUnit: "s" })}
                      className="glass-segment-item !text-fs-caption"
                    >
                      日期→秒 (s)
                    </button>
                  </div>

                  <div
                    className="glass-segment"
                    role="group"
                    aria-label="批量结果展示模式"
                  >
                    <button
                      type="button"
                      data-active={prefs.batchViewMode === "paired"}
                      aria-pressed={prefs.batchViewMode === "paired"}
                      onClick={() => updatePrefs({ batchViewMode: "paired" })}
                      className="glass-segment-item !text-fs-caption"
                    >
                      原文 → 结果
                    </button>
                    <button
                      type="button"
                      data-active={prefs.batchViewMode === "outputOnly"}
                      aria-pressed={prefs.batchViewMode === "outputOnly"}
                      onClick={() =>
                        updatePrefs({ batchViewMode: "outputOnly" })
                      }
                      className="glass-segment-item !text-fs-caption"
                    >
                      仅结果
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!batchResult || batchResult.successCount === 0}
                    onClick={handleCopyAllBatch}
                    className="glass-btn"
                  >
                    {copiedKey === "batch-all" ? (
                      <Check
                        size={13.5}
                        style={{ color: "var(--status-success-text)" }}
                      />
                    ) : (
                      <Copy size={13.5} />
                    )}
                    <span>
                      {copiedKey === "batch-all" ? "已复制全部" : "复制全部结果"}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={!batchInput}
                    onClick={() => setBatchInput("")}
                    className="glass-btn"
                  >
                    <Trash2 size={13.5} />
                    <span>清空</span>
                  </button>
                </div>
              </div>

              {/* Large line count protection notice (PRD §3.4) */}
              {batchTotalLines > MAX_BATCH_LINES && (
                <div
                  role="status"
                  aria-live="polite"
                  className="rounded-[10px] px-3 py-2 flex items-center gap-2 text-fs-sub"
                  style={{
                    background: "var(--status-warn-bg)",
                    border: "1px solid var(--status-warn-border)",
                    color: "var(--status-warn-text)",
                  }}
                >
                  <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
                  <span>
                    当前共输入 {batchTotalLines.toLocaleString()} 行，为保证界面流畅，已自动处理前{" "}
                    {MAX_BATCH_LINES.toLocaleString()} 行。
                  </span>
                </div>
              )}

              {/* Two-column input & result view */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="glass-l3 p-2.5 flex flex-col">
                  <div
                    className="text-fs-caption font-medium px-1 pb-2 flex items-center justify-between"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    <span>输入（每行一条）</span>
                    {batchTotalLines > 0 && (
                      <span
                        className="font-mono-code text-fs-sm"
                        style={{ color: "var(--text-tertiary)" }}
                      >
                        {batchTotalLines} 行
                      </span>
                    )}
                  </div>
                  <textarea
                    value={batchInput}
                    onChange={(e) => setBatchInput(e.target.value)}
                    aria-label="批量转换输入，每行一条时间戳或日期"
                    placeholder={`1735560000\n1735560000000\n2024-12-30 20:00:00\n2026-12-30T14:00:00Z`}
                    spellCheck={false}
                    rows={8}
                    className="glass-input font-mono-code w-full !h-auto min-h-[210px] max-h-[360px] !py-2.5 !text-fs-label leading-relaxed resize-y"
                  />
                </div>

                <div className="glass-l3 p-2.5 flex flex-col">
                  <div
                    className="text-fs-caption font-medium px-1 pb-2 flex items-center justify-between"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    <span>转换结果</span>
                    {batchResult && (
                      <span
                        className="font-mono-code text-fs-sm"
                        style={{ color: "var(--text-tertiary)" }}
                      >
                        成功 {batchResult.successCount} · 失败{" "}
                        {batchResult.errorCount}
                      </span>
                    )}
                  </div>

                  <div className="min-h-[210px] max-h-[360px] overflow-y-auto rounded-[10px] flex flex-col gap-1 p-1.5"
                    style={{
                      background: "var(--control-bg)",
                      border: "1px solid var(--control-border)",
                    }}
                  >
                    {!batchResult || batchResult.items.length === 0 ? (
                      <div
                        className="flex-1 flex items-center justify-center text-fs-label py-12"
                        style={{ color: "var(--text-tertiary)" }}
                      >
                        在左侧按行粘贴时间戳或日期后实时展示结果
                      </div>
                    ) : (
                      batchResult.items.map((item) => {
                        const isBlank =
                          item.ok && item.output === undefined;
                        if (isBlank) {
                          return (
                            <div
                              key={item.index}
                              className="px-2 py-1 rounded-[7px] flex items-center gap-2 text-fs-caption"
                              style={{ color: "var(--text-tertiary)" }}
                            >
                              <span className="font-mono-code w-7 text-right shrink-0 opacity-60">
                                {item.index + 1}
                              </span>
                              <span className="italic opacity-60">（空行）</span>
                            </div>
                          );
                        }

                        if (!item.ok) {
                          return (
                            <div
                              key={item.index}
                              role="alert"
                              className="px-2 py-1.5 rounded-[7px] flex items-center justify-between gap-2 text-fs-sub"
                              style={{
                                background: "var(--status-error-bg)",
                                border: "1px solid var(--status-error-border)",
                                color: "var(--status-error-text)",
                              }}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="font-mono-code w-7 text-right shrink-0 opacity-75">
                                  {item.index + 1}
                                </span>
                                {prefs.batchViewMode === "paired" && (
                                  <>
                                    <span className="font-mono-code truncate max-w-[140px] opacity-85">
                                      {item.input.trim()}
                                    </span>
                                    <ArrowRight
                                      size={11}
                                      className="shrink-0 opacity-70"
                                      aria-hidden="true"
                                    />
                                  </>
                                )}
                                <span className="font-medium shrink-0">
                                  格式无效
                                </span>
                                {item.errorMessage && (
                                  <span className="truncate text-fs-caption opacity-85">
                                    （{item.errorMessage}）
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        }

                        const unitTag =
                          item.detectedDirection === "ts_to_date"
                            ? item.detectedInputUnit === "ms"
                              ? "ms→日期"
                              : "s→日期"
                            : prefs.batchOutputUnit === "ms"
                              ? "日期→ms"
                              : "日期→s";

                        return (
                          <div
                            key={item.index}
                            className="group px-2 py-1.5 rounded-[7px] flex items-center justify-between gap-2 text-fs-sub hover:bg-black/[0.03] dark:hover:bg-white/[0.05]"
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              <span
                                className="font-mono-code w-7 text-right shrink-0 text-fs-sm"
                                style={{ color: "var(--text-tertiary)" }}
                              >
                                {item.index + 1}
                              </span>
                              {prefs.batchViewMode === "paired" && (
                                <>
                                  <span
                                    className="font-mono-code truncate max-w-[145px]"
                                    style={{ color: "var(--text-secondary)" }}
                                    title={item.input.trim()}
                                  >
                                    {item.input.trim()}
                                  </span>
                                  <ArrowRight
                                    size={11}
                                    className="shrink-0"
                                    style={{ color: "var(--text-tertiary)" }}
                                    aria-hidden="true"
                                  />
                                </>
                              )}
                              <span
                                className="font-mono-code font-medium truncate select-text"
                                style={{ color: "var(--text-primary)" }}
                                title={item.output}
                              >
                                {item.output}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span
                                className="text-fs-xs font-mono-code px-1.5 py-0.5 rounded"
                                style={{
                                  background: "var(--control-bg-hover)",
                                  color: "var(--text-tertiary)",
                                }}
                              >
                                {unitTag}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleCopy(
                                    `batch-row-${item.index}`,
                                    item.output ?? "",
                                    `第 ${item.index + 1} 行结果`,
                                  )
                                }
                                aria-label={`复制第 ${item.index + 1} 行结果`}
                                className="w-6 h-6 rounded-md flex items-center justify-center border-none bg-transparent cursor-pointer opacity-60 group-hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10"
                                style={{ color: "var(--text-secondary)" }}
                              >
                                {copiedKey === `batch-row-${item.index}` ? (
                                  <Check
                                    size={12.5}
                                    style={{
                                      color: "var(--status-success-text)",
                                    }}
                                  />
                                ) : (
                                  <Copy size={12.5} />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      <ActionToast notice={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
