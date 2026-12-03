// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpportunityDetail, RemeasureResult } from "@/lib/types";

const getOpportunity = vi.fn();
const updateOpportunity = vi.fn();
const remeasureOpportunity = vi.fn();
vi.mock("@/lib/api", () => ({
  getOpportunity: (...a: unknown[]) => getOpportunity(...a),
  updateOpportunity: (...a: unknown[]) => updateOpportunity(...a),
  remeasureOpportunity: (...a: unknown[]) => remeasureOpportunity(...a),
  getProperties: async () => ({ items: [{ id: 22, display_name: "yazzicars.com", site_url: "https://www.yazzicars.com/" }] }),
  listUsers: async () => ({ items: [{ id: 2, name: "Ada" }] }),
  errorMessage: (e: unknown) => String(e),
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "568" }) }));
vi.mock("@/components/AppShell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/AiPromptButton", () => ({ AiPromptButton: () => null }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: ReactNode; href: string }) => <a href={href}>{children}</a> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("react-toastify", () => ({ toast }));

import OpportunityPage from "./page";

const result = (over: Partial<RemeasureResult> = {}): RemeasureResult => ({
  verdict: "recovered",
  summary: "281 impressions in the new window, against 354 before the drop.",
  rule: "impressions_drop",
  target: { metric: "impressions", comparator: "gte", value: 248, baseline: 354 },
  baseline: { period: { start: "2026-10-06", end: "2026-11-02" }, totals: { clicks: 1, impressions: 354 } },
  flagged: { period: { start: "2026-11-03", end: "2026-11-30" }, totals: { clicks: 0, impressions: 54 } },
  after: { period: { start: "2026-12-03", end: "2026-12-30" }, days_available: 28, window_days: 28, totals: { clicks: 3, impressions: 281, ctr: 3 / 281, position: 38.4 } },
  remeasure_at: "2027-01-02",
  measured_at: "2027-01-02T06:45:00.000Z",
  manual: false,
  ...over,
});

const opp = (over: Partial<OpportunityDetail> = {}): OpportunityDetail => ({
  id: 568,
  property_id: 22,
  rule: "impressions_drop",
  subject: "page",
  key_text: "https://www.yazzicars.com/car_city/tangier-en/",
  status: "open",
  priority: "medium",
  score: 65,
  confidence: "medium",
  title: "Possible visibility drop: impressions −85% (354 → 54)",
  reason: "Impressions fell 85%.",
  suggested_action: "Inspect the URL.",
  evidence: {},
  assignee_id: null,
  due_date: null,
  remeasure_at: null,
  remeasure_result: null,
  completed_at: null,
  dismissed_at: null,
  first_seen_at: "2026-12-01T07:30:00.000Z",
  last_seen_at: "2026-12-03T07:30:00.000Z",
  events: [],
  impact: null,
  ...over,
});

describe("opportunity page: monitoring and re-measure (MISS-0207)", () => {
  beforeEach(() => {
    getOpportunity.mockReset();
    updateOpportunity.mockReset();
    remeasureOpportunity.mockReset();
    toast.success.mockReset();
    toast.info.mockReset();
  });
  afterEach(cleanup);

  it("an open item offers Start monitoring and shows no re-measure controls", async () => {
    getOpportunity.mockResolvedValue(opp());
    updateOpportunity.mockResolvedValue(opp({ status: "monitoring", remeasure_at: "2027-01-02" }));
    render(<OpportunityPage />);
    const start = await screen.findByRole("button", { name: "Start monitoring" });
    expect(screen.queryByLabelText("Re-measure on")).toBeNull();
    expect(screen.queryByRole("button", { name: "Re-measure now" })).toBeNull();
    fireEvent.click(start);
    await waitFor(() => expect(updateOpportunity).toHaveBeenCalledWith(568, { status: "monitoring" }));
    // the planned day chosen by the API appears, editable
    expect(((await screen.findByLabelText("Re-measure on")) as HTMLInputElement).value).toBe("2027-01-02");
    expect(screen.queryByRole("button", { name: "Start monitoring" })).toBeNull();
  });

  it("a monitored item can move its day and be re-measured now", async () => {
    getOpportunity.mockResolvedValue(opp({ status: "monitoring", remeasure_at: "2027-01-02" }));
    updateOpportunity.mockResolvedValue(opp({ status: "monitoring", remeasure_at: "2027-01-09" }));
    remeasureOpportunity.mockResolvedValue({ applied: true, opportunity: opp({ status: "done", remeasure_result: result(), completed_at: "2027-01-02T06:45:00.000Z" }) });
    render(<OpportunityPage />);
    fireEvent.change(await screen.findByLabelText("Re-measure on"), { target: { value: "2027-01-09" } });
    await waitFor(() => expect(updateOpportunity).toHaveBeenCalledWith(568, { remeasure_at: "2027-01-09" }));
    fireEvent.click(await screen.findByRole("button", { name: "Re-measure now" }));
    await waitFor(() => expect(remeasureOpportunity).toHaveBeenCalledWith(568));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Re-measure: recovered"));
    // the result card: verdict, the three periods, the line, the caveat
    expect(await screen.findByText("Recovered")).toBeTruthy();
    expect(screen.getByText(/281 impressions in the new window/)).toBeTruthy();
    expect(screen.getByText(/Before \(2026-10-06 → 2026-11-02\)/)).toBeTruthy();
    expect(screen.getByText(/Flagged \(2026-11-03 → 2026-11-30\)/)).toBeTruthy();
    expect(screen.getByText(/Now \(2026-12-03 → 2026-12-30\)/)).toBeTruthy();
    expect(screen.getByText(/248 impressions or more \(baseline 354\)/)).toBeTruthy();
    expect(screen.getByText(/does not prove the cause/)).toBeTruthy();
    // no longer monitored: the controls are gone
    expect(screen.queryByRole("button", { name: "Re-measure now" })).toBeNull();
  });

  it("an early run says the data is not there yet and keeps the plan", async () => {
    const waiting = opp({
      status: "monitoring",
      remeasure_at: "2027-01-02",
      remeasure_result: result({ verdict: "insufficient_data", summary: "Only 10 of the 28 days of the new window have data yet.", manual: true, after: { period: { start: "2026-12-03", end: "2026-12-30" }, days_available: 10, window_days: 28, totals: { clicks: 1, impressions: 100, ctr: 0.01, position: 40 } } }),
    });
    getOpportunity.mockResolvedValue(opp({ status: "monitoring", remeasure_at: "2027-01-02" }));
    remeasureOpportunity.mockResolvedValue({ applied: true, opportunity: waiting });
    render(<OpportunityPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Re-measure now" }));
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith("Not enough data yet: the planned date is kept."));
    expect(await screen.findByText("Not enough data yet")).toBeTruthy();
    expect(screen.getByText(/10 of 28 days/)).toBeTruthy();
    expect((screen.getByLabelText("Re-measure on") as HTMLInputElement).value).toBe("2027-01-02");
  });

  it("history lines read naturally", async () => {
    getOpportunity.mockResolvedValue(
      opp({
        events: [
          { id: 1, user_id: 2, type: "remeasure_scheduled", payload: { from: null, to: "2027-01-02", default: true }, created_at: "2026-12-03T09:00:00.000Z" },
          { id: 2, user_id: null, type: "remeasured", payload: { verdict: "insufficient_data", manual: false, next_remeasure_at: "2027-01-09" }, created_at: "2027-01-02T06:45:00.000Z" },
          { id: 3, user_id: null, type: "remeasured", payload: { verdict: "not_recovered", manual: false }, created_at: "2027-01-09T06:45:00.000Z" },
        ],
      }),
    );
    render(<OpportunityPage />);
    expect(await screen.findByText(/Ada planned the re-measure for 2027-01-02/)).toBeTruthy();
    expect(screen.getByText("Spider re-measured: not enough data yet, next try on 2027-01-09")).toBeTruthy();
    expect(screen.getByText("Spider re-measured: not recovered")).toBeTruthy();
  });
});
