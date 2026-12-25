# ADR-0013: Super admin support access to client accounts

Date: 2026-12-22 · Status: accepted (MITP-1070, MITP-1071)

## Context

Helping a client meant asking for their password. ADR-0011 stated that the API has no
"become user X" endpoint. This decision adds a narrow one, for super admins only.

## Decision

**Preview ("View as").** `POST /admin/accounts/:id/preview` issues a one-hour token on the
client's account with the claims `imp` / `impv` (id and `token_version` of the super admin).

- Read-only: the global `PreviewReadOnlyGuard` refuses every method other than GET, HEAD and
  OPTIONS. Only `POST /auth/logout` is exempt, to end the preview.
- Every request re-checks that the super admin still is one and was not revoked.
- Refused on oneself, on another super admin, and on a deactivated or unapproved account.
- The endpoint answers only to our Next server (`INTERNAL_PROXY_SECRET`). `/auth/preview`
  puts the token in the httpOnly `spider_session` cookie; the page never sees it.
- The super admin's token stays in `spider_accounts`. Exit, sign-out and expiry restore it.
  A preview token is never stored in that list.
- The session row carries `impersonator_id` and does not count as presence of the client.

**Password.** `POST /admin/accounts/:id/password` stores a new hash, bumps `token_version`
(signed out everywhere), retires pending emailed links and clears the login lock. Same
password rule as sign-up. It does not reactivate a deactivated account and sends no email.

**Log.** Both write to `admin_actions` (actor, target, action, IP) before they act.

## Consequences

- A super admin can read everything a client can read. The log has no screen yet.
- A new endpoint that changes data on GET would escape the read-only rule: do not add one.
