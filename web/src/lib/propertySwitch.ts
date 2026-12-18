import { DEFAULT_PERIOD, periodFromConfig, type PeriodSelection } from "./period";

/** Host part of a Search Console property: `sc-domain:x.com` and `https://x.com/` both give `x.com`. */
export function propertyHost(siteUrl: string): string {
  return siteUrl
    .replace(/^https?:\/\//, "")
    .replace(/^sc-domain:/, "")
    .replace(/\/+$/, "");
}

/** Case-insensitive match on the property name or its domain (MISS-0219). */
export function filterProperties<T extends { display_name: string; site_url: string }>(
  items: T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    (p) =>
      p.display_name.toLowerCase().includes(q) ||
      propertyHost(p.site_url).toLowerCase().includes(q) ||
      p.site_url.toLowerCase().includes(q),
  );
}

/** The period as URL query, so refresh, Back/Forward and a property switch keep the date range. */
export function periodSearch(p: PeriodSelection): string {
  if (p.kind === "custom") return `?start=${p.start}&end=${p.end}`;
  if (DEFAULT_PERIOD.kind === "preset" && p.days === DEFAULT_PERIOD.days) return "";
  return `?days=${p.days}`;
}

/** Reads `?days=` or `?start=&end=`; anything odd falls back to the default period. */
export function periodFromSearch(search: string): PeriodSelection {
  const q = new URLSearchParams(search);
  const start = q.get("start");
  const end = q.get("end");
  if (start && end) return periodFromConfig({ start, end });
  const days = q.get("days");
  if (days && /^\d+$/.test(days)) return periodFromConfig({ days: Number(days) });
  return DEFAULT_PERIOD;
}

/**
 * Where a switch to property `target` goes from the current location (MISS-0219).
 * The report (overview or page indexing) and the date range are kept; everything that only
 * makes sense for one property (page/query filters, indexing scope, a reason or URL drill-down)
 * is dropped.
 */
export function switchHref(target: number, pathname: string, search: string): string {
  if (/^\/properties\/[^/]+\/indexing(\/|$)/.test(pathname)) return `/properties/${target}/indexing`;
  return `/properties/${target}${periodSearch(periodFromSearch(search))}`;
}
