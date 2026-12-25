"use client";

import {
  ChevronDown,
  Download,
  ExternalLink,
  File,
  FileText,
  FolderOpen,
  Home,
  Lightbulb,
  Network,
  Search,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getContent, getPageQueries, type PeriodParams } from "@/lib/api";
import {
  CONTENT_MODES,
  MODE_LABEL,
  barWidths,
  pageType,
  patternSentence,
  positionChange,
  shortUrl,
  signedInt,
  signedPct,
  signedPp,
  stateLabel,
  type ContentMode,
  type ContentRow,
  type ContentSummary,
  type PageQueries,
  type PageType,
} from "@/lib/content";
import { formatInt, formatPct, formatPosition } from "@/lib/format";
import type { KeyFilters } from "@/lib/types";
import { Card } from "../ui";

const TYPE_ICON: Record<PageType, typeof File> = {
  home: Home,
  blog: FileText,
  product: ShoppingCart,
  category: FolderOpen,
  app: Download,
  page: File,
};

function errorText(err: unknown): string {
  const e = err as {
    response?: { data?: { message?: string | string[] } };
    message?: string;
  };
  const m = e.response?.data?.message ?? e.message ?? "Request failed";
  return Array.isArray(m) ? m.join(", ") : m;
}

function Change({ row }: { row: ContentRow }) {
  if (!row.delta)
    return <span className="text-xs text-muted">no comparison</span>;
  const d = row.delta.clicks;
  const tone = d > 0 ? "text-success" : d < 0 ? "text-danger" : "text-muted";
  const Icon = d > 0 ? TrendingUp : d < 0 ? TrendingDown : null;
  return (
    <span
      className={`tabular inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium ${tone}`}
    >
      {Icon && <Icon className="h-3.5 w-3.5" aria-hidden />}
      <span>{signedInt(d)}</span>
      <span className="font-normal">
        (
        {row.delta.clicks_pct === null
          ? row.state === "new"
            ? "new"
            : "—"
          : signedPct(row.delta.clicks_pct)}
        )
      </span>
      <span className="sr-only">
        {d > 0 ? "clicks up" : d < 0 ? "clicks down" : "no click change"}
      </span>
    </span>
  );
}

function Bars({ row }: { row: ContentRow }) {
  const w = barWidths(row.current.clicks, row.previous?.clicks ?? null);
  return (
    <svg
      viewBox="0 0 64 14"
      className="hidden h-3.5 w-16 shrink-0 sm:block"
      aria-hidden
      focusable="false"
    >
      <rect
        x="0"
        y="1"
        width={Math.max(1, w.prev * 64)}
        height="5"
        rx="1"
        fill="var(--chart-secondary)"
        opacity={row.previous ? 1 : 0}
      />
      <rect
        x="0"
        y="8"
        width={Math.max(1, w.cur * 64)}
        height="5"
        rx="1"
        fill="var(--primary)"
      />
    </svg>
  );
}

function Metric({
  label,
  cur,
  prev,
  change,
}: {
  label: string;
  cur: string;
  prev: string | null;
  change: string;
}) {
  return (
    <div className="min-w-0 rounded-lg bg-surface-muted px-3 py-2">
      <div className="text-xs text-muted">{label}</div>
      <div className="tabular text-sm font-medium">{cur}</div>
      <div className="tabular text-xs text-muted">
        {prev === null ? "no previous data" : `prev ${prev} · ${change}`}
      </div>
    </div>
  );
}

function Details({
  row,
  queries,
  onQueries,
  onLinks,
}: {
  row: ContentRow;
  queries: { data?: PageQueries; error?: string } | undefined;
  onQueries: (url: string) => void;
  onLinks: (url: string) => void;
}) {
  const p = row.previous;
  const d = row.delta;
  return (
    <div className="space-y-3 border-t border-border bg-surface px-4 py-3 text-sm">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Metric
          label="Clicks"
          cur={formatInt(row.current.clicks)}
          prev={p ? formatInt(p.clicks) : null}
          change={
            d ? `${signedInt(d.clicks)} (${signedPct(d.clicks_pct)})` : ""
          }
        />
        <Metric
          label="Impressions"
          cur={formatInt(row.current.impressions)}
          prev={p ? formatInt(p.impressions) : null}
          change={
            d
              ? `${signedInt(d.impressions)} (${signedPct(d.impressions_pct)})`
              : ""
          }
        />
        <Metric
          label="CTR"
          cur={formatPct(row.current.ctr)}
          prev={p ? formatPct(p.ctr) : null}
          change={d ? signedPp(d.ctr_pp) : ""}
        />
        <Metric
          label="Avg. position (lower is better)"
          cur={formatPosition(row.current.position)}
          prev={p ? formatPosition(p.position) : null}
          change={d ? positionChange(d.position) : ""}
        />
      </div>
      <p className="text-muted">{patternSentence(row)}</p>
      {row.opportunity && (
        <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
          About {formatInt(row.opportunity.est_upside)} more clicks if CTR
          returned to the previous {p ? formatPct(p.ctr) : ""}: an estimate from
          impressions, not a guaranteed gain.
          {row.opportunity.low_volume &&
            " Low volume: few impressions, so the CTR change may be noise."}
        </p>
      )}
      <div>
        <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">
          Queries with the largest click change
        </h3>
        {!queries || (!queries.data && !queries.error) ? (
          <div className="py-2 text-xs text-muted" role="status">
            Loading queries from Search Console…
          </div>
        ) : queries.error ? (
          <div className="py-2 text-xs text-danger">{queries.error}</div>
        ) : queries.data!.queries.length === 0 ? (
          <div className="py-2 text-xs text-muted">
            Search Console returned no query for this page (all anonymised or no
            impressions).
          </div>
        ) : (
          <>
            <table className="w-full table-fixed text-xs">
              <thead>
                <tr className="text-left text-muted">
                  <th scope="col" className="py-1 font-medium">
                    Query
                  </th>
                  <th scope="col" className="w-16 py-1 text-right font-medium">
                    Clicks
                  </th>
                  <th scope="col" className="w-16 py-1 text-right font-medium">
                    Prev
                  </th>
                  <th scope="col" className="w-16 py-1 text-right font-medium">
                    Change
                  </th>
                </tr>
              </thead>
              <tbody>
                {queries.data!.queries.map((q) => (
                  <tr key={q.query} className="border-t border-border">
                    <td className="truncate py-1" title={q.query}>
                      {q.query}
                    </td>
                    <td className="tabular py-1 text-right">
                      {formatInt(q.current.clicks)}
                    </td>
                    <td className="tabular py-1 text-right">
                      {q.previous ? formatInt(q.previous.clicks) : "—"}
                    </td>
                    <td
                      className={`tabular py-1 text-right ${q.delta_clicks && q.delta_clicks > 0 ? "text-success" : q.delta_clicks && q.delta_clicks < 0 ? "text-danger" : ""}`}
                    >
                      {signedInt(q.delta_clicks)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {queries.data!.query_coverage.partial && (
              <p className="mt-1 text-xs text-warning">
                {queries.data!.query_coverage.note}
              </p>
            )}
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        <a
          href={row.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 hover:border-primary hover:text-primary"
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden /> Open page
        </a>
        <button
          type="button"
          onClick={() => onQueries(row.url)}
          className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 hover:border-primary hover:text-primary"
        >
          <Search className="h-3.5 w-3.5" aria-hidden /> Filter the property to
          this page
        </button>
        <button
          type="button"
          onClick={() => onLinks(row.url)}
          className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 hover:border-primary hover:text-primary"
        >
          <Network className="h-3.5 w-3.5" aria-hidden /> Internal links
        </button>
      </div>
    </div>
  );
}

/**
 * "Your content" (MISS-0220): top / gaining / losing / opportunity pages for the active
 * property, period and filters. One request on load; queries are fetched only when a row is
 * expanded.
 */
export function ContentPerformance({
  id,
  params,
  filters,
  onViewAll,
  onQueries,
  onLinks,
}: {
  id: number;
  params: PeriodParams;
  filters: KeyFilters;
  onViewAll: (mode: ContentMode) => void;
  onQueries: (url: string) => void;
  onLinks: (url: string) => void;
}) {
  const key = JSON.stringify([id, params, filters]);
  // every answer is tagged with the inputs it was asked for: after a property, period or
  // filter switch an older answer (or open row) is simply not the current one
  const [result, setResult] = useState<{
    key: string;
    data?: ContentSummary;
    error?: string;
  } | null>(null);
  const current = result?.key === key ? result : null;
  const data = current?.data ?? null;
  const error = current?.error ?? null;
  const [mode, setMode] = useState<ContentMode>("top");
  const [openRow, setOpenRow] = useState<{ key: string; url: string } | null>(
    null,
  );
  const open = openRow?.key === key ? openRow.url : null;
  const [queryState, setQueryState] = useState<{
    key: string;
    byUrl: Record<string, { data?: PageQueries; error?: string }>;
  }>({ key, byUrl: {} });
  const queries = useMemo(
    () => (queryState.key === key ? queryState.byUrl : {}),
    [queryState, key],
  );
  const tabs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    let live = true;
    getContent(id, params, filters)
      .then((next) => {
        if (live) setResult({ key, data: next as ContentSummary });
      })
      .catch((err) => {
        if (live) setResult({ key, error: errorText(err) });
      });
    return () => {
      live = false;
    };
    // key carries id, params and filters by value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const setQuery = useCallback(
    (forKey: string, url: string, v: { data?: PageQueries; error?: string }) =>
      setQueryState((q) =>
        q.key === forKey
          ? { key: forKey, byUrl: { ...q.byUrl, [url]: v } }
          : q.key !== key
            ? { key: forKey, byUrl: { [url]: v } }
            : q,
      ),
    [key],
  );

  const toggle = useCallback(
    (url: string, forceOpen = false) => {
      const closing = open === url && !forceOpen;
      setOpenRow(closing ? null : { key, url });
      // a failed load is asked again the next time the row opens
      if (closing || (queries[url] && !queries[url].error)) return;
      const forKey = key;
      setQuery(forKey, url, {});
      getPageQueries(id, params, url)
        .then((res) => setQuery(forKey, url, { data: res }))
        .catch((err) => setQuery(forKey, url, { error: errorText(err) }));
    },
    [id, params, key, open, queries, setQuery],
  );

  const onTabKey = (e: React.KeyboardEvent, m: ContentMode) => {
    const i = CONTENT_MODES.indexOf(m);
    let next: ContentMode | null = null;
    if (e.key === "ArrowRight")
      next = CONTENT_MODES[(i + 1) % CONTENT_MODES.length];
    else if (e.key === "ArrowLeft")
      next =
        CONTENT_MODES[(i - 1 + CONTENT_MODES.length) % CONTENT_MODES.length];
    else if (e.key === "Home") next = CONTENT_MODES[0];
    else if (e.key === "End") next = CONTENT_MODES[CONTENT_MODES.length - 1];
    if (!next) return;
    e.preventDefault();
    setMode(next);
    tabs.current[next]?.focus();
  };

  const list = data?.lists?.[mode];
  const rows = list?.rows ?? [];
  const cmp = data?.comparison;

  const empty: Record<ContentMode, string> = {
    top: "No page has impressions in this period.",
    gaining:
      cmp && !cmp.complete
        ? "Changes are hidden: the comparison period is not complete."
        : "No page gained clicks.",
    losing:
      cmp && !cmp.complete
        ? "Changes are hidden: the comparison period is not complete."
        : "No page lost clicks.",
    opportunities:
      cmp && !cmp.complete
        ? "Opportunities need a complete comparison period."
        : "No page matches the opportunity thresholds.",
  };

  return (
    <Card className="mt-6 min-w-0">
      <div className="flex flex-wrap items-start gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 id="content-perf-title" className="font-medium">
            Your content
          </h2>
          {data && (
            <p className="text-xs text-muted">
              {data.period.start} → {data.period.end}{" "}
              <span aria-hidden>vs</span>
              <span className="sr-only">compared with</span>{" "}
              {data.previousPeriod.start} → {data.previousPeriod.end}
            </p>
          )}
        </div>
        {data?.highlights && (data.highlights.gain || data.highlights.loss) && (
          <div className="ml-auto flex flex-wrap gap-2 text-xs">
            {data.highlights.gain && (
              <button
                type="button"
                onClick={() => {
                  setMode("gaining");
                  toggle(data.highlights!.gain!.url, true);
                }}
                className="inline-flex max-w-[16rem] items-center gap-1 rounded-full bg-success-soft px-2.5 py-1 text-success"
                title={data.highlights.gain.url}
              >
                <TrendingUp className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="truncate">
                  Biggest gain:{" "}
                  {data.highlights.gain.title ??
                    shortUrl(data.highlights.gain.url)}
                </span>
                <span className="tabular shrink-0 font-medium">
                  {signedInt(data.highlights.gain.delta?.clicks)}
                </span>
              </button>
            )}
            {data.highlights.loss && (
              <button
                type="button"
                onClick={() => {
                  setMode("losing");
                  toggle(data.highlights!.loss!.url, true);
                }}
                className="inline-flex max-w-[16rem] items-center gap-1 rounded-full bg-danger-soft px-2.5 py-1 text-danger"
                title={data.highlights.loss.url}
              >
                <TrendingDown className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="truncate">
                  Biggest loss:{" "}
                  {data.highlights.loss.title ??
                    shortUrl(data.highlights.loss.url)}
                </span>
                <span className="tabular shrink-0 font-medium">
                  {signedInt(data.highlights.loss.delta?.clicks)}
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {error ? (
        <div className="px-4 py-6 text-sm text-danger">{error}</div>
      ) : !data ? (
        <div className="px-4 py-6 text-sm text-muted" role="status">
          Loading pages…
        </div>
      ) : data.unavailable ? (
        <div className="px-4 py-6 text-sm text-muted">
          {data.unavailable.message}
        </div>
      ) : (
        <>
          {cmp && !cmp.complete && cmp.message && (
            <div
              className="border-b border-border bg-warning-soft px-4 py-2 text-xs text-warning"
              role="note"
            >
              {cmp.message}
            </div>
          )}
          <div
            role="tablist"
            aria-label="Content lists"
            className="flex gap-1 overflow-x-auto border-b border-border px-2"
          >
            {CONTENT_MODES.map((m) => {
              const active = m === mode;
              const total = data.lists?.[m].total ?? 0;
              return (
                <button
                  key={m}
                  ref={(el) => {
                    tabs.current[m] = el;
                  }}
                  role="tab"
                  id={`content-tab-${m}`}
                  aria-selected={active}
                  aria-controls="content-panel"
                  tabIndex={active ? 0 : -1}
                  onClick={() => setMode(m)}
                  onKeyDown={(e) => onTabKey(e, m)}
                  className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm ${active ? "border-primary font-medium text-foreground" : "border-transparent text-muted hover:text-foreground"}`}
                >
                  {m === "opportunities" && (
                    <Lightbulb
                      className="mr-1 inline h-3.5 w-3.5"
                      aria-hidden
                    />
                  )}
                  {MODE_LABEL[m]}
                  <span className="tabular ml-1 text-xs text-muted">
                    {formatInt(total)}
                  </span>
                </button>
              );
            })}
          </div>
          <div
            id="content-panel"
            role="tabpanel"
            aria-labelledby={`content-tab-${mode}`}
          >
            {mode === "opportunities" && (
              <p className="border-b border-border px-4 py-2 text-xs text-muted">
                Pages with ≥ {formatInt(data.thresholds.min_impressions)}{" "}
                impressions whose CTR fell by ≥{" "}
                {data.thresholds.min_ctr_drop_pp} pp and ≥{" "}
                {Math.round(data.thresholds.min_ctr_drop_rel * 100)}% while the
                average position moved ≤ {data.thresholds.max_position_change}.
                Fewer than {formatInt(data.thresholds.low_volume_impressions)}{" "}
                impressions is marked low volume. Upside is an estimate, not
                guaranteed clicks.
              </p>
            )}
            {rows.length === 0 ? (
              <div className="px-4 py-6 text-center text-sm text-muted">
                {empty[mode]}
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {rows.map((row) => {
                  const Icon = TYPE_ICON[pageType(row.url)];
                  const expanded = open === row.url;
                  const panelId = `content-row-${mode}-${encodeURIComponent(row.url)}`;
                  return (
                    <li key={row.url}>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={panelId}
                        onClick={() => toggle(row.url)}
                        className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-muted focus-visible:bg-surface-muted"
                      >
                        <span
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary"
                          aria-hidden
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className="block truncate text-sm font-medium"
                            title={row.title ?? row.url}
                          >
                            {row.title ?? shortUrl(row.url)}
                          </span>
                          <span
                            className="block truncate text-xs text-muted"
                            title={row.url}
                          >
                            {row.title
                              ? shortUrl(row.url)
                              : "Title not crawled yet"}
                            {row.state !== "changed" && (
                              <span className="ml-2 rounded bg-surface-muted px-1">
                                {stateLabel(row)}
                              </span>
                            )}
                            {row.opportunity?.low_volume && (
                              <span className="ml-2 rounded bg-warning-soft px-1 text-warning">
                                Low volume
                              </span>
                            )}
                          </span>
                        </span>
                        <Bars row={row} />
                        <span className="flex shrink-0 flex-col items-end">
                          <span className="tabular text-sm font-medium">
                            {formatInt(row.current.clicks)}
                            <span className="sr-only"> clicks</span>
                          </span>
                          {mode === "opportunities" && row.opportunity ? (
                            <span className="tabular whitespace-nowrap text-xs text-warning">
                              CTR {signedPp(row.delta?.ctr_pp)} · ~
                              {formatInt(row.opportunity.est_upside)} est.
                            </span>
                          ) : (
                            <Change row={row} />
                          )}
                        </span>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-muted transition-transform ${expanded ? "rotate-180" : ""}`}
                          aria-hidden
                        />
                      </button>
                      {expanded && (
                        <div id={panelId}>
                          <Details
                            row={row}
                            queries={queries[row.url]}
                            onQueries={onQueries}
                            onLinks={onLinks}
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {list && list.total > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border px-4 py-2 text-xs text-muted">
                <span>
                  {Math.min(rows.length, list.total)} of {formatInt(list.total)}{" "}
                  pages
                  {data.totals &&
                    ` · ${formatInt(data.totals.current_clicks)} clicks on all pages`}
                </span>
                <button
                  type="button"
                  onClick={() => onViewAll(mode)}
                  className="font-medium text-primary hover:underline"
                >
                  View all {MODE_LABEL[mode].toLowerCase()}
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
