import { useEffect, useMemo, useRef, useState } from "react";
import { Graph, Visit, path, transitions } from "./graph";

export function download(name: string, mime: string, body: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([body], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export const control =
  "rounded-lg border border-border bg-surface px-3 py-1.5 text-sm hover:border-primary disabled:opacity-50";
const crop = (s: string, n = 29) =>
  s.length > n ? s.slice(0, n - 1) + "…" : s;
export function Diagram({
  g,
  selected,
  overview,
  visits,
  onSelect,
}: {
  g: Graph;
  selected: string;
  overview: boolean;
  visits: Visit[];
  onSelect: (u: string) => void;
}) {
  const [zoom, setZoom] = useState(1),
    [expanded, setExpanded] = useState<string[]>([]);
  const [limit, setLimit] = useState(6);
  const svg = useRef<SVGSVGElement>(null),
    box = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
    moved: boolean;
  } | null>(null);
  const center = g.resolve(overview ? g.urls[0] : selected) || selected;
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2);
  }, [zoom, center]);
  const flows = useMemo(() => transitions(visits), [visits]);
  const left = [...(g.incoming.get(center) ?? [])],
    right = [...(g.outgoing.get(center) ?? [])];
  if (visits.length) {
    // Observed transitions can include forms and scripted navigation absent from HTML.
    for (const key of flows.keys()) {
      const [from, to] = key.split("\n");
      if (from === center && !right.includes(to)) right.push(to);
      if (to === center && !left.includes(from)) left.push(from);
    }
    const count = (a: string, b: string) => flows.get(a + "\n" + b) ?? 0;
    left.sort((a, b) => count(b, center) - count(a, center));
    right.sort((a, b) => count(center, b) - count(center, a));
  }
  const groups = new Map<string, string[]>();
  for (const u of right) {
    const key = path(u).split("/")[1] || "/";
    const group = groups.get(key) ?? [];
    group.push(u);
    groups.set(key, group);
  }
  type Item = { url: string; group?: string; count?: number };
  const targets: Item[] =
    overview && !visits.length
      ? [...groups].flatMap(([group, urls]) =>
          urls.length === 1
            ? [{ url: urls[0] }]
            : [
                { url: "", group, count: urls.length },
                ...(expanded.includes(group)
                  ? urls.map((url) => ({ url }))
                  : []),
              ],
        )
      : right.map((url) => ({ url }));
  const rows = Math.max(
    3,
    Math.min(limit, Math.max(left.length, targets.length)),
  );
  const h = rows * 92 + 48,
    mid = (h - 48) / 2 + 24;
  function node(item: Item, x: number, y: number, active = false) {
    const { url, group, count } = item;
    const m = g.metrics.get(url),
      bad = g.broken(url);
    const page = g.pages.get(url);
    const text = group
      ? (expanded.includes(group) ? "− " : "+ ") + group + "/"
      : path(url);
    const label = group
      ? count + " linked pages"
      : m
        ? m.clicks.toLocaleString() +
          " clicks   ·   " +
          m.impressions.toLocaleString() +
          " impr."
        : bad
          ? "Broken link"
          : page?.error || "No GSC row";
    function click() {
      if (group)
        setExpanded((old) =>
          old.includes(group)
            ? old.filter((v) => v !== group)
            : [...old, group],
        );
      else onSelect(url);
    }
    return (
      <g
        key={x + "-" + (group || url)}
        transform={`translate(${x},${y - 36})`}
        role="button"
        tabIndex={0}
        aria-label={group || url}
        onClick={click}
        onKeyDown={(e) => {
          if (e.key === "Enter") click();
        }}
        cursor="pointer"
      >
        <title>
          {group || url} {page?.title}
        </title>
        <rect
          width="254"
          height="72"
          rx="11"
          fill={active ? "#4338ca" : bad ? "#fff1f2" : "white"}
          stroke={active ? "#4338ca" : bad ? "#fb7185" : "#cbd5e1"}
        />
        <text
          x="14"
          y="23"
          fontSize="14"
          fontWeight="600"
          fill={active ? "white" : "#172554"}
        >
          {crop(text)}
        </text>
        <text
          x="14"
          y="43"
          fontSize="12"
          fill={active ? "#e0e7ff" : bad ? "#be123c" : "#475569"}
        >
          {crop(label, 36)}
        </text>
        <text x="14" y="60" fontSize="11" fill={active ? "#e0e7ff" : "#64748b"}>
          {m
            ? (m.ctr * 100).toFixed(1) +
              "% CTR   ·   Pos. " +
              m.position.toFixed(1) +
              "   ·   " +
              m.days +
              " days"
            : group
              ? "Toggle group"
              : page?.status || "Unchecked"}
        </text>
      </g>
    );
  }
  function column(items: Item[], incoming: boolean) {
    const shown = items.slice(0, limit);
    return shown.map((item, i) => {
      const y = mid + (i - (shown.length - 1) / 2) * 92;
      const a = incoming ? 270 : 602,
        b = a + 78,
        sy = incoming ? y : mid,
        ey = incoming ? mid : y;
      const n =
        flows.get(
          incoming ? item.url + "\n" + center : center + "\n" + item.url,
        ) ?? 0;
      const measured = !!visits.length && !item.group;
      return (
        <g key={item.group || item.url}>
          <path
            d={`M${a} ${sy} C${a + 44} ${sy},${b - 44} ${ey},${b - 5} ${ey}`}
            fill="none"
            stroke={
              g.broken(item.url)
                ? "#fb7185"
                : measured && n
                  ? "#0d9488"
                  : "#a5b4fc"
            }
            strokeWidth={measured ? 1 + 14 * Math.sqrt(n / visits.length) : 3}
            strokeDasharray={measured && !n ? "4 3" : undefined}
            markerEnd="url(#arrow)"
          />
          {measured && (
            <text
              x={incoming ? a + 8 : b - 9}
              y={y - 10}
              textAnchor={incoming ? "start" : "end"}
              fontSize="12"
              fill="#115e59"
            >
              {n}
            </text>
          )}
          {node(item, incoming ? 16 : 680, y)}
        </g>
      );
    });
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span className="mr-auto">
          {visits.length
            ? "Line width by sessions with transition · " +
              visits.length +
              " total"
            : "Structural links · Equal line widths"}
        </span>
        <button
          className={control}
          aria-label="Zoom out"
          onClick={() => setZoom(Math.max(0.35, zoom - 0.2))}
        >
          −
        </button>
        <button
          className={control}
          onClick={() => {
            setZoom(1);
            if (box.current)
              box.current.scrollTo((950 - box.current.clientWidth) / 2, 0);
          }}
        >
          Reset
        </button>
        <button
          className={control}
          aria-label="Zoom in"
          onClick={() => setZoom(Math.min(3, zoom + 0.2))}
        >
          +
        </button>
        <button
          className={control}
          onClick={() => {
            if (svg.current)
              download(
                "navigation.svg",
                "image/svg+xml",
                new XMLSerializer().serializeToString(svg.current),
              );
          }}
        >
          Export SVG
        </button>
      </div>
      <div
        ref={box}
        className="max-h-[38rem] overflow-auto rounded-xl border border-border bg-slate-50"
        onPointerDown={(e) => {
          const el = e.currentTarget;
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            left: el.scrollLeft,
            top: el.scrollTop,
            moved: false,
          };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || !e.buttons || e.pointerType === "touch") return;
          const dx = d.x - e.clientX,
            dy = d.y - e.clientY;
          if (Math.abs(dx) + Math.abs(dy) > 4) {
            d.moved = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            e.currentTarget.scrollTo(d.left + dx, d.top + dy);
          }
        }}
        onClickCapture={(e) => {
          if (drag.current?.moved && e.detail) e.stopPropagation();
          drag.current = null;
        }}
      >
        <svg
          ref={svg}
          xmlns="http://www.w3.org/2000/svg"
          width={950 * zoom}
          height={h * zoom}
          viewBox={`0 0 950 ${h}`}
          fontFamily="system-ui, sans-serif"
          className="mx-auto max-w-none select-none"
        >
          <defs>
            <marker
              id="arrow"
              markerWidth="7"
              markerHeight="10"
              refX="5"
              refY="5"
              orient="auto"
              markerUnits="userSpaceOnUse"
            >
              <path d="M0 0 L7 5 L0 10Z" fill="#6366f1" />
            </marker>
          </defs>
          <rect width="950" height={h} fill="#f8fafc" />
          {[
            "Incoming · " + left.length,
            overview ? "Homepage" : "Selected page",
            "Outgoing · " + right.length,
          ].map((title, i) => (
            <text
              key={title}
              x={143 + 332 * i}
              y="28"
              textAnchor="middle"
              fontSize="12"
              fontWeight="600"
              fill="#475569"
            >
              {title.toUpperCase()}
            </text>
          ))}
          {column(
            left.map((url) => ({ url })),
            true,
          )}
          {column(targets, false)}
          {node({ url: center }, 348, mid, true)}
        </svg>
      </div>
      {Math.max(left.length, targets.length) > limit && (
        <button className={control} onClick={() => setLimit(limit + 20)}>
          Show more links
        </button>
      )}
    </>
  );
}
