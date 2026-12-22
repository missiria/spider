import { createHash } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { API_URL, clientIpHeaders } from "@/lib/authProxy";
import {
  ACCOUNTS_COOKIE,
  ACCOUNTS_MAX_AGE,
  SESSION_COOKIE,
  findAccount,
  parseAccounts,
  readClaims,
  serializeAccounts,
} from "@/lib/session";

/** Server-only helpers of the account switcher routes (MISS-0206). */

export const SESSION_MAX_AGE = 60 * 60 * 24; // matches JWT_EXPIRES_IN=24h

export function cookieOptions(req: NextRequest) {
  const secure =
    req.nextUrl.protocol === "https:" || process.env.NODE_ENV === "production";
  return { httpOnly: true, sameSite: "lax" as const, secure, path: "/" };
}

/**
 * The accounts of this browser. A session that predates the accounts cookie (signed in
 * before MISS-0206 shipped) counts as the first account.
 */
export function storedAccounts(req: NextRequest): string[] {
  const active = req.cookies.get(SESSION_COOKIE)?.value ?? "";
  return parseAccounts(
    [req.cookies.get(ACCOUNTS_COOKIE)?.value ?? "", active]
      .filter(Boolean)
      .join("|"),
  );
}

/** Id of the signed-in account `spider_session` belongs to; none during a preview. */
export function activeAccountId(req: NextRequest): number | null {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const claims = token ? readClaims(token) : null;
  return claims && !claims.imp ? claims.id : null;
}

/** The preview token in use, if the active session is a preview (MITP-1070). */
export function activePreview(req: NextRequest): string | null {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  return token && readClaims(token)?.imp ? token : null;
}

/** The stored session of the super admin behind the current preview, to go back to. */
export function previewOperatorToken(req: NextRequest): string | null {
  const token = activePreview(req);
  const operatorId = token ? readClaims(token)?.imp : undefined;
  return operatorId ? findAccount(storedAccounts(req), operatorId) : null;
}

export function writeAccounts(
  req: NextRequest,
  res: NextResponse,
  tokens: string[],
): void {
  res.cookies.set(ACCOUNTS_COOKIE, serializeAccounts(tokens), {
    ...cookieOptions(req),
    maxAge: tokens.length ? ACCOUNTS_MAX_AGE : 0,
  });
}

export function writeActive(
  req: NextRequest,
  res: NextResponse,
  token: string | null,
): void {
  res.cookies.set(SESSION_COOKIE, token ?? "", {
    ...cookieOptions(req),
    maxAge: token ? SESSION_MAX_AGE : 0,
  });
}

export interface AccountProfile {
  id: number;
  email: string;
  name: string;
  avatar_hash: string;
  workspace_name: string | null;
}

/**
 * Who a stored token is, as the API sees it now. `expired` = the API refused it (signed out,
 * revoked, deactivated, past its lifetime); `unavailable` = no answer, so nothing is known.
 */
export async function profileOf(
  req: NextRequest,
  token: string,
): Promise<AccountProfile | "expired" | "unavailable"> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/auth/me`, {
      headers: { authorization: `Bearer ${token}`, ...clientIpHeaders(req) },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    return "unavailable";
  }
  if (res.status === 401 || res.status === 403) return "expired";
  if (!res.ok) return "unavailable";
  const data = (await res
    .json()
    .catch(() => null)) as Partial<AccountProfile> | null;
  if (!data || typeof data.id !== "number" || typeof data.email !== "string") {
    return "unavailable";
  }
  return {
    id: data.id,
    email: data.email,
    name: typeof data.name === "string" ? data.name : data.email,
    avatar_hash:
      typeof data.avatar_hash === "string"
        ? data.avatar_hash
        : gravatarHash(data.email),
    workspace_name:
      typeof data.workspace_name === "string" ? data.workspace_name : null,
  };
}

/** Same value as the API's avatarHash; used for accounts the API no longer answers for. */
export function gravatarHash(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

/** Ends a token server-side (the member shows offline, the token is dead). Best effort. */
export async function endToken(req: NextRequest, token: string): Promise<void> {
  await fetch(`${API_URL}/auth/logout`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, ...clientIpHeaders(req) },
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  }).catch(() => undefined);
}
