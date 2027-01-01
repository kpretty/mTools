import { CheckCircle2, AlertCircle, RotateCcw, X } from "lucide-react";

export interface ToastNotice {
  id: number;
  tone?: "info" | "success" | "error";
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface ActionToastProps {
  notice: ToastNotice | null;
  onDismiss: () => void;
}

/**
 * Floating Liquid Glass toast bar with optional Undo / Restore action (UX-004, UX-009).
 */
export function ActionToast({ notice, onDismiss }: ActionToastProps) {
  if (!notice) return null;

  const tone = notice.tone ?? "info";
  const isError = tone === "error";
  const isSuccess = tone === "success";

  return (
    <div
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 max-w-[min(560px,calc(100vw-32px))]"
    >
      <div
        className="glass-l2 rounded-full pl-3.5 pr-2 py-1.5 flex items-center gap-2.5 text-fs-label shadow-lg"
        style={{
          borderColor: isError
            ? "var(--status-error-border)"
            : isSuccess
              ? "var(--status-success-border)"
              : "var(--glass-l2-border)",
        }}
      >
        {isError ? (
          <AlertCircle
            size={14}
            className="shrink-0"
            style={{ color: "var(--status-error-text)" }}
            aria-hidden="true"
          />
        ) : isSuccess ? (
          <CheckCircle2
            size={14}
            className="shrink-0"
            style={{ color: "var(--status-success-text)" }}
            aria-hidden="true"
          />
        ) : null}

        <span
          className="truncate select-text"
          style={{
            color: isError
              ? "var(--status-error-text)"
              : "var(--text-primary)",
          }}
        >
          {notice.message}
        </span>

        {notice.actionLabel && notice.onAction && (
          <button
            type="button"
            onClick={() => {
              notice.onAction?.();
              onDismiss();
            }}
            className="glass-btn glass-btn-active !min-h-6.5 !px-2.5 !rounded-full !text-fs-sub shrink-0"
          >
            <RotateCcw size={12} />
            <span>{notice.actionLabel}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onDismiss}
          aria-label="关闭提示"
          className="w-6 h-6 rounded-full flex items-center justify-center border-none bg-transparent cursor-pointer shrink-0 hover:bg-black/5 dark:hover:bg-white/10"
          style={{ color: "var(--text-tertiary)" }}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}
