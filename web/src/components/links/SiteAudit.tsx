import { useMemo, useState } from "react";
import { ExternalLink, Download } from "lucide-react";
import { audit, categories, Category, csv } from "./audit";
import { control, download } from "./Diagram";
import type { Graph } from "./graph";

function Url({ url }: { url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="break-all text-primary hover:underline"
    >
      {url} <ExternalLink className="inline size-3" aria-hidden />
    </a>
  );
}

export function SiteAudit({
  g,
  partial,
  go,
}: {
  g: Graph;
  partial: boolean;
  go: (url: string) => void;
}) {
  const { findings, counts, checked, html, legacy } = useMemo(
    () => audit(g),
    [g],
  );
  const [kind, select] = useState<Category | "all">("all");
  const [query, search] = useState("");
  const [limit, more] = useState(40);
  const needle = query.trim().toLowerCase();
  const rows = findings.filter(
    (f) =>
      (kind === "all" || kind === f.kind) &&
      [f.url, f.source, f.via, f.status, f.detail, categories[f.kind]]
        .join(" ")
        .toLowerCase()
        .includes(needle),
  );
  if (!g.pages.size)
    return (
      <div className="rounded-lg bg-surface-muted p-5 text-sm">
        <h3 className="font-semibold">Ready to scan this property</h3>
        <p className="mt-1">
          Start a scan to check internal page responses and image alt attributes
          in the HTML. Spider follows up to 1,000 URLs from the homepage,
          sitemap, Search Console and internal links.
        </p>
      </div>
    );
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <p className="text-sm text-muted">
        {html} HTML pages ·{" "}
        {legacy
          ? "Image checks unavailable"
          : checked.toLocaleString() + " image occurrences"}{" "}
        · Counts show unique affected URLs per issue.
      </p>
      {legacy && (
        <p className="rounded-lg bg-warning-soft p-3 text-sm">
          This scan predates image checks. Scan again to check alt text.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        {(Object.keys(categories) as Category[]).map((k) => {
          const unavailable = legacy && (k === "missing" || k === "empty");
          return (
            <button
              key={k}
              disabled={unavailable}
              aria-pressed={kind === k}
              onClick={() => {
                select(kind === k ? "all" : k);
                more(40);
              }}
              className={
                "rounded-xl border p-3 text-left transition-colors " +
                (kind === k
                  ? "border-primary bg-primary-soft"
                  : "border-border hover:bg-surface-muted")
              }
            >
              <span className="block text-xs font-medium text-muted">
                {categories[k]}
              </span>
              <span
                className={
                  "mt-1 block text-xl font-semibold tabular-nums " +
                  (counts[k]
                    ? k === "broken" || k === "server"
                      ? "text-danger"
                      : "text-warning"
                    : "")
                }
              >
                {unavailable ? "—" : counts[k]}
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted">
        Empty alt text can be intentional for decorative images. HTTP 401, 403
        and 429 indicate access restrictions. Image files and external
        destinations are not requested.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          className={control}
          aria-pressed={kind === "all"}
          onClick={() => {
            select("all");
            search("");
            more(40);
          }}
        >
          All issues
        </button>
        <input
          className={control + " min-w-0 grow"}
          aria-label="Search audit results"
          placeholder="Search URL, status or anchor"
          value={query}
          onChange={(e) => {
            search(e.target.value);
            more(40);
          }}
        />
        <button
          className={control + " inline-flex items-center gap-2"}
          disabled={!rows.length}
          onClick={() =>
            download("site-audit.csv", "text/csv;charset=utf-8", csv(rows))
          }
        >
          <Download className="size-4" aria-hidden />
          Export CSV · {rows.length}
        </button>
      </div>
      {!rows.length ? (
        <p role="status" className="rounded-lg bg-surface-muted p-4 text-sm">
          {kind !== "all" || needle
            ? "No matching findings."
            : partial || legacy
              ? "No findings in the available checks. Coverage is incomplete."
              : "No issues found in the checked pages and image markup."}
        </p>
      ) : (
        <div className="max-h-[32rem] overflow-auto rounded-lg border border-border">
          <table className="w-full min-w-[660px] table-fixed text-left text-sm">
            <thead className="sticky top-0 bg-surface-muted text-xs text-muted">
              <tr>
                <th className="w-40 p-3">Issue</th>
                <th className="p-3">Affected URL</th>
                <th className="p-3">Source page</th>
                <th className="w-44 p-3">Anchor or detail</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((f, i) => (
                <tr key={i} className="border-t border-border align-top">
                  <td className="p-3 font-medium">
                    {categories[f.kind]}
                    {f.status && (
                      <div className="mt-1 font-mono text-xs text-muted">
                        {f.status}
                      </div>
                    )}
                  </td>
                  <td className="p-3">
                    <Url url={f.url} />
                    {f.via && (
                      <div className="mt-1 break-all text-xs text-muted">
                        Via {f.via}
                      </div>
                    )}
                  </td>
                  <td className="p-3">
                    {f.source ? (
                      <>
                        <Url url={f.source} />
                        <button
                          className="mt-1 block text-xs text-primary hover:underline"
                          onClick={() => go(f.source)}
                        >
                          View page flow
                        </button>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="break-words p-3">
                    {f.detail || "—"}
                    <div className="text-xs text-muted">{f.placement}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > limit && (
            <button
              className={control + " m-3"}
              onClick={() => more(limit + 40)}
            >
              Show more results
            </button>
          )}
        </div>
      )}
    </div>
  );
}
