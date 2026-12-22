# ADR-0011 — Account switcher: several signed-in accounts per browser

Date: 2026-12-02 · Status: accepted (MISS-0206)

## Context

One person often works on several Spider accounts (the operator account and a client
workspace, for example). With a single `spider_session` cookie, changing account meant
signing out and typing the other password again. We want the behaviour of the large
consumer apps: an account that signed in on this browser stays available and is one click
away in a top-right menu.

Constraints kept from ADR-0003, ADR-0007 and MISS-0199:

- no token readable by page scripts;
- every request runs as exactly one account in exactly one workspace;
- the API re-reads the user on each request, so revocation is immediate.

## Decision

**Two httpOnly cookies, one API contract.**

- `spider_session` is unchanged: the token of the active account, the only cookie the API
  reads.
- `spider_accounts` is new: the tokens of every account that signed in on this browser
  (active one included), joined with `|`, at most 5. It lives 30 days so an account whose
  token expired stays listed and can sign in again with its email pre-filled. Only the Next
  routes under `/auth` read it.

**Switching is a cookie copy done server-side.** `POST /auth/accounts {id}` looks the id up
among the stored tokens, asks the API `GET /auth/me` with that token, and only when the API
accepts it writes it into `spider_session`. The API has no "become user X" endpoint: an
account can only be switched to if it completed its own sign-in on this browser and its
session is still valid. (Exception since ADR-0013: a super admin's read-only preview.)

**Routes (Next, same-origin checked like the login route):**

| Route | Effect |
| --- | --- |
| `POST /auth/session` | sign in; the account becomes active and joins the list (replaces its own older token, which is ended) |
| `DELETE /auth/session` | sign the active account out; the next account with a valid session takes over |
| `DELETE /auth/session?expired=1` | 401 path: clear the active cookie only; the account stays listed as expired and nobody takes over silently |
| `GET /auth/accounts` | the accounts of this browser, each validated against the API (`ok`, `expired`, `unavailable`) |
| `POST /auth/accounts` | switch |
| `DELETE /auth/accounts?id=N` | forget one non-active account (its token is ended) |
| `DELETE /auth/accounts` | sign out of every account |

**After any change of account the browser does a full page load**, never a client-side
navigation: the router cache and component state of the previous account are dropped. The
app reopens on the same top-level module, or on Overview from a detail page (its id belongs
to the other workspace). Other tabs are told over the existing BroadcastChannel and reload.

**Avatars.** The API returns `avatar_hash` (SHA-256 of the trimmed, lower-cased email) with
every user it serialises. The web app builds `https://gravatar.com/avatar/<hash>?d=404` and
falls back to initials when Gravatar answers 404. The address itself is never sent to
Gravatar and never hashed in the browser.

## Consequences

- No API change to authentication, no migration. A session opened before this shipped is
  treated as the first account of the list.
- Revoking sessions, changing the password or deactivating an account expires that account
  on every browser; the other accounts of the browser are untouched.
- The list is per browser. Nothing server-side links the accounts to each other.
- The login throttle and per-account lockout apply to "Add another account" unchanged.
- Listing the accounts calls `GET /auth/me` once per stored token, which refreshes their
  presence: an account that is signed in but not active can show as online while the menu
  is opened. Accepted: it is signed in on that browser.
- Gravatar sees a hash of each displayed email and the visitor's IP. Requests carry no
  referrer. To be mentioned in the privacy notice.
- Not covered: switching between workspaces of one account (one membership per account
  today), custom avatar upload, Sign in with Google (MISS-0205).
