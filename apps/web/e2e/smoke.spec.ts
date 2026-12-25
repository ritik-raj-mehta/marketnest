import { expect, test } from "@playwright/test";

test("home page renders cleanly without horizontal overflow", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: /Curated craft storefronts/i })).toBeVisible();
  await expect(page.getByText(/Portfolio Demo — No real payments/i)).toBeVisible();

  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth > window.innerWidth;
  });
  expect(overflow).toBe(false);
});
