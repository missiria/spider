"use client";
import { useEffect, useMemo, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { copyCell } from "@/lib/exportTable";
import { GraphData, graph, Graph, Funnel, path } from "./graph";
import { control, Diagram, download } from "./Diagram";
import { SiteAudit } from "./SiteAudit";
import { Funnels } from "./Funnels";
import type { KeyFilters } from "@/lib/types";

type Props = {
  id: number;
  site: string;
  period: { start: string; end: string };
  filters: KeyFilters;
  initial: string;
  auditMode?: boolean;
  close: () => void;
};
export function LinkMap(props: Props) {
  const base = "/properties/" + props.id + "/links";
  const [data, setData] = useState<GraphData>();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [version, reload] = useState(0);
  const [job, setJob] = useState<GraphData["job"]>();
  const query = JSON.stringify({
    start: props.period.start,
    end: props.period.end,
    ...props.filters,
  });
  useEffect(() => {
    let live = true;
    api
      .get<GraphData>(base, { params: JSON.parse(query) })
      .then((r) => {
        if (live) {
          setData(r.data);
          setJob(r.data.job);
          setError("");
        }
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [base, query, version]);
  useEffect(() => {
    if (!job?.running) return;
    let live = true;
    const timer = setTimeout(
      () =>
        api
          .get(base + "/progress")
          .then((r) => {
            if (live) {
              setJob(r.data);
              if (!r.data.running) reload((v) => v + 1);
            }
          })
          .catch((e) => {
            if (live) {
              setError(errorMessage(e));
              setJob(undefined);
            }
          }),
      2000,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [base, job]);
  async function post(endpoint: string, body: unknown) {
    try {
      setError("");
      if (endpoint === "crawl") setStarting(true);
      const result = await api.post(base + "/" + endpoint, body);
      if (endpoint === "crawl") setJob(result.data);
      else reload((v) => v + 1);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      if (endpoint === "crawl") setStarting(false);
    }
  }
  return (
    <section
      className="grid min-w-0 grid-cols-1 gap-4 rounded-xl border border-border bg-surface p-4"
      aria-label={props.auditMode ? "Site audit" : "Internal links and funnels"}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-semibold">
          {props.auditMode ? "Site audit" : "Internal links & funnels"}
        </h2>
        <button
          className={control}
          disabled={!data || starting || job?.running}
          onClick={() => post("crawl", {})}
        >
          {starting
            ? "Starting…"
            : job?.running
              ? "Scanning · " + job.count
              : props.auditMode
                ? data?.snapshot
                  ? "Scan again"
                  : "Scan property"
                : "Crawl site"}
        </button>
        <button className={control} onClick={props.close}>
          Close
        </button>
      </div>
      {job?.running && (
        <div
          role="status"
          className="rounded-lg bg-primary-soft px-3 py-2 text-sm text-primary"
        >
          {job.count} URLs checked.{" "}
          {data?.snapshot
            ? "Previous results remain visible until this scan finishes."
            : ""}{" "}
          You can close this panel while the scan runs.
        </div>
      )}
      {(error || job?.error) && (
        <p role="alert" className="text-sm text-danger">
          {error || job?.error}{" "}
          <button onClick={() => reload((v) => v + 1)}>Retry</button>
        </p>
      )}
      {data ? (
        <Explorer
          data={data}
          initial={props.initial}
          auditMode={props.auditMode}
          post={post}
          site={props.site}
          period={props.period}
        />
      ) : (
        !error && <p>Loading pages…</p>
      )}
      <details className="text-sm text-muted">
        <summary className="cursor-pointer">Manage tracking data</summary>
        <p className="my-2">
          Replace sessions for this property with an authorized JSON export
          (under 95 KB). Use one ordered event list per session. Omit personal
          data.
        </p>
        <code className="block break-all pb-2">
          {JSON.stringify({
            site: props.site,
            visits: [
              {
                date: props.period.start,
                events: [{ url: data?.home, event: "page_view" }],
              },
            ],
          })}
        </code>
        <input
          type="file"
          accept=".json"
          aria-label="Replace tracking sessions"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            try {
              if (file.size > 95000) throw new Error();
              const input = JSON.parse(await file.text());
              if (
                window.confirm(
                  "Replace tracking sessions for " + props.site + "?",
                )
              )
                await post("sessions", input);
            } catch {
              setError("Choose a valid JSON export under 95 KB.");
            }
          }}
        />
        {!!data?.visits.length && (
          <button
            className={control}
            onClick={() => {
              if (window.confirm("Clear all sessions for this property?"))
                void post("sessions", { site: props.site, visits: [] });
            }}
          >
            Clear sessions
          </button>
        )}
      </details>
    </section>
  );
}

const tabs = [
  "Issues",
  "Overview",
  "Page flow",
  "Funnels",
  "Opportunities",
  "Links",
] as const;
export function Explorer({
  data,
  initial,
  auditMode,
  post,
  period,
}: {
  data: GraphData;
  initial: string;
  auditMode?: boolean;
  site: string;
  period: Props["period"];
  post: (endpoint: string, body: unknown) => void;
}) {
  const g = useMemo(() => graph(data), [data]);
  const [tab, setTab] = useState<(typeof tabs)[number]>(
    auditMode ? "Issues" : initial ? "Page flow" : "Overview",
  );
  const [history, setHistory] = useState([initial || data.home]);
  const selected = history[history.length - 1];
  const [f, set] = useState<Funnel>(
    data.funnels[0] ?? {
      name: "New funnel",
      entries: [selected],
      steps: [],
      goal: "",
      event: "page_view",
    },
  );
  const [search, query] = useState("");
  const [measured, toggle] = useState(false);
  const m = g.metrics.get(selected),
    p = g.pages.get(selected);
  const visits = measured ? data.visits : [];
  function go(u: string) {
    setHistory((old) => [...old, u]);
    setTab("Page flow");
    query("");
  }
  const issues = useMemo(
    () => (tab === "Opportunities" ? g.issues(f.goal) : []),
    [g, tab, f.goal],
  );
  const broken = g.edges.filter((e) => e.broken);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
        <span>{g.urls.length} pages</span>
        {tab !== "Issues" && (
          <span>
            GSC {period.start} – {period.end}
          </span>
        )}
        <span>
          {data.snapshot
            ? "Crawled " +
              new Date(data.snapshot.at).toLocaleString() +
              " · " +
              data.snapshot.pages.length +
              " checked"
            : "No scan yet"}
        </span>
        {data.snapshot?.partial && (
          <span className="text-warning">
            Partial crawl · Routes may be incomplete
          </span>
        )}
        {data.metrics === null && (
          <span>Page metrics unavailable with this filter</span>
        )}
        {tab !== "Issues" &&
          (data.visits.length ? (
            <label className="ml-auto flex items-center gap-2">
              <input
                type="checkbox"
                checked={measured}
                onChange={(e) => toggle(e.target.checked)}
              />
              Measured · {data.visits.length} sessions
            </label>
          ) : (
            <span className="ml-auto">No tracking data</span>
          ))}
      </div>
      <nav className="flex flex-wrap gap-1 border-b border-border pb-2">
        {tabs.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            aria-pressed={tab === t}
            className={
              "rounded-lg px-3 py-2 text-sm font-medium " +
              (tab === t
                ? "bg-primary-soft text-primary"
                : "text-muted hover:bg-surface-muted")
            }
          >
            {t}
          </button>
        ))}
      </nav>
      {tab === "Issues" && (
        <SiteAudit g={g} partial={!!data.snapshot?.partial} go={go} />
      )}
      {(tab === "Overview" || tab === "Page flow") && (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              className={control}
              disabled={history.length < 2}
              onClick={() => {
                setHistory(history.slice(0, -1));
                setTab("Page flow");
              }}
            >
              Back
            </button>
            <button className={control} onClick={() => go(data.home)}>
              Home
            </button>
            <input
              className={control + " min-w-0 flex-1"}
              aria-label="Find a page"
              placeholder="Find a page by URL or title"
              value={search}
              onChange={(e) => query(e.target.value)}
            />
          </div>
          {search && (
            <div className="max-h-60 overflow-auto">
              {g.urls
                .filter((u) =>
                  (u + " " + (g.pages.get(u)?.title ?? ""))
                    .toLowerCase()
                    .includes(search.toLowerCase()),
                )
                .map((u) => (
                  <button
                    key={u}
                    className="block break-all p-2 text-left text-sm text-primary"
                    onClick={() => go(u)}
                  >
                    {u}
                  </button>
                ))}
            </div>
          )}
          {tab === "Page flow" && (
            <div className="break-all text-sm">
              <strong>{selected}</strong> · {p?.status || "Unchecked"}{" "}
              {p?.error} {p?.redirect && " → " + p.redirect}
              {p?.canonical && p.canonical !== selected && (
                <p>Canonical {p.canonical}</p>
              )}
              <p className="text-muted">
                {m
                  ? `${m.clicks} clicks · ${m.impressions} impressions · ${(m.ctr * 100).toFixed(2)}% CTR · Position ${m.position.toFixed(1)} · ${m.days} stored days (${m.start} – ${m.end})`
                  : "No matching GSC row"}
              </p>
            </div>
          )}
          <Diagram
            key={tab + selected}
            g={g}
            selected={selected}
            visits={visits}
            overview={tab === "Overview"}
            onSelect={go}
          />
          {tab === "Overview" && (
            <details>
              <summary className="cursor-pointer text-sm">
                Browse hierarchy · {g.reachable.size} reachable pages
              </summary>
              <Tree g={g} url={g.resolve(data.home)} ancestors={[]} go={go} />
            </details>
          )}
        </>
      )}
      {tab === "Funnels" && (
        <Funnels
          g={g}
          f={f}
          set={set}
          visits={visits}
          saved={data.funnels}
          save={(funnels) => post("funnels", { funnels })}
        />
      )}
      {tab === "Opportunities" && (
        <div className="grid max-h-96 gap-2 overflow-auto text-sm">
          <p className="text-muted">
            {broken.length} broken links · {issues.length} page issues ·{" "}
            {f.goal
              ? "Goal " + path(f.goal)
              : "Choose a funnel goal to check landing pages"}
          </p>
          {broken.map((e, i) => (
            <button
              key={i}
              onClick={() => go(e.from)}
              className="break-all text-left text-danger"
            >
              {path(e.from)} → {path(e.to)} ·{" "}
              {g.pages.get(e.to)?.status || "Broken"}
            </button>
          ))}
          {issues.map(({ url, reason, suggestion }) => (
            <div
              key={url + reason}
              className="break-all border-t border-border pt-2"
            >
              <button className="text-left" onClick={() => go(url)}>
                {reason} · {path(url)} · {g.metrics.get(url)?.clicks ?? "—"}{" "}
                clicks
              </button>
              {suggestion && (
                <div className="mt-1 rounded-lg border border-dashed border-primary p-2 text-primary">
                  Suggested link · {path(suggestion)} → {path(url)}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {tab === "Links" && <Table g={g} go={go} />}
    </>
  );
}
function Tree({
  g,
  url,
  ancestors,
  go,
}: {
  g: Graph;
  url: string;
  ancestors: string[];
  go: (u: string) => void;
}) {
  const [open, toggle] = useState(!ancestors.length);
  const children = ancestors.includes(url)
    ? []
    : [...(g.outgoing.get(url) ?? [])];
  return (
    <div className="ml-3 border-l border-border pl-3 text-sm">
      {!!children.length && (
        <button onClick={() => toggle(!open)} aria-expanded={open}>
          {open ? "−" : "+"} {children.length}
        </button>
      )}
      <button className="break-all p-1 text-primary" onClick={() => go(url)}>
        → {path(url)}
      </button>
      {open &&
        children.map((u) => (
          <Tree key={u} url={u} ancestors={[...ancestors, url]} g={g} go={go} />
        ))}
    </div>
  );
}
function Table({ g, go }: { g: Graph; go: (u: string) => void }) {
  const [q, search] = useState(""),
    [placement, filter] = useState(""),
    [limit, more] = useState(50);
  const rows = g.edges
    .filter(
      (e) =>
        (!placement || e.placement === placement) &&
        [e.from, e.to, e.anchor, e.dest]
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase()),
    )
    .map((e) => [
      e.from,
      e.to,
      e.anchor,
      g.repeated(e) ? e.placement + " · repeated" : e.placement,
      String(g.pages.get(e.to)?.status || "—"),
      e.dest,
      g.pages.get(e.dest)?.canonical ?? "",
      g.pages.get(e.from)?.at ?? "",
    ]);
  const headers = [
    "Source",
    "Destination",
    "Anchor",
    "Placement",
    "Status",
    "Final URL",
    "Canonical",
    "Crawled",
  ];
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <input
          className={control}
          placeholder="Search links or anchors"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <select
          className={control}
          aria-label="Placement"
          value={placement}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">All placements</option>
          {["body", "menu", "footer"].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <button
          className={control}
          onClick={() =>
            download(
              "internal-links.csv",
              "text/csv;charset=utf-8",
              [headers, ...rows]
                .map((r) =>
                  r
                    .map(
                      (c) =>
                        '"' + copyCell(c, "text").replaceAll('"', '""') + '"',
                    )
                    .join(","),
                )
                .join("\r\n"),
            )
          }
        >
          Export CSV · {rows.length}
        </button>
      </div>
      <div className="max-h-96 overflow-auto">
        <table className="text-left text-sm">
          <thead>
            <tr>
              {headers.map((h) => (
                <th key={h} className="p-2">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((r, i) => (
              <tr key={i} className="border-t border-border">
                {r.map((c, j) => (
                  <td key={j} className="max-w-xs truncate p-2" title={c}>
                    {j < 2 ? (
                      <button className="text-primary" onClick={() => go(c)}>
                        {path(c)}
                      </button>
                    ) : (
                      c
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {limit < rows.length && (
        <button className={control} onClick={() => more(limit + 50)}>
          Show more
        </button>
      )}
    </>
  );
}
