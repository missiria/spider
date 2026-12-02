"use client";

import { useEffect, useState } from "react";
import { avatarTone, gravatarUrl, initialsOf } from "@/lib/avatar";

const SIZES = {
  sm: { px: 24, box: "h-6 w-6 text-[10px]" },
  md: { px: 32, box: "h-8 w-8 text-xs" },
  lg: { px: 40, box: "h-10 w-10 text-sm" },
} as const;

/**
 * A person's picture (MISS-0206): their Gravatar when the email has one, else initials on a
 * tone derived from the account. Decorative: the name is always written next to it.
 */
export function Avatar({
  hash,
  name,
  email,
  size = "md",
  className = "",
}: {
  /** server-computed Gravatar identifier; without it only initials are shown */
  hash?: string | null;
  name?: string | null;
  email?: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [hash]);
  const { px, box } = SIZES[size];
  const frame = `inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-medium ${box} ${className}`;

  if (hash && !failed) {
    return (
      <span aria-hidden className={`${frame} bg-surface-muted`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- remote avatar, no optimizer */}
        <img
          src={gravatarUrl(hash, px)}
          alt=""
          width={px}
          height={px}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      data-testid="avatar-initials"
      className={`${frame} ${avatarTone(hash ?? email ?? name ?? "")}`}
    >
      {initialsOf(name, email)}
    </span>
  );
}
