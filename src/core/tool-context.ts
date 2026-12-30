import { createContext, useContext } from "react";

/**
 * Provides whether the current mounted tool tab is the actively visible tab.
 * Because the shell preserves tab state by keeping opened modules mounted,
 * modules should check `useIsToolActive()` before handling global window shortcuts.
 */
export const ToolActiveContext = createContext<boolean>(true);

export function useIsToolActive(): boolean {
  return useContext(ToolActiveContext);
}
