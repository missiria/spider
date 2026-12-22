import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  SESSION_COOKIE,
  MAX_ACCOUNTS,
  addAccount,
  hasRoomFor,
  readClaims,
  removeAccount,
} from "@/lib/session";
import { API_URL, clientIpHeaders, rejectCrossSite } from "@/lib/authProxy";
import {
  activePreview,
  endToken,
  previewOperatorToken,
  profileOf,
  storedAccounts,
  writeAccounts,
  writeActive,
} from "@/lib/accountsServer";

const FULL_MESSAGE = `This browser already holds ${MAX_ACCOUNTS} accounts. Sign out of one, then add this one.`;

/**
 * Performs the login server-side: credentials go to the API, the returned JWT is written
 * into an httpOnly cookie and never reaches browser JavaScript. The API's own login
 * throttle still applies (client IP forwarded).
 *
 * MISS-0206: the account that signs in becomes the active one and joins the accounts of this
 * browser; the ones already signed in stay available in the account switcher.
 */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;

  let body: { email?: unknown; password?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: "Invalid body" }, { status: 400 });
  }
  if (
    typeof body.email !== "string" ||
    typeof body.password !== "string" ||
    body.email.length > 255 ||
    body.password.length > 1024
  ) {
    return NextResponse.json(
      { message: "Email and password are required" },
      { status: 400 },
    );
  }

  const accounts = storedAccounts(req);
  const now = Math.floor(Date.now() / 1000);
  if (!hasRoomFor(accounts, body.email, now)) {
    return NextResponse.json({ message: FULL_MESSAGE }, { status: 409 });
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${API_URL}/auth/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...clientIpHeaders(req),
      },
      body: JSON.stringify({ email: body.email, password: body.password }),
      cache: "no-store",
    });
  } catch {
    return NextResponse.json({ message: "API unavailable" }, { status: 502 });
  }

  const data = (await upstream.json().catch(() => ({}))) as {
    token?: string;
    user?: unknown;
    message?: string | string[];
  };
  if (!upstream.ok || typeof data.token !== "string") {
    const message = Array.isArray(data.message)
      ? data.message.join(", ")
      : (data.message ?? "Login failed");
    return NextResponse.json(
      { message },
      { status: upstream.status === 200 ? 502 : upstream.status },
    );
  }

  const next = addAccount(accounts, data.token, now);
  if (!next) {
    // the account was not in the list under this email and the browser is full
    await endToken(req, data.token);
    return NextResponse.json({ message: FULL_MESSAGE }, { status: 409 });
  }
  // the token this sign-in replaces is ended, not left alive until it expires
  const replaced = accounts.find(
    (t) => readClaims(t)?.id === readClaims(data.token as string)?.id,
  );
  if (replaced && replaced !== data.token) await endToken(req, replaced);

  const preview = activePreview(req);
  if (preview) await endToken(req, preview);

  const res = NextResponse.json({ ok: true, user: data.user ?? null });
  writeActive(req, res, data.token);
  writeAccounts(req, res, next);
  return res;
}

/**
 * Sign-out of the active account on this browser. The API is told first so the token stops
 * working server-side and the member shows offline at once (MISS-0199); the cookie is cleared
 * even when the API is unreachable or the token was already dead.
 *
 * MISS-0206: the account leaves the browser's list and the next account that still has a
 * valid session becomes active (`next: true`). `?expired=1` is the 401 path: the session
 * died on its own, so the account stays listed as expired and no other account is activated
 * behind the user's back.
 */
export async function DELETE(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const accounts = storedAccounts(req);

  // MITP-1070: leaving a preview, by hand or because it ran out, goes back to the super admin
  const preview = activePreview(req);
  if (preview) {
    await endToken(req, preview);
    const operator = previewOperatorToken(req);
    const res = NextResponse.json({ ok: true, next: operator !== null });
    writeActive(req, res, operator);
    return res;
  }

  if (req.nextUrl.searchParams.get("expired") === "1") {
    const res = NextResponse.json({ ok: true, next: false });
    writeActive(req, res, null);
    return res;
  }

  if (token) await endToken(req, token);
  const activeId = token ? readClaims(token)?.id : undefined;
  const remaining =
    activeId === undefined ? accounts : removeAccount(accounts, activeId);

  let successor: string | null = null;
  for (const candidate of remaining) {
    if (typeof (await profileOf(req, candidate)) === "object") {
      successor = candidate;
      break;
    }
  }

  const res = NextResponse.json({ ok: true, next: successor !== null });
  writeActive(req, res, successor);
  writeAccounts(req, res, remaining);
  return res;
}
