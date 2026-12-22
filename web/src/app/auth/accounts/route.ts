import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { rejectCrossSite } from "@/lib/authProxy";
import {
  activeAccountId,
  activePreview,
  endToken,
  gravatarHash,
  profileOf,
  storedAccounts,
  writeAccounts,
  writeActive,
} from "@/lib/accountsServer";
import { findAccount, readClaims, removeAccount } from "@/lib/session";
import type { BrowserAccount } from "@/lib/types";

/**
 * Account switcher (MISS-0206, ADR-0011). Every account listed here completed a real sign-in
 * on this browser: its own token sits in the httpOnly `spider_accounts` cookie. These routes
 * only choose which of those tokens is the active `spider_session`; the API never gets a
 * "become user X" call, and no token is returned to the page.
 */

/** The accounts of this browser, each checked against the API. */
export async function GET(req: NextRequest) {
  const activeId = activeAccountId(req);
  const accounts = await Promise.all(
    storedAccounts(req).map(async (token): Promise<BrowserAccount | null> => {
      const claims = readClaims(token);
      if (!claims) return null;
      const profile = await profileOf(req, token);
      if (typeof profile === "object") {
        return { ...profile, active: profile.id === activeId, status: "ok" };
      }
      return {
        id: claims.id,
        email: claims.email,
        name: claims.email,
        avatar_hash: gravatarHash(claims.email),
        workspace_name: null,
        active: claims.id === activeId,
        status: profile,
      };
    }),
  );
  return NextResponse.json(
    { accounts: accounts.filter((a) => a !== null) },
    { headers: { "cache-control": "no-store" } },
  );
}

/** Switch: make a stored account the active one, if its session is still valid. */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  let body: { id?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: "Invalid body" }, { status: 400 });
  }
  const id = Number(body.id);
  const token = Number.isInteger(id)
    ? findAccount(storedAccounts(req), id)
    : null;
  if (!token) {
    return NextResponse.json(
      { message: "This account is not signed in on this browser" },
      { status: 404 },
    );
  }
  const profile = await profileOf(req, token);
  if (profile === "unavailable") {
    return NextResponse.json({ message: "API unavailable" }, { status: 502 });
  }
  if (profile === "expired") {
    return NextResponse.json(
      {
        message: "Session expired. Sign in to this account again.",
        code: "expired",
      },
      { status: 401 },
    );
  }
  const preview = activePreview(req);
  if (preview) await endToken(req, preview);
  const res = NextResponse.json({ ok: true, account: profile });
  writeActive(req, res, token);
  return res;
}

/**
 * Without `?id`: sign out of every account of this browser. With `?id=N`: forget one account
 * that is not the active one (an expired entry, or an account no longer wanted here).
 */
export async function DELETE(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const accounts = storedAccounts(req);
  const rawId = req.nextUrl.searchParams.get("id");

  if (rawId !== null) {
    const id = Number(rawId);
    const token = Number.isInteger(id) ? findAccount(accounts, id) : null;
    if (!token || id === activeAccountId(req)) {
      return NextResponse.json({ message: "Not found" }, { status: 404 });
    }
    await endToken(req, token);
    const res = NextResponse.json({ ok: true });
    writeAccounts(req, res, removeAccount(accounts, id));
    return res;
  }

  const preview = activePreview(req);
  await Promise.all(
    [...accounts, ...(preview ? [preview] : [])].map((token) =>
      endToken(req, token),
    ),
  );
  const res = NextResponse.json({ ok: true });
  writeActive(req, res, null);
  writeAccounts(req, res, []);
  return res;
}
