import { createHash } from 'node:crypto';

/**
 * Gravatar identifier of an email (MISS-0206): SHA-256 of the trimmed, lower-cased address.
 * Computed here so the web app never hashes or sends an email address to Gravatar itself;
 * it only builds an image URL from this value.
 */
export function avatarHash(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}
