import { Search, Sparkles, WrapText } from 'lucide-react';
import type { CodeEditorHandle } from './CodeEditor.tsx';

interface AccessoryBarProps {
  editorRef: React.RefObject<CodeEditorHandle | null>;
  lineWrapping: boolean;
  onToggleLineWrapping: () => void;
  onFormat: () => void;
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
  { label: "'", action: (ed) => ed.insertText("''", 1) },
  { label: '"', action: (ed) => ed.insertText('""', 1) },
  { label: ';', action: (ed) => ed.insertText(';') },
  { label: '=', action: (ed) => ed.insertText(' = ') },
  { label: '=>', action: (ed) => ed.insertText(' => ') },
  { label: '.', action: (ed) => ed.insertText('.') },
  { label: '←', action: (ed) => ed.moveCursor(-1) },
  { label: '→', action: (ed) => ed.moveCursor(1) },
  { label: 'Undo', action: (ed) => ed.runUndo() },
  { label: 'Redo', action: (ed) => ed.runRedo() },
];

export function AccessoryBar({
  editorRef,
  lineWrapping,
  onToggleLineWrapping,
  onFormat,
}: AccessoryBarProps) {
  return (
    <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-slate-800 bg-slate-900/95 px-2 py-1.5 no-scrollbar">
      <button
        type="button"
        onPointerDown={(e) => {
          e.preventDefault();
          editorRef.current?.openSearch();
        }}
        className="flex shrink-0 items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 active:bg-sky-600"
        aria-label="検索・置換"
      >
        <Search className="h-3.5 w-3.5 text-sky-400" />
        <span>検索</span>
      </button>

      <button
        type="button"
        onPointerDown={(e) => {
          e.preventDefault();
          onFormat();
        }}
        className="flex shrink-0 items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 active:bg-sky-600"
        aria-label="コードを整形"
      >
        <Sparkles className="h-3.5 w-3.5 text-amber-400" />
        <span>整形</span>
      </button>

      <button
        type="button"
        onPointerDown={(e) => {
          e.preventDefault();
          onToggleLineWrapping();
        }}
        className={`flex shrink-0 items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-medium active:bg-sky-600 ${
          lineWrapping
            ? 'border-sky-600/60 bg-sky-950/70 text-sky-300'
            : 'border-slate-700 bg-slate-800 text-slate-400'
        }`}
        aria-label="行の折り返しを切り替え"
        aria-pressed={lineWrapping}
      >
        <WrapText className="h-3.5 w-3.5" />
        <span>折返</span>
      </button>

      <span className="h-4 w-px shrink-0 bg-slate-800" aria-hidden="true" />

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
