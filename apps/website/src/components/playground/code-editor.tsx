'use client';

import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { HighlightedBlock } from '@/components/visuals';
import { tags } from '@lezer/highlight';
import { useEffect, useRef, useState } from 'react';

const NEXTRUSH_THEME = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--ds-code)',
    color: 'var(--ds-fg)',
    fontFamily: 'var(--ds-font-mono)',
    fontSize: 'var(--ds-text-code-studio)',
  },
  '.cm-scroller': {
    fontFamily: 'var(--ds-font-mono)',
    lineHeight: 'var(--ds-lead-code)',
    overflow: 'auto',
    scrollbarWidth: 'thin',
    scrollbarColor: 'var(--ds-line-strong) transparent',
  },
  '.cm-content': {
    padding: '14px 0',
    caretColor: 'var(--ds-fn)',
  },
  '.cm-line': {
    padding: '0 16px 0 12px',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--ds-code)',
    color: 'var(--ds-fg-subtle)',
    borderRight: '1px solid var(--ds-line-subtle)',
    fontVariantNumeric: 'tabular-nums',
  },
  '.cm-gutterElement': {
    padding: '0 10px 0 12px',
    minWidth: '2.5rem',
  },
  '.cm-activeLine': {
    backgroundColor: 'color-mix(in srgb, var(--ds-fn) 8%, transparent)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'color-mix(in srgb, var(--ds-fn) 10%, transparent)',
    color: 'var(--ds-fn-text)',
  },
  '.cm-selectionBackground, ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--ds-brand-oklch) 24%, transparent) !important',
  },
  '.cm-cursor': {
    borderLeftColor: 'var(--ds-fn)',
    borderLeftWidth: '2px',
  },
  '&.cm-focused': {
    outline: 'none',
  },
});

const NEXTRUSH_HIGHLIGHT = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.controlKeyword, tags.moduleKeyword], color: 'var(--ds-syn-kw)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--ds-syn-fn)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--ds-syn-str)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--ds-syn-num)' },
  { tag: [tags.typeName, tags.className, tags.definition(tags.typeName)], color: 'var(--ds-syn-type)' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--ds-syn-prop)' },
  { tag: [tags.meta, tags.annotation], color: 'var(--ds-syn-dec)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--ds-syn-comment)', fontStyle: 'italic' },
  { tag: [tags.operator, tags.punctuation], color: 'var(--ds-syn-op)' },
]);

export interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  onRun?: () => void;
  ariaLabel?: string;
}

export function CodeEditor({
  value,
  onChange,
  onRun,
  ariaLabel = 'TypeScript code editor',
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const initialValueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRun);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onRunRef.current = onRun;
  }, [onRun]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const state = EditorState.create({
      doc: initialValueRef.current,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        drawSelection(),
        history(),
        javascript({ typescript: true }),
        syntaxHighlighting(NEXTRUSH_HIGHLIGHT),
        NEXTRUSH_THEME,
        EditorView.contentAttributes.of({ 'aria-label': ariaLabel }),
        keymap.of([
          {
            key: 'Mod-Enter',
            run: () => {
              onRunRef.current?.();
              return true;
            },
          },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    const raf = window.requestAnimationFrame(() => setReady(true));
    return () => {
      window.cancelAnimationFrame(raf);
      view.destroy();
      viewRef.current = null;
    };
  }, [ariaLabel]);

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

  return (
    <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-[var(--ds-code)]">
      {!ready ? (
        <pre
          aria-hidden="true"
          className="ds-thin-scroll pointer-events-none absolute inset-0 z-0 m-0 overflow-auto py-[14px] pr-4 pl-12 font-mono text-[var(--ds-text-code-studio)] leading-[var(--ds-lead-code)] opacity-90"
        >
          <code>
            <HighlightedBlock code={value} mode="ts" />
          </code>
        </pre>
      ) : null}
      <div
        ref={hostRef}
        className={`relative z-10 h-full min-h-0 min-w-0 transition-opacity duration-150 ${
          ready ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
}
