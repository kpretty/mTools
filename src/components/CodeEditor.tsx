import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import {
  Compartment,
  EditorState,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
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
  undo,
} from "@codemirror/commands";
import {
  HighlightStyle,
  bracketMatching,
  codeFolding,
  foldAll,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
  unfoldAll,
} from "@codemirror/language";
import { json } from "@codemirror/lang-json";
import { tags } from "@lezer/highlight";
import { FONT_SETTINGS_CHANGE_EVENT } from "@/core/settings";

export interface CodeEditorHandle {
  foldAll: () => void;
  unfoldAll: () => void;
  focus: () => void;
  undo: () => boolean;
}

interface CodeEditorProps {
  value: string;
  onChange?: (next: string) => void;
  onPaste?: (nextFullText: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  errorLine?: number | null;
  className?: string;
}

const setErrorLineEffect = StateEffect.define<number | null>();

const errorLineField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    let next = decorations.map(tr.changes);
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

const glassJsonHighlightStyle = HighlightStyle.define([
  { tag: tags.propertyName, color: "var(--syn-key)", fontWeight: "500" },
  { tag: tags.string, color: "var(--syn-string)" },
  { tag: tags.number, color: "var(--syn-number)" },
  { tag: tags.bool, color: "var(--syn-bool)", fontWeight: "500" },
  { tag: tags.null, color: "var(--syn-null)", fontStyle: "italic" },
  { tag: [tags.brace, tags.squareBracket, tags.punctuation, tags.separator], color: "var(--syn-punct)" },
]);

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(
  function CodeEditor(
    {
      value,
      onChange,
      onPaste,
      readOnly = false,
      placeholder = "",
      errorLine = null,
      className = "",
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const readOnlyCompartmentRef = useRef<Compartment>(new Compartment());
    const editableCompartmentRef = useRef<Compartment>(new Compartment());
    const placeholderCompartmentRef = useRef<Compartment>(new Compartment());
    const onChangeRef = useRef(onChange);
    const onPasteRef = useRef(onPaste);
    const isPastingRef = useRef(false);

    onChangeRef.current = onChange;
    onPasteRef.current = onPaste;

    useImperativeHandle(ref, () => ({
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
        lineNumbers(),
        foldGutter({
          openText: "▾",
          closedText: "▸",
        }),
        codeFolding(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        bracketMatching(),
        indentOnInput(),
        history(),
        json(),
        syntaxHighlighting(glassJsonHighlightStyle),
        errorLineField,
        keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
        readOnlyCompartmentRef.current.of(EditorState.readOnly.of(readOnly)),
        editableCompartmentRef.current.of(EditorView.editable.of(!readOnly)),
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
          onChangeRef.current?.(nextDoc);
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
      // Mount once; dynamic props reconfigure via Compartments so Undo history is preserved
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Reconfigure readOnly without destroying editor state or undo history
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: [
          readOnlyCompartmentRef.current.reconfigure(
            EditorState.readOnly.of(readOnly),
          ),
          editableCompartmentRef.current.reconfigure(
            EditorView.editable.of(!readOnly),
          ),
        ],
      });
    }, [readOnly]);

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

    // Sync external value updates without losing cursor/scroll when equal
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const current = view.state.doc.toString();
      if (current !== value) {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: value },
        });
      }
    }, [value]);

    // Sync error line highlight
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: setErrorLineEffect.of(errorLine ?? null),
      });
    }, [errorLine, value]);

    return (
      <div
        ref={containerRef}
        className={`h-full w-full overflow-hidden rounded-[inherit] select-text ${className}`}
      />
    );
  },
);
