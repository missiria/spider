// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

let pathname = "/login";
let search = "";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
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

import { AuthTabs, authTabQuery } from "./AuthTabs";

afterEach(cleanup);

const hrefs = () => ({
  signIn: screen.getByRole("link", { name: "Sign in" }).getAttribute("href"),
  create: screen
    .getByRole("link", { name: "Create account" })
    .getAttribute("href"),
});

describe("AuthTabs", () => {
  it("links the plain pages without a query", () => {
    pathname = "/login";
    search = "";
    render(<AuthTabs />);
    expect(hrefs()).toEqual({ signIn: "/login", create: "/register" });
  });

  it("keeps add=1 on both tabs in the add-account flow (YITP-0674)", () => {
    pathname = "/login";
    search = "add=1&email=bob%40client.com";
    render(<AuthTabs />);
    expect(hrefs()).toEqual({
      signIn: "/login?add=1",
      create: "/register?add=1",
    });
  });

  it("keeps next next to add=1 and marks the current tab", () => {
    pathname = "/register";
    search = "add=1&next=%2Ftransfers%2Faccept%3Fcode%3Dx";
    render(<AuthTabs />);
    expect(hrefs()).toEqual({
      signIn: "/login?add=1&next=%2Ftransfers%2Faccept%3Fcode%3Dx",
      create: "/register?add=1&next=%2Ftransfers%2Faccept%3Fcode%3Dx",
    });
    expect(
      screen
        .getByRole("link", { name: "Create account" })
        .getAttribute("aria-current"),
    ).toBe("page");
  });

  it("ignores any add value other than 1", () => {
    expect(authTabQuery(new URLSearchParams("add=true"))).toBe("");
    expect(authTabQuery(new URLSearchParams("add=1"))).toBe("?add=1");
  });
});
