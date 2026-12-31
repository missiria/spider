// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

let search = "";
const registerAccount = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/register",
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: { href: string; children: React.ReactNode } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api", () => ({
  registerAccount: (...a: unknown[]) => registerAccount(...a),
}));

import RegisterPage from "./page";

afterEach(cleanup);

const fillAndSend = async () => {
  fireEvent.change(screen.getByLabelText(/Full name/), {
    target: { value: "Bob Client" },
  });
  fireEvent.change(screen.getByLabelText(/Work email/), {
    target: { value: "bob@client.com" },
  });
  fireEvent.change(screen.getByLabelText(/^Password/), {
    target: { value: "long-enough-pass1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Request access" }));
  await screen.findByText("Confirm your email");
};

describe("register page", () => {
  it("add-account flow: says the session stays and leads back to the app (YITP-0674)", async () => {
    search = "add=1";
    registerAccount.mockResolvedValue(undefined);
    render(<RegisterPage />);

    await screen.findByRole("heading", { name: "Create another account" });
    expect(
      screen.getByRole("link", { name: "Sign in" }).getAttribute("href"),
    ).toBe("/login?add=1");
    expect(
      screen.getByRole("link", { name: "Back to Spider" }).getAttribute("href"),
    ).toBe("/");

    await fillAndSend();
    await waitFor(() =>
      expect(registerAccount).toHaveBeenCalledWith({
        name: "Bob Client",
        email: "bob@client.com",
        password: "long-enough-pass1",
      }),
    );
    expect(
      screen.getByText(/You stay signed in with your current account/),
    ).toBeTruthy();
    expect(
      screen.getByText(/An admin then approves your request/),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Back to Spider" }).getAttribute("href"),
    ).toBe("/");
    expect(screen.queryByRole("link", { name: "Back to sign in" })).toBeNull();
  });

  it("plain sign-up is unchanged", async () => {
    search = "";
    registerAccount.mockResolvedValue(undefined);
    render(<RegisterPage />);

    await screen.findByRole("heading", { name: "Create your account" });
    expect(screen.queryByRole("link", { name: "Back to Spider" })).toBeNull();

    await fillAndSend();
    expect(
      screen
        .getByRole("link", { name: "Back to sign in" })
        .getAttribute("href"),
    ).toBe("/login");
    expect(screen.queryByText(/You stay signed in/)).toBeNull();
  });
});
