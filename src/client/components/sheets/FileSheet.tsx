import { FileCode2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import {
  getFileDisplayName,
  getFileKey,
  isFileDirty,
} from '../../lib/snapshot.ts';
import { useAppStore } from '../../store/useAppStore.ts';

interface FileSheetProps {
  open: boolean;
  onClose: () => void;
}

export function FileSheet({ open, onClose }: FileSheetProps) {
  const {
    projects,
    activeScriptId,
    activeFileKey,
    selectFile,
    addFile,
    renameFile,
    deleteFile,
  } = useAppStore();

  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<'SERVER_JS' | 'HTML'>('SERVER_JS');
  const [pending, setPending] = useState(false);

  const project = projects.find((p) => p.scriptId === activeScriptId);
  if (!open || !project) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60 backdrop-blur-xs">
      <div className="flex max-h-[82dvh] w-full flex-col rounded-t-2xl border-t border-slate-800 bg-slate-900 pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <FileCode2 className="h-4 w-4 text-sky-400" />
            <span>ファイル ({project.files.length})</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 active:bg-slate-800"
            aria-label="閉じる"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto p-4">
          {project.files.map((file) => {
            const key = getFileKey(file);
            const active = key === activeFileKey;
            const dirty = isFileDirty(project, file);
            const isManifest = file.type === 'JSON';

            return (
              <div
                key={key}
                className={`flex items-center justify-between rounded-xl border px-3 py-2.5 ${
                  active
                    ? 'border-sky-500/70 bg-sky-950/30'
                    : 'border-slate-800 bg-slate-950/60'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    selectFile(key);
                    onClose();
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                      file.type === 'SERVER_JS'
                        ? 'bg-emerald-950 text-emerald-300'
                        : file.type === 'HTML'
                          ? 'bg-orange-950 text-orange-300'
                          : 'bg-violet-950 text-violet-300'
                    }`}
                  >
                    {file.type === 'SERVER_JS'
                      ? 'GS'
                      : file.type === 'HTML'
                        ? 'HTML'
                        : 'JSON'}
                  </span>
                  <span className="truncate font-mono text-sm text-slate-100">
                    {getFileDisplayName(file)}
                  </span>
                  {dirty && (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
                  )}
                </button>

                {!isManifest && (
                  <div className="ml-2 flex items-center gap-1">
                    <button
                      type="button"
                      disabled={pending}
                      onClick={async () => {
                        const next = window.prompt(
                          '新しいファイル名（拡張子なし）',
                          file.name,
                        );
                        if (!next || next.trim() === file.name) {
                          return;
                        }
                        setPending(true);
                        try {
                          await renameFile(key, next.trim());
                        } finally {
                          setPending(false);
                        }
                      }}
                      className="rounded-lg p-1.5 text-slate-400 active:bg-slate-800 disabled:opacity-40"
                      aria-label="名前変更"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={async () => {
                        if (
                          !window.confirm(
                            `${getFileDisplayName(file)} を削除しますか？`,
                          )
                        ) {
                          return;
                        }
                        setPending(true);
                        try {
                          await deleteFile(key);
                        } finally {
                          setPending(false);
                        }
                      }}
                      className="rounded-lg p-1.5 text-slate-400 active:bg-slate-800 active:text-rose-400 disabled:opacity-40"
                      aria-label="削除"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newName.trim() || pending) {
              return;
            }
            setPending(true);
            try {
              const ok = await addFile(newName.trim(), newType);
              if (ok) {
                setNewName('');
                onClose();
              }
            } finally {
              setPending(false);
            }
          }}
          className="flex items-center gap-2 border-t border-slate-800 p-3"
        >
          <select
            value={newType}
            disabled={pending}
            onChange={(e) =>
              setNewType(e.target.value as 'SERVER_JS' | 'HTML')
            }
            className="rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-base text-slate-200 disabled:opacity-40"
          >
            <option value="SERVER_JS">.gs</option>
            <option value="HTML">.html</option>
          </select>
          <input
            type="text"
            value={newName}
            disabled={pending}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="新規ファイル名"
            className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 outline-none focus:border-sky-500 disabled:opacity-40"
          />
          <button
            type="submit"
            disabled={!newName.trim() || pending}
            className="flex shrink-0 items-center gap-1 rounded-xl bg-sky-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
          >
            <Plus className="h-4 w-4" />
            <span>追加</span>
          </button>
        </form>
      </div>
    </div>
  );
}
