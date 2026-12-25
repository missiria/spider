import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';

/** The 32-byte key from GOOGLE_TOKEN_KEY (base64), or null when it is not usable. */
export function parseTokenKey(raw: string | undefined): Buffer | null {
  const value = (raw ?? '').trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) return null;
  const key = Buffer.from(value, 'base64');
  return key.length === 32 ? key : null;
}

/**
 * AES-256-GCM with a random IV per value (ADR-0014). `context` is authenticated with the
 * ciphertext, so a value copied to another user's or workspace's row does not decrypt.
 * Format: v1.<iv>.<tag>.<ciphertext>, base64url parts.
 */
export function encryptToken(
  plain: string,
  key: Buffer,
  context: string,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), body]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

export function decryptToken(
  stored: string,
  key: Buffer,
  context: string,
): string {
  const [version, iv, tag, body] = stored.split('.');
  if (version !== VERSION || !iv || !tag || !body) {
    throw new Error('Unknown stored token format');
  }
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(iv, 'base64url'),
    { authTagLength: 16 },
  );
  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(body, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
