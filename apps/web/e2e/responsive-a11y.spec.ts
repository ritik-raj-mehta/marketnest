import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  { name: "360px", width: 360, height: 800 },
  { name: "390px", width: 390, height: 844 },
  { name: "768px", width: 768, height: 1024 },
  { name: "1024px", width: 1024, height: 768 },
  { name: "1440px", width: 1440, height: 900 },
];

const ROUTES = ["/", "/marketplace", "/auth/login", "/cart", "/notifications", "/admin"];

test.describe("Phase 13 Responsive Breakpoints, Landmarks, Keyboard Nav & Degraded Session UX", () => {
  for (const vp of VIEWPORTS) {
    test(`renders core routes without horizontal overflow at ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      for (const route of ROUTES) {
        await page.goto(route);
        await expect(page.locator("main#main-content")).toBeVisible();
        await expect(page.locator("h1").first()).toBeVisible();

        const hasOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        );
        expect(hasOverflow, `Horizontal overflow detected at ${vp.name} on ${route}`).toBe(false);
      }
    });
  }

  test("supports keyboard skip-link focus, accessible mobile nav toggle, and safe unauthenticated states", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/marketplace");

    // Keyboard focus starts at skip link cleanly
    await page.keyboard.press("Tab");
    const focusedText = await page.evaluate(() => document.activeElement?.textContent?.trim());
    expect(focusedText).toContain("Skip to main content");

    // Accessible mobile drawer opens and closes
    const menuBtn = page.getByRole("button", { name: /Open navigation menu/i });
    await expect(menuBtn).toBeVisible();
    await expect(menuBtn).toHaveAttribute("aria-expanded", "false");
    await menuBtn.click();
    await expect(page.getByRole("navigation", { name: /Mobile navigation/i })).toBeVisible();
    await page.getByRole("button", { name: /Close navigation menu/i }).click();
    await expect(page.getByRole("navigation", { name: /Mobile navigation/i })).not.toBeVisible();

    // Expired/unauthenticated UX stays safe without raw errors
    await page.goto("/notifications");
    await expect(page.getByRole("heading", { name: /Notifications Inbox/i })).toBeVisible();
    await expect(page.getByRole("link", { name: /Sign in/i }).first()).toBeVisible();

    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: /Platform Administration/i })).toBeVisible();
    await expect(page.getByText(/Restricted to platform moderators/i)).toBeVisible();
  });
});
