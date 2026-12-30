import { AlertTriangle, Code2, Globe, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  type ManifestPatch,
  mergeAppsScriptManifest,
  parseAppsScriptManifest,
  type WebAppAccess,
  type WebAppExecuteAs,
} from '../../lib/manifest.ts';

interface ManifestFormProps {
  source: string;
  onChange: (nextSource: string) => void;
  onSwitchToRaw: () => void;
}

const TIMEZONE_PRESETS = ['Asia/Tokyo', 'UTC', 'America/Los_Angeles'];

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function ManifestForm({
  source,
  onChange,
  onSwitchToRaw,
}: ManifestFormProps) {
  const [guardNotice, setGuardNotice] = useState<string | null>(null);
  const parsed = parseAppsScriptManifest(source);
  const parsedTimeZone = parsed.ok ? parsed.config.timeZone : '';
  const [timeZoneInput, setTimeZoneInput] = useState(parsedTimeZone);
  const [timeZoneError, setTimeZoneError] = useState<string | null>(null);

  useEffect(() => {
    setTimeZoneInput(parsedTimeZone);
    setTimeZoneError(null);
  }, [parsedTimeZone]);

  if (!parsed.ok) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
        <AlertTriangle className="h-9 w-9 text-amber-400" />
        <div className="max-w-sm space-y-1.5">
          <p className="text-sm font-semibold text-slate-100">
            appsscript.json を解析できませんでした
          </p>
          <p className="font-mono text-xs text-slate-400">{parsed.error}</p>
        </div>
        <button
          type="button"
          onClick={onSwitchToRaw}
          className="flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white active:bg-sky-500"
        >
          <Code2 className="h-4 w-4" />
          <span>Raw JSON で修正する</span>
        </button>
      </div>
    );
  }

  const { config } = parsed;
  const hasInvalidCombinationInSource =
    config.webApp.enabled &&
    config.webApp.executeAs === 'USER_ACCESSING' &&
    config.webApp.access === 'ANYONE_ANONYMOUS';

  const applyPatch = (patch: ManifestPatch) => {
    const result = mergeAppsScriptManifest(source, patch);
    if (!result) {
      return;
    }
    if (result.guarded) {
      setGuardNotice(
        '「アクセスしたユーザー」実行と「全員（匿名含む）」は併用できないため、設定を自動調整しました。',
      );
    } else {
      setGuardNotice(null);
    }
    onChange(result.source);
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-4">
      <div className="mx-auto max-w-lg space-y-4 pb-8">
        <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-100">
                Web アプリ公開設定（webapp）
              </h2>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={config.webApp.enabled}
                onChange={(e) =>
                  applyPatch({
                    webApp: {
                      ...config.webApp,
                      enabled: e.target.checked,
                    },
                  })
                }
                className="h-4 w-4 accent-sky-500"
              />
              <span>{config.webApp.enabled ? '有効' : '無効'}</span>
            </label>
          </div>

          {!config.webApp.enabled ? (
            <p className="text-xs text-slate-400">
              有効にすると、GAS の Web アプリとしてデプロイするための{' '}
              <code className="font-mono text-slate-300">webapp</code>{' '}
              設定をマニフェストへ追加します。
            </p>
          ) : (
            <div className="space-y-3 pt-1">
              {hasInvalidCombinationInSource && (
                <div className="flex items-start justify-between gap-2 rounded-xl border border-amber-700/70 bg-amber-950/50 p-3 text-xs text-amber-100">
                  <div className="space-y-1">
                    <p className="font-semibold">
                      不正な組み合わせを検出しました
                    </p>
                    <p className="text-amber-200/90">
                      USER_ACCESSING と ANYONE_ANONYMOUS は GAS
                      仕様上デプロイできません。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      applyPatch({
                        webApp: config.webApp,
                        changedWebAppField: 'executeAs',
                      })
                    }
                    className="shrink-0 rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-semibold text-white active:bg-amber-500"
                  >
                    自動修正
                  </button>
                </div>
              )}

              {guardNotice && (
                <div className="rounded-xl border border-sky-800/70 bg-sky-950/50 p-3 text-xs text-sky-100">
                  {guardNotice}
                </div>
              )}

              <label className="block text-xs text-slate-300">
                次のユーザーとして実行（executeAs）
                <select
                  value={config.webApp.executeAs}
                  onChange={(e) =>
                    applyPatch({
                      webApp: {
                        ...config.webApp,
                        executeAs: e.target.value as WebAppExecuteAs,
                      },
                      changedWebAppField: 'executeAs',
                    })
                  }
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none focus:border-sky-500"
                >
                  <option value="USER_DEPLOYING">自分（USER_DEPLOYING）</option>
                  <option value="USER_ACCESSING">
                    アクセスしたユーザー（USER_ACCESSING）
                  </option>
                </select>
              </label>

              <label className="block text-xs text-slate-300">
                アクセスできるユーザー（access）
                <select
                  value={config.webApp.access}
                  onChange={(e) =>
                    applyPatch({
                      webApp: {
                        ...config.webApp,
                        access: e.target.value as WebAppAccess,
                      },
                      changedWebAppField: 'access',
                    })
                  }
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none focus:border-sky-500"
                >
                  <option value="MYSELF">自分のみ（MYSELF）</option>
                  <option value="DOMAIN">
                    Google Workspace ドメイン内（DOMAIN）
                  </option>
                  <option value="ANYONE">
                    Google アカウントを持つ全員（ANYONE）
                  </option>
                  <option
                    value="ANYONE_ANONYMOUS"
                    disabled={config.webApp.executeAs === 'USER_ACCESSING'}
                  >
                    全員（匿名含む / ANYONE_ANONYMOUS）
                    {config.webApp.executeAs === 'USER_ACCESSING'
                      ? ' — 併用不可'
                      : ''}
                  </option>
                </select>
              </label>

              <p className="text-[11px] text-slate-400">
                ※
                フォームの「アクセスしたユーザー」実行時は匿名アクセスを選択できないよう自動ガードされます。変更後は
                Push・デプロイで反映されます。
              </p>
            </div>
          )}
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <h2 className="text-sm font-semibold text-slate-100">
            基本マニフェスト設定
          </h2>

          <div className="space-y-2">
            <label className="block text-xs text-slate-300">
              タイムゾーン（timeZone）
              <input
                type="text"
                value={timeZoneInput}
                onChange={(e) => {
                  setTimeZoneInput(e.target.value);
                  if (timeZoneError) {
                    setTimeZoneError(null);
                  }
                }}
                onBlur={() => {
                  const trimmed = timeZoneInput.trim();
                  if (!trimmed) {
                    setTimeZoneInput(config.timeZone);
                    setTimeZoneError(null);
                    return;
                  }
                  if (!isValidTimeZone(trimmed)) {
                    setTimeZoneError(
                      '有効な IANA タイムゾーンを入力してください（例: Asia/Tokyo, UTC）',
                    );
                    return;
                  }
                  setTimeZoneError(null);
                  setTimeZoneInput(trimmed);
                  if (trimmed !== config.timeZone) {
                    applyPatch({ timeZone: trimmed });
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.currentTarget.blur();
                  }
                }}
                placeholder="Asia/Tokyo"
                aria-invalid={Boolean(timeZoneError)}
                className={`mt-1.5 w-full rounded-xl border bg-slate-950 px-3 py-2.5 font-mono text-base text-slate-100 outline-none ${
                  timeZoneError
                    ? 'border-rose-500 focus:border-rose-400'
                    : 'border-slate-700 focus:border-sky-500'
                }`}
              />
            </label>
            {timeZoneError && (
              <p className="text-[11px] text-rose-300">{timeZoneError}</p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {TIMEZONE_PRESETS.map((tz) => (
                <button
                  key={tz}
                  type="button"
                  onClick={() => {
                    setTimeZoneInput(tz);
                    setTimeZoneError(null);
                    applyPatch({ timeZone: tz });
                  }}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] ${
                    config.timeZone === tz && !timeZoneError
                      ? 'border-sky-500 bg-sky-950/60 text-sky-300'
                      : 'border-slate-700 bg-slate-950 text-slate-400 active:bg-slate-800'
                  }`}
                >
                  {tz}
                </button>
              ))}
            </div>
          </div>

          <label className="block text-xs text-slate-300">
            ランタイム（runtimeVersion）
            <select
              value={config.runtimeVersion}
              onChange={(e) => applyPatch({ runtimeVersion: e.target.value })}
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none focus:border-sky-500"
            >
              <option value="V8">V8（推奨）</option>
              <option value="DEPRECATED_ES5">DEPRECATED_ES5</option>
            </select>
          </label>

          <label className="block text-xs text-slate-300">
            例外ログ（exceptionLogging）
            <select
              value={config.exceptionLogging}
              onChange={(e) => applyPatch({ exceptionLogging: e.target.value })}
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none focus:border-sky-500"
            >
              <option value="STACKDRIVER">Cloud Logging（STACKDRIVER）</option>
              <option value="NONE">出力しない（NONE）</option>
            </select>
          </label>
        </section>

        {config.preservedKeys.length > 0 && (
          <section className="space-y-2 rounded-2xl border border-slate-800/80 bg-slate-900/40 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              <span>非破壊マージで保持されるキー</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {config.preservedKeys.map((key) => (
                <span
                  key={key}
                  className="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-slate-300"
                >
                  {key}
                </span>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
