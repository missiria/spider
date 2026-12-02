"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AuthTabs } from "@/components/auth/AuthTabs";
import { FormNotice, SubmitButton, TextField } from "@/components/auth/fields";
import { PasswordField } from "@/components/auth/PasswordField";
import { Avatar } from "@/components/Avatar";
import {
  AccountExpiredError,
  listAccounts,
  startSession,
  switchAccount,
} from "@/lib/api";
import type { BrowserAccount } from "@/lib/types";

/**
 * Only same-origin targets: `?next=https://evil.example`, `//evil.example` or `/\\evil.example`
 * (browsers read the backslash as a slash) must not become an open redirect. Resolved the way
 * the browser will resolve it, then accepted only if the origin is still ours.
 */
function safeNext(raw: string | null): string {
  if (!raw || /[\\\u0000-\u001f]/.test(raw)) return "/";
  try {
    const url = new URL(raw, window.location.origin);
    const out = `${url.pathname}${url.search}${url.hash}`;
    // `/.//evil.example` normalises to the pathname `//evil.example`: protocol-relative again
    return url.origin === window.location.origin && !/^\/[\/\\]/.test(out)
      ? out
      : "/";
  } catch {
    return "/";
  }
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  // MISS-0206: reached from "Add another account"; the current account stays signed in
  const adding = params.get("add") === "1";
  const [email, setEmail] = useState(() => params.get("email") ?? "");
  const [accounts, setAccounts] = useState<BrowserAccount[]>([]);
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState<{
    tone: "error" | "pending";
    message: string;
  } | null>(null);
  const [nonce, setNonce] = useState(0);
  const [busy, setBusy] = useState(false);

  // accounts already signed in on this browser: one click instead of a password
  useEffect(() => {
    void listAccounts()
      .then((list) => setAccounts(list.filter((a) => a.status === "ok")))
      .catch(() => undefined);
  }, []);

  const continueAs = async (account: BrowserAccount) => {
    setBusy(true);
    setNotice(null);
    try {
      await switchAccount(account.id);
      window.location.assign(safeNext(params.get("next")));
    } catch (err) {
      setAccounts((list) => list.filter((a) => a.id !== account.id));
      setEmail(account.email);
      setNotice({
        tone: "error",
        message:
          err instanceof AccountExpiredError
            ? "That session expired. Enter the password to sign in again."
            : err instanceof Error
              ? err.message
              : String(err),
      });
      setNonce((n) => n + 1);
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      await startSession(email, password);
      // with other accounts on this browser, a full load: none of their data may stay in
      // the router cache of this tab
      if (adding || accounts.length > 0) {
        window.location.assign(safeNext(params.get("next")));
      } else {
        router.push(safeNext(params.get("next")));
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setNotice({
        tone: /awaiting approval|confirm your email/i.test(message)
          ? "pending"
          : "error",
        message,
      });
      setNonce((n) => n + 1);
      setBusy(false);
    }
  };

  return (
    <>
      {!adding && <AuthTabs />}
      <h1 className="text-2xl font-semibold tracking-tight">
        {adding ? "Add another account" : "Welcome back"}
      </h1>
      <p className="mt-1.5 text-[15px] text-muted">
        {adding
          ? "Sign in with the other account. The current one stays signed in, and you switch between them from the top-right menu."
          : "Sign in to see how your sites are doing today."}
      </p>
      {accounts.some((a) => !adding || !a.active) && (
        <ul className="mt-6 space-y-2" aria-label="Accounts on this browser">
          {accounts
            .filter((a) => !adding || !a.active)
            .map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void continueAs(a)}
                  className="flex w-full items-center gap-3 rounded-lg border border-border px-3 py-2.5 text-left text-sm hover:bg-surface-muted disabled:opacity-60"
                >
                  <Avatar hash={a.avatar_hash} name={a.name} email={a.email} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      Continue as {a.name}
                    </span>
                    <span className="block truncate text-xs text-muted">
                      {a.email}
                    </span>
                  </span>
                </button>
              </li>
            ))}
        </ul>
      )}
      <form
        onSubmit={submit}
        className="auth-swap mt-8 space-y-5"
        noValidate={false}
      >
        <TextField
          label="Email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoFocus={!email}
        />
        <PasswordField
          label="Password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          invalid={notice?.tone === "error"}
          aside={
            <Link
              href="/forgot-password"
              className="text-sm text-primary hover:underline"
            >
              Forgot password?
            </Link>
          }
        />
        {notice && (
          <FormNotice
            tone={notice.tone}
            message={notice.message}
            nonce={nonce}
          />
        )}
        <SubmitButton busy={busy} busyLabel="Signing in…">
          Sign in
        </SubmitButton>
        {adding && (
          <p className="text-center text-sm">
            <Link href="/" className="text-primary hover:underline">
              Back to Spider
            </Link>
          </p>
        )}
      </form>
    </>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
