"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronRight } from "lucide-react";
import { Modal } from "@/components/Modal";
import { ErrorBox, Spinner } from "@/components/ui";
import { errorMessage, getPropertyIndexing } from "@/lib/api";
import { formatInt } from "@/lib/format";
import type { PropertyIndexing } from "@/lib/types";

type Load =
  | { state: "loading"; data: PropertyIndexing | null }
  | { state: "error"; message: string }
  | { state: "ready"; data: PropertyIndexing };

/**
 * Critical Page indexing reasons of a property (MITP-0833), shown as a header button with a
 * count badge that opens a details modal (MISS-0201, replaces the full-width red banner).
 * Uses the automatic URL Inspection data, or the imported report when nothing is inspected yet.
 * `refreshKey` changes after a sync so the badge and the modal stay on the same live data.
 */
export function IndexingButton({
  propertyId,
  propertyName,
  siteUrl,
  refreshKey,
}: {
  propertyId: number;
  propertyName: string;
  siteUrl: string;
  refreshKey?: string;
}) {
  const [load, setLoad] = useState<Load>({ state: "loading", data: null });
  const [open, setOpen] = useState(false);
  const seq = useRef(0);

  const fetchData = useCallback(async () => {
    const n = ++seq.current;
    setLoad((prev) => ({ state: "loading", data: prev.state === "error" ? null : prev.data }));
    try {
      const data = await getPropertyIndexing(propertyId);
      if (n === seq.current) setLoad({ state: "ready", data });
    } catch (err) {
      if (n === seq.current) setLoad({ state: "error", message: errorMessage(err) });
    }
  }, [propertyId]);

  useEffect(() => {
    void fetchData();
  }, [fetchData, refreshKey]);

  const data = load.state === "error" ? null : load.data;
  const live = !!data && data.live.inspected_urls > 0;
  const rows = data
    ? (live ? data.live.reasons : data.reasons)
        .filter((r) => r.intent === "likely_defect" && r.group !== "indexed" && r.pages > 0)
        .sort((a, b) => b.pages - a.pages)
    : [];
  const total = rows.reduce((a, r) => a + r.pages, 0);
  const href = (r: (typeof rows)[number]) =>
    live
      ? `/properties/${propertyId}/indexing/urls?coverage=${encodeURIComponent(r.reason)}`
      : `/properties/${propertyId}/indexing/reasons/${r.reason_hash}`;

  const hasIssues = load.state === "ready" && total > 0;
  const openModal = () => {
    setOpen(true);
    void fetchData();
  };

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        aria-haspopup="dialog"
        aria-label={hasIssues ? `Indexing issues: ${total} page${total === 1 ? "" : "s"} not indexed` : "Page indexing"}
        className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
          hasIssues
            ? "border-danger/40 bg-danger-soft text-danger hover:bg-danger/15"
            : "border-border bg-surface hover:bg-surface-muted"
        }`}
      >
        {hasIssues ? (
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
        ) : load.state === "ready" ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden />
        ) : null}
        {hasIssues ? "Indexing issues" : "Page indexing"}
        {hasIssues && (
          <span className="tabular rounded-full bg-danger px-1.5 py-0.5 text-xs font-semibold leading-none text-white" data-testid="indexing-badge">
            {formatInt(total)}
          </span>
        )}
        {load.state === "loading" && !load.data && (
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-border border-t-primary" aria-hidden />
        )}
      </button>

      {open && (
        <Modal
          title="Page indexing"
          size="lg"
          onClose={() => setOpen(false)}
          description={
            <>
              <span className="font-medium text-foreground">{propertyName}</span>
              <span className="ml-2 font-mono text-xs">{siteUrl}</span>
            </>
          }
          footer={
            <>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="inline-flex items-center justify-center rounded-md border border-border bg-surface px-3 py-1.5 text-sm font-medium hover:bg-surface-muted"
              >
                Close
              </button>
              <Link
                href={`/properties/${propertyId}/indexing`}
                className="inline-flex items-center justify-center rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-hover"
              >
                Open Page indexing
              </Link>
            </>
          }
        >
          {load.state === "error" ? (
            <ErrorBox message={`Could not load Page indexing data: ${load.message}`} />
          ) : !data ? (
            <Spinner />
          ) : (
            <div className="space-y-3">
              {total > 0 ? (
                <div className="flex items-center gap-2 font-medium text-danger">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                  {formatInt(total)} page{total === 1 ? "" : "s"} not indexed for a critical reason
                </div>
              ) : (
                <div className="flex items-center gap-2 font-medium text-success">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                  No critical indexing issues
                </div>
              )}

              {rows.length > 0 && (
                <ul className="overflow-hidden rounded-lg border border-danger/30 bg-danger-soft">
                  {rows.map((r) => (
                    <li key={r.reason_hash} className="border-b border-danger/10 last:border-0">
                      <Link
                        href={href(r)}
                        onClick={() => setOpen(false)}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-danger/10"
                      >
                        <span className="min-w-0 font-medium text-danger">{r.reason}</span>
                        <span className="flex shrink-0 items-center gap-2 text-danger">
                          <span className="tabular font-semibold">{formatInt(r.pages)}</span>
                          <ChevronRight className="h-4 w-4" aria-hidden />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}

              <p className="text-xs text-muted">
                {live
                  ? `Google URL Inspection, ${formatInt(data.live.inspected_urls)} of ${formatInt(data.live.tracked_urls)} tracked URLs, last update ${data.live.last_update ?? "—"}.`
                  : data.report
                    ? `Search Console export of ${data.report.report_date}.`
                    : "No URL Inspection data or Search Console export yet."}
                {total > 0 && " Fix the pages, then request indexing in Search Console."}
              </p>
              {load.state === "loading" && <p className="text-xs text-muted" role="status">Refreshing…</p>}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
