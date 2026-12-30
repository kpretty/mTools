import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDownAZ,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  FileCode2,
  Filter,
  HelpCircle,
  Minimize2,
  Sparkles,
  Trash2,
  Unlink2,
  Wand2,
  X,
} from "lucide-react";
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

/**
 * Normalize macOS smart curly quotes (`‘’“”`) back to ASCII quotes (`''""`)
 * so RFC 9535 bracket expressions like `$['key']` / `$["key"]` work reliably
 * in macOS WKWebView regardless of system Smart Quotes settings (BUG-001).
 */
function normalizeSmartQuotes(value: string): string {
  return value.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');
}

export default function JsonFormatterModule() {
  const [prefs, setPrefs] = useState<FormatterPrefs>(() =>
    loadToolPrefs<FormatterPrefs>(TOOL_ID, DEFAULT_PREFS),
  );
  const [input, setInput] = useState<string>("");
  const [mode, setMode] = useState<JsonFormatMode>("pretty");
  const [formattedOutput, setFormattedOutput] = useState<string>("");
  const [formatError, setFormatError] = useState<{
    message: string;
    line?: number;
    column?: number;
  } | null>(null);
  const [stats, setStats] = useState<{ bytes: number; lines: number } | null>(
    null,
  );

  // JSONPath state
  const [jsonPath, setJsonPath] = useState<string>("");
  const [queryOutput, setQueryOutput] = useState<string | null>(null);
  const [matchCount, setMatchCount] = useState<number | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [cheatsheetOpen, setCheatsheetOpen] = useState<boolean>(false);

  // UI feedback
  const [copied, setCopied] = useState(false);
  const [runtimeNotice, setRuntimeNotice] = useState<string | null>(null);

  const outputEditorRef = useRef<CodeEditorHandle | null>(null);
  const cheatsheetRef = useRef<HTMLDivElement | null>(null);
  const cheatsheetTriggerRef = useRef<HTMLButtonElement | null>(null);
  const formatSeqRef = useRef(0);
  const querySeqRef = useRef(0);

  const closeCheatsheet = useCallback(() => setCheatsheetOpen(false), []);
  useDismissiblePopover({
    open: cheatsheetOpen,
    onClose: closeCheatsheet,
    containerRef: cheatsheetRef,
    triggerRef: cheatsheetTriggerRef,
  });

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
    ) => {
      const targetMode = opts?.mode ?? mode;
      const targetIndent = opts?.indent ?? prefs.indent;
      const targetSortKeys = opts?.sortKeys ?? prefs.sortKeys;
      const targetUnescape = opts?.unescape ?? false;

      if (!rawText.trim()) {
        setFormattedOutput("");
        setFormatError(null);
        setStats(null);
        setRuntimeNotice(null);
        return;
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
        if (seq !== formatSeqRef.current) return;

        setRuntimeNotice(null);
        if (resp.ok && resp.output !== undefined) {
          setFormattedOutput(resp.output);
          setFormatError(null);
          setStats(resp.stats ?? null);
          if (opts?.syncInput) {
            setInput(resp.output);
          }
        } else {
          // Never clear user input on invalid JSON
          setFormattedOutput("");
          setStats(null);
          setFormatError(resp.error ?? { message: "无效的 JSON 格式" });
        }
      } catch (err) {
        if (seq !== formatSeqRef.current) return;
        setRuntimeNotice(err instanceof Error ? err.message : String(err));
      }
    },
    [mode, prefs.indent, prefs.sortKeys],
  );

  // Re-run formatting reactively when input, mode, indent, or sortKeys changes
  useEffect(() => {
    if (!input.trim()) {
      setFormattedOutput("");
      setFormatError(null);
      setStats(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void runFormat(input);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [input, mode, prefs.indent, prefs.sortKeys, runFormat]);

  // Execute JSONPath query with 150ms debounce when expression is non-empty
  useEffect(() => {
    const trimmed = jsonPath.trim();
    if (!trimmed || !input.trim() || formatError) {
      setQueryOutput(null);
      setMatchCount(null);
      setQueryError(null);
      return;
    }

    const seq = ++querySeqRef.current;
    const timer = window.setTimeout(async () => {
      try {
        const resp = await callJsonPathQuery({
          input: formattedOutput || input,
          expression: trimmed,
          indent: prefs.indent,
          unwrapSingle: prefs.unwrapSingle,
        });
        if (seq !== querySeqRef.current) return;

        if (resp.ok) {
          setQueryOutput(resp.output ?? "[]");
          setMatchCount(resp.matchCount);
          setQueryError(null);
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
    }, 150);

    return () => window.clearTimeout(timer);
  }, [
    jsonPath,
    input,
    formattedOutput,
    formatError,
    prefs.indent,
    prefs.unwrapSingle,
  ]);

  const activeOutputText =
    jsonPath.trim() && queryOutput !== null ? queryOutput : formattedOutput;

  const handleCopyOutput = useCallback(async () => {
    if (!activeOutputText) return;
    try {
      await navigator.clipboard.writeText(activeOutputText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard denial
    }
  }, [activeOutputText]);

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

  const handleSelectIndent = (nextIndent: JsonIndent) => {
    updatePrefs({ indent: nextIndent });
    // Switching indent while minified switches back to pretty mode so output reflows immediately (BUG-005)
    if (mode === "minify") {
      setMode("pretty");
      void runFormat(input, { mode: "pretty", indent: nextIndent });
    }
  };

  const handlePretty = () => {
    setMode("pretty");
    void runFormat(input, { mode: "pretty", syncInput: true });
  };

  const handleMinify = () => {
    setMode("minify");
    void runFormat(input, { mode: "minify" });
  };

  const handleUnescape = () => {
    setMode("pretty");
    void runFormat(input, {
      mode: "pretty",
      unescape: true,
      syncInput: true,
    });
  };

  const handleLoadSample = () => {
    setInput(RAW_SAMPLE_JSON);
    setMode("pretty");
    void runFormat(RAW_SAMPLE_JSON, { mode: "pretty", syncInput: true });
  };

  const handleClear = () => {
    setInput("");
    setFormattedOutput("");
    setFormatError(null);
    setStats(null);
    setJsonPath("");
    setQueryOutput(null);
    setMatchCount(null);
    setQueryError(null);
  };

  const handleJsonPathChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const normalized = normalizeSmartQuotes(raw);
    setJsonPath(normalized);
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

  return (
    <div className="h-full w-full flex flex-col gap-3 p-3.5 overflow-hidden">
      {/* Top Action Toolbar */}
      <div className="glass-l2 rounded-[14px] px-3 py-2 flex items-center flex-wrap gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handlePretty}
            aria-pressed={mode === "pretty"}
            className={`glass-btn ${
              mode === "pretty" ? "glass-btn-primary" : ""
            }`}
            title="格式化美化 JSON"
          >
            <Wand2 size={13.5} />
            <span>格式化</span>
          </button>

          <button
            type="button"
            onClick={handleMinify}
            aria-pressed={mode === "minify"}
            className={`glass-btn ${
              mode === "minify" ? "glass-btn-active" : ""
            }`}
            title="压缩为单行紧凑 JSON"
          >
            <Minimize2 size={13.5} />
            <span>压缩</span>
          </button>

          <button
            type="button"
            onClick={handleUnescape}
            className="glass-btn"
            title='去除外层引号与转义符，如 "{\"a\":1}" → {"a": 1}'
          >
            <Unlink2 size={13.5} />
            <span>反转义</span>
          </button>
        </div>

        <div
          className="h-4 w-px mx-0.5 hidden sm:block"
          style={{ background: "var(--control-border)" }}
        />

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

        {/* Toggle Switches */}
        <button
          type="button"
          aria-pressed={prefs.sortKeys}
          onClick={() => updatePrefs({ sortKeys: !prefs.sortKeys })}
          className={`glass-btn ${prefs.sortKeys ? "glass-btn-active" : ""}`}
          title="开启后递归按字母顺序排列对象 Key"
        >
          <ArrowDownAZ size={13.5} />
          <span>按 Key 排序</span>
        </button>

        <button
          type="button"
          aria-pressed={prefs.autoFormatOnPaste}
          onClick={() =>
            updatePrefs({ autoFormatOnPaste: !prefs.autoFormatOnPaste })
          }
          className={`glass-btn ${
            prefs.autoFormatOnPaste ? "glass-btn-active" : ""
          }`}
          title="粘贴 JSON 后自动格式化美化"
        >
          <Sparkles size={13.5} />
          <span>粘贴自动格式化</span>
        </button>

        <div className="flex-1" />

        {/* Utility Buttons */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => outputEditorRef.current?.unfoldAll()}
            className="glass-btn"
            title="展开全部折叠节点"
            aria-label="展开全部折叠节点"
          >
            <ChevronsUpDown size={13.5} />
            <span className="hidden lg:inline">展开全部</span>
          </button>

          <button
            type="button"
            onClick={() => outputEditorRef.current?.foldAll()}
            className="glass-btn"
            title="折叠全部节点"
            aria-label="折叠全部节点"
          >
            <ChevronsDownUp size={13.5} />
            <span className="hidden lg:inline">折叠全部</span>
          </button>

          <button
            type="button"
            onClick={handleLoadSample}
            className="glass-btn"
            title="载入包含 19 位长整型 ID 与嵌套数组的示例数据"
          >
            <FileCode2 size={13.5} />
            <span>示例</span>
          </button>

          <button
            type="button"
            onClick={handleCopyOutput}
            disabled={!activeOutputText}
            className="glass-btn"
            title="复制当前输出结果 (⌘⇧C)"
          >
            {copied ? <Check size={13.5} /> : <Copy size={13.5} />}
            <span>{copied ? "已复制" : "复制结果"}</span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            disabled={!input && !jsonPath}
            className="glass-btn"
            title="清空输入与筛选"
            aria-label="清空输入与筛选"
          >
            <Trash2 size={13.5} />
          </button>
        </div>
      </div>

      {/* Diagnostic Error Banner (BUG-011: role="alert" + flat readable text) */}
      {formatErrorText && (
        <div
          role="alert"
          aria-live="assertive"
          className="rounded-[12px] px-3.5 py-2 flex items-center gap-2.5 text-[12.5px] shrink-0"
          style={{
            background: "var(--status-error-bg)",
            border: "1px solid var(--status-error-border)",
            color: "var(--status-error-text)",
          }}
        >
          <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
          <p className="m-0 flex-1 select-text">{formatErrorText}</p>
        </div>
      )}

      {/* Split Workspace: Left Input Editor + Right Output & JSONPath Filter */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Left Pane: Editable JSON Input */}
        <section className="glass-l2 rounded-[16px] p-2.5 flex flex-col gap-2 min-h-0">
          <div className="flex items-center justify-between px-1 shrink-0">
            <div className="flex items-center gap-2">
              <span
                className="text-[12.5px] font-semibold"
                style={{ color: "var(--text-primary)" }}
              >
                输入 JSON
              </span>
              <span
                className="text-[11px]"
                style={{ color: "var(--text-tertiary)" }}
              >
                {prefs.autoFormatOnPaste
                  ? "粘贴后自动格式化，精准保留高精度数值"
                  : "手动编辑模式（右侧实时预览）"}
              </span>
            </div>
            {input && !formatError && (
              <span
                role="status"
                className="text-[11px] px-2 py-0.5 rounded-full font-medium"
                style={{
                  background: "var(--status-success-bg)",
                  color: "var(--status-success-text)",
                }}
              >
                语法有效
              </span>
            )}
          </div>

          <div className="glass-l3 flex-1 min-h-0 overflow-hidden">
            <CodeEditor
              value={input}
              onChange={setInput}
              onPaste={handlePaste}
              errorLine={formatError?.line ?? null}
              placeholder="在此粘贴或输入任意 JSON 字符串（支持压缩单行、转义字符串或 19 位雪花 ID）…"
            />
          </div>
        </section>

        {/* Right Pane: JSONPath Filter Bar + Formatted / Filtered Output */}
        <section className="glass-l2 rounded-[16px] p-2.5 flex flex-col gap-2 min-h-0 relative">
          {/* JSONPath Input Bar */}
          <div className="flex flex-col gap-1.5 shrink-0">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 flex items-center">
                <Filter
                  size={13.5}
                  aria-hidden="true"
                  className="absolute left-3 pointer-events-none"
                  style={{ color: "var(--text-tertiary)" }}
                />
                <input
                  value={jsonPath}
                  onChange={handleJsonPathChange}
                  aria-label="JSONPath 筛选表达式"
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="输入 JSONPath 筛选，例如 $.store.book[*].author"
                  className="glass-input font-mono-code w-full !pl-8 !pr-7 !text-[12.5px]"
                />
                {jsonPath && (
                  <button
                    type="button"
                    onClick={() => setJsonPath("")}
                    title="清空 JSONPath"
                    aria-label="清空 JSONPath"
                    className="absolute right-2 w-5 h-5 rounded-full flex items-center justify-center border-none bg-transparent cursor-pointer"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    <X size={12.5} />
                  </button>
                )}
              </div>

              <button
                type="button"
                aria-pressed={prefs.unwrapSingle}
                onClick={() =>
                  updatePrefs({ unwrapSingle: !prefs.unwrapSingle })
                }
                className={`glass-btn !h-8 !text-[12px] ${
                  prefs.unwrapSingle ? "glass-btn-active" : ""
                }`}
                title="仅命中 1 项结果时直接输出该值，不包裹为单元素数组"
              >
                单条解包
              </button>

              <button
                ref={cheatsheetTriggerRef}
                type="button"
                onClick={() => setCheatsheetOpen((open) => !open)}
                aria-label="常用 JSONPath 语法示例"
                aria-expanded={cheatsheetOpen}
                aria-haspopup="dialog"
                className={`glass-btn !h-8 !w-8 !px-0 ${
                  cheatsheetOpen ? "glass-btn-active" : ""
                }`}
                title="常用 JSONPath 语法示例"
              >
                <HelpCircle size={14.5} />
              </button>
            </div>

            {/* Match Status Row or Inline JSONPath Error */}
            <div className="flex items-center justify-between px-1 min-h-[20px]">
              <div className="flex items-center gap-2">
                <span
                  className="text-[12px] font-semibold"
                  style={{ color: "var(--text-primary)" }}
                >
                  {jsonPath.trim() ? "JSONPath 筛选结果" : "格式化输出"}
                </span>

                {jsonPath.trim() && matchCount !== null && !queryError && (
                  <output
                    role="status"
                    aria-live="polite"
                    className="text-[11px] font-medium px-2 py-0.5 rounded-full"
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
                )}
              </div>

              {stats && !jsonPath.trim() && (
                <span
                  className="text-[11px] font-mono-code"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  {stats.lines} 行 · {stats.bytes.toLocaleString()} B
                </span>
              )}
            </div>

            {queryError && (
              <div
                role="alert"
                aria-live="polite"
                className="rounded-[9px] px-2.5 py-1.5 text-[11.5px] flex items-center gap-1.5"
                style={{
                  background: "var(--status-error-bg)",
                  border: "1px solid var(--status-error-border)",
                  color: "var(--status-error-text)",
                }}
              >
                <AlertCircle size={13} className="shrink-0" aria-hidden="true" />
                <p className="m-0 truncate select-text">{queryError}</p>
              </div>
            )}
          </div>

          {/* Floating Liquid Glass JSONPath Cheatsheet Popover (BUG-014: outside click & Esc) */}
          {cheatsheetOpen && (
            <div
              ref={cheatsheetRef}
              role="dialog"
              aria-label="常用 JSONPath 语法速查"
              className="glass-l2 absolute right-3 top-12 z-30 w-[360px] max-w-[calc(100%-24px)] rounded-[14px] p-3 flex flex-col gap-2"
            >
              <div className="flex items-center justify-between">
                <span
                  className="text-[12.5px] font-semibold"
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
                        handleLoadSample();
                      }
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-[9px] border border-transparent cursor-pointer bg-transparent hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <code
                        className="font-mono-code text-[12px] font-medium truncate"
                        style={{ color: "var(--accent)" }}
                      >
                        {item.expression}
                      </code>
                      <span
                        className="text-[11px] shrink-0"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        {item.label}
                      </span>
                    </div>
                    <div
                      className="text-[11px] mt-0.5"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      {item.detail}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Output CodeMirror View (L3 high-readability frosted surface) */}
          <div className="glass-l3 flex-1 min-h-0 overflow-hidden">
            <CodeEditor
              ref={outputEditorRef}
              value={activeOutputText}
              readOnly
              placeholder="格式化或 JSONPath 筛选结果将实时展示在此处…"
            />
          </div>
        </section>
      </div>
    </div>
  );
}
