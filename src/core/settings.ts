import { loadShellState, saveShellState } from "./storage";
import { invokeBackend, isTauriRuntime } from "./tauri-bridge";

export const DEFAULT_FONT_SIZE = 14;
export const MIN_FONT_SIZE = 8;
export const MAX_FONT_SIZE = 48;

export const DEFAULT_FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif';

export const DEFAULT_FONT_MONO =
  '"SF Mono", "JetBrains Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace';

export const FONT_SETTINGS_CHANGE_EVENT = "mtools:font-settings-change";

export interface FontFamilyInfo {
  /** CSS font-family name */
  family: string;
  /** User-friendly localized display name */
  displayName: string;
  /** Whether this font is monospace according to OS metadata */
  monospace: boolean;
  /** Optional number of weights/faces for this family */
  weights?: number;
}

export interface ShellListFontsResponse {
  ok: boolean;
  fonts?: FontFamilyInfo[];
  error?: {
    code: string;
    message: string;
  };
}

export interface FontSettings {
  fontSize: number;
  uiFontFamily: string;
  codeFontFamily: string;
}

export const DEFAULT_FONT_SETTINGS: FontSettings = {
  fontSize: DEFAULT_FONT_SIZE,
  uiFontFamily: "",
  codeFontFamily: "",
};

export type FontSizeValidationResult =
  | { ok: true; value: number }
  | { ok: false; message: string };

export function sanitizeFontSize(raw: unknown): number {
  if (
    typeof raw === "number" &&
    Number.isFinite(raw) &&
    Number.isInteger(raw) &&
    raw >= MIN_FONT_SIZE &&
    raw <= MAX_FONT_SIZE
  ) {
    return raw;
  }
  return DEFAULT_FONT_SIZE;
}

export function sanitizeFontFamily(raw: unknown): string {
  if (typeof raw !== "string") return "";
  // Strip ASCII control characters to prevent malformed CSS values
  return raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
}

export function validateFontSizeInput(raw: string): FontSizeValidationResult {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      message: `请输入 ${MIN_FONT_SIZE}–${MAX_FONT_SIZE} 之间的整数`,
    };
  }
  const parsed = Number(trimmed);
  if (
    !Number.isInteger(parsed) ||
    parsed < MIN_FONT_SIZE ||
    parsed > MAX_FONT_SIZE
  ) {
    return {
      ok: false,
      message: `请输入 ${MIN_FONT_SIZE}–${MAX_FONT_SIZE} 之间的整数`,
    };
  }
  return { ok: true, value: parsed };
}

export function escapeCssFontName(family: string): string {
  return family.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function formatCssFontFamily(
  family: string,
  fallbackStack: string,
): string {
  const cleaned = sanitizeFontFamily(family);
  if (!cleaned) return fallbackStack;
  return `"${escapeCssFontName(cleaned)}", ${fallbackStack}`;
}

export function loadFontSettings(): FontSettings {
  const rawSize = loadShellState<unknown>("fontSize", DEFAULT_FONT_SIZE);
  const rawUi = loadShellState<unknown>("uiFontFamily", "");
  const rawCode = loadShellState<unknown>("codeFontFamily", "");

  return {
    fontSize: sanitizeFontSize(rawSize),
    uiFontFamily: sanitizeFontFamily(rawUi),
    codeFontFamily: sanitizeFontFamily(rawCode),
  };
}

export function saveFontSettings(settings: FontSettings): void {
  saveShellState("fontSize", sanitizeFontSize(settings.fontSize));
  saveShellState("uiFontFamily", sanitizeFontFamily(settings.uiFontFamily));
  saveShellState("codeFontFamily", sanitizeFontFamily(settings.codeFontFamily));
}

export function isFontFamilyInstalled(
  family: string,
  installedFonts: readonly FontFamilyInfo[] | null,
): boolean {
  const cleaned = sanitizeFontFamily(family);
  if (!cleaned) return true;
  if (installedFonts !== null) {
    const target = cleaned.toLowerCase();
    return installedFonts.some(
      (font) =>
        font.family.toLowerCase() === target ||
        font.displayName.toLowerCase() === target,
    );
  }
  // When installedFonts hasn't been fetched yet, fall back cleanly to CSS fallback chain
  return true;
}

export function applyFontSettingsToDocument(
  settings: FontSettings,
  options?: {
    uiFontUnavailable?: boolean;
    codeFontUnavailable?: boolean;
  },
): void {
  if (typeof document === "undefined") return;

  const size = sanitizeFontSize(settings.fontSize);
  const uiFont = options?.uiFontUnavailable
    ? ""
    : sanitizeFontFamily(settings.uiFontFamily);
  const codeFont = options?.codeFontUnavailable
    ? ""
    : sanitizeFontFamily(settings.codeFontFamily);

  const root = document.documentElement;
  root.style.setProperty("--font-base-size", `${size}px`);
  root.setAttribute("data-font-size", String(size));
  root.style.setProperty(
    "--font-sans",
    formatCssFontFamily(uiFont, DEFAULT_FONT_SANS),
  );
  root.style.setProperty(
    "--font-mono",
    formatCssFontFamily(codeFont, DEFAULT_FONT_MONO),
  );
  root.setAttribute(
    "data-font-style",
    uiFont || codeFont ? "custom" : "default",
  );

  window.dispatchEvent(
    new CustomEvent<FontSettings>(FONT_SETTINGS_CHANGE_EVENT, {
      detail: { fontSize: size, uiFontFamily: uiFont, codeFontFamily: codeFont },
    }),
  );
}

export async function fetchInstalledFonts(
  timeoutMs = 5000,
): Promise<ShellListFontsResponse> {
  if (!isTauriRuntime()) {
    return {
      ok: false,
      error: {
        code: "NOT_TAURI_RUNTIME",
        message: "当前为浏览器预览模式，需在桌面端读取本机已安装字体列表。",
      },
    };
  }

  let timerId: number | undefined;
  try {
    const timeoutPromise = new Promise<ShellListFontsResponse>((resolve) => {
      timerId = window.setTimeout(() => {
        resolve({
          ok: false,
          error: {
            code: "FONT_LIST_TIMEOUT",
            message: "读取本机字体列表超时，请重试。",
          },
        });
      }, timeoutMs);
    });

    const result = await Promise.race([
      invokeBackend<ShellListFontsResponse>("shell_list_fonts"),
      timeoutPromise,
    ]);

    if (!result || typeof result.ok !== "boolean") {
      return {
        ok: false,
        error: {
          code: "INVALID_RESPONSE",
          message: "读取本机字体列表返回格式异常，请重试。",
        },
      };
    }

    return result;
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "INVOKE_FAILED",
        message:
          err instanceof Error ? err.message : "读取本机已安装字体列表失败。",
      },
    };
  } finally {
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
    }
  }
}
