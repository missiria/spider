// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = {
  getMe: vi.fn(),
  getPropertyTransfer: vi.fn(),
  unlockPropertyTransfer: vi.fn(),
  lockPropertyTransfer: vi.fn(),
  inviteTransfer: vi.fn(),
  resendTransfer: vi.fn(),
  cancelTransfer: vi.fn(),
};
vi.mock("@/lib/api", () => ({
  getMe: (...a: unknown[]) => api.getMe(...a),
  getPropertyTransfer: (...a: unknown[]) => api.getPropertyTransfer(...a),
  unlockPropertyTransfer: (...a: unknown[]) => api.unlockPropertyTransfer(...a),
  lockPropertyTransfer: (...a: unknown[]) => api.lockPropertyTransfer(...a),
  inviteTransfer: (...a: unknown[]) => api.inviteTransfer(...a),
  resendTransfer: (...a: unknown[]) => api.resendTransfer(...a),
  cancelTransfer: (...a: unknown[]) => api.cancelTransfer(...a),
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
vi.mock("react-toastify", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { PropertyTransferButton, TransferDialog } from "./TransferDialog";

const LOCKED = { property_id: 7, unlocked_at: null, transfer: null };
const UNLOCKED = {
  property_id: 7,
  unlocked_at: "2026-11-27T10:00:00Z",
  transfer: null,
};
const PENDING = {
  property_id: 7,
  unlocked_at: "2026-11-27T10:00:00Z",
  transfer: {
    id: 3,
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
  },
};

const dialog = (initial: unknown, onClose = vi.fn()) =>
  render(
    <TransferDialog
      propertyId={7}
      propertyName="site.com"
      siteUrl="https://www.site.com/"
      initial={initial as never}
      onClose={onClose}
      onChange={vi.fn()}
    />,
  );

describe("TransferDialog (MISS-0204)", () => {
  afterEach(cleanup);

  it("members do not get a Transfer button", async () => {
    api.getMe.mockResolvedValue({ role: "member" });
    render(
      <PropertyTransferButton
        propertyId={7}
        propertyName="site.com"
        siteUrl="x"
      />,
    );
    await waitFor(() => expect(api.getMe).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: /transfer/i })).toBeNull();
    expect(api.getPropertyTransfer).not.toHaveBeenCalled();
  });

  it("unlock needs an explicit ownership confirmation", async () => {
    api.unlockPropertyTransfer.mockResolvedValue(UNLOCKED);
    dialog(LOCKED);
    const unlock = screen.getByRole("button", {
      name: /unlock for transfer/i,
    }) as HTMLButtonElement;
    expect(unlock.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(unlock.disabled).toBe(false);
    fireEvent.click(unlock);
    await screen.findByLabelText("New owner’s email");
    expect(api.unlockPropertyTransfer).toHaveBeenCalledWith(7);
  });

  it("refuses to send when the two emails differ, then sends", async () => {
    api.inviteTransfer.mockResolvedValue(PENDING);
    dialog(UNLOCKED);
    fireEvent.change(screen.getByLabelText("New owner’s email"), {
      target: { value: "buyer@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Confirm email"), {
      target: { value: "buyer@exampl.com" },
    });
    expect(screen.getByText(/do not match/)).toBeTruthy();
    const send = screen.getByRole("button", {
      name: /send invitation/i,
    }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Confirm email"), {
      target: { value: "Buyer@Example.com" },
    });
    fireEvent.click(send);
    await screen.findByText("buyer@example.com");
    expect(api.inviteTransfer).toHaveBeenCalledWith(
      7,
      "buyer@example.com",
      "Buyer@Example.com",
    );
    expect(screen.getByText(/You still own this property/)).toBeTruthy();
  });

  it("pending: resend, cancel and relock; errors are shown", async () => {
    api.resendTransfer.mockRejectedValue(new Error("Too many invitations"));
    api.lockPropertyTransfer.mockResolvedValue(LOCKED);
    dialog(PENDING);
    fireEvent.click(screen.getByRole("button", { name: /resend/i }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Too many invitations",
    );
    fireEvent.click(screen.getByRole("button", { name: /cancel and lock/i }));
    await screen.findByRole("button", { name: /unlock for transfer/i });
    expect(api.lockPropertyTransfer).toHaveBeenCalledWith(7);
  });

  it("Escape closes; a delivery failure is spelled out", () => {
    const onClose = vi.fn();
    dialog(
      {
        ...PENDING,
        transfer: {
          ...PENDING.transfer,
          delivery_status: "failed",
          delivery_error: "SMTP down",
        },
      },
      onClose,
    );
    expect(screen.getByText("Invitation not delivered")).toBeTruthy();
    expect(screen.getByText(/Not delivered: SMTP down/)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});

describe("Modal focus (MISS-0204)", () => {
  afterEach(cleanup);
  it("Escape still closes after the focused button disappeared", async () => {
    api.inviteTransfer.mockResolvedValue(PENDING);
    const onClose = vi.fn();
    dialog(UNLOCKED, onClose);
    fireEvent.change(screen.getByLabelText("New owner’s email"), {
      target: { value: "buyer@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Confirm email"), {
      target: { value: "buyer@example.com" },
    });
    const send = screen.getByRole("button", { name: /send invitation/i });
    send.focus();
    fireEvent.click(send);
    await screen.findByText(/You still own this property/);
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
