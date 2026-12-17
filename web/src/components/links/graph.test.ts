import { describe, it, expect } from "vitest";
import { graph, measure, transitions, GraphData, Visit } from "./graph";
const base = "https://example.org/";
const [home, guide, offer, goal, dead, orphan, broken, old] = [
  "",
  "guide",
  "offer",
  "checkout",
  "dead",
  "orphan",
  "broken",
  "old",
].map((s) => base + s);
const at = "2026-12-01";
const data: GraphData = {
  home,
  inventory: [orphan],
  visits: [],
  funnels: [],
  metrics: [
    {
      key: dead,
      clicks: 4,
      impressions: 8,
      ctr: 0.5,
      position: 2,
      start: at,
      end: at,
      days: 1,
    },
  ],
  snapshot: {
    at,
    partial: false,
    pages: [home, guide, offer, goal, dead, orphan, broken, old].map(
      (url, i) => ({
        url,
        at,
        status: url === broken ? 404 : url === old ? 301 : 200,
        redirect: url === old ? offer : undefined,
        links: [[guide, dead], [home, old], [goal], [], [broken], [], [], []][
          i
        ].map((to) => ({ to, anchor: "link", placement: "body" })),
      }),
    ),
  },
};
describe("structural journeys", () => {
  it("handles cycles, redirects, deep entries, broken links and missing routes", () => {
    const g = graph(data);
    expect(g.route([guide, goal]).path).toEqual([guide, offer, goal]);
    expect(g.route([home, guide, goal]).path).toEqual([
      home,
      guide,
      offer,
      goal,
    ]);
    expect(g.route([dead, goal]).missing).toEqual([dead, goal]);
    expect(g.edges.filter((e) => e.broken)).toHaveLength(1);
    expect(g.issues(goal)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ reason: "Orphan", url: orphan }),
        { reason: "No route to goal", url: dead },
        { reason: "Dead end", url: dead },
      ]),
    );
    expect(
      graph({ ...data, snapshot: null, inventory: [], metrics: [] }).urls,
    ).toEqual([home]);
    // a link redirecting back to its own page is listed but never a self-loop
    const loop = graph({
      ...data,
      snapshot: {
        ...data.snapshot!,
        pages: data.snapshot!.pages.map((p) =>
          p.url === offer
            ? {
                ...p,
                links: [
                  ...p.links,
                  { to: old, anchor: "me", placement: "menu" },
                ],
              }
            : p,
        ),
      },
    });
    expect(loop.outgoing.get(offer)?.has(offer)).toBe(false);
    expect(loop.incoming.get(offer)?.has(offer)).toBe(false);
    expect(loop.edges.some((e) => e.from === offer && e.to === old)).toBe(true);
  });
  it("maps a 150-URL site: repeated menus, deep landings, cycles, orphans, broken links and a branch without checkout", () => {
    const hubs = ["apps", "guides", "pricing"];
    const leaf = (hub: string, i: number) => base + hub + "/" + i;
    const menu = [home, ...hubs.map((h) => base + h)].map((to) => ({
      to,
      anchor: "menu",
      placement: "menu",
    }));
    const pages: GraphData["snapshot"] = {
      at,
      partial: false,
      pages: [
        { url: home, at, status: 200, links: [...menu] },
        ...hubs.map((h) => ({
          url: base + h,
          at,
          status: 200,
          links: [
            ...menu,
            ...Array.from({ length: 45 }, (_, i) => ({
              to: leaf(h, i),
              anchor: h + " " + i,
              placement: "body",
            })),
          ],
        })),
        ...hubs.flatMap((h) =>
          Array.from({ length: 45 }, (_, i) => ({
            url: leaf(h, i),
            at,
            status: h === "guides" && i === 7 ? 404 : 200,
            links: [
              ...menu,
              // a chain inside each hub: 0 → 1 → … → 44 → 0 (cycle)
              { to: leaf(h, (i + 1) % 45), anchor: "next", placement: "body" },
              // only pricing pages reach checkout
              ...(h === "pricing"
                ? [{ to: goal, anchor: "buy", placement: "body" }]
                : []),
            ],
          })),
        ),
        { url: goal, at, status: 200, links: [...menu] },
        { url: orphan, at, status: 200, links: [...menu] },
      ],
    };
    const g = graph({
      ...data,
      inventory: [orphan],
      metrics: [
        { ...data.metrics![0], key: leaf("guides", 30), clicks: 9 },
        { ...data.metrics![0], key: leaf("pricing", 40), clicks: 3 },
      ],
      snapshot: pages,
    });
    expect(g.urls.length).toBeGreaterThan(100);
    // the menu repeats on every page and is recognised as navigation
    const menuEdges = g.edges.filter((e) => e.placement === "menu");
    expect(menuEdges.every((e) => g.repeated(e))).toBe(true);
    expect(g.edges.filter((e) => e.placement === "body").some(g.repeated)).toBe(
      false,
    );
    // a deep landing reached only through the in-hub chain still routes to checkout
    expect(g.route([leaf("pricing", 40), goal]).path).toEqual([
      leaf("pricing", 40),
      goal,
    ]);
    // the guides branch has no link to checkout: the menu → pricing → checkout route is found
    expect(g.route([leaf("guides", 30), goal]).path).toEqual([
      leaf("guides", 30),
      base + "pricing",
      leaf("pricing", 0),
      goal,
    ]);
    expect(g.edges.filter((e) => e.broken).map((e) => e.to)).toEqual(
      expect.arrayContaining([leaf("guides", 7)]),
    );
    expect(g.issues(goal)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ reason: "Orphan", url: orphan }),
      ]),
    );
    // without the pricing hub in the menu, guides lose every route to checkout
    const noPricing = graph({
      ...data,
      inventory: [],
      metrics: [{ ...data.metrics![0], key: leaf("guides", 30), clicks: 9 }],
      snapshot: {
        ...pages,
        pages: pages.pages.map((p) => ({
          ...p,
          links: p.links.filter((l) => l.to !== base + "pricing"),
        })),
      },
    });
    expect(noPricing.route([leaf("guides", 30), goal]).missing).not.toBeNull();
    expect(noPricing.issues(goal)).toEqual(
      expect.arrayContaining([
        { reason: "No route to goal", url: leaf("guides", 30) },
      ]),
    );
  });
  it("requires the purchase event, ordered steps and a qualifying landing", () => {
    const visits: Visit[] = [
      [guide, offer, goal, "purchase"],
      [guide, offer, goal],
      [guide, dead],
      [home, guide, offer, goal, "purchase"],
    ].map((row) => ({
      date: at,
      events: row.map((url) =>
        url === "purchase"
          ? { url: goal, event: "purchase" }
          : { url, event: "page_view" },
      ),
    }));
    const f = {
      name: "Orders",
      entries: [guide],
      steps: [offer],
      goal,
      event: "purchase",
    };
    expect(measure(visits, f).counts).toEqual([3, 2, 1]);
    expect(measure(visits, { ...f, event: "page_view" }).counts).toEqual([
      3, 2, 2,
    ]);
    expect(transitions(visits).get(offer + "\n" + goal)).toBe(3);
    expect(transitions([]).size).toBe(0);
  });
});
