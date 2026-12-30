import {
  autocompletion,
  completionKeymap,
  startCompletion,
} from '@codemirror/autocomplete';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  undo,
} from '@codemirror/commands';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import {
  bracketMatching,
  defaultHighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { Compartment, EditorState } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { GasFileType } from '../../../shared/types.ts';
import { gasCompletionSource } from '../../lib/gas-completion.ts';

export interface CodeEditorHandle {
  insertText: (text: string, cursorOffset?: number) => void;
  moveCursor: (delta: number) => void;
  runUndo: () => void;
  runRedo: () => void;
  triggerCompletion: () => void;
  focus: () => void;
}

interface CodeEditorProps {
  value: string;
  fileType: GasFileType;
  onChange: (nextValue: string) => void;
}

function getLanguageExtension(fileType: GasFileType) {
  switch (fileType) {
    case 'SERVER_JS':
      return [
        javascript(),
        autocompletion({
          override: [gasCompletionSource],
          activateOnTyping: true,
          maxRenderedOptions: 25,
        }),
      ];
    case 'HTML':
      return [html(), autocompletion({ activateOnTyping: true })];
    case 'JSON':
      return [json(), autocompletion({ activateOnTyping: true })];
  }
}

const mobileTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '16px',
    backgroundColor: '#020617',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily:
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    lineHeight: '1.6',
    WebkitOverflowScrolling: 'touch',
  },
  '.cm-gutters': {
    backgroundColor: '#0f172a',
    borderRight: '1px solid #1e293b',
    color: '#64748b',
  },
  '.cm-content': {
    paddingBottom: '40vh',
  },
  '.cm-tooltip.cm-tooltip-autocomplete': {
    backgroundColor: '#0f172a',
    border: '1px solid #334155',
    borderRadius: '0.75rem',
    overflow: 'hidden',
    boxShadow: '0 10px 25px rgba(0, 0, 0, 0.5)',
    fontSize: '14px',
  },
  '.cm-tooltip-autocomplete ul li': {
    padding: '6px 10px',
    color: '#e2e8f0',
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': {
    backgroundColor: '#0284c7',
    color: '#ffffff',
  },
  '.cm-completionDetail': {
    color: '#94a3b8',
    fontStyle: 'normal',
    marginLeft: '8px',
    fontSize: '12px',
  },
  '.cm-tooltip.cm-completionInfo': {
    backgroundColor: '#0f172a',
    border: '1px solid #334155',
    borderRadius: '0.5rem',
    color: '#cbd5e1',
    fontSize: '12px',
    padding: '6px 10px',
  },
});

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(
  function CodeEditor({ value, fileType, onChange }, ref) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const langCompartmentRef = useRef(new Compartment());
    const initialValueRef = useRef(value);
    const initialFileTypeRef = useRef(fileType);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    useImperativeHandle(ref, () => ({
      insertText(text, cursorOffset) {
        const view = viewRef.current;
        if (!view) {
          return;
        }
        const { from, to } = view.state.selection.main;
        const anchor =
          cursorOffset !== undefined ? from + cursorOffset : from + text.length;
        view.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor },
          scrollIntoView: true,
        });
        view.focus();
      },
      moveCursor(delta) {
        const view = viewRef.current;
        if (!view) {
          return;
        }
        const current = view.state.selection.main.head;
        const next = Math.max(
          0,
          Math.min(view.state.doc.length, current + delta),
        );
        view.dispatch({
          selection: { anchor: next },
          scrollIntoView: true,
        });
        view.focus();
      },
      runUndo() {
        const view = viewRef.current;
        if (view) {
          undo(view);
          view.focus();
        }
      },
      runRedo() {
        const view = viewRef.current;
        if (view) {
          redo(view);
          view.focus();
        }
      },
      triggerCompletion() {
        const view = viewRef.current;
        if (view) {
          view.focus();
          startCompletion(view);
        }
      },
      focus() {
        viewRef.current?.focus();
      },
    }));

    useEffect(() => {
      if (!hostRef.current) {
        return;
      }

      const state = EditorState.create({
        doc: initialValueRef.current,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          history(),
          indentOnInput(),
          bracketMatching(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          oneDark,
          mobileTheme,
          EditorView.lineWrapping,
          langCompartmentRef.current.of(
            getLanguageExtension(initialFileTypeRef.current),
          ),
          keymap.of([
            ...completionKeymap,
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

      const view = new EditorView({
        state,
        parent: hostRef.current,
      });
      viewRef.current = view;

      return () => {
        view.destroy();
        viewRef.current = null;
      };
    }, []);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) {
        return;
      }
      view.dispatch({
        effects: langCompartmentRef.current.reconfigure(
          getLanguageExtension(fileType),
        ),
      });
    }, [fileType]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) {
        return;
      }
      const currentDoc = view.state.doc.toString();
      if (currentDoc !== value) {
        view.dispatch({
          changes: { from: 0, to: currentDoc.length, insert: value },
        });
      }
    }, [value]);

    return <div ref={hostRef} className="h-full w-full overflow-hidden" />;
  },
);
