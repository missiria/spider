import {
  daysBetween,
  episodeFor,
  findingPeriod,
  observationValues,
  summarizeEpisodes,
} from './observations';
import { Finding } from './rules.engine';

describe('opportunity observations (MITP-2015)', () => {
  it('first detection is episode 1', () => {
    expect(episodeFor(null, '2026-12-31', 7, false)).toEqual({
      episode: 1,
      started: false,
      gap_days: null,
    });
  });

  it('a re-run the same day and a next-day scan stay in the episode', () => {
    const last = { observed_on: '2026-12-30', episode: 2 };
    expect(episodeFor(last, '2026-12-30', 7, false).episode).toBe(2);
    expect(episodeFor(last, '2026-12-31', 7, false)).toEqual({
      episode: 2,
      started: false,
      gap_days: 1,
    });
    // exactly the gap is still the same episode
    expect(episodeFor(last, '2027-01-06', 7, false).started).toBe(false);
  });

  it('a finding that returns after the gap starts a new episode', () => {
    const last = { observed_on: '2026-11-30', episode: 1 };
    expect(episodeFor(last, '2026-12-08', 7, false)).toEqual({
      episode: 2,
      started: true,
      gap_days: 8,
    });
  });

  it('reopening a completed item starts a new episode, but not twice the same day', () => {
    const last = { observed_on: '2026-12-29', episode: 1 };
    expect(episodeFor(last, '2026-12-31', 7, true).episode).toBe(2);
    expect(
      episodeFor(
        { observed_on: '2026-12-31', episode: 2 },
        '2026-12-31',
        7,
        true,
      ),
    ).toEqual({ episode: 2, started: false, gap_days: 0 });
  });

  it('counts days across a month end', () => {
    expect(daysBetween('2026-12-25', '2027-01-02')).toBe(8);
  });

  it('reads the compared window when the evidence has one', () => {
    expect(
      findingPeriod({ period: { start: '2026-12-01', end: '2026-12-28' } }),
    ).toEqual({ period_start: '2026-12-01', period_end: '2026-12-28' });
    expect(findingPeriod({ reason: 'Crawled' })).toEqual({
      period_start: null,
      period_end: null,
    });
  });

  it('builds the observation of a finding without date, period or metric in its identity', () => {
    const f: Finding = {
      rule: 'impressions_drop',
      subject: 'page',
      key_text: 'https://a.com/p/',
      score: 56,
      confidence: 'high',
      title: 'x'.repeat(300),
      reason: 'r',
      suggested_action: 's',
      evidence: {
        period: { start: '2026-12-01', end: '2026-12-28' },
        current: { impressions: 2566 },
      },
    };
    const v = observationValues(f);
    expect(v.score).toBe(56);
    expect(v.title).toHaveLength(255);
    expect(v.period_end).toBe('2026-12-28');
    expect(JSON.parse(v.metrics)).toEqual(f.evidence);
  });

  it('summarizes episodes', () => {
    expect(
      summarizeEpisodes([
        { observed_on: '2026-10-24', episode: 1 },
        { observed_on: '2026-10-25', episode: 1 },
        { observed_on: '2026-12-08', episode: 2 },
      ]),
    ).toEqual([
      {
        episode: 1,
        first_observed_on: '2026-10-24',
        last_observed_on: '2026-10-25',
        observations: 2,
      },
      {
        episode: 2,
        first_observed_on: '2026-12-08',
        last_observed_on: '2026-12-08',
        observations: 1,
      },
    ]);
  });
});
