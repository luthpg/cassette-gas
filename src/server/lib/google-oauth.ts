import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { decryptJson, encryptJson } from './crypto.ts';

export const SESSION_COOKIE_NAME = 'cg_session';
export const OAUTH_TX_COOKIE_NAME = 'cg_oauth_tx';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';

export const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/script.projects',
  'https://www.googleapis.com/auth/script.deployments',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
].join(' ');

export interface SessionData {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  email?: string;
}

export interface OAuthTransaction {
  state: string;
  codeVerifier: string;
}

export type SessionResult =
  | { ok: true; session: SessionData }
  | { ok: false; reason: 'unauthenticated' | 'transient_error' };

interface GoogleTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
}

export class TokenRefreshError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'TokenRefreshError';
    this.status = status;
  }
}

export function isSecureRequest(c: Context): boolean {
  return new URL(c.req.url).protocol === 'https:';
}

export function getRedirectUri(c: Context): string {
  const url = new URL(c.req.url);
  return `${url.origin}/api/auth/callback`;
}

export function buildAuthorizationUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const search = new URLSearchParams({
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    response_type: 'code',
    scope: GOOGLE_OAUTH_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    state: params.state,
    code_challenge: params.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${GOOGLE_AUTH_URL}?${search.toString()}`;
}

export async function exchangeCodeForTokens(params: {
  code: string;
  codeVerifier: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<GoogleTokenResponse> {
  const body = new URLSearchParams({
    code: params.code,
    code_verifier: params.codeVerifier,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: 'authorization_code',
  });

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Token exchange failed (${res.status}): ${text}`);
  }

  return (await res.json()) as GoogleTokenResponse;
}

export async function refreshAccessToken(params: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
}): Promise<GoogleTokenResponse> {
  const body = new URLSearchParams({
    refresh_token: params.refreshToken,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    grant_type: 'refresh_token',
  });

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new TokenRefreshError(
      `Token refresh failed (${res.status}): ${text}`,
      res.status,
    );
  }

  return (await res.json()) as GoogleTokenResponse;
}

export async function fetchUserEmail(
  accessToken: string,
): Promise<string | undefined> {
  try {
    const res = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      return undefined;
    }
    const data = (await res.json()) as { email?: string };
    return data.email;
  } catch {
    return undefined;
  }
}

export async function writeSessionCookie(
  c: Context<{ Bindings: Env }>,
  session: SessionData,
): Promise<void> {
  const encrypted = await encryptJson(session, c.env.SESSION_SECRET);
  setCookie(c, SESSION_COOKIE_NAME, encrypted, {
    httpOnly: true,
    secure: isSecureRequest(c),
    sameSite: 'Lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
}

export async function getValidSession(
  c: Context<{ Bindings: Env }>,
): Promise<SessionResult> {
  const raw = getCookie(c, SESSION_COOKIE_NAME);
  if (!raw) {
    return { ok: false, reason: 'unauthenticated' };
  }

  const session = await decryptJson<SessionData>(raw, c.env.SESSION_SECRET);
  if (!session) {
    clearSessionCookie(c);
    return { ok: false, reason: 'unauthenticated' };
  }

  const needsRefresh = session.expiresAt - Date.now() < 60_000;
  if (!needsRefresh) {
    return { ok: true, session };
  }

  if (!session.refreshToken) {
    clearSessionCookie(c);
    return { ok: false, reason: 'unauthenticated' };
  }

  try {
    const refreshed = await refreshAccessToken({
      refreshToken: session.refreshToken,
      clientId: c.env.GOOGLE_CLIENT_ID,
      clientSecret: c.env.GOOGLE_CLIENT_SECRET,
    });
    const nextSession: SessionData = {
      accessToken: refreshed.access_token,
      refreshToken: refreshed.refresh_token ?? session.refreshToken,
      expiresAt: Date.now() + refreshed.expires_in * 1000,
      email: session.email,
    };
    await writeSessionCookie(c, nextSession);
    return { ok: true, session: nextSession };
  } catch (err) {
    if (
      err instanceof TokenRefreshError &&
      (err.status === 400 || err.status === 401)
    ) {
      clearSessionCookie(c);
      return { ok: false, reason: 'unauthenticated' };
    }
    return { ok: false, reason: 'transient_error' };
  }
}
