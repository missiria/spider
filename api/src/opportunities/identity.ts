/**
 * Identity of an opportunity (MITP-2015): what makes two findings "the same issue".
 *
 * Search Console reports "jump to section" links (address + #fragment) as rows of their own.
 * They are the same page: Google shows and drops them at will while the page stays indexed.
 * Their clicks and impressions are counted into the page, and the page address without the
 * fragment is the key, so one page never yields several opportunities (also settles MITP-1839).
 */
import { KeyTotals } from '../metrics/dimension.math';
import { OpportunitySubject } from './entities/opportunity.entity';

/** Page address without its #fragment. Nothing else is folded: Google treats case, trailing slash and query strings as different URLs. */
export function stripFragment(url: string): string {
  const i = url.indexOf('#');
  return i === -1 ? url : url.slice(0, i);
}

/** The key an opportunity is stored under. Queries and property-level keys are kept as they are. */
export function normalizeKey(subject: OpportunitySubject, key: string): string {
  return subject === 'page' ? stripFragment(key) : key;
}

interface Acc {
  clicks: number;
  impressions: number;
  weighted: number;
  fallbackPosition: number;
}

function addTo(
  acc: Map<string, Acc>,
  key: string,
  r: { clicks: number; impressions: number; position: number },
) {
  const a = acc.get(key) ?? {
    clicks: 0,
    impressions: 0,
    weighted: 0,
    fallbackPosition: r.position,
  };
  a.clicks += r.clicks;
  a.impressions += r.impressions;
  a.weighted += r.position * r.impressions;
  acc.set(key, a);
}

const position = (a: Acc) =>
  a.impressions > 0 ? a.weighted / a.impressions : a.fallbackPosition;

/**
 * Page rows with their #fragment rows counted in: clicks and impressions summed,
 * CTR = Σclicks/Σimpressions, position = impressions-weighted mean. Order of first appearance kept.
 */
export function mergeFragmentRows(rows: KeyTotals[]): KeyTotals[] {
  if (!rows.some((r) => r.key.includes('#'))) return rows;
  const acc = new Map<string, Acc>();
  for (const r of rows) addTo(acc, stripFragment(r.key), r);
  return [...acc].map(([key, a]) => ({
    key,
    clicks: a.clicks,
    impressions: a.impressions,
    ctr: a.impressions > 0 ? a.clicks / a.impressions : 0,
    position: position(a),
  }));
}

export interface QueryPageRow {
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  position: number;
}

/** Same merge for query × page rows: one row per (query, page without fragment). */
export function mergeFragmentQueryPages(rows: QueryPageRow[]): QueryPageRow[] {
  if (!rows.some((r) => r.page.includes('#'))) return rows;
  const acc = new Map<string, Acc>();
  const keys = new Map<string, { query: string; page: string }>();
  for (const r of rows) {
    const page = stripFragment(r.page);
    const k = `${r.query}\u0000${page}`;
    keys.set(k, { query: r.query, page });
    addTo(acc, k, r);
  }
  return [...acc].map(([k, a]) => ({
    ...keys.get(k)!,
    clicks: a.clicks,
    impressions: a.impressions,
    position: position(a),
  }));
}
