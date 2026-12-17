import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { Explorer } from "./LinkMap";
import type { GraphData } from "./graph";

it("opens a deep landing, drills down, filters links and shows confirmed orders only with tracking", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const home = "https://example.org/",
    guide = home + "guides/",
    goal = home + "checkout/",
    at = "2026-10-01";
  const data: GraphData = {
    home,
    metrics: [],
    inventory: [],
    funnels: [
      { name: "Orders", entries: [guide], steps: [], goal, event: "purchase" },
    ],
    visits: [],
    snapshot: {
      at,
      partial: false,
      pages: [home, guide, goal].map((url, i) => ({
        url,
        status: 200,
        at,
        links:
          i === 2
            ? []
            : [
                {
                  to: i === 0 ? guide : goal,
                  anchor: "Read",
                  placement: i ? "body" : "menu",
                },
              ],
      })),
    },
  };
  const el = document.createElement("div");
  const root = createRoot(el);
  const render = () =>
    act(() =>
      root.render(
        <Explorer
          initial={guide}
          period={{ start: at, end: at }}
          data={data}
          site={home}
          post={vi.fn()}
        />,
      ),
    );
  const click = (text: string) =>
    act(() => {
      [...el.querySelectorAll("button")]
        .find((b) => b.textContent === text)!
        .click();
    });
  await render();
  expect(el.textContent).toContain("No tracking data");
  expect(el.querySelectorAll("svg g[role=button]")).toHaveLength(3);
  await act(() => {
    el.querySelector('[aria-label="' + goal + '"]')!.dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
  });
  expect(el.querySelector("strong")?.textContent).toBe(goal);
  await click("Links");
  expect(el.textContent).toContain("Export CSV · 2");
  await act(() => {
    const filter = el.querySelector("select")!;
    filter.value = "menu";
    filter.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(el.textContent).toContain("Export CSV · 1");
  await click("Funnels");
  expect(el.textContent).toContain("1 click");
  expect(el.textContent).not.toContain("Measured funnel");
  data.visits = [
    {
      date: at,
      events: [guide, goal].map((url) => ({ url, event: "page_view" })),
    },
  ];
  await render();
  await act(() => {
    el.querySelector<HTMLInputElement>("input[type=checkbox]")!.click();
  });
  expect(el.textContent).toContain("0 / 1 sessions");
  await act(() => root.unmount());
  vi.unstubAllGlobals();
});
