"use client";

import { PropertyTransferButton } from "@/components/TransferDialog";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "react-toastify";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ExternalLink,
  Search,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { IndexingButton } from "@/components/indexing/IndexingButton";
import { CountryMap } from "@/components/CountryMap";
import { TablePagination } from "@/components/TablePagination";
import { ExportMenu, type ExportMenuItem } from "@/components/ExportMenu";
import { copyText, toTsv, topRowsTable } from "@/lib/exportTable";
import { PeriodPicker } from "@/components/PeriodPicker";
import { SavedViews } from "@/components/SavedViews";
import { PropertySwitcher } from "@/components/PropertySwitcher";
import { periodFromSearch, periodSearch } from "@/lib/propertySwitch";
import {
  Button,
  Card,
  ErrorBox,
  KpiCard,
  Spinner,
  StatusChip,
} from "@/components/ui";
import {
  checkProperty,
  errorMessage,
  getProperty,
  propertyExportUrl,
  type PropertyExportSection,
  getSettings,
  resyncProperty,
} from "@/lib/api";
import {
  formatDate,
  formatDateTime,
  formatInt,
  formatPct,
  formatPosition,
  shortDate,
} from "@/lib/format";
import { appearanceName, countryName, deviceName } from "@/lib/countries";
import {
  DEFAULT_PERIOD,
  periodFromConfig,
  periodParams,
  type PeriodSelection,
} from "@/lib/period";
import {
  applyTopState,
  DEFAULT_TOP_STATE,
  toggleTopSort,
  type TopSortKey,
  type TopTableState,
} from "@/lib/topTable";
import { DEFAULT_PAGE_SIZE, paginate, type PageSize } from "@/lib/pagination";
import type {
  Dimension,
  DimensionBreakdown,
  KeyFilters,
  PropertyDetail,
  TopRow,
} from "@/lib/types";

function hostOf(siteUrl: string): string {
  return siteUrl
    .replace(/^https?:\/\//, "")
    .replace(/^sc-domain:/, "")
    .replace(/\/+$/, "");
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || "/";
  } catch {
    return url;
  }
}

import { LinkMap } from "@/components/links/LinkMap";
import { ContentPerformance } from "@/components/content/ContentPerformance";
import { ContentTable } from "@/components/content/ContentTable";
import { exactUrlRegex, type ContentMode } from "@/lib/content";
import { filtersFromConfig, splitKeys, toggleKey } from "@/lib/filters";

function googleSiteSearch(host: string, keyword: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(`site:${host} "${keyword}"`)}`;
}

const TOP_COLUMNS: {
  key: TopSortKey;
  label: (
    kind: "page" | "query" | "country" | "device" | "search_appearance",
  ) => string;
  align: "left" | "right";
  title?: string;
}[] = [
  {
    key: "key_text",
    label: (k) =>
      ({
        page: "Page",
        query: "Query",
        country: "Country",
        device: "Device",
        search_appearance: "Search appearance",
      })[k],
    align: "left",
  },
  { key: "clicks", label: () => "Clicks", align: "right" },
  { key: "impressions", label: () => "Impr.", align: "right" },
  { key: "ctr", label: () => "CTR", align: "right" },
  {
    key: "position",
    label: () => "Pos.",
    align: "right",
    title: "Average position (lower is better)",
  },
];

type Kind = "page" | "query" | "country" | "device" | "search_appearance";

/** API export section of each property table (MISS-0171). */
const SECTION_OF: Record<Kind, PropertyExportSection> = {
  page: "pages",
  query: "queries",
  country: "countries",
  device: "devices",
  search_appearance: "search_appearance",
};

function labelFor(kind: Kind, key: string): string {
  if (kind === "page") return pathOf(key);
  if (kind === "country") return `${countryName(key)} (${key.toUpperCase()})`;
  if (kind === "device") return deviceName(key);
  if (kind === "search_appearance") return appearanceName(key);
  return key;
}

function toRows(b: DimensionBreakdown | undefined): TopRow[] {
  return (b?.rows ?? []).map((r) => ({
    id: r.key,
    key_text: r.key,
    clicks: r.clicks,
    impressions: r.impressions,
    ctr: r.ctr,
    position: r.position,
  }));
}

function CoverageNote({
  b,
  kind,
}: {
  b: DimensionBreakdown | undefined;
  kind: Kind;
}) {
  if (b?.unavailable)
    return (
      <span className="text-xs text-warning">{b.unavailable.message}</span>
    );
  if (!b || !b.stored)
    return (
      <span className="text-xs text-muted">
        No stored rows for this period yet. Run a sync.
      </span>
    );
  const cov = b.coverage.clicks;
  return (
    <span className="text-xs text-muted">
      {b.days} day{b.days === 1 ? "" : "s"} stored ({b.stored.start} →{" "}
      {b.stored.end})
      {cov !== null && kind === "query" && (
        <>
          {" "}
          · query rows explain {Math.round(cov * 100)}% of clicks; Google hides
          low-volume queries
        </>
      )}
      {cov !== null && kind === "search_appearance" && (
        <>
          {" "}
          · {Math.round(cov * 100)}% of clicks came from results with a special
          appearance (plain blue links are not listed)
        </>
      )}
      {cov !== null &&
        kind !== "query" &&
        kind !== "search_appearance" &&
        cov < 0.98 && <> · rows explain {Math.round(cov * 100)}% of clicks</>}
    </span>
  );
}

function RegexFilters({
  value,
  onApply,
}: {
  value: { include?: string; exclude?: string };
  onApply: (v: { include?: string; exclude?: string }) => void;
}) {
  const [inc, setInc] = useState(value.include ?? "");
  const [exc, setExc] = useState(value.exclude ?? "");
  useEffect(() => {
    setInc(value.include ?? "");
    setExc(value.exclude ?? "");
  }, [value.include, value.exclude]);
  const dirty = inc !== (value.include ?? "") || exc !== (value.exclude ?? "");
  return (
    <form
      className="flex flex-wrap items-center gap-2 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        onApply({
          include: inc.trim() || undefined,
          exclude: exc.trim() || undefined,
        });
      }}
      aria-label="Regex filters"
    >
      <input
        value={inc}
        onChange={(e) => setInc(e.target.value)}
        placeholder="Include regex, e.g. ^iptv (test|essai)"
        aria-label="Include regex"
        className="w-56 rounded-md border border-border px-2 py-1.5 font-mono text-xs outline-none focus:border-primary"
      />
      <input
        value={exc}
        onChange={(e) => setExc(e.target.value)}
        placeholder="Exclude regex"
        aria-label="Exclude regex"
        className="w-40 rounded-md border border-border px-2 py-1.5 font-mono text-xs outline-none focus:border-primary"
      />
      <button
        type="submit"
        disabled={!dirty}
        className="rounded-md border border-border px-2 py-1 text-xs hover:bg-surface-muted disabled:opacity-50"
      >
        Apply
      </button>
      {(value.include || value.exclude) && (
        <button
          type="button"
          onClick={() => onApply({})}
          className="text-xs text-primary hover:underline"
        >
          Clear regex
        </button>
      )}
    </form>
  );
}

const PAGINATION_NOUN: Record<Kind, string> = {
  page: "Top pages",
  query: "Top queries",
  country: "Countries",
  device: "Devices",
  search_appearance: "Search appearance",
};

function TopTable({
  title,
  breakdown,
  kind,
  host,
  regex,
  onRegex,
  incomplete,
  selected,
  onSelect,
  exportFor,
  visualization,
  explore,
}: {
  title: string;
  breakdown: DimensionBreakdown | undefined;
  kind: Kind;
  host: string;
  /** property + the page's period and filters: drives the CSV / PDF links (MISS-0171) */
  exportFor?: {
    propertyId: number;
    query: Record<string, string | number | undefined>;
  };
  regex?: { include?: string; exclude?: string };
  onRegex?: (v: { include?: string; exclude?: string }) => void;
  incomplete?: boolean;
  selected?: string[];
  onSelect?: (key: string) => void;
  visualization?: React.ReactNode;
  explore?: (url: string) => void;
}) {
  const rows = useMemo(() => toRows(breakdown), [breakdown]);
  const [state, setState] = useState<TopTableState>(DEFAULT_TOP_STATE);
  const visible = useMemo(() => applyTopState(rows, state), [rows, state]);
  // GSC-style paging (MISS-0195): 10 rows by default; back to page 1 whenever the list changes
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(DEFAULT_PAGE_SIZE);
  useEffect(() => setPage(1), [state, breakdown]);
  const paged = paginate(visible, page, pageSize);
  const filtered = state.search !== "" || state.minClicks > 0;
  const wide = kind === "page" || kind === "query";
  const noun =
    kind === "page"
      ? "pages"
      : kind === "query"
        ? "queries"
        : kind === "country"
          ? "countries"
          : kind === "device"
            ? "devices"
            : "appearances";
  const [announce, setAnnounce] = useState("");
  const keyLabel = TOP_COLUMNS[0].label(kind);
  const exportItems: ExportMenuItem[] = exportFor
    ? [
        {
          key: "copy",
          group: "Copy",
          kind: "copy",
          label: `Copy ${visible.length} filtered row${visible.length === 1 ? "" : "s"}`,
          onSelect: () => {
            void (async () => {
              // Copy = every row matching search + minimum clicks, in the table's sort order,
              // across all pages (not only the page on screen, MISS-0195)
              const table = topRowsTable(title, keyLabel, visible, (k) =>
                kind === "page" || kind === "query" ? k : labelFor(kind, k),
              );
              const res = await copyText(toTsv(table));
              const message = res.ok
                ? `${keyLabel}: ${visible.length} row${visible.length === 1 ? "" : "s"} copied with headers`
                : `Could not copy the ${noun}. ${res.reason}`;
              setAnnounce(message);
              if (res.ok) toast.success(message);
              else toast.error(message);
            })();
          },
        },
        {
          key: "csv",
          group: "File",
          kind: "csv",
          label: `CSV, all ${rows.length} ${noun}`,
          href: propertyExportUrl(
            exportFor.propertyId,
            "csv",
            SECTION_OF[kind],
            exportFor.query,
          ),
        },
        {
          key: "pdf",
          group: "File",
          kind: "pdf",
          label: "PDF report",
          href: propertyExportUrl(
            exportFor.propertyId,
            "pdf",
            SECTION_OF[kind],
            exportFor.query,
          ),
        },
      ]
    : [];
  const regexBar =
    wide && onRegex ? (
      <div className="border-b border-border px-4 py-2">
        <RegexFilters value={regex ?? {}} onApply={onRegex} />
      </div>
    ) : null;

  return (
    <Card className="min-w-0">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <div>
          <h2 className="font-medium">
            {title}
            {explore && (
              <button
                className="ml-3 rounded-lg bg-primary-soft px-3 py-2 text-sm text-primary"
                onClick={() => explore("")}
              >
                Internal links &amp; funnels
              </button>
            )}
            {incomplete && (
              <span
                className="ml-2 rounded-md bg-warning-soft px-1.5 py-0.5 text-xs font-medium text-warning"
                title="The last sync could not fetch every row for this dimension; totals may be low"
              >
                Incomplete data
              </span>
            )}
          </h2>
          <CoverageNote b={breakdown} kind={kind} />
          {breakdown?.filters && (
            <div className="mt-1 text-xs text-muted">
              Server filter:{" "}
              {breakdown.filters.include && (
                <code className="rounded bg-surface-muted px-1">
                  /{breakdown.filters.include}/
                </code>
              )}
              {breakdown.filters.include &&
                breakdown.filters.exclude &&
                " and not "}
              {breakdown.filters.exclude && (
                <code className="rounded bg-surface-muted px-1">
                  /{breakdown.filters.exclude}/
                </code>
              )}
            </div>
          )}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">
          {exportItems.length > 0 && rows.length > 0 && (
            <ExportMenu items={exportItems} label="Export" />
          )}
          <span className="sr-only" role="status" aria-live="polite">
            {announce}
          </span>
          <label className="relative">
            <Search
              className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <input
              type="search"
              value={state.search}
              onChange={(e) =>
                setState((s) => ({ ...s, search: e.target.value }))
              }
              placeholder={`Filter ${noun}…`}
              aria-label={`Filter ${noun}`}
              className={`${wide ? "w-52" : "w-36"} rounded-md border border-border py-1.5 pl-8 pr-2 outline-none focus:border-primary`}
            />
          </label>
          <select
            value={state.minClicks}
            onChange={(e) =>
              setState((s) => ({ ...s, minClicks: Number(e.target.value) }))
            }
            aria-label="Minimum clicks"
            className="rounded-md border border-border bg-surface px-2 py-1.5 outline-none focus:border-primary"
          >
            <option value={0}>Any clicks</option>
            <option value={1}>≥ 1 click</option>
            <option value={5}>≥ 5 clicks</option>
            <option value={10}>≥ 10 clicks</option>
            <option value={50}>≥ 50 clicks</option>
          </select>
          <span className="text-xs text-muted">
            {visible.length} of {rows.length}
            {filtered && (
              <button
                type="button"
                onClick={() =>
                  setState((s) => ({
                    ...DEFAULT_TOP_STATE,
                    sortKey: s.sortKey,
                    sortDir: s.sortDir,
                  }))
                }
                className="ml-2 text-primary hover:underline"
              >
                Clear
              </button>
            )}
          </span>
        </div>
      </div>
      {regexBar}
      {visualization}
      {rows.length === 0 ? (
        <div className="px-4 py-8 text-center text-sm text-muted">
          {breakdown?.filters
            ? "No row matches the regex filter."
            : "No rows yet."}
        </div>
      ) : (
        <>
          <div className="relative overflow-x-auto">
            <table className={`w-full text-sm ${wide ? "table-fixed" : ""}`}>
              {wide && (
                <colgroup>
                  <col />
                  <col className="w-24" />
                  <col className="w-24" />
                  <col className="w-20" />
                  <col className="w-16" />
                  <col className="w-36" />
                </colgroup>
              )}
              <thead>
                <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                  {TOP_COLUMNS.map((col) => {
                    const active = state.sortKey === col.key;
                    const Icon = active
                      ? state.sortDir === "asc"
                        ? ArrowUp
                        : ArrowDown
                      : ArrowUpDown;
                    return (
                      <th
                        key={col.key}
                        scope="col"
                        className={`px-4 py-2 font-medium ${col.align === "right" ? "text-right" : "text-left"}`}
                        aria-sort={
                          active
                            ? state.sortDir === "asc"
                              ? "ascending"
                              : "descending"
                            : "none"
                        }
                      >
                        <button
                          type="button"
                          title={col.title}
                          onClick={() =>
                            setState((s) => toggleTopSort(s, col.key))
                          }
                          className={`inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground ${active ? "text-foreground" : ""} ${col.align === "right" ? "flex-row-reverse" : ""}`}
                        >
                          {col.label(kind)}
                          <Icon
                            className={`h-3 w-3 ${active ? "" : "opacity-40"}`}
                            aria-hidden
                          />
                        </button>
                      </th>
                    );
                  })}
                  {wide && (
                    <th className="px-4 py-2 text-right font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 && (
                  <tr>
                    <td
                      colSpan={wide ? 6 : 5}
                      className="px-4 py-8 text-center text-muted"
                    >
                      No row matches these filters.
                    </td>
                  </tr>
                )}
                {paged.rows.map((r) => (
                  <tr
                    key={r.id}
                    className="border-b border-border/60 hover:bg-surface-muted/60"
                  >
                    <td
                      className={`px-4 py-1.5 ${wide ? "break-all" : "whitespace-nowrap"}`}
                      title={r.key_text}
                    >
                      {onSelect ? (
                        <button
                          type="button"
                          onClick={() => onSelect(r.key_text)}
                          aria-pressed={selected?.includes(r.key_text) ?? false}
                          title={`Filter the page to ${labelFor(kind, r.key_text)}`}
                          className={`text-left hover:text-primary ${selected?.includes(r.key_text) ? "font-semibold text-primary" : ""}`}
                        >
                          {labelFor(kind, r.key_text)}
                        </button>
                      ) : (
                        labelFor(kind, r.key_text)
                      )}
                    </td>
                    <td className="tabular whitespace-nowrap px-4 py-1.5 text-right">
                      {formatInt(r.clicks)}
                    </td>
                    <td className="tabular whitespace-nowrap px-4 py-1.5 text-right">
                      {formatInt(r.impressions)}
                    </td>
                    <td className="tabular whitespace-nowrap px-4 py-1.5 text-right">
                      {formatPct(r.ctr)}
                    </td>
                    <td className="tabular whitespace-nowrap px-4 py-1.5 text-right">
                      {formatPosition(r.position)}
                    </td>
                    {wide && (
                      <td className="px-4 py-1.5 text-right">
                        {explore && (
                          <button
                            className="block w-full text-right text-xs text-primary hover:underline"
                            onClick={() => explore(r.key_text)}
                          >
                            Explore links
                          </button>
                        )}
                        {kind === "page" && (
                          <a
                            href={r.key_text}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-primary hover:underline"
                          >
                            View page{" "}
                            <ExternalLink className="h-3 w-3" aria-hidden />
                          </a>
                        )}
                        {kind === "query" && (
                          <a
                            href={googleSiteSearch(host, r.key_text)}
                            target="_blank"
                            rel="noreferrer"
                            title={`site:${host} "${r.key_text}"`}
                            className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-primary hover:underline"
                          >
                            View in Google{" "}
                            <ExternalLink className="h-3 w-3" aria-hidden />
                          </a>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TablePagination
            total={visible.length}
            page={paged.page}
            pageSize={pageSize}
            onPage={setPage}
            onPageSize={(n) => {
              setPageSize(n);
              setPage(1);
            }}
            noun={PAGINATION_NOUN[kind]}
          />
        </>
      )}
    </Card>
  );
}

export default function PropertyPage() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  // one fresh view per property (MISS-0219): a switch never shows the previous property's
  // header, KPIs, chart or tables, and its filters / link map / late responses are dropped
  return <PropertyView key={id} id={id} />;
}

/** Header row shown while loading or on error, so another property can still be picked. */
function PendingHeader({ id }: { id: number }) {
  return (
    <div className="mb-4">
      <PropertySwitcher id={id} />
    </div>
  );
}

function PropertyView({ id }: { id: number }) {
  const search = useSearchParams();
  const [linkView, openLinks] = useState<{
    id: number;
    url: string;
    audit?: boolean;
  } | null>(null);
  // the date range lives in the URL: refresh, Back/Forward and a property switch keep it
  const [period, setPeriod] = useState<PeriodSelection>(() =>
    search ? periodFromSearch(search.toString()) : DEFAULT_PERIOD,
  );
  useEffect(() => {
    const next = `${window.location.pathname}${periodSearch(period)}`;
    if (next !== `${window.location.pathname}${window.location.search}`)
      window.history.replaceState(window.history.state, "", next);
  }, [period]);
  const [filters, setFilters] = useState<KeyFilters>({});
  const params = useMemo(() => periodParams(period), [period]);
  // "View all" of the content widget (MISS-0220) takes the Top pages slot until closed
  const [contentMode, setContentMode] = useState<Exclude<
    ContentMode,
    "top"
  > | null>(null);
  const [data, setData] = useState<PropertyDetail | null>(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // only the latest request may paint: a slow answer for an older period/filter is ignored
  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const next = await getProperty(id, periodParams(period), filters);
      if (mine !== seq.current || next.property.id !== id) return;
      setData(next);
      setError(null);
    } catch (err) {
      if (mine !== seq.current) return;
      const msg = errorMessage(err);
      // a bad regex must not blank the page: keep the last data, surface the message
      if (/regular expression|filter/i.test(msg)) toast.error(msg);
      else setError(msg);
    }
  }, [id, period, filters]);

  useEffect(() => {
    void load();
  }, [load]);
  // unmount (property switch): any answer still in flight is stale
  useEffect(
    () => () => {
      seq.current++;
    },
    [],
  );

  // poll while a sync is running or access is pending
  useEffect(() => {
    if (
      !data ||
      (!data.property.syncing && data.property.status === "connected")
    )
      return;
    const t = setInterval(() => void load(), 5_000);
    return () => clearInterval(t);
  }, [data, load]);

  useEffect(() => {
    getSettings()
      .then((s) => setEmail(s.serviceAccountEmail))
      .catch(() => undefined);
  }, []);

  const check = async () => {
    setBusy(true);
    try {
      const res = await checkProperty(id);
      toast[res.justConnected ? "success" : "info"](
        res.justConnected
          ? "Access confirmed. Backfill started."
          : `Status: ${res.property.status}`,
      );
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const resync = async (kind?: "backfill") => {
    setBusy(true);
    try {
      const res = await resyncProperty(id, kind);
      toast[res.started ? "success" : "info"](
        res.started
          ? `${res.kind} sync started`
          : (res.reason ?? "Not started"),
      );
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <AppShell>
        <PendingHeader id={id} />
        <ErrorBox message={error} />
      </AppShell>
    );
  }
  if (!data) {
    return (
      <AppShell>
        <PendingHeader id={id} />
        <Spinner />
      </AppShell>
    );
  }

  const p = data.property;
  const exploreLinks = (url: string) => {
    openLinks({ id, url });
    requestAnimationFrame(() =>
      document
        .getElementById("internal-links")
        ?.scrollIntoView({ block: "start" }),
    );
  };
  const exportFor = {
    propertyId: id,
    query: { ...periodParams(period), ...filters },
  };
  const unreliable = (d: Dimension) => data.coverage.unreliable.includes(d);

  return (
    <AppShell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 max-w-full">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="min-w-0 max-w-full">
              <PropertySwitcher id={p.id} name={p.display_name} />
            </h1>
            <StatusChip status={p.status} />
            {p.syncing && <span className="text-xs text-muted">syncing…</span>}
          </div>
          <p className="mt-1 break-all font-mono text-xs text-muted">
            {p.site_url}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {p.status === "connected" ? (
            <IndexingButton
              propertyId={p.id}
              propertyName={p.display_name}
              siteUrl={p.site_url}
              refreshKey={`${p.last_sync_at ?? ""}|${p.syncing ? 1 : 0}`}
            />
          ) : (
            <Link
              href={`/properties/${p.id}/indexing`}
              className="inline-flex items-center justify-center rounded-md border border-border bg-surface px-3 py-1.5 text-sm font-medium transition-colors hover:bg-surface-muted"
            >
              Page indexing
            </Link>
          )}
          <Button
            variant="secondary"
            disabled={p.status !== "connected" || p.id !== id}
            onClick={() => openLinks({ id, url: "", audit: true })}
          >
            Site audit
          </Button>
          <Button variant="secondary" disabled={busy} onClick={check}>
            Check access
          </Button>
          <Button
            variant="secondary"
            disabled={busy || p.status !== "connected" || p.syncing}
            onClick={() => resync()}
          >
            Sync now
          </Button>
          <Button
            variant="secondary"
            disabled={busy || p.status !== "connected" || p.syncing}
            onClick={() => resync("backfill")}
            title="Re-pull 16 months of daily totals and the full dimensional history"
          >
            Full resync
          </Button>
          <PropertyTransferButton
            propertyId={p.id}
            propertyName={p.display_name}
            siteUrl={p.site_url}
          />
        </div>
      </div>

      {linkView?.audit && linkView.id === id && p.id === id && (
        <div className="mt-4 min-w-0">
          <LinkMap
            key={id}
            id={id}
            site={p.site_url}
            period={data.period}
            filters={filters}
            initial=""
            auditMode
            close={() => openLinks(null)}
          />
        </div>
      )}
      {p.status === "pending" && (
        <Card className="mt-4 border-warning/30 bg-warning-soft p-4 text-sm">
          Not shared yet. In Search Console → Settings → Users and permissions,
          add <code className="rounded bg-surface px-1">{email}</code> as a Full
          user, then press Check access. Spider also re-checks every 10 minutes.
        </Card>
      )}
      {p.status === "revoked" && (
        <Card className="mt-4 border-danger/30 bg-danger-soft p-4 text-sm">
          The service account no longer sees this property. Stored data is kept;
          re-share it in Search Console to resume the sync.
        </Card>
      )}
      {p.last_error &&
        p.status !== "pending" &&
        p.last_sync_status !== "partial" && (
          <div className="mt-4">
            <ErrorBox message={p.last_error} />
          </div>
        )}
      {data.coverage.unreliable.length > 0 && (
        <Card className="mt-4 border-warning/30 bg-warning-soft p-4 text-sm">
          <strong>Incomplete data.</strong> The last sync
          {p.last_sync_at ? ` (${formatDateTime(p.last_sync_at)})` : ""} could
          not store every row for: {data.coverage.unreliable.join(", ")}.{" "}
          {data.coverage.unreliable
            .map((d) => data.coverage.detail?.dimensions[d])
            .filter(Boolean)
            .map((c) =>
              c!.reason === "page_cap"
                ? "Pagination hit the safety cap"
                : `Fetch failed${c!.error ? ` (${c!.error})` : ""}`,
            )
            .filter((v, i, a) => a.indexOf(v) === i)
            .join("; ")}
          . Totals for these dimensions may be low and the Opportunity Inbox
          skips their rules until a complete Full resync.
        </Card>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <PeriodPicker
          value={period}
          onChange={setPeriod}
          period={data.period}
          previous={data.previousPeriod}
        />
        <SavedViews
          scope="property"
          propertyId={id}
          current={{ period: periodParams(period), filters }}
          onLoad={(c) => {
            setPeriod(periodFromConfig(c.period));
            setFilters(filtersFromConfig(c.filters));
          }}
        />
      </div>

      {data.filters && (
        <Card className="mt-4 flex flex-wrap items-center gap-3 border-primary/30 p-3 text-sm">
          <span>
            Filtered by <strong>{data.filters.dimension}</strong>
            {data.filters.keys && (
              <>
                :{" "}
                {data.filters.keys
                  .map((k) => labelFor(data.filters!.dimension as Kind, k))
                  .join(", ")}
              </>
            )}
            {data.filters.include && (
              <>
                {" "}
                matching{" "}
                <code className="rounded bg-surface-muted px-1">
                  /{data.filters.include}/
                </code>
              </>
            )}
            {data.filters.exclude && (
              <>
                {" "}
                not matching{" "}
                <code className="rounded bg-surface-muted px-1">
                  /{data.filters.exclude}/
                </code>
              </>
            )}
            . KPIs, chart and comparison use these rows only.
          </span>
          <button
            type="button"
            onClick={() => setFilters({})}
            className="ml-auto text-xs text-primary hover:underline"
          >
            Clear filter
          </button>
          {data.kpi.note && (
            <p className="basis-full text-xs text-muted">{data.kpi.note}</p>
          )}
        </Card>
      )}
      {!data.kpi.comparison.available && (
        <p className="mt-3 text-xs text-warning">
          {data.kpi.comparison.message}
        </p>
      )}

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Clicks"
          value={formatInt(data.kpi.current.clicks)}
          delta={data.kpi.delta.clicks}
          hint={
            data.kpi.previous
              ? `prev ${formatInt(data.kpi.previous.clicks)}`
              : "no comparison data"
          }
        />
        <KpiCard
          label="Impressions"
          value={formatInt(data.kpi.current.impressions)}
          delta={data.kpi.delta.impressions}
          hint={
            data.kpi.previous
              ? `prev ${formatInt(data.kpi.previous.impressions)}`
              : "no comparison data"
          }
        />
        <KpiCard
          label="CTR"
          value={formatPct(data.kpi.current.ctr)}
          delta={data.kpi.delta.ctr}
          hint={
            data.kpi.previous
              ? `prev ${formatPct(data.kpi.previous.ctr)}`
              : "no comparison data"
          }
        />
        <KpiCard
          label="Avg. position"
          value={formatPosition(data.kpi.current.position)}
          delta={data.kpi.delta.position}
          lowerIsBetter
          hint={
            data.kpi.previous
              ? `prev ${formatPosition(data.kpi.previous.position)}`
              : "no comparison data"
          }
        />
      </div>

      <Card className="mt-6 p-4">
        <h2 className="mb-3 font-medium">Daily clicks and impressions</h2>
        {data.series.length === 0 ? (
          <div className="py-16 text-center text-sm text-muted">
            {data.filters
              ? "No stored rows match this filter in the period."
              : "No daily data in this period yet."}
          </div>
        ) : (
          <div
            className="h-72 w-full"
            role="img"
            aria-label="Daily clicks and impressions"
          >
            <ResponsiveContainer>
              <LineChart
                data={data.series}
                margin={{ top: 8, right: 16, left: 0, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--chart-grid)"
                />
                <XAxis
                  dataKey="date"
                  tickFormatter={shortDate}
                  tick={{ fontSize: 12, fill: "var(--muted)" }}
                  stroke="var(--chart-grid)"
                  minTickGap={24}
                />
                <YAxis
                  yAxisId="left"
                  tick={{ fontSize: 12, fill: "var(--muted)" }}
                  stroke="var(--chart-grid)"
                  width={48}
                  tickFormatter={(v: number) => formatInt(v)}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fontSize: 12, fill: "var(--muted)" }}
                  stroke="var(--chart-grid)"
                  width={56}
                  tickFormatter={(v: number) => formatInt(v)}
                />
                <Tooltip formatter={(v) => formatInt(Number(v))} />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="clicks"
                  name="Clicks"
                  stroke="var(--primary)"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="impressions"
                  name="Impressions"
                  stroke="var(--chart-secondary)"
                  strokeWidth={1.5}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      <ContentPerformance
        key={id}
        id={id}
        params={params}
        filters={filters}
        onViewAll={(mode) => {
          setContentMode(mode === "top" ? null : mode);
          requestAnimationFrame(() =>
            document
              .getElementById("top-pages")
              ?.scrollIntoView({ block: "start" }),
          );
        }}
        onQueries={(url) => {
          setFilters({ include_page: exactUrlRegex(url) });
          window.scrollTo({ top: 0 });
        }}
        onLinks={exploreLinks}
      />

      <div className="mt-6 flex flex-col gap-6">
        <TopTable
          title="Countries"
          breakdown={data.breakdowns.country}
          kind="country"
          host={hostOf(p.site_url)}
          incomplete={unreliable("country")}
          exportFor={exportFor}
          selected={splitKeys(filters.country)}
          onSelect={(k) =>
            setFilters({
              country: toggleKey(filters.country, k.toLowerCase()),
            })
          }
          visualization={
            <CountryMap
              rows={data.breakdowns.country?.rows ?? []}
              selected={splitKeys(filters.country)}
              onSelect={(k) =>
                setFilters({
                  country: toggleKey(filters.country, k.toLowerCase()),
                })
              }
            />
          }
        />
        <div id="internal-links" className="min-w-0 scroll-mt-20">
          {linkView?.id === id && !linkView.audit && p.id === id && (
            <LinkMap
              key={JSON.stringify([id, linkView.url, data.period, filters])}
              id={id}
              site={p.site_url}
              period={data.period}
              filters={filters}
              initial={linkView.url}
              close={() => openLinks(null)}
            />
          )}
        </div>
        <div id="top-pages" className="min-w-0 scroll-mt-20">
          {contentMode ? (
            <ContentTable
              id={id}
              params={params}
              filters={filters}
              mode={contentMode}
              onClose={() => setContentMode(null)}
              onLinks={exploreLinks}
            />
          ) : (
            <TopTable
              explore={exploreLinks}
              title={`Top pages · ${data.period.start} → ${data.period.end}`}
              breakdown={data.breakdowns.page}
              kind="page"
              host={hostOf(p.site_url)}
              regex={{
                include: filters.include_page,
                exclude: filters.exclude_page,
              }}
              onRegex={(v) =>
                setFilters(
                  v.include || v.exclude
                    ? { include_page: v.include, exclude_page: v.exclude }
                    : {},
                )
              }
              incomplete={unreliable("page")}
              exportFor={exportFor}
            />
          )}
        </div>
        <TopTable
          title={`Top queries · ${data.period.start} → ${data.period.end}`}
          breakdown={data.breakdowns.query}
          kind="query"
          host={hostOf(p.site_url)}
          regex={{
            include: filters.include_query,
            exclude: filters.exclude_query,
          }}
          onRegex={(v) =>
            setFilters(
              v.include || v.exclude
                ? { include_query: v.include, exclude_query: v.exclude }
                : {},
            )
          }
          incomplete={unreliable("query")}
          exportFor={exportFor}
        />
        <div className="grid min-w-0 gap-6 lg:grid-cols-2">
          <TopTable
            title="Devices"
            breakdown={data.breakdowns.device}
            kind="device"
            host={hostOf(p.site_url)}
            incomplete={unreliable("device")}
            exportFor={exportFor}
            selected={splitKeys(filters.device)}
            onSelect={(k) =>
              setFilters({ device: toggleKey(filters.device, k.toUpperCase()) })
            }
          />
          <TopTable
            title="Search appearance"
            breakdown={data.breakdowns.search_appearance}
            kind="search_appearance"
            host={hostOf(p.site_url)}
            incomplete={unreliable("search_appearance")}
            exportFor={exportFor}
          />
        </div>
      </div>

      <div className="mt-6 flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted">
        <span>Data since {formatDate(p.data_since)}</span>
        <span>Last sync {formatDateTime(p.last_sync_at)}</span>
        <span>Last access check {formatDateTime(p.last_checked_at)}</span>
        {p.last_run && (
          <span
            className={
              p.last_run.status === "partial"
                ? "text-warning"
                : p.last_run.status === "failed"
                  ? "text-danger"
                  : ""
            }
          >
            Last run: {p.last_run.kind} · {p.last_run.status} ·{" "}
            {p.last_run.rows_upserted} rows
          </span>
        )}
      </div>
    </AppShell>
  );
}
