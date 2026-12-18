import type { KeyTotals } from '../metrics/dimension.math';
import {
  classify,
  comparisonOf,
  DEFAULT_THRESHOLDS,
  joinPeriods,
  joinQueries,
  opportunityOf,
  queryCoverage,
  rank,
} from './content.math';

const kt = (
  key: string,
  clicks: number,
  impressions: number,
  position = 5,
): KeyTotals => ({
  key,
  clicks,
  impressions,
  ctr: impressions ? clicks / impressions : 0,
  position,
});

const U = (p: string) => `https://www.example.com/${p}`;

// Shape of the Search Console screenshot attached to MISS-0220 (dates unspecified): current
// clicks and change; previous clicks derived so the percentages match.
const current = [
  kt(U('downloader/'), 940, 20000),
  kt(U('pricing/'), 493, 9000),
  kt(U('demo/'), 188, 3000),
  kt(U('player-lite/'), 140, 2500),
  kt(U('tivimate/'), 111, 2400),
];
const previous = [
  kt(U('downloader/'), 945, 20100),
  kt(U('pricing/'), 930, 9100),
  kt(U('demo/'), 83, 1500),
  kt(U('player-lite/'), 127, 2300),
  kt(U('tivimate/'), 156, 2500),
];

describe('content ranking on the screenshot sample', () => {
  const rows = joinPeriods(current, previous, true);

  it('ranks top by current clicks', () => {
    expect(rank(rows, 'top').map((r) => r.url)).toEqual([
      U('downloader/'),
      U('pricing/'),
      U('demo/'),
      U('player-lite/'),
      U('tivimate/'),
    ]);
  });

  it('pricing leads losses, the big page with a <1 % dip does not', () => {
    const losing = rank(rows, 'losing');
    expect(losing[0].url).toBe(U('pricing/'));
    expect(losing[0].delta!.clicks).toBe(-437);
    expect(losing[0].delta!.clicks_pct).toBeCloseTo(-0.47, 2);
    expect(losing.map((r) => r.url)).toEqual([
      U('pricing/'),
      U('tivimate/'),
      U('downloader/'),
    ]);
  });

  it('demo leads gains on absolute change', () => {
    const gaining = rank(rows, 'gaining');
    expect(gaining.map((r) => r.url)).toEqual([U('demo/'), U('player-lite/')]);
    expect(gaining[0].delta!.clicks).toBe(105);
    expect(gaining[0].delta!.clicks_pct).toBeCloseTo(1.27, 2);
  });

  it('a tiny baseline does not dominate gains', () => {
    const r = joinPeriods(
      [...current, kt(U('tiny/'), 10, 40)],
      [...previous, kt(U('tiny/'), 1, 30)],
      true,
    );
    // +900 % but only +9 clicks
    expect(rank(r, 'gaining')[0].url).toBe(U('demo/'));
  });
});

describe('joinPeriods', () => {
  it('builds the union: a page present only in the previous period is a loss', () => {
    const rows = joinPeriods(
      [kt(U('a'), 5, 50)],
      [kt(U('gone'), 30, 300)],
      true,
    );
    const gone = rows.find((r) => r.url === U('gone'))!;
    expect(gone.state).toBe('lost');
    expect(gone.delta!.clicks).toBe(-30);
    expect(rank(rows, 'losing')[0].url).toBe(U('gone'));
    expect(rows.find((r) => r.url === U('a'))!.state).toBe('new');
  });

  it('incomplete comparison: no previous side, no deltas, no losses', () => {
    const rows = joinPeriods(current, previous, false);
    expect(rows.every((r) => r.state === 'no_history')).toBe(true);
    expect(rows.every((r) => r.previous === null && r.delta === null)).toBe(
      true,
    );
    expect(rank(rows, 'losing')).toEqual([]);
    expect(rank(rows, 'gaining')).toEqual([]);
    expect(rank(rows, 'opportunities')).toEqual([]);
    expect(rank(rows, 'top')).toHaveLength(5);
  });

  it('attaches cached titles', () => {
    const rows = joinPeriods(
      [kt(U('a'), 1, 2)],
      [],
      true,
      new Map([[U('a'), 'Page A']]),
    );
    expect(rows[0].title).toBe('Page A');
  });
});

describe('classify', () => {
  const m = (clicks: number, impressions: number) => ({
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : 0,
    position: 3,
  });
  it('separates every state', () => {
    expect(classify(m(5, 10), null)).toBe('no_history');
    expect(classify(m(0, 10), m(0, 4))).toBe('zero');
    expect(classify(m(5, 10), m(0, 0))).toBe('new');
    expect(classify(m(0, 0), m(5, 10))).toBe('lost');
    expect(classify(m(5, 10), m(5, 20))).toBe('unchanged');
    expect(classify(m(6, 10), m(5, 20))).toBe('changed');
  });
});

describe('metrics', () => {
  it('CTR delta in percentage points and signed position delta', () => {
    const [row] = joinPeriods(
      [kt(U('a'), 30, 1000, 4.2)],
      [kt(U('a'), 50, 1000, 5.0)],
      true,
    );
    expect(row.delta!.ctr_pp).toBeCloseTo(-2, 6);
    expect(row.delta!.position).toBeCloseTo(-0.8, 6); // moved up = negative
  });
  it('percentage is null when the baseline is 0', () => {
    const [row] = joinPeriods([kt(U('a'), 3, 10)], [kt(U('a'), 0, 10)], true);
    expect(row.delta!.clicks_pct).toBeNull();
  });
  it('no position delta when one side has no impressions', () => {
    const [row] = joinPeriods([kt(U('a'), 3, 10)], [], true);
    expect(row.delta!.position).toBeNull();
  });
});

describe('opportunities', () => {
  const row = (
    curC: number,
    curI: number,
    prevC: number,
    prevI: number,
    posDelta = 0,
  ) =>
    joinPeriods(
      [kt(U('p'), curC, curI, 5 + posDelta)],
      [kt(U('p'), prevC, prevI, 5)],
      true,
    )[0];

  it('qualifies a high-impression page with a CTR drop and stable position', () => {
    const r = row(40, 2000, 100, 2000); // 5 % → 2 %
    expect(r.opportunity).toEqual({ est_upside: 60, low_volume: false });
    expect(rank([r], 'opportunities')).toHaveLength(1);
  });
  it('labels low volume', () => {
    expect(row(4, 400, 20, 400).opportunity?.low_volume).toBe(true);
  });
  it('rejects too few impressions, small drops and moved positions', () => {
    expect(row(1, 100, 10, 100).opportunity).toBeUndefined();
    expect(row(95, 2000, 100, 2000).opportunity).toBeUndefined(); // 0.25 pp
    expect(row(40, 2000, 100, 2000, 2.5).opportunity).toBeUndefined();
  });
  it('is never computed without a complete comparison', () => {
    expect(
      opportunityOf(
        {
          current: { clicks: 1, impressions: 5000, ctr: 0, position: 3 },
          previous: null,
          delta: null,
        },
        DEFAULT_THRESHOLDS,
      ),
    ).toBeNull();
  });
});

describe('comparisonOf', () => {
  const p = { start: '2026-10-01', end: '2026-10-28' };
  const c = { start: '2026-10-29', end: '2026-11-25' };
  it('complete when every day is stored', () => {
    expect(comparisonOf(28, 28, 28, false, p, c).complete).toBe(true);
  });
  it('missing previous days', () => {
    const r = comparisonOf(90, 90, 12, false, p, c);
    expect(r).toMatchObject({ complete: false, reason: 'missing_previous' });
    expect(r.message).toContain('12 of 90');
  });
  it('missing current days', () => {
    expect(comparisonOf(28, 27, 28, false, p, c).reason).toBe(
      'missing_current',
    );
  });
  it('unreliable sync wins', () => {
    expect(comparisonOf(28, 28, 28, true, p, c).reason).toBe('unreliable_sync');
  });
});

describe('joinQueries', () => {
  it('orders by absolute click change and keeps queries of either period', () => {
    const q = joinQueries(
      [kt('iptv pricing', 100, 1000), kt('new query', 20, 100)],
      [kt('iptv pricing', 300, 1100), kt('old query', 15, 90)],
    );
    expect(q.map((r) => [r.query, r.delta_clicks])).toEqual([
      ['iptv pricing', -200],
      ['new query', 20],
      ['old query', -15],
    ]);
  });
  it('coverage', () => {
    expect(queryCoverage(60, 100)).toBe(0.6);
    expect(queryCoverage(120, 100)).toBe(1);
    expect(queryCoverage(0, 0)).toBeNull();
  });
});
