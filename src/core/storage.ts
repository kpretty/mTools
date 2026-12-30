/**
 * Isolated per-tool preference storage (`mtools:prefs:<tool-id>`) and shell storage.
 * Enforces state isolation across modules as specified in PRD §2.2.2.
 */

export function loadToolPrefs<T extends Record<string, unknown>>(
  toolId: string,
  defaults: T,
): T {
  try {
    const raw = window.localStorage.getItem(`mtools:prefs:${toolId}`);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<T>;
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

export function saveToolPrefs<T extends Record<string, unknown>>(
  toolId: string,
  prefs: T,
): void {
  try {
    window.localStorage.setItem(`mtools:prefs:${toolId}`, JSON.stringify(prefs));
  } catch {
    // Ignore quota or storage restrictions cleanly
  }
}

export function loadShellState<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(`mtools:shell:${key}`);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveShellState<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(`mtools:shell:${key}`, JSON.stringify(value));
  } catch {
    // Ignore storage failures cleanly
  }
}
