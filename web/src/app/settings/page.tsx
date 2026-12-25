"use client";

import { useEffect, useState } from "react";
import { toast } from "react-toastify";
import { Avatar } from "@/components/Avatar";
import { AppShell } from "@/components/AppShell";
import {
  AlertsSettings,
  WebhooksSettings,
} from "@/components/IntegrationsSettings";
import { GoogleConnection } from "@/components/GoogleConnection";
import { BrandSettings } from "@/components/BrandSettings";
import { RulesSettings } from "@/components/RulesSettings";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button, Card, ErrorBox, Spinner } from "@/components/ui";
import { errorMessage, getMe, getSettings, updateMe } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import type { Settings, User } from "@/lib/types";

export default function SettingsPage() {
  const [data, setData] = useState<Settings | null>(null);
  const [me, setMe] = useState<User | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [savingDigest, setSavingDigest] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([getSettings(), getMe()])
      .then(([s, u]) => {
        setData(s);
        setMe(u);
        setName(u.name);
        setEmail(u.email);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const dirty =
    me !== null &&
    (name.trim() !== me.name || email.trim().toLowerCase() !== me.email);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await updateMe({
        name: name.trim(),
        email: email.trim(),
      });
      setMe(updated);
      setName(updated.name);
      setEmail(updated.email);
      toast.success("Account updated");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  // saved on toggle, independently of the name/email form (MISS-0196)
  const toggleDigest = async (enabled: boolean) => {
    setSavingDigest(true);
    try {
      const updated = await updateMe({ weekly_opportunities_email: enabled });
      setMe((prev) =>
        prev
          ? {
              ...prev,
              weekly_opportunities_email: updated.weekly_opportunities_email,
            }
          : updated,
      );
      toast.success(
        enabled
          ? "Weekly opportunities email on"
          : "Weekly opportunities email off",
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSavingDigest(false);
    }
  };

  return (
    <AppShell>
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      {error && (
        <div className="mt-4">
          <ErrorBox message={error} />
        </div>
      )}
      {!data && !error && <Spinner />}
      {data && me && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <Card className="p-6 lg:col-span-2">
            <h2 className="font-medium">General</h2>
            <p className="mt-1 text-sm text-muted">
              Your account and how Spider looks on this device.
            </p>
            <div className="mt-5 flex items-center gap-3 text-sm">
              <Avatar
                size="lg"
                hash={me.avatar_hash}
                name={me.name}
                email={me.email}
              />
              <p className="text-muted">
                Your picture comes from{" "}
                <a
                  href="https://gravatar.com"
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary hover:underline"
                >
                  Gravatar
                </a>
                , matched on your account email. Without one, Spider shows your
                initials.
              </p>
            </div>
            <form onSubmit={save} className="mt-5 grid gap-5 md:grid-cols-2">
              <label className="block text-sm">
                <span className="text-muted">Account name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={120}
                  className="mt-1 w-full rounded-md border border-border px-3 py-2 outline-none focus:border-primary"
                />
              </label>
              <label className="block text-sm">
                <span className="text-muted">Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="mt-1 w-full rounded-md border border-border px-3 py-2 outline-none focus:border-primary"
                />
                <span className="mt-1 block text-xs text-muted">
                  Used to sign in. Changing it takes effect at the next login.
                </span>
              </label>
              <div className="text-sm">
                <span className="text-muted">Created at</span>
                <div className="mt-1 py-2">{formatDateTime(me.created_at)}</div>
              </div>
              <div className="text-sm">
                <span className="text-muted">Role</span>
                <div className="mt-1 py-2 capitalize">{me.role}</div>
              </div>
              <div className="text-sm md:col-span-2">
                <span className="text-muted">Theme</span>
                <div className="mt-1 flex flex-wrap items-center gap-3">
                  <ThemeToggle />
                  <span className="text-xs text-muted">
                    Auto follows your system setting. Saved in this browser
                    only.
                  </span>
                </div>
              </div>
              <div id="email-preferences" className="text-sm md:col-span-2">
                <span className="text-muted">Email preferences</span>
                <label className="mt-1 flex items-start gap-3 py-2">
                  <input
                    type="checkbox"
                    checked={me.weekly_opportunities_email !== false}
                    disabled={savingDigest}
                    onChange={(e) => toggleDigest(e.target.checked)}
                    className="mt-0.5 accent-primary"
                  />
                  <span>
                    <span className="block">Weekly opportunities email</span>
                    <span className="block text-xs text-muted">
                      Mondays at 08:00 (Paris): the opportunities found in the
                      past 7 days. Sent to workspace admins
                      {me.role === "admin"
                        ? "."
                        : "; you will receive it once you are an admin."}
                    </span>
                  </span>
                </label>
              </div>
              <div className="md:col-span-2">
                <Button type="submit" disabled={!dirty || saving}>
                  {saving ? "Saving…" : "Save changes"}
                </Button>
              </div>
            </form>
          </Card>

          <RulesSettings />

          <AlertsSettings />

          <WebhooksSettings isAdmin={me.role === "admin"} />

          <BrandSettings
            initial={data.brand ?? {}}
            logo={data.logo ?? null}
            missing={data.branding_missing ?? []}
            isAdmin={me.role === "admin"}
          />

          <Card className="p-6">
            <h2 className="font-medium">Workspace</h2>
            <dl className="mt-3 grid grid-cols-3 gap-y-2 text-sm">
              <dt className="text-muted">Name</dt>
              <dd className="col-span-2">{data.workspace.name}</dd>
              <dt className="text-muted">Slug</dt>
              <dd className="col-span-2 font-mono text-xs">
                {data.workspace.slug}
              </dd>
            </dl>
          </Card>
          <GoogleConnection />
          <Card className="p-6">
            <h2 className="font-medium">Search Console access</h2>
            <dl className="mt-3 grid grid-cols-3 gap-y-2 text-sm">
              <dt className="text-muted">Service account</dt>
              <dd className="col-span-2 break-all font-mono text-xs">
                {data.serviceAccountEmail}
              </dd>
              <dt className="text-muted">Mode</dt>
              <dd className="col-span-2">
                {data.mock
                  ? "Fixtures (GSC_MOCK=1), no Google calls"
                  : "Live Google Search Console API"}
              </dd>
              <dt className="text-muted">Access check</dt>
              <dd className="col-span-2">{data.schedule.accessCheck}</dd>
              <dt className="text-muted">Sync</dt>
              <dd className="col-span-2">{data.schedule.incrementalSync}</dd>
            </dl>
          </Card>
        </div>
      )}
    </AppShell>
  );
}
