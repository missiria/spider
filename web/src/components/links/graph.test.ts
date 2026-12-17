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
