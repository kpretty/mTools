import React, {
  Component,
  type ErrorInfo,
  type ReactNode,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Home, Monitor, Moon, Search, Settings, Sun, X } from "lucide-react";
import { getAllToolModules, getToolModuleById } from "@/core/module-registry";
import { loadShellState, saveShellState } from "@/core/storage";
import { isTauriRuntime } from "@/core/tauri-bridge";
import { ToolActiveContext } from "@/core/tool-context";
import { ToolIcon } from "@/components/ToolIcon";
import { CommandPalette } from "./CommandPalette";
import { HomeDashboard } from "./HomeDashboard";
import { SettingsPanel } from "./SettingsPanel";

type ThemePreference = "auto" | "light" | "dark";

const lazyComponentCache = new Map<
  string,
  React.LazyExoticComponent<React.ComponentType>
>();

function getLazyToolComponent(toolId: string) {
  const existing = lazyComponentCache.get(toolId);
  if (existing) return existing;
  const manifest = getToolModuleById(toolId);
  if (!manifest) return null;
  const comp = lazy(manifest.component);
  lazyComponentCache.set(toolId, comp);
  return comp;
}

class ModuleErrorBoundary extends Component<
  { toolName: string; children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[mTools] Module "${this.props.toolName}" crashed:`, error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="h-full w-full flex items-center justify-center p-8">
          <div className="glass-l2 max-w-md p-6 rounded-[18px] text-center">
            <h3
              className="text-fs-lg font-semibold m-0"
              style={{ color: "var(--status-error-text)" }}
            >
              模块 “{this.props.toolName}” 遇到异常
            </h3>
            <p
              className="text-fs-label mt-2 mb-4"
              style={{ color: "var(--text-secondary)" }}
            >
              由于模块完全隔离，其他工具不受影响。{this.state.error.message}
            </p>
            <button
              type="button"
              className="glass-btn glass-btn-primary"
              onClick={() => this.setState({ error: null })}
            >
              重新加载该模块
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function ShellLayout() {
  const [themePref, setThemePref] = useState<ThemePreference>(() =>
    loadShellState<ThemePreference>("theme", "auto"),
  );
  const [favorites, setFavorites] = useState<string[]>(() =>
    loadShellState<string[]>("favorites", []),
  );
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<string | "home">("home");
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsTriggerRef = useRef<HTMLButtonElement | null>(null);

  const inTauri = useMemo(() => isTauriRuntime(), []);

  // Mark desktop runtime class on <html> for L0 transparency vs browser ambient mesh
  useEffect(() => {
    document.documentElement.classList.toggle("is-tauri", inTauri);
  }, [inTauri]);

  // Apply theme (auto follows OS prefers-color-scheme)
  useEffect(() => {
    saveShellState("theme", themePref);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");

    const syncTheme = () => {
      const resolved =
        themePref === "auto" ? (mq.matches ? "dark" : "light") : themePref;
      document.documentElement.setAttribute("data-theme", resolved);
    };

    syncTheme();
    mq.addEventListener("change", syncTheme);
    return () => mq.removeEventListener("change", syncTheme);
  }, [themePref]);

  const toggleFavorite = useCallback((toolId: string) => {
    setFavorites((prev) => {
      const next = prev.includes(toolId)
        ? prev.filter((id) => id !== toolId)
        : [...prev, toolId];
      saveShellState("favorites", next);
      return next;
    });
  }, []);

  const openTool = useCallback((toolId: string) => {
    if (!getToolModuleById(toolId)) return;
    setOpenTabs((prev) => (prev.includes(toolId) ? prev : [...prev, toolId]));
    setActiveTab(toolId);
  }, []);

  const closeTab = useCallback((toolId: string) => {
    setOpenTabs((prev) => {
      const idx = prev.indexOf(toolId);
      if (idx === -1) return prev;
      const next = prev.filter((id) => id !== toolId);
      setActiveTab((current) => {
        if (current !== toolId) return current;
        if (next.length === 0) return "home";
        return next[Math.min(idx, next.length - 1)];
      });
      return next;
    });
  }, []);

  // Global keyboard shortcuts (PRD §5)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;

      const key = e.key.toLowerCase();
      // Cmd/Ctrl + K: global tool search
      if (key === "k") {
        e.preventDefault();
        setSettingsOpen(false);
        setSearchOpen((open) => !open);
        return;
      }

      // Cmd/Ctrl + W: close active tool tab
      if (key === "w" && activeTab !== "home") {
        e.preventDefault();
        closeTab(activeTab);
        return;
      }

      // Cmd/Ctrl + Shift + C: copy current active module output
      if (key === "c" && e.shiftKey && activeTab !== "home") {
        e.preventDefault();
        window.dispatchEvent(
          new CustomEvent("mtools:copy-result", {
            detail: { toolId: activeTab },
          }),
        );
        return;
      }

      // Cmd/Ctrl + 1..9: quick open tool module by order (UX-003)
      if (!e.shiftKey && !e.altKey && key >= "1" && key <= "9") {
        const index = Number(key) - 1;
        const mod = getAllToolModules()[index];
        if (mod) {
          e.preventDefault();
          openTool(mod.id);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, closeTab, openTool]);

  return (
    <div className="h-full w-full flex flex-col overflow-hidden">
      {/* L1 Top Navigation Bar with macOS Overlay Titlebar Safe Area */}
      <header
        data-tauri-drag-region
        className={`glass-l1 min-h-12 py-1 shrink-0 border-b flex items-center flex-wrap gap-2 pr-3 select-none relative z-50 ${
          inTauri ? "pl-[80px]" : "pl-3"
        }`}
      >
        {/* Home Navigation Button */}
        <button
          type="button"
          onClick={() => setActiveTab("home")}
          title="返回导航首页"
          aria-pressed={activeTab === "home"}
          className={`glass-btn !min-h-7.5 !px-2.5 shrink-0 ${
            activeTab === "home" ? "glass-btn-active" : ""
          }`}
        >
          <Home size={14} />
          <span className="hidden sm:inline">导航</span>
        </button>

        {/* Open Tool Tabs (tablist with sibling tab button + close button — zero nested buttons) */}
        <div
          data-tauri-drag-region
          role="tablist"
          aria-label="已打开的工具标签"
          className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1"
        >
          {openTabs.map((toolId) => {
            const manifest = getToolModuleById(toolId);
            if (!manifest) return null;
            const isActive = activeTab === toolId;
            return (
              <div
                key={toolId}
                className="group flex items-center min-h-7.5 py-0.5 rounded-[9px] text-fs-label font-medium shrink-0 border transition-all"
                style={{
                  background: isActive
                    ? "var(--segment-active-bg)"
                    : "transparent",
                  borderColor: isActive
                    ? "var(--glass-l2-border)"
                    : "transparent",
                  color: isActive
                    ? "var(--text-primary)"
                    : "var(--text-secondary)",
                  boxShadow: isActive ? "var(--segment-active-shadow)" : "none",
                }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(toolId)}
                  className="flex items-center gap-1.5 h-full pl-2.5 pr-1 bg-transparent border-none text-inherit font-inherit cursor-pointer outline-none rounded-l-[9px]"
                >
                  <ToolIcon
                    name={manifest.icon}
                    size={13.5}
                    className="shrink-0"
                  />
                  <span className="max-w-[140px] truncate">{manifest.name}</span>
                </button>
                <button
                  type="button"
                  title="关闭标签 (⌘W)"
                  aria-label={`关闭 ${manifest.name}`}
                  onClick={() => closeTab(toolId)}
                  className="w-5 h-5 mr-1 rounded-full flex items-center justify-center border-none bg-transparent cursor-pointer opacity-60 hover:opacity-100 hover:bg-black/10 dark:hover:bg-white/15"
                  style={{ color: "inherit" }}
                >
                  <X size={11.5} />
                </button>
              </div>
            );
          })}
        </div>

        {/* Center/Right Quick Search Pill: hidden on Home to avoid duplicate search entry with Hero (UX-003) */}
        {activeTab !== "home" && (
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            title="全局搜索工具 (⌘K)"
            aria-label="全局搜索工具"
            className="glass-btn !min-h-8 !px-2.5 shrink-0 gap-2"
            style={{ color: "var(--text-secondary)" }}
          >
            <Search size={13.5} />
            <span className="hidden md:inline text-fs-sub">搜索工具</span>
            <kbd
              className="text-fs-xs px-1 py-0.5 rounded font-mono-code"
              style={{
                background: "var(--segment-track)",
                color: "var(--text-tertiary)",
              }}
            >
              ⌘K
            </kbd>
          </button>
        )}

        {/* Theme Switcher: Auto / Light / Dark (UX-011 larger hit target, BUG-009 radiogroup) */}
        <div
          className="glass-segment shrink-0"
          role="radiogroup"
          aria-label="外观主题切换"
        >
          <button
            type="button"
            role="radio"
            aria-checked={themePref === "auto"}
            aria-label="跟随系统外观"
            title="跟随系统外观"
            data-active={themePref === "auto"}
            onClick={() => setThemePref("auto")}
            className="glass-segment-item !px-2.5 !min-h-7"
          >
            <Monitor size={14} />
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={themePref === "light"}
            aria-label="浅色模式"
            title="浅色模式"
            data-active={themePref === "light"}
            onClick={() => setThemePref("light")}
            className="glass-segment-item !px-2.5 !min-h-7"
          >
            <Sun size={14} />
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={themePref === "dark"}
            aria-label="深色模式"
            title="深色模式"
            data-active={themePref === "dark"}
            onClick={() => setThemePref("dark")}
            className="glass-segment-item !px-2.5 !min-h-7"
          >
            <Moon size={14} />
          </button>
        </div>

        {/* Global Settings Entry (PRD-SETTINGS-001 §2.1) */}
        <button
          ref={settingsTriggerRef}
          type="button"
          onClick={() => {
            setSearchOpen(false);
            setSettingsOpen((prev) => !prev);
          }}
          aria-label="打开设置"
          title="设置"
          aria-haspopup="dialog"
          aria-expanded={settingsOpen}
          className={`glass-btn !min-h-8 !px-2.5 shrink-0 ${
            settingsOpen ? "glass-btn-active" : ""
          }`}
        >
          <Settings size={15} />
        </button>
      </header>

      {/* Main Content Area: Home Dashboard + Persistent Mounted Tool Tabs */}
      <main className="relative flex-1 min-h-0 overflow-hidden">
        {/* Navigation Home */}
        <div
          className="h-full w-full"
          style={{ display: activeTab === "home" ? "block" : "none" }}
        >
          <HomeDashboard
            favorites={favorites}
            onToggleFavorite={toggleFavorite}
            onOpenTool={openTool}
            onOpenSearch={() => setSearchOpen(true)}
          />
        </div>

        {/* Keep opened tabs mounted so switching never discards user input or options */}
        {openTabs.map((toolId) => {
          const manifest = getToolModuleById(toolId);
          const ToolComponent = getLazyToolComponent(toolId);
          if (!manifest || !ToolComponent) return null;

          const isActive = activeTab === toolId;
          return (
            <div
              key={toolId}
              role="tabpanel"
              aria-label={manifest.name}
              className="h-full w-full flex flex-col overflow-hidden"
              style={{ display: isActive ? "flex" : "none" }}
            >
              <ToolActiveContext.Provider value={isActive}>
                <ModuleErrorBoundary toolName={manifest.name}>
                  <Suspense
                    fallback={
                      <div
                        className="h-full w-full flex items-center justify-center text-fs-body"
                        style={{ color: "var(--text-tertiary)" }}
                      >
                        正在加载 {manifest.name}…
                      </div>
                    }
                  >
                    <ToolComponent />
                  </Suspense>
                </ModuleErrorBoundary>
              </ToolActiveContext.Provider>
            </div>
          );
        })}
      </main>

      {/* Global Cmd/Ctrl + K Command Palette */}
      <CommandPalette
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelectTool={openTool}
        favorites={favorites}
      />

      {/* Global Settings Panel */}
      <SettingsPanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        triggerRef={settingsTriggerRef}
      />
    </div>
  );
}
