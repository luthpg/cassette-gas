import {
  ArrowUpFromLine,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitCompareArrows,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeProjectDiff,
  type FileDiffItem,
  type FileDiffStatus,
} from '../../lib/diff.ts';
import { useAppStore } from '../../store/useAppStore.ts';

interface DiffSheetProps {
  open: boolean;
  onClose: () => void;
  online: boolean;
}

const STATUS_BADGE: Record<
  FileDiffStatus,
  { label: string; className: string }
> = {
  added: {
    label: '追加',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  },
  modified: {
    label: '変更',
    className: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  },
  deleted: {
    label: '削除',
    className: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
  },
};

function DiffFileCard({ item }: { item: FileDiffItem }) {
  const [collapsed, setCollapsed] = useState(false);
  const badge = STATUS_BADGE[item.status];

  return (
    <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/70">
      <button
        type="button"
        onClick={() => setCollapsed((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left active:bg-slate-800/70"
      >
        <div className="flex min-w-0 items-center gap-2">
          {collapsed ? (
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
          )}
          <span
            className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}
          >
            {badge.label}
          </span>
          <span className="truncate font-mono text-xs font-medium text-slate-100">
            {item.displayName}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px]">
          {item.addedCount > 0 && (
            <span className="text-emerald-400">+{item.addedCount}</span>
          )}
          {item.removedCount > 0 && (
            <span className="text-rose-400">-{item.removedCount}</span>
          )}
        </div>
      </button>

      {!collapsed && (
        <div className="border-t border-slate-800 bg-slate-950 font-mono text-xs">
          {item.hunks.length === 0 ? (
            <p className="px-3 py-2 text-slate-500">
              {item.lineEndingChanged
                ? '改行コード（CRLF / LF）のみ変更されています'
                : '空のファイルです'}
            </p>
          ) : (
            item.hunks.map((hunk) => (
              <div
                key={`${hunk.oldStart}:${hunk.newStart}`}
                className="border-b border-slate-800/70 last:border-b-0"
              >
                <div className="bg-slate-900/90 px-3 py-1 text-[11px] text-sky-400/90">
                  @@ -{hunk.oldStart},{hunk.oldCount} +{hunk.newStart},
                  {hunk.newCount} @@
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse">
                    <tbody>
                      {hunk.lines.map((line) => {
                        const rowBg =
                          line.type === 'add'
                            ? 'bg-emerald-950/50 text-emerald-100'
                            : line.type === 'remove'
                              ? 'bg-rose-950/50 text-rose-100'
                              : 'text-slate-300';
                        const sign =
                          line.type === 'add'
                            ? '+'
                            : line.type === 'remove'
                              ? '-'
                              : ' ';
                        const signColor =
                          line.type === 'add'
                            ? 'text-emerald-400'
                            : line.type === 'remove'
                              ? 'text-rose-400'
                              : 'text-slate-600';
                        return (
                          <tr
                            key={`${line.type}:${line.oldLine ?? ''}:${line.newLine ?? ''}`}
                            className={rowBg}
                          >
                            <td className="w-8 select-none border-r border-slate-800/60 px-1.5 py-0.5 text-right text-[10px] text-slate-500">
                              {line.oldLine ?? ''}
                            </td>
                            <td className="w-8 select-none border-r border-slate-800/60 px-1.5 py-0.5 text-right text-[10px] text-slate-500">
                              {line.newLine ?? ''}
                            </td>
                            <td
                              className={`w-4 select-none px-1 py-0.5 text-center ${signColor}`}
                            >
                              {sign}
                            </td>
                            <td className="whitespace-pre px-1.5 py-0.5">
                              {line.text}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}

export function DiffSheet({ open, onClose, online }: DiffSheetProps) {
  const { auth, projects, activeScriptId, syncing, pushActiveProject } =
    useAppStore();
  const mountedRef = useRef(true);
  const prevOpenRef = useRef(open);
  const openSessionRef = useRef(0);

  if (prevOpenRef.current !== open) {
    prevOpenRef.current = open;
    openSessionRef.current += 1;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const activeProject =
    projects.find((p) => p.scriptId === activeScriptId) ?? null;

  const summary = useMemo(() => {
    if (!open || !activeProject) {
      return null;
    }
    return computeProjectDiff(activeProject);
  }, [open, activeProject]);

  if (!open || !activeProject || !summary) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/70">
      <div className="flex max-h-[88dvh] flex-col rounded-t-2xl border-t border-slate-800 bg-slate-950 pb-[env(safe-area-inset-bottom)]">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              変更差分（ローカル vs リモート）
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 active:bg-slate-800"
            aria-label="閉じる"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex shrink-0 items-center justify-between border-b border-slate-800/80 bg-slate-900/60 px-4 py-2 text-xs">
          <span className="text-slate-300">
            {summary.changedCount > 0
              ? `${summary.changedCount} ファイルに変更あり`
              : '未 Push の変更はありません'}
          </span>
          {summary.changedCount > 0 && (
            <div className="flex items-center gap-2 font-mono">
              <span className="text-emerald-400">+{summary.totalAdded}</span>
              <span className="text-rose-400">-{summary.totalRemoved}</span>
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {summary.changedCount === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-slate-400">
              <CheckCircle2 className="h-8 w-8 text-emerald-400" />
              <p className="text-sm">リモートと同期済みです</p>
              <p className="text-xs text-slate-500">
                ローカルで編集するとここに差分が表示されます
              </p>
            </div>
          ) : (
            summary.files.map((item) => (
              <DiffFileCard key={item.key} item={item} />
            ))
          )}
        </div>

        {summary.changedCount > 0 && (
          <div className="flex shrink-0 items-center gap-2 border-t border-slate-800 bg-slate-900/90 px-4 py-3">
            <button
              type="button"
              disabled={!auth.authenticated || !online || syncing}
              onClick={() => {
                if (
                  !window.confirm(
                    `「${activeProject.title}」の変更（${summary.changedCount} ファイル）を GAS へ Push しますか？`,
                  )
                ) {
                  return;
                }
                const startedScriptId = activeProject.scriptId;
                const startedSession = openSessionRef.current;
                void pushActiveProject().then(() => {
                  const state = useAppStore.getState();
                  if (
                    mountedRef.current &&
                    openSessionRef.current === startedSession &&
                    state.activeScriptId === startedScriptId &&
                    state.toast?.type !== 'error'
                  ) {
                    onClose();
                  }
                });
              }}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white active:bg-sky-500 disabled:opacity-40"
            >
              <ArrowUpFromLine className="h-4 w-4" />
              <span>
                {!online
                  ? 'オフラインのため Push 不可'
                  : syncing
                    ? 'Push 中...'
                    : 'この内容で Push'}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
