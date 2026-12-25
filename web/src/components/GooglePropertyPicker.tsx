"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import { Button, ErrorBox, Spinner, StatusChip } from "@/components/ui";
import {
  addGoogleProperties,
  errorMessage,
  errorStatus,
  getGoogleProperties,
} from "@/lib/api";
import type { GoogleProperty } from "@/lib/types";

/** Properties of the connected Google account; the ones Spider already reads cannot be ticked. */
export function GooglePropertyPicker({ onLost }: { onLost: () => void }) {
  const [items, setItems] = useState<GoogleProperty[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setItems(await getGoogleProperties());
    } catch (err) {
      setError(errorMessage(err));
      // 409: the access just turned out to be gone, the card above now asks to reconnect
      if (errorStatus(err) === 409) onLost();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async () => {
    setBusy(true);
    try {
      const res = await addGoogleProperties(picked);
      if (res.added.length)
        toast.success(
          `${res.added.length} ${res.added.length === 1 ? "property" : "properties"} added. Loading 16 months of data.`,
        );
      for (const s of res.skipped) toast.info(`${s.site_url}: ${s.reason}`);
      setPicked([]);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (error)
    return (
      <div className="mt-4">
        <ErrorBox message={error} />
      </div>
    );
  if (!items) return <Spinner label="Reading your properties…" />;
  if (!items.length)
    return (
      <p className="mt-4 text-sm text-muted">
        This Google account has no verified Search Console property.
      </p>
    );

  return (
    <fieldset className="mt-5" disabled={busy}>
      <legend className="text-sm font-medium">Properties to add</legend>
      <ul className="mt-2 max-h-80 divide-y divide-border overflow-y-auto rounded-md border border-border">
        {items.map((i) => {
          const connected = i.property?.status === "connected";
          return (
            <li
              key={i.site_url}
              className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
            >
              <label className="flex min-w-0 items-center gap-3">
                <input
                  type="checkbox"
                  className="shrink-0"
                  checked={connected || picked.includes(i.site_url)}
                  disabled={connected}
                  onChange={(e) =>
                    setPicked((prev) =>
                      e.target.checked
                        ? [...prev, i.site_url]
                        : prev.filter((u) => u !== i.site_url),
                    )
                  }
                />
                <span className="break-all">{i.site_url}</span>
              </label>
              {i.property && (
                <Link
                  href={`/properties/${i.property.id}`}
                  className="shrink-0 hover:underline"
                >
                  <StatusChip status={i.property.status} />
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      <Button
        type="button"
        className="mt-3"
        onClick={add}
        disabled={busy || !picked.length}
      >
        {busy ? "Adding…" : `Add selected (${picked.length})`}
      </Button>
    </fieldset>
  );
}
