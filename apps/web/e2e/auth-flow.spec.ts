import { expect, test } from "@playwright/test";

const runFullstack = Boolean(process.env.E2E_FULLSTACK);

test.describe("Phase 4.3 Auth, Account & Session Browser Flow", () => {
  test.skip(!runFullstack, "Requires live Express API + PostgreSQL harness (E2E_FULLSTACK=1)");

  test("registers via browser UI, adds address, and persists session cleanly across reload", async ({
    page,
  }) => {
    const uniqueEmail = `e2e-user-${Date.now()}-${Math.floor(Math.random() * 1000)}@example.com`;
    await page.goto("/auth/register");

    await page.getByLabel("Full name").fill("Riya Weaver");
    await page.getByLabel("Email address").fill(uniqueEmail);
    await page.getByLabel("Password").fill("StrongPassword!123");
    await page.getByRole("button", { name: /Create account/i }).click();

    await page.waitForURL("**/account");
    await expect(page.getByRole("heading", { name: "Riya Weaver" })).toBeVisible();

    await page.getByLabel("Recipient name").fill("Riya Weaver");
    await page.getByLabel("Phone").fill("+91 9876543210");
    await page.getByLabel("Postal code").fill("302001");
    await page.getByLabel("Street address").fill("18 Craft Courtyard");
    await page.getByLabel("City").fill("Jaipur");
    await page.getByLabel("State").fill("Rajasthan");
    await page.getByRole("button", { name: /Save address/i }).click();

    await expect(page.getByText("18 Craft Courtyard, Jaipur, Rajasthan 302001")).toBeVisible();

    await page.reload();
    await expect(page.getByRole("heading", { name: "Riya Weaver" })).toBeVisible();
    await expect(page.getByText("18 Craft Courtyard, Jaipur, Rajasthan 302001")).toBeVisible();
  });
});
