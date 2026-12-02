// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CODE = "b".repeat(43);
let search = `code=${CODE}`;
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
}));
const getMe = vi.fn();
const previewTransfer = vi.fn();
const acceptTransfer = vi.fn();
const endSession = vi.fn();
const httpError = (status: number, data: Record<string, unknown>) =>
  Object.assign(new Error(String(data.message ?? status)), {
    response: { status, data },
  });
vi.mock("@/lib/api", () => ({
  getMe: (...a: unknown[]) => getMe(...a),
  previewTransfer: (...a: unknown[]) => previewTransfer(...a),
  acceptTransfer: (...a: unknown[]) => acceptTransfer(...a),
  endSession: (...a: unknown[]) => endSession(...a),
  errorCode: (e: { response?: { data?: { code?: string } } }) =>
    e.response?.data?.code ?? null,
  errorStatus: (e: { response?: { status?: number } }) =>
    e.response?.status ?? null,
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
vi.mock("@/components/SpiderLogo", () => ({ SpiderLogo: () => null }));

import AcceptTransferPage from "./page";

const PREVIEW = {
  state: "ready",
  destination_workspace: "Buyer Co",
  google_note: "Google ownership does not change.",
  transfer: {
    id: 3,
    property_id: 7,
    site_url: "https://www.site.com/",
    display_name: "site.com",
    sender_name: "Seller",
    sender_workspace: "Seller Co",
    expires_at: "2026-12-04T10:00:00Z",
  },
};

describe("Accept transfer page (MISS-0204)", () => {
  beforeEach(() => {
    search = `code=${CODE}`;
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it("signed out: sign-in and sign-up keep the invitation", async () => {
    getMe.mockRejectedValue(httpError(401, {}));
    render(<AcceptTransferPage />);
    await screen.findByText("A property is waiting for you");
    const next = encodeURIComponent(`/transfers/accept?code=${CODE}`);
    expect(
      screen.getByRole("link", { name: "Sign in" }).getAttribute("href"),
    ).toBe(`/login?next=${next}`);
    expect(
      screen.getByRole("link", { name: "Create account" }).getAttribute("href"),
    ).toBe(`/register?next=${next}`);
    expect(previewTransfer).not.toHaveBeenCalled();
  });

  it("wrong account: names both addresses and offers a switch", async () => {
    getMe.mockResolvedValue({ id: 1 });
    previewTransfer.mockRejectedValue(
      httpError(403, {
        code: "wrong_account",
        invited: "bu***@example.com",
        signed_in_as: "other@example.com",
      }),
    );
    render(<AcceptTransferPage />);
    await screen.findByText(/signed in to a different account/);
    expect(screen.getByText("other@example.com")).toBeTruthy();
    expect(screen.getByText("bu***@example.com")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /sign out and switch/i }),
    ).toBeTruthy();
  });

  it("malformed code: no API call", async () => {
    search = "code=nope";
    render(<AcceptTransferPage />);
    await screen.findByText("This transfer link is not valid");
    expect(getMe).not.toHaveBeenCalled();
  });

  it("review → confirm naming property and sender → done", async () => {
    getMe.mockResolvedValue({ id: 2 });
    previewTransfer.mockResolvedValue(PREVIEW);
    acceptTransfer.mockResolvedValue({
      status: "completed",
      property_id: 7,
      transfer_id: 3,
    });
    render(<AcceptTransferPage />);
    await screen.findByText("Review the property transfer");
    fireEvent.click(screen.getByRole("button", { name: /accept transfer/i }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("https://www.site.com/");
    expect(dialog.textContent).toContain("Seller Co");
    expect(dialog.textContent).toContain("Buyer Co");
    expect(acceptTransfer).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Accept transfer" }).at(-1)!,
    );
    await screen.findByText("Transfer complete");
    expect(acceptTransfer).toHaveBeenCalledWith(CODE);
    expect(
      screen
        .getByRole("link", { name: /open the property/i })
        .getAttribute("href"),
    ).toBe("/properties/7");
  });

  it("states from the API are explained, e.g. duplicate site and expiry", async () => {
    getMe.mockResolvedValue({ id: 2 });
    previewTransfer.mockResolvedValue({ ...PREVIEW, state: "duplicate_site" });
    render(<AcceptTransferPage />);
    await screen.findByText("Your workspace already has this site");
    cleanup();
    previewTransfer.mockResolvedValue({ ...PREVIEW, state: "expired" });
    render(<AcceptTransferPage />);
    await screen.findByText("This invitation has expired");
  });

  it("a refused accept switches to the explained state; a transient error stays retryable", async () => {
    getMe.mockResolvedValue({ id: 2 });
    previewTransfer.mockResolvedValue(PREVIEW);
    acceptTransfer.mockRejectedValueOnce(httpError(500, { message: "boom" }));
    acceptTransfer.mockRejectedValueOnce(httpError(410, { code: "cancelled" }));
    render(<AcceptTransferPage />);
    await screen.findByText("Review the property transfer");
    fireEvent.click(screen.getByRole("button", { name: /accept transfer/i }));
    await screen.findByRole("dialog");
    fireEvent.click(
      screen.getAllByRole("button", { name: "Accept transfer" }).at(-1)!,
    );
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /Nothing changed; you can retry/,
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: "Accept transfer" }).at(-1)!,
    );
    await screen.findByText("The owner cancelled this transfer");
  });
});
