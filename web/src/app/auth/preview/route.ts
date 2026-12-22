import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  endToken,
  previewOperatorToken,
  storedAccounts,
  writeAccounts,
  writeActive,
} from "@/lib/accountsServer";
import { API_URL, clientIpHeaders, rejectCrossSite } from "@/lib/authProxy";
import { SESSION_COOKIE, readClaims } from "@/lib/session";

/**
 * Read-only preview of a client account by a super admin (MITP-1070). The API decides who may
 * open one and refuses every write; this route only keeps the token out of the page and the
 * super admin's own session among the accounts of this browser, to come back to.
 */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ message: "Invalid body" }, { status: 400 });
  }
  const operator = req.cookies.get(SESSION_COOKIE)?.value;
  if (!operator) {
    return NextResponse.json({ message: "Sign in first" }, { status: 401 });
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${API_URL}/admin/accounts/${id}/preview`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${operator}`,
        "user-agent": req.headers.get("user-agent") ?? "",
        ...clientIpHeaders(req),
      },
      cache: "no-store",
    });
  } catch {
    return NextResponse.json({ message: "API unavailable" }, { status: 502 });
  }
  const data = (await upstream.json().catch(() => ({}))) as {
    token?: string;
    message?: string;
  };
  if (!upstream.ok || typeof data.token !== "string") {
    return NextResponse.json(
      { message: data.message ?? "Could not open the preview" },
      { status: upstream.ok ? 502 : upstream.status },
    );
  }

  // the way back must be stored before leaving (a browser full of accounts could drop it)
  const accounts = storedAccounts(req);
  const operatorId = readClaims(operator)?.id;
  if (!accounts.some((t) => readClaims(t)?.id === operatorId)) {
    await endToken(req, data.token);
    return NextResponse.json(
      { message: "This browser holds too many accounts. Sign out of one." },
      { status: 409 },
    );
  }
  const res = NextResponse.json({ ok: true });
  writeActive(req, res, data.token);
  writeAccounts(req, res, accounts);
  return res;
}

/** Exit: ends the preview server-side and puts the super admin's session back. */
export async function DELETE(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token || !readClaims(token)?.imp) {
    return NextResponse.json({ message: "No preview" }, { status: 404 });
  }
  await endToken(req, token);
  const res = NextResponse.json({ ok: true });
  writeActive(req, res, previewOperatorToken(req));
  return res;
}
