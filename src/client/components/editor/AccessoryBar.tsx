import { useEffect, useState } from 'react';
import type { CodeEditorHandle } from './CodeEditor.tsx';

interface AccessoryBarProps {
  editorRef: React.RefObject<CodeEditorHandle | null>;
}

interface KeyDef {
  label: string;
  action: (editor: CodeEditorHandle) => void;
}

const KEYS: KeyDef[] = [
  { label: '補完', action: (ed) => ed.triggerCompletion() },
  { label: 'Tab', action: (ed) => ed.insertText('  ') },
  { label: '{ }', action: (ed) => ed.insertText('{}', 1) },
  { label: '( )', action: (ed) => ed.insertText('()', 1) },
  { label: '[ ]', action: (ed) => ed.insertText('[]', 1) },
  { label: "'", action: (ed) => ed.insertText("'", 1) },
  { label: '"', action: (ed) => ed.insertText('"', 1) },
  { label: ';', action: (ed) => ed.insertText(';') },
  { label: '=', action: (ed) => ed.insertText(' = ') },
  { label: '=>', action: (ed) => ed.insertText(' => ') },
  { label: '.', action: (ed) => ed.insertText('.') },
  { label: '←', action: (ed) => ed.moveCursor(-1) },
  { label: '→', action: (ed) => ed.moveCursor(1) },
  { label: 'Undo', action: (ed) => ed.runUndo() },
  { label: 'Redo', action: (ed) => ed.runRedo() },
];

export function AccessoryBar({ editorRef }: AccessoryBarProps) {
  const [keyboardOffset, setKeyboardOffset] = useState(0);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) {
      return;
    }

    const update = () => {
      const offset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setKeyboardOffset(offset > 60 ? offset : 0);
    };

    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);

  const isFloating = keyboardOffset > 0;

  return (
    <div
      style={
        isFloating
          ? {
              position: 'fixed',
              left: 0,
              right: 0,
              bottom: `${keyboardOffset}px`,
              zIndex: 40,
            }
          : undefined
      }
      className="flex items-center gap-1.5 overflow-x-auto border-t border-slate-800 bg-slate-900/95 px-2 py-1.5 backdrop-blur no-scrollbar"
    >
      {KEYS.map((item) => (
        <button
          key={item.label}
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            if (editorRef.current) {
              item.action(editorRef.current);
            }
          }}
          className="shrink-0 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-mono text-xs font-medium text-slate-100 active:bg-sky-600"
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
