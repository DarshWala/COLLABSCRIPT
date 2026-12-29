import { useEffect, useRef, useState } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import {
  bracketMatching,
  defaultHighlightStyle,
  syntaxHighlighting,
} from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";

const editorTheme = EditorView.theme({
  "&": {
    minHeight: "300px",
    fontSize: "0.875rem",
    lineHeight: "1.6",
    color: "#0f172a",
    backgroundColor: "#ffffff",
    border: "1px solid #cbd5e1",
    borderRadius: "0.375rem",
  },
  "&.cm-focused": {
    outline: "2px solid #0369a1",
    outlineOffset: "-1px",
  },
  ".cm-scroller": {
    fontFamily:
      'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
    lineHeight: "1.6",
  },
  ".cm-content": {
    padding: "12px 16px",
  },
  ".cm-gutters": {
    backgroundColor: "#f8fafc",
    color: "#64748b",
    borderRight: "1px solid #e2e8f0",
    borderTopLeftRadius: "0.375rem",
    borderBottomLeftRadius: "0.375rem",
  },
});

const FEATURE_OPTIONS = [
  { key: "lineNumbers", label: "Line numbers" },
  { key: "markdown", label: "Markdown highlighting" },
  { key: "spellcheck", label: "Spell check (browser)" },
  { key: "brackets", label: "Bracket matching" },
];

// initialText and extensions are read ONLY when the EditorView is created.
// Later changes to those props are intentionally ignored.
export default function Editor({
  initialText = "",
  readOnly = false,
  extensions = [],
  onViewReady,
}) {
  const [initial] = useState(() => ({ initialText, extensions }));
  const [compartments] = useState(() => ({
    lineNumbers: new Compartment(),
    language: new Compartment(),
    spellcheck: new Compartment(),
    brackets: new Compartment(),
    readOnly: new Compartment(),
  }));
  const [features, setFeatures] = useState({
    lineNumbers: false,
    markdown: false,
    spellcheck: false,
    brackets: false,
  });

  const containerRef = useRef(null);
  const viewRef = useRef(null);
  const onViewReadyRef = useRef(onViewReady);

  useEffect(() => {
    onViewReadyRef.current = onViewReady;
  }, [onViewReady]);

  // Create the EditorView once per mount and destroy it on cleanup (StrictMode-safe).
  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: initial.initialText,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          editorTheme,
          compartments.lineNumbers.of([]),
          compartments.language.of([]),
          compartments.spellcheck.of([]),
          compartments.brackets.of([]),
          compartments.readOnly.of([]),
          ...initial.extensions,
        ],
      }),
    });

    viewRef.current = view;
    onViewReadyRef.current?.(view);

    return () => {
      onViewReadyRef.current?.(null);
      view.destroy();
      viewRef.current = null;
    };
  }, [initial, compartments]);

  // Reconfigure toggled features and readOnly without recreating the EditorView.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    view.dispatch({
      effects: [
        compartments.lineNumbers.reconfigure(
          features.lineNumbers ? lineNumbers() : [],
        ),
        compartments.language.reconfigure(
          features.markdown
            ? [
                markdown(),
                syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
              ]
            : [],
        ),
        // Native grammar highlighting depends on the browser.
        compartments.spellcheck.reconfigure(
          EditorView.contentAttributes.of({
            spellcheck: features.spellcheck ? "true" : "false",
          }),
        ),
        compartments.brackets.reconfigure(
          features.brackets ? bracketMatching() : [],
        ),
        compartments.readOnly.reconfigure(
          readOnly
            ? [EditorState.readOnly.of(true), EditorView.editable.of(false)]
            : [],
        ),
      ],
    });
  }, [features, readOnly, compartments]);

  function handleToggle(key) {
    setFeatures((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-700">
        {FEATURE_OPTIONS.map(({ key, label }) => (
          <label
            key={key}
            className="inline-flex cursor-pointer items-center gap-1.5 select-none"
          >
            <input
              type="checkbox"
              checked={features[key]}
              onChange={() => handleToggle(key)}
              className="h-4 w-4 rounded border-slate-300 text-sky-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
            />
            <span>{label}</span>
          </label>
        ))}
      </div>

      <div ref={containerRef} />
    </div>
  );
}
