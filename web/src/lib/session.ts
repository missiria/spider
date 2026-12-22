/** Name of the httpOnly cookie holding the API session (must match the API's SESSION_COOKIE). */
export const SESSION_COOKIE = "spider_session";

/**
 * Account switcher (MISS-0206, ADR-0011). `spider_session` stays the one token the API reads:
 * the active account. `spider_accounts` is a second httpOnly cookie that only the Next routes
 * under /auth read: the tokens of every account that signed in on this browser, active one
 * included. Switching copies one of them into `spider_session`; no token ever reaches
 * browser JavaScript.
 */
export const ACCOUNTS_COOKIE = "spider_accounts";
/** Kept longer than a token lives so an expired account stays listed and can sign in again. */
export const ACCOUNTS_MAX_AGE = 60 * 60 * 24 * 30;
export const MAX_ACCOUNTS = 5;

/** What a stored token says about itself. Unverified: only used to list and de-duplicate. */
export interface TokenClaims {
  id: number;
  email: string;
  /** seconds since epoch, 0 when absent */
  exp: number;
  /** set on a preview token: id of the super admin viewing this account (MITP-1070) */
  imp?: number;
}

/**
 * Reads the payload of one of our own tokens without checking the signature. Never an
 * authorization decision: every use of a stored token is validated by the API.
 */
export function readClaims(token: string): TokenClaims | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const data = JSON.parse(new TextDecoder().decode(bytes)) as {
      sub?: unknown;
      email?: unknown;
      exp?: unknown;
      imp?: unknown;
    };
    const id = Number(data.sub);
    if (!Number.isInteger(id) || id <= 0 || typeof data.email !== "string") {
      return null;
    }
    return {
      id,
      email: data.email.toLowerCase(),
      exp: typeof data.exp === "number" ? data.exp : 0,
      ...(typeof data.imp === "number" ? { imp: data.imp } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Tokens of the accounts cookie; anything unreadable is dropped. One entry per account.
 * A preview token is never one of them: nobody signed in to that account here (MITP-1070).
 */
export function parseAccounts(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const seen = new Set<number>();
  const out: string[] = [];
  for (const token of raw.split("|")) {
    const claims = readClaims(token);
    if (!claims || claims.imp || seen.has(claims.id)) continue;
    seen.add(claims.id);
    out.push(token);
  }
  return out.slice(0, MAX_ACCOUNTS);
}

/** JWTs are base64url and dots, so "|" cannot appear inside one. */
export function serializeAccounts(tokens: string[]): string {
  return tokens.join("|");
}

const isExpired = (token: string, nowSeconds: number) => {
  const exp = readClaims(token)?.exp ?? 0;
  return exp !== 0 && exp <= nowSeconds;
};

/**
 * The list after a sign-in. The same account signing in again replaces its old token in
 * place. A new account goes last; when the browser is full an expired entry makes room,
 * else `null` (the caller refuses the sign-in).
 */
export function addAccount(
  tokens: string[],
  token: string,
  nowSeconds: number,
): string[] | null {
  const claims = readClaims(token);
  if (!claims) return null;
  const at = tokens.findIndex((t) => readClaims(t)?.id === claims.id);
  if (at >= 0) return tokens.map((t, i) => (i === at ? token : t));
  const list = [...tokens];
  if (list.length >= MAX_ACCOUNTS) {
    const stale = list.findIndex((t) => isExpired(t, nowSeconds));
    if (stale < 0) return null;
    list.splice(stale, 1);
  }
  return [...list, token];
}

/**
 * Whether a sign-in with this email can be stored, before the password is even checked.
 * False only when the browser holds MAX_ACCOUNTS other live accounts.
 */
export function hasRoomFor(
  tokens: string[],
  email: string,
  nowSeconds: number,
): boolean {
  const wanted = email.trim().toLowerCase();
  if (tokens.some((t) => readClaims(t)?.email === wanted)) return true;
  if (tokens.length < MAX_ACCOUNTS) return true;
  return tokens.some((t) => isExpired(t, nowSeconds));
}

export function findAccount(tokens: string[], id: number): string | null {
  return tokens.find((t) => readClaims(t)?.id === id) ?? null;
}

export function removeAccount(tokens: string[], id: number): string[] {
  return tokens.filter((t) => readClaims(t)?.id !== id);
}
