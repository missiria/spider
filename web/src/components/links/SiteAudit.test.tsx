import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi, afterEach } from "vitest";
import { audit, csv } from "./audit";
import { graph, GraphData, Page } from "./graph";
import { api } from "@/lib/api";
import { Explorer, LinkMap } from "./LinkMap";

const home = "https://example.org/",
  at = "2026-12-17";
const image = home + "photo.jpg";
function page(slug: string, status = 200): Page {
  return { url: home + slug, at, status, links: [] };
}
function sample(): GraphData {
  const sources = [page(""), page("blog")].map((p, i) => ({
    ...p,
    links: [
      {
        to: home + (i ? "old" : "gone"),
        anchor: "=SUM(1,2)",
        placement: "body",
      },
    ],
    imageAudit: {
      checked: 1,
      findings: [{ url: image, kind: "missing" as const, placement: "body" }],
    },
  }));
  return {
    home,
    inventory: [],
    metrics: [],
    visits: [],
    funnels: [],
    snapshot: {
      at,
      partial: true,
      pages: [
        ...sources,
        { ...page("old", 301), redirect: home + "gone" },
        page("gone", 404),
        page("blocked", 403),
        page("throttled", 429),
        page("offline", 0),
        page("server", 500),
      ],
    },
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it("counts unique URLs, retains referring anchors and separates refused or failed requests", () => {
  const result = audit(graph(sample()));
  expect(result.counts).toEqual({
    missing: 1,
    empty: 0,
    blocked: 2,
    failed: 1,
    server: 1,
    broken: 1,
  });
  expect(result.checked).toBe(2);
  const broken = result.findings.filter((f) => f.kind === "broken");
  expect(broken).toHaveLength(2);
  expect(broken[1]).toMatchObject({
    url: home + "gone",
    via: home + "old",
    source: home + "blog",
    status: "404",
  });
  expect(csv(broken)).toContain('"\'=SUM(1,2)"');
  expect(csv(broken)).not.toContain(image);
});
it("does not represent old snapshots as passing image checks", () => {
  const data = sample();
  data.snapshot!.pages = [page("")];
  expect(audit(graph(data)).legacy).toBe(true);
});
it("opens Issues directly, filters by category and drills down to a referring page", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  await act(() =>
    root.render(
      <Explorer
        auditMode
        initial=""
        data={sample()}
        site={home}
        period={{ start: at, end: at }}
        post={vi.fn()}
      />,
    ),
  );
  const click = async (label: string) => {
    await act(() => {
      [...el.querySelectorAll("button")]
        .find((b) => b.textContent?.startsWith(label))!
        .click();
    });
  };
  expect(el.querySelector("nav [aria-pressed=true]")?.textContent).toBe(
    "Issues",
  );
  await click("Missing alt attribute");
  expect(el.querySelectorAll("tbody tr")).toHaveLength(2);
  expect(el.textContent).toContain("Export CSV · 2");
  expect(el.textContent).not.toContain("404");
  await click("View page flow");
  expect(el.querySelector("strong")?.textContent).toBe(home);
  await act(() => root.unmount());
});
it("starts a scan for the open property, polls progress and reloads the completed snapshot", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const get = vi
    .spyOn(api, "get")
    .mockResolvedValueOnce({ data: { ...sample(), snapshot: null } })
    .mockResolvedValueOnce({ data: { running: false, count: 8 } })
    .mockResolvedValueOnce({ data: sample() });
  const post = vi
    .spyOn(api, "post")
    .mockResolvedValueOnce({ data: { running: true, count: 0 } });
  const el = document.createElement("div");
  const root = createRoot(el);
  await act(async () => {
    root.render(
      <LinkMap
        id={37}
        initial=""
        site={home}
        period={{ start: at, end: at }}
        filters={{}}
        close={vi.fn()}
        auditMode
      />,
    );
  });
  expect(post).not.toHaveBeenCalled();
  await act(async () => {
    [...el.querySelectorAll("button")]
      .find((b) => b.textContent === "Scan property")!
      .click();
  });
  expect(post).toHaveBeenCalledWith("/properties/37/links/crawl", {});
  expect(el.textContent).toContain("Scanning · 0");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(get).toHaveBeenNthCalledWith(2, "/properties/37/links/progress");
  expect(get.mock.calls[2][0]).toBe("/properties/37/links");
  expect(el.textContent).toContain("Scan again");
  expect(el.textContent).toContain("Missing alt attribute");
  await act(() => root.unmount());
});
