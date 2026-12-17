export type Page = {
  url: string;
  at: string;
  title?: string;
  status: number;
  canonical?: string;
  redirect?: string;
  error?: string;
  imageAudit?: {
    checked: number;
    findings: { url: string; kind: "missing" | "empty"; placement: string }[];
  };
  links: { to: string; anchor: string; placement: string }[];
};
export type Funnel = {
  name: string;
  entries: string[];
  steps: string[];
  goal: string;
  event: string;
};
export type Visit = { date: string; events: { url: string; event: string }[] };
export type Metric = {
  key: string;
  clicks: number;
  impressions: number;
  position: number;
  ctr: number;
  start: string;
  end: string;
  days: number;
};
export type GraphData = {
  home: string;
  inventory: string[];
  metrics: Metric[] | null;
  funnels: Funnel[];
  visits: Visit[];
  snapshot: { pages: Page[]; at: string; partial: boolean } | null;
  job?: { running: boolean; count: number; error?: string };
};
export function path(url: string) {
  try {
    const u = new URL(url);
    return decodeURI(u.pathname + u.search);
  } catch {
    return url;
  }
}
type Index = Map<string, Set<string>>;
function add(index: Index, a: string, b: string) {
  const set = index.get(a) ?? new Set<string>();
  set.add(b);
  index.set(a, set);
}
// Breadth-first traversal with one predecessor per URL, even in cyclic menus.
export function traverse(index: Index, start: string) {
  const prev = new Map([[start, ""]]);
  for (const current of prev.keys())
    for (const next of index.get(current) ?? [])
      if (!prev.has(next)) prev.set(next, current);
  return prev;
}
export function graph(data: GraphData) {
  const pages = new Map(data.snapshot?.pages.map((p) => [p.url, p]));
  const metrics = new Map(data.metrics?.map((m) => [m.key, m]));
  const urls = new Set([
    data.home,
    ...metrics.keys(),
    ...data.inventory,
    ...pages.keys(),
    ...data.visits.flatMap((v) => v.events.map((e) => e.url)),
  ]);
  const outgoing: Index = new Map(),
    incoming: Index = new Map(),
    valid: Index = new Map(),
    reverse: Index = new Map();
  function resolve(url: string) {
    const seen = new Set<string>();
    while (pages.get(url)?.redirect) {
      if (seen.has(url)) return "";
      seen.add(url);
      url = pages.get(url)!.redirect!;
    }
    return url;
  }
  function broken(url: string) {
    const dest = resolve(url),
      p = pages.get(dest);
    return (
      !dest || (!!p && (p.status >= 400 || (p.status >= 300 && p.status < 400)))
    );
  }
  const edges = [...pages.values()].flatMap((p) =>
    p.links.map((l) => {
      urls.add(l.to);
      const dest = resolve(l.to) || l.to;
      // A link that redirects back to its own page stays in the link table
      // but is not a navigation step (no self-loop in the diagram or routes).
      if (dest !== p.url) {
        add(outgoing, p.url, dest);
        add(incoming, dest, p.url);
        if (!broken(l.to) && pages.get(dest)?.status === 200) {
          add(valid, p.url, dest);
          add(reverse, dest, p.url);
        }
      }
      return { ...l, from: p.url, dest, broken: broken(l.to) };
    }),
  );
  const sources: Index = new Map();
  const navKey = (e: (typeof edges)[number]) =>
    [e.placement, e.dest, e.anchor].join("\n");
  for (const e of edges)
    if (e.placement !== "body") add(sources, navKey(e), e.from);
  function repeated(e: (typeof edges)[number]) {
    return (sources.get(navKey(e))?.size ?? 0) > 1;
  }
  const reachable = traverse(valid, resolve(data.home));
  function route(stops: string[]) {
    const result = [resolve(stops[0]) || stops[0]];
    for (const stop of stops.slice(1)) {
      const start = result[result.length - 1],
        end = resolve(stop);
      const prev = traverse(valid, start);
      if (!start || !end || !prev.has(end))
        return { path: result, missing: [start, stop] };
      const leg = [];
      for (let url = end; url !== start; url = prev.get(url)!) leg.push(url);
      result.push(...leg.reverse());
    }
    return { path: result, missing: null };
  }
  function issues(goal: string) {
    const toGoal = traverse(reverse, resolve(goal));
    const items: { url: string; reason: string; suggestion?: string }[] = [];
    // Tokenize each URL once: the suggestion search compares every
    // unreachable page with every reachable one.
    const cache = new Map<string, Set<string>>();
    const words = (s: string) => {
      let set = cache.get(s);
      if (!set) {
        set = new Set(
          (path(s) + " " + (pages.get(s)?.title ?? ""))
            .toLowerCase()
            .match(/[\p{L}\d]{4,}/gu),
        );
        cache.set(s, set);
      }
      return set;
    };
    for (const url of urls) {
      const p = pages.get(url);
      if (!p || p.error || p.status !== 200) continue;
      if (!reachable.has(url)) {
        const tokens = words(url);
        const source = [...reachable.keys()]
          .filter((s) => !outgoing.get(s)?.has(url))
          .map((s) => ({
            s,
            score: [...words(s)].filter((w) => tokens.has(w)).length,
          }))
          .sort((a, b) => b.score - a.score)[0];
        items.push({
          url,
          reason: incoming.has(url) ? "Unreachable" : "Orphan",
          suggestion: source?.score ? source.s : undefined,
        });
      }
      if (!valid.has(url) && url !== goal)
        items.push({ url, reason: "Dead end" });
      if (goal && metrics.get(url)?.clicks && !toGoal.has(url))
        items.push({ url, reason: "No route to goal" });
    }
    return items.sort(
      (a, b) =>
        (metrics.get(b.url)?.clicks ?? 0) - (metrics.get(a.url)?.clicks ?? 0),
    );
  }
  return {
    pages,
    metrics,
    urls: [...urls],
    outgoing,
    incoming,
    edges,
    repeated,
    resolve,
    route,
    issues,
    broken,
    reachable,
  };
}
export type Graph = ReturnType<typeof graph>;

// Each supplied visit is one ordered session. Only its landing page qualifies as entry.
export function measure(visits: Visit[], f: Funnel) {
  const stages = [...f.steps, f.goal];
  const counts = Array<number>(stages.length + 1).fill(0);
  const paths = new Map<string, number>();
  for (const { events } of visits) {
    const landing = events.find((e) => e.event === "page_view");
    if (!landing || !f.entries.includes(landing.url)) continue;
    counts[0]++;
    let i = 0;
    const trail = [landing.url];
    for (const e of events.slice(events.indexOf(landing) + 1)) {
      if (e.event === "page_view") trail.push(e.url);
      if (
        e.url === stages[i] &&
        e.event === (i === stages.length - 1 ? f.event : "page_view")
      ) {
        counts[++i]++;
        if (i === stages.length) {
          const key = trail.join(" → ");
          paths.set(key, (paths.get(key) ?? 0) + 1);
          break;
        }
      }
    }
  }
  return { counts, paths };
}
export function transitions(visits: Visit[]) {
  const pairs = new Map<string, number>();
  for (const v of visits) {
    const seen = new Set<string>();
    let prev = "";
    for (const e of v.events)
      if (e.event === "page_view") {
        if (prev && e.url !== prev) seen.add(prev + "\n" + e.url);
        prev = e.url;
      }
    for (const key of seen) pairs.set(key, (pairs.get(key) ?? 0) + 1);
  }
  return pairs;
}
