import { createHash, randomBytes } from 'node:crypto';

/** MISS-0204 constants and pure helpers (unit tested in transfer-rules.spec.ts). */
export const TRANSFER_TTL_MS = 7 * 24 * 60 * 60_000;
/** invitation mails (first send + resends) per transfer per hour */
export const TRANSFER_MAILS_PER_HOUR = 3;
/** 32 random bytes, base64url: 43 characters */
export const TRANSFER_CODE_RE = /^[A-Za-z0-9_-]{43}$/;
/** the only `next` a signup may carry through email verification */
export const TRANSFER_NEXT_RE = /^\/transfers\/accept\?code=[A-Za-z0-9_-]{43}$/;

export function newTransferCode(): string {
  return randomBytes(32).toString('base64url');
}

export function hashTransferCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

export function normalizeEmail(raw: string): string {
  return (raw ?? '').trim().toLowerCase();
}

export function isTransferNext(next: unknown): next is string {
  return typeof next === 'string' && TRANSFER_NEXT_RE.test(next);
}

/** "jane.doe@example.com" → "ja***@example.com": enough to recognise, not to harvest */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const keep = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${keep}***@${domain}`;
}

/** Removes `propertyId` from an alert rule config JSON; null when nothing changed. */
export function stripPropertyFromAlertConfig(
  json: string,
  propertyId: number,
): string | null {
  let cfg: { property_ids?: unknown };
  try {
    cfg = JSON.parse(json) as { property_ids?: unknown };
  } catch {
    return null;
  }
  if (!Array.isArray(cfg.property_ids)) return null;
  const ids = cfg.property_ids.map(Number);
  if (!ids.includes(propertyId)) return null;
  cfg.property_ids = ids.filter((id) => id !== propertyId);
  return JSON.stringify(cfg);
}
