# ADR-0010 — Property ownership transfer between accounts

Date: 2026-11-27 · Status: accepted (MISS-0204)

## Context

An owner who sells a site wants its Spider property, with the history Spider stored, to move
to the buyer's own Spider account. Ownership in Spider is `properties.workspace_id` and nothing
else (ADR-0007): every request re-reads the caller's workspace from the database and every
service filters by it. Search Console is read through one shared service account (ADR-0002),
so there is no per-user Google credential attached to a property.

## Decision

- **Explicit unlock.** `properties.transfer_unlocked_at` must be set by a workspace admin before
  an invitation can be sent. Unlocking exposes nothing: the property stays scoped to its
  workspace. Relocking cancels any pending invitation.
- **Invitation = one row in `property_transfers`** bound to the property, the source workspace,
  the sender and the normalised recipient email. The code is 32 random bytes (base64url, sent in
  the email link and as text); only its sha256 is stored, it is never logged, it expires after
  7 days, and resend replaces it (old code dies). A stored generated column
  `active_property_id = IF(status='pending', property_id, NULL)` with a unique key allows one
  live transfer per property. Mail delivery is awaited and recorded (`sent | failed | skipped`)
  so the owner sees a failed send and can resend (3 mails / transfer / hour).
- **Acceptance** needs a signed-in, approved account whose email is the invited one, holding
  the admin role of its workspace. The recipient can review and accept an incoming transfer
  directly in Spider, or use the email link and code. The in-app route resolves the transfer
  by its id but never treats the id as proof of ownership; other accounts receive a 404.
  In one transaction, the transfer row and then the property row are locked (`FOR UPDATE`)
  and every condition is re-checked: status, expiry,
  property still owned by the source workspace and still unlocked, destination not the source,
  no property with the same `site_url` in the destination. Then:
  - `properties.workspace_id` → destination, unlocked flag cleared;
  - `opportunities` of the property follow (assignees cleared: they were the seller's people;
    `opportunity_events` history stays);
  - property reports move (history); their schedules are deleted (seller's recipients);
  - saved views on the property are deleted (they belong to seller users);
  - the property id is removed from the seller workspace's alert rules;
  - the transfer becomes `completed` with an audit event.
    Concurrent accepts serialise on the transfer row; a retry by the same recipient returns the
    same result. Every refusal carries a machine-readable `code` and is audited
    (`accept_rejected`), and leaves ownership unchanged.
- **Revocation** is the workspace move itself: there are no cached permissions, no per-property
  ACLs and no API/MCP tokens, so the seller's UI and API access end with the commit. The global
  schedulers read properties fresh on each run.
- **New recipients.** Signup still requires email verification. When the verified address has a
  live invitation, the account is approved immediately (own workspace, admin), instead of
  waiting for an operator: the owner vouched for the address. Operators are notified. The
  accept path travels through signup as a validated `next` in the confirmation link; nothing is
  transferred until the recipient signs in and accepts.
- **Google.** Spider ownership is not Search Console / Analytics / registrar ownership; the UI
  says so on both sides. No credential is copied; access is re-checked for the new owner after
  completion.
- **Audit.** `property_transfer_events` (unlock, relock, invited, resent, delivery_failed,
  cancelled, expired, accept_rejected, completed), readable by the source, destination, and
  invited recipient, so they can review Activity before acceptance. The source and destination
  workspaces retain access after completion. No foreign key to `properties`: MySQL refuses a
  cascading FK on the base column of a stored generated column, and the rows outlive a deleted
  property (`site_url` is a snapshot);
  deleting a property cancels its pending transfer.

## Consequences

- No plans or property limits exist yet; `destinationBlocker()` is the place for a capacity
  check when they do.
- Only one membership per user (ADR-0007): the destination is the recipient's workspace, no
  workspace picker.
