import { expect, test, type Page } from "@playwright/test";

/**
 * MISS-0206 account switcher. Needs two accounts of different workspaces:
 * E2E_EMAIL / E2E_PASSWORD and E2E_EMAIL_2 / E2E_PASSWORD_2 (skipped without the second).
 */
const A = {
  email: process.env.E2E_EMAIL ?? "admin@missiria.dev",
  password: process.env.E2E_PASSWORD ?? "admin12345",
};
const B = {
  email: process.env.E2E_EMAIL_2 ?? "",
  password: process.env.E2E_PASSWORD_2 ?? "",
};

async function fillLogin(page: Page, who: { email: string; password: string }) {
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password", { exact: true }).fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** The account the page works as, read from the menu button once the profile has loaded. */
async function activeLabel(page: Page): Promise<string> {
  const button = page.getByRole("button", { name: /^Account: / });
  await expect(button).toBeVisible();
  return (await button.getAttribute("aria-label")) ?? "";
}

async function openMenu(page: Page) {
  await page.getByRole("button", { name: /^Account/ }).click();
  await expect(page.getByText("Add another account")).toBeVisible();
}

test.describe("account switcher", () => {
  test.skip(!B.email, "E2E_EMAIL_2 / E2E_PASSWORD_2 not set");

  test("add a second account, switch without a password, sign out one by one", async ({
    page,
  }) => {
    await page.goto("/login", { waitUntil: "networkidle" });
    await fillLogin(page, A);
    await page.waitForURL("**/");

    // add another account: the first one stays signed in
    await openMenu(page);
    await expect(page.getByRole("group", { name: "Accounts" })).toContainText(
      A.email,
    );
    await page.getByRole("link", { name: "Add another account" }).click();
    await expect(page).toHaveURL(/\/login\?add=1/);
    await expect(
      page.getByRole("heading", { name: "Add another account" }),
    ).toBeVisible();
    await page.waitForLoadState("networkidle");
    await fillLogin(page, B);
    await page.waitForURL((url) => url.pathname === "/");

    // B is active, A is one click away
    await openMenu(page);
    await expect(page.getByRole("group", { name: "Accounts" })).toContainText(
      B.email,
    );
    await expect(
      page.getByRole("list", { name: "Other accounts" }),
    ).toContainText(A.email);

    // no token is readable by page scripts
    const cookies = await page.context().cookies();
    for (const name of ["spider_session", "spider_accounts"]) {
      expect(cookies.find((c) => c.name === name)?.httpOnly).toBe(true);
    }
    expect(await page.evaluate(() => document.cookie)).not.toMatch(/spider_/);
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).some((k) => /token|session|account/i.test(k)),
      ),
    ).toBe(false);

    // switch to A from a module page: no password, same module, A's identity
    await page.keyboard.press("Escape");
    await page.goto("/reports", { waitUntil: "networkidle" });
    const asB = await activeLabel(page);
    await openMenu(page);
    await page
      .getByRole("list", { name: "Other accounts" })
      .getByRole("button", { name: /Switch to/ })
      .click();
    await expect.poll(() => activeLabel(page)).not.toBe(asB);
    await expect(page).toHaveURL(/\/reports$/);
    const asA = await activeLabel(page);
    await openMenu(page);
    await expect(
      page.getByRole("list", { name: "Other accounts" }),
    ).toContainText(B.email);
    await expect(
      page.getByRole("list", { name: "Other accounts" }),
    ).not.toContainText(A.email);

    // sign out of A: B takes over
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect.poll(() => activeLabel(page)).not.toBe(asA);
    await expect(page).toHaveURL(/\/$/);
    await openMenu(page);
    await expect(page.getByRole("group", { name: "Accounts" })).toContainText(
      B.email,
    );
    await expect(
      page.getByRole("list", { name: "Other accounts" }),
    ).toHaveCount(0);

    // sign out of B: nobody left
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
  });
});
