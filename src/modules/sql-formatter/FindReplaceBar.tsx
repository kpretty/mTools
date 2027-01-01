import { type RefObject } from "react";
import {
  CaseSensitive,
  ChevronDown,
  ChevronUp,
  Replace,
  ReplaceAll,
  Search,
  X,
} from "lucide-react";

interface FindReplaceBarProps {
  findInputRef: RefObject<HTMLInputElement>;
  replaceInputRef: RefObject<HTMLInputElement>;
  findQuery: string;
  onFindQueryChange: (next: string) => void;
  replaceText: string;
  onReplaceTextChange: (next: string) => void;
  caseSensitive: boolean;
  onToggleCaseSensitive: () => void;
  matchCount: number;
  activeMatchIndex: number;
  onPrevMatch: () => void;
  onNextMatch: () => void;
  onReplaceCurrent: () => void;
  onReplaceAll: () => void;
}

/**
 * Always-visible Find & Replace bar docked directly above the SQL editor (PRD §2, §3.7).
 * Supports Cmd/Ctrl+F (focus find), Cmd/Ctrl+H or Cmd+Option+F (focus replace),
 * match counter, prev/next navigation, single/all replace, and case sensitivity toggle.
 */
export function FindReplaceBar({
  findInputRef,
  replaceInputRef,
  findQuery,
  onFindQueryChange,
  replaceText,
  onReplaceTextChange,
  caseSensitive,
  onToggleCaseSensitive,
  matchCount,
  activeMatchIndex,
  onPrevMatch,
  onNextMatch,
  onReplaceCurrent,
  onReplaceAll,
}: FindReplaceBarProps) {
  const hasQuery = findQuery.length > 0;
  const hasMatches = matchCount > 0;
  const displayIndex = hasMatches ? activeMatchIndex + 1 : 0;

  return (
    <div
      role="search"
      aria-label="查找与替换"
      className="flex items-center flex-wrap gap-2 px-2.5 py-2 rounded-[12px] shrink-0"
      style={{
        background: "var(--glass-l1-bg)",
        border: "1px solid var(--glass-l3-border)",
      }}
    >
      {/* Find Group */}
      <div className="flex items-center gap-1.5 flex-1 min-w-[240px]">
        <div className="relative flex-1 min-w-[150px]">
          <Search
            size={13.5}
            aria-hidden="true"
            className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: "var(--text-tertiary)" }}
          />
          <input
            ref={findInputRef}
            type="text"
            value={findQuery}
            onChange={(e) => onFindQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (e.shiftKey) {
                  onPrevMatch();
                } else {
                  onNextMatch();
                }
              }
            }}
            placeholder="查找 SQL 内容… (⌘F)"
            aria-label="查找 SQL 内容"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            className="glass-input w-full !min-h-7.5 !pl-8 !pr-7 !text-fs-label font-mono-code"
          />
          {hasQuery && (
            <button
              type="button"
              onClick={() => onFindQueryChange("")}
              aria-label="清空查找关键词"
              title="清空查找"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full flex items-center justify-center border-none bg-transparent cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
              style={{ color: "var(--text-tertiary)" }}
            >
              <X size={12} />
            </button>
          )}
        </div>

        {/* Match Counter */}
        <output
          role="status"
          aria-live="polite"
          className="text-fs-caption font-mono-code px-2 py-0.5 rounded-md min-w-[54px] text-center shrink-0"
          style={{
            background: hasQuery
              ? hasMatches
                ? "var(--accent-soft)"
                : "var(--status-warn-bg)"
              : "var(--control-bg)",
            color: hasQuery
              ? hasMatches
                ? "var(--accent)"
                : "var(--status-warn-text)"
              : "var(--text-tertiary)",
          }}
        >
          {hasQuery ? `${displayIndex} / ${matchCount}` : "0 / 0"}
        </output>

        {/* Prev / Next Match Navigation */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onPrevMatch}
            disabled={!hasMatches}
            aria-label="上一个匹配项"
            title="上一个匹配项 (Shift + Enter)"
            className="glass-btn !min-h-7.5 !w-7.5 !px-0"
          >
            <ChevronUp size={14} />
          </button>
          <button
            type="button"
            onClick={onNextMatch}
            disabled={!hasMatches}
            aria-label="下一个匹配项"
            title="下一个匹配项 (Enter)"
            className="glass-btn !min-h-7.5 !w-7.5 !px-0"
          >
            <ChevronDown size={14} />
          </button>
        </div>

        {/* Case Sensitive Toggle */}
        <button
          type="button"
          aria-pressed={caseSensitive}
          aria-label="区分大小写"
          title={caseSensitive ? "当前：区分大小写（点击关闭）" : "当前：不区分大小写（点击开启）"}
          onClick={onToggleCaseSensitive}
          className={`glass-btn !min-h-7.5 !px-2 shrink-0 ${
            caseSensitive ? "glass-btn-active" : ""
          }`}
        >
          <CaseSensitive size={14.5} />
          <span className="hidden xl:inline text-fs-caption">区分大小写</span>
        </button>
      </div>

      {/* Subtle Divider */}
      <div
        aria-hidden="true"
        className="hidden md:block w-px h-5 shrink-0"
        style={{ background: "var(--glass-l3-border)" }}
      />

      {/* Replace Group */}
      <div className="flex items-center gap-1.5 flex-1 min-w-[240px]">
        <div className="relative flex-1 min-w-[140px]">
          <Replace
            size={13.5}
            aria-hidden="true"
            className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: "var(--text-tertiary)" }}
          />
          <input
            ref={replaceInputRef}
            type="text"
            value={replaceText}
            onChange={(e) => onReplaceTextChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && hasMatches) {
                e.preventDefault();
                onReplaceCurrent();
              }
            }}
            placeholder="替换为… (⌘H / ⌥⌘F)"
            aria-label="替换为"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            className="glass-input w-full !min-h-7.5 !pl-8 !pr-7 !text-fs-label font-mono-code"
          />
          {replaceText.length > 0 && (
            <button
              type="button"
              onClick={() => onReplaceTextChange("")}
              aria-label="清空替换内容"
              title="清空替换内容"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full flex items-center justify-center border-none bg-transparent cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
              style={{ color: "var(--text-tertiary)" }}
            >
              <X size={12} />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onReplaceCurrent}
          disabled={!hasMatches}
          className="glass-btn !min-h-7.5 !px-2.5 shrink-0"
          title="替换当前高亮的匹配项 (支持 ⌘Z 撤销)"
        >
          <Replace size={13} />
          <span>替换</span>
        </button>

        <button
          type="button"
          onClick={onReplaceAll}
          disabled={!hasMatches}
          className="glass-btn !min-h-7.5 !px-2.5 shrink-0"
          title="一次性替换全部匹配项 (支持 ⌘Z 一键撤销)"
        >
          <ReplaceAll size={13} />
          <span>全部替换</span>
        </button>
      </div>
    </div>
  );
}
