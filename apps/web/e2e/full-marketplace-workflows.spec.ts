import crypto from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const runFullstack = Boolean(process.env.E2E_FULLSTACK);

function decodeBase32(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = input.replace(/=+$/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotpFromUri(totpUri: string): string {
  const secretParam = new URL(totpUri).searchParams.get("secret")!;
  const key = decodeBase32(secretParam);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const code =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

async function enableTotpOnAccountPage(page: Page, password: string) {
  await page.goto("/account");
  await page.getByLabel("Confirm current password").fill(password);
  await page.getByRole("button", { name: /Generate TOTP Setup/i }).click();
  const uriLocator = page.locator("code", { hasText: /^otpauth:/ }).first();
  await expect(uriLocator).toBeVisible();
  const totpUri = (await uriLocator.textContent())!.trim();
  const code = generateTotpFromUri(totpUri);
  await page.getByLabel(/Enter 6-digit code to activate/i).fill(code);
  await page.getByRole("button", { name: /Verify & Activate MFA/i }).click();
  await expect(page.getByText(/Two-factor authentication is now enabled/i)).toBeVisible();
}

test.describe("Full End-to-End Multi-Role Marketplace Browser Workflows", () => {
  test.skip(!runFullstack, "Requires live Express API + PostgreSQL harness (E2E_FULLSTACK=1)");

  test("executes seller onboarding, admin approval, subscription billing, product & bulk actions, staff roles, checkout failure/success, fulfilment, returns, reviews, disputes, notifications & degraded API checks", async ({
    browser,
  }) => {
    test.setTimeout(120_000);

    const runId = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const password = "StrongPassword!123";
    const ownerEmail = `wf-owner-${runId}@example.com`;
    const staffEmail = `wf-staff-${runId}@example.com`;
    const buyerEmail = `wf-buyer-${runId}@example.com`;
    const shopSlug = `wf-shop-${runId}`;
    const shopName = `Craft Atelier ${runId}`;
    const updatedShopName = `Royal Brass Atelier ${runId}`;
    const prodTitle = `Hammered E2E Diya ${runId}`;
    const prodSlug = `hammered-e2e-diya-${runId}`;
    const sku = `WF-${runId}`;

    const ownerCtx = await browser.newContext();
    const adminCtx = await browser.newContext();
    const staffCtx = await browser.newContext();
    const buyerCtx = await browser.newContext();

    try {
      const ownerPage = await ownerCtx.newPage();
      const adminPage = await adminCtx.newPage();
      const staffPage = await staffCtx.newPage();
      const buyerPage = await buyerCtx.newPage();

      // 1. OpenAPI public contract & Forgot-Password UI smoke check
      const openapiRes = await ownerPage.request.get("/api/v1/public/openapi.json");
      expect(openapiRes.status()).toBe(200);
      const openapiJson = await openapiRes.json();
      expect(openapiJson.openapi).toBe("3.1.0");
      expect(openapiJson.paths["/api/v1/checkout/attempts"]).toBeTruthy();

      await ownerPage.goto("/auth/forgot-password");
      await expect(ownerPage.getByRole("heading", { name: /Reset your password/i })).toBeVisible();

      // 2. Register Shop Owner & submit Storefront Application
      await ownerPage.goto("/auth/register");
      await ownerPage.getByLabel("Full name").fill("Meera Founder");
      await ownerPage.getByLabel("Email address").fill(ownerEmail);
      await ownerPage.getByLabel("Password").fill(password);
      await ownerPage.getByRole("button", { name: /Create account/i }).click();
      await ownerPage.waitForURL("**/account");

      await ownerPage.goto("/seller");
      await ownerPage.getByLabel("Storefront name").fill(shopName);
      await ownerPage.getByLabel("Storefront URL slug").fill(shopSlug);
      await ownerPage
        .getByLabel(/Studio & catalogue summary/i)
        .fill("Synthetic E2E storefront verifying end-to-end onboarding and permissions.");
      await ownerPage.getByRole("button", { name: /Submit application/i }).click();
      await expect(ownerPage.getByText(/application submitted/i)).toBeVisible();
      await expect(ownerPage.getByText(shopName)).toBeVisible();

      // 3. Super Admin logs in, enables TOTP MFA, approves storefront & tests Plan CRUD
      await adminPage.goto("/auth/login");
      await adminPage.getByLabel("Email address").fill("admin@marketnest.demo");
      await adminPage.getByLabel("Password").fill("MarketNestDemo!2026");
      await adminPage.getByRole("button", { name: /Sign in/i }).click();
      await adminPage.waitForURL("**/account");
      await enableTotpOnAccountPage(adminPage, "MarketNestDemo!2026");

      await adminPage.goto("/admin");
      const appRow = adminPage.locator("div.rounded-lg").filter({ hasText: shopSlug }).first();
      await expect(appRow).toBeVisible();
      await appRow.getByRole("button", { name: "Approve" }).click();
      await expect(adminPage.getByText(/Application approved\./i)).toBeVisible();

      await adminPage.getByLabel("Plan code").fill(`wf-plan-${runId}`);
      await adminPage.getByLabel("Plan name").fill(`E2E Plan ${runId}`);
      await adminPage.getByLabel("Monthly price INR").fill("499");
      await adminPage.getByLabel("Commission bps").fill("450");
      await adminPage.getByLabel("Plan description").fill("Temporary E2E validation plan tier.");
      await adminPage.getByLabel("Max products").fill("80");
      await adminPage.getByLabel("Max seats").fill("10");
      await adminPage.getByRole("button", { name: /Save Plan/i }).click();
      await expect(adminPage.getByText(/Seller subscription plan saved/i)).toBeVisible();

      // 4. Owner enables MFA, tests subscription failure -> activation, branding settings, product creation & bulk actions
      await enableTotpOnAccountPage(ownerPage, password);
      await ownerPage.goto("/seller");
      await expect(ownerPage.getByRole("button", { name: /Simulate Failed Payment/i }).first()).toBeVisible();

      // Failure then success subscription checkout
      await ownerPage.getByRole("button", { name: /Simulate Failed Payment/i }).first().click();
      await expect(ownerPage.getByText(/Simulated subscription payment declined cleanly\./i)).toBeVisible();

      const growthCard = ownerPage.locator("h3", { hasText: /^Artisan Growth$/ }).locator("../..");
      await growthCard.getByRole("button", { name: /Simulate Test Payment/i }).click();
      await expect(ownerPage.getByText(/Demo subscription activated!/i)).toBeVisible();

      // Storefront branding configuration
      await ownerPage.getByLabel("Storefront display name").fill(updatedShopName);
      await ownerPage.getByLabel(/Storefront bio/i).fill("Hand-cast brass craft studio (E2E verified).");
      await ownerPage.getByRole("button", { name: /Save Storefront Branding/i }).click();
      await expect(ownerPage.getByText(/Storefront branding settings saved cleanly\./i)).toBeVisible();

      // Create product & verify bulk archive/publish confirmation
      await ownerPage.goto("/seller/catalog");
      await ownerPage.getByLabel("Product title").fill(prodTitle);
      await ownerPage.getByLabel("Product slug").fill(prodSlug);
      await ownerPage.getByLabel("Description").fill("Hammered brass craft diya created in Playwright E2E.");
      await ownerPage.getByLabel("SKU").fill(sku);
      await ownerPage.getByLabel("Price (INR)").fill("1200");
      await ownerPage.getByLabel("Initial stock").fill("5");
      await ownerPage.getByRole("button", { name: /Publish listing/i }).click();
      await expect(ownerPage.getByText(/Product published to storefront catalogue\./i)).toBeVisible();

      await ownerPage.getByLabel(prodTitle).check();
      await ownerPage.getByRole("button", { name: /Bulk Archive/i }).click();
      await expect(ownerPage.getByRole("alertdialog", { name: /Confirm bulk product update/i })).toBeVisible();
      await ownerPage.getByRole("button", { name: /Confirm ARCHIVED/i }).click();
      await expect(ownerPage.getByText(/Updated 1 product\(s\) to ARCHIVED\./i)).toBeVisible();

      await ownerPage.getByLabel(prodTitle).check();
      await ownerPage.getByRole("button", { name: /Bulk Publish/i }).click();
      await ownerPage.getByRole("button", { name: /Confirm PUBLISHED/i }).click();
      await expect(ownerPage.getByText(/Updated 1 product\(s\) to PUBLISHED\./i)).toBeVisible();

      // 5. Staff registration, invitation, acceptance, permission-aware nav & role change
      await staffPage.goto("/auth/register");
      await staffPage.getByLabel("Full name").fill("Arjun Staff");
      await staffPage.getByLabel("Email address").fill(staffEmail);
      await staffPage.getByLabel("Password").fill(password);
      await staffPage.getByRole("button", { name: /Create account/i }).click();
      await staffPage.waitForURL("**/account");

      await ownerPage.goto("/seller/team");
      await ownerPage.getByLabel("Staff email").fill(staffEmail);
      const roleSelect = ownerPage.getByLabel("Role", { exact: true });
      const catalogEditorVal = await roleSelect.locator("option", { hasText: /Catalogue Editor/i }).getAttribute("value");
      await roleSelect.selectOption(catalogEditorVal!);
      await ownerPage.getByRole("button", { name: /Create invitation/i }).click();
      const inviteToken = (await ownerPage.locator("code").first().textContent())!.trim();

      await staffPage.goto("/account");
      await staffPage.getByLabel("Invitation token").fill(inviteToken);
      await staffPage.getByRole("button", { name: /Accept invitation/i }).click();
      await expect(staffPage.getByText(/Shop staff invitation accepted\./i)).toBeVisible();

      await staffPage.goto("/seller");
      await expect(staffPage.getByRole("link", { name: /Catalogue & Stock/i })).toBeVisible();
      await expect(staffPage.getByRole("link", { name: /Staff & Roles/i })).toHaveCount(0);

      await ownerPage.reload();
      await expect(ownerPage.getByRole("heading", { name: /Transfer Storefront Ownership/i })).toBeVisible();
      await ownerPage.getByLabel("Role slug key").fill(`refund-lead-${runId}`);
      await ownerPage.getByLabel("Role display name").fill("Refund Lead");
      await ownerPage.getByLabel(/Max refund approval cap/i).fill("1500");
      await ownerPage.getByRole("button", { name: /Save custom role/i }).click();
      await expect(ownerPage.getByText(/Custom role created\./i)).toBeVisible();

      const changeSelect = ownerPage.getByLabel(`Change role for ${staffEmail}`);
      const fulVal = await changeSelect.locator("option", { hasText: /Fulfilment Staff/i }).getAttribute("value");
      await changeSelect.selectOption(fulVal!);
      await expect(ownerPage.getByText(/Staff role updated and audited\./i)).toBeVisible();

      // 6. Customer registration, search, storefront view, wishlist, cart, failed & successful checkout
      await buyerPage.goto("/auth/register");
      await buyerPage.getByLabel("Full name").fill("Kabir Customer");
      await buyerPage.getByLabel("Email address").fill(buyerEmail);
      await buyerPage.getByLabel("Password").fill(password);
      await buyerPage.getByRole("button", { name: /Create account/i }).click();
      await buyerPage.waitForURL("**/account");

      await buyerPage.getByLabel("Recipient name").fill("Kabir Customer");
      await buyerPage.getByLabel("Phone").fill("+91 9811122334");
      await buyerPage.getByLabel("Postal code").fill("302001");
      await buyerPage.getByLabel("Street address").fill("99 Johari Bazaar");
      await buyerPage.getByLabel("City").fill("Jaipur");
      await buyerPage.getByLabel("State").fill("Rajasthan");
      await buyerPage.getByRole("button", { name: /Save address/i }).click();
      await expect(buyerPage.getByText(/Address saved\./i)).toBeVisible();

      await buyerPage.goto(`/stores/${shopSlug}`);
      await expect(buyerPage.getByRole("heading", { name: updatedShopName })).toBeVisible();
      const storeLdJson = await buyerPage.locator('script[type="application/ld+json"]').first().textContent();
      expect(storeLdJson).toContain('"@type":"Store"');

      await buyerPage.goto(`/marketplace?q=${encodeURIComponent(prodTitle)}`);
      await buyerPage.getByRole("link", { name: prodTitle }).first().click();

      await buyerPage.getByRole("button", { name: /Save to wishlist/i }).click();
      await expect(buyerPage.getByText(/Saved to your wishlist\./i)).toBeVisible();

      await buyerPage.getByRole("button", { name: /Add to Cart/i }).click();
      await expect(buyerPage.getByText(/Added to your shopping cart\./i)).toBeVisible();

      // Failed sandbox payment releases reservation cleanly
      await buyerPage.goto("/cart");
      await buyerPage.getByRole("link", { name: /Proceed to Sandbox Checkout/i }).click();
      await buyerPage.getByLabel(/Promo code/i).fill("CRAFT10");
      await buyerPage.getByLabel(/Simulate Payment Failure/i).check();
      await buyerPage.getByRole("button", { name: /Place Sandbox Order/i }).click();
      await expect(buyerPage.getByText(/Simulated payment failed/i)).toBeVisible();
      await buyerPage.getByRole("link", { name: /View Failed Order/i }).click();
      await buyerPage.waitForURL("**/orders/**");
      await expect(buyerPage.getByText(/FAILED/i).first()).toBeVisible();

      // Repeat purchase and succeed!
      await buyerPage.goto(`/marketplace?q=${encodeURIComponent(prodTitle)}`);
      await buyerPage.getByRole("link", { name: prodTitle }).first().click();
      await expect(buyerPage.getByText("5 available")).toBeVisible();
      await buyerPage.getByRole("button", { name: /Add to Cart/i }).click();
      await buyerPage.goto("/cart");
      await buyerPage.getByRole("link", { name: /Proceed to Sandbox Checkout/i }).click();
      await buyerPage.getByLabel(/Promo code/i).fill("CRAFT10");
      await expect(buyerPage.getByText(/Applied: CRAFT10/i)).toBeVisible();
      await buyerPage.getByRole("button", { name: /Place Sandbox Order/i }).click();
      await buyerPage.waitForURL("**/orders/**");
      await expect(buyerPage.getByText("PAID", { exact: true }).first()).toBeVisible();
      const paidOrderUrl = buyerPage.url();

      // 7. Seller fulfilment PACKED -> SHIPPED -> DELIVERED
      await ownerPage.goto("/seller/orders");
      await ownerPage.getByRole("button", { name: "Mark Packed" }).first().click();
      await expect(ownerPage.getByText(/Order moved to PACKED\./i)).toBeVisible();
      await ownerPage.getByRole("button", { name: "Mark Shipped" }).first().click();
      await expect(ownerPage.getByText(/Order moved to SHIPPED\./i)).toBeVisible();
      await ownerPage.getByRole("button", { name: "Mark Delivered" }).first().click();
      await expect(ownerPage.getByText(/Order moved to DELIVERED\./i)).toBeVisible();

      // 8. Customer return request, custom review & support dispute -> Seller Return Approval -> Admin Resolution -> Customer Notifications & Wishlist
      await buyerPage.goto(paidOrderUrl);
      await buyerPage.getByRole("button", { name: "Request Return" }).first().click();
      await expect(buyerPage.getByText(/Return request submitted/i)).toBeVisible();

      await buyerPage.getByRole("button", { name: "Leave Review" }).first().click();
      await buyerPage.getByLabel("Headline").fill("Fine E2E Brass Finishing");
      await buyerPage
        .getByLabel("Review details")
        .fill("Delivered properly packaged in simulated MarketNest checkout flow.");
      await buyerPage.getByRole("button", { name: /Publish Verified Review/i }).click();
      await expect(buyerPage.getByText(/Verified purchase review published\./i)).toBeVisible();

      await buyerPage.getByLabel("Subject").fill(`E2E Packaging Follow-up ${runId}`);
      await buyerPage
        .getByLabel("Details")
        .fill("Checking end-to-end support ticket dispatch and notification inbox.");
      await buyerPage.getByRole("button", { name: /Submit Support Dispute/i }).click();
      await expect(buyerPage.getByText(/Support dispute opened\./i)).toBeVisible();

      await ownerPage.reload();
      await ownerPage.getByRole("button", { name: /Approve & Refund/i }).first().click();
      await expect(ownerPage.getByText(/Return request approved\./i)).toBeVisible();

      await adminPage.reload();
      await expect(adminPage.getByRole("link", { name: /Export CSV/i })).toBeVisible();
      await expect(adminPage.getByRole("heading", { name: /Webhook & Provider Events/i })).toBeVisible();
      await adminPage.getByLabel("Filter audit action").fill("admin.shop");
      const disputeRow = adminPage
        .locator("div.rounded-lg")
        .filter({ hasText: `E2E Packaging Follow-up ${runId}` })
        .first();
      await disputeRow.getByRole("button", { name: "Resolve" }).click();
      await expect(adminPage.getByText(/Dispute moved to RESOLVED/i)).toBeVisible();

      await buyerPage.goto("/notifications");
      await expect(buyerPage.getByText(`E2E Packaging Follow-up ${runId}`).first()).toBeVisible();
      await buyerPage.getByRole("button", { name: /Mark all as read/i }).click();
      await expect(buyerPage.getByText(/Marked \d+ notification\(s\) as read\./i)).toBeVisible();

      await buyerPage.goto("/account");
      await expect(buyerPage.getByRole("heading", { name: /Saved Wishlist/i })).toBeVisible();
      await expect(buyerPage.getByRole("link", { name: prodTitle }).first()).toBeVisible();

      // 9. Simulated expired session & unavailable API state handling
      await buyerPage.route("**/api/v1/identity/me", (route) =>
        route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAUTHORIZED" } }) }),
      );
      await buyerPage.goto("/seller");
      await expect(buyerPage.getByText(/Sign in to continue/i)).toBeVisible();

      await buyerPage.unroute("**/api/v1/identity/me");
      await buyerPage.route("**/api/v1/notifications", (route) =>
        route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              code: "SERVICE_UNAVAILABLE",
              message: "The MarketNest demo API is waking up or temporarily unreachable.",
            },
          }),
        }),
      );
      await buyerPage.goto("/notifications");
      await expect(buyerPage.getByText(/waking up or temporarily unreachable/i)).toBeVisible();
    } finally {
      await ownerCtx.close();
      await adminCtx.close();
      await staffCtx.close();
      await buyerCtx.close();
    }
  });
});
