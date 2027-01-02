import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { useDismissiblePopover } from "@/components/useDismissiblePopover";
import type { Md5Variant } from "./api";

export interface VariantOption {
  value: Md5Variant;
  label: string;
  badge: string;
  hint: string;
}

interface VariantSelectorProps {
  id: string;
  labelId: string;
  value: Md5Variant;
  options: readonly VariantOption[];
  onChange: (variant: Md5Variant) => void;
  isToolActive: boolean;
}

const VIEWPORT_MARGIN = 12;
const POPOVER_GAP = 6;
const MIN_POPOVER_WIDTH = 216;
const ESTIMATED_POPOVER_HEIGHT = 176;

export function VariantSelector({
  id,
  labelId,
  value,
  options,
  onChange,
  isToolActive,
}: VariantSelectorProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(() =>
    Math.max(
      0,
      options.findIndex((opt) => opt.value === value),
    ),
  );
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties>({
    position: "fixed",
    top: -9999,
    left: -9999,
    visibility: "hidden",
  });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);

  const listboxId = `${id}-listbox`;

  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value),
  );
  const selectedOption = options[selectedIndex] ?? options[0];

  const closePopover = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  useDismissiblePopover({
    open,
    onClose: () => closePopover(false),
    containerRef: popoverRef,
    triggerRef,
  });

  // Close cleanly if user switches to another tool tab
  useEffect(() => {
    if (!isToolActive && open) {
      setOpen(false);
    }
  }, [isToolActive, open]);

  const updatePopoverPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const triggerRect = trigger.getBoundingClientRect();
    const popoverRect = popoverRef.current?.getBoundingClientRect();

    const width = Math.max(
      triggerRect.width,
      Math.min(MIN_POPOVER_WIDTH, window.innerWidth - VIEWPORT_MARGIN * 2),
    );
    const measuredHeight =
      popoverRect && popoverRect.height > 0
        ? popoverRect.height
        : ESTIMATED_POPOVER_HEIGHT;

    const spaceBelow = window.innerHeight - triggerRect.bottom - VIEWPORT_MARGIN;
    const spaceAbove = triggerRect.top - VIEWPORT_MARGIN;

    // Prefer opening directly below trigger; flip above only when space below is insufficient
    // and there is more room above. Always clamp maxHeight so options stay visible.
    const openAbove =
      spaceBelow < measuredHeight + POPOVER_GAP && spaceAbove > spaceBelow;

    const availableHeight = Math.max(
      112,
      (openAbove ? spaceAbove : spaceBelow) - POPOVER_GAP,
    );
    const effectiveHeight = Math.min(measuredHeight, availableHeight);

    const top = openAbove
      ? Math.max(
          VIEWPORT_MARGIN,
          triggerRect.top - POPOVER_GAP - effectiveHeight,
        )
      : Math.min(
          window.innerHeight - VIEWPORT_MARGIN - effectiveHeight,
          triggerRect.bottom + POPOVER_GAP,
        );

    const maxLeft = Math.max(
      VIEWPORT_MARGIN,
      window.innerWidth - VIEWPORT_MARGIN - width,
    );
    const left = Math.min(
      Math.max(VIEWPORT_MARGIN, triggerRect.left),
      maxLeft,
    );

    setPopoverStyle({
      position: "fixed",
      top,
      left,
      minWidth: width,
      maxWidth: `calc(100vw - ${VIEWPORT_MARGIN * 2}px)`,
      maxHeight: availableHeight,
      visibility: "visible",
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;

    updatePopoverPosition();

    // Re-measure on the next frame once fonts/layout settle
    const rafId = window.requestAnimationFrame(updatePopoverPosition);
    const handleReposition = () => updatePopoverPosition();

    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, updatePopoverPosition]);

  // Move keyboard focus into the listbox when opening
  useEffect(() => {
    if (!open) return;
    window.requestAnimationFrame(() => {
      listboxRef.current?.focus({ preventScroll: true });
    });
  }, [open]);

  const scrollOptionIntoView = useCallback((index: number) => {
    const container = listboxRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(
      `[data-option-index="${index}"]`,
    );
    target?.scrollIntoView({ block: "nearest" });
  }, []);

  const openWithIndex = useCallback(
    (index: number) => {
      setActiveIndex(index);
      setOpen(true);
    },
    [],
  );

  const handleSelect = useCallback(
    (variant: Md5Variant) => {
      onChange(variant);
      closePopover(true);
    },
    [onChange, closePopover],
  );

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        openWithIndex(selectedIndex);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openWithIndex(selectedIndex);
      }
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) {
        closePopover(true);
      } else {
        openWithIndex(selectedIndex);
      }
    }
  };

  const handleListboxKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const count = options.length;
    if (count === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => {
        const next = (prev + 1) % count;
        scrollOptionIntoView(next);
        return next;
      });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => {
        const next = (prev - 1 + count) % count;
        scrollOptionIntoView(next);
        return next;
      });
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
      scrollOptionIntoView(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(count - 1);
      scrollOptionIntoView(count - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const chosen = options[activeIndex];
      if (chosen) {
        handleSelect(chosen.value);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closePopover(true);
    } else if (event.key === "Tab") {
      // Return focus to trigger before browser advances Tab in toolbar DOM order
      triggerRef.current?.focus();
      setOpen(false);
    }
  };

  const activeOptionId = `${listboxId}-option-${activeIndex}`;

  return (
    <div className="relative inline-flex items-center">
      <button
        id={id}
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (open) {
            closePopover(false);
          } else {
            openWithIndex(selectedIndex);
          }
        }}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-labelledby={`${labelId} ${id}`}
        className={`glass-btn justify-between gap-2 min-w-[116px] ${
          open ? "glass-btn-active" : ""
        }`}
      >
        <span className="truncate">{selectedOption.label}</span>
        <ChevronDown
          size={13.5}
          className={`shrink-0 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
          style={{
            color: open ? "var(--accent)" : "var(--text-tertiary)",
          }}
          aria-hidden="true"
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            style={popoverStyle}
            className="glass-l2 z-50 rounded-[13px] p-1.5 flex flex-col overflow-hidden"
          >
            <div
              id={listboxId}
              ref={listboxRef}
              role="listbox"
              tabIndex={-1}
              aria-labelledby={labelId}
              aria-activedescendant={activeOptionId}
              onKeyDown={handleListboxKeyDown}
              className="overflow-y-auto flex flex-col gap-0.5 outline-none"
            >
              {options.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === activeIndex;
                const optionId = `${listboxId}-option-${idx}`;

                return (
                  <button
                    key={opt.value}
                    id={optionId}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    data-option-index={idx}
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(e) => {
                      // Prevent blur race before click fires
                      e.preventDefault();
                    }}
                    onClick={() => handleSelect(opt.value)}
                    className="w-full px-2.5 py-1.5 rounded-[9px] border-none text-left flex items-center justify-between gap-3 cursor-pointer transition-colors"
                    style={{
                      background: isSelected
                        ? "var(--accent-soft)"
                        : isHighlighted
                          ? "var(--control-bg-hover)"
                          : "transparent",
                      color: isSelected
                        ? "var(--accent)"
                        : "var(--text-primary)",
                    }}
                  >
                    <span className="text-fs-label font-medium whitespace-nowrap">
                      {opt.label}
                    </span>
                    <span className="inline-flex items-center gap-1.5 shrink-0">
                      <span
                        className="font-mono-code text-fs-xs"
                        style={{
                          color: isSelected
                            ? "var(--accent)"
                            : "var(--text-tertiary)",
                          opacity: isSelected ? 0.85 : 1,
                        }}
                      >
                        {opt.hint}
                      </span>
                      <span
                        className="w-3.5 h-3.5 inline-flex items-center justify-center shrink-0"
                        aria-hidden="true"
                      >
                        {isSelected && <Check size={13} />}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
