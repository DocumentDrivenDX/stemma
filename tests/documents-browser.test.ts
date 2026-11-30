// The documents view in headless Chromium (CONTRACT-005 O; FEAT-012 DOC-01 to
// DOC-04): where both pages open; a source's text with its passages marked; a
// passage chosen and what uses it; the way to and from the manuscript; by
// keyboard, on a phone, and with thousands of sources. Fetch the browser with
// ./scripts/dev.sh browsers; without it these tests are skipped, and say so.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { exportGraph } from "@stemma/graph";
import { manuscriptView } from "@stemma/publish";
import { type Corpus, loadCorpus } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { writeExplorer } from "../scripts/build.ts";
import { endRuns } from "./browse-run.ts";
import { browser, example, unused, watched } from "./browse-page.ts";
import { opening } from "./explorer-views.ts";
import { recordFile } from "./graph-fixture.ts";
import { ROOT, temporary } from "./helpers.ts";

afterAll(async () => {
  await browser?.close();
  await endRuns();
});

let template = "";
beforeAll(async () => {
  if (!browser) return;
  const dist = temporary();
  await writeExplorer(dist);
  template = readFileSync(join(dist, "explorer.template.html"), "utf8");
}, 120_000);

function pageOf(corpus: Corpus): string {
  const out = exportGraph(corpus, { version: "9.9.9-test", template, manuscript: (has) => manuscriptView(corpus, [], has) });
  const path = join(temporary(), "explorer.html");
  writeFileSync(path, out.files.find((f) => f.name === "explorer.html")!.text);
  return pathToFileURL(path).href;
}

const reefs = () => loadCorpus(readProject(join(ROOT, "examples/coral-reefs")));
const views = (page: Page) => page.getByRole("navigation", { name: "Views" });
const rows = (page: Page) => page.locator(".stemma-doc-row a");
const marks = (page: Page) => page.locator(".stemma-doc-text a.stemma-doc-mark");
const margin = (page: Page) => page.locator(".stemma-doc-margin");

/** Opens the source the manuscript uses most, and gives its title. */
async function openBusiest(page: Page): Promise<string> {
  const first = rows(page).first();
  const title = (await first.locator(".stemma-doc-row-title").innerText()).trim();
  await first.click();
  await page.getByRole("heading", { level: 1, name: title }).waitFor();
  await marks(page).first().waitFor();
  return title;
}

describe.skipIf(!browser)("the documents view, offline", () => {
  test("DOC-01 to DOC-03: it opens on the documents, a source reads with its passages marked, and a chosen one shows what uses it, back and forth with the manuscript", async () => {
    const { context, page, seen } = await watched(browser!);
    await context.setOffline(true);
    await page.goto(pageOf(reefs()));
    await opening(page).waitFor();
    expect(await views(page).getByRole("link", { name: "Documents", exact: true }).getAttribute("aria-current")).toBe("page");
    expect(await page.locator(".stemma-doc-concordance li").count()).toBeGreaterThan(0);
    expect(await page.getByRole("link", { name: "The report" }).getAttribute("href")).toBe("#/manuscript");
    expect((await new AxeBuilder({ page }).exclude(".arras-root").analyze()).violations).toEqual([]);

    await openBusiest(page);
    expect(await page.locator(".stemma-doc-about").innerText()).toContain("Only the text around each passage is shown");
    // The lineage draws a strand for each use, and the margin lists every passage.
    expect(await page.locator(".stemma-doc-lineage .stemma-doc-strand").count()).toBeGreaterThan(0);
    const listed = await margin(page).locator("ol > li").count();
    expect(listed).toBeGreaterThan(1);

    // A mark chosen: its uses in the margin, joined to it by the thread; Escape lets it go.
    const mark = marks(page).first();
    const passage = (await mark.getAttribute("data-passage"))!;
    await mark.click();
    expect(page.url()).toContain(`/passage/${passage}`);
    await margin(page).getByRole("heading", { level: 2, name: /^Passage 1 of / }).waitFor();
    expect(await page.locator(`.stemma-doc-text a[data-passage="${passage}"][aria-current]`).count()).toBeGreaterThan(0);
    await page.locator(".stemma-doc-thread path").waitFor();
    const report = margin(page).getByRole("region", { name: "In the report" });
    await report.waitFor();
    expect((await new AxeBuilder({ page }).exclude(".arras-root").analyze()).violations).toEqual([]);
    await page.keyboard.press("Escape");
    await margin(page).getByRole("heading", { level: 2, name: /passages?$/ }).waitFor();

    // To the report, where the quotation is open in its source, and from there back to the passage in its text.
    await marks(page).first().click();
    await report.getByRole("link").first().click();
    await page.locator(".stemma-pane").waitFor();
    expect(page.url()).toContain("#/manuscript/quotation/");
    await page.locator(".stemma-pane").getByRole("link", { name: "Read it where it stands in its source" }).first().click();
    await page.locator(`.stemma-doc-text a[data-passage][aria-current]`).first().waitFor();
    expect(page.url()).toMatch(/#\/documents\/src-[^/]+\/passage\/psg-/);

    // A record page leads to the document too.
    await page.goto(`${page.url().split("#")[0]}#/explore/stemma/Passage/${passage}`);
    await page.getByRole("link", { name: "This passage where it stands in its source’s text" }).click();
    await page.locator(`.stemma-doc-text a[data-passage="${passage}"][aria-current]`).first().waitFor();
    expect(seen.requests.filter((r) => !/ (file|data):/.test(r))).toEqual([]);
    expect([seen.errors, seen.dialogs]).toEqual([[], []]);
    await context.close();
  }, 90_000);

  test("by keyboard alone: find a source, open it, choose a passage, go to the next, and close it", async () => {
    const { context, page, seen } = await watched(browser!);
    await page.goto(pageOf(reefs()));
    await opening(page).waitFor();
    const title = (await rows(page).first().locator(".stemma-doc-row-title").innerText()).trim();
    await page.getByLabel("Find a source").focus();
    await page.keyboard.type(title.split(/\s+/).slice(0, 3).join(" "));
    await page.locator(".stemma-doc-count").filter({ hasText: /match/ }).waitFor();
    await page.keyboard.press("Tab");
    // The first focusable row after the box is the first match.
    for (let i = 0; i < 5 && !(await page.evaluate(() => document.activeElement?.closest(".stemma-doc-row") !== null)); i++) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const heading = page.getByRole("heading", { level: 1, name: title });
    await heading.waitFor();
    // Focus moves to the view's heading; the marks follow in reading order.
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("stemma-doc-title");
    await marks(page).first().waitFor();
    for (let i = 0; i < 40 && !(await page.evaluate(() => document.activeElement?.classList.contains("stemma-doc-mark"))); i++) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await margin(page).getByRole("heading", { level: 2, name: /^Passage 1 of / }).waitFor();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("stemma-doc-chosen");
    const next = margin(page).getByRole("link", { name: "Next passage" });
    if (await next.count()) {
      await next.focus();
      await page.keyboard.press("Enter");
      await margin(page).getByRole("heading", { level: 2, name: /^Passage 2 of / }).waitFor();
    }
    await page.keyboard.press("Escape");
    await margin(page).getByRole("heading", { level: 2, name: /passages?$/ }).waitFor();
    expect([seen.errors, seen.dialogs]).toEqual([[], []]);
    await context.close();
  }, 60_000);

  test("UX-01: on a phone the heading is on the first screen, nothing overflows sideways, and a chosen passage shows above its uses", async () => {
    const { context, page } = await watched(browser!);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(pageOf(reefs()));
    await opening(page).waitFor();
    const top = (await opening(page).boundingBox())!;
    expect(top.y + top.height).toBeLessThanOrEqual(812);
    // The list is open while no source is chosen, and folds away once one is.
    await rows(page).first().click();
    await marks(page).first().waitFor();
    expect(await page.locator(".stemma-doc-rail").isVisible()).toBe(false);
    expect(await page.getByRole("button", { name: /^All sources/ }).getAttribute("aria-expanded")).toBe("false");
    await marks(page).first().click();
    await margin(page).getByRole("heading", { level: 2, name: /^Passage 1 of / }).waitFor();
    await page.waitForTimeout(300);
    const chosen = (await page.locator(".stemma-doc-text a.stemma-doc-mark[aria-current]").first().boundingBox())!;
    const sheet = (await margin(page).boundingBox())!;
    expect(chosen.y).toBeGreaterThanOrEqual(0);
    expect(chosen.y + chosen.height).toBeLessThanOrEqual(sheet.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await context.close();
  }, 60_000);

  test("thousands of sources: the list draws only the rows in sight, finds any one, and opens it", async () => {
    const at = "2026-01-05T09:00:00Z";
    const extra = Array.from({ length: 3000 }, (_, n) => recordFile({
      schema: "stemma.record/0", id: `src-scale${String(n).padStart(5, "0")}`, kind: "source", created: { at, by: { kind: "person", name: "P" } },
      type: "book", title: { value: `Scale work ${n}` }, citation_key: `scale${n}`, admission: "candidate", intake: "parsed",
    }));
    const project = readProject(join(ROOT, "examples/coral-reefs"));
    const corpus = loadCorpus({ ...project, records: [...project.records, ...extra] });
    const sources = corpus.records.filter((f) => f.data?.kind === "source").length;
    expect(sources).toBeGreaterThan(3000);
    const { context, page, seen } = await watched(browser!);
    await page.goto(pageOf(corpus));
    await opening(page).waitFor();
    await page.locator(".stemma-doc-count").filter({ hasText: `${sources.toLocaleString("en-US")} sources` }).waitFor();
    expect(await page.locator(".stemma-doc-row").count()).toBeLessThan(60);
    // The end of the list is reached by scrolling, and its rows are drawn when they come into sight.
    await page.locator(".stemma-doc-list").evaluate((list) => list.scrollTo(0, list.scrollHeight));
    await page.locator(".stemma-doc-row-title").filter({ hasText: /^Scale work/ }).last().waitFor();
    expect(await page.locator(".stemma-doc-row").count()).toBeLessThan(60);
    await page.getByLabel("Find a source").fill("scale work 2999");
    await page.locator(".stemma-doc-count").filter({ hasText: "1 source match" }).waitFor();
    await rows(page).first().click();
    await page.getByRole("heading", { level: 1, name: "Scale work 2999" }).waitFor();
    await margin(page).getByText("No passage has been captured from this source").waitFor();
    expect([seen.errors, seen.dialogs]).toEqual([[], []]);
    await context.close();
  }, 120_000);
});

describe.skipIf(!browser)("the documents view, served", () => {
  test("DOC-04: the whole text of a source file, from the project's files, with the same passages marked, and the original page beside a chosen one", async () => {
    const { run, info } = await unused(example());
    const { context, page, seen } = await watched();
    try {
      await page.goto(pathToFileURL(info.launch_file).href);
      await opening(page).waitFor({ timeout: 60_000 });
      await openBusiest(page);
      expect(await page.locator(".stemma-doc-about").innerText()).toContain("from your project’s files");
      const served = await marks(page).evaluateAll((all) => [...new Set(all.map((a) => a.getAttribute("data-passage")))].length);
      expect(served).toBeGreaterThan(0);
      // Every part of the file is there, not only those passages lie on.
      expect(await page.locator(".stemma-doc-part").count()).toBeGreaterThan(await page.locator(".stemma-doc-margin ol > li").count());
      await marks(page).first().click();
      await margin(page).getByRole("button", { name: /^Show the page, its original/ }).click();
      await margin(page).locator(".stemma-doc-inset .stemma-source-text mark").first().waitFor();
      expect((await new AxeBuilder({ page }).exclude(".arras-root").analyze()).violations).toEqual([]);
      const origin = info.address.replace(/\/$/, "");
      expect(seen.requests.filter((r) => !r.includes(` ${origin}/`) && !r.startsWith("GET file:") && !r.includes(" data:"))).toEqual([]);
      expect(seen.requests.some((r) => r.endsWith("/api/document-text"))).toBe(true);
    } finally {
      await context.close();
      await run.stop();
    }
  }, 120_000);
});
