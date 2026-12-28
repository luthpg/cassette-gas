import type { Context } from 'hono';
import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { GasFileType } from '../../shared/types.ts';
import { getValidSession } from '../lib/google-oauth.ts';

const SCRIPT_API_BASE = 'https://script.googleapis.com/v1';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const APPS_SCRIPT_SETTINGS_URL = 'https://script.google.com/home/usersettings';

export const gasRoutes = new Hono<{ Bindings: Env }>();

async function proxyGoogleApi(
  c: Context<{ Bindings: Env }>,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const session = await getValidSession(c);
  if (!session) {
    return c.json(
      {
        error: 'UNAUTHENTICATED',
        message: 'Google アカウントでログインしてください。',
      },
      401,
    );
  }

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${session.accessToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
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

    let message = `Google API error (${res.status})`;
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } };
      if (parsed.error?.message) {
        message = parsed.error.message;
      }
    } catch {
      if (text) {
        message = text;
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

  return new Response(text, {
    status: res.status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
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
  const body = (await c.req.json()) as { title?: string; parentId?: string };
  const title = body.title?.trim();
  if (!title) {
    return c.json(
      { error: 'BAD_REQUEST', message: 'プロジェクト名を入力してください。' },
      400,
    );
  }

  const payload: { title: string; parentId?: string } = { title };
  if (body.parentId?.trim()) {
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
  const body = (await c.req.json()) as {
    files?: Array<{ name: string; type: GasFileType; source: string }>;
  };

  if (!Array.isArray(body.files) || body.files.length === 0) {
    return c.json(
      { error: 'BAD_REQUEST', message: '送信するファイルがありません。' },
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
