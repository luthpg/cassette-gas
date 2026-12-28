import { describe, expect, it } from 'vitest';
import {
  computeCodeChallenge,
  decryptJson,
  encryptJson,
  generateRandomToken,
} from './crypto.ts';

describe('crypto helpers', () => {
  const secret = 'test-session-secret-key-for-unit-tests';

  it('encrypts and decrypts JSON payloads round-trip', async () => {
    const payload = { accessToken: 'ya29.test', expiresAt: 1234567890 };
    const token = await encryptJson(payload, secret);
    const decoded = await decryptJson<typeof payload>(token, secret);
    expect(decoded).toEqual(payload);
  });

  it('returns null when decrypted with a wrong secret or tampered token', async () => {
    const token = await encryptJson({ ok: true }, secret);
    expect(await decryptJson(token, 'wrong-secret')).toBeNull();
    expect(await decryptJson(`${token}tampered`, secret)).toBeNull();
    expect(await decryptJson('invalid-format', secret)).toBeNull();
  });

  it('generates URL-safe random tokens and PKCE challenges', async () => {
    const verifier = generateRandomToken(32);
    const challenge = await computeCodeChallenge(verifier);
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(challenge).not.toBe(verifier);
  });
});
