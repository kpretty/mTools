import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Layers, Search, ShieldCheck, Star } from "lucide-react";
import {
  getActiveCategories,
  getAllToolModules,
} from "@/core/module-registry";
import {
  CATEGORY_DEFINITIONS,
  type ToolCategoryId,
  type ToolModuleManifest,
} from "@/core/types";
import { ToolIcon } from "@/components/ToolIcon";

type FilterTab = "all" | "favorites" | ToolCategoryId;

interface HomeDashboardProps {
  favorites: string[];
  onToggleFavorite: (toolId: string) => void;
  onOpenTool: (toolId: string) => void;
  onOpenSearch: () => void;
}

export function HomeDashboard({
  favorites,
  onToggleFavorite,
  onOpenTool,
  onOpenSearch,
}: HomeDashboardProps) {
  const [activeFilter, setActiveFilter] = useState<FilterTab>("all");
  const allModules = useMemo(() => getAllToolModules(), []);
  const categories = useMemo(() => getActiveCategories(), []);
  const hasMultipleCategories = categories.length >= 2;

  const moduleIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    allModules.forEach((m, idx) => map.set(m.id, idx));
    return map;
  }, [allModules]);

  const favoriteModules = useMemo(
    () => allModules.filter((m) => favorites.includes(m.id)),
    [allModules, favorites],
  );

  // If user unstars the last favorite while on the favorites filter, return cleanly to "all"
  useEffect(() => {
    if (
      activeFilter === "favorites" &&
      favoriteModules.length === 0 &&
      !hasMultipleCategories
    ) {
      setActiveFilter("all");
    }
  }, [activeFilter, favoriteModules.length, hasMultipleCategories]);

  // Sort favorites first without duplicating cards (UX-001)
  const pinFavoritesFirst = useMemo(() => {
    return (items: readonly ToolModuleManifest[]): ToolModuleManifest[] => {
      if (favorites.length === 0) return [...items];
      return [...items].sort((a, b) => {
        const aFav = favorites.includes(a.id) ? 0 : 1;
        const bFav = favorites.includes(b.id) ? 0 : 1;
        return aFav - bFav;
      });
    };
  }, [favorites]);

  const groupedSections = useMemo(() => {
    if (activeFilter === "favorites") {
      return [
        {
          id: "favorites",
          label: "常用收藏",
          subtitle: undefined as string | undefined,
          items: favoriteModules,
        },
      ];
    }

    if (activeFilter !== "all") {
      const cat = CATEGORY_DEFINITIONS[activeFilter];
      return [
        {
          id: activeFilter,
          label: cat?.label ?? activeFilter,
          subtitle: undefined as string | undefined,
          items: pinFavoritesFirst(
            allModules.filter((m) => m.category === activeFilter),
          ),
        },
      ];
    }

    // "all" view: never duplicate favorited cards across sections (UX-001)
    if (!hasMultipleCategories) {
      const singleCat = categories[0];
      return [
        {
          id: singleCat?.id ?? "all",
          label: singleCat?.label ?? "全部工具",
          subtitle:
            favoriteModules.length > 0
              ? `共 ${allModules.length} 个工具 · ${favoriteModules.length} 个已收藏置顶`
              : `共 ${allModules.length} 个工具`,
          items: pinFavoritesFirst(allModules),
        },
      ];
    }

    const sections: Array<{
      id: string;
      label: string;
      subtitle?: string;
      items: ToolModuleManifest[];
    }> = [];

    for (const cat of categories) {
      const items = pinFavoritesFirst(
        allModules.filter((m) => m.category === cat.id),
      );
      if (items.length > 0) {
        sections.push({
          id: cat.id,
          label: cat.label,
          items,
        });
      }
    }
    return sections;
  }, [
    activeFilter,
    allModules,
    categories,
    favoriteModules,
    hasMultipleCategories,
    pinFavoritesFirst,
  ]);

  // Show filter pills only when useful: multiple categories OR user has favorites (UX-003)
  const showFilterNav =
    hasMultipleCategories ||
    favoriteModules.length > 0 ||
    activeFilter !== "all";

  return (
    <div className="h-full w-full overflow-y-auto px-7 py-6">
      <div className="max-w-[1440px] mx-auto flex flex-col gap-6">
        {/* Hero / Quick Header */}
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
          <div>
            <div className="inline-flex items-center gap-1.5 text-fs-caption font-medium px-2.5 py-1 rounded-full mb-2.5 glass-l2">
              <ShieldCheck size={13} style={{ color: "var(--accent)" }} />
              <span style={{ color: "var(--text-secondary)" }}>
                100% 本地处理 · 数据不上传 · 离线可用
              </span>
            </div>
            <h1
              className="text-fs-3xl font-semibold tracking-tight m-0"
              style={{ color: "var(--text-primary)" }}
            >
              mTools 开发工作台
            </h1>
            <p
              className="text-fs-body-lg m-0 mt-1"
              style={{ color: "var(--text-secondary)" }}
            >
              即开即用的本地开发效率工具箱，点击卡片或按{" "}
              <kbd
                className="px-1.5 py-0.5 rounded text-fs-caption font-mono-code"
                style={{
                  background: "var(--control-bg)",
                  border: "1px solid var(--control-border)",
                }}
              >
                ⌘K
              </kbd>{" "}
              直达工具
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenSearch}
            className="glass-l2 min-h-10 py-2 px-3.5 rounded-[12px] flex items-center gap-2.5 cursor-pointer text-left min-w-0 sm:min-w-[260px] max-w-full transition-transform hover:-translate-y-0.5"
          >
            <Search size={15} style={{ color: "var(--text-tertiary)" }} />
            <span
              className="flex-1 text-fs-body"
              style={{ color: "var(--text-tertiary)" }}
            >
              快速搜索工具…
            </span>
            <kbd
              className="text-fs-sm px-1.5 py-0.5 rounded-md font-medium font-mono-code"
              style={{
                background: "var(--control-bg)",
                border: "1px solid var(--control-border)",
                color: "var(--text-secondary)",
              }}
            >
              ⌘K
            </kbd>
          </button>
        </section>

        {/* Category Filter Pills (hidden when single category & no favorites — UX-003) */}
        {showFilterNav && (
          <nav
            className="flex items-center flex-wrap gap-2"
            aria-label="工具分类筛选"
          >
            <button
              type="button"
              aria-pressed={activeFilter === "all"}
              onClick={() => setActiveFilter("all")}
              className={`glass-btn !rounded-full !px-3.5 ${
                activeFilter === "all" ? "glass-btn-active" : ""
              }`}
            >
              <Layers size={13.5} />
              <span>全部 ({allModules.length})</span>
            </button>

            <button
              type="button"
              aria-pressed={activeFilter === "favorites"}
              onClick={() => setActiveFilter("favorites")}
              className={`glass-btn !rounded-full !px-3.5 ${
                activeFilter === "favorites" ? "glass-btn-active" : ""
              }`}
            >
              <Star
                size={13.5}
                fill={activeFilter === "favorites" ? "currentColor" : "none"}
              />
              <span>常用收藏 ({favoriteModules.length})</span>
            </button>

            {hasMultipleCategories &&
              categories.map((cat) => {
                const count = allModules.filter(
                  (m) => m.category === cat.id,
                ).length;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={activeFilter === cat.id}
                    onClick={() => setActiveFilter(cat.id)}
                    className={`glass-btn !rounded-full !px-3.5 ${
                      activeFilter === cat.id ? "glass-btn-active" : ""
                    }`}
                  >
                    <span>
                      {cat.label} ({count})
                    </span>
                  </button>
                );
              })}
          </nav>
        )}

        {/* Grouped Navigation Card Grids */}
        <div className="flex flex-col gap-7 pb-8">
          {groupedSections.map((section) => (
            <section key={section.id} className="flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2
                  className="text-fs-body font-semibold tracking-wide m-0 flex items-center gap-2"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <span>{section.label}</span>
                  <span
                    className="text-fs-sm font-normal px-2 py-0.5 rounded-full"
                    style={{
                      background: "var(--control-bg)",
                      color: "var(--text-tertiary)",
                    }}
                  >
                    {section.items.length}
                  </span>
                </h2>
                {section.subtitle && (
                  <span
                    className="text-fs-sub"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    {section.subtitle}
                  </span>
                )}
              </div>

              {section.items.length === 0 ? (
                <div
                  className="glass-l2 rounded-[16px] py-10 px-6 text-center text-fs-body"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  暂无收藏的工具，点击卡片右上角星标即可置顶常用工具。
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {section.items.map((mod) => {
                    const isFav = favorites.includes(mod.id);
                    const catLabel =
                      CATEGORY_DEFINITIONS[mod.category]?.label ?? mod.category;
                    const shortcutIdx = moduleIndexMap.get(mod.id);
                    const shortcutHint =
                      shortcutIdx !== undefined && shortcutIdx < 9
                        ? `⌘${shortcutIdx + 1}`
                        : null;

                    return (
                      <article
                        key={`${section.id}-${mod.id}`}
                        className="glass-card group relative p-4.5 flex flex-col gap-3.5"
                      >
                        {/* Primary stretched button for opening the tool (BUG-002: zero nested interactive elements) */}
                        <button
                          type="button"
                          onClick={() => onOpenTool(mod.id)}
                          aria-label={`打开 ${mod.name}：${mod.description}`}
                          className="flex flex-col gap-3.5 flex-1 text-left bg-transparent border-none p-0 cursor-pointer outline-none focus-visible:ring-2 rounded-[12px] after:content-[''] after:absolute after:inset-0 after:rounded-[inherit]"
                        >
                          <div className="flex items-start justify-between gap-2 pr-8">
                            <div
                              className="w-11 h-11 rounded-[13px] flex items-center justify-center shrink-0"
                              style={{
                                background:
                                  "linear-gradient(145deg, var(--accent-soft), rgba(120, 175, 255, 0.08))",
                                border: "1px solid var(--accent-border)",
                                color: "var(--accent)",
                                boxShadow:
                                  "inset 0 1px 0 rgba(255, 255, 255, 0.45)",
                              }}
                            >
                              <ToolIcon name={mod.icon} size={21} />
                            </div>
                          </div>

                          <div className="flex-1">
                            <div className="flex items-center gap-1.5">
                              <h3
                                className="text-fs-lg font-semibold m-0 tracking-tight"
                                style={{ color: "var(--text-primary)" }}
                              >
                                {mod.name}
                              </h3>
                              <ArrowUpRight
                                size={14}
                                className="opacity-0 -translate-x-0.5 transition-all group-hover:opacity-100 group-hover:translate-x-0"
                                style={{ color: "var(--accent)" }}
                              />
                            </div>
                            <p
                              className="text-fs-label leading-relaxed m-0 mt-1.5"
                              style={{ color: "var(--text-secondary)" }}
                            >
                              {mod.description}
                            </p>
                          </div>

                          {(hasMultipleCategories || shortcutHint) && (
                            <div className="flex items-center justify-between pt-1 w-full">
                              {hasMultipleCategories ? (
                                <span
                                  className="text-fs-sm font-medium px-2 py-0.5 rounded-full"
                                  style={{
                                    background: "var(--control-bg)",
                                    border: "1px solid var(--control-border)",
                                    color: "var(--text-secondary)",
                                  }}
                                >
                                  {catLabel}
                                </span>
                              ) : (
                                <span
                                  className="text-fs-sm"
                                  style={{ color: "var(--text-tertiary)" }}
                                >
                                  {isFav ? "已置顶" : "本地工具"}
                                </span>
                              )}
                              {shortcutHint && (
                                <kbd
                                  className="text-fs-xs px-1.5 py-0.5 rounded font-mono-code"
                                  style={{
                                    background: "var(--control-bg)",
                                    border: "1px solid var(--control-border)",
                                    color: "var(--text-tertiary)",
                                  }}
                                >
                                  {shortcutHint}
                                </kbd>
                              )}
                            </div>
                          )}
                        </button>

                        {/* Independent sibling favorite toggle button */}
                        <button
                          type="button"
                          title={isFav ? "取消收藏" : "收藏置顶"}
                          aria-label={`${isFav ? "取消收藏" : "收藏置顶"} ${mod.name}`}
                          aria-pressed={isFav}
                          onClick={() => onToggleFavorite(mod.id)}
                          className="absolute top-4 right-4 z-10 w-7 h-7 rounded-full flex items-center justify-center border-none bg-transparent cursor-pointer transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                          style={{
                            color: isFav ? "#f59e0b" : "var(--text-tertiary)",
                          }}
                        >
                          <Star size={15} fill={isFav ? "#f59e0b" : "none"} />
                        </button>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
