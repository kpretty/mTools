import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { CornerDownLeft, Filter, Sparkles, X } from "lucide-react";
import {
  callJsonPathSuggest,
  type JsonPathSuggestItem,
  type JsonPathSuggestionKind,
} from "./api";

const LARGE_DOC_BYTES = 2 * 1024 * 1024;

interface JsonPathInputProps {
  value: string;
  appliedValue: string;
  documentText: string;
  documentHasError: boolean;
  onChange: (nextValue: string) => void;
  onSubmit: (expression: string) => void;
  onClear: () => void;
  onFocusInput?: () => void;
}

/**
 * Normalize macOS smart curly quotes (`‘’“”`) back to ASCII quotes (`''""`)
 * so RFC 9535 bracket expressions like `$['key']` / `$["key"]` work reliably
 * in macOS WKWebView regardless of system Smart Quotes settings (BUG-001).
 */
function normalizeSmartQuotes(value: string): string {
  return value.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');
}

function getValueTypeColor(
  valueType?: string,
  kind?: JsonPathSuggestionKind,
): string {
  if (kind === "operator" || valueType === "operator") {
    return "var(--accent)";
  }
  if (!valueType) return "var(--text-tertiary)";
  if (valueType.startsWith("array") || valueType === "object") {
    return "var(--syn-key)";
  }
  if (valueType === "string") return "var(--syn-string)";
  if (valueType === "number") return "var(--syn-number)";
  if (valueType === "boolean") return "var(--syn-bool)";
  if (valueType === "null") return "var(--syn-null)";
  return "var(--text-secondary)";
}

/** Highlight matching substring inside a suggestion label. */
function renderHighlightedLabel(label: string, queryToken: string): ReactNode {
  const token = queryToken.trim();
  if (!token) return label;
  const idx = label.toLowerCase().indexOf(token.toLowerCase());
  if (idx < 0) return label;
  return (
    <>
      {label.slice(0, idx)}
      <span style={{ color: "var(--accent)", fontWeight: 600 }}>
        {label.slice(idx, idx + token.length)}
      </span>
      {label.slice(idx + token.length)}
    </>
  );
}

/** Extract the active trailing token around the cursor for visual highlight matching. */
function extractQueryToken(expression: string, cursor: number): string {
  const prefix = expression.slice(0, cursor);
  const match = prefix.match(/([A-Za-z0-9_\u0080-\uFFFF-]+)$/);
  return match ? match[1] : "";
}

export function JsonPathInput({
  value,
  appliedValue,
  documentText,
  documentHasError,
  onChange,
  onSubmit,
  onClear,
  onFocusInput,
}: JsonPathInputProps) {
  const [suggestions, setSuggestions] = useState<JsonPathSuggestItem[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState<boolean>(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [isFocused, setIsFocused] = useState<boolean>(false);
  const [cursorPos, setCursorPos] = useState<number>(value.length);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef<boolean>(false);
  const isFocusedRef = useRef<boolean>(false);
  const suggestSeqRef = useRef<number>(0);
  const debounceTimerRef = useRef<number | null>(null);
  const dismissedKeyRef = useRef<string | null>(null);

  const trimmedDraft = value.trim();
  const trimmedApplied = appliedValue.trim();
  const isDirty = trimmedDraft !== trimmedApplied;
  const canSuggest = Boolean(documentText.trim()) && !documentHasError;
  const canSubmit =
    Boolean(documentText.trim()) &&
    !documentHasError &&
    Boolean(trimmedDraft || trimmedApplied);

  const fetchSuggestions = useCallback(
    async (
      expr: string,
      cursor: number,
      forceOpen: boolean = false,
    ): Promise<void> => {
      if (!documentText.trim() || documentHasError) {
        setSuggestions([]);
        setDropdownOpen(false);
        setActiveIndex(-1);
        return;
      }

      const key = `${expr}@${cursor}`;
      if (!forceOpen && dismissedKeyRef.current === key) {
        return;
      }

      const seq = ++suggestSeqRef.current;
      try {
        const resp = await callJsonPathSuggest({
          input: documentText,
          expression: expr,
          cursor,
        });
        if (seq !== suggestSeqRef.current) return;

        if (resp.ok && resp.items.length > 0) {
          setSuggestions(resp.items);
          setActiveIndex(resp.autoHighlight ? 0 : -1);
          if (isFocusedRef.current) {
            setDropdownOpen(true);
          }
        } else {
          setSuggestions([]);
          setActiveIndex(-1);
          setDropdownOpen(false);
        }
      } catch {
        if (seq !== suggestSeqRef.current) return;
        setSuggestions([]);
        setDropdownOpen(false);
        setActiveIndex(-1);
      }
    },
    [documentText, documentHasError],
  );

  const scheduleFetchSuggestions = useCallback(
    (expr: string, cursor: number, immediate: boolean = false) => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (!documentText.trim() || documentHasError) {
        setSuggestions([]);
        setDropdownOpen(false);
        setActiveIndex(-1);
        return;
      }

      if (immediate) {
        void fetchSuggestions(expr, cursor, true);
        return;
      }

      const delay = documentText.length > LARGE_DOC_BYTES ? 220 : 60;
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void fetchSuggestions(expr, cursor, false);
      }, delay);
    },
    [documentText, documentHasError, fetchSuggestions],
  );

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  // Close suggestions when document becomes empty or invalid
  useEffect(() => {
    if (!canSuggest) {
      setSuggestions([]);
      setDropdownOpen(false);
      setActiveIndex(-1);
    }
  }, [canSuggest]);

  // Close dropdown when clicking outside
  useEffect(() => {
    if (!dropdownOpen) return;
    const handleOutsideMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && containerRef.current?.contains(target)) return;
      setDropdownOpen(false);
      setActiveIndex(-1);
    };
    document.addEventListener("mousedown", handleOutsideMouseDown, true);
    return () =>
      document.removeEventListener("mousedown", handleOutsideMouseDown, true);
  }, [dropdownOpen]);

  // Keep highlighted option scrolled into view
  useEffect(() => {
    if (!dropdownOpen || activeIndex < 0) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-suggest-idx="${activeIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [dropdownOpen, activeIndex]);

  const applySuggestion = useCallback(
    (item: JsonPathSuggestItem) => {
      const nextExpr =
        value.slice(0, item.replaceStart) +
        item.insertText +
        value.slice(item.replaceEnd);
      const nextCursor = item.replaceStart + item.insertText.length;

      dismissedKeyRef.current = null;
      onChange(nextExpr);
      setCursorPos(nextCursor);

      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(nextCursor, nextCursor);
        }
      });

      // Only keep suggesting immediately when the accepted item opens an incomplete context (e.g. `[?(@.` or `..`)
      if (
        item.insertText.endsWith(".") ||
        item.insertText.endsWith("[") ||
        item.insertText.endsWith(" ")
      ) {
        scheduleFetchSuggestions(nextExpr, nextCursor, true);
      } else {
        if (debounceTimerRef.current !== null) {
          window.clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        suggestSeqRef.current += 1;
        setDropdownOpen(false);
        setActiveIndex(-1);
      }
    },
    [value, onChange, scheduleFetchSuggestions],
  );

  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const normalized = normalizeSmartQuotes(raw);
    const nextCursor = e.target.selectionStart ?? normalized.length;

    dismissedKeyRef.current = null;
    onChange(normalized);
    setCursorPos(nextCursor);

    if (!normalized.trim()) {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      suggestSeqRef.current += 1;
      setSuggestions([]);
      setDropdownOpen(false);
      setActiveIndex(-1);
      return;
    }

    if (!isComposingRef.current) {
      scheduleFetchSuggestions(normalized, nextCursor, false);
    }
  };

  const handleInputFocus = () => {
    isFocusedRef.current = true;
    setIsFocused(true);
    onFocusInput?.();
    const cur = inputRef.current?.selectionStart ?? value.length;
    setCursorPos(cur);
  };

  const handleInputBlur = () => {
    isFocusedRef.current = false;
    setIsFocused(false);
    // Delay close slightly so clicks inside dropdown are processed cleanly
    window.setTimeout(() => {
      if (!containerRef.current?.contains(document.activeElement)) {
        setDropdownOpen(false);
        setActiveIndex(-1);
      }
    }, 100);
  };

  const handleCaretSync = () => {
    const cur = inputRef.current?.selectionStart;
    if (cur !== null && cur !== undefined && cur !== cursorPos) {
      setCursorPos(cur);
      if (isFocused && dropdownOpen && canSuggest && value.trim()) {
        scheduleFetchSuggestions(value, cur, false);
      }
    }
  };

  const handleExecute = () => {
    if (!canSubmit) return;
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    suggestSeqRef.current += 1;
    dismissedKeyRef.current = `${value}@${cursorPos}`;
    setDropdownOpen(false);
    setActiveIndex(-1);
    onSubmit(value);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Guard macOS / Chinese IME composition so Enter confirms IME text rather than submitting
    if (
      isComposingRef.current ||
      e.nativeEvent.isComposing ||
      e.keyCode === 229
    ) {
      return;
    }

    if (e.key === "ArrowDown") {
      if (dropdownOpen && suggestions.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) =>
          prev < suggestions.length - 1 ? prev + 1 : 0,
        );
      } else if (canSuggest) {
        e.preventDefault();
        const cur = inputRef.current?.selectionStart ?? value.length;
        dismissedKeyRef.current = null;
        if (suggestions.length > 0) {
          setDropdownOpen(true);
          setActiveIndex(0);
        } else {
          scheduleFetchSuggestions(value, cur, true);
        }
      }
      return;
    }

    if (e.key === "ArrowUp") {
      if (dropdownOpen && suggestions.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) =>
          prev > 0 ? prev - 1 : suggestions.length - 1,
        );
      }
      return;
    }

    if (e.key === "Tab") {
      if (dropdownOpen && suggestions.length > 0) {
        e.preventDefault();
        const target =
          activeIndex >= 0 ? suggestions[activeIndex] : suggestions[0];
        if (target) {
          applySuggestion(target);
        }
      }
      return;
    }

    if (e.key === "Escape") {
      if (dropdownOpen) {
        e.preventDefault();
        e.stopPropagation();
        dismissedKeyRef.current = `${value}@${cursorPos}`;
        setDropdownOpen(false);
        setActiveIndex(-1);
      }
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      if (dropdownOpen && activeIndex >= 0 && suggestions[activeIndex]) {
        applySuggestion(suggestions[activeIndex]);
      } else {
        handleExecute();
      }
    }
  };

  const queryToken = extractQueryToken(value, cursorPos);
  const showClear = Boolean(value || appliedValue);

  return (
    <div ref={containerRef} className="relative flex-1 flex items-center gap-1.5 min-w-0">
      <div className="relative flex-1 flex items-center min-w-0">
        <Filter
          size={13.5}
          aria-hidden="true"
          className="absolute left-3 pointer-events-none"
          style={{ color: "var(--text-tertiary)" }}
        />

        <input
          ref={inputRef}
          role="combobox"
          value={value}
          onChange={handleInputChange}
          onFocus={handleInputFocus}
          onBlur={handleInputBlur}
          onKeyDown={handleKeyDown}
          onClick={handleCaretSync}
          onKeyUp={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") {
              handleCaretSync();
            }
          }}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={(e) => {
            isComposingRef.current = false;
            const normalized = normalizeSmartQuotes(e.currentTarget.value);
            const cur = e.currentTarget.selectionStart ?? normalized.length;
            if (normalized !== value) {
              onChange(normalized);
            }
            setCursorPos(cur);
            if (normalized.trim()) {
              scheduleFetchSuggestions(normalized, cur, false);
            } else {
              setSuggestions([]);
              setDropdownOpen(false);
              setActiveIndex(-1);
            }
          }}
          aria-label="JSONPath 筛选表达式"
          aria-expanded={dropdownOpen}
          aria-autocomplete="list"
          aria-controls="jsonpath-suggest-listbox"
          aria-activedescendant={
            dropdownOpen && activeIndex >= 0
              ? `jsonpath-opt-${activeIndex}`
              : undefined
          }
          autoCorrect="off"
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          placeholder="输入 JSONPath 并按 Enter 筛选，例如 $.store.book[*].author"
          className="glass-input font-mono-code w-full !pl-8 !pr-7 !text-[12.5px]"
        />

        {showClear && (
          <button
            type="button"
            onClick={() => {
              dismissedKeyRef.current = null;
              setDropdownOpen(false);
              setActiveIndex(-1);
              onClear();
            }}
            title="清空 JSONPath 并返回完整文档"
            aria-label="清空 JSONPath"
            className="absolute right-2 w-5 h-5 rounded-full flex items-center justify-center border-none bg-transparent cursor-pointer"
            style={{ color: "var(--text-tertiary)" }}
          >
            <X size={12.5} />
          </button>
        )}

        {/* Autocomplete Floating Dropdown (Liquid Glass L2) */}
        {dropdownOpen && suggestions.length > 0 && (
          <div
            className="glass-l2 absolute left-0 right-0 top-10 z-30 rounded-[13px] overflow-hidden flex flex-col"
            onMouseDown={(e) => {
              // Prevent blurring input when clicking suggestions or scrollbar
              e.preventDefault();
            }}
          >
            <div
              ref={listRef}
              id="jsonpath-suggest-listbox"
              role="listbox"
              aria-label="JSONPath 智能补全建议"
              className="max-h-[260px] overflow-y-auto p-1.5 flex flex-col gap-0.5"
            >
              {suggestions.map((item, idx) => {
                const isActive = idx === activeIndex;
                const typeColor = getValueTypeColor(item.valueType, item.kind);
                return (
                  <button
                    key={`${item.kind}-${item.label}-${idx}`}
                    id={`jsonpath-opt-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    data-suggest-idx={idx}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => applySuggestion(item)}
                    className="w-full text-left px-2.5 py-1.5 rounded-[9px] border cursor-pointer flex items-center justify-between gap-3 transition-colors"
                    style={{
                      background: isActive ? "var(--accent-soft)" : "transparent",
                      borderColor: isActive
                        ? "var(--accent-border)"
                        : "transparent",
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <code
                        className="font-mono-code text-[12.5px] font-medium truncate"
                        style={{ color: "var(--text-primary)" }}
                      >
                        {renderHighlightedLabel(item.label, queryToken)}
                      </code>
                      {item.kind === "recursiveKey" && (
                        <span
                          className="text-[10px] px-1.5 py-0.2 rounded-full shrink-0"
                          style={{
                            background: "var(--segment-track)",
                            color: "var(--text-tertiary)",
                          }}
                        >
                          递归
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0 max-w-[55%]">
                      {item.detail && (
                        <span
                          className="font-mono-code text-[11px] truncate"
                          style={{ color: "var(--text-tertiary)" }}
                        >
                          {item.detail}
                        </span>
                      )}
                      {item.valueType && (
                        <span
                          className="font-mono-code text-[10.5px] px-1.5 py-0.5 rounded-[6px] shrink-0"
                          style={{
                            background: "var(--segment-track)",
                            color: typeColor,
                          }}
                        >
                          {item.valueType}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            <div
              className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] border-t"
              style={{
                borderColor: "var(--glass-l1-hairline)",
                color: "var(--text-tertiary)",
                background: "var(--segment-track)",
              }}
            >
              <span className="flex items-center gap-1.5 truncate">
                <Sparkles size={11} style={{ color: "var(--accent)" }} />
                {activeIndex >= 0
                  ? "↑↓ 选择 · Tab / Enter 补全 · Esc 关闭"
                  : "↑↓ 选择 · Tab 补全首项 · Enter 直接筛选 · Esc 关闭"}
              </span>
              <span className="shrink-0 font-mono-code">
                {suggestions.length} 项
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Explicit Execute Button (Enter Trigger) */}
      <button
        type="button"
        onClick={handleExecute}
        disabled={!canSubmit}
        className={`glass-btn !h-8 !text-[12px] ${
          isDirty && trimmedDraft ? "glass-btn-primary" : ""
        }`}
        title={
          isDirty && !trimmedDraft && trimmedApplied
            ? "按 Enter 清空筛选并返回完整文档"
            : "执行 JSONPath 筛选 (Enter)"
        }
      >
        <CornerDownLeft size={12.5} />
        <span>{isDirty && !trimmedDraft && trimmedApplied ? "重置" : "筛选"}</span>
      </button>
    </div>
  );
}
