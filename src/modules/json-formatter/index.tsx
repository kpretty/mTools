import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDownAZ,
  ArrowLeft,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  FileCode2,
  HelpCircle,
  Minimize2,
  MoreHorizontal,
  Trash2,
  Unlink2,
  Wand2,
  X,
} from "lucide-react";
import { ActionToast, type ToastNotice } from "@/components/ActionToast";
import { CodeEditor, type CodeEditorHandle } from "@/components/CodeEditor";
import { useDismissiblePopover } from "@/components/useDismissiblePopover";
import { loadToolPrefs, saveToolPrefs } from "@/core/storage";
import {
  callJsonFormat,
  callJsonPathQuery,
  type JsonFormatMode,
  type JsonIndent,
} from "./api";
import { JSONPATH_EXAMPLES, RAW_SAMPLE_JSON } from "./cheatsheet";
import { JsonPathInput } from "./JsonPathInput";

const TOOL_ID = "json-formatter";

interface FormatterPrefs extends Record<string, unknown> {
  autoFormatOnPaste: boolean;
  indent: JsonIndent;
  sortKeys: boolean;
  unwrapSingle: boolean;
}

const DEFAULT_PREFS: FormatterPrefs = {
  autoFormatOnPaste: true,
  indent: "space2",
  sortKeys: false,
  unwrapSingle: false,
};

/** Format byte size into human-readable Chinese string (UX-013). */
function formatByteSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes.toLocaleString()} 字节`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB (${bytes.toLocaleString()} 字节)`;
  }
  return `${(kb / 1024).toFixed(2)} MB`;
}

/** Provide actionable hint for common JSONPath syntax mistakes (UX-008). */
function getJsonPathHint(expression: string): string | null {
  const openBrackets = (expression.match(/\[/g) ?? []).length;
  const closeBrackets = (expression.match(/\]/g) ?? []).length;
  if (openBrackets > closeBrackets) {
    return "提示：缺少闭合的右方括号 `]`";
  }
  const openParens = (expression.match(/\(/g) ?? []).length;
  const closeParens = (expression.match(/\)/g) ?? []).length;
  if (openParens > closeParens) {
    return "提示：缺少闭合的右括号 `)`";
  }
  const singleQuotes = (expression.match(/(?<!\\)'/g) ?? []).length;
  if (singleQuotes % 2 !== 0) {
    return "提示：单引号 `'` 未闭合";
  }
  const doubleQuotes = (expression.match(/(?<!\\)"/g) ?? []).length;
  if (doubleQuotes % 2 !== 0) {
    return '提示：双引号 `"` 未闭合';
  }
  if (!expression.startsWith("$")) {
    return "提示：JSONPath 表达式通常以 `$` 开头，例如 `$.store.book[*]`";
  }
  return null;
}

export default function JsonFormatterModule() {
  const [prefs, setPrefs] = useState<FormatterPrefs>(() =>
    loadToolPrefs<FormatterPrefs>(TOOL_ID, DEFAULT_PREFS),
  );
  const [input, setInput] = useState<string>("");
  const [mode, setMode] = useState<JsonFormatMode>("pretty");
  const [formatError, setFormatError] = useState<{
    message: string;
    line?: number;
    column?: number;
  } | null>(null);
  const [stats, setStats] = useState<{ bytes: number; lines: number } | null>(
    null,
  );

  // JSONPath state (UX-008, UX-014, v0.2 Enter-to-apply + autocomplete)
  const [jsonPath, setJsonPath] = useState<string>("");
  const [appliedJsonPath, setAppliedJsonPath] = useState<string>("");
  const [queryOutput, setQueryOutput] = useState<string | null>(null);
  const [matchCount, setMatchCount] = useState<number | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [lastValidQuery, setLastValidQuery] = useState<{
    output: string;
    matchCount: number;
  } | null>(null);

  // Popovers & UI feedback
  const [cheatsheetOpen, setCheatsheetOpen] = useState<boolean>(false);
  const [moreOpen, setMoreOpen] = useState<boolean>(false);
  const [copied, setCopied] = useState(false);
  const [runtimeNotice, setRuntimeNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastNotice | null>(null);

  const docEditorRef = useRef<CodeEditorHandle | null>(null);
  const filterEditorRef = useRef<CodeEditorHandle | null>(null);
  const cheatsheetRef = useRef<HTMLDivElement | null>(null);
  const cheatsheetTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const formatSeqRef = useRef(0);
  const querySeqRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);

  const closeCheatsheet = useCallback(() => setCheatsheetOpen(false), []);
  useDismissiblePopover({
    open: cheatsheetOpen,
    onClose: closeCheatsheet,
    containerRef: cheatsheetRef,
    triggerRef: cheatsheetTriggerRef,
  });

  const closeMore = useCallback(() => setMoreOpen(false), []);
  useDismissiblePopover({
    open: moreOpen,
    onClose: closeMore,
    containerRef: moreRef,
    triggerRef: moreTriggerRef,
  });

  const showToast = useCallback(
    (
      notice: Omit<ToastNotice, "id">,
      durationMs: number = notice.onAction ? 9000 : 3200,
    ) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      const id = ++toastIdRef.current;
      setToast({ ...notice, id });
      toastTimerRef.current = window.setTimeout(() => {
        setToast((curr) => (curr?.id === id ? null : curr));
        toastTimerRef.current = null;
      }, durationMs);
    },
    [],
  );

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const updatePrefs = useCallback((patch: Partial<FormatterPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveToolPrefs(TOOL_ID, next);
      return next;
    });
  }, []);

  const runFormat = useCallback(
    async (
      rawText: string,
      opts?: {
        mode?: JsonFormatMode;
        indent?: JsonIndent;
        sortKeys?: boolean;
        unescape?: boolean;
        syncInput?: boolean;
      },
    ): Promise<boolean> => {
      const targetMode = opts?.mode ?? mode;
      const targetIndent = opts?.indent ?? prefs.indent;
      const targetSortKeys = opts?.sortKeys ?? prefs.sortKeys;
      const targetUnescape = opts?.unescape ?? false;

      if (!rawText.trim()) {
        setFormatError(null);
        setStats(null);
        setRuntimeNotice(null);
        return false;
      }

      const seq = ++formatSeqRef.current;
      try {
        const resp = await callJsonFormat({
          input: rawText,
          mode: targetMode,
          indent: targetIndent,
          sortKeys: targetSortKeys,
          unescape: targetUnescape,
        });
        if (seq !== formatSeqRef.current) return false;

        setRuntimeNotice(null);
        if (resp.ok && resp.output !== undefined) {
          setFormatError(null);
          setStats(resp.stats ?? null);
          if (opts?.syncInput) {
            setInput(resp.output);
          }
          return true;
        } else {
          // Never clear user input on invalid JSON (preserve document & mark syntax error)
          setFormatError(resp.error ?? { message: "无效的 JSON 格式" });
          return false;
        }
      } catch (err) {
        if (seq !== formatSeqRef.current) return false;
        setRuntimeNotice(err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    [mode, prefs.indent, prefs.sortKeys],
  );

  // Validate silently while typing without rewriting the user's cursor position (UX-014)
  useEffect(() => {
    if (!input.trim()) {
      setFormatError(null);
      setStats(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void runFormat(input, { syncInput: false });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [input, runFormat]);

  // Reset cached valid JSONPath result when document changes
  useEffect(() => {
    setLastValidQuery(null);
  }, [input]);

  // Execute JSONPath query explicitly (only on Enter / Execute button / Cheatsheet click / active-query formatting changes)
  const executeJsonPathQuery = useCallback(
    async (
      rawExpression: string,
      opts?: {
        docText?: string;
        indent?: JsonIndent;
        unwrapSingle?: boolean;
      },
    ) => {
      const trimmed = rawExpression.trim();
      const targetDoc = opts?.docText ?? input;
      const targetIndent = opts?.indent ?? prefs.indent;
      const targetUnwrap = opts?.unwrapSingle ?? prefs.unwrapSingle;

      if (!trimmed) {
        querySeqRef.current += 1;
        setAppliedJsonPath("");
        setQueryOutput(null);
        setMatchCount(null);
        setQueryError(null);
        setLastValidQuery(null);
        return;
      }

      setAppliedJsonPath(trimmed);

      if (!targetDoc.trim()) {
        setQueryOutput(null);
        setMatchCount(null);
        setQueryError(null);
        return;
      }

      const seq = ++querySeqRef.current;
      try {
        const resp = await callJsonPathQuery({
          input: targetDoc,
          expression: trimmed,
          indent: targetIndent,
          unwrapSingle: targetUnwrap,
        });
        if (seq !== querySeqRef.current) return;

        if (resp.ok) {
          const out = resp.output ?? "[]";
          setQueryOutput(out);
          setMatchCount(resp.matchCount);
          setQueryError(null);
          setLastValidQuery({ output: out, matchCount: resp.matchCount });
        } else {
          setQueryOutput(null);
          setMatchCount(null);
          setQueryError(resp.error?.message ?? "JSONPath 表达式解析失败");
        }
      } catch (err) {
        if (seq !== querySeqRef.current) return;
        setQueryOutput(null);
        setQueryError(err instanceof Error ? err.message : String(err));
      }
    },
    [input, prefs.indent, prefs.unwrapSingle],
  );

  const trimmedDraftPath = jsonPath.trim();
  const trimmedAppliedPath = appliedJsonPath.trim();
  const hasPendingPathChange = trimmedDraftPath !== trimmedAppliedPath;
  const isShowingValidFilter = Boolean(
    trimmedAppliedPath && queryOutput !== null,
  );
  const isShowingStaleFilter = Boolean(
    trimmedAppliedPath && queryError && lastValidQuery !== null,
  );
  // Single editor switches into read-only filter view whenever a valid or previous-valid JSONPath result is displayed (UX-014, UX-008)
  const isFilterViewActive = isShowingValidFilter || isShowingStaleFilter;

  const filterDisplayText = isShowingValidFilter
    ? (queryOutput ?? "")
    : isShowingStaleFilter
      ? (lastValidQuery?.output ?? "")
      : "";

  const activeCopyText = isShowingValidFilter ? (queryOutput ?? "") : input;

  const handleCopyOutput = useCallback(async () => {
    if (!activeCopyText) return;
    try {
      await navigator.clipboard.writeText(activeCopyText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard denial
    }
  }, [activeCopyText]);

  // Listen for Cmd/Ctrl + Shift + C global shortcut from Shell
  useEffect(() => {
    const onShortcutCopy = (e: Event) => {
      const custom = e as CustomEvent<{ toolId: string }>;
      if (custom.detail?.toolId === TOOL_ID) {
        void handleCopyOutput();
      }
    };
    window.addEventListener("mtools:copy-result", onShortcutCopy);
    return () =>
      window.removeEventListener("mtools:copy-result", onShortcutCopy);
  }, [handleCopyOutput]);

  const handlePaste = useCallback(
    (nextFullText: string) => {
      if (!prefs.autoFormatOnPaste) return;
      setMode("pretty");
      void runFormat(nextFullText, {
        mode: "pretty",
        syncInput: true,
      });
    },
    [prefs.autoFormatOnPaste, runFormat],
  );

  const handleModeSelect = (nextMode: JsonFormatMode) => {
    setMode(nextMode);
    if (input.trim()) {
      void runFormat(input, { mode: nextMode, syncInput: true });
    }
  };

  const handleSelectIndent = (nextIndent: JsonIndent) => {
    updatePrefs({ indent: nextIndent });
    // Switching indent while minified switches back to pretty mode so document reflows immediately (BUG-005)
    const nextMode: JsonFormatMode = mode === "minify" ? "pretty" : mode;
    if (mode === "minify") {
      setMode("pretty");
    }
    if (input.trim()) {
      void runFormat(input, {
        mode: nextMode,
        indent: nextIndent,
        syncInput: true,
      });
      if (trimmedAppliedPath) {
        void executeJsonPathQuery(trimmedAppliedPath, { indent: nextIndent });
      }
    }
  };

  const handleToggleUnwrapSingle = (nextUnwrap: boolean) => {
    updatePrefs({ unwrapSingle: nextUnwrap });
    if (trimmedAppliedPath && input.trim() && !formatError) {
      void executeJsonPathQuery(trimmedAppliedPath, {
        unwrapSingle: nextUnwrap,
      });
    }
  };

  const handleToggleSortKeys = () => {
    const nextSort = !prefs.sortKeys;
    updatePrefs({ sortKeys: nextSort });
    if (input.trim()) {
      void runFormat(input, { sortKeys: nextSort, syncInput: true });
    }
  };

  const handleUnescape = async () => {
    if (!input.trim()) return;
    setMode("pretty");
    const ok = await runFormat(input, {
      mode: "pretty",
      unescape: true,
      syncInput: true,
    });
    if (ok) {
      showToast({ tone: "success", message: "已完成反转义并格式化" });
    } else {
      showToast({
        tone: "error",
        message: "无法反转义：当前内容不是有效的 JSON 或转义 JSON 字符串",
      });
    }
  };

  const handleLoadSample = (opts?: { keepQuery?: boolean }) => {
    const prevInput = input;
    const prevJsonPath = jsonPath;
    const prevAppliedPath = appliedJsonPath;
    const hadContent = Boolean(prevInput.trim());

    setMode("pretty");
    setInput(RAW_SAMPLE_JSON);
    if (!opts?.keepQuery) {
      setAppliedJsonPath("");
      setQueryOutput(null);
      setMatchCount(null);
      setQueryError(null);
      setLastValidQuery(null);
    }
    void runFormat(RAW_SAMPLE_JSON, { mode: "pretty", syncInput: true });

    if (hadContent) {
      showToast({
        tone: "info",
        message: "已载入示例 JSON",
        actionLabel: "恢复原内容",
        onAction: () => {
          setInput(prevInput);
          setJsonPath(prevJsonPath);
          if (prevAppliedPath) {
            void executeJsonPathQuery(prevAppliedPath, { docText: prevInput });
          } else {
            setAppliedJsonPath("");
            setQueryOutput(null);
            setMatchCount(null);
            setQueryError(null);
            setLastValidQuery(null);
          }
        },
      });
    }
  };

  const handleClear = () => {
    const prevInput = input;
    const prevJsonPath = jsonPath;
    const prevAppliedPath = appliedJsonPath;
    if (!prevInput && !prevJsonPath && !prevAppliedPath) return;

    querySeqRef.current += 1;
    setInput("");
    setFormatError(null);
    setStats(null);
    setJsonPath("");
    setAppliedJsonPath("");
    setQueryOutput(null);
    setMatchCount(null);
    setQueryError(null);
    setLastValidQuery(null);

    showToast({
      tone: "info",
      message: "已清空文档与筛选条件",
      actionLabel: "撤销",
      onAction: () => {
        setInput(prevInput);
        setJsonPath(prevJsonPath);
        if (prevAppliedPath && prevInput.trim()) {
          void executeJsonPathQuery(prevAppliedPath, { docText: prevInput });
        }
      },
    });
  };

  const handleExitFilterView = () => {
    querySeqRef.current += 1;
    setJsonPath("");
    setAppliedJsonPath("");
    setQueryOutput(null);
    setMatchCount(null);
    setQueryError(null);
    setLastValidQuery(null);
    requestAnimationFrame(() => docEditorRef.current?.focus());
  };

  const handleUnfoldAll = () => {
    const target = isFilterViewActive
      ? filterEditorRef.current
      : docEditorRef.current;
    target?.unfoldAll();
  };

  const handleFoldAll = () => {
    const target = isFilterViewActive
      ? filterEditorRef.current
      : docEditorRef.current;
    target?.foldAll();
  };

  const formatErrorText = runtimeNotice
    ? runtimeNotice
    : formatError
      ? `JSON 语法错误${
          formatError.line !== undefined
            ? `（第 ${formatError.line} 行，第 ${formatError.column ?? 1} 列）`
            : ""
        }：${formatError.message}`
      : null;

  const queryHint = queryError ? getJsonPathHint(trimmedAppliedPath) : null;
  const queryErrorText = queryError
    ? `JSONPath 语法错误${
        isShowingStaleFilter
          ? "（暂显示上次有效结果）"
          : "（未应用筛选，当前显示完整文档）"
      }：${queryError}${queryHint ? ` · ${queryHint}` : ""}`
    : null;

  // Prefer syntax error over query error when JSON itself is invalid
  const activeAlertText = formatErrorText ?? queryErrorText;

  return (
    <div className="h-full w-full flex flex-col overflow-y-auto p-3.5">
      <div className="flex-1 min-h-0 w-full max-w-[1600px] mx-auto flex flex-col gap-3">
        {/* Top Transformation & Options Toolbar (UX-002, UX-006, UX-014) */}
        <div className="glass-l2 rounded-[14px] px-3 py-2 flex items-center flex-wrap gap-2 shrink-0 relative z-30">
          {/* Explicit Pretty / Minify Segmented Control (UX-006, BUG-009) */}
          <div
            className="glass-segment"
            role="radiogroup"
            aria-label="格式化模式"
          >
            <button
              type="button"
              role="radio"
              aria-checked={mode === "pretty"}
              data-active={mode === "pretty"}
              onClick={() => handleModeSelect("pretty")}
              className="glass-segment-item"
              title="美化并缩进展开 JSON"
            >
              <Wand2 size={13} />
              <span>美化</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === "minify"}
              data-active={mode === "minify"}
              onClick={() => handleModeSelect("minify")}
              className="glass-segment-item"
              title="压缩为单行紧凑 JSON"
            >
              <Minimize2 size={13} />
              <span>压缩</span>
            </button>
          </div>

          {/* Indent Selector */}
          <div
            className="glass-segment"
            role="radiogroup"
            aria-label="缩进方式"
          >
            {(
              [
                { id: "space2", label: "2 空格" },
                { id: "space4", label: "4 空格" },
                { id: "tab", label: "Tab" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={prefs.indent === opt.id}
                data-active={prefs.indent === opt.id}
                onClick={() => handleSelectIndent(opt.id)}
                className="glass-segment-item"
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Sort Keys Toggle */}
          <button
            type="button"
            aria-pressed={prefs.sortKeys}
            onClick={handleToggleSortKeys}
            className={`glass-btn ${prefs.sortKeys ? "glass-btn-active" : ""}`}
            title="开启后递归按字母顺序排列对象 Key"
          >
            <ArrowDownAZ size={13.5} />
            <span>按 Key 排序</span>
          </button>

          {/* One-Shot Unescape Action (UX-006) */}
          <button
            type="button"
            onClick={() => void handleUnescape()}
            disabled={!input.trim()}
            className="glass-btn"
            title='去除外层引号与转义符，如 "{\"a\":1}" → {"a": 1}'
          >
            <Unlink2 size={13.5} />
            <span>反转义</span>
          </button>

          {/* Secondary Settings Popover (UX-002, UX-003.1) */}
          <div className="relative">
            <button
              ref={moreTriggerRef}
              type="button"
              onClick={() => setMoreOpen((o) => !o)}
              aria-expanded={moreOpen}
              aria-haspopup="dialog"
              className={`glass-btn ${moreOpen ? "glass-btn-active" : ""}`}
              title="更多格式化与筛选设置"
            >
              <MoreHorizontal size={14} />
              <span>更多</span>
            </button>

            {moreOpen && (
              <div
                ref={moreRef}
                role="dialog"
                aria-label="格式化更多设置"
                className="glass-l2 absolute left-0 top-9 z-40 w-[290px] rounded-[14px] p-3 flex flex-col gap-3"
              >
                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div className="flex flex-col">
                    <span
                      className="text-fs-label font-medium"
                      style={{ color: "var(--text-primary)" }}
                    >
                      粘贴自动格式化
                    </span>
                    <span
                      className="text-fs-sm mt-0.5"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      粘贴 JSON 后自动美化为当前缩进格式
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.autoFormatOnPaste}
                    onChange={(e) =>
                      updatePrefs({ autoFormatOnPaste: e.target.checked })
                    }
                    className="mt-0.5"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div className="flex flex-col">
                    <span
                      className="text-fs-label font-medium"
                      style={{ color: "var(--text-primary)" }}
                    >
                      单条结果直接输出
                    </span>
                    <span
                      className="text-fs-sm mt-0.5"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      JSONPath 仅命中 1 项时去除外层数组，如 ["a"] → "a"
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.unwrapSingle}
                    onChange={(e) => handleToggleUnwrapSingle(e.target.checked)}
                    className="mt-0.5"
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Single Unified Editor Workspace (UX-014) */}
        <section className="glass-l2 rounded-[16px] p-3 flex-1 min-h-0 flex flex-col gap-2.5 relative">
          {/* Row 1: Editor Header Bar with Co-located Document Actions (UX-002, UX-011, UX-014) */}
          <div className="flex items-center flex-wrap justify-between gap-2 px-0.5 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <h2
                className="m-0 text-fs-body font-semibold"
                style={{ color: "var(--text-primary)" }}
              >
                {isFilterViewActive ? "JSONPath 筛选结果" : "JSON 文档"}
              </h2>

              {isFilterViewActive && (
                <button
                  type="button"
                  onClick={handleExitFilterView}
                  className="glass-btn glass-btn-active !min-h-6.5 !px-2.5 !text-fs-caption !rounded-full"
                  title="清空筛选表达式并返回完整 JSON 编辑"
                >
                  <ArrowLeft size={12} />
                  <span>返回编辑</span>
                </button>
              )}

              {/* Syntax / Match Status Badge */}
              {isShowingValidFilter && matchCount !== null ? (
                <output
                  role="status"
                  aria-live="polite"
                  className="text-fs-sm font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background:
                      matchCount > 0
                        ? "var(--status-success-bg)"
                        : "var(--status-warn-bg)",
                    color:
                      matchCount > 0
                        ? "var(--status-success-text)"
                        : "var(--status-warn-text)",
                  }}
                >
                  {matchCount > 0 ? `匹配 ${matchCount} 项` : "无匹配结果"}
                </output>
              ) : trimmedAppliedPath && queryError ? (
                <span
                  className="text-fs-sm font-medium px-2 py-0.5 rounded-full"
                  style={{
                    background: "var(--status-error-bg)",
                    color: "var(--status-error-text)",
                  }}
                >
                  表达式有误
                </span>
              ) : input.trim() ? (
                <span
                  role="status"
                  className="text-fs-sm px-2 py-0.5 rounded-full font-medium"
                  style={{
                    background: formatError
                      ? "var(--status-error-bg)"
                      : "var(--status-success-bg)",
                    color: formatError
                      ? "var(--status-error-text)"
                      : "var(--status-success-text)",
                  }}
                >
                  {formatError ? "语法错误" : "语法有效"}
                </span>
              ) : null}

              {hasPendingPathChange && (trimmedDraftPath || trimmedAppliedPath) && !formatError && input.trim() && (
                <span
                  className="text-fs-sm px-2 py-0.5 rounded-full font-medium"
                  style={{
                    background: "var(--accent-soft)",
                    color: "var(--accent)",
                  }}
                >
                  {trimmedDraftPath ? "按 Enter 执行筛选" : "按 Enter 返回完整文档"}
                </span>
              )}
            </div>

            {/* Co-located Document Actions */}
            <div className="flex items-center flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => handleLoadSample()}
                className="glass-btn !min-h-7.5 !text-fs-sub"
                title="载入包含 19 位长整型 ID 与嵌套数组的示例数据"
              >
                <FileCode2 size={13} />
                <span>示例</span>
              </button>

              <button
                type="button"
                onClick={handleClear}
                disabled={!input && !jsonPath && !appliedJsonPath}
                className="glass-btn !min-h-7.5 !text-fs-sub"
                title="清空文档与筛选（支持撤销）"
              >
                <Trash2 size={13} />
                <span>清空</span>
              </button>

              <div
                className="h-4 w-px mx-0.5 hidden sm:block"
                style={{ background: "var(--control-border)" }}
              />

              <div className="glass-segment" aria-label="代码折叠控制">
                <button
                  type="button"
                  onClick={handleUnfoldAll}
                  disabled={!input.trim()}
                  className="glass-segment-item !min-h-6 !px-2"
                  title="展开全部折叠节点"
                  aria-label="展开全部折叠节点"
                >
                  <ChevronsUpDown size={13.5} />
                </button>
                <button
                  type="button"
                  onClick={handleFoldAll}
                  disabled={!input.trim()}
                  className="glass-segment-item !min-h-6 !px-2"
                  title="折叠全部节点"
                  aria-label="折叠全部节点"
                >
                  <ChevronsDownUp size={13.5} />
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleCopyOutput()}
                disabled={!activeCopyText}
                className={`glass-btn !min-h-7.5 !text-fs-sub ${
                  copied ? "glass-btn-active" : ""
                }`}
                title="复制当前视图内容 (⌘⇧C)"
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
                <span>{copied ? "已复制" : "复制结果"}</span>
              </button>
            </div>
          </div>

          {/* Row 2: JSONPath Filter Bar with Enter-to-Apply & Real-Data Autocomplete (v0.2) */}
          <div className="flex items-center gap-1.5 shrink-0 relative z-20">
            <JsonPathInput
              value={jsonPath}
              appliedValue={appliedJsonPath}
              documentText={input}
              documentHasError={Boolean(formatError)}
              onChange={setJsonPath}
              onSubmit={(expr) => {
                void executeJsonPathQuery(expr);
              }}
              onClear={handleExitFilterView}
              onFocusInput={closeCheatsheet}
            />

            <button
              type="button"
              aria-pressed={prefs.unwrapSingle}
              onClick={() => handleToggleUnwrapSingle(!prefs.unwrapSingle)}
              className={`glass-btn !min-h-8 !text-fs-sub ${
                prefs.unwrapSingle ? "glass-btn-active" : ""
              }`}
              title='单条结果直接输出：仅命中 1 项时去除外层数组，如 ["a"] → "a"'
            >
              单条直出
            </button>

            <button
              ref={cheatsheetTriggerRef}
              type="button"
              onClick={() => setCheatsheetOpen((open) => !open)}
              aria-label="常用 JSONPath 语法示例"
              aria-expanded={cheatsheetOpen}
              aria-haspopup="dialog"
              className={`glass-btn !min-h-8 !w-8 !px-0 ${
                cheatsheetOpen ? "glass-btn-active" : ""
              }`}
              title="常用 JSONPath 语法示例"
            >
              <HelpCircle size={14.5} />
            </button>

            {/* Floating Liquid Glass JSONPath Cheatsheet Popover (BUG-014: outside click & Esc) */}
            {cheatsheetOpen && (
              <div
                ref={cheatsheetRef}
                role="dialog"
                aria-label="常用 JSONPath 语法速查"
                className="glass-l2 absolute right-0 top-10 z-30 w-[360px] max-w-[calc(100vw-48px)] rounded-[14px] p-3 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between">
                  <span
                    className="text-fs-label font-semibold"
                    style={{ color: "var(--text-primary)" }}
                  >
                    常用 JSONPath 语法速查（点击填入）
                  </span>
                  <button
                    type="button"
                    onClick={closeCheatsheet}
                    aria-label="关闭速查浮层"
                    className="w-6 h-6 rounded-full flex items-center justify-center border-none bg-transparent cursor-pointer"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    <X size={13} />
                  </button>
                </div>

                <div className="flex flex-col gap-1 max-h-[280px] overflow-y-auto">
                  {JSONPATH_EXAMPLES.map((item) => (
                    <button
                      key={item.expression}
                      type="button"
                      onClick={() => {
                        setJsonPath(item.expression);
                        setCheatsheetOpen(false);
                        if (!input.trim()) {
                          handleLoadSample({ keepQuery: true });
                          void executeJsonPathQuery(item.expression, {
                            docText: RAW_SAMPLE_JSON,
                          });
                        } else {
                          void executeJsonPathQuery(item.expression);
                        }
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-[9px] border border-transparent cursor-pointer bg-transparent hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <code
                          className="font-mono-code text-fs-sub font-medium truncate"
                          style={{ color: "var(--accent)" }}
                        >
                          {item.expression}
                        </code>
                        <span
                          className="text-fs-sm shrink-0"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          {item.label}
                        </span>
                      </div>
                      <div
                        className="text-fs-sm mt-0.5"
                        style={{ color: "var(--text-tertiary)" }}
                      >
                        {item.detail}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Row 3: Single Editor Viewport (editable doc kept mounted to preserve Undo history & folds) */}
          <div className="glass-l3 flex-1 min-h-0 overflow-hidden relative z-10">
            <div
              className="h-full w-full"
              style={{
                display: isFilterViewActive ? "none" : "block",
                opacity: trimmedAppliedPath && queryError ? 0.65 : 1,
                transition: "opacity 150ms ease",
              }}
            >
              <CodeEditor
                ref={docEditorRef}
                value={input}
                onChange={setInput}
                onPaste={handlePaste}
                errorLine={formatError?.line ?? null}
                placeholder="在此粘贴或输入任意 JSON（支持压缩单行、转义字符串或 19 位雪花 ID）…"
              />
            </div>

            {isFilterViewActive && (
              <div
                className="h-full w-full"
                style={{
                  opacity: isShowingStaleFilter ? 0.55 : 1,
                  transition: "opacity 150ms ease",
                }}
              >
                <CodeEditor
                  ref={filterEditorRef}
                  value={filterDisplayText}
                  readOnly
                  placeholder="无匹配结果"
                />
              </div>
            )}

            {/* In-place Error Overlay: zero layout shift while typing (UX-005, UX-008, BUG-011) */}
            {activeAlertText && (
              <div
                role="alert"
                aria-live="assertive"
                className="absolute bottom-2.5 left-3 right-3 z-20 rounded-[11px] px-3 py-2 flex items-center gap-2 text-fs-sub shadow-md backdrop-blur-md"
                style={{
                  background: "var(--status-error-bg)",
                  border: "1px solid var(--status-error-border)",
                  color: "var(--status-error-text)",
                }}
              >
                <AlertCircle
                  size={14}
                  className="shrink-0"
                  aria-hidden="true"
                />
                <p className="m-0 flex-1 select-text leading-snug">
                  {activeAlertText}
                </p>
                {queryError && !formatErrorText && (
                  <button
                    type="button"
                    onClick={handleExitFilterView}
                    className="glass-btn !min-h-6 !px-2 !text-fs-sm shrink-0"
                  >
                    返回完整文档
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Row 4: Compact Footer Status Bar (UX-013.4, UX-014) */}
          <div className="flex items-center justify-between gap-2 px-1 text-fs-caption shrink-0">
            <div
              className="flex items-center gap-2 truncate"
              style={{ color: "var(--text-tertiary)" }}
            >
              {isFilterViewActive ? (
                <span>
                  只读筛选视图（{trimmedAppliedPath}）· 修改表达式后按 Enter 更新，或点击「返回编辑」回到完整文档
                </span>
              ) : (
                <span>
                  {mode === "minify" ? "当前为压缩模式" : "编辑模式"} · 精准保留高精度数值 · 支持 ⌘Z 撤销
                </span>
              )}
            </div>

            {stats && !isFilterViewActive && (
              <span
                className="font-mono-code shrink-0"
                style={{ color: "var(--text-secondary)" }}
              >
                {stats.lines} 行 · {formatByteSize(stats.bytes)}
              </span>
            )}
          </div>
        </section>
      </div>

      <ActionToast notice={toast} onDismiss={dismissToast} />
    </div>
  );
}
