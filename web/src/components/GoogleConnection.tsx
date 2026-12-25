"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import { GooglePropertyPicker } from "@/components/GooglePropertyPicker";
import { Modal } from "@/components/Modal";
import { Button, Card } from "@/components/ui";
import {
  disconnectGoogle,
  errorMessage,
  getGoogleConnection,
  startGoogleConnect,
} from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import type { GoogleConnectionState } from "@/lib/types";

/**
 * Connect, reconnect and disconnect the person's own Google account (MISS-0090). Renders
 * nothing while the server has no Google sign-in: the service account is then the only way in.
 * `picker` adds the list of that account's properties.
 */
export function GoogleConnection({
  picker = false,
  className = "",
}: {
  picker?: boolean;
  className?: string;
}) {
  const [state, setState] = useState<GoogleConnectionState | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await getGoogleConnection());
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!state || (!state.configured && !state.connection)) return null;
  const { connection } = state;
  const lost = connection?.status === "needs_reconnect";

  const connect = async () => {
    setBusy(true);
    try {
      window.location.assign(await startGoogleConnect());
    } catch (err) {
      toast.error(errorMessage(err));
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      const res = await disconnectGoogle();
      if (res.revoked || !res.removed) toast.success("Google disconnected");
      else
        toast.warning(
          "Google disconnected here, but Google could not be told. Also remove Spider at myaccount.google.com/connections.",
        );
      setConfirming(false);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className={`p-6 ${className}`}>
      <h2 className="font-medium">Your Google account</h2>
      {!connection && (
        <p className="mt-2 text-sm text-muted">
          Sign in with Google and pick your Search Console properties. Spider
          asks for read-only access and never changes anything there.
        </p>
      )}
      {connection && !lost && (
        <p className="mt-2 text-sm text-muted">
          Connected {formatDateTime(connection.connected_at)}, read-only. It
          reads {connection.properties}{" "}
          {connection.properties === 1 ? "property" : "properties"} in this
          workspace.
        </p>
      )}
      {lost && (
        <p className="mt-2 rounded-md bg-warning-soft px-3 py-2 text-sm">
          <strong>Google access ended.</strong> {connection.properties}{" "}
          {connection.properties === 1 ? "property is" : "properties are"} no
          longer updated. Stored data is kept. Connect again to resume.
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {(!connection || lost) && state.configured && (
          <Button type="button" onClick={connect} disabled={busy}>
            {lost ? "Connect Google again" : "Connect Google"}
          </Button>
        )}
        {connection && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setConfirming(true)}
            disabled={busy}
          >
            Disconnect Google
          </Button>
        )}
      </div>
      {picker && connection && !lost && (
        <GooglePropertyPicker onLost={() => void load()} />
      )}
      {confirming && connection && (
        <Modal
          title="Disconnect Google?"
          description="Spider gives up its access at Google and deletes the stored sign-in."
          onClose={() => setConfirming(false)}
          busy={busy}
          footer={
            <>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setConfirming(false)}
                disabled={busy}
              >
                Keep it
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={disconnect}
                disabled={busy}
              >
                {busy ? "Disconnecting…" : "Disconnect"}
              </Button>
            </>
          }
        >
          <p className="text-sm">
            {connection.properties === 0
              ? "No property uses this connection."
              : `${connection.properties} ${connection.properties === 1 ? "property stops" : "properties stop"} updating. The data already stored stays until you remove the property.`}
          </p>
        </Modal>
      )}
    </Card>
  );
}
