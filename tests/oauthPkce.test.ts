import { createHash } from 'crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  appBaseUrl,
  isConfigError,
  logTokenFailure,
  newPkce,
  oauthCookieOptions,
  safeEqual,
} from '../lib/oauthPkce';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('lib/oauthPkce', () => {
  it('newPkce produces unique values and valid base64url sha256 challenge', () => {
    const first = newPkce();
    const second = newPkce();

    expect(first.verifier).not.toBe(second.verifier);
    expect(first.state).not.toBe(second.state);

    const expectedChallenge = createHash('sha256')
      .update(first.verifier)
      .digest('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    expect(first.challenge).toBe(expectedChallenge);
  });

  it('safeEqual handles matching, mismatched, and different-length inputs', () => {
    expect(safeEqual('secret-value', 'secret-value')).toBe(true);
    expect(safeEqual('secret-value', 'secret-valux')).toBe(false);
    expect(safeEqual('short', 'longer-value')).toBe(false);
  });

  it('appBaseUrl prefers NEXT_PUBLIC_APP_URL and strips trailing slashes', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example.com///');
    expect(appBaseUrl('https://evil.example.com')).toBe('https://app.example.com');
  });

  it('appBaseUrl falls back to requestOrigin when env is empty', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
    expect(appBaseUrl('https://localhost:3000/')).toBe('https://localhost:3000');
  });

  it('oauthCookieOptions sets httpOnly and toggles secure in production', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(oauthCookieOptions('/api/auth', 300)).toEqual({
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/api/auth',
      maxAge: 300,
    });

    vi.stubEnv('NODE_ENV', 'production');
    expect(oauthCookieOptions('/api/auth', 300).secure).toBe(true);
  });

  it('isConfigError matches config errors and rejects grant errors', () => {
    expect(isConfigError({ error: 'invalid_client' })).toBe(true);
    expect(isConfigError({ error: 'unauthorized_client' })).toBe(true);
    expect(isConfigError({ error: 'redirect_uri_mismatch' })).toBe(true);
    expect(isConfigError({ error: 'invalid_grant' })).toBe(false);
    expect(isConfigError({})).toBe(false);
    expect(isConfigError(null)).toBe(false);
  });

  it('logTokenFailure logs only status, error code, and AADSTS codes', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const secretToken = 'ya29.super-secret-token';
    const description = 'AADSTS7000222: The provided client secret is expired';

    logTokenFailure('microsoft', 'refresh', 400, {
      error: 'invalid_grant',
      error_description: description,
      access_token: secretToken,
      error_codes: [7000222],
    });

    expect(spy).toHaveBeenCalledTimes(1);
    const msg = String(spy.mock.calls[0]?.[0] ?? '');
    expect(msg).toContain('[auth] microsoft refresh failed: 400 invalid_grant AADSTS7000222');
    expect(msg).not.toContain(secretToken);
    expect(msg).not.toContain(description);

    logTokenFailure('google', 'sign-in', null, { error: 'bad code!!' });
    expect(spy).toHaveBeenLastCalledWith('[auth] google sign-in failed: no response unknown');
  });

  it('logs only numeric error codes and ignores other values', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    logTokenFailure('microsoft', 'refresh', 400, {
      error: 'invalid_grant',
      error_codes: [7000215, '7000216', true, 1.5, null],
    });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenLastCalledWith(
      '[auth] microsoft refresh failed: 400 invalid_grant AADSTS7000215',
    );
  });
});
