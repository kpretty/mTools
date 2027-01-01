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
  GripHorizontal,
  Play,
  Rows2,
  SlidersHorizontal,
  Trash2,
  UnfoldVertical,
  Wand2,
} from "lucide-react";
import { ActionToast, type ToastNotice } from "@/components/ActionToast";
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
const DEFAULT_INPUT_RATIO = 0.34;
const MIN_INPUT_RATIO = 0.2;
const MAX_INPUT_RATIO = 0.65;

interface DiffPrefs extends Record<string, unknown> {
  mode: DiffMode;
  layout: DiffViewLayout;
  indent: DiffIndent;
  autoCompareOnPaste: boolean;
  strictPreserveWhitespace: boolean;
  ignoreArrayOrder: boolean;
  foldUnchanged: boolean;
  inputsCollapsed: boolean;
  inputHeightRatio: number;
}

const DEFAULT_PREFS: DiffPrefs = {
  mode: "non_strict",
  layout: "split",
  indent: "space2",
  autoCompareOnPaste: true,
  strictPreserveWhitespace: false,
  ignoreArrayOrder: false,
  foldUnchanged: true,
  inputsCollapsed: true,
  inputHeightRatio: DEFAULT_INPUT_RATIO,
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

function countLines(text: string): number {
  if (!text) return 0;
  return text.split("\n").length;
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_INPUT_RATIO;
  return Math.min(MAX_INPUT_RATIO, Math.max(MIN_INPUT_RATIO, value));
}

export default function JsonDiffModule() {
  const isActive = useIsToolActive();
  const [prefs, setPrefs] = useState<DiffPrefs>(() => {
    const loaded = loadToolPrefs<DiffPrefs>(TOOL_ID, DEFAULT_PREFS);
    return {
      ...loaded,
      inputHeightRatio: clampRatio(loaded.inputHeightRatio),
    };
  });
  const [leftInput, setLeftInput] = useState<string>("");
  const [rightInput, setRightInput] = useState<string>("");
  const [fallbackPlainText, setFallbackPlainText] = useState<boolean>(false);
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  // Prevent yanking the editor closed mid-keystroke while typing manually (UX-007)
  const [isTypingInInputs, setIsTypingInInputs] = useState<boolean>(false);

  const [result, setResult] = useState<JsonDiffResponse | null>(null);
  const [runtimeNotice, setRuntimeNotice] = useState<string | null>(null);
  const [sideFormatErrors, setSideFormatErrors] = useState<{
    left?: string;
    right?: string;
  }>({});
  const [hunkCount, setHunkCount] = useState<number>(0);
  const [activeHunkIndex, setActiveHunkIndex] = useState<number>(-1);
  const [copied, setCopied] = useState<boolean>(false);
  const [isStale, setIsStale] = useState<boolean>(false);
  const [toast, setToast] = useState<ToastNotice | null>(null);

  // Live draggable split ratio (persisted on pointer up)
  const [draggingRatio, setDraggingRatio] = useState<number | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  const seqRef = useRef(0);
  const lastComparedRef = useRef<{ left: string; right: string } | null>(null);
  const advancedRef = useRef<HTMLDivElement | null>(null);
  const advancedTriggerRef = useRef<HTMLButtonElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);

  const closeAdvanced = useCallback(() => setAdvancedOpen(false), []);
  useDismissiblePopover({
    open: advancedOpen,
    onClose: closeAdvanced,
    containerRef: advancedRef,
    triggerRef: advancedTriggerRef,
  });

  const showToast = useCallback(
    (
      notice: Omit<ToastNotice, "id">,
      durationMs: number = notice.onAction ? 9000 : 3500,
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
  }, [
    leftInput,
    rightInput,
    prefs.autoCompareOnPaste,
    fallbackPlainText,
    runDiff,
  ]);

  const jumpPrevHunk = useCallback(() => {
    if (hunkCount <= 0) return;
    setActiveHunkIndex((prev) => (prev <= 0 ? hunkCount - 1 : prev - 1));
  }, [hunkCount]);

  const jumpNextHunk = useCallback(() => {
    if (hunkCount <= 0) return;
    setActiveHunkIndex((prev) => (prev + 1) % hunkCount);
  }, [hunkCount]);

  const handleManualCompare = useCallback(() => {
    if (!leftInput.trim() || !rightInput.trim()) return;
    setIsTypingInInputs(false);
    void runDiff(leftInput, rightInput);
  }, [leftInput, rightInput, runDiff]);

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
          handleManualCompare();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, jumpPrevHunk, jumpNextHunk, leftInput, rightInput, handleManualCompare]);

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

  // Draggable splitter pointer handling (UX-007)
  const handleSplitterPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;

    const startRect = container.getBoundingClientRect();
    let latestRatio = prefs.inputHeightRatio;

    const onMove = (moveEvent: PointerEvent) => {
      const rel = (moveEvent.clientY - startRect.top) / startRect.height;
      latestRatio = clampRatio(rel);
      setDraggingRatio(latestRatio);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDraggingRatio(null);
      updatePrefs({ inputHeightRatio: latestRatio });
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleModeChange = (nextMode: DiffMode) => {
    setFallbackPlainText(false);
    updatePrefs({ mode: nextMode });
    if (
      leftInput.trim() &&
      rightInput.trim() &&
      (prefs.autoCompareOnPaste || result)
    ) {
      void runDiff(leftInput, rightInput, {
        mode: nextMode,
        fallbackPlainText: false,
      });
    }
  };

  const handleIndentChange = (nextIndent: DiffIndent) => {
    updatePrefs({ indent: nextIndent });
    if (
      leftInput.trim() &&
      rightInput.trim() &&
      (prefs.autoCompareOnPaste || result)
    ) {
      void runDiff(leftInput, rightInput, { indent: nextIndent });
    }
  };

  const handleIgnoreArrayOrderChange = (checked: boolean) => {
    updatePrefs({ ignoreArrayOrder: checked });
    if (
      leftInput.trim() &&
      rightInput.trim() &&
      (prefs.autoCompareOnPaste || result)
    ) {
      void runDiff(leftInput, rightInput, { ignoreArrayOrder: checked });
    }
  };

  const handleStrictWhitespaceChange = (checked: boolean) => {
    updatePrefs({ strictPreserveWhitespace: checked });
    if (
      leftInput.trim() &&
      rightInput.trim() &&
      (prefs.autoCompareOnPaste || result)
    ) {
      void runDiff(leftInput, rightInput, {
        strictPreserveWhitespace: checked,
      });
    }
  };

  const handleSwap = () => {
    const nextLeft = rightInput;
    const nextRight = leftInput;
    setLeftInput(nextLeft);
    setRightInput(nextRight);
    setSideFormatErrors((prev) => ({ left: prev.right, right: prev.left }));
    if (
      !prefs.autoCompareOnPaste &&
      result &&
      nextLeft.trim() &&
      nextRight.trim()
    ) {
      void runDiff(nextLeft, nextRight);
    }
  };

  // Explicit per-side feedback when formatting invalid JSON (UX-009)
  const handleFormatBoth = async () => {
    try {
      const hasLeft = Boolean(leftInput.trim());
      const hasRight = Boolean(rightInput.trim());
      if (!hasLeft && !hasRight) return;

      const [leftRes, rightRes] = await Promise.all([
        hasLeft
          ? callDiffFormatSide(leftInput, prefs.indent)
          : Promise.resolve(null),
        hasRight
          ? callDiffFormatSide(rightInput, prefs.indent)
          : Promise.resolve(null),
      ]);

      const nextErrors: { left?: string; right?: string } = {};
      if (leftRes) {
        if (leftRes.ok && leftRes.output !== undefined) {
          setLeftInput(leftRes.output);
        } else {
          nextErrors.left = leftRes.error ?? "左侧 JSON 语法错误";
        }
      }
      if (rightRes) {
        if (rightRes.ok && rightRes.output !== undefined) {
          setRightInput(rightRes.output);
        } else {
          nextErrors.right = rightRes.error ?? "右侧 JSON 语法错误";
        }
      }

      setSideFormatErrors(nextErrors);

      if (nextErrors.left && nextErrors.right) {
        showToast({
          tone: "error",
          message: "左右两侧 JSON 均有语法错误，无法格式化",
        });
      } else if (nextErrors.left) {
        showToast({
          tone: "error",
          message: `左侧 JSON 语法错误，无法格式化：${nextErrors.left}`,
        });
      } else if (nextErrors.right) {
        showToast({
          tone: "error",
          message: `右侧 JSON 语法错误，无法格式化：${nextErrors.right}`,
        });
      } else {
        showToast({ tone: "success", message: "已完成格式化" });
      }
    } catch (err) {
      setRuntimeNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLoadSample = () => {
    const prevLeft = leftInput;
    const prevRight = rightInput;
    const hadContent = Boolean(prevLeft.trim() || prevRight.trim());

    setFallbackPlainText(false);
    setSideFormatErrors({});
    setIsTypingInInputs(false);
    setLeftInput(SAMPLE_LEFT);
    setRightInput(SAMPLE_RIGHT);
    void runDiff(SAMPLE_LEFT, SAMPLE_RIGHT, { fallbackPlainText: false });

    if (hadContent) {
      showToast({
        tone: "info",
        message: "已载入示例 JSON 对比",
        actionLabel: "恢复原内容",
        onAction: () => {
          setLeftInput(prevLeft);
          setRightInput(prevRight);
          setSideFormatErrors({});
        },
      });
    }
  };

  const handleClear = () => {
    const prevLeft = leftInput;
    const prevRight = rightInput;
    if (!prevLeft && !prevRight) return;

    setLeftInput("");
    setRightInput("");
    setFallbackPlainText(false);
    setSideFormatErrors({});
    setResult(null);
    setRuntimeNotice(null);
    setActiveHunkIndex(-1);
    lastComparedRef.current = null;
    setIsStale(false);
    setIsTypingInInputs(false);

    showToast({
      tone: "info",
      message: "已清空左右两侧 JSON",
      actionLabel: "撤销",
      onAction: () => {
        setLeftInput(prevLeft);
        setRightInput(prevRight);
      },
    });
  };

  const leftHasError =
    Boolean(sideFormatErrors.left) ||
    (!fallbackPlainText &&
      Boolean(
        result &&
          !result.ok &&
          (result.error?.side === "left" || result.error?.side === "both"),
      ));

  const rightHasError =
    Boolean(sideFormatErrors.right) ||
    (!fallbackPlainText &&
      Boolean(
        result &&
          !result.ok &&
          (result.error?.side === "right" || result.error?.side === "both"),
      ));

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

  const canCompare = Boolean(leftInput.trim() && rightInput.trim());
  const hasValidResult = Boolean(result?.ok);
  const showCollapsedInputBar =
    hasValidResult && prefs.inputsCollapsed && !isTypingInInputs;

  const leftLineCount = useMemo(() => countLines(leftInput), [leftInput]);
  const rightLineCount = useMemo(() => countLines(rightInput), [rightInput]);

  const inputGuideText = useMemo(() => {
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
    return prefs.autoCompareOnPaste
      ? "两侧粘贴 JSON 后自动对比"
      : "两侧粘贴 JSON 后点击「立即对比」";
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

  const formatBothTitle = leftHasError && rightHasError
    ? "左右两侧 JSON 均有语法错误，无法格式化"
    : leftHasError
      ? "左侧 JSON 语法错误，无法格式化"
      : rightHasError
        ? "右侧 JSON 语法错误，无法格式化"
        : "分别美化左右两段 JSON";

  const activeInputRatio = draggingRatio ?? prefs.inputHeightRatio;
  const errorAlertText = runtimeNotice ?? (result && !result.ok ? result.error?.message : null);

  return (
    <div className="h-full w-full flex flex-col overflow-y-auto p-3.5">
      <div className="flex-1 min-h-0 w-full max-w-[1600px] mx-auto flex flex-col gap-3">
        {/* Top Toolbar: Mode + Layout + Options + Manual Compare (UX-002, UX-013.2, UX-013.3) */}
        <div className="glass-l2 rounded-[14px] px-3 py-2 flex items-center flex-wrap gap-2 shrink-0 relative z-20">
          {/* Core Mode Switch: Concise Labels with Detailed Tooltips (UX-013.2, BUG-009) */}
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
              <span>不严格</span>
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
              <span>严格</span>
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

          {/* Advanced Options Popover Trigger (UX-013.3, BUG-014) */}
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
                className="glass-l2 absolute left-0 top-9 z-40 w-[276px] rounded-[14px] p-3 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between">
                  <span
                    className="text-fs-label font-medium"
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
                      className="glass-segment-item !min-h-6 !px-2"
                    >
                      2 空格
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={prefs.indent === "space4"}
                      data-active={prefs.indent === "space4"}
                      onClick={() => handleIndentChange("space4")}
                      className="glass-segment-item !min-h-6 !px-2"
                    >
                      4 空格
                    </button>
                  </div>
                </div>

                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div className="flex flex-col">
                    <span
                      className="text-fs-label font-medium"
                      style={{ color: "var(--text-primary)" }}
                    >
                      忽略数组顺序
                    </span>
                    <span
                      className="text-fs-sm mt-0.5"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      仅不严格模式生效
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.ignoreArrayOrder}
                    onChange={(e) =>
                      handleIgnoreArrayOrderChange(e.target.checked)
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
                      逐字比对空白
                    </span>
                    <span
                      className="text-fs-sm mt-0.5"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      仅严格模式生效，保留原始缩进与换行
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.strictPreserveWhitespace}
                    onChange={(e) =>
                      handleStrictWhitespaceChange(e.target.checked)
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
                      自动对比
                    </span>
                    <span
                      className="text-fs-sm mt-0.5"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      输入或粘贴后自动刷新对比结果
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.autoCompareOnPaste}
                    onChange={(e) =>
                      updatePrefs({ autoCompareOnPaste: e.target.checked })
                    }
                    className="mt-0.5"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Explicit Compare Button (essential when autoCompareOnPaste is off — BUG-004) */}
          <button
            type="button"
            disabled={!canCompare}
            onClick={handleManualCompare}
            className={`glass-btn ${
              !prefs.autoCompareOnPaste && canCompare && (!result || isStale)
                ? "glass-btn-primary"
                : ""
            }`}
            title="执行对比 (⌘Enter)"
          >
            <Play size={13} />
            <span>立即对比</span>
          </button>

          <div className="flex-1" />

          <span
            className="text-fs-caption hidden md:inline"
            style={{ color: "var(--text-tertiary)" }}
          >
            {prefs.mode === "non_strict"
              ? "忽略 Key 顺序"
              : "严格校验 Key 顺序"}
          </span>
        </div>

        {/* Main Adaptive Workspace: Input-First (Empty/No Result) vs Result-First (Compared) (UX-007) */}
        <div
          ref={splitContainerRef}
          className="flex-1 min-h-0 flex flex-col"
        >
          {/* Input Section: Full-Height in Empty State, Compact Summary Bar or Resizable Top Pane in Compared State */}
          <section
            className={`glass-l2 rounded-[16px] flex flex-col ${
              !hasValidResult
                ? "flex-1 min-h-0 p-3 gap-2.5"
                : showCollapsedInputBar
                  ? "shrink-0 px-3 py-2"
                  : "shrink-0 p-2.5 gap-2"
            }`}
            style={
              hasValidResult && !showCollapsedInputBar
                ? {
                    height: `${Math.round(activeInputRatio * 100)}%`,
                    minHeight: "156px",
                  }
                : undefined
            }
          >
            {/* Input Area Header / Compact Summary Bar */}
            <div className="flex items-center flex-wrap justify-between gap-2 px-0.5 shrink-0">
              <div className="flex items-center flex-wrap gap-2 min-w-0">
                <span
                  className="text-fs-label font-semibold"
                  style={{ color: "var(--text-primary)" }}
                >
                  JSON 输入区
                </span>

                {showCollapsedInputBar ? (
                  <span
                    className="inline-flex items-center gap-1.5 text-fs-caption px-2.5 py-0.5 rounded-full"
                    style={{
                      background: "var(--control-bg)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{
                        background: fallbackPlainText
                          ? "var(--status-warn-text)"
                          : "var(--status-success-text)",
                      }}
                    />
                    <span className="font-mono-code">
                      左侧 {leftLineCount} 行 ↔ 右侧 {rightLineCount} 行
                    </span>
                  </span>
                ) : (
                  <output
                    role="status"
                    aria-live="polite"
                    className="text-fs-caption"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    {inputGuideText}
                  </output>
                )}
              </div>

              {/* Co-located Input Actions (UX-002, UX-004, UX-009) */}
              <div className="flex items-center flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={handleLoadSample}
                  className="glass-btn !min-h-7 !px-2.5 !text-fs-sub"
                  title="载入示例 JSON 对比"
                >
                  <FileCode2 size={13} />
                  <span>示例</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleFormatBoth()}
                  disabled={!leftInput.trim() && !rightInput.trim()}
                  className="glass-btn !min-h-7 !px-2.5 !text-fs-sub"
                  title={formatBothTitle}
                  aria-label="各自格式化"
                >
                  <Wand2 size={13} />
                  <span>各自格式化</span>
                </button>

                <button
                  type="button"
                  onClick={handleSwap}
                  disabled={!leftInput && !rightInput}
                  className="glass-btn !min-h-7 !px-2.5 !text-fs-sub"
                  title="左右互换"
                  aria-label="左右互换"
                >
                  <ArrowLeftRight size={13} />
                  <span>互换</span>
                </button>

                <button
                  type="button"
                  onClick={handleClear}
                  disabled={!leftInput && !rightInput}
                  className="glass-btn !min-h-7 !px-2.5 !text-fs-sub"
                  title="清空左右两侧输入（支持撤销）"
                >
                  <Trash2 size={13} />
                  <span>清空</span>
                </button>

                {hasValidResult && (
                  <button
                    type="button"
                    aria-expanded={!showCollapsedInputBar}
                    onClick={() => {
                      if (showCollapsedInputBar) {
                        updatePrefs({ inputsCollapsed: false });
                      } else {
                        setIsTypingInInputs(false);
                        updatePrefs({ inputsCollapsed: true });
                      }
                    }}
                    className={`glass-btn !min-h-7 !px-2.5 !text-fs-sub ${
                      showCollapsedInputBar ? "glass-btn-active" : ""
                    }`}
                  >
                    {showCollapsedInputBar ? (
                      <>
                        <ChevronDown size={13} />
                        <span>展开编辑</span>
                      </>
                    ) : (
                      <>
                        <ChevronUp size={13} />
                        <span>收起输入区</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Dual Side-by-Side Input Editors */}
            {!showCollapsedInputBar && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 flex-1 min-h-0">
                {/* Left Editor Pane */}
                <div className="flex flex-col gap-1.5 min-h-0">
                  <div className="flex items-center justify-between px-1 shrink-0">
                    <span
                      className="text-fs-caption font-medium"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      原始 JSON (Left)
                    </span>
                    <div className="flex items-center gap-1.5">
                      {leftHasError && (
                        <span
                          className="text-fs-xs px-1.5 py-0.5 rounded-full font-medium"
                          style={{
                            background: "var(--status-error-bg)",
                            color: "var(--status-error-text)",
                          }}
                        >
                          语法错误
                        </span>
                      )}
                      {leftInput.trim() && (
                        <span
                          className="text-fs-sm font-mono-code"
                          style={{ color: "var(--text-tertiary)" }}
                        >
                          {leftLineCount} 行
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="glass-l3 flex-1 min-h-0 overflow-hidden">
                    <CodeEditor
                      value={leftInput}
                      onChange={(val) => {
                        setIsTypingInInputs(true);
                        setLeftInput(val);
                        setSideFormatErrors((prev) =>
                          prev.left ? { ...prev, left: undefined } : prev,
                        );
                        if (fallbackPlainText) setFallbackPlainText(false);
                      }}
                      onPaste={(val) => {
                        if (
                          prefs.autoCompareOnPaste &&
                          val.trim() &&
                          rightInput.trim()
                        ) {
                          setIsTypingInInputs(false);
                          void runDiff(val, rightInput);
                        }
                      }}
                      errorLine={leftErrorLine}
                      placeholder="粘贴或输入左侧原始 JSON (Left)…"
                    />
                  </div>
                </div>

                {/* Right Editor Pane */}
                <div className="flex flex-col gap-1.5 min-h-0">
                  <div className="flex items-center justify-between px-1 shrink-0">
                    <span
                      className="text-fs-caption font-medium"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      目标 JSON (Right)
                    </span>
                    <div className="flex items-center gap-1.5">
                      {rightHasError && (
                        <span
                          className="text-fs-xs px-1.5 py-0.5 rounded-full font-medium"
                          style={{
                            background: "var(--status-error-bg)",
                            color: "var(--status-error-text)",
                          }}
                        >
                          语法错误
                        </span>
                      )}
                      {rightInput.trim() && (
                        <span
                          className="text-fs-sm font-mono-code"
                          style={{ color: "var(--text-tertiary)" }}
                        >
                          {rightLineCount} 行
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="glass-l3 flex-1 min-h-0 overflow-hidden">
                    <CodeEditor
                      value={rightInput}
                      onChange={(val) => {
                        setIsTypingInInputs(true);
                        setRightInput(val);
                        setSideFormatErrors((prev) =>
                          prev.right ? { ...prev, right: undefined } : prev,
                        );
                        if (fallbackPlainText) setFallbackPlainText(false);
                      }}
                      onPaste={(val) => {
                        if (
                          prefs.autoCompareOnPaste &&
                          leftInput.trim() &&
                          val.trim()
                        ) {
                          setIsTypingInInputs(false);
                          void runDiff(leftInput, val);
                        }
                      }}
                      errorLine={rightErrorLine}
                      placeholder="粘贴或输入右侧目标 JSON (Right)…"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Integrated In-Place Error Strip with Plain-Text Diff Fallback (UX-005, BUG-007, BUG-011) */}
            {errorAlertText && (
              <div
                role="alert"
                aria-live="assertive"
                className="rounded-[11px] px-3 py-2 flex items-center flex-wrap gap-2 text-fs-sub shrink-0"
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
                <p className="m-0 flex-1 min-w-[200px] select-text">
                  {errorAlertText}
                </p>
                {!runtimeNotice && !fallbackPlainText && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsTypingInInputs(false);
                      setFallbackPlainText(true);
                      void runDiff(leftInput, rightInput, {
                        fallbackPlainText: true,
                      });
                    }}
                    className="glass-btn !min-h-7 !text-fs-sub"
                  >
                    <FileDiff size={13} />
                    <span>降级为纯文本 Git Diff</span>
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Draggable Splitter Handle (only when both expanded inputs & diff results are visible — UX-007) */}
          {hasValidResult && !showCollapsedInputBar && (
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label="拖拽调整输入区与结果区高度比例"
              title="上下拖拽调整输入区与结果区比例，双击恢复默认"
              onPointerDown={handleSplitterPointerDown}
              onDoubleClick={() =>
                updatePrefs({ inputHeightRatio: DEFAULT_INPUT_RATIO })
              }
              className="h-3.5 shrink-0 flex items-center justify-center cursor-row-resize group select-none"
            >
              <div
                className="w-12 h-1.5 rounded-full flex items-center justify-center transition-colors group-hover:w-16"
                style={{
                  background:
                    draggingRatio !== null
                      ? "var(--accent)"
                      : "var(--control-border)",
                }}
              >
                <GripHorizontal
                  size={12}
                  className="opacity-0 group-hover:opacity-70"
                  style={{ color: "var(--text-secondary)" }}
                />
              </div>
            </div>
          )}

          {/* Git-Style Diff Result Panel (rendered ONLY when comparison has produced results — UX-007) */}
          {hasValidResult && result && (
            <section
              className={`glass-l2 rounded-[16px] p-2.5 flex-1 min-h-0 flex flex-col gap-2 ${
                showCollapsedInputBar ? "mt-3" : ""
              }`}
            >
              {/* Diff Summary & Navigation Header (BUG-008: role="status" + aria-live) */}
              <div className="flex items-center flex-wrap justify-between gap-2 px-1 shrink-0">
                <div className="flex items-center flex-wrap gap-2">
                  <h2
                    className="m-0 text-fs-label font-semibold"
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
                        className="inline-flex items-center gap-1.5 text-fs-caption font-medium px-2.5 py-0.5 rounded-full"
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

                    {result.isIdentical && (
                      <span
                        className="inline-flex items-center gap-1.5 text-fs-caption font-medium px-2.5 py-0.5 rounded-full"
                        style={{
                          background: "var(--status-success-bg)",
                          border: "1px solid var(--status-success-border)",
                          color: "var(--status-success-text)",
                        }}
                      >
                        <CheckCircle2 size={13} aria-hidden="true" />
                        <span>
                          {result.ignoredOrderOrFormat &&
                          prefs.mode === "non_strict"
                            ? "两个 JSON 语义完全一致（已忽略 Key 顺序或空白格式差异）"
                            : "完全一致"}
                        </span>
                      </span>
                    )}

                    {!result.isIdentical && (
                      <span className="inline-flex items-center gap-1.5 text-fs-caption font-mono-code font-medium">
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
                        className="text-fs-sm px-2 py-0.5 rounded-full"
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

                {/* Copy Result, Explicit Fold Segmented Control (UX-010), & Hunk Jump Controls */}
                <div className="flex items-center flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyDiff()}
                    disabled={result.lines.length === 0}
                    className={`glass-btn !min-h-7 !text-fs-sub ${
                      copied ? "glass-btn-active" : ""
                    }`}
                    title="复制 Unified Diff 文本 (⌘⇧C)"
                  >
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copied ? "已复制" : "复制结果"}</span>
                  </button>

                  {/* Explicit Segmented Control for Fold vs Show All (UX-010, BUG-009) */}
                  <div
                    className="glass-segment"
                    role="radiogroup"
                    aria-label="未变更行显示方式"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={prefs.foldUnchanged}
                      data-active={prefs.foldUnchanged}
                      onClick={() => updatePrefs({ foldUnchanged: true })}
                      className="glass-segment-item !min-h-6 !px-2.5"
                      title="折叠连续未变更行（保留上下 3 行上下文）"
                    >
                      <FoldVertical size={12.5} />
                      <span>仅看差异</span>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={!prefs.foldUnchanged}
                      data-active={!prefs.foldUnchanged}
                      onClick={() => updatePrefs({ foldUnchanged: false })}
                      className="glass-segment-item !min-h-6 !px-2.5"
                      title="展开显示全部行"
                    >
                      <UnfoldVertical size={12.5} />
                      <span>显示全部</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={jumpPrevHunk}
                      disabled={hunkCount === 0}
                      className="glass-btn !min-h-7 !px-2 !text-fs-sub"
                      title="上一处差异 (Shift+F7)"
                      aria-label="上一处差异"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <span
                      className="text-fs-caption font-mono-code min-w-[44px] text-center"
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
                      className="glass-btn !min-h-7 !px-2 !text-fs-sub"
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
                  lines={result.lines}
                  layout={prefs.layout}
                  foldUnchanged={prefs.foldUnchanged}
                  contextLines={3}
                  activeHunkIndex={activeHunkIndex}
                  onHunkCountChange={setHunkCount}
                />
              </div>
            </section>
          )}
        </div>
      </div>

      <ActionToast notice={toast} onDismiss={dismissToast} />
    </div>
  );
}
