// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContentRow, ContentSummary } from "@/lib/content";

const getContent = vi.fn();
const getPageQueries = vi.fn();
vi.mock("@/lib/api", () => ({
  getContent: (...a: unknown[]) => getContent(...a),
  getPageQueries: (...a: unknown[]) => getPageQueries(...a),
}));

import { ContentPerformance } from "./ContentPerformance";

const U = (p: string) => `https://www.example.com/${p}`;
const r = (
  path: string,
  cur: number,
  prev: number | null,
  title: string | null = null,
): ContentRow => ({
  url: U(path),
  title,
  state: prev === null ? "no_history" : "changed",
  current: { clicks: cur, impressions: cur * 20, ctr: 0.05, position: 4 },
  previous:
    prev === null
      ? null
      : { clicks: prev, impressions: prev * 20, ctr: 0.05, position: 4 },
  delta:
    prev === null
      ? null
      : {
          clicks: cur - prev,
          clicks_pct: prev ? (cur - prev) / prev : null,
          impressions: (cur - prev) * 20,
          impressions_pct: 0,
          ctr_pp: 0,
          position: 0,
        },
});

const PERIOD = { start: "2026-11-01", end: "2026-11-28" };
const PREV = { start: "2026-10-04", end: "2026-10-31" };
const summary = (over: Partial<ContentSummary> = {}): ContentSummary => {
  const top = [
    r("downloader/", 940, 945, "Downloader"),
    r("pricing/", 493, 930, "Pricing"),
    r("demo/", 188, 83, null),
  ];
  return {
    mode: "summary",
    period: PERIOD,
    previousPeriod: PREV,
    comparison: {
      complete: true,
      expected_days: 28,
      current_days: 28,
      previous_days: 28,
      reason: null,
      message: null,
    },
    thresholds: {
      min_impressions: 200,
      min_ctr_drop_pp: 1,
      min_ctr_drop_rel: 0.2,
      max_position_change: 1,
      low_volume_impressions: 1000,
    },
    totals: { current_clicks: 1621, previous_clicks: 1958, urls: 3 },
    lists: {
      top: { rows: top, total: 3 },
      gaining: { rows: [top[2]], total: 1 },
      losing: { rows: [top[1], top[0]], total: 2 },
      opportunities: { rows: [], total: 0 },
    },
    highlights: { gain: top[2], loss: top[1] },
    ...over,
  };
};

const props = (over: Record<string, unknown> = {}) => ({
  id: 3,
  params: { days: 28 },
  filters: {},
  onViewAll: vi.fn(),
  onQueries: vi.fn(),
  onLinks: vi.fn(),
  ...over,
});

beforeEach(() => {
  getContent.mockReset();
  getPageQueries.mockReset();
});
afterEach(cleanup);

describe("ContentPerformance", () => {
  it("renders top rows with title fallback, both ranges and highlight shortcuts in one request", async () => {
    getContent.mockResolvedValue(summary());
    render(<ContentPerformance {...props()} />);
    expect(await screen.findByText("Downloader")).toBeTruthy();
    // missing title → short path
    expect(screen.getAllByText("/demo/").length).toBeGreaterThan(0);
    expect(screen.getByText(/2026-11-01 → 2026-11-28/)).toBeTruthy();
    expect(screen.getByText(/2026-10-04 → 2026-10-31/)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /biggest gain.*\+105/i }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /biggest loss.*−437/i }),
    ).toBeTruthy();
    expect(getContent).toHaveBeenCalledTimes(1);
    expect(getPageQueries).not.toHaveBeenCalled();
  });

  it("tabs switch with arrow keys and losing is led by the largest absolute drop", async () => {
    getContent.mockResolvedValue(summary());
    render(<ContentPerformance {...props()} />);
    const top = await screen.findByRole("tab", { name: /top/i });
    fireEvent.keyDown(top, { key: "ArrowRight" });
    expect(
      screen
        .getByRole("tab", { name: /gaining/i })
        .getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.keyDown(screen.getByRole("tab", { name: /gaining/i }), {
      key: "ArrowRight",
    });
    const losing = screen.getByRole("tab", { name: /losing/i });
    expect(losing.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(losing);
    const rows = screen.getAllByRole("button", { expanded: false });
    expect(rows[0].textContent).toContain("Pricing");
    expect(rows[0].textContent).toContain("−437");
  });

  it("expanding a row loads its queries once, on demand", async () => {
    getContent.mockResolvedValue(summary());
    getPageQueries.mockResolvedValue({
      url: U("pricing/"),
      period: PERIOD,
      previousPeriod: PREV,
      comparison: summary().comparison,
      queries: [
        {
          query: "iptv pricing",
          current: { clicks: 100, impressions: 1000, ctr: 0.1, position: 3 },
          previous: { clicks: 300, impressions: 1100, ctr: 0.27, position: 3 },
          delta_clicks: -200,
        },
      ],
      query_coverage: {
        current: 0.6,
        previous: 0.7,
        partial: true,
        note: "Partial: Google hides anonymised queries.",
      },
    });
    render(<ContentPerformance {...props()} />);
    const row = (await screen.findByText("Pricing")).closest("button")!;
    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(await screen.findByText("iptv pricing")).toBeTruthy();
    expect(screen.getByText(/Partial: Google hides/)).toBeTruthy();
    expect(screen.getByText(/not its cause/)).toBeTruthy();
    fireEvent.click(row); // collapse
    fireEvent.click(row); // expand again: cached
    expect(getPageQueries).toHaveBeenCalledTimes(1);
    expect(getPageQueries).toHaveBeenCalledWith(3, { days: 28 }, U("pricing/"));
  });

  it("asks again when a row whose queries failed is opened again", async () => {
    getContent.mockResolvedValue(summary());
    getPageQueries
      .mockRejectedValueOnce({
        response: { data: { message: "Try again in a minute." } },
      })
      .mockResolvedValueOnce({
        queries: [],
        query_coverage: {
          current: null,
          previous: null,
          partial: false,
          note: null,
        },
      });
    render(<ContentPerformance {...props()} />);
    const row = (await screen.findByText("Pricing")).closest("button")!;
    fireEvent.click(row);
    await screen.findByText("Try again in a minute.");
    fireEvent.click(row); // closing asks nothing
    expect(getPageQueries).toHaveBeenCalledTimes(1);
    fireEvent.click(row);
    expect(await screen.findByText(/returned no query/)).toBeTruthy();
    expect(screen.queryByText("Try again in a minute.")).toBeNull();
    expect(getPageQueries).toHaveBeenCalledTimes(2);
  });

  it("links to the page filter and the internal link map with the URL", async () => {
    getContent.mockResolvedValue(summary());
    getPageQueries.mockResolvedValue({
      queries: [],
      query_coverage: {
        current: null,
        previous: null,
        partial: false,
        note: null,
      },
    });
    const p = props();
    render(<ContentPerformance {...p} />);
    fireEvent.click((await screen.findByText("Pricing")).closest("button")!);
    fireEvent.click(screen.getByRole("button", { name: /internal links/i }));
    expect(p.onLinks).toHaveBeenCalledWith(U("pricing/"));
    fireEvent.click(
      screen.getByRole("button", { name: /filter the property to this page/i }),
    );
    expect(p.onQueries).toHaveBeenCalledWith(U("pricing/"));
    fireEvent.click(screen.getByRole("button", { name: /view all top/i }));
    expect(p.onViewAll).toHaveBeenCalledWith("top");
  });

  it("a stale answer for the previous filter is never painted", async () => {
    let resolveOld!: (v: ContentSummary) => void;
    getContent.mockImplementationOnce(
      () => new Promise((res) => (resolveOld = res)),
    );
    getContent.mockResolvedValueOnce(
      summary({
        lists: {
          ...summary().lists!,
          top: { rows: [r("new-filter/", 5, 4, "New filter page")], total: 1 },
        },
      }),
    );
    const { rerender } = render(<ContentPerformance {...props()} />);
    rerender(
      <ContentPerformance {...props({ filters: { include_page: "/es/" } })} />,
    );
    expect(await screen.findByText("New filter page")).toBeTruthy();
    await act(async () => resolveOld(summary()));
    expect(screen.queryByText("Downloader")).toBeNull();
    expect(screen.getByText("New filter page")).toBeTruthy();
  });

  it("incomplete history: banner, no changes, no false losses", async () => {
    const msg =
      "Page rows are stored for 12 of 90 days in 2026-08-03 → 2026-10-31.";
    getContent.mockResolvedValue(
      summary({
        comparison: {
          complete: false,
          expected_days: 90,
          current_days: 90,
          previous_days: 12,
          reason: "missing_previous",
          message: msg,
        },
        lists: {
          top: { rows: [r("pricing/", 493, null, "Pricing")], total: 1 },
          gaining: { rows: [], total: 0 },
          losing: { rows: [], total: 0 },
          opportunities: { rows: [], total: 0 },
        },
        highlights: { gain: null, loss: null },
      }),
    );
    render(<ContentPerformance {...props()} />);
    expect(await screen.findByText(msg)).toBeTruthy();
    expect(screen.getAllByText(/no comparison/i).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("tab", { name: /losing/i }));
    expect(screen.getByText(/changes are hidden/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /biggest loss/i })).toBeNull();
  });

  it("cross-dimension filter shows the reason instead of rows", async () => {
    getContent.mockResolvedValue({
      ...summary(),
      lists: undefined,
      highlights: undefined,
      unavailable: {
        reason: "cross_dimension",
        message: "Not available while a query filter is active.",
      },
    });
    render(
      <ContentPerformance {...props({ filters: { include_query: "iptv" } })} />,
    );
    await waitFor(() =>
      expect(
        screen.getByText(/Not available while a query filter/),
      ).toBeTruthy(),
    );
  });
});
