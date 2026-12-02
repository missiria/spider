// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getMe = vi.fn();
const listAccounts = vi.fn();
const switchAccount = vi.fn();
const forgetAccount = vi.fn();
const endSession = vi.fn();
const endAllSessions = vi.fn();
const { AccountExpiredError } = vi.hoisted(() => ({
  AccountExpiredError: class extends Error {},
}));
vi.mock("@/lib/api", () => ({
  getMe: (...a: unknown[]) => getMe(...a),
  listAccounts: (...a: unknown[]) => listAccounts(...a),
  switchAccount: (...a: unknown[]) => switchAccount(...a),
  forgetAccount: (...a: unknown[]) => forgetAccount(...a),
  endSession: (...a: unknown[]) => endSession(...a),
  endAllSessions: (...a: unknown[]) => endAllSessions(...a),
  landingAfterSwitch: (p: string) =>
    p.startsWith("/reports") ? "/reports" : "/",
  AccountExpiredError,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/reports/12" }));

import { AccountMenu } from "./AccountMenu";

const ME = {
  id: 1,
  email: "ada@example.com",
  name: "Ada Lovelace",
  role: "admin",
  avatar_hash: "hash-ada",
  workspace_name: "MISSIRIA",
  created_at: "2026-10-01T00:00:00Z",
};
const account = (over: Record<string, unknown>) => ({
  id: 1,
  email: "ada@example.com",
  name: "Ada Lovelace",
  avatar_hash: "hash-ada",
  workspace_name: "MISSIRIA",
  active: true,
  status: "ok",
  ...over,
});
const BOB = account({
  id: 2,
  email: "bob@client.com",
  name: "Bob Client",
  avatar_hash: "hash-bob",
  workspace_name: "Client",
  active: false,
});

const assign = vi.fn();
const replace = vi.fn();

beforeEach(() => {
  getMe.mockResolvedValue(ME);
  listAccounts.mockResolvedValue([account({}), BOB]);
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { assign, replace, pathname: "/reports/12" },
  });
});
afterEach(cleanup);

const openMenu = async () => {
  render(<AccountMenu />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Account: Ada Lovelace" }),
  );
  await screen.findByText("Add another account");
};

describe("AccountMenu", () => {
  it("shows the signed-in account with its workspace", async () => {
    await openMenu();
    expect(screen.getByText("ada@example.com")).toBeTruthy();
    expect(screen.getByText("MISSIRIA")).toBeTruthy();
  });

  it("switches to another account and reloads on the same module", async () => {
    switchAccount.mockResolvedValue(undefined);
    await openMenu();
    fireEvent.click(await screen.findByRole("button", { name: /Bob Client/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/reports"));
    expect(switchAccount).toHaveBeenCalledWith(2);
  });

  it("asks for the password of an expired account instead of switching", async () => {
    listAccounts.mockResolvedValue([
      account({}),
      { ...BOB, status: "expired" },
    ]);
    await openMenu();
    expect(await screen.findByText(/Session expired/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Bob Client/ }));
    expect(switchAccount).not.toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith("/login?add=1&email=bob%40client.com");
  });

  it("sends an account that expired during the switch to its sign-in", async () => {
    switchAccount.mockRejectedValue(new AccountExpiredError("expired"));
    await openMenu();
    fireEvent.click(await screen.findByRole("button", { name: /Bob Client/ }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        "/login?add=1&email=bob%40client.com",
      ),
    );
  });

  it("sign out goes to the app when another account takes over, else to /login", async () => {
    endSession.mockResolvedValueOnce(true);
    await openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    cleanup();

    endSession.mockResolvedValueOnce(false);
    await openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
  });

  it("offers sign out of all accounts only when there are several", async () => {
    await openMenu();
    fireEvent.click(
      await screen.findByRole("button", { name: "Sign out of all accounts" }),
    );
    await waitFor(() => expect(endAllSessions).toHaveBeenCalled());
    cleanup();

    listAccounts.mockResolvedValue([account({})]);
    await openMenu();
    await waitFor(() => expect(listAccounts).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Sign out of all accounts")).toBeNull();
  });

  it("removes another account from this browser", async () => {
    forgetAccount.mockResolvedValue(undefined);
    await openMenu();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Remove bob@client.com from this browser",
      }),
    );
    await waitFor(() => expect(screen.queryByText("Bob Client")).toBeNull());
    expect(forgetAccount).toHaveBeenCalledWith(2);
  });

  it("closes on Escape", async () => {
    await openMenu();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText("Add another account")).toBeNull();
  });
});
