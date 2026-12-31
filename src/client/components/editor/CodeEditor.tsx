import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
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
import {
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
} from '@codemirror/search';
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
import { formatCode } from '../../lib/formatter.ts';
import { gasCompletionSource } from '../../lib/gas-completion.ts';

export interface CodeEditorHandle {
  insertText: (text: string, cursorOffset?: number) => void;
  moveCursor: (delta: number) => void;
  runUndo: () => void;
  runRedo: () => void;
  triggerCompletion: () => void;
  openSearch: () => void;
  formatDocument: () => { ok: boolean; changed?: boolean; error?: string };
  focus: () => void;
}

interface CodeEditorProps {
  value: string;
  fileType: GasFileType;
  lineWrapping?: boolean;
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
    lineHeight: '1.55',
    WebkitOverflowScrolling: 'touch',
  },
  '.cm-gutters': {
    backgroundColor: '#0f172a',
    borderRight: '1px solid #1e293b',
    color: '#64748b',
    fontSize: '12px',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    padding: '0 6px 0 8px',
    minWidth: '28px',
  },
  '.cm-content': {
    paddingTop: '6px',
    paddingBottom: '45vh',
  },
  '.cm-selectionMatch': {
    backgroundColor: 'rgba(56, 189, 248, 0.22)',
    borderRadius: '2px',
  },
  '.cm-panels': {
    backgroundColor: '#0f172a',
    color: '#e2e8f0',
    borderBottom: '1px solid #1e293b',
  },
  '.cm-panels.cm-panels-top': {
    borderBottom: '1px solid #1e293b',
  },
  '.cm-search': {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '6px',
    padding: '8px 10px',
    fontSize: '12px',
  },
  '.cm-search input.cm-textfield': {
    backgroundColor: '#020617',
    color: '#f1f5f9',
    border: '1px solid #334155',
    borderRadius: '0.5rem',
    padding: '4px 8px',
    fontSize: '16px',
    lineHeight: '1.25',
    minWidth: '120px',
    flex: '1 1 120px',
  },
  '.cm-search button.cm-button': {
    backgroundImage: 'none',
    backgroundColor: '#1e293b',
    color: '#e2e8f0',
    border: '1px solid #334155',
    borderRadius: '0.5rem',
    padding: '4px 8px',
    fontSize: '12px',
  },
  '.cm-search button.cm-button:active': {
    backgroundColor: '#0284c7',
    color: '#ffffff',
  },
  '.cm-search label': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    color: '#94a3b8',
    fontSize: '11px',
  },
  '.cm-search button[name="close"]': {
    color: '#94a3b8',
    fontSize: '16px',
    padding: '2px 6px',
  },
  '.cm-tooltip.cm-tooltip-autocomplete': {
    backgroundColor: '#0f172a',
    border: '1px solid #334155',
    borderRadius: '0.75rem',
    boxShadow: '0 10px 25px rgba(0, 0, 0, 0.5)',
    fontSize: '13px',
    maxWidth: 'calc(100vw - 24px)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    borderRadius: '0.75rem',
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
    fontSize: '11px',
  },
  '.cm-tooltip.cm-completionInfo': {
    backgroundColor: '#0f172a',
    border: '1px solid #334155',
    borderRadius: '0.5rem',
    color: '#cbd5e1',
    fontSize: '12px',
    padding: '6px 10px',
    maxWidth: 'calc(100vw - 32px)',
  },
});

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(
  function CodeEditor({ value, fileType, lineWrapping = true, onChange }, ref) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const langCompartmentRef = useRef(new Compartment());
    const wrapCompartmentRef = useRef(new Compartment());
    const initialValueRef = useRef(value);
    const initialFileTypeRef = useRef(fileType);
    const initialWrapRef = useRef(lineWrapping);
    const fileTypeRef = useRef(fileType);
    fileTypeRef.current = fileType;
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
      openSearch() {
        const view = viewRef.current;
        if (view) {
          openSearchPanel(view);
        }
      },
      formatDocument() {
        const view = viewRef.current;
        if (!view) {
          return { ok: false, error: 'エディタが初期化されていません。' };
        }
        const current = view.state.doc.toString();
        const result = formatCode(current, fileTypeRef.current);
        if (!result.ok) {
          return { ok: false, error: result.error };
        }
        if (result.formatted === current) {
          return { ok: true, changed: false };
        }
        const prevCursor = view.state.selection.main.head;
        const nextCursor = Math.min(prevCursor, result.formatted.length);
        view.dispatch({
          changes: { from: 0, to: current.length, insert: result.formatted },
          selection: { anchor: nextCursor },
        });
        return { ok: true, changed: true };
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
          closeBrackets(),
          search({ top: true }),
          highlightSelectionMatches(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          oneDark,
          mobileTheme,
          wrapCompartmentRef.current.of(
            initialWrapRef.current ? EditorView.lineWrapping : [],
          ),
          langCompartmentRef.current.of(
            getLanguageExtension(initialFileTypeRef.current),
          ),
          keymap.of([
            ...closeBracketsKeymap,
            ...completionKeymap,
            ...searchKeymap,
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
      view.dispatch({
        effects: wrapCompartmentRef.current.reconfigure(
          lineWrapping ? EditorView.lineWrapping : [],
        ),
      });
    }, [lineWrapping]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) {
        return;
      }
      const current = view.state.doc.toString();
      if (current !== value) {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: value },
        });
      }
    }, [value]);

    return <div ref={hostRef} className="h-full w-full overflow-hidden" />;
  },
);
