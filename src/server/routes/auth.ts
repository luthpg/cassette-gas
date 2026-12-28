import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AuthStatus } from '../../shared/types.ts';
import {
  computeCodeChallenge,
  decryptJson,
  encryptJson,
  generateRandomToken,
} from '../lib/crypto.ts';
import {
  buildAuthorizationUrl,
  clearSessionCookie,
  exchangeCodeForTokens,
  fetchUserEmail,
  getRedirectUri,
  getValidSession,
  isSecureRequest,
  OAUTH_TX_COOKIE_NAME,
  type OAuthTransaction,
  writeSessionCookie,
} from '../lib/google-oauth.ts';

export const authRoutes = new Hono<{ Bindings: Env }>();

authRoutes.get('/login', async (c) => {
  const state = generateRandomToken(24);
  const codeVerifier = generateRandomToken(48);
  const codeChallenge = await computeCodeChallenge(codeVerifier);

  const tx: OAuthTransaction = { state, codeVerifier };
  const encryptedTx = await encryptJson(tx, c.env.SESSION_SECRET);

  setCookie(c, OAUTH_TX_COOKIE_NAME, encryptedTx, {
    httpOnly: true,
    secure: isSecureRequest(c),
    sameSite: 'Lax',
    path: '/',
    maxAge: 60 * 10,
  });

  const authUrl = buildAuthorizationUrl({
    clientId: c.env.GOOGLE_CLIENT_ID,
    redirectUri: getRedirectUri(c),
    state,
    codeChallenge,
  });

  return c.redirect(authUrl);
});

authRoutes.get('/callback', async (c) => {
  const error = c.req.query('error');
  if (error) {
    deleteCookie(c, OAUTH_TX_COOKIE_NAME, { path: '/' });
    return c.redirect(`/?auth_error=${encodeURIComponent(error)}`);
  }

  const code = c.req.query('code');
  const state = c.req.query('state');
  const rawTx = getCookie(c, OAUTH_TX_COOKIE_NAME);
  deleteCookie(c, OAUTH_TX_COOKIE_NAME, { path: '/' });

  if (!code || !state || !rawTx) {
    return c.redirect('/?auth_error=invalid_callback');
  }

  const tx = await decryptJson<OAuthTransaction>(rawTx, c.env.SESSION_SECRET);
  if (!tx || tx.state !== state) {
    return c.redirect('/?auth_error=state_mismatch');
  }

  try {
    const tokens = await exchangeCodeForTokens({
      code,
      codeVerifier: tx.codeVerifier,
      clientId: c.env.GOOGLE_CLIENT_ID,
      clientSecret: c.env.GOOGLE_CLIENT_SECRET,
      redirectUri: getRedirectUri(c),
    });

    const email = await fetchUserEmail(tokens.access_token);
    await writeSessionCookie(c, {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: Date.now() + tokens.expires_in * 1000,
      email,
    });

    return c.redirect('/');
  } catch {
    return c.redirect('/?auth_error=token_exchange_failed');
  }
});

authRoutes.get('/me', async (c) => {
  const result = await getValidSession(c);
  if (!result.ok) {
    if (result.reason === 'transient_error') {
      return c.json(
        {
          error: 'AUTH_REFRESH_UNAVAILABLE',
          message:
            'Google 認証サーバーへの接続に失敗しました。しばらくしてから再度お試しください。',
        },
        503,
      );
    }
    const body: AuthStatus = { authenticated: false };
    return c.json(body);
  }

  const { session } = result;
  const body: AuthStatus = {
    authenticated: true,
    email: session.email,
    expiresAt: session.expiresAt,
    hasRefreshToken: Boolean(session.refreshToken),
  };
  return c.json(body);
});

authRoutes.post('/logout', (c) => {
  clearSessionCookie(c);
  return c.json({ ok: true });
});
