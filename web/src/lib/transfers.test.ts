import { describe, expect, it } from "vitest";
import { acceptPath, chipFor, isTransferNext } from "./transfers";

const CODE = "a".repeat(43);

describe("transfer helpers (MISS-0204)", () => {
  it("only an accept path travels as next", () => {
    expect(isTransferNext(acceptPath(CODE))).toBe(true);
    expect(isTransferNext("/properties")).toBe(false);
    expect(isTransferNext(`//evil.test${acceptPath(CODE)}`)).toBe(false);
    expect(isTransferNext(`${acceptPath(CODE)}&x=1`)).toBe(false);
    expect(isTransferNext(null)).toBe(false);
  });

  it("a pending invitation whose mail did not leave is its own state", () => {
    expect(chipFor({ status: "pending", delivery_status: "sent" })).toBe(
      "pending",
    );
    expect(chipFor({ status: "pending", delivery_status: "failed" })).toBe(
      "delivery_failed",
    );
    expect(chipFor({ status: "completed", delivery_status: "failed" })).toBe(
      "completed",
    );
  });
});
