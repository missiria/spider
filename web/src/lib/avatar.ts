/** Avatars (MISS-0206): Gravatar by server-computed hash, initials when there is none. */

/**
 * `d=404` makes Gravatar answer 404 for an email without a picture, so the component can fall
 * back to initials instead of showing Gravatar's generic silhouette. `size` is in CSS pixels;
 * twice as many are requested for high-density screens.
 */
export function gravatarUrl(hash: string, size: number): string {
  return `https://gravatar.com/avatar/${encodeURIComponent(hash)}?s=${size * 2}&d=404&r=g`;
}

/** Up to two initials from the name, else from the email's local part. */
export function initialsOf(
  name: string | null | undefined,
  email = "",
): string {
  const source = (name ?? "").trim() || email.split("@")[0] || "";
  const words = source.split(/[\s._-]+/).filter(Boolean);
  const letters =
    words.length >= 2
      ? [words[0], words[words.length - 1]].map((w) => Array.from(w)[0])
      : Array.from(words[0] ?? "").slice(0, 2);
  return letters.join("").toUpperCase() || "?";
}

export const AVATAR_TONES = [
  "bg-primary-soft text-primary",
  "bg-success-soft text-success",
  "bg-warning-soft text-warning",
  "bg-danger-soft text-danger",
] as const;

/** A stable tone per account, so the same person keeps the same colour everywhere. */
export function avatarTone(seed: string): string {
  let sum = 0;
  for (const ch of seed) sum = (sum + ch.charCodeAt(0)) % 9973;
  return AVATAR_TONES[sum % AVATAR_TONES.length];
}
