import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { GoogleOAuthClient, GSC_SCOPE } from './google-oauth.client';

const make = (extra: Record<string, string> = {}) =>
  new GoogleOAuthClient(
    new ConfigService({
      GOOGLE_CLIENT_ID: 'client',
      GOOGLE_CLIENT_SECRET: 'top-secret',
      GOOGLE_TOKEN_KEY: randomBytes(32).toString('base64'),
      APP_PUBLIC_URL: 'https://spider.example/',
      ...extra,
    }),
  );
const answer = (status: number, body: unknown) =>
  jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('GoogleOAuthClient', () => {
  afterEach(() => jest.restoreAllMocks());

  it('is configured only with id, secret and a valid key', () => {
    expect(make().isConfigured()).toBe(true);
    expect(make({ GOOGLE_CLIENT_ID: '' }).isConfigured()).toBe(false);
    expect(make({ GOOGLE_CLIENT_SECRET: '' }).isConfigured()).toBe(false);
    expect(make({ GOOGLE_TOKEN_KEY: 'x' }).isConfigured()).toBe(false);
  });

  it('asks for the read-only scope, offline, with state and PKCE', () => {
    const url = new URL(make().authUrl('st', 'verifier'));
    expect(url.origin).toBe('https://accounts.google.com');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      scope: GSC_SCOPE,
      state: 'st',
      access_type: 'offline',
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256')
        .update('verifier')
        .digest('base64url'),
      redirect_uri: 'https://spider.example/google/callback',
    });
    expect(url.toString()).not.toMatch(/top-secret|verifier/);
  });

  it('exchanges the code with the verifier', async () => {
    const fetch = answer(200, {
      access_token: 'at',
      expires_in: 100,
      refresh_token: 'rt',
      scope: GSC_SCOPE,
    });
    await expect(make().exchange('c', 'v')).resolves.toEqual({
      accessToken: 'at',
      expiresIn: 100,
      refreshToken: 'rt',
      scopes: [GSC_SCOPE],
    });
    const sent = fetch.mock.calls[0][1]!.body as URLSearchParams;
    expect(Object.fromEntries(sent)).toMatchObject({
      grant_type: 'authorization_code',
      code: 'c',
      code_verifier: 'v',
    });
  });

  it('reports only the short error code, never what was sent', async () => {
    answer(400, { error: 'invalid_grant', error_description: 'rt-123 bad' });
    await expect(make().refresh('rt-123')).rejects.toMatchObject({
      code: 'invalid_grant',
      message: 'Google sign-in error: invalid_grant',
    });
    answer(502, 'oops');
    await expect(make().refresh('rt-123')).rejects.toMatchObject({
      code: 'http_502',
    });
    jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('failed rt-123'));
    await expect(make().refresh('rt-123')).rejects.toMatchObject({
      code: 'unreachable',
      message: 'Google sign-in error: unreachable',
    });
  });

  it('treats an already dead grant as revoked', async () => {
    answer(400, { error: 'invalid_token' });
    await expect(make().revoke('t')).resolves.toBeUndefined();
    answer(503, {});
    await expect(make().revoke('t')).rejects.toMatchObject({ status: 503 });
  });
});
