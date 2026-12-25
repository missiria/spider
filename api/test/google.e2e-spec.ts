/**
 * Google sign-in for Search Console (MISS-0090, ADR-0014) against a real MySQL database.
 * Google is played by GSC_MOCK: the code and tokens are "mock:<account>", whose properties are
 * in fixtures/gsc/accounts; the tests make Google refuse by spying on GoogleOAuthClient.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { getStorageToken } from '@nestjs/throttler';
import * as dotenv from 'dotenv';
import { resolve } from 'node:path';
// supertest is CommonJS and the api tsconfig has no esModuleInterop
// eslint-disable-next-line @typescript-eslint/no-require-imports
import request = require('supertest');
import { DataSource } from 'typeorm';

dotenv.config({ path: resolve(__dirname, '../.env') });
process.env.DB_DATABASE = process.env.E2E_DB_DATABASE ?? 'pro_spider_app_test';
process.env.TYPEORM_MIGRATIONS_RUN = 'true';
process.env.GSC_MOCK = '1';
// how much history a new property loads is not the subject here
process.env.GSC_DIMENSION_BACKFILL_DAYS = '10';
process.env.GSC_FIXTURES_DIR = resolve(__dirname, '../fixtures/gsc');
process.env.ADMIN_EMAIL = 'e2e-admin@example.com';
process.env.ADMIN_PASSWORD = 'E2e-admin-pass-123';
process.env.JWT_SECRET = 'e2e-secret-e2e-secret-e2e-secret-e2e';
process.env.NODE_ENV = 'test';

/* eslint-disable @typescript-eslint/no-require-imports */
const { AppModule } = require('../src/app.module');
const {
  GoogleOAuthClient,
  GoogleOAuthError,
} = require('../src/google/google-oauth.client');
const {
  GoogleConnectionsService,
} = require('../src/google/google-connections.service');
const { SyncService } = require('../src/sync/sync.service');
const { UsersService } = require('../src/users/users.service');
const { WorkspacesService } = require('../src/workspaces/workspaces.service');
/* eslint-enable @typescript-eslint/no-require-imports */

const SITE = 'https://www.puntomira.com/';
const BLOG = 'https://www.example.org/blog/';
const PASSWORD = 'Google-pass-1234';

describe('Google connection (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  const run = Date.now().toString(36);
  let seq = 0;

  type Session = {
    headers: { Authorization: string };
    id: number;
    workspaceId: number;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    for (const [, job] of app.get(SchedulerRegistry).getCronJobs()) job.stop();
    ds = app.get(DataSource);
    http = request(app.getHttpServer());
  });
  afterAll(async () => {
    await app?.close();
  });
  afterEach(() => jest.restoreAllMocks());

  // every login comes from 127.0.0.1: the per-IP limit is not the subject here either
  beforeEach(() => {
    const storage = app.get<{
      storage: Map<string, unknown>;
      hitExpirations?: Map<string, unknown>;
    }>(getStorageToken());
    storage.storage.clear();
    storage.hitExpirations?.clear();
  });

  const member = async (
    workspaceId?: number,
    role: 'admin' | 'member' = 'admin',
  ): Promise<Session> => {
    seq += 1;
    const slug = `g-${run}-${seq}`;
    const ws =
      workspaceId ??
      ((await app.get(WorkspacesService).create(slug, slug)) as { id: number })
        .id;
    const email = `${slug}@example.com`;
    const user = (await app.get(UsersService).create({
      email,
      password: PASSWORD,
      name: slug,
      role,
      workspaceId: ws,
    })) as { id: number };
    const token = (
      await http
        .post('/auth/login')
        .send({ email, password: PASSWORD })
        .expect(200)
    ).body.token as string;
    return {
      headers: { Authorization: `Bearer ${token}` },
      id: user.id,
      workspaceId: ws,
    };
  };

  const stateFor = async (s: Session) => {
    const res = await http.post('/google/connect').set(s.headers).expect(200);
    const url = new URL(res.body.url as string);
    expect(url.pathname).toBe('/google/callback');
    return url.searchParams.get('state')!;
  };
  const connect = async (s: Session, code = 'mock:limited') =>
    http
      .post('/google/callback')
      .set(s.headers)
      .send({ state: await stateFor(s), code })
      .expect(200, { connected: true });
  const status = async (s: Session) =>
    (await http.get('/google/connection').set(s.headers).expect(200)).body;
  const settled = async (id: number) => {
    const sync = app.get(SyncService);
    // the backfill starts after the response: give it a moment, then wait for the end
    for (let i = 0; i < 100; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      const last = await sync.latestRun(id);
      if (last && last.status !== 'running' && !sync.isRunning(id)) return last;
    }
    throw new Error(`no finished sync for property ${id}`);
  };
  const add = async (s: Session, siteUrls: string[]) => {
    const res = await http
      .post('/google/properties')
      .set(s.headers)
      .send({ siteUrls })
      .expect(200);
    for (const p of res.body.added) await settled(p.id);
    return res.body as {
      added: { id: number; site_url: string }[];
      skipped: { site_url: string; reason: string }[];
    };
  };
  const property = async (id: number) =>
    (await ds.query('SELECT * FROM properties WHERE id = ?', [id]))[0];
  const refuse = () =>
    jest
      .spyOn(app.get(GoogleOAuthClient), 'refresh')
      .mockRejectedValue(new GoogleOAuthError('invalid_grant', 400));
  const expireAccess = async (s: Session) => {
    const [row] = await ds.query(
      'SELECT id FROM google_connections WHERE user_id = ?',
      [s.id],
    );
    app.get(GoogleConnectionsService).forgetAccessToken(row.id);
  };

  it('needs a session', async () => {
    await http.get('/google/connection').expect(401);
    await http.post('/google/connect').expect(401);
    await http.post('/google/callback').send({ state: 'x' }).expect(401);
    await http.get('/google/properties').expect(401);
  });

  it('connects, lists only verified properties of that account and adds the chosen ones', async () => {
    const a = await member();
    expect(await status(a)).toEqual({ configured: true, connection: null });
    await http.get('/google/properties').set(a.headers).expect(409);
    await connect(a);

    const list = await http
      .get('/google/properties')
      .set(a.headers)
      .expect(200);
    expect(
      list.body.items.map((i: { site_url: string }) => i.site_url),
    ).toEqual([SITE, BLOG]);

    const res = await add(a, [
      SITE,
      BLOG,
      'https://unverified.example.org/',
      'https://www.mundovea.com/', // exists for the service account, not for this person
    ]);
    // a URL-prefix property with a path is kept exactly as Google reports it
    expect(res.added.map((p) => p.site_url)).toEqual([SITE, BLOG]);
    expect(res.skipped).toHaveLength(2);
    const row = await property(res.added[0].id);
    expect(row.status).toBe('connected');
    expect(row.workspace_id).toBe(a.workspaceId);
    expect(row.data_since).toBeTruthy();
    expect((await status(a)).connection).toMatchObject({
      status: 'active',
      properties: 2,
    });
    expect((await add(a, [SITE])).skipped[0].reason).toBe('Already connected');

    const events = await ds.query(
      'SELECT type, actor_user_id FROM google_connection_events WHERE workspace_id = ? ORDER BY id',
      [a.workspaceId],
    );
    expect(events.map((e: { type: string }) => e.type)).toEqual([
      'connected',
      'property_added',
      'property_added',
    ]);
    expect(events[0].actor_user_id).toBe(a.id);
  });

  it('stores the token encrypted and never returns it', async () => {
    const a = await member();
    await connect(a);
    const [row] = await ds.query(
      'SELECT * FROM google_connections WHERE user_id = ?',
      [a.id],
    );
    expect(row.refresh_token_enc).toMatch(/^v1\./);
    expect(JSON.stringify(row)).not.toContain('mock:limited');
    for (const path of ['/google/connection', '/google/properties']) {
      const res = await http.get(path).set(a.headers).expect(200);
      expect(res.text).not.toMatch(/mock:limited|token|v1\./);
    }
  });

  it('state: unknown, reused, expired and foreign ones are refused', async () => {
    const a = await member();
    const b = await member();
    const send = (s: Session, state: string) =>
      http
        .post('/google/callback')
        .set(s.headers)
        .send({ state, code: 'mock:limited' });
    await send(a, 'made-up').expect(400);

    const state = await stateFor(a);
    await send(b, state).expect(400); // someone else's sign-in
    expect((await status(b)).connection).toBeNull();
    await send(a, state).expect(200);
    await send(a, state).expect(400); // works once

    const late = await stateFor(a);
    await ds.query(
      'UPDATE google_oauth_states SET expires_at = ? WHERE user_id = ?',
      [new Date(Date.now() - 1000), a.id],
    );
    await send(a, late).expect(400);
  });

  it('refusal, a bad code and a missing permission connect nothing', async () => {
    const a = await member();
    const denied = await http
      .post('/google/callback')
      .set(a.headers)
      .send({ state: await stateFor(a), error: 'access_denied' })
      .expect(400);
    expect(denied.body.message).toMatch(/not granted/);
    await http
      .post('/google/callback')
      .set(a.headers)
      .send({ state: await stateFor(a), code: 'wrong' })
      .expect(400);

    const oauth = app.get(GoogleOAuthClient);
    const revoke = jest.spyOn(oauth, 'revoke').mockResolvedValue(undefined);
    jest.spyOn(oauth, 'exchange').mockResolvedValue({
      accessToken: 'a',
      expiresIn: 3600,
      refreshToken: 'r',
      scopes: ['openid'],
    });
    const res = await http
      .post('/google/callback')
      .set(a.headers)
      .send({ state: await stateFor(a), code: 'mock' })
      .expect(400);
    expect(res.body.message).toMatch(/permission/);
    expect(revoke).toHaveBeenCalledWith('r');
    expect((await status(a)).connection).toBeNull();
  });

  it('lost access: properties say so, data stays, connecting again resumes them', async () => {
    const a = await member();
    await connect(a);
    const { added } = await add(a, [SITE]);
    const id = added[0].id;
    const rows = async () =>
      Number(
        (
          await ds.query(
            'SELECT COUNT(*) n FROM daily_metrics WHERE property_id = ?',
            [id],
          )
        )[0].n,
      );
    const before = await rows();
    expect(before).toBeGreaterThan(0);

    refuse();
    await expireAccess(a);
    const checked = await http
      .post(`/properties/${id}/check`)
      .set(a.headers)
      .expect(200);
    expect(checked.body.property.status).toBe('revoked');
    expect(checked.body.property.last_error).toMatch(/Connect Google again/);
    expect((await status(a)).connection.status).toBe('needs_reconnect');
    const [row] = await ds.query(
      'SELECT refresh_token_enc FROM google_connections WHERE user_id = ?',
      [a.id],
    );
    expect(row.refresh_token_enc).toBeNull();
    await http.get('/google/properties').set(a.headers).expect(409);
    expect(await rows()).toBe(before);

    jest.restoreAllMocks();
    await connect(a);
    for (let i = 0; i < 50; i += 1) {
      if ((await property(id)).status === 'connected') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect((await property(id)).status).toBe('connected');
    await settled(id);
    expect((await status(a)).connection.status).toBe('active');
  });

  it('access lost during a sync: the run does not put the old status back', async () => {
    const a = await member();
    await connect(a);
    const { added } = await add(a, [SITE]);
    const stale = await ds
      .getRepository('Property')
      .findOneByOrFail({ id: added[0].id });
    refuse();
    await expireAccess(a);
    const result = await app.get(SyncService).incremental(stale);
    expect(result.status).toBe('failed');
    const row = await property(added[0].id);
    expect(row.status).toBe('revoked');
    expect(row.last_sync_status).toBe('failed');
  });

  it('Google being down is not a lost connection', async () => {
    const a = await member();
    await connect(a);
    jest
      .spyOn(app.get(GoogleOAuthClient), 'refresh')
      .mockRejectedValue(new GoogleOAuthError('unreachable', 0));
    await expireAccess(a);
    await http.get('/google/properties').set(a.headers).expect(500);
    expect((await status(a)).connection.status).toBe('active');
  });

  it('disconnect: withdrawn at Google, token deleted, property and data kept', async () => {
    const a = await member();
    await connect(a);
    const { added } = await add(a, [SITE]);
    const revoke = jest.spyOn(app.get(GoogleOAuthClient), 'revoke');
    await http
      .delete('/google/connection')
      .set(a.headers)
      .expect(200, { removed: true, revoked: true });
    expect(revoke).toHaveBeenCalledWith('mock:limited');
    expect((await status(a)).connection).toBeNull();
    const row = await property(added[0].id);
    expect(row).toMatchObject({
      status: 'revoked',
      google_connection_id: null,
    });
    const [n] = await ds.query(
      'SELECT COUNT(*) n FROM daily_metrics WHERE property_id = ?',
      [added[0].id],
    );
    expect(Number(n.n)).toBeGreaterThan(0);
    await http
      .delete('/google/connection')
      .set(a.headers)
      .expect(200, { removed: false, revoked: false });
  });

  it('disconnect still deletes the token when Google cannot be told', async () => {
    const a = await member();
    await connect(a);
    jest
      .spyOn(app.get(GoogleOAuthClient), 'revoke')
      .mockRejectedValue(new GoogleOAuthError('unreachable', 0));
    await http
      .delete('/google/connection')
      .set(a.headers)
      .expect(200, { removed: true, revoked: false });
    expect((await status(a)).connection).toBeNull();
  });

  it('isolation: neither a colleague nor another workspace reaches the connection', async () => {
    const a = await member();
    await connect(a);
    const colleague = await member(a.workspaceId);
    const stranger = await member();
    for (const other of [colleague, stranger]) {
      expect((await status(other)).connection).toBeNull();
      await http.get('/google/properties').set(other.headers).expect(409);
      await http
        .post('/google/properties')
        .set(other.headers)
        .send({ siteUrls: [SITE] })
        .expect(409);
      await http
        .delete('/google/connection')
        .set(other.headers)
        .expect(200, { removed: false, revoked: false });
    }
    expect((await status(a)).connection.status).toBe('active');

    // the service refuses a connection id used from another workspace
    const [row] = await ds.query(
      'SELECT id FROM google_connections WHERE user_id = ?',
      [a.id],
    );
    await expect(
      app
        .get(GoogleConnectionsService)
        .accessToken(row.id, stranger.workspaceId),
    ).rejects.toThrow(/Google access ended/);
    // and a token copied to another person's row does not decrypt
    await connect(stranger);
    await ds.query(
      'UPDATE google_connections s JOIN google_connections a ON a.user_id = ? SET s.refresh_token_enc = a.refresh_token_enc WHERE s.user_id = ?',
      [a.id, stranger.id],
    );
    await http.get('/google/properties').set(stranger.headers).expect(500);
  });

  it('deactivating a member removes their connection', async () => {
    const admin = await member();
    const leaver = await member(admin.workspaceId, 'member');
    await connect(leaver);
    const { added } = await add(leaver, [SITE]);
    const revoke = jest.spyOn(app.get(GoogleOAuthClient), 'revoke');
    await http.delete(`/users/${leaver.id}`).set(admin.headers).expect(204);
    expect(revoke).toHaveBeenCalledTimes(1);
    const left = await ds.query(
      'SELECT id FROM google_connections WHERE user_id = ?',
      [leaver.id],
    );
    expect(left).toEqual([]);
    expect((await property(added[0].id)).status).toBe('revoked');
  });
});
