/**
 * Scan history of an opportunity (MITP-2015), pure helpers.
 *
 * One observation per opportunity per day: what a scan measured that day. Observations
 * are grouped in episodes: an issue that stops being detected and comes back later starts a
 * new episode on the same opportunity instead of a new card.
 */
import { Finding } from './rules.engine';

export interface LastObservation {
  /** YYYY-MM-DD */
  observed_on: string;
  episode: number;
}

const DAY_MS = 86_400_000;

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round(
    (new Date(`${toIso}T00:00:00Z`).getTime() -
      new Date(`${fromIso}T00:00:00Z`).getTime()) /
      DAY_MS,
  );
}

/**
 * Episode of an observation made on `today`. A new episode starts when the finding was not
 * detected for more than `gapDays` days, or when a completed item is reopened.
 */
export function episodeFor(
  last: LastObservation | null,
  today: string,
  gapDays: number,
  reopened: boolean,
): { episode: number; started: boolean; gap_days: number | null } {
  if (!last) return { episode: 1, started: false, gap_days: null };
  const gap = daysBetween(last.observed_on, today);
  // a second scan the same day never opens an episode, even right after a reopen
  const started = gap > 0 && (reopened || gap > gapDays);
  return {
    episode: started ? last.episode + 1 : last.episode,
    started,
    gap_days: gap,
  };
}

const isoDate = (v: unknown): string | null =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;

/** The compared window of a finding, when its evidence carries one (indexing rules do not). */
export function findingPeriod(evidence: Record<string, unknown>): {
  period_start: string | null;
  period_end: string | null;
} {
  const p = evidence.period as Record<string, unknown> | undefined;
  return {
    period_start: isoDate(p?.start),
    period_end: isoDate(p?.end),
  };
}

/** Column values of the observation a finding produces. */
export function observationValues(f: Finding) {
  return {
    ...findingPeriod(f.evidence),
    score: f.score,
    confidence: f.confidence,
    title: f.title.slice(0, 255),
    metrics: JSON.stringify(f.evidence),
  };
}

export interface EpisodeSummary {
  episode: number;
  first_observed_on: string;
  last_observed_on: string;
  observations: number;
}

/** Episodes of a chronological observation list. */
export function summarizeEpisodes(
  rows: { observed_on: string; episode: number }[],
): EpisodeSummary[] {
  const out = new Map<number, EpisodeSummary>();
  for (const r of rows) {
    const e = out.get(r.episode);
    if (!e) {
      out.set(r.episode, {
        episode: r.episode,
        first_observed_on: r.observed_on,
        last_observed_on: r.observed_on,
        observations: 1,
      });
      continue;
    }
    if (r.observed_on < e.first_observed_on)
      e.first_observed_on = r.observed_on;
    if (r.observed_on > e.last_observed_on) e.last_observed_on = r.observed_on;
    e.observations += 1;
  }
  return [...out.values()].sort((a, b) => a.episode - b.episode);
}
