/** Thresholds for every rule. All configurable per workspace (PUT /opportunities/rules). */
export interface RuleConfig {
  /** comparison window in days (current vs the previous window of the same length) */
  window_days: number;
  clicks_drop: {
    enabled: boolean;
    min_previous_clicks: number;
    drop_ratio: number;
  };
  impressions_drop: {
    enabled: boolean;
    min_previous_impressions: number;
    drop_ratio: number;
  };
  low_ctr: {
    enabled: boolean;
    min_impressions: number;
    max_ctr: number;
    max_position: number;
  };
  near_page_one: {
    enabled: boolean;
    min_position: number;
    max_position: number;
    min_impressions: number;
  };
  cannibalization: {
    enabled: boolean;
    min_impressions: number;
    min_share: number;
  };
  // Page indexing rules (MITP-0833)
  indexing_new_reason: { enabled: boolean; min_pages: number };
  indexing_spike: {
    enabled: boolean;
    min_increase_pages: number;
    min_increase_ratio: number;
  };
  indexed_drop: {
    enabled: boolean;
    min_previous_indexed: number;
    drop_ratio: number;
  };
  /** one finding per coverage state with at least `min_urls` sitemap URLs */
  submitted_not_indexed: { enabled: boolean; min_urls: number };
  /**
   * one finding per critical reason of the live "Why pages aren't indexed" table, counting
   * the tracked URLs that are in no sitemap (sitemap URLs belong to submitted_not_indexed)
   */
  not_indexed_reason: { enabled: boolean; min_pages: number };
  indexing_persistent: {
    enabled: boolean;
    min_imports: number;
    min_pages: number;
  };
  /** a done item re-triggers only if the finding comes back this many days after completion */
  regression_days: number;
  /** MITP-2015: a finding not detected for more than this many days starts a new episode when it returns */
  episode_gap_days: number;
}

export const DEFAULT_RULES: RuleConfig = {
  window_days: 28,
  clicks_drop: { enabled: true, min_previous_clicks: 20, drop_ratio: 0.3 },
  impressions_drop: {
    enabled: true,
    min_previous_impressions: 300,
    drop_ratio: 0.3,
  },
  low_ctr: {
    enabled: true,
    min_impressions: 200,
    max_ctr: 0.015,
    max_position: 10,
  },
  near_page_one: {
    enabled: true,
    min_position: 8,
    max_position: 20,
    min_impressions: 50,
  },
  cannibalization: { enabled: true, min_impressions: 100, min_share: 0.25 },
  indexing_new_reason: { enabled: true, min_pages: 1 },
  indexing_spike: {
    enabled: true,
    min_increase_pages: 10,
    min_increase_ratio: 0.5,
  },
  indexed_drop: { enabled: true, min_previous_indexed: 20, drop_ratio: 0.15 },
  submitted_not_indexed: { enabled: true, min_urls: 1 },
  not_indexed_reason: { enabled: true, min_pages: 1 },
  indexing_persistent: { enabled: true, min_imports: 3, min_pages: 1 },
  regression_days: 14,
  episode_gap_days: 7,
};

/** Deep-merge a stored partial over the defaults, ignoring unknown keys and bad types. */
export function mergeRules(partial: unknown): RuleConfig {
  const p = (partial && typeof partial === 'object' ? partial : {}) as Record<
    string,
    unknown
  >;
  const out: RuleConfig = JSON.parse(JSON.stringify(DEFAULT_RULES));
  if (
    typeof p.window_days === 'number' &&
    p.window_days >= 7 &&
    p.window_days <= 90
  )
    out.window_days = Math.round(p.window_days);
  if (
    typeof p.regression_days === 'number' &&
    p.regression_days >= 0 &&
    p.regression_days <= 365
  )
    out.regression_days = Math.round(p.regression_days);
  if (
    typeof p.episode_gap_days === 'number' &&
    p.episode_gap_days >= 1 &&
    p.episode_gap_days <= 365
  )
    out.episode_gap_days = Math.round(p.episode_gap_days);
  for (const rule of [
    'clicks_drop',
    'impressions_drop',
    'low_ctr',
    'near_page_one',
    'cannibalization',
    'indexing_new_reason',
    'indexing_spike',
    'indexed_drop',
    'submitted_not_indexed',
    'not_indexed_reason',
    'indexing_persistent',
  ] as const) {
    const src = p[rule];
    if (!src || typeof src !== 'object') continue;
    const target = out[rule] as unknown as Record<string, number | boolean>;
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      if (!(k in target)) continue;
      if (typeof target[k] === 'boolean' && typeof v === 'boolean')
        target[k] = v;
      if (
        typeof target[k] === 'number' &&
        typeof v === 'number' &&
        Number.isFinite(v) &&
        v >= 0
      )
        target[k] = v;
    }
  }
  return out;
}
