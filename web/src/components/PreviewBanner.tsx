"use client";

import { useEffect, useState } from "react";
import { Eye } from "lucide-react";
import { Button } from "@/components/ui";
import { errorMessage, exitPreview, getMe } from "@/lib/api";
import type { User } from "@/lib/types";

/** Shown on every page while a super admin views a client account (MITP-1070). */
export function PreviewBanner() {
  const [me, setMe] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getMe()
      .then(setMe)
      .catch(() => undefined);
  }, []);

  if (!me?.impersonated_by) return null;

  const exit = async () => {
    setBusy(true);
    setError(null);
    try {
      await exitPreview();
      // full page load: nothing of the client's data stays in memory
      window.location.replace("/x-dashboard");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-warning/30 bg-warning-soft px-4 py-2 text-sm text-warning lg:px-8"
    >
      <span className="flex min-w-0 items-center gap-2">
        <Eye className="h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0 break-words">
          Viewing as <strong>{me.email}</strong>. Read-only: changes are
          refused.
        </span>
      </span>
      <Button variant="secondary" disabled={busy} onClick={() => void exit()}>
        {busy ? "Leaving…" : "Exit preview"}
      </Button>
      {error && (
        <p role="alert" className="w-full text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
