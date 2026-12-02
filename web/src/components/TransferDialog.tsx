"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import { ArrowRightLeft, Lock, LockOpen, Mail } from "lucide-react";
import { Modal } from "@/components/Modal";
import { TransferChip } from "@/components/TransferChip";
import { Button, ErrorBox, Spinner } from "@/components/ui";
import {
  cancelTransfer,
  errorMessage,
  getMe,
  getPropertyTransfer,
  inviteTransfer,
  lockPropertyTransfer,
  resendTransfer,
  unlockPropertyTransfer,
} from "@/lib/api";
import { chipFor, formatWhen } from "@/lib/transfers";
import type { PropertyTransferState } from "@/lib/types";

const GOOGLE_NOTE =
  "Spider ownership is not Google ownership. The property keeps syncing through Spider’s service account, but Search Console, Google Analytics and the domain registrar stay with you until you add the new owner there yourself.";

const inputCls =
  "w-full rounded-md border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20";

/**
 * Property header entry point (MISS-0204): the owner's transfer state and actions. Admins only;
 * members see nothing (the API refuses them anyway).
 */
export function PropertyTransferButton({
  propertyId,
  propertyName,
  siteUrl,
}: {
  propertyId: number;
  propertyName: string;
  siteUrl: string;
}) {
  const [isAdmin, setIsAdmin] = useState(false);
  const [state, setState] = useState<PropertyTransferState | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await getPropertyTransfer(propertyId));
    } catch {
      setState(null);
    }
  }, [propertyId]);

  useEffect(() => {
    let alive = true;
    getMe()
      .then((me) => {
        if (!alive || me.role !== "admin") return;
        setIsAdmin(true);
        void load();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [load]);

  if (!isAdmin) return null;
  const chip = state?.transfer
    ? chipFor(state.transfer)
    : state?.unlocked_at
      ? "unlocked"
      : null;

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        <ArrowRightLeft className="h-4 w-4" aria-hidden />
        Transfer
        {chip && <span className="sr-only">({chip.replace("_", " ")})</span>}
      </Button>
      {chip && (
        <span className="hidden sm:inline">
          <TransferChip chip={chip} />
        </span>
      )}
      {open && (
        <TransferDialog
          propertyId={propertyId}
          propertyName={propertyName}
          siteUrl={siteUrl}
          initial={state}
          onClose={() => setOpen(false)}
          onChange={setState}
        />
      )}
    </>
  );
}

export function TransferDialog({
  propertyId,
  propertyName,
  siteUrl,
  initial,
  onClose,
  onChange,
}: {
  propertyId: number;
  propertyName: string;
  siteUrl: string;
  initial: PropertyTransferState | null;
  onClose: () => void;
  onChange: (s: PropertyTransferState) => void;
}) {
  const [state, setState] = useState<PropertyTransferState | null>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [confirm, setConfirm] = useState("");
  const [confirmUnlock, setConfirmUnlock] = useState(false);

  useEffect(() => {
    if (initial) return;
    getPropertyTransfer(propertyId)
      .then(setState)
      .catch((err) => setError(errorMessage(err)));
  }, [initial, propertyId]);

  const run = async (
    fn: () => Promise<PropertyTransferState>,
    success?: string,
  ) => {
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      setState(next);
      onChange(next);
      if (success) toast.success(success);
      return next;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const mismatch =
    confirm.length > 0 &&
    email.trim().toLowerCase() !== confirm.trim().toLowerCase();
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mismatch || !email.trim()) return;
    const next = await run(() =>
      inviteTransfer(propertyId, email.trim(), confirm.trim()),
    );
    if (next?.transfer) {
      setEmail("");
      setConfirm("");
      if (next.transfer.delivery_status === "sent")
        toast.success(`Invitation sent to ${next.transfer.recipient_email}`);
      else
        toast.error(
          "Invitation created, but the email was not delivered. Use Resend.",
        );
    }
  };

  const t = state?.transfer ?? null;
  const unlocked = !!state?.unlocked_at;

  return (
    <Modal
      title={`Transfer ${propertyName}`}
      description={<span className="font-mono text-xs">{siteUrl}</span>}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Link
            href="/transfers"
            className="inline-flex items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium text-muted hover:text-foreground"
          >
            Open Transfer Manager
          </Link>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Close
          </Button>
        </>
      }
    >
      {!state && !error && (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      )}
      {error && <ErrorBox message={error} />}

      {state && !unlocked && (
        <div className="space-y-4 text-sm">
          <div className="flex items-start gap-3 rounded-lg bg-surface-muted p-3">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden />
            <p>
              This property is <strong>locked</strong> (normal state). To give
              it to a buyer, unlock it for transfer, then invite their email
              address. Unlocking shares nothing and changes no ownership: you
              keep the property until the person you invite accepts.
            </p>
          </div>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={confirmUnlock}
              onChange={(e) => setConfirmUnlock(e.target.checked)}
              data-autofocus
            />
            <span>
              I own {propertyName} and want to transfer it to another Spider
              account.
            </span>
          </label>
          <Button
            disabled={!confirmUnlock || busy}
            onClick={() =>
              run(
                () => unlockPropertyTransfer(propertyId),
                "Property unlocked for transfer",
              )
            }
          >
            <LockOpen className="h-4 w-4" aria-hidden />
            Unlock for transfer
          </Button>
        </div>
      )}

      {state && unlocked && !t && (
        <form onSubmit={send} className="space-y-4 text-sm" noValidate>
          <div className="flex flex-wrap items-center gap-2">
            <TransferChip chip="unlocked" />
            <span className="text-muted">
              since {formatWhen(state.unlocked_at)}
            </span>
          </div>
          <div>
            <label htmlFor="transfer-email" className="mb-1 block font-medium">
              New owner’s email
            </label>
            <input
              id="transfer-email"
              type="email"
              autoComplete="off"
              required
              className={inputCls}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              data-autofocus
            />
          </div>
          <div>
            <label
              htmlFor="transfer-email-confirm"
              className="mb-1 block font-medium"
            >
              Confirm email
            </label>
            <input
              id="transfer-email-confirm"
              type="email"
              autoComplete="off"
              required
              className={inputCls}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              onPaste={(e) => e.preventDefault()}
              aria-invalid={mismatch}
              aria-describedby={
                mismatch ? "transfer-email-mismatch" : undefined
              }
            />
            {mismatch && (
              <p
                id="transfer-email-mismatch"
                className="mt-1 text-xs text-danger"
              >
                The two addresses do not match.
              </p>
            )}
          </div>
          <p className="text-muted">
            They get an email with a single-use code, valid 7 days. They need a
            Spider account with this address (they can create one from the
            link). You keep the property until they accept.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              type="submit"
              disabled={busy || !email.trim() || !confirm.trim() || mismatch}
            >
              <Mail className="h-4 w-4" aria-hidden />
              Send invitation
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() =>
                run(
                  () => lockPropertyTransfer(propertyId),
                  "Property locked again",
                )
              }
            >
              <Lock className="h-4 w-4" aria-hidden />
              Lock again
            </Button>
          </div>
        </form>
      )}

      {state && t && (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <TransferChip chip={chipFor(t)} />
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt className="text-muted">Recipient</dt>
            <dd className="break-all font-medium">{t.recipient_email}</dd>
            <dt className="text-muted">Sent</dt>
            <dd>{formatWhen(t.created_at)}</dd>
            <dt className="text-muted">Expires</dt>
            <dd>{formatWhen(t.expires_at)}</dd>
            <dt className="text-muted">Email</dt>
            <dd>
              {t.delivery_status === "sent"
                ? "Delivered to the mail server"
                : `Not delivered${t.delivery_error ? `: ${t.delivery_error}` : ""}`}
            </dd>
          </dl>
          <p className="text-muted">
            You still own this property. It moves only when {t.recipient_email}{" "}
            signs in and accepts with the code.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button
              disabled={busy}
              onClick={() =>
                run(
                  () => resendTransfer(t.id),
                  `New invitation sent to ${t.recipient_email}. The previous code no longer works.`,
                )
              }
              data-autofocus
            >
              <Mail className="h-4 w-4" aria-hidden />
              Resend (new code)
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                run(() => cancelTransfer(t.id), "Invitation cancelled")
              }
            >
              Cancel invitation
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                run(
                  () => lockPropertyTransfer(propertyId),
                  "Invitation cancelled and property locked",
                )
              }
            >
              <Lock className="h-4 w-4" aria-hidden />
              Cancel and lock
            </Button>
          </div>
          <p className="text-xs text-muted">
            To invite someone else, cancel this invitation first.
          </p>
        </div>
      )}

      {state && (
        <p className="mt-5 border-t border-border pt-3 text-xs text-muted">
          {GOOGLE_NOTE}
        </p>
      )}
    </Modal>
  );
}
