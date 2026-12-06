// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = { getPropertyIndexing: vi.fn() };
vi.mock("@/lib/api", () => ({
  getPropertyIndexing: (...a: unknown[]) => api.getPropertyIndexing(...a),
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { IndexingButton } from "./IndexingButton";

const reason = (r: string, pages: number, intent = "likely_defect", group = "not_indexed") => ({
  reason: r,
  reason_hash: `h-${r.length}-${pages}`,
  source: "Website",
  group,
  intent,
  validation: null,
  pages,
  trend: [],
});

const dataset = (reasons: ReturnType<typeof reason>[], inspected = 148) => ({
  reasons: [],
  report: null,
  live: {
    source: "url_inspection_api",
    last_update: "2026-11-26",
    tracked_urls: 148,
    inspected_urls: inspected,
    totals: null,
    trend: [],
    reasons,
  },
});

const ISSUES = dataset([
  reason("Crawled - currently not indexed", 5),
  reason("URL is unknown to Google", 81),
  reason("Discovered - currently not indexed", 3),
  reason("Submitted and indexed", 59, "expected", "indexed"),
  reason("Alternate page with proper canonical tag", 7, "expected"),
]);
const CLEAN = dataset([reason("Submitted and indexed", 148, "expected", "indexed")]);

const renderBtn = (refreshKey = "a") =>
  render(<IndexingButton propertyId={17} propertyName="IPTV Shark" siteUrl="sc-domain:iptv-shark.com" refreshKey={refreshKey} />);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("IndexingButton", () => {
  it("shows the live critical count and opens the details modal", async () => {
    api.getPropertyIndexing.mockResolvedValue(ISSUES);
    renderBtn();
    const cta = await screen.findByRole("button", { name: /Indexing issues: 89 pages/ });
    expect(screen.getByTestId("indexing-badge").textContent).toBe("89");

    fireEvent.click(cta);
    const dialog = await screen.findByRole("dialog", { name: "Page indexing" });
    const d = within(dialog);
    expect(d.getByText(/IPTV Shark/)).toBeTruthy();
    expect(d.getByText("89 pages not indexed for a critical reason")).toBeTruthy();
    const links = d.getAllByRole("link");
    const reasons = links.slice(0, 3).map((a) => [a.textContent, a.getAttribute("href")]);
    expect(reasons).toEqual([
      ["URL is unknown to Google81", "/properties/17/indexing/urls?coverage=URL%20is%20unknown%20to%20Google"],
      ["Crawled - currently not indexed5", "/properties/17/indexing/urls?coverage=Crawled%20-%20currently%20not%20indexed"],
      ["Discovered - currently not indexed3", "/properties/17/indexing/urls?coverage=Discovered%20-%20currently%20not%20indexed"],
    ]);
    expect(d.getByRole("link", { name: "Open Page indexing" }).getAttribute("href")).toBe("/properties/17/indexing");
    expect(d.getByText(/Google URL Inspection, 148 of 148 tracked URLs, last update 2026-11-26\./)).toBeTruthy();
    expect(d.getByText(/request indexing in Search Console/)).toBeTruthy();
  });

  it("shows no warning or count when there is no critical issue", async () => {
    api.getPropertyIndexing.mockResolvedValue(CLEAN);
    renderBtn();
    const cta = await screen.findByRole("button", { name: "Page indexing" });
    await waitFor(() => expect(api.getPropertyIndexing).toHaveBeenCalled());
    expect(screen.queryByTestId("indexing-badge")).toBeNull();
    expect(cta.className).not.toMatch(/danger/);
    fireEvent.click(cta);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("No critical indexing issues")).toBeTruthy();
    expect(within(dialog).queryByText(/request indexing/)).toBeNull();
  });

  it("falls back to the imported report links when nothing is inspected", async () => {
    api.getPropertyIndexing.mockResolvedValue({
      ...dataset([], 0),
      report: { report_date: "2026-11-20" },
      reasons: [{ ...reason("Server error (5xx)", 4), reason_hash: "abc" }],
    });
    renderBtn();
    fireEvent.click(await screen.findByRole("button", { name: /Indexing issues: 4 pages/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("link", { name: /Server error/ }).getAttribute("href")).toBe("/properties/17/indexing/reasons/abc");
    expect(within(dialog).getByText(/Search Console export of 2026-11-20\./)).toBeTruthy();
  });

  it("shows the error in the modal and keeps the button neutral", async () => {
    api.getPropertyIndexing.mockRejectedValue(new Error("boom"));
    renderBtn();
    await waitFor(() => expect(api.getPropertyIndexing).toHaveBeenCalled());
    const cta = screen.getByRole("button", { name: "Page indexing" });
    expect(cta.className).not.toMatch(/danger/);
    fireEvent.click(cta);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/Could not load Page indexing data: boom/)).toBeTruthy();
  });

  it("closes on Escape and returns focus to the button", async () => {
    api.getPropertyIndexing.mockResolvedValue(ISSUES);
    renderBtn();
    const cta = await screen.findByRole("button", { name: /Indexing issues/ });
    cta.focus();
    fireEvent.click(cta);
    await screen.findByRole("dialog");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(cta);
  });

  it("refetches when the refresh key changes (after a sync)", async () => {
    api.getPropertyIndexing.mockResolvedValue(ISSUES);
    const { rerender } = renderBtn("before");
    await screen.findByTestId("indexing-badge");
    api.getPropertyIndexing.mockResolvedValue(CLEAN);
    rerender(<IndexingButton propertyId={17} propertyName="IPTV Shark" siteUrl="sc-domain:iptv-shark.com" refreshKey="after" />);
    await waitFor(() => expect(screen.queryByTestId("indexing-badge")).toBeNull());
    expect(api.getPropertyIndexing).toHaveBeenCalledTimes(2);
  });
});
