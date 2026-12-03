/**
 * Scheduled re-measure of an opportunity (MISS-0207): pure window, verdict and email
 * rendering, unit-tested. The service feeds it the stored evidence and the totals of the
 * fresh window.
 *
 * A verdict compares one metric with the threshold that raised the finding. It never
 * claims a cause: season, a Google update or query demand move the same numbers.
 */
import {
  addDays,
  daysBetween,
  MetricTotals,
  Period,
} from '../metrics/metrics.math';
import type {
  OpportunityPriority,
  OpportunityRule,
  OpportunityStatus,
} from './entities/opportunity.entity';

/** Search Console data is final about 3 days late (same lag as defaultEndDate()). */
export const REMEASURE_LAG_DAYS = 3;
export const REMEASURE_DEFAULT_WINDOW_DAYS = 28;
/** a due re-measure whose data has not arrived is tried again this many days later */
export const REMEASURE_RETRY_DAYS = 7;

export const REMEASURE_VERDICTS = [
  'recovered',
  'not_recovered',
  'insufficient_data',
  'manual',
] as const;
export type RemeasureVerdict = (typeof REMEASURE_VERDICTS)[number];

export interface RemeasureTarget {
  metric: 'clicks' | 'impressions' | 'ctr' | 'position';
  /** recovered when the metric is at least (gte) or below (lt) `value` */
  comparator: 'gte' | 'lt';
  value: number;
  /** the value the finding compared against, when the rule has one */
  baseline: number | null;
}

export interface RemeasureResult {
  verdict: RemeasureVerdict;
  /** one plain sentence: what was compared with what */
  summary: string;
  rule: OpportunityRule;
  target: RemeasureTarget | null;
  /** the period before the finding (drop rules), from the stored evidence */
  baseline: { period: Period | null; totals: Partial<MetricTotals> | null };
  /** the period that raised the finding, from the stored evidence */
  flagged: { period: Period | null; totals: Partial<MetricTotals> | null };
  after: {
    /** the full window the re-measure needs */
    period: Period;
    /** days of that window that have data today */
    days_available: number;
    window_days: number;
    totals: MetricTotals | null;
  };
  remeasure_at: string;
  measured_at: string;
  manual: boolean;
}

interface Evidence {
  period?: Period;
  previous?: unknown;
  current?: Partial<MetricTotals>;
  threshold?: Record<string, unknown>;
}

const isPeriod = (v: unknown): v is Period =>
  Boolean(v) &&
  typeof v === 'object' &&
  typeof (v as Period).start === 'string' &&
  typeof (v as Period).end === 'string';

const isTotals = (v: unknown): v is Partial<MetricTotals> =>
  Boolean(v) &&
  typeof v === 'object' &&
  (typeof (v as MetricTotals).clicks === 'number' ||
    typeof (v as MetricTotals).impressions === 'number');

const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

/**
 * The stored evidence keeps two different things under "previous": the previous period
 * (drop rules spread it from the scan) or the previous totals (drop rules overwrite it).
 * Both shapes are read here so the rest never guesses.
 */
export function readEvidence(evidence: Record<string, unknown>): {
  windowDays: number;
  flaggedPeriod: Period | null;
  flaggedTotals: Partial<MetricTotals> | null;
  baselinePeriod: Period | null;
  baselineTotals: Partial<MetricTotals> | null;
  threshold: Record<string, unknown>;
} {
  const ev = evidence as Evidence;
  const flaggedPeriod = isPeriod(ev.period) ? ev.period : null;
  const windowDays = flaggedPeriod
    ? Math.max(1, daysBetween(flaggedPeriod))
    : REMEASURE_DEFAULT_WINDOW_DAYS;
  const baselineTotals =
    isTotals(ev.previous) && !isPeriod(ev.previous) ? ev.previous : null;
  // the previous period is always the same length, ending the day before the flagged one
  const baselinePeriod = isPeriod(ev.previous)
    ? ev.previous
    : flaggedPeriod && baselineTotals
      ? {
          start: addDays(flaggedPeriod.start, -windowDays),
          end: addDays(flaggedPeriod.start, -1),
        }
      : null;
  return {
    windowDays,
    flaggedPeriod,
    flaggedTotals: isTotals(ev.current) ? ev.current : null,
    baselinePeriod,
    baselineTotals,
    threshold:
      ev.threshold && typeof ev.threshold === 'object' ? ev.threshold : {},
  };
}

/** Default day of the check: a full window after `today`, plus the Search Console lag. */
export function defaultRemeasureAt(today: string, windowDays: number): string {
  return addDays(today, windowDays + REMEASURE_LAG_DAYS);
}

/** The window a re-measure on `remeasureAt` reads: it ends 3 days before that day. */
export function remeasureWindow(
  remeasureAt: string,
  windowDays: number,
): Period {
  const end = addDays(remeasureAt, -REMEASURE_LAG_DAYS);
  return { start: addDays(end, -(windowDays - 1)), end };
}

const int = (n: number) => Math.round(n).toLocaleString('en-US');
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const pos = (n: number) => n.toFixed(1);

/**
 * Verdict for a complete window. `after` is null only when the window is not complete yet.
 */
export function computeVerdict(
  rule: OpportunityRule,
  evidence: Record<string, unknown>,
  after: MetricTotals | null,
): {
  verdict: RemeasureVerdict;
  summary: string;
  target: RemeasureTarget | null;
} {
  const ev = readEvidence(evidence);
  const t = ev.threshold;

  if (rule === 'clicks_drop' || rule === 'impressions_drop') {
    const metric = rule === 'clicks_drop' ? 'clicks' : 'impressions';
    const baseline = num(ev.baselineTotals?.[metric]);
    const ratio = num(t.drop_ratio);
    if (baseline === null || ratio === null || baseline <= 0) {
      return {
        verdict: 'manual',
        summary:
          'The stored evidence has no baseline or threshold to compare with. Check this one by hand.',
        target: null,
      };
    }
    // the rule fires when the drop reaches the ratio, so "recovered" is strictly above it
    const value = Math.floor(baseline * (1 - ratio)) + 1;
    const target: RemeasureTarget = {
      metric,
      comparator: 'gte',
      value,
      baseline,
    };
    if (!after) return { verdict: 'insufficient_data', summary: '', target };
    const got = after[metric];
    const ok = got >= value;
    return {
      verdict: ok ? 'recovered' : 'not_recovered',
      summary: `${int(got)} ${metric} in the new window, against ${int(baseline)} before the drop. The line for "recovered" is ${int(value)} or more (within ${Math.round(ratio * 100)}% of the baseline): ${ok ? 'reached' : 'not reached'}.`,
      target,
    };
  }

  if (rule === 'low_ctr') {
    const maxCtr = num(t.max_ctr);
    const minImpr = num(t.min_impressions);
    const maxPos = num(t.max_position);
    if (maxCtr === null) {
      return {
        verdict: 'manual',
        summary:
          'The stored evidence has no CTR threshold to compare with. Check this one by hand.',
        target: null,
      };
    }
    const target: RemeasureTarget = {
      metric: 'ctr',
      comparator: 'gte',
      value: maxCtr,
      baseline: num(ev.flaggedTotals?.ctr),
    };
    if (!after) return { verdict: 'insufficient_data', summary: '', target };
    if (minImpr !== null && after.impressions < minImpr) {
      return {
        verdict: 'manual',
        summary: `Only ${int(after.impressions)} impressions in the new window, under the ${int(minImpr)} the rule needs: too few to judge the CTR. Check this one by hand.`,
        target,
      };
    }
    if (maxPos !== null && (after.position <= 0 || after.position > maxPos)) {
      return {
        verdict: 'manual',
        summary: `Average position is now ${pos(after.position)}, outside the top ${int(maxPos)} the rule looks at: the CTR cannot be compared. Check this one by hand.`,
        target,
      };
    }
    const ok = after.ctr >= maxCtr;
    return {
      verdict: ok ? 'recovered' : 'not_recovered',
      summary: `CTR is ${pct(after.ctr)} on ${int(after.impressions)} impressions in the new window. The line for "recovered" is ${pct(maxCtr)} or more: ${ok ? 'reached' : 'not reached'}.`,
      target,
    };
  }

  if (rule === 'near_page_one') {
    const minPos = num(t.min_position);
    if (minPos === null) {
      return {
        verdict: 'manual',
        summary:
          'The stored evidence has no position threshold to compare with. Check this one by hand.',
        target: null,
      };
    }
    const target: RemeasureTarget = {
      metric: 'position',
      comparator: 'lt',
      value: minPos,
      baseline: num(ev.flaggedTotals?.position),
    };
    if (!after) return { verdict: 'insufficient_data', summary: '', target };
    if (after.impressions <= 0 || after.position <= 0) {
      return {
        verdict: 'manual',
        summary:
          'No impressions in the new window, so there is no position to compare. Check this one by hand.',
        target,
      };
    }
    const ok = after.position < minPos;
    return {
      verdict: ok ? 'recovered' : 'not_recovered',
      summary: `Average position is ${pos(after.position)} in the new window. The line for "reached page one" is better than ${pos(minPos)}: ${ok ? 'reached' : 'not reached'}.`,
      target,
    };
  }

  return {
    verdict: 'manual',
    summary:
      'Spider has no automatic check for this rule. The re-measure date has arrived: check the finding by hand.',
    target: null,
  };
}

/** What each verdict does to the item when the window is complete. */
export function statusAfter(verdict: RemeasureVerdict): OpportunityStatus {
  return verdict === 'recovered'
    ? 'done'
    : verdict === 'insufficient_data'
      ? 'monitoring'
      : 'open';
}

export const VERDICT_LABELS: Record<RemeasureVerdict, string> = {
  recovered: 'Recovered',
  not_recovered: 'Not recovered',
  insufficient_data: 'Not enough data yet',
  manual: 'Check by hand',
};

// ---- email ---------------------------------------------------------------

export interface RemeasureMailInput {
  id: number;
  title: string;
  property_name: string;
  rule: string;
  priority: OpportunityPriority;
  key_text: string;
  workspace_name: string;
  result: RemeasureResult;
  new_status: OpportunityStatus;
  publicUrl: string;
}

const TITLE_MAX = 140;
const oneLine = (v: string) => (v ?? '').replace(/\s+/g, ' ').trim();
const clip = (v: string, max: number) =>
  v.length > max ? `${v.slice(0, max - 1)}…` : v;
const label = (p: string) => p.charAt(0).toUpperCase() + p.slice(1);

function totalsLine(t: Partial<MetricTotals> | null): string {
  if (!t) return 'no data';
  const parts: string[] = [];
  if (typeof t.clicks === 'number') parts.push(`${int(t.clicks)} clicks`);
  if (typeof t.impressions === 'number')
    parts.push(`${int(t.impressions)} impressions`);
  if (typeof t.position === 'number' && t.position > 0)
    parts.push(`position ${pos(t.position)}`);
  return parts.join(', ') || 'no data';
}

const periodText = (p: Period | null) => (p ? `${p.start} to ${p.end}` : '');

/**
 * "Re-measure result" email. Same text conventions as the other Spider mails (digest.ts):
 * blank-line paragraphs, "Label: value" facts and HTTPS links to APP_PUBLIC_URL.
 */
export function renderRemeasureNotification(input: RemeasureMailInput): {
  subject: string;
  text: string;
} {
  const base = input.publicUrl.replace(/\/$/, '');
  const r = input.result;
  const title = clip(oneLine(input.title), TITLE_MAX);
  const verdict = VERDICT_LABELS[r.verdict];
  const facts = [
    `Opportunity: ${title}`,
    `Property: ${oneLine(input.property_name)}`,
    `Rule: ${label(input.rule.replace(/_/g, ' '))}`,
    `Priority: ${label(input.priority)}`,
  ];
  const key = oneLine(input.key_text);
  if (key) facts.push(`Subject: ${clip(key, 200)}`);
  facts.push(`Result: ${verdict}`);

  const numbers: string[] = [];
  if (r.baseline.totals)
    numbers.push(
      `Before (${periodText(r.baseline.period)}): ${totalsLine(r.baseline.totals)}`,
    );
  if (r.flagged.totals)
    numbers.push(
      `Flagged (${periodText(r.flagged.period)}): ${totalsLine(r.flagged.totals)}`,
    );
  numbers.push(
    `Now (${periodText(r.after.period)}): ${totalsLine(r.after.totals)}`,
  );

  const next =
    input.new_status === 'done'
      ? 'The opportunity is now marked done.'
      : input.new_status === 'open'
        ? 'The opportunity is open again in the inbox.'
        : 'The opportunity stays in monitoring.';

  const paragraphs = [
    `The re-measure planned for ${r.remeasure_at} ran in ${oneLine(input.workspace_name)}.`,
    facts.join('\n'),
    numbers.join('\n'),
    r.summary,
    next,
    'This compares one metric with the threshold that raised the finding. It does not prove the cause: season, a Google update or query demand can move the same numbers.',
    [
      `Open the opportunity → ${base}/opportunities/${input.id}`,
      `Opportunity Inbox → ${base}/opportunities`,
    ].join('\n'),
    'You receive this email because the opportunity is assigned to you, or as a workspace admin when it has no assignee.',
  ];
  return {
    subject: `Re-measure: ${verdict.toLowerCase()} · ${clip(title, 80)}`,
    text: paragraphs.filter(Boolean).join('\n\n'),
  };
}

/** Preview sample (EMAIL_SAMPLES, `npm run mail:preview`): the real renderer on fixed data. */
export function remeasureSample(origin: string): {
  subject: string;
  text: string;
} {
  const evidence = {
    period: { start: '2026-11-03', end: '2026-11-30' },
    current: { clicks: 0, impressions: 54, ctr: 0, position: 33 },
    previous: { clicks: 1, impressions: 354, ctr: 0.0028, position: 49.6 },
    threshold: {
      enabled: true,
      min_previous_impressions: 300,
      drop_ratio: 0.3,
    },
  };
  const after: MetricTotals = {
    clicks: 3,
    impressions: 281,
    ctr: 3 / 281,
    position: 38.4,
  };
  const v = computeVerdict('impressions_drop', evidence, after);
  const ev = readEvidence(evidence);
  return renderRemeasureNotification({
    id: 568,
    title: 'Possible visibility drop: impressions −85% (354 → 54)',
    property_name: 'example.com',
    rule: 'impressions_drop',
    priority: 'medium',
    key_text: 'https://www.example.com/car_city/tangier-en/',
    workspace_name: 'MISSIRIA',
    result: {
      ...v,
      rule: 'impressions_drop',
      baseline: { period: ev.baselinePeriod, totals: ev.baselineTotals },
      flagged: { period: ev.flaggedPeriod, totals: ev.flaggedTotals },
      after: {
        period: { start: '2026-12-03', end: '2026-12-30' },
        days_available: 28,
        window_days: 28,
        totals: after,
      },
      remeasure_at: '2027-01-02',
      measured_at: '2027-01-02T06:45:00.000Z',
      manual: false,
    },
    new_status: 'done',
    publicUrl: origin,
  });
}
