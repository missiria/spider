/**
 * Content performance widget (MISS-0220): types of GET /properties/:id/content and the pure
 * helpers the widget and the "View all" table share.
 */
import type { ExportTable } from "./exportTable";
import { formatInt } from "./format";
import type { Period } from "./types";

export type ContentMode = "top" | "gaining" | "losing" | "opportunities";
export const CONTENT_MODES: ContentMode[] = [
  "top",
  "gaining",
  "losing",
  "opportunities",
];
export const MODE_LABEL: Record<ContentMode, string> = {
  top: "Top",
  gaining: "Gaining",
  losing: "Losing",
  opportunities: "Opportunities",
};

export interface PageMetrics {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export type RowState =
  "new" | "lost" | "unchanged" | "zero" | "changed" | "no_history";

export interface ContentRow {
  url: string;
  title: string | null;
  state: RowState;
  current: PageMetrics;
  previous: PageMetrics | null;
  delta: {
    clicks: number;
    clicks_pct: number | null;
    impressions: number;
    impressions_pct: number | null;
    ctr_pp: number;
    position: number | null;
  } | null;
  opportunity?: { est_upside: number; low_volume: boolean };
}

export interface ContentThresholds {
  min_impressions: number;
  min_ctr_drop_pp: number;
  min_ctr_drop_rel: number;
  max_position_change: number;
  low_volume_impressions: number;
}

export interface ContentComparison {
  complete: boolean;
  expected_days: number;
  current_days: number;
  previous_days: number;
  reason: "missing_previous" | "missing_current" | "unreliable_sync" | null;
  message: string | null;
}

interface ContentBase {
  period: Period;
  previousPeriod: Period;
  comparison: ContentComparison;
  thresholds: ContentThresholds;
  unavailable?: { reason: "cross_dimension"; message: string };
  filters?: { include?: string; exclude?: string } | null;
  totals?: {
    current_clicks: number;
    previous_clicks: number | null;
    urls: number;
  };
}

export interface ContentSummary extends ContentBase {
  mode: "summary";
  lists?: Record<ContentMode, { rows: ContentRow[]; total: number }>;
  highlights?: { gain: ContentRow | null; loss: ContentRow | null };
}

export interface ContentList extends ContentBase {
  mode: ContentMode;
  rows?: ContentRow[];
  total?: number;
}

export interface QueryRow {
  query: string;
  current: PageMetrics;
  previous: PageMetrics | null;
  delta_clicks: number | null;
}

export interface PageQueries {
  url: string;
  period: Period;
  previousPeriod: Period;
  comparison: ContentComparison;
  queries: QueryRow[];
  query_coverage: {
    current: number | null;
    previous: number | null;
    partial: boolean;
    note: string | null;
  };
}

/** "https://www.x.com/blog/post/?a=1" → "/blog/post/?a=1" (whole URL when it cannot be parsed). */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || "/";
  } catch {
    return url;
  }
}

export type PageType =
  "home" | "blog" | "product" | "category" | "app" | "page";

/** Page-type guess from the path, used for the fallback icon (no remote image is fetched). */
export function pageType(url: string): PageType {
  const path = shortUrl(url).toLowerCase().split("?")[0];
  const segs = path.split("/").filter(Boolean);
  if (
    segs.length === 0 ||
    (segs.length === 1 && /^[a-z]{2}(-[a-z]{2})?$/.test(segs[0]))
  )
    return "home";
  if (
    /(^|\/)(blog|news|actualites|noticias|article|articles|guide|guides|insights)(\/|$)/.test(
      path,
    )
  )
    return "blog";
  if (
    /(^|\/)(product|products|produit|producto|shop|tienda|boutique|pricing|tarifs|precios|plan|plans)(\/|$)|tarif|pricing|precio/.test(
      path,
    )
  )
    return "product";
  if (/(^|\/)(category|categorie|categoria|tag|collections?)(\/|$)/.test(path))
    return "category";
  if (/(^|\/)(app|apps|download|downloads|player)(\/|$)/.test(path))
    return "app";
  return "page";
}

/** Signed integer: "+105", "−437", "0". Uses a true minus sign. */
export function signedInt(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const r = Math.round(n);
  if (r === 0) return "0";
  return `${r > 0 ? "+" : "−"}${formatInt(Math.abs(r))}`;
}

/** Signed percentage of a ratio change; "<1%" for tiny non-zero moves so a dip never reads as 0. */
export function signedPct(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || Number.isNaN(ratio)) return "—";
  const p = ratio * 100;
  if (p === 0) return "0%";
  const abs = Math.abs(p);
  const sign = p > 0 ? "+" : "−";
  if (abs < 1) return `${sign}<1%`;
  return `${sign}${Math.round(abs)}%`;
}

export function signedPp(pp: number | null | undefined): string {
  if (pp === null || pp === undefined || Number.isNaN(pp)) return "—";
  if (Math.abs(pp) < 0.05) return "0 pp";
  return `${pp > 0 ? "+" : "−"}${Math.abs(pp).toFixed(1)} pp`;
}

/** Plain words for a row's state; colour is never the only cue. */
export function stateLabel(row: ContentRow): string {
  switch (row.state) {
    case "new":
      return "New";
    case "lost":
      return "No impressions now";
    case "zero":
      return "No clicks in either period";
    case "unchanged":
      return "Unchanged";
    case "no_history":
      return "No comparison";
    default:
      return row.delta && row.delta.clicks > 0 ? "Up" : "Down";
  }
}

const describeMove = (pct: number | null, what: string) => {
  if (pct === null) return null;
  if (Math.abs(pct) < 0.05) return `${what} held (${signedPct(pct)})`;
  return `${what} ${pct > 0 ? "rose" : "fell"} ${signedPct(pct).replace(/^[+−]/, "")}`;
};

/**
 * Neutral description of what changed, built from the numbers only. It never states a
 * cause: Search Console data shows the pattern, not why it happened.
 */
export function patternSentence(row: ContentRow): string {
  if (!row.delta || !row.previous)
    return "No complete comparison period, so no change is described.";
  if (row.state === "new")
    return "The page had no impressions in the previous period.";
  if (row.state === "lost")
    return "The page had no impressions in this period.";
  if (row.state === "zero")
    return "The page got impressions but no clicks in either period.";
  const parts: string[] = [];
  const impr = describeMove(row.delta.impressions_pct, "Impressions");
  if (impr) parts.push(impr);
  if (Math.abs(row.delta.ctr_pp) >= 0.1)
    parts.push(
      `CTR ${row.delta.ctr_pp > 0 ? "rose" : "fell"} ${Math.abs(row.delta.ctr_pp).toFixed(1)} pp`,
    );
  else parts.push("CTR stayed about the same");
  const pos = row.delta.position;
  if (pos !== null) {
    if (Math.abs(pos) < 0.5) parts.push("average position was stable");
    else
      parts.push(
        `average position ${pos < 0 ? "improved" : "worsened"} by ${Math.abs(pos).toFixed(1)}`,
      );
  }
  const sentence = parts.join(", ");
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}. This describes the data, not its cause.`;
}

/** Position change in words: lower is better. */
export function positionChange(delta: number | null): string {
  if (delta === null) return "—";
  if (Math.abs(delta) < 0.05) return "same";
  return `${Math.abs(delta).toFixed(1)} ${delta < 0 ? "better" : "worse"}`;
}

/** Regex matching exactly one URL, for the page include filter. */
export function exactUrlRegex(url: string): string {
  return `^${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;
}

/** Bar widths for the compact previous-vs-current graphic (0..1 of the larger value). */
export function barWidths(
  cur: number,
  prev: number | null,
): { cur: number; prev: number } {
  const max = Math.max(cur, prev ?? 0);
  if (max <= 0) return { cur: 0, prev: 0 };
  return { cur: cur / max, prev: (prev ?? 0) / max };
}

/** Copy / CSV model of a "View all" list, with the change columns. */
export function contentTable(
  mode: ContentMode,
  rows: ContentRow[],
  period: Period,
  prev: Period,
): ExportTable {
  return {
    section: "property",
    title: `${MODE_LABEL[mode]} pages · ${period.start} → ${period.end} vs ${prev.start} → ${prev.end}`,
    note: null,
    columns: [
      { label: "Page", kind: "text" },
      { label: "Title", kind: "text" },
      { label: "State", kind: "text" },
      { label: "Clicks", kind: "int" },
      { label: "Previous clicks", kind: "int" },
      { label: "Click change", kind: "int" },
      { label: "Click change %", kind: "delta" },
      { label: "Impressions", kind: "int" },
      { label: "Previous impressions", kind: "int" },
      { label: "CTR", kind: "pct" },
      { label: "CTR change (pp)", kind: "text" },
      { label: "Position", kind: "pos" },
      { label: "Position change", kind: "text" },
      { label: "Estimated upside (clicks, not guaranteed)", kind: "int" },
    ],
    rows: rows.map((r) => [
      r.url,
      r.title,
      stateLabel(r),
      r.current.clicks,
      r.previous?.clicks ?? null,
      r.delta?.clicks ?? null,
      r.delta?.clicks_pct ?? null,
      r.current.impressions,
      r.previous?.impressions ?? null,
      r.current.ctr,
      r.delta ? r.delta.ctr_pp.toFixed(2) : null,
      r.current.position,
      r.delta?.position === null || r.delta?.position === undefined
        ? null
        : r.delta.position.toFixed(2),
      r.opportunity?.est_upside ?? null,
    ]),
  };
}

/** CSV text of an export table (RFC 4180 quoting). */
export function toCsv(table: Pick<ExportTable, "columns" | "rows">): string {
  const cell = (v: unknown) => {
    const s =
      v === null || v === undefined
        ? ""
        : typeof v === "object"
          ? String((v as { v: unknown }).v ?? "")
          : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [
    table.columns.map((c) => cell(c.label)).join(","),
    ...table.rows.map((r) => r.map(cell).join(",")),
  ].join("\r\n");
}
