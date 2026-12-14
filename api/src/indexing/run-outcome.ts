import { createHash } from 'crypto';

/**
 * Outcome of an indexing run, from what the collector recorded (MISS-0213/0214/0215).
 *
 * A sitemap that is still submitted in Search Console but answers 404/410 on the site is a
 * stale Search Console entry, not an interrupted collection: every other sitemap was read and
 * the inspections ran. It is recorded in `sitemap_missing` and the run stays `ok`. Only real
 * read problems (5xx, timeout, unreadable file) and API stops make a run `partial`.
 */
export interface RunIssueDetails {
  sitemap_errors?: string[];
  sitemap_missing?: string[];
  stop_reason?: string | null;
}

/** True when every recorded fetch error of one sitemap read is "the file is gone". */
export function isSitemapGone(error: string | null | undefined): boolean {
  if (!error) return false;
  const parts = error
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length > 0 && parts.every((p) => /\bHTTP (404|410)\b/.test(p));
}

/** Human-readable reason for a partial run; null when nothing went wrong. */
export function describeRunIssue(
  details: RunIssueDetails | null | undefined,
): string | null {
  if (!details) return null;
  const parts: string[] = [];
  if (details.stop_reason === 'quota') {
    parts.push('URL Inspection quota reached');
  } else if (details.stop_reason === 'permission_denied') {
    parts.push('Search Console refused access');
  } else if (details.stop_reason) {
    parts.push(String(details.stop_reason));
  }
  if (details.sitemap_errors?.length) {
    parts.push(
      `sitemap could not be read: ${details.sitemap_errors.join('; ')}`,
    );
  }
  return parts.length ? parts.join(' — ').slice(0, 2000) : null;
}

export function indexingRunStatus(details: RunIssueDetails): 'ok' | 'partial' {
  return details.stop_reason || details.sitemap_errors?.length
    ? 'partial'
    : 'ok';
}

/** ISO-8601 week label, e.g. 2026-W51. */
export function isoWeek(date: Date): string {
  const d = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/**
 * Alert slot for a sync run. A failed run alerts once per run. A partial run alerts once per
 * week for the same property, kind and cause, so an unchanged cause is a weekly reminder
 * instead of a daily mail.
 */
export function syncAlertDedupeKey(
  run: {
    id: number;
    property_id: number;
    kind: string;
    status: string;
    started_at: Date | string;
  },
  reason: string | null,
): string {
  if (run.status !== 'partial') return `sync_run:${run.id}`;
  const cause = createHash('md5')
    .update(reason ?? '')
    .digest('hex')
    .slice(0, 10);
  return `sync_partial:${run.property_id}:${run.kind}:${cause}:${isoWeek(new Date(run.started_at))}`;
}
