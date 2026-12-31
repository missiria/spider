"use client";

import Link from "next/link";
import { MailCheck } from "lucide-react";
import { Suspense, useState } from "react";
import { AuthTabs } from "@/components/auth/AuthTabs";
import {
  DoneState,
  FormNotice,
  SubmitButton,
  TextField,
} from "@/components/auth/fields";
import {
  meetsPasswordRule,
  PasswordField,
} from "@/components/auth/PasswordField";
import { registerAccount } from "@/lib/api";
import { isTransferNext } from "@/lib/transfers";
import { useSearchParams } from "next/navigation";

function RegisterForm() {
  // MISS-0204: a transfer invitation brings the user back to its accept page after confirming
  const params = useSearchParams();
  const rawNext = params.get("next");
  // YITP-0674: reached from "Add another account"; the current account stays signed in
  const adding = params.get("add") === "1";
  const transferNext = isTransferNext(rawNext) ? rawNext : null;
  const [form, setForm] = useState({
    name: "",
    company: "",
    email: "",
    password: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const set = (k: keyof typeof form) => (v: string) =>
    setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!meetsPasswordRule(form.password)) {
      setError("Use at least 10 characters, with a letter and a digit.");
      setNonce((n) => n + 1);
      return;
    }
    setBusy(true);
    try {
      await registerAccount({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        ...(form.company.trim() ? { company: form.company.trim() } : {}),
        ...(transferNext ? { next: transferNext } : {}),
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setNonce((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <DoneState
        icon={<MailCheck className="h-5 w-5" />}
        title="Confirm your email"
        action={
          <Link
            href={adding ? "/" : "/login"}
            className="inline-flex w-full justify-center rounded-lg border border-border bg-surface px-4 py-2.5 text-[15px] font-medium hover:bg-surface-muted"
          >
            {adding ? "Back to Spider" : "Back to sign in"}
          </Link>
        }
      >
        We sent a link to{" "}
        <span className="font-medium text-foreground">{form.email}</span>. Open
        it within 24 hours to confirm the address.{" "}
        {transferNext
          ? "If this is the address the property transfer was sent to, your account is ready right after you confirm, and the link takes you back to the transfer."
          : "An admin then approves your request (usually within one business day), and we email you once you can sign in."}
        {adding &&
          " You stay signed in with your current account. Once the new one is approved, add it from the top-right menu with “Add another account”."}
      </DoneState>
    );
  }

  return (
    <>
      <AuthTabs />
      <h1 className="text-2xl font-semibold tracking-tight">
        {adding ? "Create another account" : "Create your account"}
      </h1>
      <p className="mt-1.5 text-[15px] text-muted">
        {adding
          ? "Your current account stays signed in. The new one needs a confirmed email and an admin approval (usually within one business day) before you can add it."
          : "Confirm by email, then an admin approves (usually within one business day)."}
      </p>
      <form onSubmit={submit} className="auth-swap mt-8 space-y-5">
        <TextField
          label="Full name"
          autoComplete="name"
          value={form.name}
          onChange={(e) => set("name")(e.target.value)}
          maxLength={120}
          autoFocus
        />
        <TextField
          label="Company"
          optional
          autoComplete="organization"
          value={form.company}
          onChange={(e) => set("company")(e.target.value)}
          maxLength={120}
        />
        <TextField
          label="Work email"
          type="email"
          autoComplete="email"
          value={form.email}
          onChange={(e) => set("email")(e.target.value)}
          maxLength={255}
        />
        <PasswordField
          label="Password"
          value={form.password}
          onChange={set("password")}
          autoComplete="new-password"
          showStrength
        />
        {error && <FormNotice tone="error" message={error} nonce={nonce} />}
        <SubmitButton busy={busy} busyLabel="Sending request…">
          Request access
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

export default function RegisterPage() {
  return (
    <Suspense>
      <RegisterForm />
    </Suspense>
  );
}
