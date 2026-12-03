/* eslint-disable @typescript-eslint/require-await */
import { ConfigService } from '@nestjs/config';
import { MailerService } from '../integrations/mailer.service';
import { User } from '../users/entities/user.entity';
import { WorkspacesService } from '../workspaces/workspaces.service';
import {
  currentWorkspaceId,
  requestContext,
} from '../workspaces/request-context';
import { Opportunity } from './entities/opportunity.entity';
import { RemeasureService } from './remeasure.service';

const DAY = 86_400_000;
/** the cron of 2027-01-02, 07:45 Paris */
const DUE_DAY = new Date('2027-01-02T06:45:00Z');

function user(id: number, over: Partial<User> = {}): User {
  return {
    id,
    email: `user${id}@example.com`,
    name: `User ${id}`,
    role: 'member',
    is_active: true,
    approval_status: 'approved',
    ...over,
  } as User;
}

const EVIDENCE = {
  period: { start: '2026-11-03', end: '2026-11-30' },
  current: { clicks: 0, impressions: 54 },
  previous: { clicks: 1, impressions: 354 },
  threshold: { enabled: true, min_previous_impressions: 300, drop_ratio: 0.3 },
};

function opp(id: number, over: Partial<Opportunity> = {}): Opportunity {
  return {
    id,
    workspace_id: 1,
    property_id: 10,
    property: { display_name: 'yazzicars.com' },
    rule: 'impressions_drop',
    subject: 'page',
    key_text: 'https://www.yazzicars.com/car_city/tangier-en/',
    title: 'Possible visibility drop: impressions −85% (354 → 54)',
    priority: 'medium',
    status: 'monitoring',
    assignee_id: null,
    remeasure_at: '2027-01-02',
    remeasure_result: null,
    completed_at: null,
    evidence: JSON.stringify(EVIDENCE),
    ...over,
  } as Opportunity;
}

/** A query-builder stand-in: records the where parameters, answers from the fixtures. */
function setup(opts: {
  opportunities: Opportunity[];
  /** impressions per day of the page, same value every day of the new window */
  perDay?: number;
  /** last day the property has data for */
  dataThrough?: string;
  members?: { workspace_id: number; user: User }[];
  smtp?: boolean;
}) {
  const rows = opts.opportunities;
  const events: {
    opportunity_id: number;
    user_id: number | null;
    type: string;
    payload: Record<string, unknown>;
  }[] = [];
  const sent: { to: string[]; subject: string; text: string }[] = [];
  const perDay = opts.perDay ?? 10;
  const dataThrough = opts.dataThrough ?? '2026-12-30';

  const oppRepo = {
    find: jest.fn(
      async ({
        where,
      }: {
        where: { workspace_id: number; remeasure_at: { value: string } };
      }) =>
        rows
          .filter(
            (o) =>
              o.workspace_id === where.workspace_id &&
              o.status === 'monitoring' &&
              o.remeasure_at !== null &&
              o.remeasure_at <= where.remeasure_at.value,
          )
          .map((o) => ({ ...o })),
    ),
    findOne: jest.fn(
      async ({ where }: { where: { id: number; workspace_id: number } }) => {
        const o = rows.find(
          (r) => r.id === where.id && r.workspace_id === where.workspace_id,
        );
        return o ? { ...o } : null;
      },
    ),
    // the compare-and-set claim
    createQueryBuilder: jest.fn(() => {
      let patch: Partial<Opportunity> = {};
      const params: Record<string, unknown> = {};
      const qb = {
        update: () => qb,
        set: (p: Partial<Opportunity>) => {
          patch = p;
          return qb;
        },
        where: (_sql: string, p?: Record<string, unknown>) => {
          Object.assign(params, p);
          return qb;
        },
        andWhere: (_sql: string, p?: Record<string, unknown>) => {
          Object.assign(params, p);
          return qb;
        },
        execute: async () => {
          const row = rows.find(
            (r) =>
              r.id === params.id &&
              r.workspace_id === params.ws &&
              r.status === 'monitoring' &&
              r.remeasure_at === params.due,
          );
          if (!row) return { affected: 0 };
          Object.assign(row, patch);
          return { affected: 1 };
        },
      };
      return qb;
    }),
  };
  const eventRepo = {
    create: (e: Record<string, unknown>) => ({ ...e }),
    save: jest.fn(async (e: Record<string, unknown>) => {
      events.push({
        opportunity_id: e.opportunity_id as number,
        user_id: e.user_id as number | null,
        type: e.type as string,
        payload: JSON.parse(e.payload as string) as Record<string, unknown>,
      });
      return e;
    }),
  };
  const dailyRepo = {
    createQueryBuilder: jest.fn(() => {
      const qb = {
        select: () => qb,
        where: () => qb,
        andWhere: () => qb,
        getRawOne: async () => ({ max: dataThrough }),
        getMany: async () => [],
      };
      return qb;
    }),
  };
  const dimRepo = {
    createQueryBuilder: jest.fn(() => {
      let period = { start: '', end: '' };
      const qb = {
        where: () => qb,
        andWhere: (_sql: string, p?: Record<string, unknown>) => {
          if (p && 'start' in p) period = p as typeof period;
          return qb;
        },
        getMany: async () => {
          const out: Record<string, unknown>[] = [];
          for (
            let t = Date.parse(`${period.start}T00:00:00Z`);
            t <= Date.parse(`${period.end}T00:00:00Z`);
            t += DAY
          ) {
            const date = new Date(t).toISOString().slice(0, 10);
            if (date <= dataThrough)
              out.push({ date, clicks: 0, impressions: perDay, position: 40 });
          }
          return out;
        },
      };
      return qb;
    }),
  };
  const members = (opts.members ?? []).map((m, i) => ({ id: i + 1, ...m }));
  const memberRepo = {
    find: jest.fn(async ({ where }: { where: { workspace_id: number } }) =>
      members.filter((m) => m.workspace_id === where.workspace_id),
    ),
  };
  const workspaces = [
    { id: 1, slug: 'one', name: 'One' },
    { id: 2, slug: 'two', name: 'Two' },
  ];
  const ws = {
    all: async () => workspaces,
    get: async (id: number) => workspaces.find((w) => w.id === id)!,
    runAs: <T>(id: number, fn: () => Promise<T>) =>
      requestContext.run({ user: null, workspaceId: id }, fn),
    currentId: () => {
      const id = currentWorkspaceId();
      if (id === null) throw new Error('No workspace scope');
      return id;
    },
  } as unknown as WorkspacesService;
  const mailer = {
    send: jest.fn(
      async (m: { to: string[]; subject: string; text: string }) => {
        if (opts.smtp === false) return { skipped: true };
        sent.push(m);
        return { skipped: false, messageId: 'x' };
      },
    ),
  } as unknown as MailerService;
  const svc = new RemeasureService(
    oppRepo as never,
    eventRepo as never,
    dailyRepo as never,
    dimRepo as never,
    memberRepo as never,
    ws,
    mailer,
    new ConfigService({ APP_PUBLIC_URL: 'https://spider.example.com/' }),
  );
  return { svc, rows, events, sent, mailer };
}

const admins = [
  { workspace_id: 1, user: user(1, { role: 'admin' }) },
  { workspace_id: 1, user: user(2) },
  { workspace_id: 2, user: user(9, { role: 'admin' }) },
];

describe('RemeasureService', () => {
  it('marks a recovered item done, stores the result and mails the admins once', async () => {
    // 28 days × 10 impressions = 280, above the 248 line
    const t = setup({ opportunities: [opp(568)], members: admins });
    const r = await t.svc.runDue(DUE_DAY);
    expect(r).toMatchObject({ due: 1, recovered: 1, mails_sent: 1 });
    const row = t.rows[0];
    expect(row.status).toBe('done');
    expect(row.remeasure_at).toBeNull();
    expect(row.completed_at).toEqual(DUE_DAY);
    const stored = JSON.parse(row.remeasure_result as string) as {
      verdict: string;
      after: { period: unknown; totals: { impressions: number } };
      target: { value: number };
    };
    expect(stored.verdict).toBe('recovered');
    expect(stored.after.period).toEqual({
      start: '2026-12-03',
      end: '2026-12-30',
    });
    expect(stored.after.totals.impressions).toBe(280);
    expect(stored.target.value).toBe(248);
    expect(t.events.map((e) => e.type)).toEqual(['remeasured', 'status']);
    expect(t.events[1].payload).toMatchObject({
      from: 'monitoring',
      to: 'done',
    });
    expect(t.sent.map((m) => m.to)).toEqual([['user1@example.com']]);
    expect(t.sent[0].subject).toContain('Re-measure: recovered');
  });

  it('reopens an item that did not recover', async () => {
    // 28 × 5 = 140, under 248
    const t = setup({ opportunities: [opp(1)], perDay: 5, members: admins });
    const r = await t.svc.runDue(DUE_DAY);
    expect(r).toMatchObject({ not_recovered: 1 });
    expect(t.rows[0].status).toBe('open');
    expect(t.rows[0].completed_at).toBeNull();
    expect(t.sent[0].text).toContain('open again in the inbox');
  });

  it('never processes or mails the same (opportunity, date) twice', async () => {
    const t = setup({ opportunities: [opp(1)], members: admins });
    await t.svc.runDue(DUE_DAY);
    const again = await t.svc.runDue(DUE_DAY);
    expect(again.due).toBe(0);
    expect(t.sent).toHaveLength(1);
    expect(t.events).toHaveLength(2);
  });

  it('loses the claim when another run changed the row in between', async () => {
    const t = setup({ opportunities: [opp(1)], members: admins });
    const stale = opp(1); // read before the other run finished
    t.rows[0].status = 'done';
    const out = await (
      t.svc as unknown as {
        apply: (
          o: Opportunity,
          now: Date,
          userId: number | null,
        ) => Promise<{ applied: boolean; mails_sent: number }>;
      }
    ).apply(stale, DUE_DAY, null);
    expect(out).toMatchObject({ applied: false, mails_sent: 0 });
    expect(t.events).toHaveLength(0);
    expect(t.sent).toHaveLength(0);
  });

  it('postpones by 7 days, without mail, when the data has not arrived', async () => {
    const t = setup({
      opportunities: [opp(1)],
      dataThrough: '2026-12-20', // the sync is behind
      members: admins,
    });
    const r = await t.svc.runDue(DUE_DAY);
    expect(r).toMatchObject({ due: 1, postponed: 1, mails_sent: 0 });
    expect(t.rows[0].status).toBe('monitoring');
    expect(t.rows[0].remeasure_at).toBe('2027-01-09');
    expect(t.events.map((e) => e.type)).toEqual(['remeasured']);
    expect(t.events[0].payload).toMatchObject({
      verdict: 'insufficient_data',
      next_remeasure_at: '2027-01-09',
    });
    expect(t.sent).toHaveLength(0);
  });

  it('asks for a manual check on a rule without automatic verdict', async () => {
    const t = setup({
      opportunities: [opp(1, { rule: 'not_indexed_reason' })],
      members: admins,
    });
    const r = await t.svc.runDue(DUE_DAY);
    expect(r).toMatchObject({ manual: 1, mails_sent: 1 });
    expect(t.rows[0].status).toBe('open');
    expect(t.sent[0].subject).toContain('check by hand');
  });

  it('mails the assignee instead of the admins when there is one', async () => {
    const t = setup({
      opportunities: [opp(1, { assignee_id: 2 })],
      members: admins,
    });
    await t.svc.runDue(DUE_DAY);
    expect(t.sent.map((m) => m.to)).toEqual([['user2@example.com']]);
  });

  it('falls back to the admins when the assignee cannot receive mail', async () => {
    const t = setup({
      opportunities: [opp(1, { assignee_id: 2 })],
      members: [
        { workspace_id: 1, user: user(1, { role: 'admin' }) },
        { workspace_id: 1, user: user(2, { is_active: false }) },
      ],
    });
    await t.svc.runDue(DUE_DAY);
    expect(t.sent.map((m) => m.to)).toEqual([['user1@example.com']]);
  });

  it('leaves items that are not due, not monitored or in another workspace', async () => {
    const t = setup({
      opportunities: [
        opp(1, { remeasure_at: '2027-01-03' }),
        opp(2, { status: 'open' }),
        opp(3, { workspace_id: 2 }),
      ],
      members: admins,
    });
    const r = await t.svc.runDue(DUE_DAY);
    // workspace 2's item is handled in its own scope, with its own admin
    expect(r.due).toBe(1);
    expect(t.rows[0].status).toBe('monitoring');
    expect(t.rows[1].status).toBe('open');
    expect(t.rows[2].status).toBe('done');
    expect(t.sent.map((m) => m.to)).toEqual([['user9@example.com']]);
  });

  describe('manual run', () => {
    const run = (
      t: ReturnType<typeof setup>,
      id: number,
      now: Date,
      wsId = 1,
    ) =>
      requestContext.run({ user: null, workspaceId: wsId }, () =>
        t.svc.runOne(id, 7, now),
      );

    it('gives the same result as the cron on the due day', async () => {
      const a = setup({ opportunities: [opp(1)], members: admins });
      const b = setup({ opportunities: [opp(1)], members: admins });
      await a.svc.runDue(DUE_DAY);
      const out = await run(b, 1, DUE_DAY);
      const strip = (raw: string | null) => {
        const r = JSON.parse(raw as string) as Record<string, unknown>;
        delete r.manual;
        return r;
      };
      expect(strip(b.rows[0].remeasure_result)).toEqual(
        strip(a.rows[0].remeasure_result),
      );
      expect(out.status).toBe('done');
      expect(b.rows[0].status).toBe(a.rows[0].status);
      expect(b.events[0]).toMatchObject({ type: 'remeasured', user_id: 7 });
    });

    it('before the planned day: reports the days available and changes nothing else', async () => {
      const t = setup({
        opportunities: [opp(1)],
        dataThrough: '2026-12-12',
        members: admins,
      });
      const out = await run(t, 1, new Date('2026-12-15T10:00:00Z'));
      expect(out.result.verdict).toBe('insufficient_data');
      expect(out.result.after.days_available).toBe(10);
      expect(out.result.after.totals?.impressions).toBe(100);
      expect(out.result.summary).toContain('Only 10 of the 28 days');
      expect(t.rows[0].status).toBe('monitoring');
      expect(t.rows[0].remeasure_at).toBe('2027-01-02');
      expect(t.sent).toHaveLength(0);
    });

    it('refuses an item that is not monitored, and hides other workspaces', async () => {
      const t = setup({
        opportunities: [
          opp(1, { status: 'open' }),
          opp(2, { workspace_id: 2 }),
        ],
      });
      await expect(run(t, 1, DUE_DAY)).rejects.toThrow('Monitoring');
      await expect(run(t, 2, DUE_DAY)).rejects.toThrow('Opportunity not found');
    });
  });
});
