import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import {
  Compartment,
  EditorSelection,
  EditorState,
  StateEffect,
  StateField,
  type ChangeSpec,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder as cmPlaceholder,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  isolateHistory,
  undo,
} from "@codemirror/commands";
import {
  codeFolding,
  foldAll,
  foldGutter,
  foldKeymap,
  indentOnInput,
  unfoldAll,
} from "@codemirror/language";
import {
  type FindMatchRange,
  setFindHighlightsEffect,
  sqlBracketMatchField,
  sqlFindHighlightField,
  sqlHighlightExtension,
  sqlParenScanField,
  sqlSubqueryFoldService,
} from "./sqlSyntax";
import { FONT_SETTINGS_CHANGE_EVENT } from "@/core/settings";

export interface SqlEditorHandle {
  /** Replace entire document in a single isolated undoable CodeMirror transaction while preserving cursor/scroll. */
  replaceDocument: (nextText: string, opts?: { focus?: boolean }) => void;
  /** Apply one or more range replacements in a single isolated undoable transaction. */
  replaceRanges: (changes: ChangeSpec, selectRange?: { from: number; to: number }) => void;
  /** Scroll editor viewport to highlight a specific range (e.g., active find match). */
  scrollToRange: (from: number, to: number) => void;
  /** Scroll and move caret to a specific 1-based line (e.g., syntax error line). */
  scrollToLine: (line: number) => void;
  foldAll: () => void;
  unfoldAll: () => void;
  focus: () => void;
  undo: () => boolean;
}

interface SqlEditorProps {
  value: string;
  onChange: (next: string) => void;
  onPaste?: (nextFullText: string) => void;
  placeholder?: string;
  errorLine?: number | null;
  findMatches?: FindMatchRange[];
  activeFindIndex?: number;
  className?: string;
}

const setErrorLineEffect = StateEffect.define<number | null>();

const errorLineField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    let next = tr.docChanged ? decorations.map(tr.changes) : decorations;
    for (const effect of tr.effects) {
      if (effect.is(setErrorLineEffect)) {
        const lineNo = effect.value;
        if (lineNo && lineNo >= 1 && lineNo <= tr.state.doc.lines) {
          const line = tr.state.doc.line(lineNo);
          next = Decoration.set([
            Decoration.line({ class: "cm-error-line" }).range(line.from),
          ]);
        } else {
          next = Decoration.none;
        }
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

function computePreservedSelection(
  oldDoc: Text,
  oldSel: EditorSelection,
  nextText: string,
): { anchor: number; head: number } {
  if (!nextText) {
    return { anchor: 0, head: 0 };
  }
  const main = oldSel.main;
  // Exact-length transforms (e.g. keyword case toggle): preserve exact offsets
  if (nextText.length === oldDoc.length) {
    return {
      anchor: Math.max(0, Math.min(main.anchor, nextText.length)),
      head: Math.max(0, Math.min(main.head, nextText.length)),
    };
  }
  // Structural transforms (format / minify): preserve (line, col) clamped to new bounds
  const prevLine = oldDoc.lineAt(main.head);
  const prevCol = main.head - prevLine.from;
  const newLines = nextText.split("\n");
  const targetLineIdx = Math.min(prevLine.number - 1, newLines.length - 1);
  let offset = 0;
  for (let i = 0; i < targetLineIdx; i++) {
    offset += newLines[i].length + 1;
  }
  const clampedCol = Math.min(prevCol, newLines[targetLineIdx].length);
  const pos = offset + clampedCol;
  return { anchor: pos, head: pos };
}

export const SqlEditor = forwardRef<SqlEditorHandle, SqlEditorProps>(
  function SqlEditor(
    {
      value,
      onChange,
      onPaste,
      placeholder = "",
      errorLine = null,
      findMatches = [],
      activeFindIndex = -1,
      className = "",
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const placeholderCompartmentRef = useRef<Compartment>(new Compartment());
    const onChangeRef = useRef(onChange);
    const onPasteRef = useRef(onPaste);
    const isPastingRef = useRef(false);

    onChangeRef.current = onChange;
    onPasteRef.current = onPaste;

    useImperativeHandle(ref, () => ({
      replaceDocument: (nextText: string, opts?: { focus?: boolean }) => {
        const view = viewRef.current;
        if (!view) return;
        const current = view.state.doc.toString();
        if (current === nextText) {
          if (opts?.focus) view.focus();
          return;
        }
        const { scrollTop, scrollLeft } = view.scrollDOM;
        const nextSelection = computePreservedSelection(
          view.state.doc,
          view.state.selection,
          nextText,
        );
        view.dispatch({
          changes: { from: 0, to: current.length, insert: nextText },
          selection: nextSelection,
          annotations: isolateHistory.of("full"),
        });
        requestAnimationFrame(() => {
          if (!viewRef.current) return;
          viewRef.current.scrollDOM.scrollTop = scrollTop;
          viewRef.current.scrollDOM.scrollLeft = scrollLeft;
        });
        if (opts?.focus) {
          view.focus();
        }
      },
      replaceRanges: (
        changes: ChangeSpec,
        selectRange?: { from: number; to: number },
      ) => {
        const view = viewRef.current;
        if (!view) return;
        view.dispatch({
          changes,
          selection: selectRange
            ? { anchor: selectRange.from, head: selectRange.to }
            : undefined,
          scrollIntoView: Boolean(selectRange),
          annotations: isolateHistory.of("full"),
        });
      },
      scrollToRange: (from: number, to: number) => {
        const view = viewRef.current;
        if (!view) return;
        const docLen = view.state.doc.length;
        const clampedFrom = Math.max(0, Math.min(from, docLen));
        const clampedTo = Math.max(clampedFrom, Math.min(to, docLen));
        view.dispatch({
          effects: EditorView.scrollIntoView(
            EditorSelection.range(clampedFrom, clampedTo),
            { y: "center" },
          ),
        });
      },
      scrollToLine: (lineNo: number) => {
        const view = viewRef.current;
        if (!view) return;
        const clamped = Math.max(1, Math.min(lineNo, view.state.doc.lines));
        const line = view.state.doc.line(clamped);
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: "center" }),
        });
        view.focus();
      },
      foldAll: () => {
        if (viewRef.current) foldAll(viewRef.current);
      },
      unfoldAll: () => {
        if (viewRef.current) unfoldAll(viewRef.current);
      },
      focus: () => {
        viewRef.current?.focus();
      },
      undo: () => {
        if (!viewRef.current) return false;
        return undo(viewRef.current);
      },
    }));

    useEffect(() => {
      if (!containerRef.current) return;

      const extensions = [
        EditorState.tabSize.of(4),
        lineNumbers(),
        sqlParenScanField,
        sqlSubqueryFoldService,
        foldGutter({
          openText: "▾",
          closedText: "▸",
          markerDOM(open) {
            const el = document.createElement("span");
            el.textContent = open ? "▾" : "▸";
            el.title = open ? "折叠该子查询" : "展开该子查询";
            el.style.cursor = "pointer";
            return el;
          },
        }),
        codeFolding({
          placeholderDOM(_view, onclick, prepared) {
            const span = document.createElement("span");
            span.className = "cm-foldPlaceholder";
            span.textContent =
              typeof prepared === "string" ? prepared : "… 子查询";
            span.title = "点击展开子查询";
            span.setAttribute("role", "button");
            span.setAttribute("aria-label", "展开已折叠的子查询");
            span.onclick = onclick;
            return span;
          },
          preparePlaceholder(state, range) {
            const startLine = state.doc.lineAt(range.from).number;
            const endLine = state.doc.lineAt(range.to).number;
            const foldedLines = Math.max(1, endLine - startLine - 1);
            return `… 子查询 (${foldedLines} 行)`;
          },
        }),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        dropCursor(),
        indentOnInput(),
        history(),
        sqlHighlightExtension,
        sqlBracketMatchField,
        sqlFindHighlightField,
        errorLineField,
        keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
        placeholderCompartmentRef.current.of(
          placeholder ? cmPlaceholder(placeholder) : [],
        ),
        EditorView.lineWrapping,
        EditorView.domEventHandlers({
          paste: () => {
            isPastingRef.current = true;
            return false;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const nextDoc = update.state.doc.toString();
          onChangeRef.current(nextDoc);
          if (isPastingRef.current) {
            isPastingRef.current = false;
            onPasteRef.current?.(nextDoc);
          }
        }),
      ];

      const state = EditorState.create({
        doc: value,
        extensions,
      });

      const view = new EditorView({
        state,
        parent: containerRef.current,
      });

      viewRef.current = view;

      const handleFontChange = () => {
        requestAnimationFrame(() => {
          viewRef.current?.requestMeasure();
        });
      };

      window.addEventListener(FONT_SETTINGS_CHANGE_EVENT, handleFontChange);

      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== "undefined" && containerRef.current) {
        resizeObserver = new ResizeObserver(() => {
          viewRef.current?.requestMeasure();
        });
        resizeObserver.observe(containerRef.current);
      }

      return () => {
        window.removeEventListener(FONT_SETTINGS_CHANGE_EVENT, handleFontChange);
        resizeObserver?.disconnect();
        view.destroy();
        viewRef.current = null;
      };
      // Mount once to preserve full CodeMirror Undo history across re-renders
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Reconfigure placeholder without destroying editor state
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: placeholderCompartmentRef.current.reconfigure(
          placeholder ? cmPlaceholder(placeholder) : [],
        ),
      });
    }, [placeholder]);

    // Sync external value changes safely while preserving cursor position
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const current = view.state.doc.toString();
      if (current !== value) {
        const nextSelection = computePreservedSelection(
          view.state.doc,
          view.state.selection,
          value,
        );
        view.dispatch({
          changes: { from: 0, to: current.length, insert: value },
          selection: nextSelection,
          annotations: isolateHistory.of("full"),
        });
      }
    }, [value]);

    // Sync error line decoration
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: setErrorLineEffect.of(errorLine ?? null),
      });
    }, [errorLine, value]);

    // Sync find/replace match highlight decorations
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: setFindHighlightsEffect.of({
          matches: findMatches,
          activeIndex: activeFindIndex,
        }),
      });
    }, [findMatches, activeFindIndex, value]);

    return (
      <div
        ref={containerRef}
        className={`h-full w-full overflow-hidden rounded-[inherit] select-text ${className}`}
      />
    );
  },
);
