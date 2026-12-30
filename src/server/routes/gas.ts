import type { Context } from 'hono';
import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { GasFileType } from '../../shared/types.ts';
import { getValidSession } from '../lib/google-oauth.ts';

const SCRIPT_API_BASE = 'https://script.googleapis.com/v1';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const APPS_SCRIPT_SETTINGS_URL = 'https://script.google.com/home/usersettings';
const VALID_GAS_FILE_TYPES = new Set<GasFileType>([
  'SERVER_JS',
  'HTML',
  'JSON',
]);

export const gasRoutes = new Hono<{ Bindings: Env }>();

function isValidGasFile(
  value: unknown,
): value is { name: string; type: GasFileType; source: string } {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.name === 'string' &&
    candidate.name.trim().length > 0 &&
    typeof candidate.type === 'string' &&
    VALID_GAS_FILE_TYPES.has(candidate.type as GasFileType) &&
    typeof candidate.source === 'string'
  );
}

const RETRYABLE_GET_STATUSES = new Set([502, 503, 504]);
const GET_RETRY_DELAYS_MS = [300, 800];

function formatEndpointLabel(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.pathname.replace(/^\/v\d+/, '') || parsed.pathname;
  } catch {
    return url;
  }
}

function isHtmlPayload(contentType: string | null, text: string): boolean {
  if (contentType?.toLowerCase().includes('text/html')) {
    return true;
  }
  return /^\s*<(?:!doctype|html)\b/i.test(text);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function proxyGoogleApi(
  c: Context<{ Bindings: Env }>,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const sessionResult = await getValidSession(c);
  if (!sessionResult.ok) {
    if (sessionResult.reason === 'transient_error') {
      return c.json(
        {
          error: 'AUTH_REFRESH_UNAVAILABLE',
          message:
            'Google 認証トークンの更新に一時的に失敗しました。しばらくしてから再度お試しください。',
        },
        503,
      );
    }
    return c.json(
      {
        error: 'UNAUTHENTICATED',
        message: 'Google アカウントでログインしてください。',
      },
      401,
    );
  }

  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${sessionResult.session.accessToken}`);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (!headers.has('User-Agent')) {
    headers.set('User-Agent', 'cassette-gas/1.0');
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res = await fetch(url, { ...init, method, headers });
  if (method === 'GET' && RETRYABLE_GET_STATUSES.has(res.status)) {
    for (const delayMs of GET_RETRY_DELAYS_MS) {
      await res.body?.cancel();
      await sleep(delayMs);
      res = await fetch(url, { ...init, method, headers });
      if (!RETRYABLE_GET_STATUSES.has(res.status)) {
        break;
      }
    }
  }
  const text = await res.text();

  if (!res.ok) {
    if (
      res.status === 403 &&
      text.includes('User has not enabled the Apps Script API')
    ) {
      return c.json(
        {
          error: 'APPS_SCRIPT_API_DISABLED',
          message:
            'Google Apps Script API が無効です。設定ページで有効化してから再度お試しください。',
          settingsUrl: APPS_SCRIPT_SETTINGS_URL,
        },
        403,
      );
    }

    const endpointLabel = `${method} ${formatEndpointLabel(url)}`;
    let message = `Google API (${endpointLabel}) でエラーが発生しました (${res.status})`;
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } };
      if (parsed.error?.message) {
        message = parsed.error.message;
      }
    } catch {
      if (text && !isHtmlPayload(res.headers.get('content-type'), text)) {
        message = text.length > 300 ? `${text.slice(0, 300)}...` : text;
      } else if (res.status >= 500) {
        message = `Google API (${endpointLabel}) が一時的に利用できません (${res.status})。しばらくしてから再度お試しください。`;
      }
    }

    const status = (
      res.status >= 400 && res.status < 600 ? res.status : 502
    ) as ContentfulStatusCode;

    return c.json({ error: 'GOOGLE_API_ERROR', message }, status);
  }

  if (!text) {
    return c.json({ ok: true });
  }

  c.header('Content-Type', 'application/json; charset=utf-8');
  return c.newResponse(text, res.status as ContentfulStatusCode);
}

gasRoutes.get('/projects', async (c) => {
  const query = new URLSearchParams({
    q: "mimeType='application/vnd.google-apps.script' and trashed=false",
    orderBy: 'modifiedTime desc',
    pageSize: '30',
    fields: 'files(id,name,modifiedTime)',
  });
  return proxyGoogleApi(c, `${DRIVE_API_BASE}/files?${query.toString()}`);
});

gasRoutes.post('/projects', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json(
      { error: 'BAD_REQUEST', message: 'リクエスト形式が不正です。' },
      400,
    );
  }

  if (typeof rawBody !== 'object' || rawBody === null) {
    return c.json(
      { error: 'BAD_REQUEST', message: 'リクエスト形式が不正です。' },
      400,
    );
  }

  const body = rawBody as { title?: unknown; parentId?: unknown };
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) {
    return c.json(
      { error: 'BAD_REQUEST', message: 'プロジェクト名を入力してください。' },
      400,
    );
  }

  if (body.parentId !== undefined && typeof body.parentId !== 'string') {
    return c.json(
      { error: 'BAD_REQUEST', message: 'parentId の形式が不正です。' },
      400,
    );
  }

  const payload: { title: string; parentId?: string } = { title };
  if (typeof body.parentId === 'string' && body.parentId.trim()) {
    payload.parentId = body.parentId.trim();
  }

  return proxyGoogleApi(c, `${SCRIPT_API_BASE}/projects`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
});

gasRoutes.get('/projects/:scriptId', async (c) => {
  const scriptId = encodeURIComponent(c.req.param('scriptId'));
  return proxyGoogleApi(c, `${SCRIPT_API_BASE}/projects/${scriptId}`);
});

gasRoutes.get('/projects/:scriptId/content', async (c) => {
  const scriptId = encodeURIComponent(c.req.param('scriptId'));
  return proxyGoogleApi(c, `${SCRIPT_API_BASE}/projects/${scriptId}/content`);
});

gasRoutes.put('/projects/:scriptId/content', async (c) => {
  const scriptId = encodeURIComponent(c.req.param('scriptId'));
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json(
      { error: 'BAD_REQUEST', message: 'リクエスト形式が不正です。' },
      400,
    );
  }

  if (typeof rawBody !== 'object' || rawBody === null) {
    return c.json(
      { error: 'BAD_REQUEST', message: 'リクエスト形式が不正です。' },
      400,
    );
  }

  const body = rawBody as { files?: unknown };
  if (
    !Array.isArray(body.files) ||
    body.files.length === 0 ||
    !body.files.every(isValidGasFile)
  ) {
    return c.json(
      {
        error: 'BAD_REQUEST',
        message: '送信するファイルの形式が不正、または空です。',
      },
      400,
    );
  }

  return proxyGoogleApi(c, `${SCRIPT_API_BASE}/projects/${scriptId}/content`, {
    method: 'PUT',
    body: JSON.stringify({ files: body.files }),
  });
});

gasRoutes.get('/projects/:scriptId/deployments', async (c) => {
  const scriptId = encodeURIComponent(c.req.param('scriptId'));
  return proxyGoogleApi(
    c,
    `${SCRIPT_API_BASE}/projects/${scriptId}/deployments`,
  );
});

gasRoutes.post('/projects/:scriptId/versions', async (c) => {
  const scriptId = encodeURIComponent(c.req.param('scriptId'));
  let rawBody: unknown = {};
  const rawText = await c.req.text();
  if (rawText.trim()) {
    try {
      rawBody = JSON.parse(rawText);
    } catch {
      return c.json(
        { error: 'BAD_REQUEST', message: 'リクエスト形式が不正です。' },
        400,
      );
    }
  }

  if (
    typeof rawBody !== 'object' ||
    rawBody === null ||
    Array.isArray(rawBody)
  ) {
    return c.json(
      { error: 'BAD_REQUEST', message: 'リクエスト形式が不正です。' },
      400,
    );
  }

  const body = rawBody as { description?: unknown };
  if (body.description !== undefined && typeof body.description !== 'string') {
    return c.json(
      { error: 'BAD_REQUEST', message: 'description の形式が不正です。' },
      400,
    );
  }

  const payload: { description?: string } = {};
  if (typeof body.description === 'string' && body.description.trim()) {
    payload.description = body.description.trim();
  }

  return proxyGoogleApi(c, `${SCRIPT_API_BASE}/projects/${scriptId}/versions`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
});

gasRoutes.post('/projects/:scriptId/deployments', async (c) => {
  const rawScriptId = c.req.param('scriptId');
  const scriptId = encodeURIComponent(rawScriptId);
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json(
      { error: 'BAD_REQUEST', message: 'リクエスト形式が不正です。' },
      400,
    );
  }

  if (
    typeof rawBody !== 'object' ||
    rawBody === null ||
    Array.isArray(rawBody)
  ) {
    return c.json(
      { error: 'BAD_REQUEST', message: 'リクエスト形式が不正です。' },
      400,
    );
  }

  const body = rawBody as {
    versionNumber?: unknown;
    manifestFileName?: unknown;
    description?: unknown;
  };
  if (
    typeof body.versionNumber !== 'number' ||
    !Number.isInteger(body.versionNumber) ||
    body.versionNumber < 1
  ) {
    return c.json(
      {
        error: 'BAD_REQUEST',
        message: '有効な versionNumber を指定してください。',
      },
      400,
    );
  }
  if (
    body.manifestFileName !== undefined &&
    (typeof body.manifestFileName !== 'string' || !body.manifestFileName.trim())
  ) {
    return c.json(
      {
        error: 'BAD_REQUEST',
        message: 'manifestFileName の形式が不正です。',
      },
      400,
    );
  }
  if (body.description !== undefined && typeof body.description !== 'string') {
    return c.json(
      { error: 'BAD_REQUEST', message: 'description の形式が不正です。' },
      400,
    );
  }

  const payload: {
    scriptId: string;
    versionNumber: number;
    manifestFileName: string;
    description?: string;
  } = {
    scriptId: rawScriptId,
    versionNumber: body.versionNumber,
    manifestFileName:
      typeof body.manifestFileName === 'string'
        ? body.manifestFileName.trim()
        : 'appsscript',
  };
  if (typeof body.description === 'string' && body.description.trim()) {
    payload.description = body.description.trim();
  }

  return proxyGoogleApi(
    c,
    `${SCRIPT_API_BASE}/projects/${scriptId}/deployments`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
});

gasRoutes.put('/projects/:scriptId/deployments/:deploymentId', async (c) => {
  const rawScriptId = c.req.param('scriptId');
  const scriptId = encodeURIComponent(rawScriptId);
  const deploymentId = encodeURIComponent(c.req.param('deploymentId'));

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json(
      { error: 'BAD_REQUEST', message: 'リクエスト形式が不正です。' },
      400,
    );
  }

  if (
    typeof rawBody !== 'object' ||
    rawBody === null ||
    Array.isArray(rawBody)
  ) {
    return c.json(
      { error: 'BAD_REQUEST', message: 'リクエスト形式が不正です。' },
      400,
    );
  }

  const body = rawBody as {
    versionNumber?: unknown;
    manifestFileName?: unknown;
    description?: unknown;
  };
  if (
    typeof body.versionNumber !== 'number' ||
    !Number.isInteger(body.versionNumber) ||
    body.versionNumber < 1
  ) {
    return c.json(
      {
        error: 'BAD_REQUEST',
        message: '有効な versionNumber を指定してください。',
      },
      400,
    );
  }
  if (
    body.manifestFileName !== undefined &&
    (typeof body.manifestFileName !== 'string' || !body.manifestFileName.trim())
  ) {
    return c.json(
      {
        error: 'BAD_REQUEST',
        message: 'manifestFileName の形式が不正です。',
      },
      400,
    );
  }
  if (body.description !== undefined && typeof body.description !== 'string') {
    return c.json(
      { error: 'BAD_REQUEST', message: 'description の形式が不正です。' },
      400,
    );
  }

  const deploymentConfig: {
    scriptId: string;
    versionNumber: number;
    manifestFileName: string;
    description?: string;
  } = {
    scriptId: rawScriptId,
    versionNumber: body.versionNumber,
    manifestFileName:
      typeof body.manifestFileName === 'string'
        ? body.manifestFileName.trim()
        : 'appsscript',
  };
  if (typeof body.description === 'string' && body.description.trim()) {
    deploymentConfig.description = body.description.trim();
  }

  return proxyGoogleApi(
    c,
    `${SCRIPT_API_BASE}/projects/${scriptId}/deployments/${deploymentId}`,
    {
      method: 'PUT',
      body: JSON.stringify({ deploymentConfig }),
    },
  );
});
