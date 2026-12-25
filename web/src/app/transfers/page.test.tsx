// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const getMe = vi.fn();
const getTransfers = vi.fn();
const getTransferEvents = vi.fn();
const previewIncomingTransfer = vi.fn();
const acceptIncomingTransfer = vi.fn();
const resendTransfer = vi.fn();
const cancelTransfer = vi.fn();
vi.mock("@/lib/api", () => ({
  getMe: (...a: unknown[]) => getMe(...a),
  getTransfers: (...a: unknown[]) => getTransfers(...a),
  getTransferEvents: (...a: unknown[]) => getTransferEvents(...a),
  previewIncomingTransfer: (...a: unknown[]) => previewIncomingTransfer(...a),
  acceptIncomingTransfer: (...a: unknown[]) => acceptIncomingTransfer(...a),
  resendTransfer: (...a: unknown[]) => resendTransfer(...a),
  cancelTransfer: (...a: unknown[]) => cancelTransfer(...a),
  errorMessage: (e: unknown) => String(e),
}));
vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("react-toastify", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import TransfersPage from "./page";

const row = (over: Record<string, unknown>) => ({
  id: 1,
  direction: "outgoing",
  property_id: 7,
  site_url: "https://www.site.com/",
  display_name: "site.com",
  sender_workspace: "Seller Co",
  sender_name: "Seller",
  recipient_email: "buyer@example.com",
  destination_workspace: null,
  status: "pending",
  delivery_status: "sent",
  delivery_error: null,
  expires_at: "2026-12-04T10:00:00Z",
  created_at: "2026-11-27T10:00:00Z",
  completed_at: null,
  cancelled_at: null,
  ...over,
});

describe("Transfer Manager (MISS-0204)", () => {
  afterEach(cleanup);

  it("outgoing shows recipient, status and owner actions; incoming tab loads separately", async () => {
    getMe.mockResolvedValue({ role: "admin" });
    getTransfers.mockImplementation((d: string) =>
      Promise.resolve(
        d === "outgoing"
          ? [
              row({}),
              row({
                id: 2,
                status: "completed",
                destination_workspace: "Buyer Co",
              }),
            ]
          : [row({ id: 9, direction: "incoming", status: "pending" })],
      ),
    );
    resendTransfer.mockResolvedValue({});
    render(<TransfersPage />);
    const table = await screen.findByRole("table");
    expect(within(table).getAllByText("buyer@example.com").length).toBe(2);
    expect(within(table).getByText("Pending acceptance")).toBeTruthy();
    expect(within(table).getByText("Ownership transferred")).toBeTruthy();
    fireEvent.click(
      within(table).getAllByRole("button", { name: "Resend" })[0],
    );
    await waitFor(() => expect(resendTransfer).toHaveBeenCalledWith(1));

    fireEvent.click(screen.getByRole("tab", { name: "Incoming" }));
    await waitFor(() => expect(getTransfers).toHaveBeenCalledWith("incoming"));
    const inc = await screen.findByRole("table");
    expect(within(inc).getByText("Seller · Seller Co")).toBeTruthy();
    expect(within(inc).queryByRole("button", { name: "Resend" })).toBeNull();
    expect(
      within(inc).getByRole("button", { name: "Review and accept" }),
    ).toBeTruthy();
  });

  it("reviews an incoming transfer and accepts it in Spider", async () => {
    getMe.mockResolvedValue({ role: "admin" });
    getTransfers.mockImplementation((direction: string) =>
      Promise.resolve(
        direction === "incoming" ? [row({ id: 9, direction: "incoming" })] : [],
      ),
    );
    previewIncomingTransfer.mockResolvedValue({
      state: "ready",
      transfer: row({ id: 9, direction: "incoming" }),
      destination_workspace: "Buyer Co",
      google_note: "Search Console access is managed by Spider.",
    });
    acceptIncomingTransfer.mockResolvedValue({
      status: "completed",
      property_id: 7,
      transfer_id: 9,
    });
    render(<TransfersPage />);
    fireEvent.click(screen.getByRole("tab", { name: "Incoming" }));
    const table = await screen.findByRole("table");
    fireEvent.click(
      within(table).getByRole("button", { name: "Review and accept" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText(/The sender will lose access/),
    ).toBeTruthy();
    expect(previewIncomingTransfer).toHaveBeenCalledWith(9);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Accept transfer" }),
    );
    await waitFor(() => expect(acceptIncomingTransfer).toHaveBeenCalledWith(9));
    await waitFor(() => expect(getTransfers).toHaveBeenCalledWith("incoming"));
  });

  it("tabs are keyboard reachable and the activity log opens in a dialog", async () => {
    getMe.mockResolvedValue({ role: "member" });
    getTransfers.mockResolvedValue([row({})]);
    getTransferEvents.mockResolvedValue([
      {
        id: 1,
        type: "invited",
        actor: "Seller",
        reason: null,
        created_at: "2026-11-27T10:00:00Z",
      },
    ]);
    render(<TransfersPage />);
    const table = await screen.findByRole("table");
    // members cannot resend / cancel
    expect(within(table).queryByRole("button", { name: "Resend" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("tab", { name: "Outgoing" }), {
      key: "ArrowRight",
    });
    expect(
      screen
        .getByRole("tab", { name: "Incoming" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Incoming" }), {
      key: "ArrowLeft",
    });
    const t2 = await screen.findByRole("table");
    fireEvent.click(within(t2).getByRole("button", { name: "Activity" }));
    const dlg = await screen.findByRole("dialog");
    expect(await within(dlg).findByText("Invitation sent")).toBeTruthy();
  });

  it("empty states explain where transfers start", async () => {
    getMe.mockResolvedValue({ role: "admin" });
    getTransfers.mockResolvedValue([]);
    render(<TransfersPage />);
    await screen.findByText("No outgoing transfers");
    expect(screen.getByText(/choose Transfer/)).toBeTruthy();
  });
});
