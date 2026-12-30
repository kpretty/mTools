import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Columns2,
  Copy,
  FileCode2,
  FileDiff,
  FoldVertical,
  Play,
  Rows2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { CodeEditor } from "@/components/CodeEditor";
import { useDismissiblePopover } from "@/components/useDismissiblePopover";
import { loadToolPrefs, saveToolPrefs } from "@/core/storage";
import { useIsToolActive } from "@/core/tool-context";
import {
  callDiffFormatSide,
  callJsonDiff,
  type DiffIndent,
  type DiffLine,
  type DiffMode,
  type JsonDiffResponse,
} from "./api";
import { DiffViewer, type DiffViewLayout } from "./DiffViewer";

const TOOL_ID = "json-diff";

interface DiffPrefs extends Record<string, unknown> {
  mode: DiffMode;
  layout: DiffViewLayout;
  indent: DiffIndent;
  autoCompareOnPaste: boolean;
  strictPreserveWhitespace: boolean;
  ignoreArrayOrder: boolean;
  foldUnchanged: boolean;
}

const DEFAULT_PREFS: DiffPrefs = {
  mode: "non_strict",
  layout: "split",
  indent: "space2",
  autoCompareOnPaste: true,
  strictPreserveWhitespace: false,
  ignoreArrayOrder: false,
  foldUnchanged: true,
};

const SAMPLE_LEFT = `{
  "service": "mtools-api",
  "version": "1.0.0",
  "snowflakeId": 1234567890123456789,
  "config": {
    "timeoutMs": 3000,
    "retries": 3,
    "region": "us-west"
  },
  "features": ["json-format", "json-diff"]
}`;

const SAMPLE_RIGHT = `{
  "version": "1.1.0",
  "service": "mtools-api",
  "snowflakeId": 1234567890123456789,
  "config": {
    "region": "us-west",
    "retries": 5,
    "timeoutMs": 3000,
    "vibrancy": true
  },
  "features": ["json-format", "json-diff", "jsonpath"]
}`;

function serializeDiffAsUnifiedText(lines: DiffLine[]): string {
  const out: string[] = [];
  for (const line of lines) {
    switch (line.kind) {
      case "equal":
        out.push(`  ${line.leftText ?? ""}`);
        break;
      case "delete":
        out.push(`- ${line.leftText ?? ""}`);
        break;
      case "insert":
        out.push(`+ ${line.rightText ?? ""}`);
        break;
      case "replace":
        out.push(`- ${line.leftText ?? ""}`);
        out.push(`+ ${line.rightText ?? ""}`);
        break;
    }
  }
  return out.join("\n");
}

export default function JsonDiffModule() {
  const isActive = useIsToolActive();
  const [prefs, setPrefs] = useState<DiffPrefs>(() =>
    loadToolPrefs<DiffPrefs>(TOOL_ID, DEFAULT_PREFS),
  );
  const [leftInput, setLeftInput] = useState<string>("");
  const [rightInput, setRightInput] = useState<string>("");
  const [fallbackPlainText, setFallbackPlainText] = useState<boolean>(false);
  const [inputsCollapsed, setInputsCollapsed] = useState<boolean>(false);
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);

  const [result, setResult] = useState<JsonDiffResponse | null>(null);
  const [runtimeNotice, setRuntimeNotice] = useState<string | null>(null);
  const [hunkCount, setHunkCount] = useState<number>(0);
  const [activeHunkIndex, setActiveHunkIndex] = useState<number>(-1);
  const [copied, setCopied] = useState<boolean>(false);
  const [isStale, setIsStale] = useState<boolean>(false);

  const seqRef = useRef(0);
  const lastComparedRef = useRef<{ left: string; right: string } | null>(null);
  const advancedRef = useRef<HTMLDivElement | null>(null);
  const advancedTriggerRef = useRef<HTMLButtonElement | null>(null);

  const closeAdvanced = useCallback(() => setAdvancedOpen(false), []);
  useDismissiblePopover({
    open: advancedOpen,
    onClose: closeAdvanced,
    containerRef: advancedRef,
    triggerRef: advancedTriggerRef,
  });

  const updatePrefs = useCallback((patch: Partial<DiffPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveToolPrefs(TOOL_ID, next);
      return next;
    });
  }, []);

  const runDiff = useCallback(
    async (
      l: string,
      r: string,
      overrides?: {
        mode?: DiffMode;
        indent?: DiffIndent;
        strictPreserveWhitespace?: boolean;
        ignoreArrayOrder?: boolean;
        fallbackPlainText?: boolean;
      },
    ) => {
      const useFallback = overrides?.fallbackPlainText ?? fallbackPlainText;

      if (!l.trim() && !r.trim()) {
        setResult(null);
        setRuntimeNotice(null);
        setActiveHunkIndex(-1);
        setIsStale(false);
        return;
      }

      // Single-side filled in JSON mode: guide user instead of showing red EOF error (BUG-007)
      if (!useFallback && (!l.trim() || !r.trim())) {
        setResult(null);
        setRuntimeNotice(null);
        setActiveHunkIndex(-1);
        setIsStale(false);
        return;
      }

      const seq = ++seqRef.current;
      try {
        const resp = await callJsonDiff({
          left: l,
          right: r,
          mode: overrides?.mode ?? prefs.mode,
          strictPreserveWhitespace:
            overrides?.strictPreserveWhitespace ??
            prefs.strictPreserveWhitespace,
          ignoreArrayOrder:
            overrides?.ignoreArrayOrder ?? prefs.ignoreArrayOrder,
          indent: overrides?.indent ?? prefs.indent,
          contextLines: 3,
          fallbackPlainText: useFallback,
        });
        if (seq !== seqRef.current) return;
        setRuntimeNotice(null);
        setResult(resp);
        lastComparedRef.current = { left: l, right: r };
        setIsStale(false);
        setActiveHunkIndex(resp.ok && !resp.isIdentical ? 0 : -1);
      } catch (err) {
        if (seq !== seqRef.current) return;
        setRuntimeNotice(err instanceof Error ? err.message : String(err));
      }
    },
    [
      prefs.mode,
      prefs.strictPreserveWhitespace,
      prefs.ignoreArrayOrder,
      prefs.indent,
      fallbackPlainText,
    ],
  );

  // Automatic reactive diff ONLY when autoCompareOnPaste is enabled (BUG-004)
  useEffect(() => {
    if (!leftInput.trim() && !rightInput.trim()) {
      setResult(null);
      setRuntimeNotice(null);
      setActiveHunkIndex(-1);
      setIsStale(false);
      return;
    }

    if (!fallbackPlainText && (!leftInput.trim() || !rightInput.trim())) {
      setResult(null);
      setRuntimeNotice(null);
      setActiveHunkIndex(-1);
      setIsStale(false);
      return;
    }

    if (!prefs.autoCompareOnPaste) {
      const last = lastComparedRef.current;
      const changed =
        !last || last.left !== leftInput || last.right !== rightInput;
      setIsStale(changed);
      return;
    }

    const timer = window.setTimeout(() => {
      void runDiff(leftInput, rightInput);
    }, 140);
    return () => window.clearTimeout(timer);
  }, [leftInput, rightInput, prefs.autoCompareOnPaste, fallbackPlainText, runDiff]);

  const jumpPrevHunk = useCallback(() => {
    if (hunkCount <= 0) return;
    setActiveHunkIndex((prev) => (prev <= 0 ? hunkCount - 1 : prev - 1));
  }, [hunkCount]);

  const jumpNextHunk = useCallback(() => {
    if (hunkCount <= 0) return;
    setActiveHunkIndex((prev) => (prev + 1) % hunkCount);
  }, [hunkCount]);

  // Scoped F7 / Shift+F7 hunk navigation & Cmd/Ctrl+Enter manual compare (BUG-013)
  useEffect(() => {
    if (!isActive) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F7") {
        e.preventDefault();
        if (e.shiftKey) {
          jumpPrevHunk();
        } else {
          jumpNextHunk();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        if (leftInput.trim() && rightInput.trim()) {
          e.preventDefault();
          void runDiff(leftInput, rightInput);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, jumpPrevHunk, jumpNextHunk, leftInput, rightInput, runDiff]);

  const handleCopyDiff = useCallback(async () => {
    if (!result?.ok || result.lines.length === 0) return;
    const text = serializeDiffAsUnifiedText(result.lines);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard denial
    }
  }, [result]);

  // Listen for Cmd/Ctrl + Shift + C global shortcut from Shell (BUG-012)
  useEffect(() => {
    const onShortcutCopy = (e: Event) => {
      const custom = e as CustomEvent<{ toolId: string }>;
      if (custom.detail?.toolId === TOOL_ID) {
        void handleCopyDiff();
      }
    };
    window.addEventListener("mtools:copy-result", onShortcutCopy);
    return () =>
      window.removeEventListener("mtools:copy-result", onShortcutCopy);
  }, [handleCopyDiff]);

  const handleModeChange = (nextMode: DiffMode) => {
    setFallbackPlainText(false);
    updatePrefs({ mode: nextMode });
    if (leftInput.trim() && rightInput.trim() && (prefs.autoCompareOnPaste || result)) {
      void runDiff(leftInput, rightInput, {
        mode: nextMode,
        fallbackPlainText: false,
      });
    }
  };

  const handleIndentChange = (nextIndent: DiffIndent) => {
    updatePrefs({ indent: nextIndent });
    if (leftInput.trim() && rightInput.trim() && (prefs.autoCompareOnPaste || result)) {
      void runDiff(leftInput, rightInput, { indent: nextIndent });
    }
  };

  const handleIgnoreArrayOrderChange = (checked: boolean) => {
    updatePrefs({ ignoreArrayOrder: checked });
    if (leftInput.trim() && rightInput.trim() && (prefs.autoCompareOnPaste || result)) {
      void runDiff(leftInput, rightInput, { ignoreArrayOrder: checked });
    }
  };

  const handleStrictWhitespaceChange = (checked: boolean) => {
    updatePrefs({ strictPreserveWhitespace: checked });
    if (leftInput.trim() && rightInput.trim() && (prefs.autoCompareOnPaste || result)) {
      void runDiff(leftInput, rightInput, { strictPreserveWhitespace: checked });
    }
  };

  const handleSwap = () => {
    const nextLeft = rightInput;
    const nextRight = leftInput;
    setLeftInput(nextLeft);
    setRightInput(nextRight);
    if (!prefs.autoCompareOnPaste && result && nextLeft.trim() && nextRight.trim()) {
      void runDiff(nextLeft, nextRight);
    }
  };

  const handleFormatBoth = async () => {
    try {
      const [leftRes, rightRes] = await Promise.all([
        leftInput.trim()
          ? callDiffFormatSide(leftInput, prefs.indent)
          : Promise.resolve(null),
        rightInput.trim()
          ? callDiffFormatSide(rightInput, prefs.indent)
          : Promise.resolve(null),
      ]);
      if (leftRes?.ok && leftRes.output !== undefined) {
        setLeftInput(leftRes.output);
      }
      if (rightRes?.ok && rightRes.output !== undefined) {
        setRightInput(rightRes.output);
      }
    } catch (err) {
      setRuntimeNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLoadSample = () => {
    setFallbackPlainText(false);
    setLeftInput(SAMPLE_LEFT);
    setRightInput(SAMPLE_RIGHT);
    void runDiff(SAMPLE_LEFT, SAMPLE_RIGHT, { fallbackPlainText: false });
  };

  const handleClear = () => {
    setLeftInput("");
    setRightInput("");
    setFallbackPlainText(false);
    setResult(null);
    setRuntimeNotice(null);
    setActiveHunkIndex(-1);
    lastComparedRef.current = null;
    setIsStale(false);
  };

  const leftErrorLine =
    !fallbackPlainText &&
    result &&
    !result.ok &&
    (result.error?.side === "left" || result.error?.side === "both")
      ? (result.error.line ?? null)
      : null;

  const rightErrorLine =
    !fallbackPlainText &&
    result &&
    !result.ok &&
    (result.error?.side === "right" || result.error?.side === "both")
      ? (result.error.rightLine ?? result.error.line ?? null)
      : null;

  const emptyGuideMessage = useMemo(() => {
    const hasLeft = Boolean(leftInput.trim());
    const hasRight = Boolean(rightInput.trim());
    if (hasLeft && !hasRight) {
      return "已输入左侧 JSON，请粘贴右侧 JSON 以开始对比";
    }
    if (!hasLeft && hasRight) {
      return "已输入右侧 JSON，请粘贴左侧 JSON 以开始对比";
    }
    if (hasLeft && hasRight && !prefs.autoCompareOnPaste && !result) {
      return "已关闭自动对比，请点击工具栏「立即对比」或按 ⌘Enter 执行对比";
    }
    return undefined;
  }, [leftInput, rightInput, prefs.autoCompareOnPaste, result]);

  const statusAnnouncement = useMemo(() => {
    if (!result?.ok) return "";
    if (result.isIdentical) {
      return result.ignoredOrderOrFormat && prefs.mode === "non_strict"
        ? "对比结果：两个 JSON 语义完全一致（已忽略 Key 顺序或空白格式差异）"
        : "对比结果：完全一致";
    }
    const modePrefix = fallbackPlainText ? "纯文本 Git Diff 降级模式，" : "";
    return `${modePrefix}对比结果：新增 ${result.stats.added} 行，删除 ${result.stats.removed} 行，修改 ${result.stats.modified} 行`;
  }, [result, prefs.mode, fallbackPlainText]);

  const canCompare = Boolean(leftInput.trim() && rightInput.trim());

  return (
    <div className="h-full w-full flex flex-col gap-3 p-3.5 overflow-hidden">
      {/* Top Toolbar: Strict / Non-Strict Mode Switch + View Controls */}
      <div className="glass-l2 rounded-[14px] px-3 py-2 flex items-center flex-wrap gap-2 shrink-0 relative z-20">
        {/* Core Mode Switch: Non-Strict (Default) vs Strict (BUG-009: radiogroup) */}
        <div
          className="glass-segment"
          role="radiogroup"
          aria-label="JSON 对比模式"
        >
          <button
            type="button"
            role="radio"
            aria-checked={prefs.mode === "non_strict"}
            data-active={prefs.mode === "non_strict"}
            onClick={() => handleModeChange("non_strict")}
            className="glass-segment-item"
            title="不严格模式（默认）：递归按 Key 排序后对比，忽略对象 Key 排列顺序"
          >
            <span>不严格模式（忽略 Key 顺序）</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={prefs.mode === "strict"}
            data-active={prefs.mode === "strict"}
            onClick={() => handleModeChange("strict")}
            className="glass-segment-item"
            title="严格模式：保留原始 Key 顺序，Key 顺序不同即判定为差异"
          >
            <span>严格模式（校验 Key 顺序）</span>
          </button>
        </div>

        {/* Layout Switch: Split / Unified */}
        <div
          className="glass-segment"
          role="radiogroup"
          aria-label="对比视图模式"
        >
          <button
            type="button"
            role="radio"
            aria-checked={prefs.layout === "split"}
            data-active={prefs.layout === "split"}
            onClick={() => updatePrefs({ layout: "split" })}
            className="glass-segment-item"
            title="左右并排对比"
          >
            <Columns2 size={13} />
            <span>并排</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={prefs.layout === "unified"}
            data-active={prefs.layout === "unified"}
            onClick={() => updatePrefs({ layout: "unified" })}
            className="glass-segment-item"
            title="行内合并视图"
          >
            <Rows2 size={13} />
            <span>行内</span>
          </button>
        </div>

        {/* Explicit Compare Button (essential when autoCompareOnPaste is off — BUG-004) */}
        <button
          type="button"
          disabled={!canCompare}
          onClick={() => void runDiff(leftInput, rightInput)}
          className={`glass-btn ${
            !prefs.autoCompareOnPaste && isStale && canCompare
              ? "glass-btn-primary"
              : ""
          }`}
          title="执行对比 (⌘Enter)"
        >
          <Play size={13} />
          <span>立即对比</span>
        </button>

        {/* Advanced Options Popover Trigger (BUG-014: outside-click & Esc close) */}
        <div className="relative">
          <button
            ref={advancedTriggerRef}
            type="button"
            onClick={() => setAdvancedOpen((o) => !o)}
            aria-expanded={advancedOpen}
            aria-haspopup="dialog"
            className={`glass-btn ${advancedOpen ? "glass-btn-active" : ""}`}
            title="缩进与高级对比选项"
          >
            <SlidersHorizontal size={13.5} />
            <span>选项</span>
          </button>

          {advancedOpen && (
            <div
              ref={advancedRef}
              role="dialog"
              aria-label="对比高级选项"
              className="glass-l2 absolute left-0 top-9 z-40 w-[280px] rounded-[14px] p-3 flex flex-col gap-2.5"
            >
              <div className="flex items-center justify-between">
                <span
                  className="text-[12px] font-medium"
                  style={{ color: "var(--text-primary)" }}
                >
                  格式化缩进
                </span>
                <div
                  className="glass-segment"
                  role="radiogroup"
                  aria-label="格式化缩进"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={prefs.indent === "space2"}
                    data-active={prefs.indent === "space2"}
                    onClick={() => handleIndentChange("space2")}
                    className="glass-segment-item !h-6 !px-2"
                  >
                    2 空格
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={prefs.indent === "space4"}
                    data-active={prefs.indent === "space4"}
                    onClick={() => handleIndentChange("space4")}
                    className="glass-segment-item !h-6 !px-2"
                  >
                    4 空格
                  </button>
                </div>
              </div>

              <label className="flex items-center justify-between gap-2 text-[12px] cursor-pointer">
                <span style={{ color: "var(--text-secondary)" }}>
                  忽略数组元素顺序（不严格模式）
                </span>
                <input
                  type="checkbox"
                  checked={prefs.ignoreArrayOrder}
                  onChange={(e) =>
                    handleIgnoreArrayOrderChange(e.target.checked)
                  }
                />
              </label>

              <label className="flex items-center justify-between gap-2 text-[12px] cursor-pointer">
                <span style={{ color: "var(--text-secondary)" }}>
                  纯文本逐字比对空白（严格模式）
                </span>
                <input
                  type="checkbox"
                  checked={prefs.strictPreserveWhitespace}
                  onChange={(e) =>
                    handleStrictWhitespaceChange(e.target.checked)
                  }
                />
              </label>

              <label className="flex items-center justify-between gap-2 text-[12px] cursor-pointer">
                <span style={{ color: "var(--text-secondary)" }}>
                  输入 / 粘贴自动对比
                </span>
                <input
                  type="checkbox"
                  checked={prefs.autoCompareOnPaste}
                  onChange={(e) =>
                    updatePrefs({ autoCompareOnPaste: e.target.checked })
                  }
                />
              </label>
            </div>
          )}
        </div>

        <div className="flex-1" />

        {/* Quick Actions */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleSwap}
            disabled={!leftInput && !rightInput}
            className="glass-btn"
            title="左右互换"
            aria-label="左右互换"
          >
            <ArrowLeftRight size={13.5} />
            <span className="hidden lg:inline">互换</span>
          </button>

          <button
            type="button"
            onClick={handleFormatBoth}
            disabled={!leftInput.trim() && !rightInput.trim()}
            className="glass-btn"
            title="分别美化左右两段 JSON"
            aria-label="各自格式化"
          >
            <Wand2 size={13.5} />
            <span className="hidden lg:inline">各自格式化</span>
          </button>

          <button
            type="button"
            onClick={handleLoadSample}
            className="glass-btn"
            title="载入示例 JSON 对比"
          >
            <FileCode2 size={13.5} />
            <span>示例</span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            disabled={!leftInput && !rightInput}
            className="glass-btn"
            title="清空全部"
            aria-label="清空全部"
          >
            <Trash2 size={13.5} />
          </button>
        </div>
      </div>

      {/* Invalid JSON Banner with One-Click Fallback to Plain-Text Git Diff (BUG-011: role="alert") */}
      {(runtimeNotice || (result && !result.ok && result.error)) && (
        <div
          role="alert"
          aria-live="assertive"
          className="rounded-[12px] px-3.5 py-2 flex items-center flex-wrap gap-2.5 text-[12.5px] shrink-0"
          style={{
            background: "var(--status-error-bg)",
            border: "1px solid var(--status-error-border)",
            color: "var(--status-error-text)",
          }}
        >
          <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
          <p className="m-0 flex-1 min-w-[200px] select-text">
            {runtimeNotice ?? result?.error?.message}
          </p>
          {!runtimeNotice && !fallbackPlainText && (
            <button
              type="button"
              onClick={() => {
                setFallbackPlainText(true);
                void runDiff(leftInput, rightInput, {
                  fallbackPlainText: true,
                });
              }}
              className="glass-btn !h-7 !text-[12px]"
            >
              <FileDiff size={13} />
              <span>降级为纯文本 Git Diff</span>
            </button>
          )}
        </div>
      )}

      {/* Dual JSON Input Editors (Collapsible to maximize Diff View) */}
      <section className="glass-l2 rounded-[16px] p-2.5 flex flex-col gap-2 shrink-0">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <span
              className="text-[12.5px] font-semibold"
              style={{ color: "var(--text-primary)" }}
            >
              JSON 输入区
            </span>
            <span
              className="text-[11px]"
              style={{ color: "var(--text-tertiary)" }}
            >
              左侧：原始 JSON (Left) · 右侧：目标 JSON (Right)
            </span>
          </div>

          <button
            type="button"
            aria-expanded={!inputsCollapsed}
            onClick={() => setInputsCollapsed((c) => !c)}
            className="glass-btn !h-6.5 !px-2 !text-[11.5px]"
          >
            {inputsCollapsed ? (
              <>
                <ChevronDown size={13} />
                <span>展开输入区</span>
              </>
            ) : (
              <>
                <ChevronUp size={13} />
                <span>收起输入区</span>
              </>
            )}
          </button>
        </div>

        {!inputsCollapsed && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 h-[190px]">
            <div className="glass-l3 h-full overflow-hidden">
              <CodeEditor
                value={leftInput}
                onChange={(val) => {
                  setLeftInput(val);
                  if (fallbackPlainText) setFallbackPlainText(false);
                }}
                onPaste={(val) => {
                  if (prefs.autoCompareOnPaste && val.trim() && rightInput.trim()) {
                    void runDiff(val, rightInput);
                  }
                }}
                errorLine={leftErrorLine}
                placeholder="粘贴左侧原始 JSON (Left)…"
              />
            </div>

            <div className="glass-l3 h-full overflow-hidden">
              <CodeEditor
                value={rightInput}
                onChange={(val) => {
                  setRightInput(val);
                  if (fallbackPlainText) setFallbackPlainText(false);
                }}
                onPaste={(val) => {
                  if (prefs.autoCompareOnPaste && leftInput.trim() && val.trim()) {
                    void runDiff(leftInput, val);
                  }
                }}
                errorLine={rightErrorLine}
                placeholder="粘贴右侧目标 JSON (Right)…"
              />
            </div>
          </div>
        )}
      </section>

      {/* Git-Style Diff Output Panel */}
      <section className="glass-l2 rounded-[16px] p-2.5 flex-1 min-h-0 flex flex-col gap-2">
        {/* Diff Summary & Navigation Header (BUG-008: role="status" + aria-live) */}
        <div className="flex items-center flex-wrap justify-between gap-2 px-1 shrink-0">
          <div className="flex items-center flex-wrap gap-2">
            <h2
              className="m-0 text-[12.5px] font-semibold"
              style={{ color: "var(--text-primary)" }}
            >
              对比结果
            </h2>

            <output
              role="status"
              aria-live="polite"
              aria-label={statusAnnouncement || "等待对比"}
              className="inline-flex items-center flex-wrap gap-1.5"
            >
              {fallbackPlainText && (
                <span
                  className="inline-flex items-center gap-1.5 text-[11.5px] font-medium px-2.5 py-0.5 rounded-full"
                  style={{
                    background: "var(--status-warn-bg)",
                    border: "1px solid var(--status-warn-border)",
                    color: "var(--status-warn-text)",
                  }}
                >
                  <FileDiff size={12.5} aria-hidden="true" />
                  <span>纯文本 Git Diff 降级模式</span>
                </span>
              )}

              {result?.ok && result.isIdentical && (
                <span
                  className="inline-flex items-center gap-1.5 text-[11.5px] font-medium px-2.5 py-0.5 rounded-full"
                  style={{
                    background: "var(--status-success-bg)",
                    border: "1px solid var(--status-success-border)",
                    color: "var(--status-success-text)",
                  }}
                >
                  <CheckCircle2 size={13} aria-hidden="true" />
                  <span>
                    {result.ignoredOrderOrFormat && prefs.mode === "non_strict"
                      ? "两个 JSON 语义完全一致（已忽略 Key 顺序或空白格式差异）"
                      : "完全一致"}
                  </span>
                </span>
              )}

              {result?.ok && !result.isIdentical && (
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-mono-code font-medium">
                  <span
                    className="px-2 py-0.5 rounded-full"
                    style={{
                      background: "var(--diff-add-bg)",
                      color: "var(--diff-add-text)",
                    }}
                  >
                    +{result.stats.added} 新增
                  </span>
                  <span
                    className="px-2 py-0.5 rounded-full"
                    style={{
                      background: "var(--diff-del-bg)",
                      color: "var(--diff-del-text)",
                    }}
                  >
                    -{result.stats.removed} 删除
                  </span>
                  <span
                    className="px-2 py-0.5 rounded-full"
                    style={{
                      background: "var(--status-warn-bg)",
                      color: "var(--status-warn-text)",
                    }}
                  >
                    ~{result.stats.modified} 修改
                  </span>
                </span>
              )}

              {!prefs.autoCompareOnPaste && isStale && canCompare && (
                <span
                  className="text-[11px] px-2 py-0.5 rounded-full"
                  style={{
                    background: "var(--status-warn-bg)",
                    color: "var(--status-warn-text)",
                  }}
                >
                  输入已变更，点击「立即对比」刷新
                </span>
              )}
            </output>
          </div>

          {/* Fold Toggle, Copy Result, & Hunk Jump Controls */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopyDiff}
              disabled={!result?.ok || result.lines.length === 0}
              className="glass-btn !h-7 !text-[12px]"
              title="复制 Unified Diff 文本 (⌘⇧C)"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? "已复制" : "复制结果"}</span>
            </button>

            <button
              type="button"
              aria-pressed={prefs.foldUnchanged}
              onClick={() =>
                updatePrefs({ foldUnchanged: !prefs.foldUnchanged })
              }
              className={`glass-btn !h-7 !text-[12px] ${
                prefs.foldUnchanged ? "glass-btn-active" : ""
              }`}
              title="切换折叠连续未变更行（保留上下 3 行上下文）或展开全部"
            >
              {prefs.foldUnchanged ? (
                <>
                  <FoldVertical size={13} />
                  <span>仅看差异</span>
                </>
              ) : (
                <>
                  <Sparkles size={13} />
                  <span>展开全部</span>
                </>
              )}
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={jumpPrevHunk}
                disabled={hunkCount === 0}
                className="glass-btn !h-7 !px-2 !text-[12px]"
                title="上一处差异 (Shift+F7)"
                aria-label="上一处差异"
              >
                <ArrowUp size={13} />
              </button>
              <span
                className="text-[11.5px] font-mono-code min-w-[44px] text-center"
                style={{ color: "var(--text-secondary)" }}
              >
                {hunkCount > 0
                  ? `${activeHunkIndex + 1} / ${hunkCount}`
                  : "0 / 0"}
              </span>
              <button
                type="button"
                onClick={jumpNextHunk}
                disabled={hunkCount === 0}
                className="glass-btn !h-7 !px-2 !text-[12px]"
                title="下一处差异 (F7)"
                aria-label="下一处差异"
              >
                <ArrowDown size={13} />
              </button>
            </div>
          </div>
        </div>

        {/* L3 High-Readability Frosted Diff Viewport */}
        <div className="glass-l3 flex-1 min-h-0 overflow-hidden">
          <DiffViewer
            lines={result?.ok ? result.lines : []}
            layout={prefs.layout}
            foldUnchanged={prefs.foldUnchanged}
            contextLines={3}
            activeHunkIndex={activeHunkIndex}
            emptyMessage={emptyGuideMessage}
            onHunkCountChange={setHunkCount}
          />
        </div>
      </section>
    </div>
  );
}
