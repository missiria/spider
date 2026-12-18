/**
 * Content performance (MISS-0220, ADR-0013): page rows of two equal periods joined on URL,
 * classified and ranked. Pure functions, unit-tested.
 *
 * Rules:
 *  - the union of URLs across BOTH periods is built before any ranking or slicing, so a page
 *    that earned clicks only in the previous period still shows up as a loss;
 *  - deltas use raw counts; CTR is Σclicks/Σimpressions; position is impressions-weighted and
 *    its delta is current − previous (negative = better);
 *  - when the comparison is not complete (missing stored days, unreliable sync) no row gets a
 *    delta: missing coverage must never read as a drop.
 */
import type { KeyTotals } from '../metrics/dimension.math';

export interface PageMetrics {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export type RowState =
  'new' | 'lost' | 'unchanged' | 'zero' | 'changed' | 'no_history';

export interface ContentDelta {
  clicks: number;
  /** null when the previous value is 0 (no meaningful percentage) */
  clicks_pct: number | null;
  impressions: number;
  impressions_pct: number | null;
  /** CTR change in percentage points (0.031 → 3.1 pp is returned as 3.1) */
  ctr_pp: number;
  /** current − previous; negative means the page moved up. null when either side has no impressions */
  position: number | null;
}

export interface ContentOpportunity {
  /** impressions × CTR lost: an estimate of the clicks at the previous CTR, never a promise */
  est_upside: number;
  low_volume: boolean;
}

export interface ContentRow {
  url: string;
  title: string | null;
  state: RowState;
  current: PageMetrics;
  /** null when the comparison is incomplete */
  previous: PageMetrics | null;
  delta: ContentDelta | null;
  opportunity?: ContentOpportunity;
}

export interface Thresholds {
  /** minimum current impressions for an opportunity */
  min_impressions: number;
  /** minimum CTR drop, in percentage points */
  min_ctr_drop_pp: number;
  /** minimum relative CTR drop (0.2 = 20 %) */
  min_ctr_drop_rel: number;
  /** maximum |position change| for "broadly stable" */
  max_position_change: number;
  /** below this many current impressions the evidence is labelled low-volume */
  low_volume_impressions: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  min_impressions: 200,
  min_ctr_drop_pp: 1,
  min_ctr_drop_rel: 0.2,
  max_position_change: 1,
  low_volume_impressions: 1000,
};

export const CONTENT_MODES = [
  'top',
  'gaining',
  'losing',
  'opportunities',
] as const;
export type ContentMode = (typeof CONTENT_MODES)[number];

const EMPTY: PageMetrics = { clicks: 0, impressions: 0, ctr: 0, position: 0 };

function pct(cur: number, prev: number): number | null {
  return prev > 0 ? (cur - prev) / prev : null;
}

function metrics(t: KeyTotals | undefined): PageMetrics {
  return t
    ? {
        clicks: t.clicks,
        impressions: t.impressions,
        ctr: t.ctr,
        position: t.position,
      }
    : { ...EMPTY };
}

/** Classify a URL from its two periods. Order matters: no_history > zero > new > lost > unchanged. */
export function classify(cur: PageMetrics, prev: PageMetrics | null): RowState {
  if (!prev) return 'no_history';
  if (cur.clicks === 0 && prev.clicks === 0) return 'zero';
  if (prev.impressions === 0) return 'new';
  if (cur.impressions === 0) return 'lost';
  if (cur.clicks === prev.clicks) return 'unchanged';
  return 'changed';
}

export function deltaOf(cur: PageMetrics, prev: PageMetrics): ContentDelta {
  return {
    clicks: cur.clicks - prev.clicks,
    clicks_pct: pct(cur.clicks, prev.clicks),
    impressions: cur.impressions - prev.impressions,
    impressions_pct: pct(cur.impressions, prev.impressions),
    ctr_pp: (cur.ctr - prev.ctr) * 100,
    position:
      cur.impressions > 0 && prev.impressions > 0
        ? cur.position - prev.position
        : null,
  };
}

/**
 * Opportunity = high-impression page whose CTR fell while its position stayed broadly the
 * same. Returns null when the row does not qualify.
 */
export function opportunityOf(
  row: Pick<ContentRow, 'current' | 'previous' | 'delta'>,
  t: Thresholds = DEFAULT_THRESHOLDS,
): ContentOpportunity | null {
  const { current: cur, previous: prev, delta } = row;
  if (!prev || !delta || delta.position === null) return null;
  if (cur.impressions < t.min_impressions || prev.impressions === 0)
    return null;
  const drop = prev.ctr - cur.ctr;
  if (drop * 100 < t.min_ctr_drop_pp) return null;
  if (prev.ctr <= 0 || drop / prev.ctr < t.min_ctr_drop_rel) return null;
  if (Math.abs(delta.position) > t.max_position_change) return null;
  return {
    est_upside: Math.round(cur.impressions * drop),
    low_volume: cur.impressions < t.low_volume_impressions,
  };
}

/**
 * Join current and previous per-URL totals on the UNION of URLs. With `comparable` false the
 * previous side is dropped and every row is `no_history`.
 */
export function joinPeriods(
  current: KeyTotals[],
  previous: KeyTotals[],
  comparable: boolean,
  titles: Map<string, string> = new Map(),
  t: Thresholds = DEFAULT_THRESHOLDS,
): ContentRow[] {
  const cur = new Map(current.map((r) => [r.key, r]));
  const prv = new Map(previous.map((r) => [r.key, r]));
  const urls = comparable
    ? new Set([...cur.keys(), ...prv.keys()])
    : new Set(cur.keys());
  const rows: ContentRow[] = [];
  for (const url of urls) {
    const c = metrics(cur.get(url));
    const p = comparable ? metrics(prv.get(url)) : null;
    const row: ContentRow = {
      url,
      title: titles.get(url) ?? null,
      state: classify(c, p),
      current: c,
      previous: p,
      delta: p ? deltaOf(c, p) : null,
    };
    const opp = opportunityOf(row, t);
    if (opp) row.opportunity = opp;
    rows.push(row);
  }
  return rows;
}

const byUrl = (a: ContentRow, b: ContentRow) => a.url.localeCompare(b.url);

/** Rank the joined rows for one mode. Gaining/losing rank by signed ABSOLUTE click change. */
export function rank(rows: ContentRow[], mode: ContentMode): ContentRow[] {
  switch (mode) {
    case 'top':
      return rows
        .filter((r) => r.current.clicks > 0 || r.current.impressions > 0)
        .sort(
          (a, b) =>
            b.current.clicks - a.current.clicks ||
            b.current.impressions - a.current.impressions ||
            byUrl(a, b),
        );
    case 'gaining':
      return rows
        .filter((r) => r.delta && r.delta.clicks > 0)
        .sort(
          (a, b) =>
            b.delta!.clicks - a.delta!.clicks ||
            b.current.clicks - a.current.clicks ||
            byUrl(a, b),
        );
    case 'losing':
      return rows
        .filter((r) => r.delta && r.delta.clicks < 0)
        .sort(
          (a, b) =>
            a.delta!.clicks - b.delta!.clicks ||
            b.previous!.clicks - a.previous!.clicks ||
            byUrl(a, b),
        );
    case 'opportunities':
      return rows
        .filter((r) => r.opportunity)
        .sort(
          (a, b) =>
            b.opportunity!.est_upside - a.opportunity!.est_upside ||
            b.current.impressions - a.current.impressions ||
            byUrl(a, b),
        );
  }
}

export interface Comparison {
  complete: boolean;
  expected_days: number;
  current_days: number;
  previous_days: number;
  /** why the comparison is off (null when complete) */
  reason: 'missing_previous' | 'missing_current' | 'unreliable_sync' | null;
  message: string | null;
}

/** Equal periods are comparable only when every day of both is stored and the sync is reliable. */
export function comparisonOf(
  expectedDays: number,
  currentDays: number,
  previousDays: number,
  unreliable: boolean,
  previous: { start: string; end: string },
  current: { start: string; end: string },
): Comparison {
  const base = {
    expected_days: expectedDays,
    current_days: currentDays,
    previous_days: previousDays,
  };
  if (unreliable)
    return {
      ...base,
      complete: false,
      reason: 'unreliable_sync',
      message:
        'The last sync could not fetch every page row, so changes are not shown: run a full re-sync to restore the comparison.',
    };
  if (previousDays < expectedDays)
    return {
      ...base,
      complete: false,
      reason: 'missing_previous',
      message: `Page rows are stored for ${previousDays} of ${expectedDays} days in ${previous.start} → ${previous.end}. Changes are not shown because missing days would look like drops. Pick a shorter range (page history covers about 90 days).`,
    };
  if (currentDays < expectedDays)
    return {
      ...base,
      complete: false,
      reason: 'missing_current',
      message: `Page rows are stored for ${currentDays} of ${expectedDays} days in ${current.start} → ${current.end}. Changes are not shown until the period is fully synced.`,
    };
  return { ...base, complete: true, reason: null, message: null };
}

export interface QueryRow {
  query: string;
  current: PageMetrics;
  previous: PageMetrics;
  delta_clicks: number;
}

/** Join query totals of one page across both periods; the biggest absolute click changes first. */
export function joinQueries(
  current: KeyTotals[],
  previous: KeyTotals[],
  limit = 10,
): QueryRow[] {
  const cur = new Map(current.map((r) => [r.key, r]));
  const prv = new Map(previous.map((r) => [r.key, r]));
  return [...new Set([...cur.keys(), ...prv.keys()])]
    .map((query) => {
      const c = metrics(cur.get(query));
      const p = metrics(prv.get(query));
      return {
        query,
        current: c,
        previous: p,
        delta_clicks: c.clicks - p.clicks,
      };
    })
    .sort(
      (a, b) =>
        Math.abs(b.delta_clicks) - Math.abs(a.delta_clicks) ||
        b.current.clicks - a.current.clicks ||
        b.current.impressions - a.current.impressions ||
        a.query.localeCompare(b.query),
    )
    .slice(0, limit);
}

/** Share of the page's clicks the returned queries explain (null when the page has no clicks). */
export function queryCoverage(
  queryClicks: number,
  pageClicks: number,
): number | null {
  return pageClicks > 0 ? Math.min(1, queryClicks / pageClicks) : null;
}
