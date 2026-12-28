export type WebAppExecuteAs = 'USER_DEPLOYING' | 'USER_ACCESSING';
export type WebAppAccess = 'MYSELF' | 'DOMAIN' | 'ANYONE' | 'ANYONE_ANONYMOUS';

export interface ManifestWebAppConfig {
  enabled: boolean;
  executeAs: WebAppExecuteAs;
  access: WebAppAccess;
}

export interface ManifestFormConfig {
  timeZone: string;
  runtimeVersion: string;
  exceptionLogging: string;
  webApp: ManifestWebAppConfig;
  preservedKeys: string[];
}

export type ManifestParseResult =
  | { ok: true; raw: Record<string, unknown>; config: ManifestFormConfig }
  | { ok: false; error: string };

const VALID_EXECUTE_AS = new Set<WebAppExecuteAs>([
  'USER_DEPLOYING',
  'USER_ACCESSING',
]);
const VALID_ACCESS = new Set<WebAppAccess>([
  'MYSELF',
  'DOMAIN',
  'ANYONE',
  'ANYONE_ANONYMOUS',
]);
const MANAGED_TOP_LEVEL_KEYS = new Set([
  'timeZone',
  'runtimeVersion',
  'exceptionLogging',
  'webapp',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * GAS の仕様上、executeAs: "USER_ACCESSING" と access: "ANYONE_ANONYMOUS" の
 * 組み合わせはデプロイ時にエラーになるため、フォーム側で自動ガードする。
 */
export function normalizeWebAppConfig(
  next: ManifestWebAppConfig,
  changedField?: 'executeAs' | 'access',
): { config: ManifestWebAppConfig; guarded: boolean } {
  if (
    next.executeAs === 'USER_ACCESSING' &&
    next.access === 'ANYONE_ANONYMOUS'
  ) {
    if (changedField === 'access') {
      return {
        config: { ...next, executeAs: 'USER_DEPLOYING' },
        guarded: true,
      };
    }
    return {
      config: { ...next, access: 'ANYONE' },
      guarded: true,
    };
  }
  return { config: next, guarded: false };
}

export function parseAppsScriptManifest(source: string): ManifestParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'appsscript.json の JSON 構文が不正です。',
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      error:
        'appsscript.json のルートは JSON オブジェクトである必要があります。',
    };
  }

  const rawWebapp = isPlainObject(parsed.webapp) ? parsed.webapp : null;
  const rawExecuteAs =
    rawWebapp &&
    typeof rawWebapp.executeAs === 'string' &&
    VALID_EXECUTE_AS.has(rawWebapp.executeAs as WebAppExecuteAs)
      ? (rawWebapp.executeAs as WebAppExecuteAs)
      : 'USER_DEPLOYING';
  const rawAccess =
    rawWebapp &&
    typeof rawWebapp.access === 'string' &&
    VALID_ACCESS.has(rawWebapp.access as WebAppAccess)
      ? (rawWebapp.access as WebAppAccess)
      : 'MYSELF';

  const preservedKeys = Object.keys(parsed).filter(
    (key) => !MANAGED_TOP_LEVEL_KEYS.has(key),
  );

  return {
    ok: true,
    raw: parsed,
    config: {
      timeZone:
        typeof parsed.timeZone === 'string' ? parsed.timeZone : 'Asia/Tokyo',
      runtimeVersion:
        typeof parsed.runtimeVersion === 'string'
          ? parsed.runtimeVersion
          : 'V8',
      exceptionLogging:
        typeof parsed.exceptionLogging === 'string'
          ? parsed.exceptionLogging
          : 'STACKDRIVER',
      webApp: {
        enabled: rawWebapp !== null,
        executeAs: rawExecuteAs,
        access: rawAccess,
      },
      preservedKeys,
    },
  };
}

export interface ManifestPatch {
  timeZone?: string;
  runtimeVersion?: string;
  exceptionLogging?: string;
  webApp?: ManifestWebAppConfig;
  changedWebAppField?: 'executeAs' | 'access';
}

export function mergeAppsScriptManifest(
  source: string,
  patch: ManifestPatch,
): { source: string; guarded: boolean } | null {
  const parsed = parseAppsScriptManifest(source);
  if (!parsed.ok) {
    return null;
  }

  const next: Record<string, unknown> = { ...parsed.raw };
  let guarded = false;

  if (patch.timeZone !== undefined) {
    const trimmed = patch.timeZone.trim();
    if (trimmed) {
      next.timeZone = trimmed;
    } else {
      delete next.timeZone;
    }
  }

  if (patch.runtimeVersion !== undefined) {
    if (patch.runtimeVersion) {
      next.runtimeVersion = patch.runtimeVersion;
    } else {
      delete next.runtimeVersion;
    }
  }

  if (patch.exceptionLogging !== undefined) {
    if (patch.exceptionLogging) {
      next.exceptionLogging = patch.exceptionLogging;
    } else {
      delete next.exceptionLogging;
    }
  }

  if (patch.webApp !== undefined) {
    if (!patch.webApp.enabled) {
      delete next.webapp;
    } else {
      const normalized = normalizeWebAppConfig(
        patch.webApp,
        patch.changedWebAppField,
      );
      guarded = normalized.guarded;
      const existingWebapp = isPlainObject(parsed.raw.webapp)
        ? parsed.raw.webapp
        : {};
      next.webapp = {
        ...existingWebapp,
        executeAs: normalized.config.executeAs,
        access: normalized.config.access,
      };
    }
  }

  return {
    source: `${JSON.stringify(next, null, 2)}\n`,
    guarded,
  };
}
