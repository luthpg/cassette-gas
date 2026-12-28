import { describe, expect, it } from 'vitest';
import {
  mergeAppsScriptManifest,
  normalizeWebAppConfig,
  parseAppsScriptManifest,
} from './manifest.ts';

describe('manifest helpers', () => {
  it('parses a valid appsscript.json and tracks preserved keys', () => {
    const source = JSON.stringify(
      {
        timeZone: 'Asia/Tokyo',
        runtimeVersion: 'V8',
        exceptionLogging: 'STACKDRIVER',
        oauthScopes: ['https://www.googleapis.com/auth/spreadsheets'],
        dependencies: { enabledAdvancedServices: [] },
        webapp: {
          executeAs: 'USER_DEPLOYING',
          access: 'ANYONE_ANONYMOUS',
        },
      },
      null,
      2,
    );

    const parsed = parseAppsScriptManifest(source);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.config.timeZone).toBe('Asia/Tokyo');
    expect(parsed.config.webApp).toEqual({
      enabled: true,
      executeAs: 'USER_DEPLOYING',
      access: 'ANYONE_ANONYMOUS',
    });
    expect(parsed.config.preservedKeys).toEqual([
      'oauthScopes',
      'dependencies',
    ]);
  });

  it('guards invalid USER_ACCESSING + ANYONE_ANONYMOUS combination in both directions', () => {
    const byExecuteAs = normalizeWebAppConfig(
      {
        enabled: true,
        executeAs: 'USER_ACCESSING',
        access: 'ANYONE_ANONYMOUS',
      },
      'executeAs',
    );
    expect(byExecuteAs.guarded).toBe(true);
    expect(byExecuteAs.config).toEqual({
      enabled: true,
      executeAs: 'USER_ACCESSING',
      access: 'ANYONE',
    });

    const byAccess = normalizeWebAppConfig(
      {
        enabled: true,
        executeAs: 'USER_ACCESSING',
        access: 'ANYONE_ANONYMOUS',
      },
      'access',
    );
    expect(byAccess.guarded).toBe(true);
    expect(byAccess.config).toEqual({
      enabled: true,
      executeAs: 'USER_DEPLOYING',
      access: 'ANYONE_ANONYMOUS',
    });
  });

  it('merges non-destructively without touching oauthScopes or unknown keys', () => {
    const source = JSON.stringify(
      {
        timeZone: 'Asia/Tokyo',
        oauthScopes: ['https://www.googleapis.com/auth/drive.readonly'],
        urlFetchWhitelist: ['https://example.com/'],
        webapp: {
          executeAs: 'USER_DEPLOYING',
          access: 'ANYONE_ANONYMOUS',
          customFlag: true,
        },
      },
      null,
      2,
    );

    const merged = mergeAppsScriptManifest(source, {
      webApp: {
        enabled: true,
        executeAs: 'USER_ACCESSING',
        access: 'ANYONE_ANONYMOUS',
      },
      changedWebAppField: 'executeAs',
    });

    expect(merged).not.toBeNull();
    expect(merged?.guarded).toBe(true);
    const json = JSON.parse(merged?.source ?? '{}') as Record<string, unknown>;
    expect(json.oauthScopes).toEqual([
      'https://www.googleapis.com/auth/drive.readonly',
    ]);
    expect(json.urlFetchWhitelist).toEqual(['https://example.com/']);
    expect(json.webapp).toEqual({
      executeAs: 'USER_ACCESSING',
      access: 'ANYONE',
      customFlag: true,
    });
  });

  it('removes only webapp when disabled while keeping other keys intact', () => {
    const source = JSON.stringify({
      timeZone: 'Asia/Tokyo',
      oauthScopes: ['https://www.googleapis.com/auth/script.external_request'],
      webapp: {
        executeAs: 'USER_DEPLOYING',
        access: 'MYSELF',
      },
    });

    const merged = mergeAppsScriptManifest(source, {
      webApp: {
        enabled: false,
        executeAs: 'USER_DEPLOYING',
        access: 'MYSELF',
      },
    });
    expect(merged).not.toBeNull();
    const json = JSON.parse(merged?.source ?? '{}') as Record<string, unknown>;
    expect('webapp' in json).toBe(false);
    expect(json.oauthScopes).toEqual([
      'https://www.googleapis.com/auth/script.external_request',
    ]);
  });

  it('returns error result on invalid JSON', () => {
    const parsed = parseAppsScriptManifest('{ broken json');
    expect(parsed.ok).toBe(false);
    expect(
      mergeAppsScriptManifest('{ broken json', { timeZone: 'UTC' }),
    ).toBeNull();
  });
});
