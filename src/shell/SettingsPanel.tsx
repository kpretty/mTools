import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { Minus, Plus, RotateCcw, Type, X } from "lucide-react";
import {
  DEFAULT_FONT_MONO,
  DEFAULT_FONT_SANS,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  validateFontSizeInput,
} from "@/core/settings";
import { FontFamilySelector } from "./FontFamilySelector";
import { useFontSettings } from "./SettingsContext";

interface SettingsPanelProps {
  open: boolean;
  onClose: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
}

export function SettingsPanel({
  open,
  onClose,
  triggerRef,
}: SettingsPanelProps) {
  const {
    settings,
    setFontSize,
    setUiFontFamily,
    setCodeFontFamily,
    resetFontSettings,
    isDefaultFontSettings,
    installedFonts,
    fontsLoading,
    fontsError,
    loadFonts,
    uiFontUnavailable,
    codeFontUnavailable,
  } = useFontSettings();

  const [draftSize, setDraftSize] = useState<string>(() =>
    String(settings.fontSize),
  );
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [panelTop, setPanelTop] = useState<number>(56);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const sizeInputRef = useRef<HTMLInputElement | null>(null);

  // Dynamically anchor panel right below the trigger button so wrapped headers at large font sizes never overlap
  useEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect && rect.bottom > 0) {
        setPanelTop(Math.max(56, Math.round(rect.bottom + 8)));
      }
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
  }, [open, triggerRef, settings.fontSize]);

  // Keep draft synced with external state (e.g. steppers or reset)
  useEffect(() => {
    setDraftSize(String(settings.fontSize));
    setSizeError(null);
  }, [settings.fontSize]);

  // Fetch installed system fonts on demand whenever panel opens (ensures newly installed fonts appear)
  useEffect(() => {
    if (!open) return;
    void loadFonts();
  }, [open, loadFonts]);

  // Focus first control when panel opens
  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => {
      sizeInputRef.current?.focus();
    });
  }, [open]);

  // Escape key dismissal (bubbles only if nested selector didn't stopPropagation)
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        requestAnimationFrame(() => triggerRef.current?.focus());
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose, triggerRef]);

  if (!open) return null;

  const invalidMessage = `请输入 ${MIN_FONT_SIZE}–${MAX_FONT_SIZE} 之间的整数`;

  const handleSizeInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.value;
    setDraftSize(raw);

    if (event.target.validity.badInput) {
      setSizeError(invalidMessage);
      return;
    }

    const result = validateFontSizeInput(raw);
    if (result.ok) {
      setSizeError(null);
      setFontSize(result.value);
    } else {
      setSizeError(result.message);
    }
  };

  const handleSizeInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      const result = validateFontSizeInput(draftSize);
      if (result.ok) {
        setSizeError(null);
        setFontSize(result.value);
      } else {
        setSizeError(result.message);
      }
      return;
    }

    // Surface immediate inline feedback when typing non-numeric characters into number input
    if (
      event.key.length === 1 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !/[0-9]/.test(event.key)
    ) {
      setSizeError(invalidMessage);
    }
  };

  const handleSizeInputBlur = () => {
    const result = validateFontSizeInput(draftSize);
    if (result.ok) {
      setSizeError(null);
      setFontSize(result.value);
      setDraftSize(String(result.value));
    } else {
      // Revert to last valid font size on blur without persisting invalid input
      setDraftSize(String(settings.fontSize));
      setSizeError(null);
    }
  };

  const stepFontSize = (delta: number) => {
    const next = Math.min(
      MAX_FONT_SIZE,
      Math.max(MIN_FONT_SIZE, settings.fontSize + delta),
    );
    setSizeError(null);
    setDraftSize(String(next));
    setFontSize(next);
  };

  const handleReset = () => {
    resetFontSettings();
    setSizeError(null);
  };

  return (
    <>
      {/* Click-outside backdrop */}
      <div
        aria-hidden="true"
        className="fixed inset-0 z-40"
        style={{ background: "rgba(0, 0, 0, 0.14)" }}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) {
            onClose();
          }
        }}
      />

      {/* L2 Floating Settings Card */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby="settings-panel-title"
        className="glass-l2 fixed right-3 z-50 w-[min(420px,calc(100vw-24px))] rounded-[15px] flex flex-col overflow-hidden"
        style={{
          top: `${panelTop}px`,
          maxHeight: `calc(100vh - ${panelTop + 16}px)`,
        }}
      >
        {/* Panel Header */}
        <div
          className="px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0"
          style={{ borderColor: "var(--glass-l1-hairline)" }}
        >
          <h2
            id="settings-panel-title"
            className="text-fs-lg font-semibold m-0"
            style={{ color: "var(--text-primary)" }}
          >
            设置
          </h2>
          <button
            type="button"
            onClick={() => {
              onClose();
              requestAnimationFrame(() => triggerRef.current?.focus());
            }}
            aria-label="关闭设置"
            title="关闭 (Esc)"
            className="w-7 h-7 rounded-full flex items-center justify-center border-none bg-transparent cursor-pointer shrink-0 hover:bg-black/5 dark:hover:bg-white/10"
            style={{ color: "var(--text-secondary)" }}
          >
            <X size={15} />
          </button>
        </div>

        {/* Scrollable Extensible Sections */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 flex flex-col gap-5">
          {/* Section: Font */}
          <section
            aria-labelledby="settings-section-font"
            className="flex flex-col gap-4"
          >
            <div className="flex items-center gap-1.5">
              <Type
                size={14}
                style={{ color: "var(--accent)" }}
                aria-hidden="true"
              />
              <h3
                id="settings-section-font"
                className="text-fs-body font-semibold m-0 tracking-wide"
                style={{ color: "var(--text-secondary)" }}
              >
                字体
              </h3>
            </div>

            {/* Base Font Size Control */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2 flex-wrap">
                <label
                  htmlFor="settings-font-size-input"
                  className="text-fs-body font-medium"
                  style={{ color: "var(--text-primary)" }}
                >
                  基准字号
                </label>
                <span
                  className="text-fs-sm"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  {MIN_FONT_SIZE}–{MAX_FONT_SIZE} px
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => stepFontSize(-1)}
                  disabled={settings.fontSize <= MIN_FONT_SIZE}
                  aria-label="减小基准字号"
                  title="减小 1px"
                  className="glass-btn !px-2.5 shrink-0"
                >
                  <Minus size={14} />
                </button>

                <div className="relative flex-1 min-w-[110px] flex items-center">
                  <input
                    ref={sizeInputRef}
                    id="settings-font-size-input"
                    type="number"
                    inputMode="numeric"
                    min={MIN_FONT_SIZE}
                    max={MAX_FONT_SIZE}
                    step={1}
                    value={draftSize}
                    onChange={handleSizeInputChange}
                    onKeyDown={handleSizeInputKeyDown}
                    onBlur={handleSizeInputBlur}
                    aria-label="基准字号（像素）"
                    aria-invalid={Boolean(sizeError)}
                    aria-describedby="settings-font-size-feedback"
                    className="glass-input w-full !pr-9 font-mono-code tabular-nums"
                    style={{
                      borderColor: sizeError
                        ? "var(--status-error-border)"
                        : undefined,
                    }}
                  />
                  <span
                    aria-hidden="true"
                    className="absolute right-3 text-fs-sub pointer-events-none select-none font-mono-code"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    px
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => stepFontSize(1)}
                  disabled={settings.fontSize >= MAX_FONT_SIZE}
                  aria-label="增大基准字号"
                  title="增大 1px"
                  className="glass-btn !px-2.5 shrink-0"
                >
                  <Plus size={14} />
                </button>
              </div>

              <div
                id="settings-font-size-feedback"
                aria-live="polite"
                className="text-fs-sm min-h-[1.25em]"
                style={{
                  color: sizeError
                    ? "var(--status-error-text)"
                    : "var(--text-tertiary)",
                }}
              >
                {sizeError ?? "界面文字与代码区将按此基准比例同步缩放"}
              </div>
            </div>

            {/* UI Font Family Selector */}
            <FontFamilySelector
              id="settings-ui-font-trigger"
              label="界面字体"
              description="作用于界面文本"
              value={settings.uiFontFamily}
              baseFontSize={settings.fontSize}
              onChange={setUiFontFamily}
              fonts={installedFonts}
              loading={fontsLoading}
              error={fontsError}
              onRetry={() => void loadFonts({ force: true })}
              preferMonospace={false}
              unavailable={uiFontUnavailable}
              fallbackStack={DEFAULT_FONT_SANS}
              previewText="Aa 示例 123"
            />

            {/* Code Font Family Selector */}
            <FontFamilySelector
              id="settings-code-font-trigger"
              label="代码字体"
              description="等宽字体优先"
              value={settings.codeFontFamily}
              baseFontSize={settings.fontSize}
              onChange={setCodeFontFamily}
              fonts={installedFonts}
              loading={fontsLoading}
              error={fontsError}
              onRetry={() => void loadFonts({ force: true })}
              preferMonospace={true}
              unavailable={codeFontUnavailable}
              fallbackStack={DEFAULT_FONT_MONO}
              previewText="Aa 示例 123 {} =>"
            />
          </section>
        </div>

        {/* Panel Footer */}
        <div
          className="px-4 py-2.5 border-t flex items-center justify-between gap-2 shrink-0 flex-wrap"
          style={{ borderColor: "var(--glass-l1-hairline)" }}
        >
          <span
            className="text-fs-sm"
            style={{ color: "var(--text-tertiary)" }}
          >
            更改即时生效并自动保存
          </span>
          <button
            type="button"
            onClick={handleReset}
            disabled={isDefaultFontSettings}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[8px] border-none bg-transparent text-fs-sub font-medium cursor-pointer transition-colors hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-45 disabled:cursor-not-allowed"
            style={{ color: "var(--accent)" }}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>恢复默认</span>
          </button>
        </div>
      </div>
    </>
  );
}
