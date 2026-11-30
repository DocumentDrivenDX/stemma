// Moving between the explorer's views in a browser test, as a reader would.
// Both pages open on the documents view; the record browser is under Records.
import type { Page } from "@playwright/test";

/** The documents view's heading when no source is chosen: the page has opened. */
export const opening = (page: Page) => page.getByRole("heading", { level: 1, name: "Your sources, read as documents" });

/** The record browser's search box. */
const recordSearch = (page: Page) => page.getByRole("textbox", { name: /Search/ });

/** From wherever the page is, to the record browser, once it is ready. */
export async function toRecords(page: Page, timeout = 30_000): Promise<void> {
  await page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: "Records", exact: true }).click({ timeout });
  await recordSearch(page).waitFor({ timeout });
}
