"use client";

import { useState } from "react";
import { toast } from "react-toastify";
import { Modal } from "@/components/Modal";
import { Button, ErrorBox } from "@/components/ui";
import { errorMessage, setAccountPassword, type AdminAccount } from "@/lib/api";
import { PASSWORD_HINT, PASSWORD_RULE, generatePassword } from "@/lib/password";

/** MITP-1071: a super admin replaces a client's password. The old one cannot be shown. */
export function SetPasswordDialog({
  account,
  onClose,
}: {
  account: AdminAccount;
  onClose: () => void;
}) {
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      toast.success("Password copied");
    } catch {
      setVisible(true);
      setError("Could not copy. Select the password and copy it by hand.");
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!PASSWORD_RULE.test(password)) {
      setError(`Password must be ${PASSWORD_HINT}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setAccountPassword(account.id, password);
      toast.success(`Password changed for ${account.email}`);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Set password"
      description={account.email}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="set-password" disabled={busy}>
            {busy ? "Saving…" : "Save password"}
          </Button>
        </>
      }
    >
      <form
        id="set-password"
        onSubmit={(e) => void save(e)}
        className="space-y-3"
      >
        <label htmlFor="new-password" className="block text-sm font-medium">
          New password
        </label>
        <input
          id="new-password"
          data-autofocus
          type={visible ? "text" : "password"}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-describedby="new-password-hint"
          className="block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary"
        />
        <p id="new-password-hint" className="text-xs text-muted">
          {PASSWORD_HINT}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setPassword(generatePassword());
              setVisible(true);
              setError(null);
            }}
          >
            Generate
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setVisible((v) => !v)}
          >
            {visible ? "Hide" : "Show"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={!password}
            onClick={() => void copy()}
          >
            Copy
          </Button>
        </div>
        {error && <ErrorBox message={error} />}
        <p className="text-sm text-muted">
          Saving signs this account out on every device. No email is sent: copy
          the password and pass it on yourself.
          {!account.is_active &&
            " The account is deactivated and stays so until you reactivate it."}
        </p>
      </form>
    </Modal>
  );
}
