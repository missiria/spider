import type { Transfer, TransferProblem } from "./types";

/** Same rule as the API (transfer-rules.ts): 32 random bytes, base64url. */
export const TRANSFER_CODE_RE = /^[A-Za-z0-9_-]{43}$/;

export function acceptPath(code: string): string {
  return `/transfers/accept?code=${code}`;
}

/** Only an accept-transfer path may travel through signup / sign-in as `next`. */
export function isTransferNext(
  next: string | null | undefined,
): next is string {
  return !!next && /^\/transfers\/accept\?code=[A-Za-z0-9_-]{43}$/.test(next);
}

export type TransferChip =
  | "unlocked"
  | "pending"
  | "delivery_failed"
  | "completed"
  | "cancelled"
  | "expired";

/** What a row shows: a pending invite whose mail did not leave is its own state. */
export function chipFor(
  t: Pick<Transfer, "status" | "delivery_status">,
): TransferChip {
  if (t.status === "pending" && t.delivery_status !== "sent")
    return "delivery_failed";
  return t.status;
}

export const CHIP: Record<TransferChip, { label: string; cls: string }> = {
  unlocked: {
    label: "Unlocked for transfer",
    cls: "bg-warning-soft text-warning",
  },
  pending: { label: "Pending acceptance", cls: "bg-primary-soft text-primary" },
  delivery_failed: {
    label: "Invitation not delivered",
    cls: "bg-danger-soft text-danger",
  },
  completed: {
    label: "Ownership transferred",
    cls: "bg-success-soft text-success",
  },
  cancelled: { label: "Cancelled", cls: "bg-surface-muted text-muted" },
  expired: { label: "Expired", cls: "bg-surface-muted text-muted" },
};

/** Recipient-facing explanation for each state the accept page can land in. */
export const PROBLEM_TEXT: Record<
  TransferProblem,
  { title: string; body: string }
> = {
  invalid_code: {
    title: "This transfer link is not valid",
    body: "It may have been replaced by a newer invitation. Use the most recent email, or ask the owner to resend it.",
  },
  expired: {
    title: "This invitation has expired",
    body: "Nothing was transferred. Ask the owner to send a new invitation.",
  },
  cancelled: {
    title: "The owner cancelled this transfer",
    body: "Nothing was transferred. Contact the owner if you expected it.",
  },
  already_completed: {
    title: "This transfer is already complete",
    body: "The property has already moved to another account.",
  },
  wrong_account: {
    title: "You are signed in to a different account",
    body: "This invitation is for another email address.",
  },
  not_admin: {
    title: "Only a workspace admin can accept",
    body: "Ask an admin of your workspace to sign in and accept, or ask the owner to invite that admin's email address.",
  },
  no_workspace: {
    title: "Your account has no workspace yet",
    body: "Contact support so your account can receive the property.",
  },
  owner_changed: {
    title: "The property changed owner",
    body: "The account that invited you no longer owns this property. Nothing was transferred to you.",
  },
  locked: {
    title: "The owner locked this property again",
    body: "Nothing was transferred. Ask the owner to unlock it and send a new invitation.",
  },
  duplicate_site: {
    title: "Your workspace already has this site",
    body: "Remove the existing copy from your Properties first, then come back to this link to accept.",
  },
  same_workspace: {
    title: "This property is already in your workspace",
    body: "There is nothing to transfer.",
  },
};

export function formatWhen(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}
