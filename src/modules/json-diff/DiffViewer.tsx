import { useEffect, useMemo, useRef, useState } from "react";
import { UnfoldVertical } from "lucide-react";
import type { DiffLine, InlineHighlight } from "./api";

export type DiffViewLayout = "split" | "unified";

interface DiffViewerProps {
  lines: DiffLine[];
  layout: DiffViewLayout;
  foldUnchanged: boolean;
  contextLines?: number;
  activeHunkIndex: number;
  emptyMessage?: string;
  onHunkCountChange?: (count: number) => void;
}

type RenderBlock =
  | { type: "line"; line: DiffLine; index: number; hunkId: number | null }
  | { type: "fold"; id: string; startIdx: number; endIdx: number; count: number };

function renderHighlightedText(
  text: string | undefined,
  highlights: InlineHighlight[] | undefined,
  kind: "insert" | "delete",
) {
  if (text === undefined) return "\u00A0";
  if (!highlights || highlights.length === 0) {
    return text.length === 0 ? "\u00A0" : text;
  }

  const nodes: React.ReactNode[] = [];
  let cursor = 0;

  for (let i = 0; i < highlights.length; i++) {
    const h = highlights[i];
    const start = Math.max(cursor, Math.min(h.start, text.length));
    const end = Math.max(start, Math.min(h.end, text.length));
    if (start > cursor) {
      nodes.push(<span key={`t-${i}`}>{text.slice(cursor, start)}</span>);
    }
    if (end > start) {
      nodes.push(
        <mark
          key={`h-${i}`}
          className="rounded-[3px] px-[1px] text-inherit"
          style={{
            background:
              kind === "insert"
                ? "var(--diff-add-inline)"
                : "var(--diff-del-inline)",
          }}
        >
          {text.slice(start, end)}
        </mark>,
      );
    }
    cursor = end;
  }

  if (cursor < text.length) {
    nodes.push(<span key="tail">{text.slice(cursor)}</span>);
  }

  return nodes.length > 0 ? nodes : "\u00A0";
}

export function DiffViewer({
  lines,
  layout,
  foldUnchanged,
  contextLines = 3,
  activeHunkIndex,
  emptyMessage,
  onHunkCountChange,
}: DiffViewerProps) {
  const [expandedFoldIds, setExpandedFoldIds] = useState<Set<string>>(
    () => new Set(),
  );
  const hunkRowRefs = useRef<Map<number, HTMLElement>>(new Map());

  // Reset per-fold manual expansions when lines change
  useEffect(() => {
    setExpandedFoldIds(new Set());
  }, [lines, foldUnchanged]);

  const { blocks, hunkCount } = useMemo(() => {
    if (lines.length === 0) {
      return { blocks: [] as RenderBlock[], hunkCount: 0 };
    }

    // Tag contiguous changed ranges with hunk IDs
    const lineHunkIds: Array<number | null> = new Array(lines.length).fill(null);
    let currentHunk = -1;
    let inChange = false;

    for (let i = 0; i < lines.length; i++) {
      if (lines[i].kind !== "equal") {
        if (!inChange) {
          currentHunk += 1;
          inChange = true;
        }
        lineHunkIds[i] = currentHunk;
      } else {
        inChange = false;
      }
    }

    const totalHunks = currentHunk + 1;

    if (!foldUnchanged || totalHunks === 0) {
      return {
        blocks: lines.map((line, index) => ({
          type: "line" as const,
          line,
          index,
          hunkId: lineHunkIds[index],
        })),
        hunkCount: totalHunks,
      };
    }

    // Determine visible lines within `contextLines` of any changed line
    const visible = new Array<boolean>(lines.length).fill(false);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].kind !== "equal") {
        const start = Math.max(0, i - contextLines);
        const end = Math.min(lines.length - 1, i + contextLines);
        for (let j = start; j <= end; j++) {
          visible[j] = true;
        }
      }
    }

    const result: RenderBlock[] = [];
    let i = 0;
    while (i < lines.length) {
      if (visible[i]) {
        result.push({
          type: "line",
          line: lines[i],
          index: i,
          hunkId: lineHunkIds[i],
        });
        i += 1;
      } else {
        const start = i;
        while (i < lines.length && !visible[i]) {
          i += 1;
        }
        const count = i - start;
        const foldId = `fold-${start}-${i}`;
        // Avoid folding tiny 1-2 line gaps
        if (count <= 2 || expandedFoldIds.has(foldId)) {
          for (let j = start; j < i; j++) {
            result.push({
              type: "line",
              line: lines[j],
              index: j,
              hunkId: null,
            });
          }
        } else {
          result.push({
            type: "fold",
            id: foldId,
            startIdx: start,
            endIdx: i,
            count,
          });
        }
      }
    }

    return { blocks: result, hunkCount: totalHunks };
  }, [lines, foldUnchanged, contextLines, expandedFoldIds]);

  useEffect(() => {
    onHunkCountChange?.(hunkCount);
  }, [hunkCount, onHunkCountChange]);

  // Smoothly scroll to the active diff hunk on F7 / Shift+F7 navigation
  useEffect(() => {
    if (activeHunkIndex < 0 || hunkCount === 0) return;
    const el = hunkRowRefs.current.get(activeHunkIndex);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeHunkIndex, hunkCount, layout]);

  hunkRowRefs.current.clear();

  const registerHunkRef = (hunkId: number | null) => (el: HTMLElement | null) => {
    if (hunkId !== null && el && !hunkRowRefs.current.has(hunkId)) {
      hunkRowRefs.current.set(hunkId, el);
    }
  };

  const expandFold = (id: string) => {
    setExpandedFoldIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  if (lines.length === 0) {
    return (
      <div
        className="h-full w-full flex items-center justify-center text-[13px] px-4 text-center"
        style={{ color: "var(--text-tertiary)" }}
      >
        {emptyMessage ?? "在上方左右两栏粘贴 JSON，即刻呈现类 Git Diff 颜色高亮对比"}
      </div>
    );
  }

  return (
    <div className="h-full w-full overflow-auto font-mono-code text-[12.5px] leading-[1.6]">
      {layout === "split" ? (
        <div className="min-w-[640px]">
          {blocks.map((block) => {
            if (block.type === "fold") {
              return (
                <button
                  key={block.id}
                  type="button"
                  onClick={() => expandFold(block.id)}
                  className="w-full py-1 px-3 flex items-center justify-center gap-2 text-[11.5px] border-y cursor-pointer transition-colors hover:brightness-95"
                  style={{
                    background: "var(--diff-fold-bg)",
                    borderColor: "var(--glass-l3-border)",
                    color: "var(--text-secondary)",
                    fontFamily: "var(--font-sans)",
                  }}
                >
                  <UnfoldVertical size={13} />
                  <span>展开未变更的 {block.count} 行</span>
                </button>
              );
            }

            const { line, hunkId } = block;
            const isActiveHunk =
              hunkId !== null && hunkId === activeHunkIndex;

            const leftBg =
              line.kind === "delete" || line.kind === "replace"
                ? "var(--diff-del-bg)"
                : "transparent";
            const rightBg =
              line.kind === "insert" || line.kind === "replace"
                ? "var(--diff-add-bg)"
                : "transparent";

            const leftGutterBg =
              line.kind === "delete" || line.kind === "replace"
                ? "var(--diff-del-gutter)"
                : "var(--glass-l3-gutter-bg)";
            const rightGutterBg =
              line.kind === "insert" || line.kind === "replace"
                ? "var(--diff-add-gutter)"
                : "var(--glass-l3-gutter-bg)";

            return (
              <div
                key={`split-${block.index}`}
                ref={registerHunkRef(hunkId)}
                className="grid grid-cols-2"
                style={{
                  boxShadow: isActiveHunk
                    ? "inset 3px 0 0 var(--diff-active-ring)"
                    : undefined,
                }}
              >
                {/* Left Side */}
                <div
                  className="flex min-w-0 border-r"
                  style={{
                    background: leftBg,
                    borderColor: "var(--glass-l3-border)",
                  }}
                >
                  <span
                    className="w-10 shrink-0 text-right pr-2 select-none text-[11px]"
                    style={{
                      background: leftGutterBg,
                      color: "var(--text-tertiary)",
                    }}
                  >
                    {line.leftLineNo ?? ""}
                  </span>
                  <span
                    className="w-5 shrink-0 text-center select-none font-semibold"
                    style={{
                      color:
                        line.kind === "delete" || line.kind === "replace"
                          ? "var(--diff-del-text)"
                          : "var(--text-tertiary)",
                    }}
                  >
                    {line.kind === "delete"
                      ? "-"
                      : line.kind === "replace"
                        ? "~"
                        : " "}
                  </span>
                  <pre className="m-0 py-[1px] pr-2 flex-1 whitespace-pre-wrap break-all font-mono-code">
                    {renderHighlightedText(
                      line.leftText,
                      line.leftHighlights,
                      "delete",
                    )}
                  </pre>
                </div>

                {/* Right Side */}
                <div
                  className="flex min-w-0"
                  style={{ background: rightBg }}
                >
                  <span
                    className="w-10 shrink-0 text-right pr-2 select-none text-[11px]"
                    style={{
                      background: rightGutterBg,
                      color: "var(--text-tertiary)",
                    }}
                  >
                    {line.rightLineNo ?? ""}
                  </span>
                  <span
                    className="w-5 shrink-0 text-center select-none font-semibold"
                    style={{
                      color:
                        line.kind === "insert" || line.kind === "replace"
                          ? "var(--diff-add-text)"
                          : "var(--text-tertiary)",
                    }}
                  >
                    {line.kind === "insert"
                      ? "+"
                      : line.kind === "replace"
                        ? "~"
                        : " "}
                  </span>
                  <pre className="m-0 py-[1px] pr-2 flex-1 whitespace-pre-wrap break-all font-mono-code">
                    {renderHighlightedText(
                      line.rightText,
                      line.rightHighlights,
                      "insert",
                    )}
                  </pre>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Unified Inline Git Diff Layout */
        <div>
          {blocks.map((block) => {
            if (block.type === "fold") {
              return (
                <button
                  key={block.id}
                  type="button"
                  onClick={() => expandFold(block.id)}
                  className="w-full py-1 px-3 flex items-center justify-center gap-2 text-[11.5px] border-y cursor-pointer transition-colors hover:brightness-95"
                  style={{
                    background: "var(--diff-fold-bg)",
                    borderColor: "var(--glass-l3-border)",
                    color: "var(--text-secondary)",
                    fontFamily: "var(--font-sans)",
                  }}
                >
                  <UnfoldVertical size={13} />
                  <span>展开未变更的 {block.count} 行</span>
                </button>
              );
            }

            const { line, hunkId } = block;
            const isActiveHunk =
              hunkId !== null && hunkId === activeHunkIndex;

            if (line.kind === "replace") {
              return (
                <div
                  key={`uni-${block.index}`}
                  ref={registerHunkRef(hunkId)}
                  style={{
                    boxShadow: isActiveHunk
                      ? "inset 3px 0 0 var(--diff-active-ring)"
                      : undefined,
                  }}
                >
                  <div
                    className="flex min-w-0"
                    style={{ background: "var(--diff-del-bg)" }}
                  >
                    <span
                      className="w-10 shrink-0 text-right pr-2 select-none text-[11px]"
                      style={{
                        background: "var(--diff-del-gutter)",
                        color: "var(--text-tertiary)",
                      }}
                    >
                      {line.leftLineNo ?? ""}
                    </span>
                    <span
                      className="w-10 shrink-0 text-right pr-2 select-none text-[11px] border-r"
                      style={{
                        background: "var(--diff-del-gutter)",
                        borderColor: "var(--glass-l3-border)",
                        color: "var(--text-tertiary)",
                      }}
                    />
                    <span
                      className="w-5 shrink-0 text-center select-none font-semibold"
                      style={{ color: "var(--diff-del-text)" }}
                    >
                      -
                    </span>
                    <pre className="m-0 py-[1px] pr-3 flex-1 whitespace-pre-wrap break-all font-mono-code">
                      {renderHighlightedText(
                        line.leftText,
                        line.leftHighlights,
                        "delete",
                      )}
                    </pre>
                  </div>

                  <div
                    className="flex min-w-0"
                    style={{ background: "var(--diff-add-bg)" }}
                  >
                    <span
                      className="w-10 shrink-0 text-right pr-2 select-none text-[11px]"
                      style={{
                        background: "var(--diff-add-gutter)",
                        color: "var(--text-tertiary)",
                      }}
                    />
                    <span
                      className="w-10 shrink-0 text-right pr-2 select-none text-[11px] border-r"
                      style={{
                        background: "var(--diff-add-gutter)",
                        borderColor: "var(--glass-l3-border)",
                        color: "var(--text-tertiary)",
                      }}
                    >
                      {line.rightLineNo ?? ""}
                    </span>
                    <span
                      className="w-5 shrink-0 text-center select-none font-semibold"
                      style={{ color: "var(--diff-add-text)" }}
                    >
                      +
                    </span>
                    <pre className="m-0 py-[1px] pr-3 flex-1 whitespace-pre-wrap break-all font-mono-code">
                      {renderHighlightedText(
                        line.rightText,
                        line.rightHighlights,
                        "insert",
                      )}
                    </pre>
                  </div>
                </div>
              );
            }

            const isDel = line.kind === "delete";
            const isIns = line.kind === "insert";
            const bg = isDel
              ? "var(--diff-del-bg)"
              : isIns
                ? "var(--diff-add-bg)"
                : "transparent";
            const gutterBg = isDel
              ? "var(--diff-del-gutter)"
              : isIns
                ? "var(--diff-add-gutter)"
                : "var(--glass-l3-gutter-bg)";

            return (
              <div
                key={`uni-${block.index}`}
                ref={registerHunkRef(hunkId)}
                className="flex min-w-0"
                style={{
                  background: bg,
                  boxShadow: isActiveHunk
                    ? "inset 3px 0 0 var(--diff-active-ring)"
                    : undefined,
                }}
              >
                <span
                  className="w-10 shrink-0 text-right pr-2 select-none text-[11px]"
                  style={{
                    background: gutterBg,
                    color: "var(--text-tertiary)",
                  }}
                >
                  {line.leftLineNo ?? ""}
                </span>
                <span
                  className="w-10 shrink-0 text-right pr-2 select-none text-[11px] border-r"
                  style={{
                    background: gutterBg,
                    borderColor: "var(--glass-l3-border)",
                    color: "var(--text-tertiary)",
                  }}
                >
                  {line.rightLineNo ?? ""}
                </span>
                <span
                  className="w-5 shrink-0 text-center select-none font-semibold"
                  style={{
                    color: isDel
                      ? "var(--diff-del-text)"
                      : isIns
                        ? "var(--diff-add-text)"
                        : "var(--text-tertiary)",
                  }}
                >
                  {isDel ? "-" : isIns ? "+" : " "}
                </span>
                <pre className="m-0 py-[1px] pr-3 flex-1 whitespace-pre-wrap break-all font-mono-code">
                  {isDel ? line.leftText ?? "\u00A0" : line.rightText ?? "\u00A0"}
                </pre>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
