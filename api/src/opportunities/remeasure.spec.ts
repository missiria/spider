import { MetricTotals } from '../metrics/metrics.math';
import {
  computeVerdict,
  defaultRemeasureAt,
  readEvidence,
  remeasureSample,
  remeasureWindow,
  renderRemeasureNotification,
  statusAfter,
} from './remeasure';

const totals = (over: Partial<MetricTotals> = {}): MetricTotals => ({
  clicks: 0,
  impressions: 0,
  ctr: 0,
  position: 0,
  ...over,
});

/** Evidence of Spider opportunity 568 (impressions 354 → 54, threshold 30%). */
const DROP = {
  period: { start: '2026-11-03', end: '2026-11-30' },
  current: { clicks: 0, impressions: 54 },
  previous: { clicks: 1, impressions: 354 },
  drop: 0.847,
  threshold: { enabled: true, min_previous_impressions: 300, drop_ratio: 0.3 },
};

describe('re-measure window', () => {
  it('plans the check a full window plus the Search Console lag after today', () => {
    expect(defaultRemeasureAt('2026-12-02', 28)).toBe('2027-01-02');
  });

  it('reads the window that ends 3 days before the planned day', () => {
    expect(remeasureWindow('2027-01-02', 28)).toEqual({
      start: '2026-12-03',
      end: '2026-12-30',
    });
  });

  it('takes the window length and the baseline period from the stored evidence', () => {
    const ev = readEvidence(DROP);
    expect(ev.windowDays).toBe(28);
    expect(ev.baselineTotals).toEqual({ clicks: 1, impressions: 354 });
    expect(ev.baselinePeriod).toEqual({
      start: '2026-10-06',
      end: '2026-11-02',
    });
    expect(ev.flaggedTotals).toEqual({ clicks: 0, impressions: 54 });
  });

  it('falls back to 28 days when the evidence has no period', () => {
    expect(readEvidence({}).windowDays).toBe(28);
  });

  it('reads a previous period that was not overwritten by totals (low CTR, near page one)', () => {
    const ev = readEvidence({
      period: { start: '2026-11-03', end: '2026-11-30' },
      previous: { start: '2026-10-06', end: '2026-11-02' },
      current: { clicks: 4, impressions: 900, ctr: 0.004, position: 6 },
    });
    expect(ev.baselineTotals).toBeNull();
    expect(ev.baselinePeriod).toEqual({
      start: '2026-10-06',
      end: '2026-11-02',
    });
  });
});

describe('computeVerdict', () => {
  it('impressions drop: recovered from 248 of 354 (opportunity 568)', () => {
    const at = (impressions: number) =>
      computeVerdict('impressions_drop', DROP, totals({ impressions }));
    expect(at(248).verdict).toBe('recovered');
    expect(at(247).verdict).toBe('not_recovered');
    expect(at(248).target).toEqual({
      metric: 'impressions',
      comparator: 'gte',
      value: 248,
      baseline: 354,
    });
    expect(at(54).summary).toContain('54 impressions in the new window');
    expect(at(54).summary).toContain('248 or more');
    expect(at(54).summary).toContain('not reached');
  });

  it('never calls "recovered" a value the rule would still flag', () => {
    // 100 previous clicks, 25% threshold: 75 is still a 25% drop, 76 is not
    const ev = {
      previous: { clicks: 100, impressions: 5000 },
      threshold: { drop_ratio: 0.25 },
    };
    expect(
      computeVerdict('clicks_drop', ev, totals({ clicks: 75 })).verdict,
    ).toBe('not_recovered');
    expect(
      computeVerdict('clicks_drop', ev, totals({ clicks: 76 })).verdict,
    ).toBe('recovered');
  });

  it('waits when the window is not complete, and still says what the target is', () => {
    const v = computeVerdict('impressions_drop', DROP, null);
    expect(v.verdict).toBe('insufficient_data');
    expect(v.target?.value).toBe(248);
  });

  it('asks for a manual check when the evidence has no baseline or threshold', () => {
    expect(
      computeVerdict(
        'clicks_drop',
        { threshold: { drop_ratio: 0.3 } },
        totals(),
      ).verdict,
    ).toBe('manual');
    expect(
      computeVerdict('clicks_drop', { previous: { clicks: 50 } }, totals())
        .verdict,
    ).toBe('manual');
  });

  describe('low CTR', () => {
    const ev = {
      current: { clicks: 4, impressions: 900, ctr: 0.0044, position: 6 },
      threshold: { max_ctr: 0.01, min_impressions: 500, max_position: 10 },
    };
    it('recovered when the CTR reaches the threshold', () => {
      expect(
        computeVerdict(
          'low_ctr',
          ev,
          totals({ clicks: 12, impressions: 1000, ctr: 0.012, position: 5 }),
        ).verdict,
      ).toBe('recovered');
      expect(
        computeVerdict(
          'low_ctr',
          ev,
          totals({ clicks: 5, impressions: 1000, ctr: 0.005, position: 5 }),
        ).verdict,
      ).toBe('not_recovered');
    });
    it('manual when there are too few impressions or the page left the top positions', () => {
      expect(
        computeVerdict(
          'low_ctr',
          ev,
          totals({ clicks: 9, impressions: 100, ctr: 0.09, position: 5 }),
        ).verdict,
      ).toBe('manual');
      expect(
        computeVerdict(
          'low_ctr',
          ev,
          totals({ clicks: 30, impressions: 1000, ctr: 0.03, position: 24 }),
        ).verdict,
      ).toBe('manual');
    });
  });

  describe('near page one', () => {
    const ev = {
      current: { impressions: 400, position: 14.2 },
      threshold: { min_position: 11, max_position: 20, min_impressions: 100 },
    };
    it('recovered only when the position is better than the lower bound', () => {
      expect(
        computeVerdict(
          'near_page_one',
          ev,
          totals({ impressions: 500, position: 8.4 }),
        ).verdict,
      ).toBe('recovered');
      expect(
        computeVerdict(
          'near_page_one',
          ev,
          totals({ impressions: 500, position: 12 }),
        ).verdict,
      ).toBe('not_recovered');
      expect(
        computeVerdict(
          'near_page_one',
          ev,
          totals({ impressions: 500, position: 31 }),
        ).verdict,
      ).toBe('not_recovered');
    });
    it('manual when the query has no impressions any more', () => {
      expect(computeVerdict('near_page_one', ev, totals()).verdict).toBe(
        'manual',
      );
    });
  });

  it.each([
    'cannibalization',
    'indexing_new_reason',
    'indexing_spike',
    'indexed_drop',
    'submitted_not_indexed',
    'indexing_persistent',
    'not_indexed_reason',
  ] as const)('%s has no automatic verdict', (rule) => {
    expect(computeVerdict(rule, {}, totals({ impressions: 10 })).verdict).toBe(
      'manual',
    );
  });
});

describe('statusAfter', () => {
  it('maps each verdict to the status the item takes', () => {
    expect(statusAfter('recovered')).toBe('done');
    expect(statusAfter('not_recovered')).toBe('open');
    expect(statusAfter('manual')).toBe('open');
    expect(statusAfter('insufficient_data')).toBe('monitoring');
  });
});

describe('renderRemeasureNotification', () => {
  it('renders the three periods, the verdict and the links', () => {
    const { subject, text } = remeasureSample('https://spider.example.com/');
    expect(subject).toBe(
      'Re-measure: recovered · Possible visibility drop: impressions −85% (354 → 54)',
    );
    expect(text).toContain('Result: Recovered');
    expect(text).toContain(
      'Before (2026-10-06 to 2026-11-02): 1 clicks, 354 impressions, position 49.6',
    );
    expect(text).toContain('Flagged (2026-11-03 to 2026-11-30)');
    expect(text).toContain(
      'Now (2026-12-03 to 2026-12-30): 3 clicks, 281 impressions, position 38.4',
    );
    expect(text).toContain('The opportunity is now marked done.');
    expect(text).toContain('It does not prove the cause');
    expect(text).toContain('https://spider.example.com/opportunities/568');
    expect(text).not.toContain('example.com//');
  });

  it('keeps Search Console text on one line', () => {
    const base = remeasureSample('https://x.test');
    const { subject, text } = renderRemeasureNotification({
      id: 1,
      title: 'Line one\n\nInjected: paragraph',
      property_name: 'a\nb',
      rule: 'clicks_drop',
      priority: 'high',
      key_text: 'q\n\nevil',
      workspace_name: 'WS',
      result: {
        verdict: 'not_recovered',
        summary: 'Summary.',
        rule: 'clicks_drop',
        target: null,
        baseline: { period: null, totals: null },
        flagged: { period: null, totals: null },
        after: {
          period: { start: '2026-12-03', end: '2026-12-30' },
          days_available: 28,
          window_days: 28,
          totals: null,
        },
        remeasure_at: '2027-01-02',
        measured_at: '2027-01-02T06:45:00.000Z',
        manual: false,
      },
      new_status: 'open',
      publicUrl: 'https://x.test',
    });
    expect(base.subject).toBeTruthy();
    expect(subject).not.toContain('\n');
    expect(text).toContain('Opportunity: Line one Injected: paragraph');
    expect(text).toContain('Subject: q evil');
    expect(text).toContain('The opportunity is open again in the inbox.');
  });
});
