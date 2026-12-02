"use client";

import Link from "next/link";
import { EmailBrandLink } from "@/components/EmailBrandLink";
import { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import { AppShell } from "@/components/AppShell";
import { Avatar } from "@/components/Avatar";
import { SignupsCard } from "@/components/SignupsCard";
import { SuperAdminLink } from "@/components/SuperAdminLink";
import { Button, Card, ErrorBox, Spinner } from "@/components/ui";
import {
  deactivateUser,
  endSession,
  errorMessage,
  getMe,
  getSyncHealth,
  inviteUser,
  listUsers,
  revokeMySessions,
  revokeUserSessions,
  type SyncHealth,
} from "@/lib/api";
import { PresenceBadge } from "@/components/PresenceBadge";
import { formatDateTime } from "@/lib/format";
import type { User } from "@/lib/types";

export default function SystemPage() {
  const [health, setHealth] = useState<SyncHealth | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [me, setMe] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState({
    email: "",
    name: "",
    role: "member" as "member" | "admin",
  });
  const [issued, setIssued] = useState<{
    email: string;
    password: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  /** when the panel last loaded successfully; shown so old data is never taken for current */
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [timeoutMin, setTimeoutMin] = useState(5);

  const load = useCallback(async () => {
    try {
      const [h, u, m] = await Promise.all([
        getSyncHealth(),
        listUsers(),
        getMe(),
      ]);
      setHealth(h);
      setUsers(u.items);
      if (u.presence_timeout_ms)
        setTimeoutMin(Math.round(u.presence_timeout_ms / 60_000));
      setMe(m);
      setUpdatedAt(new Date());
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 30_000);
    // back to the tab: refresh now instead of showing up to 30 s old presence
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const submitInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await inviteUser(invite);
      setIssued({ email: r.user.email, password: r.temporary_password });
      setInvite({ email: "", name: "", role: "member" });
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (u: User) => {
    if (!window.confirm(`Deactivate ${u.email}? They can no longer sign in.`))
      return;
    setBusy(true);
    try {
      await deactivateUser(u.id);
      toast.success("User deactivated");
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (u: User) => {
    if (!window.confirm(`Sign ${u.email} out of every device?`)) return;
    setBusy(true);
    try {
      await revokeUserSessions(u.id);
      toast.success("Sessions revoked");
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const revokeMine = async () => {
    if (!window.confirm("Sign out of every device, including this one?"))
      return;
    await revokeMySessions().catch(() => undefined);
    await endSession();
    window.location.replace("/login");
  };

  const isAdmin = me?.role === "admin";
  const stale = Boolean(error && updatedAt);

  return (
    <AppShell>
      <h1 className="text-2xl font-semibold tracking-tight">System</h1>
      <p className="mt-1 text-sm text-muted">
        Sync health, failures and beta access. Refreshes every 30 s.
      </p>
      <EmailBrandLink />
      {error && (
        <div className="mt-4">
          <ErrorBox message={error} />
        </div>
      )}
      {!health && !error && <Spinner />}
      {health && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-medium">Sync health</h2>
              <span
                className={`rounded-md px-2 py-0.5 text-xs font-medium ${!health.ok ? "bg-danger-soft text-danger" : !health.complete ? "bg-warning-soft text-warning" : "bg-success-soft text-success"}`}
              >
                {!health.ok
                  ? "Needs attention"
                  : !health.complete
                    ? "Fresh, incomplete"
                    : "Healthy"}
              </span>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-y-1 text-sm sm:grid-cols-4">
              <dt className="text-muted">Connected</dt>
              <dd className="tabular">
                {health.properties.connected} / {health.properties.total}
              </dd>
              <dt className="text-muted">Pending</dt>
              <dd className="tabular">{health.properties.pending}</dd>
              <dt className="text-muted">Revoked</dt>
              <dd className="tabular">{health.properties.revoked}</dd>
              <dt className="text-muted">Error</dt>
              <dd className="tabular">{health.properties.error}</dd>
            </dl>
            {health.mock && (
              <div className="mt-3 rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">
                GSC_MOCK=1 — this instance serves recorded fixtures, not live
                Google data.
              </div>
            )}
            <h3 className="mt-4 text-sm font-medium">
              Stale (no sync in 36 h)
            </h3>
            {health.properties.stale.length === 0 ? (
              <p className="text-sm text-muted">None.</p>
            ) : (
              <ul className="mt-1 text-sm">
                {health.properties.stale.map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/properties/${p.id}`}
                      className="hover:text-primary"
                    >
                      {p.site_url}
                    </Link>{" "}
                    <span className="text-muted">
                      last {formatDateTime(p.last_sync_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <h3 className="mt-4 text-sm font-medium">
              Incomplete coverage (last run partial)
            </h3>
            {health.properties.partial.length === 0 ? (
              <p className="text-sm text-muted">None.</p>
            ) : (
              <ul className="mt-1 space-y-1 text-sm">
                {health.properties.partial.map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/properties/${p.id}`}
                      className="hover:text-primary"
                    >
                      {p.site_url}
                    </Link>{" "}
                    <span className="text-warning">
                      {Object.entries(p.coverage?.dimensions ?? {})
                        .filter(([, c]) => c && c.status !== "complete")
                        .map(
                          ([d, c]) =>
                            `${d}: ${c!.reason === "page_cap" ? "page cap" : "fetch failed"}`,
                        )
                        .join(", ") || "partial"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <h3 className="mt-4 text-sm font-medium">Properties with errors</h3>
            {health.properties.with_errors.length === 0 ? (
              <p className="text-sm text-muted">None.</p>
            ) : (
              <ul className="mt-1 space-y-1 text-sm">
                {health.properties.with_errors.map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/properties/${p.id}`}
                      className="hover:text-primary"
                    >
                      {p.site_url}
                    </Link>{" "}
                    <span className="text-danger">{p.last_error}</span>
                  </li>
                ))}
              </ul>
            )}
            <h3 className="mt-4 text-sm font-medium">Failed runs (last 20)</h3>
            {health.failed_runs.length === 0 ? (
              <p className="text-sm text-muted">None.</p>
            ) : (
              <ul className="mt-1 space-y-1 text-sm">
                {health.failed_runs.map((r) => (
                  <li key={r.id}>
                    <span className="text-muted">
                      {formatDateTime(r.started_at)}
                    </span>{" "}
                    ·{" "}
                    <Link
                      href={`/properties/${r.property_id}`}
                      className="hover:text-primary"
                    >
                      property #{r.property_id}
                    </Link>{" "}
                    · {r.kind} · <span className="text-danger">{r.error}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {isAdmin && <SuperAdminLink />}
          {isAdmin && <SignupsCard />}

          <Card className="p-5">
            <h2 className="font-medium">Beta access</h2>
            <p className="mt-1 text-sm text-muted">
              Invite-only: an admin creates accounts here. The temporary
              password is shown once; send it through a separate channel.
            </p>
            {isAdmin ? (
              <form
                onSubmit={submitInvite}
                className="mt-4 grid gap-3 sm:grid-cols-2"
              >
                <input
                  type="email"
                  required
                  placeholder="email@company.com"
                  value={invite.email}
                  onChange={(e) =>
                    setInvite({ ...invite, email: e.target.value })
                  }
                  aria-label="Email"
                  className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                />
                <input
                  required
                  placeholder="Name"
                  value={invite.name}
                  onChange={(e) =>
                    setInvite({ ...invite, name: e.target.value })
                  }
                  aria-label="Name"
                  className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                />
                <select
                  value={invite.role}
                  onChange={(e) =>
                    setInvite({
                      ...invite,
                      role: e.target.value as "member" | "admin",
                    })
                  }
                  aria-label="Role"
                  className="rounded-md border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary"
                >
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
                <Button type="submit" disabled={busy}>
                  Invite
                </Button>
              </form>
            ) : (
              <p className="mt-3 text-sm text-muted">
                Only admins can invite users.
              </p>
            )}
            {issued && (
              <div className="mt-4 rounded-md border border-success/30 bg-success-soft p-3 text-sm">
                <div>
                  Account created for <strong>{issued.email}</strong>. Temporary
                  password (shown once):
                </div>
                <code className="mt-1 block select-all rounded bg-surface px-2 py-1 font-mono">
                  {issued.password}
                </code>
                <button
                  type="button"
                  onClick={() => setIssued(null)}
                  className="mt-2 text-xs text-primary hover:underline"
                >
                  I have copied it
                </button>
              </div>
            )}
            <div className="mt-5 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-medium">Users</h3>
              {updatedAt && (
                <span
                  className={`text-xs ${stale ? "text-warning" : "text-muted"}`}
                  data-testid="users-updated"
                >
                  {stale ? "Out of date — last updated " : "Updated "}
                  {updatedAt.toLocaleTimeString("en-GB")}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-muted">
              Online = active in the last {timeoutMin} min. Signing out shows
              the member offline at once; they stay in the list.
            </p>
            <ul
              className={`mt-2 divide-y divide-border text-sm ${stale ? "opacity-60" : ""}`}
            >
              {users.map((u) => (
                <li
                  key={u.id}
                  className="flex items-center justify-between gap-3 py-2"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <Avatar
                      hash={u.avatar_hash}
                      name={u.name}
                      email={u.email}
                      className="mt-0.5"
                    />
                    <div className="min-w-0">
                      <div>
                        {u.name}{" "}
                        <span className="text-xs text-muted">· {u.role}</span>
                      </div>
                      <div className="text-xs text-muted">
                        {u.email} · since {formatDateTime(u.created_at)}
                      </div>
                      <PresenceBadge
                        presence={u.presence}
                        showSessions={isAdmin}
                      />
                    </div>
                  </div>
                  {isAdmin && me?.id !== u.id && (
                    <div className="flex gap-2">
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() => revoke(u)}
                      >
                        Sign out everywhere
                      </Button>
                      <Button
                        variant="danger"
                        disabled={busy}
                        onClick={() => remove(u)}
                      >
                        Deactivate
                      </Button>
                    </div>
                  )}
                  {me?.id === u.id && (
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={revokeMine}
                    >
                      Sign me out everywhere
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </AppShell>
  );
}
