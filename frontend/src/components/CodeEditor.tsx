"use client";

import { useEffect, useRef } from "react";
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { cpp } from "@codemirror/lang-cpp";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import type { CompileDiagnostic, SourceLanguage, ThemeMode } from "@/lib/types";

interface CodeEditorProps {
  value: string;
  onChange: (next: string) => void;
  language: SourceLanguage;
  theme: ThemeMode;
  diagnostics?: CompileDiagnostic[];
  activeSourceLine?: number | null;
  ariaLabel?: string;
}

const LIGHT_HIGHLIGHT = HighlightStyle.define([
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "#666e7a" },
  { tag: [tags.keyword, tags.controlKeyword, tags.modifier, tags.definitionKeyword], color: "#203063", fontWeight: "600" },
  { tag: [tags.typeName, tags.standard(tags.typeName)], color: "#1d4e89" },
  { tag: [tags.number, tags.integer, tags.float, tags.bool], color: "#166534" },
  { tag: [tags.string, tags.character], color: "#b31b1b" },
  { tag: [tags.function(tags.variableName), tags.labelName], color: "#111318", fontWeight: "600" },
  { tag: [tags.meta, tags.processingInstruction], color: "#9a6200" },
  { tag: [tags.operator, tags.punctuation], color: "#4a5260" },
]);

const DARK_HIGHLIGHT = HighlightStyle.define([
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "#7f8999" },
  { tag: [tags.keyword, tags.controlKeyword, tags.modifier, tags.definitionKeyword], color: "#7da2eb", fontWeight: "600" },
  { tag: [tags.typeName, tags.standard(tags.typeName)], color: "#7db4f0" },
  { tag: [tags.number, tags.integer, tags.float, tags.bool], color: "#4ade80" },
  { tag: [tags.string, tags.character], color: "#f06565" },
  { tag: [tags.function(tags.variableName), tags.labelName], color: "#eef1f6", fontWeight: "600" },
  { tag: [tags.meta, tags.processingInstruction], color: "#f0b72b" },
  { tag: [tags.operator, tags.punctuation], color: "#9ba4b4" },
]);

function buildEditorTheme(mode: ThemeMode) {
  const isDark = mode === "dark";
  return [
    syntaxHighlighting(isDark ? DARK_HIGHLIGHT : LIGHT_HIGHLIGHT),
    EditorView.theme(
      {
        "&": {
          height: "100%",
          backgroundColor: isDark ? "#191d26" : "#ffffff",
          color: isDark ? "#eef1f6" : "#111318",
          fontSize: "12.5px",
          fontFamily: "var(--mono-font)",
        },
        ".cm-scroller": {
          fontFamily: "var(--mono-font)",
          lineHeight: "1.55",
        },
        ".cm-content": {
          padding: "8px 0",
        },
        ".cm-gutters": {
          backgroundColor: isDark ? "#141820" : "#f4f5f7",
          color: isDark ? "#7f8999" : "#666e7a",
          borderRight: isDark ? "1px solid #2a3140" : "1px solid #d0d5dd",
        },
        ".cm-activeLine": {
          backgroundColor: isDark ? "rgba(240,183,43,0.08)" : "rgba(230,168,23,0.10)",
        },
        ".cm-activeLineGutter": {
          backgroundColor: isDark ? "rgba(240,183,43,0.14)" : "rgba(230,168,23,0.16)",
        },
        ".cm-cursor": {
          borderLeftColor: isDark ? "#f0b72b" : "#203063",
        },
        ".cm-selectionBackground, ::selection": {
          backgroundColor: isDark ? "rgba(125,162,235,0.24)" : "rgba(32,48,99,0.15)",
        },
      },
      { dark: isDark }
    ),
  ];
}

export function CodeEditor({
  value,
  onChange,
  language,
  theme,
  diagnostics = [],
  ariaLabel = "Source code editor",
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeComp = useRef(new Compartment());
  const langComp = useRef(new Compartment());
  const lintComp = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const makeLinter = (diags: CompileDiagnostic[]) =>
    linter((view) => {
      const results: Diagnostic[] = [];
      const doc = view.state.doc;
      for (const d of diags) {
        const lineNum = Math.max(1, Math.min(d.line, doc.lines));
        const line = doc.line(lineNum);
        const from = Math.min(line.to, line.from + Math.max(0, d.column - 1));
        const to = Math.max(from, line.to);
        results.push({
          from,
          to,
          severity: d.severity === "error" ? "error" : d.severity === "warning" ? "warning" : "info",
          message: d.message,
        });
      }
      return results;
    });

  useEffect(() => {
    if (!hostRef.current) return;
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        history(),
        lintGutter(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        themeComp.current.of(buildEditorTheme(theme)),
        langComp.current.of(language === "c" ? cpp() : []),
        lintComp.current.of(makeLinter(diagnostics)),
        EditorView.contentAttributes.of({ "aria-label": ariaLabel }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });
    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Mount once; incremental updates flow through compartments below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        themeComp.current.reconfigure(buildEditorTheme(theme)),
        langComp.current.reconfigure(language === "c" ? cpp() : []),
        lintComp.current.reconfigure(makeLinter(diagnostics)),
      ],
    });
  }, [theme, language, diagnostics]);

  return (
    <div
      ref={hostRef}
      style={{
        flex: 1,
        minHeight: 0,
        overflow: "hidden",
      }}
    />
  );
}
