// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getProperties = vi.fn();
const push = vi.fn();
vi.mock("@/lib/api", () => ({
  getProperties: (...a: unknown[]) => getProperties(...a),
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/properties/3",
  useRouter: () => ({ push }),
}));

import { PropertySwitcher, resetPropertyCache } from "./PropertySwitcher";

const row = (id: number, display_name: string, site_url: string, status = "connected") => ({
  id,
  display_name,
  site_url,
  status,
});
const ITEMS = [
  row(3, "IPTV Premium Europe", "sc-domain:iptv-premium-europe.com"),
  row(5, "Flash Canal", "https://flashcanal.com/"),
  row(8, "Punto Mira", "https://www.puntomira.com/", "pending"),
];

beforeEach(() => {
  resetPropertyCache();
  getProperties.mockResolvedValue({ serviceAccountEmail: "x", items: ITEMS });
  window.history.replaceState(null, "", "/properties/3?days=90");
});
afterEach(cleanup);

const openMenu = () => fireEvent.click(screen.getByRole("button", { name: /switch property/i }));

describe("PropertySwitcher", () => {
  it("shows the current property and lists the workspace properties", async () => {
    render(<PropertySwitcher id={3} name="IPTV Premium Europe" />);
    expect(screen.getByRole("button", { name: /current: IPTV Premium Europe/i })).toBeTruthy();
    openMenu();
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringContaining("IPTV Premium Europe"),
      expect.stringContaining("Flash Canal"),
      expect.stringContaining("Punto Mira"),
    ]);
    expect(options[0].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("combobox"));
  });

  it("filters by domain and opens the match with Enter, keeping the period", async () => {
    render(<PropertySwitcher id={3} name="IPTV Premium Europe" />);
    openMenu();
    await screen.findAllByRole("option");
    const box = screen.getByRole("combobox");
    fireEvent.change(box, { target: { value: "puntomira" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/properties/8?days=90");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("moves with the arrow keys and wraps", async () => {
    render(<PropertySwitcher id={3} name="IPTV Premium Europe" />);
    openMenu();
    await screen.findAllByRole("option");
    const box = screen.getByRole("combobox");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[1].id);
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(box.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[2].id);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/properties/8?days=90");
  });

  it("navigates on click and does nothing for the current property", async () => {
    render(<PropertySwitcher id={3} name="IPTV Premium Europe" />);
    openMenu();
    const options = await screen.findAllByRole("option");
    fireEvent.click(options[0].querySelector("a")!);
    expect(push).not.toHaveBeenCalled();
    openMenu();
    fireEvent.click((await screen.findAllByRole("option"))[1].querySelector("a")!);
    expect(push).toHaveBeenCalledWith("/properties/5?days=90");
  });

  it("closes on Escape and returns focus to the button", async () => {
    render(<PropertySwitcher id={3} name="IPTV Premium Europe" />);
    openMenu();
    await screen.findAllByRole("option");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /switch property/i }));
  });

  it("shows an empty state when nothing matches", async () => {
    render(<PropertySwitcher id={3} name="IPTV Premium Europe" />);
    openMenu();
    await screen.findAllByRole("option");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zzz" } });
    expect(screen.getByText(/No property matches “zzz”/)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(push).not.toHaveBeenCalled();
  });

  it("shows an error with Retry when the list cannot load", async () => {
    getProperties.mockRejectedValueOnce(new Error("Network Error"));
    render(<PropertySwitcher id={3} />);
    // no name yet (page still loading): falls back to the id
    expect(screen.getByRole("button", { name: /Property #3/ })).toBeTruthy();
    openMenu();
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("Network Error"));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));
    expect(getProperties).toHaveBeenCalledTimes(2);
  });

  it("takes the label from the list when the page has no name (error page)", async () => {
    render(<PropertySwitcher id={5} />);
    expect(await screen.findByRole("button", { name: /current: Flash Canal/i })).toBeTruthy();
  });
});
