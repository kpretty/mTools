import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Globe, Search, X } from "lucide-react";
import { useDismissiblePopover } from "@/components/useDismissiblePopover";
import type { TimezoneOption } from "./api";

const PINNED_TIMEZONE_IDS = [
  "Asia/Shanghai",
  "UTC",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Asia/Hong_Kong",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Australia/Sydney",
];

const TIMEZONE_CN_ALIASES: Record<string, string> = {
  "Asia/Shanghai": "上海 北京 中国 东八区 china beijing",
  "Asia/Hong_Kong": "香港 hk",
  "Asia/Taipei": "台北 台湾",
  "Asia/Tokyo": "东京 日本 japan",
  "Asia/Seoul": "首尔 韩国 korea",
  "Asia/Singapore": "新加坡",
  "Asia/Kolkata": "印度 孟买 新德里 india",
  "Asia/Dubai": "迪拜 阿联酋",
  "America/New_York": "纽约 美东 美国 usa est edt",
  "America/Los_Angeles": "洛杉矶 旧金山 美西 硅谷 pst pdt",
  "America/Chicago": "芝加哥 美中 cst cdt",
  "Europe/London": "伦敦 英国 uk gmt bst",
  "Europe/Paris": "巴黎 法国 france",
  "Europe/Berlin": "柏林 德国 germany",
  "Europe/Moscow": "莫斯科 俄罗斯",
  "Australia/Sydney": "悉尼 澳大利亚 澳洲",
  UTC: "协调世界时 零时区 格林尼治 gmt",
};

interface TimezoneSelectorProps {
  value: string;
  options: TimezoneOption[];
  onChange: (tzId: string) => void;
}

function normalizeQuery(raw: string): string {
  return raw.trim().toLowerCase().replace(/[_\s]+/g, " ");
}

/**
 * Matches UTC offset shorthands like "+9", "+09", "+09:00", "-5", "utc+8".
 */
function matchesOffset(offset: string, rawToken: string): boolean {
  const lowerOffset = offset.toLowerCase(); // e.g. "utc+08:00"
  if (lowerOffset.includes(rawToken)) return true;

  const signedMatch = rawToken.match(/^(?:utc)?([+-])(\d{1,2})(?::?(\d{2}))?$/);
  if (!signedMatch) return false;
  const sign = signedMatch[1];
  const hh = signedMatch[2].padStart(2, "0");
  const mm = signedMatch[3];
  if (mm) {
    return lowerOffset === `utc${sign}${hh}:${mm}`;
  }
  return lowerOffset.startsWith(`utc${sign}${hh}:`);
}

export function TimezoneSelector({
  value,
  options,
  onChange,
}: TimezoneSelectorProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const closePopover = useCallback(() => {
    setOpen(false);
    setQuery("");
  }, []);

  useDismissiblePopover({
    open,
    onClose: closePopover,
    containerRef: popoverRef,
    triggerRef,
  });

  useEffect(() => {
    if (open) {
      setActiveIndex(0);
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [open]);

  const selectedOption = useMemo(
    () =>
      options.find((opt) => opt.id === value) ?? {
        id: value,
        offset: value === "Asia/Shanghai" ? "UTC+08:00" : "",
        label:
          value === "Asia/Shanghai" ? "Asia/Shanghai (UTC+08:00)" : value,
      },
    [options, value],
  );

  const filteredResult = useMemo(() => {
    const q = normalizeQuery(query);
    if (!q) {
      const byId = new Map(options.map((o) => [o.id, o]));
      const pinned: TimezoneOption[] = [];
      const pinnedSet = new Set<string>();
      for (const id of PINNED_TIMEZONE_IDS) {
        const found = byId.get(id);
        if (found) {
          pinned.push(found);
          pinnedSet.add(id);
        }
      }
      const rest = options.filter((o) => !pinnedSet.has(o.id));
      return {
        pinnedCount: pinned.length,
        items: [...pinned, ...rest].slice(0, 120),
        totalCount: options.length,
      };
    }

    const tokens = q.split(" ").filter(Boolean);
    const scored: Array<{ option: TimezoneOption; score: number }> = [];

    for (const option of options) {
      const idLower = option.id.toLowerCase();
      const idSpaced = idLower.replace(/[_/]+/g, " ");
      const offsetLower = option.offset.toLowerCase();
      const alias = TIMEZONE_CN_ALIASES[option.id]?.toLowerCase() ?? "";

      const allMatch = tokens.every(
        (tok) =>
          idLower.includes(tok) ||
          idSpaced.includes(tok) ||
          alias.includes(tok) ||
          matchesOffset(offsetLower, tok),
      );

      if (!allMatch) continue;

      let score = 100;
      if (idLower === q || idSpaced === q) {
        score = 0;
      } else if (idLower.startsWith(q) || idSpaced.startsWith(q)) {
        score = 10;
      } else if (PINNED_TIMEZONE_IDS.includes(option.id)) {
        score = 20;
      } else if (idLower.split("/").some((part) => part.startsWith(q))) {
        score = 30;
      }
      scored.push({ option, score });
    }

    scored.sort((a, b) =>
      a.score !== b.score
        ? a.score - b.score
        : a.option.id.localeCompare(b.option.id),
    );

    return {
      pinnedCount: 0,
      items: scored.slice(0, 100).map((s) => s.option),
      totalCount: scored.length,
    };
  }, [options, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const handleSelect = useCallback(
    (tzId: string) => {
      onChange(tzId);
      closePopover();
      requestAnimationFrame(() => triggerRef.current?.focus());
    },
    [onChange, closePopover],
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const count = filteredResult.items.length;
    if (count === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => {
        const next = (prev + 1) % count;
        scrollOptionIntoView(next);
        return next;
      });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => {
        const next = (prev - 1 + count) % count;
        scrollOptionIntoView(next);
        return next;
      });
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = filteredResult.items[activeIndex];
      if (target) {
        handleSelect(target.id);
      }
    }
  };

  const scrollOptionIntoView = (idx: number) => {
    const container = listRef.current;
    if (!container) return;
    const item = container.querySelector<HTMLElement>(`[data-tz-idx="${idx}"]`);
    item?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`选择时区，当前为 ${selectedOption.label}`}
        className={`glass-btn !min-h-9 !px-3 max-w-[280px] ${
          open ? "glass-btn-active" : ""
        }`}
      >
        <Globe
          size={14}
          className="shrink-0"
          style={{ color: "var(--accent)" }}
          aria-hidden="true"
        />
        <span className="truncate font-mono-code text-fs-label">
          {selectedOption.label}
        </span>
        <ChevronDown
          size={13}
          className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          style={{ color: "var(--text-tertiary)" }}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          ref={popoverRef}
          className="glass-l2 absolute left-0 sm:left-auto sm:right-0 top-[calc(100%+6px)] z-40 w-[min(330px,calc(100vw-48px))] rounded-[14px] p-2 flex flex-col gap-2"
        >
          {/* Search box */}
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
              onKeyDown={handleKeyDown}
              aria-label="搜索 IANA 时区"
              placeholder="搜索城市、地区或偏移（如 tokyo、+09）"
              className="glass-input w-full !pl-8 !pr-7 !min-h-8 !text-fs-label"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="清空时区搜索"
                className="absolute right-1.5 w-5 h-5 rounded-full flex items-center justify-center border-none bg-transparent cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
                style={{ color: "var(--text-tertiary)" }}
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Options listbox */}
          <div
            ref={listRef}
            role="listbox"
            aria-label="IANA 时区列表"
            className="max-h-[268px] overflow-y-auto flex flex-col gap-0.5 pr-0.5"
          >
            {filteredResult.items.length === 0 ? (
              <div
                className="py-6 text-center text-fs-label"
                style={{ color: "var(--text-tertiary)" }}
              >
                未找到匹配的时区
              </div>
            ) : (
              filteredResult.items.map((opt, idx) => {
                const isSelected = opt.id === value;
                const isHighlighted = idx === activeIndex;
                const showPinnedHeader =
                  !query && filteredResult.pinnedCount > 0 && idx === 0;
                const showAllHeader =
                  !query &&
                  filteredResult.pinnedCount > 0 &&
                  idx === filteredResult.pinnedCount;

                return (
                  <div key={opt.id}>
                    {showPinnedHeader && (
                      <div
                        className="px-2.5 pt-1 pb-1 text-fs-xs font-semibold tracking-wide"
                        style={{ color: "var(--text-tertiary)" }}
                      >
                        常用时区
                      </div>
                    )}
                    {showAllHeader && (
                      <div
                        className="px-2.5 pt-2 pb-1 text-fs-xs font-semibold tracking-wide border-t mt-1"
                        style={{
                          color: "var(--text-tertiary)",
                          borderColor: "var(--glass-l1-hairline)",
                        }}
                      >
                        全部 IANA 时区（输入关键词筛选）
                      </div>
                    )}
                    <button
                      type="button"
                      role="option"
                      data-tz-idx={idx}
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(opt.id)}
                      className="w-full px-2.5 py-1.5 rounded-[9px] border-none text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                      style={{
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
                      <span className="truncate font-mono-code text-fs-label">
                        {opt.id}
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span
                          className="font-mono-code text-fs-sm px-1.5 py-0.5 rounded"
                          style={{
                            background: "var(--control-bg)",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {opt.offset}
                        </span>
                        {isSelected && <Check size={13} aria-hidden="true" />}
                      </span>
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div
            className="px-2 pt-1.5 border-t flex items-center justify-between text-fs-sm"
            style={{
              borderColor: "var(--glass-l1-hairline)",
              color: "var(--text-tertiary)",
            }}
          >
            <span>
              {query
                ? `匹配 ${filteredResult.totalCount} 个时区`
                : `共 ${filteredResult.totalCount} 个 IANA 时区`}
            </span>
            <span>↑↓ 选择 · Enter 确认</span>
          </div>
        </div>
      )}
    </div>
  );
}
