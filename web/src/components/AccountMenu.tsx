"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, LogOut, UserPlus, X } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import {
  AccountExpiredError,
  endAllSessions,
  endSession,
  forgetAccount,
  getMe,
  landingAfterSwitch,
  listAccounts,
  switchAccount,
} from "@/lib/api";
import type { BrowserAccount, User } from "@/lib/types";

const addAccountUrl = (email?: string) =>
  `/login?add=1${email ? `&email=${encodeURIComponent(email)}` : ""}`;

/**
 * Top-right profile menu (MISS-0206): who is signed in, the other accounts of this browser
 * one click away, add another account, sign out. Every change of account is a full page
 * load, so nothing of the previous account stays in memory or in the router cache.
 */
export function AccountMenu() {
  const pathname = usePathname();
  const [me, setMe] = useState<User | null>(null);
  const [open, setOpen] = useState(false);
  const [accounts, setAccounts] = useState<BrowserAccount[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void getMe()
      .then(setMe)
      .catch(() => undefined);
  }, []);

  const load = useCallback(() => {
    setError(null);
    void listAccounts()
      .then(setAccounts)
      .catch(() => setError("Could not load the accounts of this browser."));
  }, []);

  useEffect(() => {
    if (!open) return;
    load();
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, load]);

  const switchTo = async (account: BrowserAccount) => {
    if (account.status === "expired") {
      window.location.assign(addAccountUrl(account.email));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await switchAccount(account.id);
      window.location.assign(landingAfterSwitch(pathname));
    } catch (err) {
      if (err instanceof AccountExpiredError) {
        window.location.assign(addAccountUrl(account.email));
        return;
      }
      setError(err instanceof Error ? err.message : "Could not switch account");
      setBusy(false);
    }
  };

  const forget = async (account: BrowserAccount) => {
    setError(null);
    try {
      await forgetAccount(account.id);
      setAccounts((list) => list?.filter((a) => a.id !== account.id) ?? null);
    } catch {
      setError("Could not remove the account.");
    }
  };

  // full navigation, not router.push: drops the client router cache so Back cannot
  // bring the signed-in screens back with their old data (MISS-0199)
  const signOut = async () => {
    setBusy(true);
    const takenOver = await endSession();
    window.location.replace(
      takenOver ? (previewing ? "/x-dashboard" : "/") : "/login",
    );
  };

  const signOutAll = async () => {
    setBusy(true);
    await endAllSessions();
    window.location.replace("/login");
  };

  // MITP-1070: a preview only offers its own way out (the banner and the menu entry)
  const previewing = Boolean(me?.impersonated_by);
  const others = previewing ? [] : (accounts ?? []).filter((a) => !a.active);
  const label = me ? `Account: ${me.name}` : "Account";

  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={label}
        title={me?.email}
        className="flex items-center gap-2 rounded-full p-1 pr-2 text-sm hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Avatar hash={me?.avatar_hash} name={me?.name} email={me?.email} />
        <span className="hidden max-w-40 truncate sm:block">
          {me?.name ?? ""}
        </span>
        <ChevronDown className="h-4 w-4 text-muted" aria-hidden />
      </button>

      {open && (
        <div
          role="group"
          aria-label="Accounts"
          className="absolute right-0 top-full z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-surface text-sm shadow-lg"
        >
          <div className="flex items-center gap-3 border-b border-border p-4">
            <Avatar
              size="lg"
              hash={me?.avatar_hash}
              name={me?.name}
              email={me?.email}
            />
            <div className="min-w-0">
              <div className="truncate font-medium">{me?.name}</div>
              <div className="truncate text-xs text-muted">{me?.email}</div>
              {me?.workspace_name && (
                <div className="truncate text-xs text-muted">
                  {me.workspace_name}
                </div>
              )}
            </div>
          </div>

          {others.length > 0 && (
            <ul
              className="border-b border-border p-2"
              aria-label="Other accounts"
            >
              {others.map((a) => (
                <li key={a.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={busy || a.status === "unavailable"}
                    onClick={() => void switchTo(a)}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-surface-muted disabled:opacity-60"
                  >
                    <Avatar
                      hash={a.avatar_hash}
                      name={a.name}
                      email={a.email}
                    />
                    <span className="min-w-0">
                      <span className="block truncate">
                        <span className="sr-only">Switch to </span>
                        {a.name}
                      </span>
                      <span className="block truncate text-xs text-muted">
                        {a.status === "expired"
                          ? "Session expired. Sign in again"
                          : a.status === "unavailable"
                            ? "Not reachable right now"
                            : a.name === a.email
                              ? (a.workspace_name ?? "")
                              : a.email}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void forget(a)}
                    aria-label={`Remove ${a.email} from this browser`}
                    title="Remove from this browser"
                    className="rounded-md p-1.5 text-muted hover:bg-surface-muted hover:text-foreground"
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {error && (
            <p role="alert" className="px-4 pt-3 text-xs text-danger">
              {error}
            </p>
          )}

          <div className="p-2">
            {!previewing && (
              <a
                href={addAccountUrl()}
                className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-surface-muted"
              >
                <UserPlus className="h-4 w-4 text-muted" aria-hidden />
                Add another account
              </a>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void signOut()}
              className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-surface-muted disabled:opacity-60"
            >
              <LogOut className="h-4 w-4 text-muted" aria-hidden />
              {previewing ? "Exit preview" : "Sign out"}
            </button>
            {others.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void signOutAll()}
                className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-muted hover:bg-surface-muted hover:text-foreground disabled:opacity-60"
              >
                <LogOut className="h-4 w-4" aria-hidden />
                Sign out of all accounts
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
