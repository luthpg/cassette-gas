import { FolderKanban, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { DriveScriptItem } from '../../../shared/types.ts';
import { ApiError, listDriveScripts } from '../../lib/api.ts';
import { isProjectDirty } from '../../lib/snapshot.ts';
import { useAppStore } from '../../store/useAppStore.ts';

interface ProjectSheetProps {
  open: boolean;
  onClose: () => void;
}

export function ProjectSheet({ open, onClose }: ProjectSheetProps) {
  const {
    auth,
    projects,
    activeScriptId,
    syncing,
    refreshAuth,
    selectProject,
    createProject,
    cloneProject,
    removeLocalProject,
  } = useAppStore();

  const [tab, setTab] = useState<'local' | 'create' | 'clone'>('local');
  const [newTitle, setNewTitle] = useState('');
  const [cloneId, setCloneId] = useState('');
  const [driveScripts, setDriveScripts] = useState<DriveScriptItem[]>([]);
  const [loadingDrive, setLoadingDrive] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);

  const fetchDriveScripts = useCallback(() => {
    setLoadingDrive(true);
    setDriveError(null);
    listDriveScripts()
      .then((items) => setDriveScripts(items))
      .catch((err: unknown) => {
        setDriveScripts([]);
        if (err instanceof ApiError) {
          setDriveError(err.message);
          if (err.status === 401) {
            void refreshAuth();
          }
        } else if (err instanceof Error) {
          setDriveError(err.message);
        } else {
          setDriveError('Google Drive の一覧取得に失敗しました。');
        }
      })
      .finally(() => setLoadingDrive(false));
  }, [refreshAuth]);

  useEffect(() => {
    if (!open || tab !== 'clone' || !auth.authenticated) {
      return;
    }
    fetchDriveScripts();
  }, [open, tab, auth.authenticated, fetchDriveScripts]);

  const handleClone = async (
    rawId: string,
    fallbackTitle?: string,
  ): Promise<boolean> => {
    const id = rawId.trim();
    if (!id || syncing) {
      return false;
    }
    const existing = projects.find((p) => p.scriptId === id);
    let force = false;
    if (existing && isProjectDirty(existing)) {
      if (
        !window.confirm(
          `「${existing.title}」には未 Push のローカル変更があります。リモートの内容で上書きして再 Clone しますか？`,
        )
      ) {
        return false;
      }
      force = true;
    }
    return cloneProject(id, { force, fallbackTitle });
  };

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60 backdrop-blur-xs">
      <div className="flex max-h-[82dvh] w-full flex-col rounded-t-2xl border-t border-slate-800 bg-slate-900 pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <FolderKanban className="h-4 w-4 text-sky-400" />
            <span>プロジェクト</span>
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

        <div className="grid grid-cols-3 gap-1 border-b border-slate-800 p-2 text-xs font-medium">
          <button
            type="button"
            onClick={() => setTab('local')}
            className={`rounded-lg py-2 ${
              tab === 'local'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-800/70 text-slate-300'
            }`}
          >
            ローカル ({projects.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('clone')}
            className={`rounded-lg py-2 ${
              tab === 'clone'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-800/70 text-slate-300'
            }`}
          >
            Clone
          </button>
          <button
            type="button"
            onClick={() => setTab('create')}
            className={`rounded-lg py-2 ${
              tab === 'create'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-800/70 text-slate-300'
            }`}
          >
            新規作成
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {tab === 'local' && (
            <div className="space-y-2">
              {projects.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-400">
                  ローカルにプロジェクトがありません。Clone
                  または新規作成から開始してください。
                </p>
              ) : (
                projects.map((p) => {
                  const active = p.scriptId === activeScriptId;
                  const dirty = isProjectDirty(p);
                  return (
                    <div
                      key={p.scriptId}
                      className={`flex items-center justify-between rounded-xl border p-3 ${
                        active
                          ? 'border-sky-500/70 bg-sky-950/30'
                          : 'border-slate-800 bg-slate-950/60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          selectProject(p.scriptId);
                          onClose();
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium text-slate-100">
                            {p.title}
                          </span>
                          {dirty && (
                            <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
                          )}
                        </div>
                        <p className="truncate font-mono text-[11px] text-slate-400">
                          {p.scriptId}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            window.confirm(
                              `「${p.title}」をローカルから削除しますか？（Google Drive 上の本体は消えません）`,
                            )
                          ) {
                            void removeLocalProject(p.scriptId);
                          }
                        }}
                        className="ml-2 rounded-lg p-2 text-slate-400 active:bg-slate-800 active:text-rose-400"
                        aria-label="ローカルから削除"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {tab === 'create' && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newTitle.trim() || syncing) {
                  return;
                }
                const ok = await createProject(newTitle.trim());
                if (ok) {
                  setNewTitle('');
                  onClose();
                }
              }}
              className="space-y-3"
            >
              <label className="block text-xs text-slate-300">
                プロジェクト名
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="例: My Mobile Script"
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none focus:border-sky-500"
                />
              </label>
              <button
                type="submit"
                disabled={!auth.authenticated || syncing || !newTitle.trim()}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
              >
                <Plus className="h-4 w-4" />
                <span>{syncing ? '作成中...' : 'GAS プロジェクトを作成'}</span>
              </button>
            </form>
          )}

          {tab === 'clone' && (
            <div className="space-y-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const ok = await handleClone(cloneId);
                  if (ok) {
                    setCloneId('');
                    onClose();
                  }
                }}
                className="space-y-2"
              >
                <label className="block text-xs text-slate-300">
                  Script ID を直接指定
                  <input
                    type="text"
                    value={cloneId}
                    onChange={(e) => setCloneId(e.target.value)}
                    placeholder="1abcDEF..."
                    className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 font-mono text-base text-slate-100 outline-none focus:border-sky-500"
                  />
                </label>
                <button
                  type="submit"
                  disabled={!auth.authenticated || syncing || !cloneId.trim()}
                  className="w-full rounded-xl bg-sky-600 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {syncing ? 'Clone 中...' : 'ID で Clone'}
                </button>
              </form>

              <div className="border-t border-slate-800 pt-3">
                <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
                  <span>Google Drive の GAS プロジェクト</span>
                  <button
                    type="button"
                    disabled={loadingDrive}
                    onClick={fetchDriveScripts}
                    className="flex items-center gap-1 text-sky-400 disabled:opacity-40"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${loadingDrive ? 'animate-spin' : ''}`}
                    />
                    <span>更新</span>
                  </button>
                </div>

                {loadingDrive ? (
                  <p className="py-4 text-center text-xs text-slate-400">
                    読み込み中...
                  </p>
                ) : driveError ? (
                  <div className="space-y-2 rounded-xl border border-rose-800/70 bg-rose-950/40 p-3 text-center">
                    <p className="text-xs text-rose-200">{driveError}</p>
                    <button
                      type="button"
                      onClick={fetchDriveScripts}
                      className="rounded-lg bg-rose-900/70 px-3 py-1.5 text-xs font-medium text-rose-100 active:bg-rose-800"
                    >
                      再試行
                    </button>
                  </div>
                ) : driveScripts.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-500">
                    見つかりませんでした（ID 直接入力も利用できます）
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {driveScripts.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        disabled={syncing}
                        onClick={async () => {
                          const ok = await handleClone(item.id, item.name);
                          if (ok) {
                            onClose();
                          }
                        }}
                        className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-left active:bg-slate-800"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-slate-100">
                            {item.name}
                          </div>
                          <div className="truncate font-mono text-[11px] text-slate-500">
                            {item.id}
                          </div>
                        </div>
                        <span className="ml-2 shrink-0 text-xs font-medium text-sky-400">
                          Clone
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
