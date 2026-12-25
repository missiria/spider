// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DELETE as endSession } from "../session/route";
import { DELETE, POST } from "./route";

const b64 = (v: unknown) =>
  Buffer.from(JSON.stringify(v)).toString("base64url");
const token = (sub: number, extra: object = {}) =>
  `h.${b64({ sub, email: `u${sub}@x.co`, exp: 2_000_000_000, ...extra })}.s`;

const ADMIN = token(1);
const PREVIEW = token(6, { imp: 1, impv: 0 });

const call = (
  method: string,
  cookie: string,
  body?: unknown,
  path = "preview",
) =>
  new NextRequest(`http://localhost/auth/${path}`, {
    method,
    headers: { cookie, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

afterEach(() => vi.unstubAllGlobals());

describe("/auth/preview", () => {
  it("makes the preview active and keeps the super admin to come back to", async () => {
    const fetchMock = vi.fn(async () => Response.json({ token: PREVIEW }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await POST(call("POST", `spider_session=${ADMIN}`, { id: 6 }));
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain(PREVIEW);
    expect(res.cookies.get("spider_session")).toMatchObject({
      value: PREVIEW,
      httpOnly: true,
    });
    expect(res.cookies.get("spider_accounts")?.value).toBe(ADMIN);
  });

  it("passes the API refusal on and changes no cookie", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ message: "No" }, { status: 403 })),
    );
    const res = await POST(call("POST", `spider_session=${ADMIN}`, { id: 6 }));
    expect(res.status).toBe(403);
    expect(res.cookies.getAll()).toEqual([]);
  });

  it("exit, sign-out and expiry all restore the super admin", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    const cookie = `spider_session=${PREVIEW}; spider_accounts=${ADMIN}`;
    for (const res of [
      await DELETE(call("DELETE", cookie)),
      await endSession(call("DELETE", cookie, undefined, "session")),
      await endSession(call("DELETE", cookie, undefined, "session?expired=1")),
    ]) {
      expect(res.status).toBe(200);
      expect(res.cookies.get("spider_session")?.value).toBe(ADMIN);
    }
  });

  it("exit without a preview changes nothing", async () => {
    const res = await DELETE(call("DELETE", `spider_session=${ADMIN}`));
    expect(res.status).toBe(404);
    expect(res.cookies.getAll()).toEqual([]);
  });
});
