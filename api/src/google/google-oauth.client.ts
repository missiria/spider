import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { parseTokenKey } from './token-cipher';

/** The only scope Spider ever asks for: read-only Search Console. */
export const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const TIMEOUT_MS = 15_000;

export interface GoogleTokens {
  accessToken: string;
  /** seconds */
  expiresIn: number;
  refreshToken: string | null;
  scopes: string[];
}

/** Google refused. `code` is its short error code; no token is ever part of the message. */
export class GoogleOAuthError extends Error {
  constructor(
    readonly code: string,
    /** HTTP status, 0 when Google could not be reached */
    readonly status: number,
  ) {
    super(`Google sign-in error: ${code}`);
  }
}

/**
 * Google's OAuth 2.0 endpoints (web server flow with PKCE). GSC_MOCK=1 answers locally: the
 * code and both tokens are "mock" or "mock:<account>", see api/fixtures/gsc/accounts.
 */
@Injectable()
export class GoogleOAuthClient {
  private readonly mock: boolean;

  constructor(private readonly config: ConfigService) {
    this.mock = (config.get<string>('GSC_MOCK') ?? '0') === '1';
  }

  /** False until the operator set the client id, the secret and a valid encryption key. */
  isConfigured(): boolean {
    return (
      this.mock ||
      (!!this.config.get<string>('GOOGLE_CLIENT_ID') &&
        !!this.config.get<string>('GOOGLE_CLIENT_SECRET') &&
        !!this.key())
    );
  }

  /** Encryption key of the stored refresh tokens. */
  encryptionKey(): Buffer {
    const key = this.key();
    if (key) return key;
    if (this.mock) return createHash('sha256').update('spider-mock').digest();
    throw new Error('GOOGLE_TOKEN_KEY is not set to 32 bytes in base64');
  }

  /** Must be listed as an authorized redirect URI of the OAuth client, character for character. */
  redirectUri(): string {
    const base =
      this.config.get<string>('APP_PUBLIC_URL') ?? 'http://localhost:3000';
    return `${base.replace(/\/+$/, '')}/google/callback`;
  }

  authUrl(state: string, verifier: string): string {
    if (this.mock) {
      return `${this.redirectUri()}?${new URLSearchParams({ code: 'mock', state })}`;
    }
    const query = new URLSearchParams({
      client_id: this.config.get<string>('GOOGLE_CLIENT_ID') ?? '',
      redirect_uri: this.redirectUri(),
      response_type: 'code',
      scope: GSC_SCOPE,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      // a refresh token is only issued offline, and on every consent only with prompt=consent
      access_type: 'offline',
      prompt: 'consent select_account',
    });
    return `${AUTH_URL}?${query}`;
  }

  async exchange(code: string, verifier: string): Promise<GoogleTokens> {
    if (this.mock) return this.mockTokens(code);
    return this.token({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: this.redirectUri(),
    });
  }

  async refresh(refreshToken: string): Promise<GoogleTokens> {
    if (this.mock) return this.mockTokens(refreshToken);
    return this.token({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
  }

  /** Withdraw the grant at Google. A grant that is already gone counts as revoked. */
  async revoke(token: string): Promise<void> {
    if (this.mock) return;
    const res = await this.post(REVOKE_URL, { token });
    if (res.ok) return;
    const code = await this.errorCode(res);
    if (code !== 'invalid_token') throw new GoogleOAuthError(code, res.status);
  }

  private key(): Buffer | null {
    return parseTokenKey(this.config.get<string>('GOOGLE_TOKEN_KEY'));
  }

  private async token(params: Record<string, string>): Promise<GoogleTokens> {
    const res = await this.post(TOKEN_URL, {
      client_id: this.config.get<string>('GOOGLE_CLIENT_ID') ?? '',
      client_secret: this.config.get<string>('GOOGLE_CLIENT_SECRET') ?? '',
      ...params,
    });
    if (!res.ok) {
      throw new GoogleOAuthError(await this.errorCode(res), res.status);
    }
    const body = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
      scope?: string;
    };
    if (!body.access_token) {
      throw new GoogleOAuthError('no_access_token', res.status);
    }
    return {
      accessToken: body.access_token,
      expiresIn: body.expires_in ?? 3600,
      refreshToken: body.refresh_token ?? null,
      scopes: (body.scope ?? '').split(' ').filter(Boolean),
    };
  }

  private async post(
    url: string,
    params: Record<string, string>,
  ): Promise<Response> {
    try {
      return await fetch(url, {
        method: 'POST',
        body: new URLSearchParams(params),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new GoogleOAuthError('unreachable', 0);
    }
  }

  private async errorCode(res: Response): Promise<string> {
    const body = (await res.json().catch(() => null)) as {
      error?: unknown;
    } | null;
    // only a short code is kept: the description may quote what was sent
    return typeof body?.error === 'string' && /^\w{1,60}$/.test(body.error)
      ? body.error
      : `http_${res.status}`;
  }

  private mockTokens(value: string): GoogleTokens {
    if (!/^mock(:[a-z0-9-]+)?$/.test(value)) {
      throw new GoogleOAuthError('invalid_grant', 400);
    }
    return {
      accessToken: value,
      expiresIn: 3600,
      refreshToken: value,
      scopes: [GSC_SCOPE],
    };
  }
}
