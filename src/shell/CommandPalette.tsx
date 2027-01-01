import { useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Search, Star } from "lucide-react";
import { searchToolModules } from "@/core/module-registry";
import { CATEGORY_DEFINITIONS, type ToolModuleManifest } from "@/core/types";
import { ToolIcon } from "@/components/ToolIcon";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onSelectTool: (toolId: string) => void;
  favorites: string[];
}

export function CommandPalette({
  open,
  onClose,
  onSelectTool,
  favorites,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const results = useMemo(() => searchToolModules(query), [query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const handleSelect = (mod: ToolModuleManifest) => {
    onSelectTool(mod.id);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) =>
        results.length === 0 ? 0 : (prev + 1) % results.length,
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) =>
        results.length === 0
          ? 0
          : (prev - 1 + results.length) % results.length,
      );
    } else if (e.key === "Enter" && results[activeIndex]) {
      e.preventDefault();
      handleSelect(results[activeIndex]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[13vh] px-4"
      style={{ background: "rgba(0, 0, 0, 0.24)", backdropFilter: "blur(6px)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="glass-l2 w-full max-w-[560px] rounded-[18px] overflow-hidden"
        onKeyDown={handleKeyDown}
      >
        <div
          className="flex items-center gap-3 px-4 min-h-13 py-2 border-b"
          style={{ borderColor: "var(--glass-l1-hairline)" }}
        >
          <Search size={17} style={{ color: "var(--text-tertiary)" }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="搜索工具"
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            placeholder="搜索工具名称、功能描述或关键词（如 jsonpath、diff）…"
            className="flex-1 bg-transparent border-none outline-none text-fs-md"
            style={{ color: "var(--text-primary)" }}
          />
          <kbd
            className="text-fs-sm px-1.5 py-0.5 rounded-md font-medium"
            style={{
              background: "var(--control-bg)",
              border: "1px solid var(--control-border)",
              color: "var(--text-tertiary)",
            }}
          >
            ESC
          </kbd>
        </div>

        <div className="max-h-[340px] overflow-y-auto p-2">
          {results.length === 0 ? (
            <div
              className="py-10 text-center text-fs-body"
              style={{ color: "var(--text-tertiary)" }}
            >
              未找到匹配 “{query}” 的工具模块
            </div>
          ) : (
            results.map((mod, idx) => {
              const isSelected = idx === activeIndex;
              const isFav = favorites.includes(mod.id);
              const catLabel =
                CATEGORY_DEFINITIONS[mod.category]?.label ?? mod.category;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => handleSelect(mod)}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-[12px] text-left cursor-pointer border transition-colors"
                  style={{
                    background: isSelected ? "var(--accent-soft)" : "transparent",
                    borderColor: isSelected
                      ? "var(--accent-border)"
                      : "transparent",
                  }}
                >
                  <div
                    className="w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0"
                    style={{
                      background: isSelected
                        ? "var(--accent)"
                        : "var(--control-bg)",
                      color: isSelected ? "#ffffff" : "var(--accent)",
                      border: "1px solid var(--control-border)",
                    }}
                  >
                    <ToolIcon name={mod.icon} size={18} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="text-fs-body-lg font-semibold truncate"
                        style={{ color: "var(--text-primary)" }}
                      >
                        {mod.name}
                      </span>
                      <span
                        className="text-fs-xs px-1.5 py-0.5 rounded-full"
                        style={{
                          background: "var(--control-bg)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        {catLabel}
                      </span>
                      {isFav && (
                        <Star
                          size={12}
                          fill="#f59e0b"
                          color="#f59e0b"
                          className="shrink-0"
                        />
                      )}
                    </div>
                    <p
                      className="text-fs-sub truncate m-0 mt-0.5"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {mod.description}
                    </p>
                  </div>
                  {isSelected && (
                    <CornerDownLeft
                      size={14}
                      style={{ color: "var(--accent)" }}
                      className="shrink-0"
                    />
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
