import { useEffect, type RefObject } from "react";

interface UseDismissiblePopoverOptions {
  open: boolean;
  onClose: () => void;
  containerRef: RefObject<HTMLElement | null>;
  triggerRef?: RefObject<HTMLElement | null>;
}

/**
 * Handles outside-click (`mousedown`) and `Escape` key dismissal for floating popovers,
 * returning keyboard focus to the trigger button when closed via `Escape`.
 */
export function useDismissiblePopover({
  open,
  onClose,
  containerRef,
  triggerRef,
}: UseDismissiblePopoverOptions) {
  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (triggerRef?.current?.contains(target)) return;
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        requestAnimationFrame(() => triggerRef?.current?.focus());
      }
    };

    document.addEventListener("mousedown", handleMouseDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open, onClose, containerRef, triggerRef]);
}
