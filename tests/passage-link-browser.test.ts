// From an invented Word chapter to a highlight in headless Chromium: takeover,
// the sources' text converted, `passage link`, and the built page opened from a
// local file. Fetch the browser with ./scripts/dev.sh browsers; without it these
// tests are skipped, and say so.
import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type Browser, chromium, type Page } from "@playwright/test";
import { exportGraph } from "@stemma/graph";
import { manuscriptView } from "@stemma/publish";
import { writeExplorer } from "../scripts/build.ts";
import { temporary } from "./helpers.ts";
import { opening } from "./explorer-views.ts";
import { corpusOf, type TakenOver, takenOverChapter } from "./passage-link-fixture.ts";
import { bundleCli } from "./sources-book.ts";

bundleCli();

let browser: Browser | undefined;
try {
  browser = await chromium.launch();
} catch (error) {
  if (!String(error).includes("Executable doesn't exist")) throw error;
  console.warn("SKIPPED the linked-passage browser test: headless Chromium is not fetched (./scripts/dev.sh browsers).");
}
afterAll(async () => browser?.close());

async function chapters(made: TakenOver, dist: string): Promise<{ page: Page; asked: string[]; errors: string[] }> {
  const corpus = corpusOf(made.book);
  const out = exportGraph(corpus, {
    version: "9.9.9-test", template: readFileSync(join(dist, "explorer.template.html"), "utf8"),
    manuscript: (has) => manuscriptView(corpus, [], has),
  });
  const path = join(temporary(), "explorer.html");
  writeFileSync(path, out.files.find((f) => f.name === "explorer.html")!.text);
  const context = await browser!.newContext({ offline: true, viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const asked: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    if (!/^(file|data):/.test(request.url())) asked.push(request.url());
  });
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(pathToFileURL(path).href);
  await opening(page).waitFor();
  await page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: "Chapters" }).click();
  await page.locator("a.stemma-citation").first().waitFor();
  return { page, asked, errors };
}

describe.skipIf(!browser)("a taken-over chapter after passage link", () => {
  test("highlights nothing after takeover, and afterwards each linked citation opens its words highlighted", async () => {
    const dist = temporary();
    await writeExplorer(dist);
    const made = takenOverChapter();
    made.hold("adair2017");
    made.hold("brel2001");

    const before = await chapters(made, dist);
    expect(await before.page.locator('a.stemma-citation[data-state="highlighted"]').count()).toBe(0);
    await before.page.context().close();

    expect(made.book.run("passage", "link").code).toBe(1);
    const { page, asked, errors } = await chapters(made, dist);
    const pane = page.getByRole("region", { name: "In the source" });
    const links = page.locator('a.stemma-citation[data-state="highlighted"]');
    await links.first().waitFor();
    expect(await links.count()).toBe(6);
    const marked: string[] = [];
    const said: string[] = [];
    for (let i = 0; i < 6; i++) {
      await links.nth(i).click();
      await pane.locator("mark").first().waitFor();
      marked.push((await pane.locator("mark").allTextContents()).join(" "));
      said.push(await pane.innerText());
      await page.keyboard.press("Escape");
      await pane.waitFor({ state: "detached" });
    }
    // The words as each source has them, a page range, a footnote and a `.quote cite=` span among them.
    expect([...marked].sort()).toEqual([
      "never rebuilt after the flood", "paid in salt at the old landing", "paid in salt at the old landing",
      "The lock books were kept by one family for three genera-\ntions.", "the miller’s share", "three iron paddles",
    ].sort());
    const ranged = said[marked.findIndex((words) => words.startsWith("The lock books"))]!;
    expect(ranged).toContain("the passage lies within it, at page 13");
    expect(said.every((text) => text.includes("tolls.docx"))).toBe(true);
    expect([asked, errors]).toEqual([[], []]);
    await page.context().close();
  }, 180_000);
});
