// The chapter files in the built page, opened from a local file in headless
// Chromium: a citation and a bibliography entry open their source, only what the
// view says is highlighted, and chapter text stays words. Fetch the browser with
// ./scripts/dev.sh browsers; without it these tests are skipped, and say so.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { type Browser, chromium } from "@playwright/test";
import { exportGraph } from "@stemma/graph";
import { manuscriptView } from "@stemma/publish";
import { writeExplorer } from "../scripts/build.ts";
import { takenOver, one } from "./chapter-view-fixture.ts";
import { opening } from "./explorer-views.ts";
import { temporary } from "./helpers.ts";
import { VOLUME } from "./source-view-fixture.ts";

let browser: Browser | undefined;
try {
  browser = await chromium.launch();
} catch (error) {
  if (!String(error).includes("Executable doesn't exist")) throw error;
  console.warn("SKIPPED the chapter browser's tests: headless Chromium is not fetched (./scripts/dev.sh browsers).");
}
afterAll(async () => browser?.close());

let path = "";
beforeAll(async () => {
  if (!browser) return;
  const dist = temporary();
  await writeExplorer(dist);
  const corpus = takenOver();
  const out = exportGraph(corpus, {
    version: "9.9.9-test", template: readFileSync(join(dist, "explorer.template.html"), "utf8"),
    manuscript: (has) => manuscriptView(corpus, [], has),
  });
  path = join(temporary(), "explorer.html");
  writeFileSync(path, out.files.find((f) => f.name === "explorer.html")!.text);
}, 120_000);

async function offline(viewport = { width: 1400, height: 900 }) {
  const context = await browser!.newContext({ offline: true, viewport });
  const page = await context.newPage();
  const seen = { requests: [] as string[], errors: [] as string[], dialogs: [] as string[] };
  page.on("request", (request) => {
    if (!/^(file|data):/.test(request.url())) seen.requests.push(request.url());
  });
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") seen.errors.push(message.text());
  });
  page.on("pageerror", (error) => seen.errors.push(String(error)));
  page.on("dialog", (dialog) => {
    seen.dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await page.goto(pathToFileURL(path).href);
  await opening(page).waitFor();
  await page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: "Chapters" }).click();
  await page.getByRole("region", { name: "Footnotes" }).waitFor();
  return { page, seen, pane: page.getByRole("region", { name: "In the source" }) };
}

const quiet = { requests: [], errors: [], dialogs: [] };

describe.skipIf(!browser)("the chapter files in the offline page", () => {
  test("a citation opens its source with the passage highlighted, and its place in the original", async () => {
    const { page, seen, pane } = await offline();
    // A report there is not: the chapters are the only manuscript.
    expect(await page.getByRole("link", { name: "Manuscript", exact: true }).count()).toBe(0);
    await page.locator('a.stemma-citation[data-state="highlighted"]').first().click();
    await pane.locator("mark").first().waitFor();
    expect(await pane.locator("mark").allTextContents()).toEqual([one.quote.exact]);
    const said = await pane.innerText();
    expect(said).toContain("weirs.docx");
    expect(said).toContain("paragraph 2, characters 40-59");
    expect(said).toContain("This offline file cannot show originals".slice(5));
    await page.keyboard.press("Escape");
    await pane.waitFor({ state: "detached" });
    expect(seen).toEqual(quiet);
    await page.context().close();
  }, 60_000);

  test("a citation that is not highlighted says why and marks nothing", async () => {
    const { page, pane } = await offline();
    for (const state of ["no_passage", "citation_differs"]) {
      await page.locator(`a.stemma-citation[data-state="${state}"]`).first().click();
      await pane.locator(`.stemma-quoted[data-state="${state}"]`).waitFor();
      expect(await pane.innerText()).toContain("Nothing is highlighted");
      expect(await pane.locator("mark").count()).toBe(0);
    }
    await page.context().close();
  }, 60_000);

  test("a bibliography entry opens the source with every place, on a narrow screen too, and text stays words", async () => {
    const { page, seen, pane } = await offline({ width: 390, height: 800 });
    await page.locator(`a.stemma-entry[data-entry="${VOLUME}"]`).click();
    await pane.locator("mark").first().waitFor();
    expect(await pane.locator(".stemma-places li").count()).toBe(6);
    await page.getByRole("link", { name: "Close the source" }).click();
    expect(await page.locator("main").innerText()).toContain("<script>alert(1)</script>");
    expect(await page.locator('main a[href^="http"], main img, main script, main iframe').count()).toBe(0);
    const found = await new AxeBuilder({ page }).include("main").analyze();
    expect(found.violations.map((v) => v.id)).toEqual([]);
    expect(seen).toEqual(quiet);
    await page.context().close();
  }, 60_000);
});
