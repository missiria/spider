// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { FleetSeries } from "@/lib/types";
import { FleetChart } from "./FleetChart";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
afterEach(cleanup);

const points: FleetSeries["points"] = [
  { date: "2026-10-01", total: 1200, "1": 1200 },
  { date: "2026-10-02", total: 7, "1": 0, "2": 7 },
];
const series: FleetSeries = {
  period: {} as FleetSeries["period"],
  properties: [
    { id: 1, display_name: "One" },
    { id: 2, display_name: "Two" },
  ],
  points,
};

describe("chart data table (MISS-0092)", () => {
  it("gives the values of the visible series, and follows the legend", () => {
    render(<FleetChart series={series} topIds={[1]} />);
    expect(screen.queryByRole("table")).toBeNull();

    const button = screen.getByRole("button", { name: "Show data table" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");

    const table = screen.getByRole("table", {
      name: "Daily clicks per property",
    });
    const cells = () =>
      within(table)
        .getAllByRole("row")
        .map((r) => [...r.children].map((c) => c.textContent));
    expect(cells()).toEqual([
      ["Date", "Fleet total", "One"],
      ["2026-10-01", "1,200", "1,200"],
      ["2026-10-02", "7", "0"],
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Two" }));
    // a day without data stays "—", never 0
    expect(cells()[1]).toEqual(["2026-10-01", "1,200", "1,200", "—"]);
  });
});
