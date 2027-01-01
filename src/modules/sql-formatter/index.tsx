import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ALargeSmall,
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  FileCode2,
  Minimize2,
  Trash2,
  Wand2,
} from "lucide-react";
import { ActionToast, type ToastNotice } from "@/components/ActionToast";
import { loadToolPrefs, saveToolPrefs } from "@/core/storage";
import { useIsToolActive } from "@/core/tool-context";
import {
  callSqlFormat,
  callSqlListTemplates,
  callSqlMinify,
  callSqlToggleKeywordCase,
  callSqlValidate,
  type SqlDialect,
  type SqlKeywordCase,
  type SqlSyntaxError,
  type SqlTemplateInfo,
} from "./api";
import { FindReplaceBar } from "./FindReplaceBar";
import { SAMPLE_WAREHOUSE_SQL } from "./samples";
import { SqlEditor, type SqlEditorHandle } from "./SqlEditor";
import { computeFindMatches } from "./sqlSyntax";

const TOOL_ID = "sql-formatter";

const DIALECT_OPTIONS: ReadonlyArray<{ id: SqlDialect; label: string }> = [
  { id: "standard", label: "通用 SQL" },
  { id: "spark", label: "Spark SQL" },
  { id: "hive", label: "Hive SQL" },
  { id: "impala", label: "Impala SQL" },
];

const FALLBACK_TEMPLATES: SqlTemplateInfo[] = [
  {
    id: "default",
    name: "默认模板",
    description: "≤3字段同行 / WHERE≤2条件同行 / AS 制表符对齐 / 子查询缩进 / 语句间空行",
    isDefault: true,
  },
];

interface SqlFormatterPrefs extends Record<string, unknown> {
  dialect: SqlDialect;
  templateId: string;
  keywordCase: Exclude<SqlKeywordCase, "preserve">;
  caseSensitiveSearch: boolean;
}

const DEFAULT_PREFS: SqlFormatterPrefs = {
  dialect: "standard",
  templateId: "default",
  keywordCase: "upper",
  caseSensitiveSearch: false,
};

function formatByteSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes.toLocaleString()} 字节`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  return `${(kb / 1024).toFixed(2)} MB`;
}

export default function SqlFormatterModule() {
  const isToolActive = useIsToolActive();
  const [prefs, setPrefs] = useState<SqlFormatterPrefs>(() =>
    loadToolPrefs<SqlFormatterPrefs>(TOOL_ID, DEFAULT_PREFS),
  );
  const [templates, setTemplates] = useState<SqlTemplateInfo[]>(FALLBACK_TEMPLATES);
  const [sql, setSql] = useState<string>("");
  const [syntaxErrors, setSyntaxErrors] = useState<SqlSyntaxError[]>([]);
  const [hasValidated, setHasValidated] = useState<boolean>(false);
  const [runtimeNotice, setRuntimeNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [toast, setToast] = useState<ToastNotice | null>(null);

  // Always-visible Find & Replace state (PRD §3.7)
  const [findQuery, setFindQuery] = useState<string>("");
  const [replaceText, setReplaceText] = useState<string>("");
  const [activeMatchIndex, setActiveMatchIndex] = useState<number>(0);

  const editorRef = useRef<SqlEditorHandle | null>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const pendingSearchOffsetRef = useRef<number | null>(null);
  const validateSeqRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);

  const updatePrefs = useCallback((patch: Partial<SqlFormatterPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveToolPrefs(TOOL_ID, next);
      return next;
    });
  }, []);

  const showToast = useCallback(
    (
      notice: Omit<ToastNotice, "id">,
      durationMs: number = notice.onAction ? 8000 : 2800,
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

  // Load registered formatting templates from Rust backend
  useEffect(() => {
    let active = true;
    callSqlListTemplates()
      .then((list) => {
        if (active && list.length > 0) {
          setTemplates(list);
        }
      })
      .catch(() => {
        // Fallback template remains usable in browser preview mode
      });
    return () => {
      active = false;
    };
  }, []);

  // Fast syntax validation via Rust backend
  const runValidate = useCallback(
    async (text: string, dialectOverride?: SqlDialect) => {
      if (!text.trim()) {
        validateSeqRef.current += 1;
        setSyntaxErrors([]);
        setHasValidated(false);
        setRuntimeNotice(null);
        return;
      }

      const seq = ++validateSeqRef.current;
      try {
        const resp = await callSqlValidate({
          input: text,
          dialect: dialectOverride ?? prefs.dialect,
        });
        if (seq !== validateSeqRef.current) return;
        setRuntimeNotice(null);
        setHasValidated(true);
        setSyntaxErrors(resp.valid ? [] : resp.errors);
      } catch (err) {
        if (seq !== validateSeqRef.current) return;
        setRuntimeNotice(err instanceof Error ? err.message : String(err));
      }
    },
    [prefs.dialect],
  );

  // Paste immediately triggers fast syntax check (PRD §3.4) without clearing text
  const handlePaste = useCallback(
    (pastedFullText: string) => {
      void runValidate(pastedFullText);
    },
    [runValidate],
  );

  // Debounced live re-validation while editing so fixing an error immediately clears highlights
  useEffect(() => {
    if (!sql.trim()) {
      setSyntaxErrors([]);
      setHasValidated(false);
      return;
    }
    const timer = window.setTimeout(() => {
      void runValidate(sql);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [sql, prefs.dialect, runValidate]);

  // Compute live Find & Replace matches
  const findMatches = useMemo(
    () => computeFindMatches(sql, findQuery, prefs.caseSensitiveSearch),
    [sql, findQuery, prefs.caseSensitiveSearch],
  );

  // Keep activeMatchIndex valid and advance cleanly after single replace
  useEffect(() => {
    if (findMatches.length === 0) {
      pendingSearchOffsetRef.current = null;
      setActiveMatchIndex(0);
      return;
    }
    if (pendingSearchOffsetRef.current !== null) {
      const minOffset = pendingSearchOffsetRef.current;
      pendingSearchOffsetRef.current = null;
      const nextIdx = findMatches.findIndex((m) => m.from >= minOffset);
      const resolved = nextIdx === -1 ? 0 : nextIdx;
      setActiveMatchIndex(resolved);
      const target = findMatches[resolved];
      if (target) {
        editorRef.current?.scrollToRange(target.from, target.to);
      }
      return;
    }
    if (activeMatchIndex >= findMatches.length) {
      setActiveMatchIndex(0);
    }
  }, [findMatches, activeMatchIndex]);

  // Auto-scroll to first match when search query or case sensitivity changes
  useEffect(() => {
    if (!findQuery || findMatches.length === 0) return;
    const first = findMatches[0];
    if (first) {
      editorRef.current?.scrollToRange(first.from, first.to);
    }
    // Only auto-scroll on query/caseSensitive change, not on every document keystroke
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findQuery, prefs.caseSensitiveSearch]);

  const jumpToMatch = useCallback(
    (nextIndex: number) => {
      if (findMatches.length === 0) return;
      const wrapped =
        ((nextIndex % findMatches.length) + findMatches.length) %
        findMatches.length;
      setActiveMatchIndex(wrapped);
      const target = findMatches[wrapped];
      if (target) {
        editorRef.current?.scrollToRange(target.from, target.to);
      }
    },
    [findMatches],
  );

  const handleFindQueryChange = useCallback((next: string) => {
    setFindQuery(next);
    setActiveMatchIndex(0);
  }, []);

  const handleNextMatch = useCallback(() => {
    jumpToMatch(activeMatchIndex + 1);
  }, [activeMatchIndex, jumpToMatch]);

  const handlePrevMatch = useCallback(() => {
    jumpToMatch(activeMatchIndex - 1);
  }, [activeMatchIndex, jumpToMatch]);

  const handleReplaceCurrent = useCallback(() => {
    if (findMatches.length === 0) return;
    const idx = Math.min(activeMatchIndex, findMatches.length - 1);
    const target = findMatches[idx];
    if (!target) return;
    pendingSearchOffsetRef.current = target.from + replaceText.length;
    editorRef.current?.replaceRanges(
      { from: target.from, to: target.to, insert: replaceText },
      { from: target.from, to: target.from + replaceText.length },
    );
  }, [findMatches, activeMatchIndex, replaceText]);

  const handleReplaceAll = useCallback(() => {
    if (findMatches.length === 0) return;
    const count = findMatches.length;
    const changes = findMatches.map((m) => ({
      from: m.from,
      to: m.to,
      insert: replaceText,
    }));
    editorRef.current?.replaceRanges(changes);
    showToast({
      tone: "success",
      message: `已替换全部 ${count} 处匹配项（按 ⌘Z 可一键撤销）`,
    });
  }, [findMatches, replaceText, showToast]);

  // Format / Beautify in-place (PRD §3.2)
  const handleFormat = useCallback(async () => {
    if (!sql.trim()) {
      showToast({ tone: "info", message: "编辑器为空，请先输入或粘贴 SQL" });
      return;
    }
    try {
      const resp = await callSqlFormat({
        input: sql,
        dialect: prefs.dialect,
        templateId: prefs.templateId,
        keywordCase: prefs.keywordCase,
      });
      setRuntimeNotice(null);
      if (resp.ok && resp.output !== undefined) {
        editorRef.current?.replaceDocument(resp.output, { focus: true });
        void runValidate(resp.output);
        if (resp.warning) {
          showToast({ tone: "info", message: resp.warning });
        }
      } else {
        showToast({
          tone: "error",
          message: resp.error ?? "SQL 格式化失败",
        });
      }
    } catch (err) {
      setRuntimeNotice(err instanceof Error ? err.message : String(err));
    }
  }, [sql, prefs.dialect, prefs.templateId, prefs.keywordCase, runValidate, showToast]);

  // One-click Minify in-place (PRD §3.3)
  const handleMinify = useCallback(async () => {
    if (!sql.trim()) {
      showToast({ tone: "info", message: "编辑器为空，请先输入或粘贴 SQL" });
      return;
    }
    try {
      const resp = await callSqlMinify({
        input: sql,
        dialect: prefs.dialect,
      });
      setRuntimeNotice(null);
      if (resp.ok && resp.output !== undefined) {
        editorRef.current?.replaceDocument(resp.output, { focus: true });
        if (resp.warning) {
          showToast({ tone: "info", message: resp.warning }, 5000);
        } else {
          showToast({ tone: "success", message: "已压缩为单行 SQL（按 ⌘Z 可撤销）" });
        }
      } else {
        showToast({
          tone: "error",
          message: resp.error ?? "SQL 压缩失败",
        });
      }
    } catch (err) {
      setRuntimeNotice(err instanceof Error ? err.message : String(err));
    }
  }, [sql, prefs.dialect, showToast]);

  // Keyword-only case toggle in-place (PRD §3.5)
  const handleToggleKeywordCase = useCallback(async () => {
    if (!sql.trim()) {
      showToast({ tone: "info", message: "编辑器为空，请先输入或粘贴 SQL" });
      return;
    }
    try {
      const resp = await callSqlToggleKeywordCase({
        input: sql,
        dialect: prefs.dialect,
        action: "toggle",
      });
      setRuntimeNotice(null);
      if (resp.ok && resp.output !== undefined) {
        editorRef.current?.replaceDocument(resp.output, { focus: true });
        if (resp.appliedCase) {
          updatePrefs({ keywordCase: resp.appliedCase });
        }
        const label = resp.appliedCase === "lower" ? "小写" : "大写";
        showToast({
          tone: "success",
          message:
            resp.changedCount > 0
              ? `已将 ${resp.changedCount} 个 SQL 关键词切换为${label}`
              : `SQL 关键词已全部为${label}`,
        });
      } else {
        showToast({
          tone: "error",
          message: resp.error ?? "关键词大小写切换失败",
        });
      }
    } catch (err) {
      setRuntimeNotice(err instanceof Error ? err.message : String(err));
    }
  }, [sql, prefs.dialect, updatePrefs, showToast]);

  // One-click Copy (PRD §3.9)
  const handleCopy = useCallback(async () => {
    if (!sql) {
      showToast({ tone: "info", message: "当前没有可复制的 SQL 内容" });
      return;
    }
    try {
      await navigator.clipboard.writeText(sql);
      setCopied(true);
      showToast({ tone: "success", message: "已复制完整 SQL 到剪贴板" });
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      showToast({ tone: "error", message: "无法访问系统剪贴板" });
    }
  }, [sql, showToast]);

  // Clear editor & syntax error state (PRD §3.9)
  const handleClear = useCallback(() => {
    if (!sql && syntaxErrors.length === 0) return;
    const prevSql = sql;
    editorRef.current?.replaceDocument("", { focus: true });
    setSql("");
    setSyntaxErrors([]);
    setHasValidated(false);
    setRuntimeNotice(null);

    if (prevSql.trim()) {
      showToast({
        tone: "info",
        message: "已清空 SQL 编辑器",
        actionLabel: "撤销",
        onAction: () => {
          editorRef.current?.replaceDocument(prevSql);
        },
      });
    }
  }, [sql, syntaxErrors.length, showToast]);

  // Load curated SQL sample (with restore toast if overwriting user content)
  const handleLoadSample = useCallback(() => {
    const prevSql = sql;
    const hadContent = Boolean(prevSql.trim());
    editorRef.current?.replaceDocument(SAMPLE_WAREHOUSE_SQL);
    void runValidate(SAMPLE_WAREHOUSE_SQL);

    if (hadContent) {
      showToast({
        tone: "info",
        message: "已载入数仓 SQL 示例",
        actionLabel: "恢复原内容",
        onAction: () => {
          editorRef.current?.replaceDocument(prevSql);
        },
      });
    }
  }, [sql, runValidate, showToast]);

  // Listen for Shell Cmd/Ctrl + Shift + C copy shortcut (BUG-012 parity)
  useEffect(() => {
    const onShortcutCopy = (e: Event) => {
      const custom = e as CustomEvent<{ toolId: string }>;
      if (custom.detail?.toolId === TOOL_ID) {
        void handleCopy();
      }
    };
    window.addEventListener("mtools:copy-result", onShortcutCopy);
    return () =>
      window.removeEventListener("mtools:copy-result", onShortcutCopy);
  }, [handleCopy]);

  // Module-scoped keyboard shortcuts (PRD §2, §3.7; scoped via useIsToolActive per BUG-013)
  useEffect(() => {
    if (!isToolActive) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;

      const key = e.key.toLowerCase();

      // Cmd + Option + F (macOS Replace) or Cmd/Ctrl + H (Replace)
      if ((key === "f" && e.altKey) || (key === "h" && !e.shiftKey && !e.altKey)) {
        e.preventDefault();
        replaceInputRef.current?.focus();
        replaceInputRef.current?.select();
        return;
      }

      // Cmd/Ctrl + F (Find)
      if (key === "f" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        findInputRef.current?.focus();
        findInputRef.current?.select();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isToolActive]);

  const primaryError = syntaxErrors[0] ?? null;
  const lineCount = sql ? sql.split("\n").length : 0;
  const byteLength = useMemo(() => new TextEncoder().encode(sql).length, [sql]);
  const activeTemplate =
    templates.find((t) => t.id === prefs.templateId) ?? templates[0];

  return (
    <div className="h-full w-full flex flex-col overflow-y-auto p-3.5">
      <div className="flex-1 min-h-0 w-full max-w-[1600px] mx-auto flex flex-col gap-3">
        {/* Top Core Toolbar (PRD §2.1) */}
        <div className="glass-l2 rounded-[14px] px-3 py-2 flex items-center flex-wrap justify-between gap-2 shrink-0 relative z-20">
          <div className="flex items-center flex-wrap gap-2">
            {/* SQL Dialect Selector */}
            <div className="flex items-center gap-1.5">
              <label
                htmlFor="sql-dialect-select"
                className="text-fs-caption font-medium shrink-0"
                style={{ color: "var(--text-secondary)" }}
              >
                方言
              </label>
              <select
                id="sql-dialect-select"
                aria-label="选择 SQL 方言"
                value={prefs.dialect}
                onChange={(e) => {
                  const nextDialect = e.target.value as SqlDialect;
                  updatePrefs({ dialect: nextDialect });
                  if (sql.trim()) {
                    void runValidate(sql, nextDialect);
                  }
                }}
                className="glass-input !min-h-7.5 !px-2.5 !text-fs-label cursor-pointer"
              >
                {DIALECT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Formatting Template Selector (extensible multi-template slot) */}
            <div className="flex items-center gap-1.5">
              <label
                htmlFor="sql-template-select"
                className="text-fs-caption font-medium shrink-0"
                style={{ color: "var(--text-secondary)" }}
              >
                模板
              </label>
              <select
                id="sql-template-select"
                aria-label="选择格式化模板"
                title={activeTemplate?.description}
                value={prefs.templateId}
                onChange={(e) => updatePrefs({ templateId: e.target.value })}
                className="glass-input !min-h-7.5 !px-2.5 !text-fs-label cursor-pointer"
              >
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                  </option>
                ))}
              </select>
            </div>

            <div
              aria-hidden="true"
              className="hidden sm:block w-px h-5"
              style={{ background: "var(--glass-l3-border)" }}
            />

            {/* Primary Action: Format / Beautify */}
            <button
              type="button"
              onClick={() => void handleFormat()}
              className="glass-btn glass-btn-primary"
              title="按当前模板原地美化 SQL（支持 ⌘Z 撤销）"
            >
              <Wand2 size={13.5} />
              <span>格式化 / 美化</span>
            </button>

            {/* One-Click Minify */}
            <button
              type="button"
              onClick={() => void handleMinify()}
              className="glass-btn"
              title="原地压缩为单行紧凑 SQL（支持 ⌘Z 撤销）"
            >
              <Minimize2 size={13.5} />
              <span>压缩</span>
            </button>

            {/* Keyword-Only Case Toggle (BUG-018: fixed direction-agnostic label matching PRD §2.1) */}
            <button
              type="button"
              onClick={() => void handleToggleKeywordCase()}
              className="glass-btn"
              title="在 SQL 关键词大写 / 小写之间切换，保护表名、字段名、别名与字符串原样"
            >
              <ALargeSmall size={14} />
              <span>关键词大小写切换</span>
            </button>

            <div
              aria-hidden="true"
              className="hidden sm:block w-px h-5"
              style={{ background: "var(--glass-l3-border)" }}
            />

            {/* One-Click Copy */}
            <button
              type="button"
              onClick={() => void handleCopy()}
              className={`glass-btn ${copied ? "glass-btn-active" : ""}`}
              title="复制完整 SQL 到剪贴板 (⌘⇧C)"
            >
              {copied ? <Check size={13.5} /> : <Copy size={13.5} />}
              <span>{copied ? "已复制" : "一键复制"}</span>
            </button>

            {/* Clear */}
            <button
              type="button"
              onClick={handleClear}
              disabled={!sql && syntaxErrors.length === 0}
              className="glass-btn"
              title="清空编辑器内容与校验状态"
            >
              <Trash2 size={13.5} />
              <span>清空</span>
            </button>

            {/* Load Sample */}
            <button
              type="button"
              onClick={handleLoadSample}
              className="glass-btn"
              title="载入 Spark / Hive / Impala 示例 SQL"
            >
              <FileCode2 size={13.5} />
              <span>示例</span>
            </button>
          </div>

          {/* Syntax Validation Status Area (PRD §2.1 & §3.4) */}
          <div className="flex items-center gap-2 shrink-0">
            {primaryError ? (
              <button
                type="button"
                role="status"
                aria-live="polite"
                onClick={() => editorRef.current?.scrollToLine(primaryError.line)}
                title="点击定位到错误行"
                className="inline-flex items-center gap-1.5 text-fs-caption font-medium px-2.5 py-1 rounded-full cursor-pointer border"
                style={{
                  background: "var(--status-error-bg)",
                  borderColor: "var(--status-error-border)",
                  color: "var(--status-error-text)",
                }}
              >
                <AlertCircle size={13} aria-hidden="true" />
                <span>
                  第 {primaryError.line} 行存在语法错误
                  {syntaxErrors.length > 1 ? `（共 ${syntaxErrors.length} 处）` : ""}
                </span>
              </button>
            ) : hasValidated && sql.trim() ? (
              <output
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1.5 text-fs-caption font-medium px-2.5 py-1 rounded-full border"
                style={{
                  background: "var(--status-success-bg)",
                  borderColor: "var(--status-success-border)",
                  color: "var(--status-success-text)",
                }}
              >
                <CheckCircle2 size={13} aria-hidden="true" />
                <span>语法正常</span>
              </output>
            ) : null}
          </div>
        </div>

        {/* Main Single-Pane Workspace (Always-Visible Find/Replace + Main Editor) */}
        <section className="glass-l2 rounded-[16px] p-3 flex-1 min-h-0 flex flex-col gap-2.5 relative">
          {/* Always-Visible Find & Replace Bar (PRD §2.2 & §3.7) */}
          <FindReplaceBar
            findInputRef={findInputRef}
            replaceInputRef={replaceInputRef}
            findQuery={findQuery}
            onFindQueryChange={handleFindQueryChange}
            replaceText={replaceText}
            onReplaceTextChange={setReplaceText}
            caseSensitive={prefs.caseSensitiveSearch}
            onToggleCaseSensitive={() =>
              updatePrefs({ caseSensitiveSearch: !prefs.caseSensitiveSearch })
            }
            matchCount={findMatches.length}
            activeMatchIndex={activeMatchIndex}
            onPrevMatch={handlePrevMatch}
            onNextMatch={handleNextMatch}
            onReplaceCurrent={handleReplaceCurrent}
            onReplaceAll={handleReplaceAll}
          />

          {/* Compact Syntax / Runtime Error Banner (never clears user SQL) */}
          {(runtimeNotice || primaryError) && (
            <div
              role="alert"
              aria-live="assertive"
              className="rounded-[10px] px-3 py-1.5 flex items-center justify-between gap-2 text-fs-sub shrink-0"
              style={{
                background: "var(--status-error-bg)",
                border: "1px solid var(--status-error-border)",
                color: "var(--status-error-text)",
              }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
                <span className="truncate select-text">
                  {runtimeNotice
                    ? runtimeNotice
                    : `第 ${primaryError!.line} 行，第 ${primaryError!.column} 列：${primaryError!.message}`}
                </span>
              </div>
              {primaryError && !runtimeNotice && (
                <button
                  type="button"
                  onClick={() => editorRef.current?.scrollToLine(primaryError.line)}
                  className="text-fs-caption font-medium px-2 py-0.5 rounded-md border-none cursor-pointer shrink-0"
                  style={{
                    background: "rgba(255, 255, 255, 0.28)",
                    color: "inherit",
                  }}
                >
                  定位第 {primaryError.line} 行
                </button>
              )}
            </div>
          )}

          {/* Subtle Editor Utility Header (Subquery Fold Controls + Document Stats) */}
          <div className="flex items-center justify-between gap-2 px-0.5 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <h2
                className="m-0 text-fs-label font-semibold"
                style={{ color: "var(--text-primary)" }}
              >
                SQL 编辑区
              </h2>
              <span
                className="text-fs-sm px-2 py-0.5 rounded-full"
                style={{
                  background: "var(--control-bg)",
                  color: "var(--text-tertiary)",
                }}
              >
                原地渲染 · 支持 ⌘Z 撤销 · 点击括号高亮配对
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {sql.length > 0 && (
                <span
                  className="text-fs-caption font-mono-code hidden sm:inline"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  {lineCount} 行 · {formatByteSize(byteLength)}
                </span>
              )}

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => editorRef.current?.foldAll()}
                  disabled={!sql.trim()}
                  className="glass-btn !min-h-6.5 !px-2 !text-fs-caption"
                  title="折叠所有嵌套子查询块"
                >
                  <ChevronsDownUp size={12.5} />
                  <span>折叠子查询</span>
                </button>
                <button
                  type="button"
                  onClick={() => editorRef.current?.unfoldAll()}
                  disabled={!sql.trim()}
                  className="glass-btn !min-h-6.5 !px-2 !text-fs-caption"
                  title="展开全部已折叠的子查询块"
                >
                  <ChevronsUpDown size={12.5} />
                  <span>展开全部</span>
                </button>
              </div>
            </div>
          </div>

          {/* Main Large SQL Editor Surface (L3 Glass Readability Priority) */}
          <div className="glass-l3 flex-1 min-h-0 overflow-hidden">
            <SqlEditor
              ref={editorRef}
              value={sql}
              onChange={setSql}
              onPaste={handlePaste}
              errorLine={primaryError?.line ?? null}
              findMatches={findMatches}
              activeFindIndex={findMatches.length > 0 ? activeMatchIndex : -1}
              placeholder="在此输入或粘贴 SQL 语句（支持 Spark SQL / Hive SQL / Impala SQL，粘贴自动触发语法检查）…"
            />
          </div>
        </section>
      </div>

      <ActionToast notice={toast} onDismiss={dismissToast} />
    </div>
  );
}
