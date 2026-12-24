"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import { AppShell } from "@/components/AppShell";
import { Modal } from "@/components/Modal";
import { TransferChip } from "@/components/TransferChip";
import { Button, Card, EmptyState, ErrorBox, Spinner } from "@/components/ui";
import {
  acceptIncomingTransfer,
  cancelTransfer,
  errorMessage,
  getMe,
  getTransferEvents,
  getTransfers,
  previewIncomingTransfer,
  resendTransfer,
} from "@/lib/api";
import { PROBLEM_TEXT, chipFor, formatWhen } from "@/lib/transfers";
import type { Transfer, TransferEvent, TransferPreview } from "@/lib/types";

type Direction = "outgoing" | "incoming";

const EVENT_LABEL: Record<string, string> = {
  unlocked: "Unlocked for transfer",
  relocked: "Locked again",
  invited: "Invitation sent",
  resent: "Invitation resent (new code)",
  delivery_failed: "Invitation email not delivered",
  cancelled: "Cancelled",
  expired: "Expired",
  accept_rejected: "Acceptance attempt refused",
  completed: "Ownership transferred",
};

/** Transfer Manager (MISS-0204): property transfers this workspace sent and received. */
export default function TransfersPage() {
  const [tab, setTab] = useState<Direction>("outgoing");
  const [items, setItems] = useState<Transfer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [history, setHistory] = useState<{
    transfer: Transfer;
    events: TransferEvent[] | null;
  } | null>(null);
  const [review, setReview] = useState<{
    transfer: Transfer;
    preview: TransferPreview | null;
    error: string | null;
  } | null>(null);

  const load = useCallback(async (d: Direction) => {
    setError(null);
    try {
      setItems(await getTransfers(d));
    } catch (err) {
      setError(errorMessage(err));
      setItems([]);
    }
  }, []);

  useEffect(() => {
    getMe()
      .then((me) => setIsAdmin(me.role === "admin"))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    setItems(null);
    void load(tab);
  }, [tab, load]);

  const act = async (t: Transfer, kind: "resend" | "cancel") => {
    if (
      kind === "cancel" &&
      !window.confirm(
        `Cancel the transfer of ${t.display_name} to ${t.recipient_email}? Its code stops working.`,
      )
    )
      return;
    setBusyId(t.id);
    try {
      if (kind === "resend") {
        await resendTransfer(t.id);
        toast.success(
          `New invitation sent to ${t.recipient_email}. The previous code no longer works.`,
        );
      } else {
        await cancelTransfer(t.id);
        toast.success(
          "Invitation cancelled. The property stays unlocked until you lock it.",
        );
      }
      await load(tab);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const openHistory = async (t: Transfer) => {
    setHistory({ transfer: t, events: null });
    try {
      const events = await getTransferEvents(t.id);
      setHistory({ transfer: t, events });
    } catch (err) {
      toast.error(errorMessage(err));
      setHistory(null);
    }
  };

  const openReview = async (t: Transfer) => {
    setReview({ transfer: t, preview: null, error: null });
    try {
      const preview = await previewIncomingTransfer(t.id);
      setReview({ transfer: t, preview, error: null });
    } catch (err) {
      setReview({ transfer: t, preview: null, error: errorMessage(err) });
    }
  };

  const acceptInSpider = async () => {
    if (!review || review.preview?.state !== "ready") return;
    const t = review.transfer;
    setBusyId(t.id);
    setReview({ ...review, error: null });
    try {
      await acceptIncomingTransfer(t.id);
      setReview(null);
      toast.success(`${t.display_name} is now in your Properties.`);
      await load("incoming");
    } catch (err) {
      setReview((current) =>
        current?.transfer.id === t.id
          ? { ...current, error: errorMessage(err) }
          : current,
      );
    } finally {
      setBusyId(null);
    }
  };

  const onTabKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const next = tab === "outgoing" ? "incoming" : "outgoing";
      setTab(next);
      document.getElementById(`tab-${next}`)?.focus();
    }
  };

  const person = (t: Transfer) =>
    t.direction === "outgoing"
      ? t.recipient_email
      : [t.sender_name, t.sender_workspace].filter(Boolean).join(" · ") || "—";

  const actions = (t: Transfer) => (
    <div className="flex flex-wrap gap-2">
      {t.direction === "incoming" && t.status === "pending" && isAdmin && (
        <Button variant="primary" onClick={() => void openReview(t)}>
          Review and accept
        </Button>
      )}
      {t.direction === "outgoing" && t.status === "pending" && isAdmin && (
        <>
          <Button
            variant="secondary"
            disabled={busyId === t.id}
            onClick={() => act(t, "resend")}
          >
            Resend
          </Button>
          <Button
            variant="secondary"
            disabled={busyId === t.id}
            onClick={() => act(t, "cancel")}
          >
            Cancel
          </Button>
        </>
      )}
      {t.direction === "outgoing" && t.status === "pending" && (
        <Link
          href={`/properties/${t.property_id}`}
          className="inline-flex items-center rounded-md px-2 py-1.5 text-sm font-medium text-primary hover:underline"
        >
          Property
        </Link>
      )}
      {t.status === "completed" && t.direction === "incoming" && (
        <Link
          href={`/properties/${t.property_id}`}
          className="inline-flex items-center rounded-md px-2 py-1.5 text-sm font-medium text-primary hover:underline"
        >
          Open property
        </Link>
      )}
      <Button variant="secondary" onClick={() => openHistory(t)}>
        Activity
      </Button>
    </div>
  );

  return (
    <AppShell>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Transfers</h1>
          <p className="mt-1 text-sm text-muted">
            Hand a property and its Spider history to another account, or
            receive one. Start an outgoing transfer from the property page.
          </p>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Transfer direction"
        className="mt-5 inline-flex rounded-lg bg-surface-muted p-1"
        onKeyDown={onTabKey}
      >
        {(["outgoing", "incoming"] as const).map((d) => (
          <button
            key={d}
            id={`tab-${d}`}
            role="tab"
            type="button"
            aria-selected={tab === d}
            aria-controls="transfers-panel"
            tabIndex={tab === d ? 0 : -1}
            onClick={() => setTab(d)}
            className={`rounded-md px-4 py-1.5 text-sm font-medium ${tab === d ? "bg-surface shadow-sm ring-1 ring-border" : "text-muted hover:text-foreground"}`}
          >
            {d === "outgoing" ? "Outgoing" : "Incoming"}
          </button>
        ))}
      </div>

      <div
        id="transfers-panel"
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
        className="mt-4"
      >
        {error && <ErrorBox message={error} />}
        {items === null && <Spinner />}
        {items && items.length === 0 && !error && (
          <EmptyState
            title={
              tab === "outgoing"
                ? "No outgoing transfers"
                : "No incoming transfers"
            }
          >
            {tab === "outgoing"
              ? "Open a property and choose Transfer to hand it to a buyer."
              : "When someone transfers a property to your account, it shows up here for review and acceptance."}
          </EmptyState>
        )}
        {items && items.length > 0 && (
          <>
            {/* phones: one card per transfer */}
            <ul className="space-y-3 md:hidden">
              {items.map((t) => (
                <li key={t.id}>
                  <Card className="space-y-2 p-4 text-sm">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 basis-full sm:basis-auto">
                        <div className="truncate font-medium">
                          {t.display_name}
                        </div>
                        <div className="truncate text-xs text-muted">
                          {person(t)}
                        </div>
                      </div>
                      <TransferChip chip={chipFor(t)} />
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-xs text-muted">
                      <span>Created {formatWhen(t.created_at)}</span>
                      <span>
                        {t.status === "completed"
                          ? `Completed ${formatWhen(t.completed_at)}`
                          : `Expires ${formatWhen(t.expires_at)}`}
                      </span>
                    </div>
                    {actions(t)}
                  </Card>
                </li>
              ))}
            </ul>
            <Card className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead className="border-b border-border text-left text-xs font-medium uppercase tracking-wide text-muted">
                  <tr>
                    <th className="px-4 py-3">Property</th>
                    <th className="px-4 py-3">
                      {tab === "outgoing" ? "Recipient" : "From"}
                    </th>
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3">Expires / completed</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((t) => (
                    <tr
                      key={t.id}
                      className="border-b border-border last:border-0"
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium">{t.display_name}</div>
                        <div className="font-mono text-xs text-muted">
                          {t.site_url}
                        </div>
                      </td>
                      <td className="px-4 py-3 break-all">{person(t)}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {formatWhen(t.created_at)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {t.status === "completed"
                          ? formatWhen(t.completed_at)
                          : formatWhen(t.expires_at)}
                      </td>
                      <td className="px-4 py-3">
                        <TransferChip chip={chipFor(t)} />
                      </td>
                      <td className="px-4 py-3">{actions(t)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </>
        )}
      </div>

      {review && (
        <Modal
          title={`Receive ${review.transfer.display_name}`}
          description={review.transfer.site_url}
          onClose={() => setReview(null)}
          busy={busyId === review.transfer.id}
          footer={
            <>
              <Button
                variant="secondary"
                disabled={busyId === review.transfer.id}
                onClick={() => setReview(null)}
              >
                Keep pending
              </Button>
              {review.preview?.state === "ready" && (
                <Button
                  data-autofocus
                  disabled={busyId === review.transfer.id}
                  onClick={() => void acceptInSpider()}
                >
                  {busyId === review.transfer.id
                    ? "Accepting…"
                    : "Accept transfer"}
                </Button>
              )}
            </>
          }
        >
          {review.preview === null && !review.error ? (
            <Spinner label="Checking this transfer…" />
          ) : review.preview ? (
            <div className="space-y-4 text-sm">
              <p>
                <span className="text-muted">From:</span>{" "}
                {[
                  review.preview.transfer.sender_name,
                  review.preview.transfer.sender_workspace,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <p>
                <span className="text-muted">To workspace:</span>{" "}
                {review.preview.destination_workspace ?? "—"}
              </p>
              {review.preview.state === "ready" ? (
                <p>
                  Accepting moves this property and its Spider history to your
                  workspace. The sender will lose access in Spider.
                </p>
              ) : (
                <ErrorBox
                  message={
                    review.preview.state in PROBLEM_TEXT
                      ? PROBLEM_TEXT[
                          review.preview.state as keyof typeof PROBLEM_TEXT
                        ].body
                      : "This transfer has already been completed."
                  }
                />
              )}
              <p className="text-muted">{review.preview.google_note}</p>
            </div>
          ) : null}
          {review.error && <ErrorBox message={review.error} />}
        </Modal>
      )}

      {history && (
        <Modal
          title={`Activity: ${history.transfer.display_name}`}
          description={history.transfer.site_url}
          onClose={() => setHistory(null)}
        >
          {history.events === null ? (
            <Spinner />
          ) : (
            <ol className="space-y-2 text-sm">
              {history.events.map((e) => (
                <li
                  key={e.id}
                  className="flex flex-col border-b border-border pb-2 last:border-0 sm:flex-row sm:justify-between sm:gap-4"
                >
                  <span>
                    {EVENT_LABEL[e.type] ?? e.type}
                    {e.actor && (
                      <span className="text-muted"> · {e.actor}</span>
                    )}
                    {e.reason && (
                      <span className="text-muted">
                        {" "}
                        ({e.reason.replace(/_/g, " ")})
                      </span>
                    )}
                  </span>
                  <time
                    className="text-xs whitespace-nowrap text-muted"
                    dateTime={e.created_at}
                  >
                    {formatWhen(e.created_at)}
                  </time>
                </li>
              ))}
            </ol>
          )}
        </Modal>
      )}
    </AppShell>
  );
}
