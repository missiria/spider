"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { toast } from "react-toastify";
import { AppShell } from "@/components/AppShell";
import { ErrorBox, Spinner } from "@/components/ui";
import { errorMessage, finishGoogleConnect } from "@/lib/api";

/**
 * Google sends the browser back here (MISS-0090). The code goes to the API in a POST made by
 * the signed-in session, so a link to this page alone can never connect an account.
 */
function Callback() {
  const router = useRouter();
  const params = useSearchParams();
  const state = params.get("state");
  const [failed, setFailed] = useState<string | null>(null);
  const sent = useRef(false); // the state works once: never send it twice

  useEffect(() => {
    if (sent.current || !state) return;
    sent.current = true;
    finishGoogleConnect({
      state,
      code: params.get("code") ?? undefined,
      error: params.get("error") ?? undefined,
    })
      .then(() => {
        toast.success("Google connected");
        router.replace("/properties/new");
      })
      .catch((err) => setFailed(errorMessage(err)));
  }, [params, router, state]);

  const problem = state ? failed : "This page is only used by Google sign-in.";
  return problem ? (
    <div className="mt-4 max-w-xl">
      <ErrorBox message={problem} />
      <Link
        href="/properties/new"
        className="mt-4 inline-block text-sm text-primary hover:underline"
      >
        Back to Add a property
      </Link>
    </div>
  ) : (
    <Spinner label="Finishing the Google sign-in…" />
  );
}

export default function GoogleCallbackPage() {
  return (
    <AppShell>
      <h1 className="text-2xl font-semibold tracking-tight">Connect Google</h1>
      <Suspense fallback={<Spinner />}>
        <Callback />
      </Suspense>
    </AppShell>
  );
}
