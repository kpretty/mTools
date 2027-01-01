import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Loader2,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  formatCssFontFamily,
  type FontFamilyInfo,
} from "@/core/settings";

interface FontFamilySelectorProps {
  id: string;
  label: string;
  description?: string;
  value: string;
  baseFontSize: number;
  onChange: (family: string) => void;
  fonts: FontFamilyInfo[] | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  preferMonospace?: boolean;
  unavailable?: boolean;
  fallbackStack: string;
  previewText?: string;
}

interface SelectorOption {
  kind: "default" | "font";
  family: string;
  displayName: string;
  monospace: boolean;
}

const DEFAULT_OPTION_KEYWORDS = ["跟随系统默认", "系统默认", "默认", "default", "system"];
const LIST_MAX_HEIGHT = 248;
const OVERSCAN_ROWS = 4;

export function FontFamilySelector({
  id,
  label,
  description,
  value,
  baseFontSize,
  onChange,
  fonts,
  loading,
  error,
  onRetry,
  preferMonospace = false,
  unavailable = false,
  fallbackStack,
  previewText = "Aa 示例 123",
}: FontFamilySelectorProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Dynamic row height that scales cleanly with base font size up to 48px
  const rowHeight = useMemo(
    () => Math.max(54, Math.round(baseFontSize * 3.85)),
    [baseFontSize],
  );

  // Resolve friendly display name for currently selected font
  const selectedDisplayName = useMemo(() => {
    if (!value) return "跟随系统默认";
    if (!fonts) return value;
    const target = value.toLowerCase();
    const matched = fonts.find(
      (f) =>
        f.family.toLowerCase() === target ||
        f.displayName.toLowerCase() === target,
    );
    return matched ? matched.displayName : value;
  }, [value, fonts]);

  // Build sorted and filtered options list
  const options = useMemo<SelectorOption[]>(() => {
    const q = query.trim().toLowerCase();
    const result: SelectorOption[] = [];

    const includeDefault =
      !q || DEFAULT_OPTION_KEYWORDS.some((kw) => kw.includes(q) || q.includes(kw));

    if (includeDefault) {
      result.push({
        kind: "default",
        family: "",
        displayName: "跟随系统默认",
        monospace: preferMonospace,
      });
    }

    if (!fonts || fonts.length === 0) {
      return result;
    }

    const filtered = q
      ? fonts.filter((f) => {
          const fam = f.family.toLowerCase();
          const disp = f.displayName.toLowerCase();
          return fam.includes(q) || disp.includes(q);
        })
      : fonts;

    const sorted = [...filtered].sort((a, b) => {
      if (preferMonospace && a.monospace !== b.monospace) {
        return a.monospace ? -1 : 1;
      }
      if (q) {
        const aExact =
          a.family.toLowerCase() === q || a.displayName.toLowerCase() === q;
        const bExact =
          b.family.toLowerCase() === q || b.displayName.toLowerCase() === q;
        if (aExact !== bExact) return aExact ? -1 : 1;

        const aPrefix =
          a.family.toLowerCase().startsWith(q) ||
          a.displayName.toLowerCase().startsWith(q);
        const bPrefix =
          b.family.toLowerCase().startsWith(q) ||
          b.displayName.toLowerCase().startsWith(q);
        if (aPrefix !== bPrefix) return aPrefix ? -1 : 1;
      }
      return a.displayName.localeCompare(b.displayName, undefined, {
        sensitivity: "base",
      });
    });

    for (const f of sorted) {
      result.push({
        kind: "font",
        family: f.family,
        displayName: f.displayName,
        monospace: f.monospace,
      });
    }

    return result;
  }, [fonts, query, preferMonospace]);

  // Reset scroll & focus search when opening
  useEffect(() => {
    if (open) {
      setQuery("");
      setScrollTop(0);
      setActiveIndex(0);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        if (listRef.current) {
          listRef.current.scrollTop = 0;
        }
      });
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
    setScrollTop(0);
    if (listRef.current) {
      listRef.current.scrollTop = 0;
    }
  }, [query]);

  const scrollIndexIntoView = useCallback(
    (index: number) => {
      const container = listRef.current;
      if (!container) return;
      const top = index * rowHeight;
      const bottom = top + rowHeight;
      const viewTop = container.scrollTop;
      const viewBottom = viewTop + container.clientHeight;
      if (top < viewTop) {
        container.scrollTop = top;
      } else if (bottom > viewBottom) {
        container.scrollTop = bottom - container.clientHeight;
      }
    },
    [rowHeight],
  );

  const handleSelect = useCallback(
    (family: string) => {
      onChange(family);
    },
    [onChange],
  );

  const handleDropdownKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      requestAnimationFrame(() => triggerRef.current?.focus());
      return;
    }

    const count = options.length;
    if (count === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => {
        const next = (prev + 1) % count;
        scrollIndexIntoView(next);
        return next;
      });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => {
        const next = (prev - 1 + count) % count;
        scrollIndexIntoView(next);
        return next;
      });
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = options[activeIndex];
      if (target) {
        handleSelect(target.family);
      }
    }
  };

  // Virtualized window calculation
  const totalHeight = options.length * rowHeight;
  const startIndex = Math.max(
    0,
    Math.floor(scrollTop / rowHeight) - OVERSCAN_ROWS,
  );
  const visibleCount = Math.ceil(LIST_MAX_HEIGHT / rowHeight) + OVERSCAN_ROWS * 2;
  const endIndex = Math.min(options.length, startIndex + visibleCount);
  const visibleOptions = options.slice(startIndex, endIndex);

  const triggerFontFamily =
    !value || unavailable
      ? fallbackStack
      : formatCssFontFamily(value, fallbackStack);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <label
          htmlFor={id}
          className="text-fs-body font-medium"
          style={{ color: "var(--text-primary)" }}
        >
          {label}
        </label>
        {description && (
          <span
            className="text-fs-sm"
            style={{ color: "var(--text-tertiary)" }}
          >
            {description}
          </span>
        )}
      </div>

      {/* Selector Trigger */}
      <button
        id={id}
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}，当前为 ${selectedDisplayName}`}
        className={`glass-btn w-full justify-between !px-3 text-left ${
          open ? "glass-btn-active" : ""
        }`}
      >
        <span
          className="truncate min-w-0 flex-1 text-fs-body"
          style={{ fontFamily: triggerFontFamily }}
        >
          {selectedDisplayName}
        </span>
        <ChevronDown
          size={14}
          className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          style={{ color: "var(--text-tertiary)" }}
          aria-hidden="true"
        />
      </button>

      {/* Unavailable Saved Font Warning */}
      {unavailable && value && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-[9px] px-2.5 py-1.5 flex items-center gap-1.5 text-fs-sub border"
          style={{
            background: "var(--status-warn-bg)",
            borderColor: "var(--status-warn-border)",
            color: "var(--status-warn-text)",
          }}
        >
          <AlertTriangle size={13} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">
            当前字体「{value}」不可用，已回退默认
          </span>
        </div>
      )}

      {/* Expandable Searchable Font List */}
      {open && (
        <div
          className="glass-l3 p-2 flex flex-col gap-2"
          onKeyDown={handleDropdownKeyDown}
        >
          {/* Search Input */}
          <div className="relative flex items-center">
            <Search
              size={14}
              className="absolute left-2.5 pointer-events-none"
              style={{ color: "var(--text-tertiary)" }}
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={`搜索${label}`}
              autoCorrect="off"
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
              placeholder="搜索本机已安装字体…"
              className="glass-input w-full !pl-8 !pr-7 !text-fs-label"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="清空字体搜索"
                className="absolute right-1.5 w-5 h-5 rounded-full flex items-center justify-center border-none bg-transparent cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
                style={{ color: "var(--text-tertiary)" }}
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Loading State */}
          {loading && !fonts && (
            <div
              role="status"
              aria-live="polite"
              className="py-5 px-3 flex items-center justify-center gap-2 text-fs-sub"
              style={{ color: "var(--text-secondary)" }}
            >
              <Loader2 size={14} className="animate-spin shrink-0" />
              <span>正在读取本机已安装字体…</span>
            </div>
          )}

          {/* Error + Retry State */}
          {error && (
            <div
              role="alert"
              aria-live="polite"
              className="rounded-[9px] px-2.5 py-2 flex items-center justify-between gap-2 text-fs-sub border flex-wrap"
              style={{
                background: "var(--status-error-bg)",
                borderColor: "var(--status-error-border)",
                color: "var(--status-error-text)",
              }}
            >
              <span className="min-w-0 flex-1 break-words">{error}</span>
              <button
                type="button"
                onClick={onRetry}
                className="glass-btn !px-2.5 !text-fs-caption shrink-0"
              >
                <RefreshCw size={12} />
                <span>重试</span>
              </button>
            </div>
          )}

          {/* Virtualized Options Listbox */}
          <div
            ref={listRef}
            role="listbox"
            aria-label={`${label}列表`}
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
            className="overflow-y-auto pr-0.5"
            style={{ maxHeight: `${LIST_MAX_HEIGHT}px` }}
          >
            {options.length === 0 ? (
              <div
                className="py-5 text-center text-fs-sub"
                style={{ color: "var(--text-tertiary)" }}
              >
                未找到匹配的本机字体
              </div>
            ) : (
              <div
                className="relative w-full"
                style={{ height: `${totalHeight}px` }}
              >
                <div
                  className="absolute inset-x-0 top-0"
                  style={{
                    transform: `translateY(${startIndex * rowHeight}px)`,
                  }}
                >
                  {visibleOptions.map((opt, localIdx) => {
                    const idx = startIndex + localIdx;
                    const isSelected =
                      opt.kind === "default"
                        ? value === ""
                        : value.toLowerCase() === opt.family.toLowerCase();
                    const isHighlighted = idx === activeIndex;
                    const itemFontStack =
                      opt.kind === "default"
                        ? fallbackStack
                        : formatCssFontFamily(opt.family, fallbackStack);
                    const showSubFamily =
                      opt.kind === "font" &&
                      opt.displayName.toLowerCase() !==
                        opt.family.toLowerCase();

                    return (
                      <button
                        key={opt.kind === "default" ? "__default__" : opt.family}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => handleSelect(opt.family)}
                        className="w-full px-2.5 py-1.5 rounded-[9px] border-none text-left flex items-center justify-between gap-2 cursor-pointer transition-colors overflow-hidden"
                        style={{
                          height: `${rowHeight}px`,
                          background: isSelected
                            ? "var(--accent-soft)"
                            : isHighlighted
                              ? "var(--control-bg-hover)"
                              : "transparent",
                          color: isSelected
                            ? "var(--accent)"
                            : "var(--text-primary)",
                        }}
                      >
                        <div className="min-w-0 flex-1 flex flex-col justify-center gap-0.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-fs-label font-medium truncate">
                              {opt.displayName}
                            </span>
                            {showSubFamily && (
                              <span
                                className="text-fs-xs truncate shrink"
                                style={{ color: "var(--text-tertiary)" }}
                              >
                                {opt.family}
                              </span>
                            )}
                            {opt.kind === "font" && opt.monospace && (
                              <span
                                className="text-fs-2xs px-1.5 py-0.5 rounded-full shrink-0"
                                style={{
                                  background: "var(--control-bg)",
                                  border: "1px solid var(--control-border)",
                                  color: "var(--text-secondary)",
                                }}
                              >
                                等宽
                              </span>
                            )}
                          </div>
                          <span
                            className="text-fs-sub truncate"
                            style={{
                              fontFamily: itemFontStack,
                              color: isSelected
                                ? "var(--accent)"
                                : "var(--text-secondary)",
                            }}
                          >
                            {previewText}
                          </span>
                        </div>

                        {isSelected && (
                          <Check
                            size={14}
                            className="shrink-0"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Footer Meta */}
          <div
            className="px-1.5 pt-1.5 border-t flex items-center justify-between gap-2 text-fs-sm flex-wrap"
            style={{
              borderColor: "var(--glass-l1-hairline)",
              color: "var(--text-tertiary)",
            }}
          >
            <span>
              {fonts
                ? query.trim()
                  ? `匹配 ${Math.max(0, options.length - (options[0]?.kind === "default" ? 1 : 0))} 种字体`
                  : `共 ${fonts.length} 种本机字体`
                : loading
                  ? "正在加载…"
                  : "未获取到字体列表"}
            </span>
            <span>↑↓ 选择 · Enter 确认</span>
          </div>
        </div>
      )}
    </div>
  );
}
