"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import {
  ArrowRightLeft,
  CheckCircle2,
  CircleAlert,
  UserRound,
} from "lucide-react";
import { Modal } from "@/components/Modal";
import { SpiderLogo } from "@/components/SpiderLogo";
import { Button, Spinner } from "@/components/ui";
import {
  acceptTransfer,
  endSession,
  errorCode,
  errorMessage,
  errorStatus,
  getMe,
  previewTransfer,
} from "@/lib/api";
import {
  PROBLEM_TEXT,
  TRANSFER_CODE_RE,
  acceptPath,
  formatWhen,
} from "@/lib/transfers";
import type { TransferPreview, TransferProblem } from "@/lib/types";

type View =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "wrong-account"; signedInAs: string; invited: string }
  | { kind: "problem"; problem: TransferProblem }
  | { kind: "error"; message: string }
  | { kind: "ready"; preview: TransferPreview }
  | { kind: "done"; propertyId: number; preview: TransferPreview | null };

const linkBtn =
  "inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-[15px] font-medium sm:w-auto";

/**
 * Recipient side of a property transfer (MISS-0204). Reachable signed in or out: signed out it
 * explains what is needed and keeps the code through sign-in / sign-up via `next`. Nothing
 * moves until the right account explicitly confirms.
 */
function Accept() {
  const params = useSearchParams();
  const code = params.get("code") ?? "";
  const valid = TRANSFER_CODE_RE.test(code);
  const next = encodeURIComponent(acceptPath(code));
  const [view, setView] = useState<View>({ kind: "loading" });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!valid) {
      setView({ kind: "problem", problem: "invalid_code" });
      return;
    }
    try {
      await getMe();
    } catch {
      setView({ kind: "signed-out" });
      return;
    }
    try {
      const preview = await previewTransfer(code);
      if (preview.state === "ready") setView({ kind: "ready", preview });
      else if (preview.state === "completed")
        setView({
          kind: "done",
          propertyId: preview.transfer.property_id,
          preview,
        });
      else setView({ kind: "problem", problem: preview.state });
    } catch (err) {
      const c = errorCode(err);
      if (c === "wrong_account") {
        const data = (
          err as {
            response?: { data?: { invited?: string; signed_in_as?: string } };
          }
        ).response?.data;
        setView({
          kind: "wrong-account",
          invited: data?.invited ?? "another address",
          signedInAs: data?.signed_in_as ?? "",
        });
      } else if (c && c in PROBLEM_TEXT)
        setView({ kind: "problem", problem: c as TransferProblem });
      else if (errorStatus(err) === 401) setView({ kind: "signed-out" });
      else setView({ kind: "error", message: errorMessage(err) });
    }
  }, [code, valid]);

  useEffect(() => {
    void load();
  }, [load]);

  const switchAccount = async () => {
    await endSession();
    // add=1: the login page stays reachable when another account of this browser took over
    window.location.href = `/login?add=1&next=${next}`;
  };

  const accept = async () => {
    setBusy(true);
    setAcceptError(null);
    try {
      const r = await acceptTransfer(code);
      setConfirming(false);
      setView({
        kind: "done",
        propertyId: r.property_id,
        preview: view.kind === "ready" ? view.preview : null,
      });
    } catch (err) {
      const c = errorCode(err);
      if (errorStatus(err) === 429)
        setAcceptError("Too many attempts. Wait a minute and try again.");
      else if (c && c in PROBLEM_TEXT) {
        setConfirming(false);
        setView({ kind: "problem", problem: c as TransferProblem });
      } else
        setAcceptError(
          `Not transferred: ${errorMessage(err)}. Nothing changed; you can retry.`,
        );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh bg-background px-4 py-8 sm:px-10">
      <Link
        href="/"
        className="flex items-center gap-2.5 text-lg font-semibold"
      >
        <SpiderLogo />
      </Link>
      <main className="mx-auto mt-10 w-full max-w-lg">
        {view.kind === "loading" && (
          <Spinner label="Checking the invitation…" />
        )}

        {view.kind === "signed-out" && (
          <section aria-labelledby="t-title" className="space-y-4">
            <ArrowRightLeft className="h-8 w-8 text-primary" aria-hidden />
            <h1 id="t-title" className="text-2xl font-semibold tracking-tight">
              A property is waiting for you
            </h1>
            <p className="text-[15px] text-muted">
              Someone invited you to take over a property in Spider. A Spider
              account with the invited email address is required. Sign in with
              it, or create one with that same address; this invitation waits
              for you. Nothing is transferred until you review it and accept.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Link
                href={`/login?next=${next}`}
                className={`${linkBtn} bg-primary text-white hover:bg-primary-hover`}
              >
                Sign in
              </Link>
              <Link
                href={`/register?next=${next}`}
                className={`${linkBtn} border border-border bg-surface hover:bg-surface-muted`}
              >
                Create account
              </Link>
            </div>
          </section>
        )}

        {view.kind === "wrong-account" && (
          <section aria-labelledby="t-title" className="space-y-4">
            <UserRound className="h-8 w-8 text-warning" aria-hidden />
            <h1 id="t-title" className="text-2xl font-semibold tracking-tight">
              {PROBLEM_TEXT.wrong_account.title}
            </h1>
            <p className="text-[15px] text-muted">
              You are signed in as{" "}
              <strong className="text-foreground">{view.signedInAs}</strong>,
              but this invitation is for{" "}
              <strong className="text-foreground">{view.invited}</strong>. Sign
              in with that account to review the transfer. Nothing was
              transferred.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button className={linkBtn} onClick={switchAccount}>
                Sign out and switch account
              </Button>
              <Link
                href="/"
                className={`${linkBtn} border border-border bg-surface hover:bg-surface-muted`}
              >
                Stay signed in
              </Link>
            </div>
          </section>
        )}

        {view.kind === "problem" && (
          <section
            aria-labelledby="t-title"
            className="space-y-4"
            role="status"
          >
            <CircleAlert className="h-8 w-8 text-danger" aria-hidden />
            <h1 id="t-title" className="text-2xl font-semibold tracking-tight">
              {PROBLEM_TEXT[view.problem].title}
            </h1>
            <p className="text-[15px] text-muted">
              {PROBLEM_TEXT[view.problem].body}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              {view.problem === "duplicate_site" && (
                <Link
                  href="/properties"
                  className={`${linkBtn} bg-primary text-white hover:bg-primary-hover`}
                >
                  Go to Properties
                </Link>
              )}
              <Link
                href="/transfers"
                className={`${linkBtn} border border-border bg-surface hover:bg-surface-muted`}
              >
                Transfer Manager
              </Link>
            </div>
          </section>
        )}

        {view.kind === "error" && (
          <section className="space-y-4" role="alert">
            <h1 className="text-2xl font-semibold tracking-tight">
              Could not load the invitation
            </h1>
            <p className="text-[15px] text-muted">{view.message}</p>
            <Button onClick={() => void load()}>Try again</Button>
          </section>
        )}

        {view.kind === "ready" && (
          <section aria-labelledby="t-title" className="space-y-5">
            <div>
              <h1
                id="t-title"
                className="text-2xl font-semibold tracking-tight"
              >
                Review the property transfer
              </h1>
              <p className="mt-1.5 text-[15px] text-muted">
                Check the details before you accept. The property and its Spider
                history move into your workspace.
              </p>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl border border-border bg-surface p-4 text-sm">
              <dt className="text-muted">Property</dt>
              <dd className="min-w-0">
                <div className="font-medium">
                  {view.preview.transfer.display_name}
                </div>
                <div className="font-mono text-xs break-all text-muted">
                  {view.preview.transfer.site_url}
                </div>
              </dd>
              <dt className="text-muted">From</dt>
              <dd>
                {[
                  view.preview.transfer.sender_name,
                  view.preview.transfer.sender_workspace,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </dd>
              <dt className="text-muted">Into</dt>
              <dd>{view.preview.destination_workspace ?? "Your workspace"}</dd>
              <dt className="text-muted">Valid until</dt>
              <dd>{formatWhen(view.preview.transfer.expires_at)}</dd>
            </dl>
            <p className="text-xs text-muted">{view.preview.google_note}</p>
            <Button className={linkBtn} onClick={() => setConfirming(true)}>
              Accept transfer…
            </Button>
          </section>
        )}

        {view.kind === "done" && (
          <section
            aria-labelledby="t-title"
            className="space-y-4"
            role="status"
          >
            <CheckCircle2 className="h-8 w-8 text-success" aria-hidden />
            <h1 id="t-title" className="text-2xl font-semibold tracking-tight">
              Transfer complete
            </h1>
            <p className="text-[15px] text-muted">
              {view.preview ? (
                <strong className="text-foreground">
                  {view.preview.transfer.display_name}
                </strong>
              ) : (
                "The property"
              )}{" "}
              is now in your workspace with its Spider history. The previous
              owner no longer has access to it in Spider. Remember to get access
              in Google Search Console from them as well.
            </p>
            <Link
              href={`/properties/${view.propertyId}`}
              className={`${linkBtn} bg-primary text-white hover:bg-primary-hover`}
            >
              Open the property
            </Link>
          </section>
        )}
      </main>

      {confirming && view.kind === "ready" && (
        <Modal
          title="Accept this transfer?"
          onClose={() => setConfirming(false)}
          busy={busy}
          footer={
            <>
              <Button
                variant="secondary"
                onClick={() => setConfirming(false)}
                disabled={busy}
              >
                Back
              </Button>
              <Button onClick={accept} disabled={busy} data-autofocus>
                {busy ? "Transferring…" : "Accept transfer"}
              </Button>
            </>
          }
        >
          <p className="text-sm">
            <strong>{view.preview.transfer.site_url}</strong> moves from{" "}
            <strong>
              {view.preview.transfer.sender_workspace ??
                view.preview.transfer.sender_name}
            </strong>{" "}
            into{" "}
            <strong>
              {view.preview.destination_workspace ?? "your workspace"}
            </strong>
            . The sender loses access in Spider. This cannot be undone from your
            side; the property would need a new transfer to go back.
          </p>
          {acceptError && (
            <p
              role="alert"
              className="mt-3 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
            >
              {acceptError}
            </p>
          )}
        </Modal>
      )}
    </div>
  );
}

export default function AcceptTransferPage() {
  return (
    <Suspense>
      <Accept />
    </Suspense>
  );
}
