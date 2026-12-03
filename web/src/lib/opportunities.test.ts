import { describe, expect, it } from "vitest";
import { isOverdue, isRemeasureDue, sanitizeOpportunityFilter, STATUS_LABELS, STATUS_TABS, subjectLabel } from "./opportunities";

describe("opportunities helpers", () => {
  it("labels subjects", () => {
    expect(subjectLabel("property", "")).toBe("Whole property");
    expect(subjectLabel("page", "https://www.iptv-shark.com/iptv-essai-gratuit/")).toBe("/iptv-essai-gratuit/");
    expect(subjectLabel("query", "iptv test")).toBe("“iptv test”");
  });
  it("flags overdue only for live items", () => {
    expect(isOverdue("2000-01-01", "open")).toBe(true);
    expect(isOverdue("2000-01-01", "done")).toBe(false);
    expect(isOverdue(null, "open")).toBe(false);
    expect(isOverdue("2999-01-01", "in_progress")).toBe(false);
  });
});

describe("monitoring and re-measure (MISS-0207)", () => {
  it("has its own status and tab, apart from the active work", () => {
    expect(STATUS_LABELS.monitoring).toBe("Monitoring");
    expect(STATUS_TABS.map((t) => t.value)).toEqual(["active", "open", "in_progress", "monitoring", "done", "dismissed", "all"]);
    expect(sanitizeOpportunityFilter({ status: "monitoring" })).toEqual({ status: "monitoring" });
  });
  it("is due from the planned day on, only while monitored", () => {
    expect(isRemeasureDue("2027-01-02", "monitoring", "2027-01-01")).toBe(false);
    expect(isRemeasureDue("2027-01-02", "monitoring", "2027-01-02")).toBe(true);
    expect(isRemeasureDue("2027-01-02", "monitoring", "2027-01-05")).toBe(true);
    expect(isRemeasureDue("2027-01-02", "open", "2027-01-05")).toBe(false);
    expect(isRemeasureDue(null, "monitoring", "2027-01-05")).toBe(false);
  });
  it("a due date does not make a monitored item overdue twice", () => {
    expect(isOverdue("2000-01-01", "monitoring")).toBe(true);
  });
});

describe("sanitizeOpportunityFilter (MISS-0189)", () => {
  it("keeps a valid filter", () => {
    const f = { status: "open", property_id: 3, rule: "cannibalization", priority: "high", subject: "query", assignee_id: 2 };
    expect(sanitizeOpportunityFilter(f)).toEqual(f);
  });
  it("falls back to the default for junk", () => {
    for (const raw of [null, undefined, "x", 42, [], {}]) expect(sanitizeOpportunityFilter(raw)).toEqual({ status: "active" });
  });
  it("drops unknown keys and values that no longer exist", () => {
    expect(sanitizeOpportunityFilter({ status: "archived", rule: "removed_rule", priority: "urgent", subject: "site", property_id: "3", assignee_id: -1, extra: true })).toEqual({ status: "active" });
    expect(sanitizeOpportunityFilter({ status: "done", rule: "toString" })).toEqual({ status: "done" });
  });
  it("drops a deleted property or assignee once the options are known", () => {
    const f = { status: "open", property_id: 3, assignee_id: 2, rule: "low_ctr" };
    expect(sanitizeOpportunityFilter(f, { propertyIds: [1, 2] })).toEqual({ status: "open", assignee_id: 2, rule: "low_ctr" });
    expect(sanitizeOpportunityFilter(f, { propertyIds: [3], userIds: [9] })).toEqual({ status: "open", property_id: 3, rule: "low_ctr" });
    expect(sanitizeOpportunityFilter(f, { propertyIds: [3], userIds: [2] })).toEqual(f);
  });
});
