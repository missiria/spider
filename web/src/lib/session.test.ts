import { describe, expect, it } from "vitest";
import {
  MAX_ACCOUNTS,
  addAccount,
  findAccount,
  hasRoomFor,
  parseAccounts,
  readClaims,
  removeAccount,
  serializeAccounts,
} from "./session";

const b64url = (value: unknown) =>
  btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** A token shaped like the API's: only the payload matters here. */
const token = (id: number, email: string, exp = 2_000_000_000, salt = "s") =>
  `${b64url({ alg: "HS256" })}.${b64url({ sub: id, email, exp })}.${salt}`;

const NOW = 1_900_000_000;

describe("readClaims", () => {
  it("reads id, lower-cased email and expiry", () => {
    expect(readClaims(token(7, "Ada@Example.com", 123))).toEqual({
      id: 7,
      email: "ada@example.com",
      exp: 123,
    });
  });

  it("rejects anything that is not one of our tokens", () => {
    for (const bad of ["", "abc", "a.b.c", `x.${b64url({ sub: "x" })}.y`]) {
      expect(readClaims(bad)).toBeNull();
    }
    expect(readClaims(`x.${b64url({ sub: 0, email: "a@b.co" })}.y`)).toBeNull();
  });
});

describe("accounts cookie", () => {
  it("round-trips and keeps one entry per account", () => {
    const a = token(1, "a@x.co");
    const b = token(2, "b@x.co");
    const raw = serializeAccounts([a, b, token(1, "a@x.co", 5, "dup")]);
    expect(parseAccounts(raw)).toEqual([a, b]);
  });

  it("drops unreadable entries and never returns more than the limit", () => {
    expect(parseAccounts("garbage|also.garbage")).toEqual([]);
    expect(parseAccounts(undefined)).toEqual([]);
    const many = Array.from({ length: 9 }, (_, i) =>
      token(i + 1, `u${i}@x.co`),
    );
    expect(parseAccounts(serializeAccounts(many))).toHaveLength(MAX_ACCOUNTS);
  });
});

describe("addAccount", () => {
  it("appends a new account", () => {
    const a = token(1, "a@x.co");
    const b = token(2, "b@x.co");
    expect(addAccount([a], b, NOW)).toEqual([a, b]);
  });

  it("replaces the token of an account that signs in again, in place", () => {
    const a = token(1, "a@x.co");
    const b = token(2, "b@x.co");
    const fresh = token(1, "a@x.co", 2_000_000_000, "fresh");
    expect(addAccount([a, b], fresh, NOW)).toEqual([fresh, b]);
  });

  it("refuses a sixth live account", () => {
    const full = Array.from({ length: MAX_ACCOUNTS }, (_, i) =>
      token(i + 1, `u${i}@x.co`),
    );
    expect(addAccount(full, token(99, "new@x.co"), NOW)).toBeNull();
    expect(hasRoomFor(full, "new@x.co", NOW)).toBe(false);
  });

  it("lets an expired entry make room", () => {
    const full = Array.from({ length: MAX_ACCOUNTS }, (_, i) =>
      token(i + 1, `u${i}@x.co`, i === 2 ? NOW - 10 : 2_000_000_000),
    );
    const added = token(99, "new@x.co");
    const next = addAccount(full, added, NOW);
    expect(next).toHaveLength(MAX_ACCOUNTS);
    expect(next).toContain(added);
    expect(next).not.toContain(full[2]);
    expect(hasRoomFor(full, "new@x.co", NOW)).toBe(true);
  });

  it("always has room for an account already listed", () => {
    const full = Array.from({ length: MAX_ACCOUNTS }, (_, i) =>
      token(i + 1, `u${i}@x.co`),
    );
    expect(hasRoomFor(full, " U3@X.co ", NOW)).toBe(true);
  });
});

describe("find / remove", () => {
  it("finds and removes by account id only", () => {
    const a = token(1, "a@x.co");
    const b = token(2, "b@x.co");
    expect(findAccount([a, b], 2)).toBe(b);
    expect(findAccount([a, b], 3)).toBeNull();
    expect(removeAccount([a, b], 1)).toEqual([b]);
  });
});
