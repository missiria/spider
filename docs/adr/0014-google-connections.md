# ADR-0014 — Google sign-in for Search Console

Date: 2026-12-25 · Status: accepted (MISS-0090) · Extends ADR-0002

## Context

ADR-0002 reads every property through one shared service account. Customers must add its email
in Search Console for each property. Signing in with Google removes that step.

## Decision

- **Both ways stay.** `properties.google_connection_id` names the Google connection that reads a
  property; `NULL` is the service account. Existing properties do not change. A property never
  falls back silently from a Google connection to the service account.
- **One connection per person and workspace.** Only that person can list its properties, add
  properties with it or disconnect it, admins included. A read-only client preview cannot open it.
- **Scope:** `webmasters.readonly` only. Spider therefore does not know which Google address was
  used and does not show one.
- **Sign-in:** authorization code with PKCE. The state is random, stored as a hash, works once,
  lasts ten minutes, and is tied to the person and workspace that started. Google returns to the
  web page `/google/callback`, which posts the code to the API with the session cookie.
- **Storage:** the refresh token is encrypted with AES-256-GCM (`GOOGLE_TOKEN_KEY`), bound to its
  workspace and user. Access tokens live in API memory only. Logs hold Google's short error code.
- **Lost access:** when Google answers `invalid_grant`, the dead token is deleted, the connection
  becomes `needs_reconnect` and its properties `revoked`. Connecting again resumes them. Google
  being unreachable changes nothing.
- **Audit:** `google_connection_events` records connect, reconnect, loss, disconnect and each
  property added.

## Disconnect policy

Disconnecting withdraws the grant at Google, deletes the stored token and stops the sync. The
properties and their stored data stay until someone removes the property. If Google cannot be
reached the token is deleted anyway and the person is told to remove Spider at
myaccount.google.com/connections. Deactivating a member does the same to their connection. A
property transferred to another workspace is detached from the seller's connection.

## Consequences

- Sign-in stays hidden until `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_TOKEN_KEY` are
  set. Losing or changing `GOOGLE_TOKEN_KEY` means every person connects again.
- `webmasters.readonly` is a sensitive scope: until Google verifies the app, people see a warning
  and only listed test users may be able to sign in.
- While the consent screen is in "Testing", Google ends refresh tokens after 7 days.
