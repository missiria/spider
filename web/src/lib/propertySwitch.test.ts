import { describe, expect, it } from "vitest";
import { filterProperties, periodFromSearch, periodSearch, propertyHost, switchHref } from "./propertySwitch";

const P = [
  { id: 3, display_name: "IPTV Premium Europe", site_url: "sc-domain:iptv-premium-europe.com" },
  { id: 5, display_name: "Flash Canal", site_url: "https://flashcanal.com/" },
  { id: 8, display_name: "Punto Mira", site_url: "https://www.puntomira.com/" },
];

describe("propertyHost", () => {
  it("strips scheme, sc-domain prefix and trailing slash", () => {
    expect(propertyHost("sc-domain:x.com")).toBe("x.com");
    expect(propertyHost("https://www.x.com/")).toBe("www.x.com");
  });
});

describe("filterProperties", () => {
  it("returns everything for an empty or blank query", () => {
    expect(filterProperties(P, "")).toEqual(P);
    expect(filterProperties(P, "   ")).toEqual(P);
  });
  it("matches the name, case-insensitively", () => {
    expect(filterProperties(P, "flash").map((p) => p.id)).toEqual([5]);
    expect(filterProperties(P, "PREMIUM").map((p) => p.id)).toEqual([3]);
  });
  it("matches the domain, including sc-domain properties", () => {
    expect(filterProperties(P, "puntomira.com").map((p) => p.id)).toEqual([8]);
    expect(filterProperties(P, "premium-europe").map((p) => p.id)).toEqual([3]);
  });
  it("returns nothing when no property matches", () => {
    expect(filterProperties(P, "nope")).toEqual([]);
  });
});

describe("period in the URL", () => {
  it("round-trips presets and custom ranges", () => {
    for (const p of [
      { kind: "preset", days: 90 },
      { kind: "custom", start: "2026-11-01", end: "2026-11-30" },
    ] as const) {
      expect(periodFromSearch(periodSearch(p))).toEqual(p);
    }
  });
  it("keeps the default period out of the URL", () => {
    expect(periodSearch({ kind: "preset", days: 28 })).toBe("");
    expect(periodFromSearch("")).toEqual({ kind: "preset", days: 28 });
  });
  it("falls back to the default on odd values", () => {
    expect(periodFromSearch("?days=abc")).toEqual({ kind: "preset", days: 28 });
    expect(periodFromSearch("?days=9999")).toEqual({ kind: "preset", days: 28 });
    expect(periodFromSearch("?start=2026-12-01&end=2026-11-01")).toEqual({ kind: "preset", days: 28 });
  });
});

describe("switchHref", () => {
  it("opens the overview of the target and keeps the date range only", () => {
    expect(switchHref(5, "/properties/3", "?days=90&include_page=foo")).toBe("/properties/5?days=90");
    expect(switchHref(5, "/properties/3", "?start=2026-11-01&end=2026-11-30")).toBe(
      "/properties/5?start=2026-11-01&end=2026-11-30",
    );
    expect(switchHref(5, "/properties/3", "")).toBe("/properties/5");
  });
  it("stays on page indexing and drops the property-specific scope and drill-downs", () => {
    expect(switchHref(5, "/properties/3/indexing", "?scope=sitemap&detail=x")).toBe("/properties/5/indexing");
    expect(switchHref(5, "/properties/3/indexing/reasons/abc", "")).toBe("/properties/5/indexing");
    expect(switchHref(5, "/properties/3/indexing/urls/abc", "")).toBe("/properties/5/indexing");
  });
});
