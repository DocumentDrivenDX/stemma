// A build's pages in the served explorer, in headless Chromium (FR-65;
// US-092): `build draft` with the pinned Typst, then from a sentence on a page
// to its claim and evidence and back, and a change to the files. Fetch the
// browser with ./scripts/dev.sh browsers; without it these tests are skipped,
// and say so. All text is invented.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { LINKED_PDF, SENTENCES_FILE, sentencePagesOf } from "@stemma/core";
import { obtainTypst } from "@stemma/publish";
import { sha256 } from "@stemma/records";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { browser, notice, unused, watched } from "./browse-page.ts";
import { endRuns, shipped } from "./browse-run.ts";
import { opening } from "./explorer-views.ts";
import { ROOT, temporary } from "./helpers.ts";
import { AGE, CHAPTER, FIRST, LONG, PASSAGE, typesetFiles } from "./typeset-fixture.ts";

const DATA = join(ROOT, ".tools");

afterAll(async () => {
  await browser?.close();
  await endRuns();
});
beforeAll(async () => {
  await obtainTypst(DATA, (line) => process.stderr.write(`${line}\n`));
}, 180_000);

function project(): string {
  const root = join(temporary(), "book");
  for (const file of typesetFiles()) {
    mkdirSync(dirname(join(root, file.path)), { recursive: true });
    writeFileSync(join(root, file.path), file.bytes);
  }
  return root;
}

async function build(root: string): Promise<string> {
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, await shipped(), "build", "draft", "--project", root],
    { stdin: "ignore", env: { ...process.env, STEMMA_DATA: DATA } });
  expect([done.exitCode, done.stderr.toString()]).toEqual([1, ""]);
  return done.stdout.toString();
}

test("build draft writes the linked rendering and its map, with every sentence on the same lines as book.pdf", async () => {
  const root = project();
  const said = await build(root);
  expect(said).toContain("holds the same lines of text at the same heights");
  const record = JSON.parse(readFileSync(join(root, "build/draft/build.json"), "utf8"));
  for (const name of [LINKED_PDF, SENTENCES_FILE]) expect(record.outputs[name]).toBe(sha256(readFileSync(join(root, "build/draft", name))));
  const made = sentencePagesOf(JSON.parse(readFileSync(join(root, "build/draft", SENTENCES_FILE), "utf8")))!;
  expect(made.comparison).toEqual({ state: "same_lines", pages_differing: [] });
  expect(made.loci.filter((l) => l.regions.length === 0)).toEqual([]);
  // The long sentence is broken over lines, and each piece of its link leads to it.
  expect(made.loci[1]!.regions.length).toBeGreaterThan(1);
  // Neither the print PDF nor its Typst source holds a sentence link.
  for (const name of ["book.pdf", "book.typ"]) expect(readFileSync(join(root, "build/draft", name)).toString("latin1")).not.toContain("stemma-sentence:");
}, 120_000);

describe.skipIf(!browser)("US-092 from a sentence on a page to its evidence and back", () => {
  test("AC1 to AC5, then a change to the chapter, which takes the build's pages away", async () => {
    const root = project();
    await build(root);
    const { run, info } = await unused(root);
    const { context, page, seen } = await watched();
    try {
      await page.goto(pathToFileURL(info.launch_file).href);
      await opening(page).waitFor();
      await page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: "Pages" }).click();
      // This run was given no data directory, so it has no Typst for a preview, and says what to do.
      await page.locator('[data-reason="typst_not_installed"]').waitFor({ timeout: 30_000 });
      expect(await page.locator("canvas").count()).toBe(0);
      await page.getByRole("link", { name: "Draft build" }).click();
      await page.locator('figure[data-drawn="drawn"]').waitFor();
      await page.getByText("Built pages, from").waitFor();
      expect(await page.locator("[data-comparison]").getAttribute("data-comparison")).toBe("same_lines");

      // Only sentences with a claim mark are controls, on the page and in the reading text.
      const linked = await page.locator("a.stemma-on-page").evaluateAll((all) => [...new Set(all.map((a) => a.getAttribute("data-locus")))]);
      expect(linked.length).toBe(2);
      const reading = page.getByRole("region", { name: "Reading text of page 1" });
      const unlinked = reading.locator('li[data-linked="no"]').filter({ hasText: "Nothing at all is said of this one." });
      expect(await unlinked.locator("a").count()).toBe(0);
      expect(await unlinked.innerText()).toContain("(no linked claim)");
      expect((await new AxeBuilder({ page }).include(".stemma-pages").analyze()).violations).toEqual([]);

      // Any piece of a sentence broken over lines leads to it.
      await page.locator(`a.stemma-on-page[data-locus="${linked[0]}"]`).last().click();
      const trail = page.getByRole("complementary", { name: "Sentence" });
      await trail.locator(`[data-claim="${AGE}"]`).waitFor();
      const told = await trail.innerText();
      for (const words of [LONG, "The invented reef was old.", "Recorded as “supports”", "An invented note on the reef's age.", "recorded model judgment"]) expect(told).toContain(words);
      expect(await trail.locator(`a[href="#/explore/stemma/Passage/${PASSAGE}"]`).count()).toBeGreaterThan(0);
      expect((await new AxeBuilder({ page }).include(".stemma-trail").analyze()).violations).toEqual([]);

      // Back, from the claim to every sentence that uses it, and to that sentence on its page.
      await trail.getByRole("link", { name: "Every sentence that uses this claim" }).click();
      const back = page.locator("[data-sentences] li");
      await back.first().waitFor();
      expect(await back.count()).toBe(1);
      expect(await back.innerText()).toContain("Page 1.");
      await back.locator("a").click();
      await page.locator(`a.stemma-on-page[data-selected][data-locus="${linked[0]}"]`).first().waitFor();

      // And from a passage's own record page.
      await page.goto(`${info.address}#/explore/stemma/Passage/${PASSAGE}`);
      await page.getByRole("link", { name: "Sentences on the typeset pages that lead from this record" }).click();
      await page.locator("[data-sentences] li").filter({ hasText: "The reef was old" }).waitFor();

      // With a keyboard alone: from the reading text to the trail, and back to the page.
      await page.goto(`${info.address}#/pages/draft/page/1`);
      await page.locator('figure[data-drawn="drawn"]').waitFor();
      await reading.getByRole("link").first().focus();
      await page.keyboard.press("Enter");
      await page.getByRole("heading", { name: "Sentence", exact: true }).and(page.locator(":focus")).waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("complementary").waitFor({ state: "detached" });

      // After an edit the build is of other text, so its pages are not shown, and the new sentences are.
      writeFileSync(join(root, `manuscript/${FIRST}.md`), CHAPTER.replace("Nothing at all is said of this one.", "A sentence written after the build."));
      await notice(page, "The records changed").waitFor({ timeout: 15_000 });
      await page.locator('[data-reason="stale"]').waitFor({ timeout: 60_000 });
      expect(await page.locator("canvas, a.stemma-on-page").count()).toBe(0);
      await page.getByRole("region", { name: "The chapters’ sentences, not typeset" }).getByText("A sentence written after the build.").waitFor();

      const origin = info.address.replace(/\/$/, "");
      expect(seen.requests.filter((r) => !r.includes(` ${origin}/`) && !r.startsWith("GET file:") && !r.includes(" data:"))).toEqual([]);
      expect([seen.errors, seen.dialogs]).toEqual([[], []]);
    } finally {
      await context.close();
      await run.stop();
    }
  }, 120_000);
});

describe.skipIf(!browser)("US-093 a preview of the files as they are", () => {
  test("is typeset for the Pages view, leads to the same trail, shows an edit after it, and takes the pages down when it cannot be made", async () => {
    const root = project();
    const { run, info } = await unused(root, { STEMMA_DATA: DATA });
    const { context, page, seen } = await watched();
    try {
      await page.goto(pathToFileURL(info.launch_file).href);
      await opening(page).waitFor();
      await page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: "Pages" }).click();
      await page.locator('figure[data-drawn="drawn"]').waitFor({ timeout: 60_000 });
      await page.getByText("PREVIEW, not a build output.").waitFor();
      expect(await page.locator("[data-parity]").getAttribute("data-parity")).toBe("cannot_tell");
      expect((await new AxeBuilder({ page }).include(".stemma-pages").analyze()).violations).toEqual([]);
      await page.locator("a.stemma-on-page").first().click();
      await page.getByRole("complementary", { name: "Sentence" }).locator("[data-claim]").first().waitFor();

      // An edit: the page reads the files again and the preview is typeset anew, with the new text.
      writeFileSync(join(root, `manuscript/${FIRST}.md`), CHAPTER.replace("Nothing at all is said of this one.", "A sentence written after the preview."));
      await notice(page, "The records changed").waitFor({ timeout: 15_000 });
      await page.goto(`${info.address}#/pages/preview/page/1`);
      await page.getByRole("region", { name: "Reading text of page 1" }).getByText("A sentence written after the preview.").waitFor({ timeout: 60_000 });
      await page.locator('figure[data-drawn="drawn"]').waitFor();

      // A chapter that cannot be read: no pages at all, and none from before.
      writeFileSync(join(root, `manuscript/${FIRST}.md`), "# A\n\n<b>raw</b>\n");
      await page.locator('[data-reason="manuscript_unreadable"]').waitFor({ timeout: 60_000 });
      expect(await page.locator("canvas, a.stemma-on-page").count()).toBe(0);

      // Nothing was written in the project, and nothing was asked of any other address.
      expect(existsSync(join(root, "build"))).toBe(false);
      const origin = info.address.replace(/\/$/, "");
      expect(seen.requests.filter((r) => !r.includes(` ${origin}/`) && !r.startsWith("GET file:") && !r.includes(" data:"))).toEqual([]);
      expect([seen.errors, seen.dialogs]).toEqual([[], []]);
    } finally {
      await context.close();
      await run.stop();
    }
  }, 180_000);
});
