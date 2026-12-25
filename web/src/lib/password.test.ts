import { describe, expect, it } from "vitest";
import { PASSWORD_RULE, generatePassword } from "./password";

describe("generatePassword", () => {
  it("always satisfies the password rule and never repeats", () => {
    const all = Array.from({ length: 200 }, () => generatePassword());
    for (const p of all) {
      expect(p).toHaveLength(16);
      expect(p).toMatch(PASSWORD_RULE);
    }
    expect(new Set(all).size).toBe(all.length);
  });
});
