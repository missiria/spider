import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'node:crypto';
import { DataSource, LessThan, Repository } from 'typeorm';
import {
  GoogleConnectionEvent,
  GoogleConnectionEventType,
} from './entities/google-connection-event.entity';
import { GoogleConnection } from './entities/google-connection.entity';
import { GoogleOAuthState } from './entities/google-oauth-state.entity';
import {
  GoogleOAuthClient,
  GoogleOAuthError,
  GoogleTokens,
  GSC_SCOPE,
} from './google-oauth.client';
import { decryptToken, encryptToken } from './token-cipher';

const STATE_TTL_MS = 10 * 60_000;
/** Access tokens are renewed this long before Google's expiry. */
const EXPIRY_MARGIN_MS = 60_000;

/** The person whose Google connection it is, inside the workspace they act in. */
export interface ConnectionOwner {
  userId: number;
  workspaceId: number;
}

/** The grant is gone: only the person can fix it, by connecting Google again. */
export class GoogleReconnectError extends Error {
  constructor() {
    super(
      'Google access ended. Connect Google again in Settings to resume the sync.',
    );
  }
}

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const tokenContext = (o: ConnectionOwner) =>
  `google-refresh:${o.workspaceId}:${o.userId}`;
const stateContext = (o: ConnectionOwner) =>
  `google-verifier:${o.workspaceId}:${o.userId}`;

/**
 * Google grants (ADR-0014): sign-in, renewal, loss and removal. Refresh tokens are stored
 * encrypted, access tokens live in memory only, and neither leaves this module except as the
 * bearer of a Search Console call.
 */
@Injectable()
export class GoogleConnectionsService {
  private readonly logger = new Logger(GoogleConnectionsService.name);
  private readonly access = new Map<
    number,
    { token: string; until: number; source: string }
  >();
  private readonly renewing = new Map<string, Promise<string>>();

  constructor(
    @InjectRepository(GoogleConnection)
    private readonly connections: Repository<GoogleConnection>,
    @InjectRepository(GoogleOAuthState)
    private readonly states: Repository<GoogleOAuthState>,
    @InjectRepository(GoogleConnectionEvent)
    private readonly events: Repository<GoogleConnectionEvent>,
    private readonly oauth: GoogleOAuthClient,
    private readonly dataSource: DataSource,
  ) {}

  isConfigured(): boolean {
    return this.oauth.isConfigured();
  }

  find(owner: ConnectionOwner): Promise<GoogleConnection | null> {
    return this.connections.findOne({
      where: { workspace_id: owner.workspaceId, user_id: owner.userId },
    });
  }

  // ---- sign-in -------------------------------------------------------------

  /** Address of Google's consent page for this person. */
  async start(owner: ConnectionOwner): Promise<string> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'Google sign-in is not configured on this server',
      );
    }
    await this.states.delete({ expires_at: LessThan(new Date()) });
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    await this.states.insert({
      state_hash: sha256(state),
      workspace_id: owner.workspaceId,
      user_id: owner.userId,
      verifier_enc: encryptToken(
        verifier,
        this.oauth.encryptionKey(),
        stateContext(owner),
      ),
      expires_at: new Date(Date.now() + STATE_TTL_MS),
    });
    return this.oauth.authUrl(state, verifier);
  }

  /** Google sent the person back with a code. Stores the grant, replacing an earlier one. */
  async finish(
    owner: ConnectionOwner,
    state: string,
    code: string | undefined,
    googleError: string | undefined,
  ): Promise<GoogleConnection> {
    const verifier = await this.consumeState(owner, state);
    if (googleError || !code) {
      throw new BadRequestException(
        googleError === 'access_denied'
          ? 'Google access was not granted. Nothing was connected.'
          : 'Google did not complete the sign-in. Please try again.',
      );
    }
    let tokens: GoogleTokens;
    try {
      tokens = await this.oauth.exchange(code, verifier);
    } catch (err) {
      this.logger.warn(
        `sign-in failed for user=${owner.userId}: ${(err as Error).message}`,
      );
      throw new BadRequestException(
        'Google did not complete the sign-in. Please try again.',
      );
    }
    if (!tokens.scopes.includes(GSC_SCOPE) || !tokens.refreshToken) {
      await this.revokeQuietly(tokens.refreshToken ?? tokens.accessToken);
      throw new BadRequestException(
        'Spider needs permission to view Search Console data. Connect again and leave that box ticked.',
      );
    }

    const existing = await this.find(owner);
    const refresh_token_enc = encryptToken(
      tokens.refreshToken,
      this.oauth.encryptionKey(),
      tokenContext(owner),
    );
    await this.connections.upsert(
      {
        workspace_id: owner.workspaceId,
        user_id: owner.userId,
        status: 'active',
        refresh_token_enc,
        connected_at: new Date(),
      },
      ['workspace_id', 'user_id'],
    );
    const saved = await this.connections.findOneOrFail({
      where: { workspace_id: owner.workspaceId, user_id: owner.userId },
    });
    this.access.delete(saved.id);
    await this.record(
      owner,
      owner.userId,
      existing ? 'reconnected' : 'connected',
    );
    return saved;
  }

  /** Valid once, for ten minutes, and only for the person and workspace that started it. */
  private async consumeState(
    owner: ConnectionOwner,
    state: string,
  ): Promise<string> {
    const where = {
      state_hash: sha256(state),
      workspace_id: owner.workspaceId,
      user_id: owner.userId,
    };
    const row = await this.states.findOne({ where });
    const taken = row ? await this.states.delete(where) : null;
    if (!row || !taken?.affected || row.expires_at.getTime() < Date.now()) {
      throw new BadRequestException(
        'This Google sign-in has expired or belongs to another account. Please start again.',
      );
    }
    return decryptToken(
      row.verifier_enc,
      this.oauth.encryptionKey(),
      stateContext(owner),
    );
  }

  // ---- use -----------------------------------------------------------------

  /**
   * A valid access token for a connection of `workspaceId`. Throws GoogleReconnectError when
   * the grant is gone, and an ordinary error when Google is only temporarily unavailable.
   */
  async accessToken(
    connectionId: number,
    workspaceId: number,
  ): Promise<string> {
    const [row] = (await this.dataSource.query(
      `SELECT c.user_id, c.status, c.refresh_token_enc, u.is_active
         FROM google_connections c JOIN users u ON u.id = c.user_id
        WHERE c.id = ? AND c.workspace_id = ?`,
      [connectionId, workspaceId],
    )) as {
      user_id: number;
      status: string;
      refresh_token_enc: string | null;
      is_active: number;
    }[];
    if (!row?.refresh_token_enc || row.status !== 'active' || !row.is_active) {
      throw new GoogleReconnectError();
    }
    const source = row.refresh_token_enc;
    const cached = this.access.get(connectionId);
    if (cached?.source === source && cached.until > Date.now()) {
      return cached.token;
    }
    // calls that need a token at the same moment share one renewal
    const pending = this.renewing.get(source);
    if (pending) return pending;
    const renewal = this.renew(
      connectionId,
      { userId: row.user_id, workspaceId },
      source,
    ).finally(() => this.renewing.delete(source));
    this.renewing.set(source, renewal);
    return renewal;
  }

  /** Google answered 401: the next call must renew instead of reusing the token. */
  forgetAccessToken(connectionId: number): void {
    this.access.delete(connectionId);
  }

  private async renew(
    id: number,
    owner: ConnectionOwner,
    source: string,
  ): Promise<string> {
    const refreshToken = decryptToken(
      source,
      this.oauth.encryptionKey(),
      tokenContext(owner),
    );
    let tokens: GoogleTokens;
    try {
      tokens = await this.oauth.refresh(refreshToken);
    } catch (err) {
      if (err instanceof GoogleOAuthError && err.code === 'invalid_grant') {
        await this.markLost(id, owner, source);
        throw new GoogleReconnectError();
      }
      throw err;
    }
    this.access.set(id, {
      token: tokens.accessToken,
      until: Date.now() + tokens.expiresIn * 1000 - EXPIRY_MARGIN_MS,
      source,
    });
    return tokens.accessToken;
  }

  /** The grant is gone at Google: drop the dead token and tell the owner on every property. */
  private async markLost(
    id: number,
    owner: ConnectionOwner,
    source: string,
  ): Promise<void> {
    this.access.delete(id);
    const res = await this.connections.update(
      // a reconnect that landed meanwhile stored another value and stays untouched
      { id, refresh_token_enc: source },
      { status: 'needs_reconnect', refresh_token_enc: null },
    );
    if (!res.affected) return;
    await this.dataSource.query(
      "UPDATE properties SET status = 'revoked', last_error = ? WHERE google_connection_id = ?",
      [new GoogleReconnectError().message, id],
    );
    await this.record(owner, null, 'access_lost');
    this.logger.warn(`Google access lost: connection=${id}`);
  }

  // ---- removal -------------------------------------------------------------

  /**
   * Disconnect policy (ADR-0014): withdraw the grant at Google, delete the stored token, keep
   * the properties and their history without access. `revoked` is false when Google could not
   * be told; the token is deleted here anyway.
   */
  async disconnect(
    owner: ConnectionOwner,
    actorUserId: number,
  ): Promise<{ removed: boolean; revoked: boolean }> {
    const row = await this.connections.findOne({
      where: { workspace_id: owner.workspaceId, user_id: owner.userId },
      select: { id: true, refresh_token_enc: true },
    });
    if (!row) return { removed: false, revoked: false };
    let revoked = true;
    if (row.refresh_token_enc) {
      let token: string | null = null;
      try {
        token = decryptToken(
          row.refresh_token_enc,
          this.oauth.encryptionKey(),
          tokenContext(owner),
        );
      } catch {
        this.logger.warn(`stored token of connection=${row.id} is unreadable`);
      }
      revoked = token !== null && (await this.revokeQuietly(token));
    }
    await this.dataSource.transaction(async (m) => {
      await m.query(
        "UPDATE properties SET status = 'revoked', last_error = ?, google_connection_id = NULL WHERE google_connection_id = ?",
        ['Google was disconnected. Stored data is kept.', row.id],
      );
      await m.delete(GoogleConnection, { id: row.id });
    });
    this.access.delete(row.id);
    await this.record(
      owner,
      actorUserId,
      'disconnected',
      revoked ? null : 'Google could not be told',
    );
    return { removed: true, revoked };
  }

  private async revokeQuietly(token: string): Promise<boolean> {
    try {
      await this.oauth.revoke(token);
      return true;
    } catch (err) {
      this.logger.warn(`revoke failed: ${(err as Error).message}`);
      return false;
    }
  }

  async record(
    owner: ConnectionOwner,
    actorUserId: number | null,
    type: GoogleConnectionEventType,
    detail: string | null = null,
  ): Promise<void> {
    await this.events.insert({
      workspace_id: owner.workspaceId,
      user_id: owner.userId,
      actor_user_id: actorUserId,
      type,
      detail: detail?.slice(0, 255) ?? null,
    });
  }
}
