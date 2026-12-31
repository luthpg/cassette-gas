import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  Code2,
  ExternalLink,
  FileCode2,
  FolderKanban,
  GitCompareArrows,
  LogIn,
  LogOut,
  RefreshCw,
  Rocket,
  SlidersHorizontal,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AccessoryBar } from './components/editor/AccessoryBar.tsx';
import {
  CodeEditor,
  type CodeEditorHandle,
} from './components/editor/CodeEditor.tsx';
import { ManifestForm } from './components/editor/ManifestForm.tsx';
import { DeploySheet } from './components/sheets/DeploySheet.tsx';
import { DiffSheet } from './components/sheets/DiffSheet.tsx';
import { FileSheet } from './components/sheets/FileSheet.tsx';
import { ProjectSheet } from './components/sheets/ProjectSheet.tsx';
import { registerServiceWorker, useOnlineStatus } from './lib/pwa.ts';
import {
  getFileDisplayName,
  getFileKey,
  isProjectDirty,
} from './lib/snapshot.ts';
import { useAppStore } from './store/useAppStore.ts';

export function App() {
  const {
    auth,
    authLoading,
    projects,
    activeScriptId,
    activeFileKey,
    syncing,
    toast,
    init,
    refreshAuth,
    logout,
    pullActiveProject,
    pushActiveProject,
    updateFileSource,
    clearToast,
  } = useAppStore();

  const editorRef = useRef<CodeEditorHandle | null>(null);
  const [projectSheetOpen, setProjectSheetOpen] = useState(false);
  const [fileSheetOpen, setFileSheetOpen] = useState(false);
  const [deploySheetOpen, setDeploySheetOpen] = useState(false);
  const [diffSheetOpen, setDiffSheetOpen] = useState(false);
  const [manifestViewMode, setManifestViewMode] = useState<'form' | 'raw'>(
    'form',
  );
  const [lineWrapping, setLineWrapping] = useState(true);
  const [viewportStyle, setViewportStyle] = useState<{
    height?: string;
    top?: string;
    keyboardOpen: boolean;
  }>({ keyboardOpen: false });
  const [applySwUpdate, setApplySwUpdate] = useState<(() => void) | null>(null);
  const online = useOnlineStatus(() => {
    void refreshAuth();
  });

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) {
      return;
    }

    const update = () => {
      const scale = vv.scale ?? 1;
      const keyboardOpen =
        scale <= 1.05 && window.innerHeight - vv.height > 120;
      setViewportStyle({
        height: `${Math.round(vv.height)}px`,
        top: `${Math.round(vv.offsetTop)}px`,
        keyboardOpen,
      });
    };

    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);

  const handleFormat = () => {
    const res = editorRef.current?.formatDocument();
    if (!res) {
      return;
    }
    if (!res.ok) {
      useAppStore.setState({
        toast: {
          type: 'error',
          message: res.error ?? 'コードの整形に失敗しました。',
        },
      });
      return;
    }
    useAppStore.setState({
      toast: {
        type: 'info',
        message: res.changed
          ? 'コードを整形しました。'
          : 'すでに整形済みです。',
      },
    });
  };

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    registerServiceWorker((apply) => {
      setApplySwUpdate(() => apply);
    });
  }, []);

  const activeProject =
    projects.find((p) => p.scriptId === activeScriptId) ?? null;
  const activeFile =
    activeProject?.files.find((f) => getFileKey(f) === activeFileKey) ?? null;
  const dirty = activeProject ? isProjectDirty(activeProject) : false;
  const isManifestFile =
    activeFile?.type === 'JSON' && activeFile.name === 'appsscript';
  const showManifestForm = isManifestFile && manifestViewMode === 'form';

  return (
    <div
      style={
        viewportStyle.height
          ? {
              height: viewportStyle.height,
              top: viewportStyle.top,
            }
          : undefined
      }
      className="fixed inset-x-0 top-0 flex h-[100dvh] flex-col overflow-hidden bg-slate-950 text-slate-100"
    >
      <header className="flex shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/95 px-3 pt-[calc(env(safe-area-inset-top)+0.375rem)] pb-2">
        <button
          type="button"
          onClick={() => setProjectSheetOpen(true)}
          className="flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1 text-left active:bg-slate-800"
        >
          <Code2 className="h-4 w-4 shrink-0 text-sky-400" />
          <span className="truncate text-sm font-semibold">
            {activeProject ? activeProject.title : 'cassette-gas'}
          </span>
          {dirty && (
            <span
              className="h-2 w-2 shrink-0 rounded-full bg-amber-400"
              title="未 Push の変更があります"
            />
          )}
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          {!online && (
            <span
              className="flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-300"
              title="オフライン（ローカル編集のみ可能）"
            >
              <WifiOff className="h-3 w-3" />
              <span>オフライン</span>
            </span>
          )}
          {activeProject && (
            <a
              href={`https://script.google.com/home/projects/${encodeURIComponent(activeProject.scriptId)}/edit`}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg p-1.5 text-slate-400 active:bg-slate-800"
              aria-label="公式 GAS エディタで開く"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          )}

          {authLoading ? null : auth.authenticated ? (
            <button
              type="button"
              onClick={() => {
                if (
                  window.confirm(
                    `${auth.email ?? 'Google アカウント'} からログアウトしますか？`,
                  )
                ) {
                  void logout();
                }
              }}
              className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 active:bg-slate-700"
            >
              <LogOut className="h-3.5 w-3.5 text-slate-400" />
              <span className="max-w-[110px] truncate">
                {auth.email ?? '連携中'}
              </span>
            </button>
          ) : (
            <a
              href="/api/auth/login"
              className="flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1 text-xs font-semibold text-white active:bg-sky-500"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>ログイン</span>
            </a>
          )}
        </div>
      </header>

      {activeFile && (
        <div className="flex shrink-0 items-center justify-between border-b border-slate-800/80 bg-slate-950 px-3 py-1.5 text-xs">
          <button
            type="button"
            onClick={() => setFileSheetOpen(true)}
            className="flex items-center gap-1.5 font-mono text-slate-300"
          >
            <FileCode2 className="h-3.5 w-3.5 text-sky-400" />
            <span>{getFileDisplayName(activeFile)}</span>
          </button>
          <div className="flex items-center gap-2">
            {isManifestFile && (
              <div className="flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setManifestViewMode('form')}
                  className={`flex items-center gap-1 rounded-md px-2 py-0.5 ${
                    manifestViewMode === 'form'
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400'
                  }`}
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  <span>フォーム</span>
                </button>
                <button
                  type="button"
                  onClick={() => setManifestViewMode('raw')}
                  className={`flex items-center gap-1 rounded-md px-2 py-0.5 ${
                    manifestViewMode === 'raw'
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400'
                  }`}
                >
                  <Code2 className="h-3 w-3" />
                  <span>Raw JSON</span>
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => setDiffSheetOpen(true)}
              className={`flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] active:bg-slate-800 ${
                dirty
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-slate-800 bg-slate-900 text-slate-400'
              }`}
              aria-label="変更差分を表示"
            >
              <GitCompareArrows className="h-3 w-3" />
              <span>{dirty ? '差分あり' : '同期済み'}</span>
            </button>
          </div>
        </div>
      )}

      {applySwUpdate && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-sky-800/80 bg-sky-950/90 px-3 py-1.5 text-xs text-sky-100">
          <span>新しいバージョンが利用可能です</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => applySwUpdate()}
              className="flex items-center gap-1 rounded-md bg-sky-600 px-2 py-0.5 text-[11px] font-semibold text-white active:bg-sky-500"
            >
              <RefreshCw className="h-3 w-3" />
              <span>更新</span>
            </button>
            <button
              type="button"
              onClick={() => setApplySwUpdate(null)}
              className="rounded p-0.5 text-sky-300 active:bg-sky-900"
              aria-label="更新通知を閉じる"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div
          role={toast.type === 'error' ? 'alert' : 'status'}
          className={`fixed top-[max(0.5rem,env(safe-area-inset-top))] right-3 left-3 z-[60] flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs shadow-lg backdrop-blur-sm ${
            toast.type === 'error'
              ? 'border-rose-700/80 bg-rose-950/95 text-rose-100'
              : 'border-sky-700/80 bg-sky-950/95 text-sky-100'
          }`}
        >
          <div className="min-w-0 flex-1">
            <span>{toast.message}</span>
            {toast.actionUrl && (
              <a
                href={toast.actionUrl}
                target="_blank"
                rel="noreferrer"
                className="ml-2 underline"
              >
                設定ページを開く
              </a>
            )}
          </div>
          <button
            type="button"
            onClick={clearToast}
            className="shrink-0 p-0.5"
            aria-label="通知を閉じる"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {activeFile && !showManifestForm && (
        <AccessoryBar
          editorRef={editorRef}
          lineWrapping={lineWrapping}
          onToggleLineWrapping={() => setLineWrapping((prev) => !prev)}
          onFormat={handleFormat}
        />
      )}

      <main className="relative min-h-0 flex-1 overflow-hidden">
        {activeProject && activeFile ? (
          showManifestForm ? (
            <ManifestForm
              key={activeProject.scriptId}
              source={activeFile.source}
              onChange={(next) => {
                void updateFileSource(getFileKey(activeFile), next);
              }}
              onSwitchToRaw={() => setManifestViewMode('raw')}
            />
          ) : (
            <CodeEditor
              key={`${activeProject.scriptId}:${getFileKey(activeFile)}`}
              ref={editorRef}
              value={activeFile.source}
              fileType={activeFile.type}
              lineWrapping={lineWrapping}
              onChange={(next) => {
                void updateFileSource(getFileKey(activeFile), next);
              }}
            />
          )
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
            <Code2 className="h-10 w-10 text-sky-400" />
            <div className="space-y-1">
              <h1 className="text-lg font-bold">cassette-gas</h1>
              <p className="text-sm text-slate-400">
                モバイル向けに軽量化した Google Apps Script エディタ
              </p>
            </div>
            {!auth.authenticated ? (
              <a
                href="/api/auth/login"
                className="flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-3 text-sm font-semibold text-white active:bg-sky-500"
              >
                <LogIn className="h-4 w-4" />
                <span>Google アカウントでログイン</span>
              </a>
            ) : (
              <button
                type="button"
                onClick={() => setProjectSheetOpen(true)}
                className="flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-3 text-sm font-semibold text-white active:bg-sky-500"
              >
                <FolderKanban className="h-4 w-4" />
                <span>プロジェクトを Clone / 作成</span>
              </button>
            )}
          </div>
        )}
      </main>

      {!viewportStyle.keyboardOpen && (
        <nav className="grid shrink-0 grid-cols-5 border-t border-slate-800 bg-slate-900 pb-[env(safe-area-inset-bottom)] text-[11px] font-medium">
          <button
            type="button"
            disabled={!activeProject}
            onClick={() => setFileSheetOpen(true)}
            className="flex flex-col items-center gap-1 py-2 text-slate-300 active:bg-slate-800 disabled:opacity-35"
          >
            <FileCode2 className="h-4 w-4" />
            <span>ファイル</span>
          </button>

          <button
            type="button"
            disabled={
              !activeProject || !auth.authenticated || !online || syncing
            }
            onClick={() => {
              if (
                dirty &&
                !window.confirm(
                  '未 Push のローカル変更があります。リモートの内容で上書きしますか？',
                )
              ) {
                return;
              }
              void pullActiveProject();
            }}
            className="flex flex-col items-center gap-1 py-2 text-slate-300 active:bg-slate-800 disabled:opacity-35"
          >
            <ArrowDownToLine className="h-4 w-4" />
            <span>Pull</span>
          </button>

          <button
            type="button"
            disabled={
              !activeProject || !auth.authenticated || !online || syncing
            }
            onClick={() => {
              if (
                !window.confirm(
                  `「${activeProject?.title}」の全ファイルを GAS へ Push しますか？`,
                )
              ) {
                return;
              }
              void pushActiveProject();
            }}
            className="relative flex flex-col items-center gap-1 py-2 text-slate-300 active:bg-slate-800 disabled:opacity-35"
          >
            <ArrowUpFromLine className="h-4 w-4" />
            <span>Push</span>
            {dirty && (
              <span className="absolute top-1.5 right-6 h-2 w-2 rounded-full bg-amber-400" />
            )}
          </button>

          <button
            type="button"
            disabled={!activeProject}
            onClick={() => setDeploySheetOpen(true)}
            className="flex flex-col items-center gap-1 py-2 text-slate-300 active:bg-slate-800 disabled:opacity-35"
          >
            <Rocket className="h-4 w-4" />
            <span>デプロイ</span>
          </button>

          <button
            type="button"
            onClick={() => setProjectSheetOpen(true)}
            className="flex flex-col items-center gap-1 py-2 text-slate-300 active:bg-slate-800"
          >
            <FolderKanban className="h-4 w-4" />
            <span>プロジェクト</span>
          </button>
        </nav>
      )}

      <ProjectSheet
        open={projectSheetOpen}
        onClose={() => setProjectSheetOpen(false)}
      />
      <FileSheet open={fileSheetOpen} onClose={() => setFileSheetOpen(false)} />
      <DeploySheet
        key={activeScriptId ?? 'none'}
        open={deploySheetOpen}
        onClose={() => setDeploySheetOpen(false)}
      />
      <DiffSheet
        key={`diff:${activeScriptId ?? 'none'}`}
        open={diffSheetOpen}
        onClose={() => setDiffSheetOpen(false)}
        online={online}
      />
    </div>
  );
}
