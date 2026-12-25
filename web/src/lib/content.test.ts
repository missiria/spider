import { describe, expect, it } from "vitest";
import {
  barWidths,
  contentTable,
  exactUrlRegex,
  pageType,
  patternSentence,
  positionChange,
  shortUrl,
  signedInt,
  signedPct,
  signedPp,
  stateLabel,
  toCsv,
  type ContentRow,
} from "./content";

const row = (over: Partial<ContentRow> = {}): ContentRow => ({
  url: "https://www.example.com/pricing/",
  title: "Pricing",
  state: "changed",
  current: { clicks: 493, impressions: 9000, ctr: 493 / 9000, position: 4.1 },
  previous: { clicks: 930, impressions: 9100, ctr: 930 / 9100, position: 4.0 },
  delta: {
    clicks: -437,
    clicks_pct: -0.47,
    impressions: -100,
    impressions_pct: -0.011,
    ctr_pp: -4.74,
    position: 0.1,
  },
  ...over,
});

describe("content helpers", () => {
  it("short URL keeps path and query", () => {
    expect(shortUrl("https://www.x.com/blog/a/?p=1")).toBe("/blog/a/?p=1");
    expect(shortUrl("https://www.x.com")).toBe("/");
    expect(shortUrl("not a url")).toBe("not a url");
  });

  it("guesses a page type for the fallback icon", () => {
    expect(pageType("https://x.com/")).toBe("home");
    expect(pageType("https://x.com/fr/")).toBe("home");
    expect(pageType("https://x.com/blog/post/")).toBe("blog");
    expect(pageType("https://x.com/tarifs-ott-premium/")).toBe("product");
    expect(pageType("https://x.com/app/xtream-player/")).toBe("app");
    expect(pageType("https://x.com/contact/")).toBe("page");
  });

  it("signed numbers never hide a small dip", () => {
    expect(signedInt(-437)).toBe("−437");
    expect(signedInt(105)).toBe("+105");
    expect(signedInt(0)).toBe("0");
    expect(signedPct(-0.0053)).toBe("−<1%");
    expect(signedPct(1.27)).toBe("+127%");
    expect(signedPct(null)).toBe("—");
    expect(signedPp(-4.74)).toBe("−4.7 pp");
  });

  it("position change reads lower as better", () => {
    expect(positionChange(-0.8)).toBe("0.8 better");
    expect(positionChange(1.2)).toBe("1.2 worse");
    expect(positionChange(null)).toBe("—");
  });

  it("pattern sentence describes, never explains", () => {
    const s = patternSentence(row());
    expect(s).toMatch(
      /^Impressions held \(−1%\), CTR fell 4\.7 pp, average position was stable\./,
    );
    expect(
      patternSentence(
        row({ delta: { ...row().delta!, impressions_pct: -0.3 } }),
      ),
    ).toMatch(/^Impressions fell 30%/);
    expect(s).toContain("not its cause");
    expect(s).not.toMatch(/because|due to|caused/i);
    expect(
      patternSentence(
        row({ previous: null, delta: null, state: "no_history" }),
      ),
    ).toMatch(/No complete comparison/);
    expect(patternSentence(row({ state: "new" }))).toMatch(
      /no impressions in the previous period/,
    );
  });

  it("state labels give words beside colour", () => {
    expect(stateLabel(row())).toBe("Down");
    expect(stateLabel(row({ state: "new" }))).toBe("New");
    expect(stateLabel(row({ state: "no_history" }))).toBe("No comparison");
  });

  it("exact URL regex escapes metacharacters", () => {
    const re = new RegExp(exactUrlRegex("https://x.com/a.b/?q=1+2"));
    expect(re.test("https://x.com/a.b/?q=1+2")).toBe(true);
    expect(re.test("https://x.com/aXb/?q=1+2")).toBe(false);
  });

  it("bars scale to the larger period", () => {
    expect(barWidths(50, 100)).toEqual({ cur: 0.5, prev: 1 });
    expect(barWidths(0, null)).toEqual({ cur: 0, prev: 0 });
  });

  it("export table carries the change columns and quotes CSV", () => {
    const t = contentTable(
      "losing",
      [row({ title: 'Pricing, "plans"' })],
      { start: "2026-11-01", end: "2026-11-28" },
      { start: "2026-10-04", end: "2026-10-31" },
    );
    expect(t.columns.map((c) => c.label)).toContain("Click change");
    expect(t.rows[0][5]).toBe(-437);
    const csv = toCsv(t);
    expect(csv.split("\r\n")[1]).toContain('"Pricing, ""plans"""');
  });
});
