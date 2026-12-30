import {
  AlertTriangle,
  ArrowUpFromLine,
  Check,
  Copy,
  ExternalLink,
  Plus,
  RefreshCw,
  Rocket,
  Star,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { isProjectDirty } from '../../lib/snapshot.ts';
import { useAppStore } from '../../store/useAppStore.ts';

interface DeploySheetProps {
  open: boolean;
  onClose: () => void;
}

export function DeploySheet({ open, onClose }: DeploySheetProps) {
  const {
    auth,
    projects,
    activeScriptId,
    syncing,
    pushActiveProject,
    refreshDeployments,
    setDefaultDeploymentId,
    createDeployment,
    updateDeployment,
  } = useAppStore();

  const activeProject =
    projects.find((p) => p.scriptId === activeScriptId) ?? null;

  const versionedDeployments = useMemo(() => {
    if (!activeProject) {
      return [];
    }
    return activeProject.deployments
      .filter((d) => d.versionNumber !== undefined)
      .sort((a, b) => (b.versionNumber ?? 0) - (a.versionNumber ?? 0));
  }, [activeProject]);

  const [mode, setMode] = useState<'update' | 'create'>('update');
  const [selectedDeploymentId, setSelectedDeploymentId] = useState('');
  const [description, setDescription] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open || !activeProject) {
      return;
    }
    if (versionedDeployments.length === 0) {
      setMode('create');
      setSelectedDeploymentId('');
      return;
    }
    const preferred =
      activeProject.defaultDeploymentId &&
      versionedDeployments.some(
        (d) => d.deploymentId === activeProject.defaultDeploymentId,
      )
        ? activeProject.defaultDeploymentId
        : versionedDeployments[0].deploymentId;
    setSelectedDeploymentId((prev) =>
      versionedDeployments.some((d) => d.deploymentId === prev)
        ? prev
        : preferred,
    );
  }, [open, activeProject, versionedDeployments]);

  if (!open || !activeProject) {
    return null;
  }

  const dirty = isProjectDirty(activeProject);

  const copyUrl = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      setCopiedId(id);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedId((cur) => (cur === id ? null : cur));
      }, 1800);
    } catch {
      window.prompt('URL をコピーしてください', url);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60 backdrop-blur-xs">
      <div className="flex max-h-[85dvh] w-full flex-col rounded-t-2xl border-t border-slate-800 bg-slate-900 pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <Rocket className="h-4 w-4 text-sky-400" />
            <span>デプロイ管理</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!auth.authenticated || syncing}
              onClick={() => void refreshDeployments()}
              className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-sky-400 active:bg-slate-800 disabled:opacity-40"
              aria-label="デプロイ一覧を更新"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`}
              />
              <span>更新</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 active:bg-slate-800"
              aria-label="閉じる"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {dirty && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-700/70 bg-amber-950/40 p-3 text-xs text-amber-100">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  未 Push
                  のローカル変更があります。デプロイはリモート上のコードに対して実行されます。
                </span>
              </div>
              <button
                type="button"
                disabled={!auth.authenticated || syncing}
                onClick={() => void pushActiveProject()}
                className="flex shrink-0 items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1.5 font-semibold text-white active:bg-amber-500 disabled:opacity-40"
              >
                <ArrowUpFromLine className="h-3.5 w-3.5" />
                <span>Push</span>
              </button>
            </div>
          )}

          {/* @HEAD テストデプロイ（読み取り専用） */}
          <section className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-emerald-950 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                  @HEAD
                </span>
                <span className="text-xs font-medium text-slate-200">
                  テストデプロイ（/dev）
                </span>
              </div>
              <span className="text-[10px] text-slate-500">読み取り専用</span>
            </div>

            {activeProject.headWebAppUrl ? (
              <div className="space-y-2">
                <p className="truncate font-mono text-[11px] text-slate-400">
                  {activeProject.headWebAppUrl}
                </p>
                <div className="flex gap-2">
                  <a
                    href={activeProject.headWebAppUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 py-2 text-xs font-medium text-slate-100 active:bg-slate-800"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-sky-400" />
                    <span>/dev を開く</span>
                  </a>
                  <button
                    type="button"
                    onClick={() =>
                      void copyUrl('head', activeProject.headWebAppUrl ?? '')
                    }
                    className="flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-300 active:bg-slate-800"
                  >
                    {copiedId === 'head' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedId === 'head' ? 'コピー済' : 'コピー'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Web アプリ用の @HEAD URL はまだ発行されていません。
                <code className="font-mono text-slate-400">
                  appsscript.json
                </code>{' '}
                で Web アプリを有効にして Push してください。
              </p>
            )}
          </section>

          {/* デプロイ作成・更新フォーム */}
          <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-900 p-1 text-xs font-medium">
              <button
                type="button"
                disabled={versionedDeployments.length === 0}
                onClick={() => setMode('update')}
                className={`rounded-md py-1.5 ${
                  mode === 'update'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-300 disabled:opacity-40'
                }`}
              >
                既存を更新
              </button>
              <button
                type="button"
                onClick={() => setMode('create')}
                className={`rounded-md py-1.5 ${
                  mode === 'create' ? 'bg-sky-600 text-white' : 'text-slate-300'
                }`}
              >
                新規作成
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!auth.authenticated || syncing) {
                  return;
                }
                if (mode === 'update') {
                  if (!selectedDeploymentId) {
                    return;
                  }
                  if (
                    !window.confirm(
                      '新しいバージョンを採番し、選択中のデプロイを更新しますか？',
                    )
                  ) {
                    return;
                  }
                  const res = await updateDeployment(
                    selectedDeploymentId,
                    description,
                  );
                  if (res) {
                    setDescription('');
                  }
                } else {
                  if (
                    !window.confirm(
                      '新しいバージョンを採番し、新規デプロイを作成しますか？',
                    )
                  ) {
                    return;
                  }
                  const res = await createDeployment(description);
                  if (res) {
                    setDescription('');
                    setSelectedDeploymentId(res.deploymentId);
                    setMode('update');
                  }
                }
              }}
              className="space-y-3"
            >
              {mode === 'update' && (
                <label className="block text-xs text-slate-300">
                  更新先デプロイ（URL 維持）
                  <select
                    value={selectedDeploymentId}
                    disabled={syncing}
                    onChange={(e) => setSelectedDeploymentId(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none focus:border-sky-500 disabled:opacity-50"
                  >
                    {versionedDeployments.map((d) => (
                      <option key={d.deploymentId} value={d.deploymentId}>
                        v{d.versionNumber}
                        {d.description ? ` - ${d.description}` : ''}
                        {d.deploymentId === activeProject.defaultDeploymentId
                          ? ' ★既定'
                          : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="block text-xs text-slate-300">
                バージョン／デプロイの説明（任意）
                <input
                  type="text"
                  value={description}
                  disabled={syncing}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="例: フォーム送信バグを修正"
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none focus:border-sky-500 disabled:opacity-50"
                />
              </label>

              <button
                type="submit"
                disabled={
                  !auth.authenticated ||
                  syncing ||
                  (mode === 'update' && !selectedDeploymentId)
                }
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-sky-600 py-2.5 text-sm font-semibold text-white active:bg-sky-500 disabled:opacity-40"
              >
                {mode === 'create' ? (
                  <Plus className="h-4 w-4" />
                ) : (
                  <Rocket className="h-4 w-4" />
                )}
                <span>
                  {syncing
                    ? 'デプロイ処理中...'
                    : mode === 'update'
                      ? '新バージョンでデプロイを更新'
                      : '新バージョンで新規デプロイを作成'}
                </span>
              </button>
            </form>
          </section>

          {/* バージョン固定デプロイ一覧 */}
          <section className="space-y-2">
            <h3 className="text-xs font-medium text-slate-400">
              バージョン固定デプロイ一覧（{versionedDeployments.length}件）
            </h3>

            {versionedDeployments.length === 0 ? (
              <p className="rounded-xl border border-slate-800/80 bg-slate-950/40 py-5 text-center text-xs text-slate-500">
                バージョン固定デプロイはまだありません。「新規作成」から作成できます。
              </p>
            ) : (
              <div className="space-y-2">
                {versionedDeployments.map((d) => {
                  const isDefault =
                    d.deploymentId === activeProject.defaultDeploymentId;
                  return (
                    <div
                      key={d.deploymentId}
                      className={`space-y-2 rounded-xl border p-3 ${
                        isDefault
                          ? 'border-sky-500/60 bg-sky-950/20'
                          : 'border-slate-800 bg-slate-950/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky-300">
                              v{d.versionNumber}
                            </span>
                            <span className="truncate text-sm font-medium text-slate-100">
                              {d.description || '（説明なし）'}
                            </span>
                          </div>
                          <p className="mt-1 truncate font-mono text-[10px] text-slate-500">
                            {d.deploymentId}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            void setDefaultDeploymentId(
                              isDefault ? undefined : d.deploymentId,
                            );
                            if (!isDefault) {
                              setSelectedDeploymentId(d.deploymentId);
                              setMode('update');
                            }
                          }}
                          className={`flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] ${
                            isDefault
                              ? 'border-amber-500/60 bg-amber-950/40 text-amber-300'
                              : 'border-slate-700 bg-slate-900 text-slate-400 active:bg-slate-800'
                          }`}
                          aria-label={
                            isDefault
                              ? '既定の更新先から外す'
                              : '既定の更新先に設定'
                          }
                        >
                          <Star
                            className={`h-3 w-3 ${isDefault ? 'fill-amber-400 text-amber-400' : ''}`}
                          />
                          <span>{isDefault ? '既定' : '既定にする'}</span>
                        </button>
                      </div>

                      {d.webAppUrl && (
                        <div className="flex gap-2 pt-1">
                          <a
                            href={d.webAppUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-800 bg-slate-900 py-1.5 text-xs text-slate-200 active:bg-slate-800"
                          >
                            <ExternalLink className="h-3.5 w-3.5 text-sky-400" />
                            <span>Web アプリを開く</span>
                          </a>
                          <button
                            type="button"
                            onClick={() =>
                              void copyUrl(d.deploymentId, d.webAppUrl ?? '')
                            }
                            className="flex items-center justify-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 active:bg-slate-800"
                          >
                            {copiedId === d.deploymentId ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {copiedId === d.deploymentId
                                ? 'コピー済'
                                : 'コピー'}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
