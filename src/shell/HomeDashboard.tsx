import { useMemo, useState } from "react";
import { ArrowUpRight, Layers, Search, ShieldCheck, Star } from "lucide-react";
import {
  getActiveCategories,
  getAllToolModules,
} from "@/core/module-registry";
import { CATEGORY_DEFINITIONS, type ToolCategoryId, type ToolModuleManifest } from "@/core/types";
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

  const favoriteModules = useMemo(
    () => allModules.filter((m) => favorites.includes(m.id)),
    [allModules, favorites],
  );

  const groupedSections = useMemo(() => {
    if (activeFilter === "favorites") {
      return [
        {
          id: "favorites",
          label: "常用收藏",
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
          items: allModules.filter((m) => m.category === activeFilter),
        },
      ];
    }

    const sections: Array<{
      id: string;
      label: string;
      items: ToolModuleManifest[];
    }> = [];

    if (favoriteModules.length > 0) {
      sections.push({
        id: "favorites",
        label: "常用收藏",
        items: favoriteModules,
      });
    }

    for (const cat of categories) {
      const items = allModules.filter((m) => m.category === cat.id);
      if (items.length > 0) {
        sections.push({
          id: cat.id,
          label: cat.label,
          items,
        });
      }
    }
    return sections;
  }, [activeFilter, allModules, categories, favoriteModules]);

  return (
    <div className="h-full w-full overflow-y-auto px-7 py-6">
      <div className="max-w-[1180px] mx-auto flex flex-col gap-6">
        {/* Hero / Quick Header */}
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium px-2.5 py-1 rounded-full mb-2.5 glass-l2">
              <ShieldCheck size={13} style={{ color: "var(--accent)" }} />
              <span style={{ color: "var(--text-secondary)" }}>
                Rust 纯本地引擎 · 零网络上传 · 独立模块化架构
              </span>
            </div>
            <h1
              className="text-[26px] font-semibold tracking-tight m-0"
              style={{ color: "var(--text-primary)" }}
            >
              mTools 开发工作台
            </h1>
            <p
              className="text-[13.5px] m-0 mt-1"
              style={{ color: "var(--text-secondary)" }}
            >
              即开即用的本地开发效率工具箱，按模块完全隔离，点击卡片或按{" "}
              <kbd
                className="px-1.5 py-0.5 rounded text-[11.5px] font-mono-code"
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
            className="glass-l2 h-10 px-3.5 rounded-[12px] flex items-center gap-2.5 cursor-pointer text-left min-w-[240px] transition-transform hover:-translate-y-0.5"
          >
            <Search size={15} style={{ color: "var(--text-tertiary)" }} />
            <span
              className="flex-1 text-[13px]"
              style={{ color: "var(--text-tertiary)" }}
            >
              快速搜索工具…
            </span>
            <kbd
              className="text-[11px] px-1.5 py-0.5 rounded-md font-medium"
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

        {/* Category Filter Pills */}
        <nav className="flex items-center flex-wrap gap-2" aria-label="工具分类筛选">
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

          {categories.map((cat) => {
            const count = allModules.filter((m) => m.category === cat.id).length;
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

        {/* Grouped Navigation Card Grids */}
        <div className="flex flex-col gap-7 pb-8">
          {groupedSections.map((section) => (
            <section key={section.id} className="flex flex-col gap-3.5">
              <div className="flex items-center justify-between">
                <h2
                  className="text-[13px] font-semibold tracking-wide uppercase m-0 flex items-center gap-2"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <span>{section.label}</span>
                  <span
                    className="text-[11px] font-normal px-2 py-0.5 rounded-full"
                    style={{
                      background: "var(--control-bg)",
                      color: "var(--text-tertiary)",
                    }}
                  >
                    {section.items.length}
                  </span>
                </h2>
              </div>

              {section.items.length === 0 ? (
                <div
                  className="glass-l2 rounded-[16px] py-10 px-6 text-center text-[13px]"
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
                    return (
                      <article
                        key={`${section.id}-${mod.id}`}
                        className="glass-card group relative p-4.5 flex flex-col gap-3.5"
                      >
                        {/* Primary stretched button for opening the tool (sibling of favorite button, zero nested interactive elements) */}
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
                                className="text-[15px] font-semibold m-0 tracking-tight"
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
                              className="text-[12.5px] leading-relaxed m-0 mt-1.5"
                              style={{ color: "var(--text-secondary)" }}
                            >
                              {mod.description}
                            </p>
                          </div>

                          <div className="flex items-center justify-between pt-1 w-full">
                            <span
                              className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                              style={{
                                background: "var(--control-bg)",
                                border: "1px solid var(--control-border)",
                                color: "var(--text-secondary)",
                              }}
                            >
                              {catLabel}
                            </span>
                            <span
                              className="text-[11px] font-mono-code"
                              style={{ color: "var(--text-tertiary)" }}
                            >
                              {mod.id}
                            </span>
                          </div>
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
