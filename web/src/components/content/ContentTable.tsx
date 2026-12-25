"use client";

import { ArrowLeft, Network } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "react-toastify";
import { getContent, type PeriodParams } from "@/lib/api";
import {
  MODE_LABEL,
  contentTable,
  positionChange,
  shortUrl,
  signedInt,
  signedPct,
  signedPp,
  stateLabel,
  toCsv,
  type ContentList,
  type ContentMode,
} from "@/lib/content";
import { copyText, toTsv } from "@/lib/exportTable";
import { formatInt, formatPct, formatPosition } from "@/lib/format";
import { DEFAULT_PAGE_SIZE, paginate, type PageSize } from "@/lib/pagination";
import type { KeyFilters } from "@/lib/types";
import { ExportMenu, type ExportMenuItem } from "../ExportMenu";
import { TablePagination } from "../TablePagination";
import { Card } from "../ui";

/**
 * "View all" of the content widget (MISS-0220): every page of one list (gaining, losing,
 * opportunities) for the same property, period and filters, in the list's order, with the
 * change columns. Replaces the Top pages table until closed.
 */
export function ContentTable({
  id,
  params,
  filters,
  mode,
  onClose,
  onLinks,
}: {
  id: number;
  params: PeriodParams;
  filters: KeyFilters;
  mode: Exclude<ContentMode, "top">;
  onClose: () => void;
  onLinks: (url: string) => void;
}) {
  const key = JSON.stringify([id, params, filters, mode]);
  // answers are tagged with the inputs they were asked for: a stale one is never painted
  const [result, setResult] = useState<{
    key: string;
    data?: ContentList;
    error?: string;
  } | null>(null);
  const current = result?.key === key ? result : null;
  const data = current?.data ?? null;
  const error = current?.error ?? null;
  const [paging, setPaging] = useState<{ key: string; page: number }>({
    key,
    page: 1,
  });
  const page = paging.key === key ? paging.page : 1;
  const setPage = (p: number) => setPaging({ key, page: p });
  const [pageSize, setPageSize] = useState<PageSize>(DEFAULT_PAGE_SIZE);
  useEffect(() => {
    let live = true;
    getContent(id, params, filters, mode, 500)
      .then((next) => {
        if (live) setResult({ key, data: next as ContentList });
      })
      .catch((err: { message?: string }) => {
        if (live) setResult({ key, error: err.message ?? "Request failed" });
      });
    return () => {
      live = false;
    };
    // key carries every input by value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const rows = data?.rows ?? [];
  const paged = paginate(rows, page, pageSize);
  const title = `${MODE_LABEL[mode]} pages`;
  const table = data
    ? contentTable(mode, rows, data.period, data.previousPeriod)
    : null;
  const exportItems: ExportMenuItem[] = table
    ? [
        {
          key: "copy",
          group: "Copy",
          kind: "copy",
          label: `Copy ${rows.length} row${rows.length === 1 ? "" : "s"}`,
          onSelect: () => {
            void copyText(toTsv(table)).then((res) =>
              res.ok
                ? toast.success(`${rows.length} rows copied with headers`)
                : toast.error(`Could not copy. ${res.reason}`),
            );
          },
        },
        {
          key: "csv",
          group: "File",
          kind: "csv",
          label: `CSV, all ${rows.length} pages`,
          onSelect: () => {
            const blob = new Blob([toCsv(table)], {
              type: "text/csv;charset=utf-8",
            });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = `spider-${mode}-pages-${data!.period.start}-${data!.period.end}.csv`;
            a.click();
            URL.revokeObjectURL(a.href);
          },
        },
      ]
    : [];

  return (
    <Card className="min-w-0">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-sm hover:border-primary hover:text-primary"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> Top pages
        </button>
        <div className="min-w-0">
          <h2 className="font-medium">{title}</h2>
          {data && (
            <p className="text-xs text-muted">
              {data.period.start} → {data.period.end} vs{" "}
              {data.previousPeriod.start} → {data.previousPeriod.end} · sorted
              by{" "}
              {mode === "opportunities" ? "estimated upside" : "click change"}
              {data.filters?.include && (
                <>
                  {" "}
                  · page filter{" "}
                  <code className="rounded bg-surface-muted px-1">
                    /{data.filters.include}/
                  </code>
                </>
              )}
            </p>
          )}
        </div>
        <div className="ml-auto">
          {exportItems.length > 0 && rows.length > 0 && (
            <ExportMenu items={exportItems} label="Export" />
          )}
        </div>
      </div>
      {error ? (
        <div className="px-4 py-6 text-sm text-danger">{error}</div>
      ) : !data ? (
        <div className="px-4 py-6 text-sm text-muted" role="status">
          Loading…
        </div>
      ) : data.unavailable ? (
        <div className="px-4 py-6 text-sm text-muted">
          {data.unavailable.message}
        </div>
      ) : rows.length === 0 ? (
        <div className="px-4 py-6 text-center text-sm text-muted">
          {data.comparison.message ?? "No page in this list."}
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] table-fixed text-sm">
              <colgroup>
                <col />
                <col className="w-20" />
                <col className="w-20" />
                <col className="w-28" />
                <col className="w-24" />
                <col className="w-24" />
                <col className="w-24" />
                <col className="w-12" />
              </colgroup>
              <thead>
                <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                  <th scope="col" className="px-4 py-2 text-left font-medium">
                    Page
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Clicks
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Prev
                  </th>
                  <th
                    scope="col"
                    className="px-2 py-2 text-right font-medium"
                    aria-sort={
                      mode === "opportunities"
                        ? "none"
                        : mode === "gaining"
                          ? "descending"
                          : "ascending"
                    }
                  >
                    Change
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Impr.
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    CTR
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Position
                  </th>
                  <th scope="col" className="px-2 py-2">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {paged.rows.map((r) => (
                  <tr
                    key={r.url}
                    className="border-b border-border last:border-0"
                  >
                    <td className="px-4 py-2">
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block truncate font-medium hover:text-primary"
                        title={r.url}
                      >
                        {r.title ?? shortUrl(r.url)}
                      </a>
                      <span
                        className="block truncate text-xs text-muted"
                        title={r.url}
                      >
                        {shortUrl(r.url)} · {stateLabel(r)}
                        {r.opportunity &&
                          ` · ~${formatInt(r.opportunity.est_upside)} est. clicks${r.opportunity.low_volume ? " · low volume" : ""}`}
                      </span>
                    </td>
                    <td className="tabular px-2 py-2 text-right">
                      {formatInt(r.current.clicks)}
                    </td>
                    <td className="tabular px-2 py-2 text-right text-muted">
                      {r.previous ? formatInt(r.previous.clicks) : "—"}
                    </td>
                    <td
                      className={`tabular px-2 py-2 text-right ${r.delta && r.delta.clicks > 0 ? "text-success" : r.delta && r.delta.clicks < 0 ? "text-danger" : ""}`}
                    >
                      {r.delta ? (
                        <>
                          {r.delta.clicks > 0
                            ? "▲ "
                            : r.delta.clicks < 0
                              ? "▼ "
                              : ""}
                          {signedInt(r.delta.clicks)}{" "}
                          <span className="text-xs">
                            ({signedPct(r.delta.clicks_pct)})
                          </span>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="tabular px-2 py-2 text-right">
                      {formatInt(r.current.impressions)}
                      {r.delta && (
                        <span className="block text-xs text-muted">
                          {signedPct(r.delta.impressions_pct)}
                        </span>
                      )}
                    </td>
                    <td className="tabular px-2 py-2 text-right">
                      {formatPct(r.current.ctr)}
                      {r.delta && (
                        <span className="block text-xs text-muted">
                          {signedPp(r.delta.ctr_pp)}
                        </span>
                      )}
                    </td>
                    <td className="tabular px-2 py-2 text-right">
                      {formatPosition(r.current.position)}
                      {r.delta && (
                        <span className="block text-xs text-muted">
                          {positionChange(r.delta.position)}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => onLinks(r.url)}
                        className="rounded p-1 text-muted hover:text-primary"
                        title="Internal links for this page"
                        aria-label={`Internal links for ${shortUrl(r.url)}`}
                      >
                        <Network className="h-4 w-4" aria-hidden />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TablePagination
            total={rows.length}
            page={paged.page}
            pageSize={pageSize}
            onPage={setPage}
            onPageSize={(s) => {
              setPageSize(s);
              setPage(1);
            }}
            noun={title}
            className="border-t border-border px-4 py-2"
          />
          {data.total !== undefined && data.total > rows.length && (
            <p className="px-4 py-2 text-xs text-muted">
              Showing the first {formatInt(rows.length)} of{" "}
              {formatInt(data.total)} pages.
            </p>
          )}
        </>
      )}
    </Card>
  );
}
