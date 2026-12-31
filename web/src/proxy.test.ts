// @vitest-environment node
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "./proxy";
import { SESSION_COOKIE } from "@/lib/session";

const visit = (path: string, signedIn: boolean) => {
  const req = new NextRequest(`https://spider.test${path}`, {
    headers: signedIn ? { cookie: `${SESSION_COOKIE}=token` } : {},
  });
  const res = proxy(req);
  return (
    res.headers.get("location")?.replace("https://spider.test", "") ?? null
  );
};

describe("proxy: add-account flow (YITP-0674)", () => {
  it("lets a signed-in visitor open both add-account pages", () => {
    expect(visit("/login?add=1", true)).toBeNull();
    expect(visit("/register?add=1", true)).toBeNull();
    expect(visit("/register?add=1&next=%2Freports", true)).toBeNull();
  });

  it("still sends a signed-in visitor away from the plain auth pages", () => {
    expect(visit("/login", true)).toBe("/");
    expect(visit("/register", true)).toBe("/");
    expect(visit("/register?add=0", true)).toBe("/");
    expect(visit("/register?add=true", true)).toBe("/");
    expect(visit("/forgot-password?add=1", true)).toBe("/");
  });

  it("does not let add=1 open the app to a signed-out visitor", () => {
    expect(visit("/reports?add=1", false)).toBe("/login?next=%2Freports");
    expect(visit("/register?add=1", false)).toBeNull();
    expect(visit("/login?add=1", false)).toBeNull();
  });
});
