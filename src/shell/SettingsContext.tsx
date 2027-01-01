import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  applyFontSettingsToDocument,
  DEFAULT_FONT_SETTINGS,
  fetchInstalledFonts,
  isFontFamilyInstalled,
  loadFontSettings,
  sanitizeFontFamily,
  sanitizeFontSize,
  saveFontSettings,
  type FontFamilyInfo,
  type FontSettings,
} from "@/core/settings";

interface SettingsContextValue {
  settings: FontSettings;
  setFontSize: (nextSize: number) => void;
  setUiFontFamily: (family: string) => void;
  setCodeFontFamily: (family: string) => void;
  resetFontSettings: () => void;
  isDefaultFontSettings: boolean;
  installedFonts: FontFamilyInfo[] | null;
  fontsLoading: boolean;
  fontsError: string | null;
  loadFonts: (opts?: { force?: boolean }) => Promise<void>;
  uiFontUnavailable: boolean;
  codeFontUnavailable: boolean;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<FontSettings>(() =>
    loadFontSettings(),
  );
  const [installedFonts, setInstalledFonts] = useState<FontFamilyInfo[] | null>(
    null,
  );
  const [fontsLoading, setFontsLoading] = useState(false);
  const [fontsError, setFontsError] = useState<string | null>(null);

  const inFlightRef = useRef<Promise<void> | null>(null);

  const uiFontUnavailable = useMemo(
    () =>
      Boolean(
        settings.uiFontFamily &&
          installedFonts !== null &&
          !isFontFamilyInstalled(settings.uiFontFamily, installedFonts),
      ),
    [settings.uiFontFamily, installedFonts],
  );

  const codeFontUnavailable = useMemo(
    () =>
      Boolean(
        settings.codeFontFamily &&
          installedFonts !== null &&
          !isFontFamilyInstalled(settings.codeFontFamily, installedFonts),
      ),
    [settings.codeFontFamily, installedFonts],
  );

  // Sync CSS custom properties before paint to prevent FOUC and keep CodeMirror in sync
  useLayoutEffect(() => {
    applyFontSettingsToDocument(settings, {
      uiFontUnavailable,
      codeFontUnavailable,
    });
  }, [settings, uiFontUnavailable, codeFontUnavailable]);

  const setFontSize = useCallback((nextSize: number) => {
    const clean = sanitizeFontSize(nextSize);
    setSettings((prev) => {
      if (prev.fontSize === clean) return prev;
      const next = { ...prev, fontSize: clean };
      saveFontSettings(next);
      return next;
    });
  }, []);

  const setUiFontFamily = useCallback((family: string) => {
    const clean = sanitizeFontFamily(family);
    setSettings((prev) => {
      if (prev.uiFontFamily === clean) return prev;
      const next = { ...prev, uiFontFamily: clean };
      saveFontSettings(next);
      return next;
    });
  }, []);

  const setCodeFontFamily = useCallback((family: string) => {
    const clean = sanitizeFontFamily(family);
    setSettings((prev) => {
      if (prev.codeFontFamily === clean) return prev;
      const next = { ...prev, codeFontFamily: clean };
      saveFontSettings(next);
      return next;
    });
  }, []);

  const resetFontSettings = useCallback(() => {
    setSettings(DEFAULT_FONT_SETTINGS);
    saveFontSettings(DEFAULT_FONT_SETTINGS);
  }, []);

  const loadFonts = useCallback(async (opts?: { force?: boolean }) => {
    if (inFlightRef.current && !opts?.force) {
      return inFlightRef.current;
    }

    const task = (async () => {
      setFontsLoading(true);
      setFontsError(null);
      const resp = await fetchInstalledFonts();
      if (resp.ok && Array.isArray(resp.fonts)) {
        setInstalledFonts(resp.fonts);
        setFontsError(null);
      } else {
        setFontsError(
          resp.error?.message ?? "读取本机已安装字体列表失败，请重试。",
        );
      }
      setFontsLoading(false);
    })();

    inFlightRef.current = task;
    try {
      await task;
    } finally {
      if (inFlightRef.current === task) {
        inFlightRef.current = null;
      }
    }
  }, []);

  const isDefaultFontSettings =
    settings.fontSize === DEFAULT_FONT_SETTINGS.fontSize &&
    settings.uiFontFamily === DEFAULT_FONT_SETTINGS.uiFontFamily &&
    settings.codeFontFamily === DEFAULT_FONT_SETTINGS.codeFontFamily;

  const value = useMemo<SettingsContextValue>(
    () => ({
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
    }),
    [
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
    ],
  );

  return (
    <SettingsContext.Provider value={value}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useFontSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) {
    throw new Error("useFontSettings must be used within a SettingsProvider");
  }
  return ctx;
}
