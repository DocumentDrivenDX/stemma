import type { Page } from "@playwright/test";

export const opening = (page: Page) => page.getByRole("heading", { level: 1, name: "Your sources, read as documents" });

const recordSearch = (page: Page) => page.getByRole("textbox", { name: /Search/ });

export async function toRecords(page: Page, timeout = 30_000): Promise<void> {
  await page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: "Records", exact: true }).click({ timeout });
  await recordSearch(page).waitFor({ timeout });
}
