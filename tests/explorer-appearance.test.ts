// How both explorer pages look: Stemma's parts change appearance with arras's
// (DESIGN.md UX-10), and the data notice leaves room for the view under it on a
// phone (UX-01, UX-02). Fetch the browser with ./scripts/dev.sh browsers;
// without it the browser tests here are skipped, and say so.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { exportGraph } from "@stemma/graph";
import { manuscriptView } from "@stemma/publish";
import { KIND_TYPES, KINDS, loadCorpus } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { writeExplorer } from "../scripts/build.ts";
import { LINKED_TYPES, namedHref } from "../packages/explorer/src/named.ts";
import { colorTokens, contrast } from "../website/lib/contrast.ts";
import { endRuns } from "./browse-run.ts";
import { browser, example, unused, watched } from "./browse-page.ts";
import { opening, toRecords } from "./explorer-views.ts";
import { ROOT, temporary } from "./helpers.ts";

afterAll(async () => {
  await browser?.close();
  await endRuns();
});

test("Stemma's explorer styles name colors only by role token, except for the original page and the pane's shadow", () => {
  const source = join(ROOT, "packages/explorer/src");
  for (const file of readdirSync(source).filter((f) => f.endsWith(".tsx"))) {
    expect([file, readFileSync(join(source, file), "utf8").match(/st:[a-z:-]*(?:(?:slate|gray|red|amber|yellow|blue|green)-\d+|(?:bg|text|border)-(?:white|black))/g)]).toEqual([file, null]);
  }
  // A rule that holds a literal color, by its selector.
  const rules = readFileSync(join(source, "layout.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g);
  const literal = [...rules].filter((r) => /#[0-9a-f]{3,8}\b|rgba?\(/i.test(r[2]!)).map((r) => r[1]!.trim());
  expect(literal).toEqual([".stemma-sheet canvas", ".stemma-box", ".stemma-estimate", ".stemma-on-page", "a.stemma-on-page:hover", ".stemma-on-page[data-selected]", ".stemma-pane"]);
});

test("UX-04: a warning's record opens under its own type, and nothing links to what the page does not hold", () => {
  for (const [prefix, type] of Object.entries(LINKED_TYPES)) {
    const kind = Object.entries(KINDS).find(([, k]) => k.prefix === `${prefix}-`)?.[0];
    expect([prefix, KIND_TYPES[kind ?? ""]]).toEqual([prefix, type]);
  }
  expect(namedHref("broken_references", "psg-abc123")).toBe("#/explore/stemma/Passage/psg-abc123");
  expect(namedHref("manuscript_incomplete", "quotation wu-delta")).toBe("#/manuscript/quotation/wu-delta");
  // Files left out of the graph, and places in the report with no address of their own.
  expect(namedHref("records_left_out", "psg-abc123")).toBeUndefined();
  expect(namedHref("broken_references", "records/notes/broken.json")).toBeUndefined();
  for (const place of ["paragraph 3", "note 1", "bibliography entry 2"]) expect(namedHref("manuscript_incomplete", place)).toBeUndefined();
});

/** One header, with the project, audience and data, and the current view marked by the one cue. */
async function framed(page: Page, current: string) {
  expect(await page.getByRole("region", { name: "Stemma", exact: true }).filter({ has: page.getByTestId("data-identity") }).count()).toBe(1);
  const landmarks = await new AxeBuilder({ page }).withRules(["landmark-no-duplicate-banner", "landmark-unique"]).analyze();
  expect(landmarks.violations.map((v) => v.id)).toEqual([]);
  const frame = page.locator(".stemma-frame");
  for (const words of ["Stemma", "Project", "For the author", "Data ID"]) expect(await frame.innerText()).toContain(words);
  expect(await page.getByText("Arras", { exact: true }).count()).toBe(0);
  const views = await page.getByRole("navigation", { name: "Views" }).getByRole("link").evaluateAll((links) => links.map((a) => {
    const s = getComputedStyle(a);
    return { name: a.textContent, current: a.getAttribute("aria-current"), weight: s.fontWeight, width: s.borderBottomWidth, line: s.borderBottomColor, fill: s.backgroundColor };
  }));
  for (const view of views) {
    expect([view.name, view.current]).toEqual([view.name, view.name === current ? "page" : null]);
    expect([view.width, view.fill]).toEqual(["3px", "rgba(0, 0, 0, 0)"]);
    expect([view.weight, view.line === "rgba(0, 0, 0, 0)"]).toEqual(view.name === current ? ["700", false] : ["400", true]);
  }
}

const SCHEMES = ["light", "dark"] as const;

/** Any CSS color as the page paints it, as #rrggbb. */
const painted = (page: Page, color: string) => page.evaluate((value) => {
  const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d")!;
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  return `#${[...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}, color);
const styleOf = async (page: Page, selector: string, property: "backgroundColor" | "color") =>
  painted(page, await page.locator(selector).first().evaluate((e, p) => getComputedStyle(e)[p], property));

/**
 * Elements of Stemma's page whose own background is light. The original page's
 * canvas is paper, and the current or pressed control is drawn inverted.
 */
const lightParts = (page: Page) => page.evaluate(() => {
  const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
  return [document.body, ...document.querySelectorAll(".stemma-page, .stemma-page *")].flatMap((e) => {
    if (e.matches("canvas, [aria-current], [aria-pressed=true]") || !e.getClientRects().length) return [];
    // arras draws its own parts; this is about what Stemma styles.
    if (e.closest(".arras-root")) return [];
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(e).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return a! > 128 && 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 128 ? [`${e.tagName.toLowerCase()}.${e.getAttribute("class") ?? ""}`] : [];
  });
});

/** The notice, the views and a quotation open in its source, in each appearance. */
async function appearances(page: Page) {
  const value = (name: string, scheme: (typeof SCHEMES)[number]) => colorTokens().find((t) => t.name === name)![scheme];
  await page.getByRole("link", { name: "Manuscript", exact: true }).click();
  await page.locator("a.stemma-quotation:not(.stemma-broken)").first().click();
  await page.locator(".stemma-source-text mark").first().waitFor();
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    expect(await styleOf(page, ".stemma-banner", "backgroundColor")).toBe(value("--arras-color-surface-sunken", scheme));
    expect(await styleOf(page, ".stemma-banner", "color")).toBe(value("--arras-color-text", scheme));
    for (const part of [".stemma-frame", ".stemma-manuscript", ".stemma-pane", ".stemma-pane .stemma-source"]) {
      expect([part, await styleOf(page, part, "backgroundColor")]).toEqual([part, value("--arras-color-surface", scheme)]);
    }
    const [text, behind] = [await styleOf(page, ".stemma-source-text mark", "color"), await styleOf(page, ".stemma-source-text mark", "backgroundColor")];
    expect(contrast(text, behind), `the highlighted words, ${scheme}`).toBeGreaterThanOrEqual(4.5);
    expect(behind, `the highlight differs from what is around it, ${scheme}`).not.toBe(await styleOf(page, ".stemma-source-text", "backgroundColor"));
    if (scheme === "dark") expect(await lightParts(page)).toEqual([]);
    await readable(page, scheme);
  }
}

/** A source read as a document, with a passage chosen, in each appearance: its marks are readable, and nothing stays light in dark. */
async function documentsAppear(page: Page) {
  await page.locator(".stemma-doc-row a").first().click();
  await page.locator(".stemma-doc-text a.stemma-doc-mark").first().click();
  await page.locator(".stemma-doc-text a.stemma-doc-mark[aria-current]").first().waitFor();
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const part of [".stemma-doc-reader", ".stemma-doc-rail"]) {
      expect([part, await styleOf(page, part, "backgroundColor")]).toEqual([part, colorTokens().find((t) => t.name === "--arras-color-surface")![scheme]]);
    }
    for (const mark of [".stemma-doc-text a.stemma-doc-mark[aria-current]", ".stemma-doc-text a.stemma-doc-mark:not([aria-current])"]) {
      if (await page.locator(mark).count() === 0) continue;
      const [text, behind] = [await styleOf(page, mark, "color"), await styleOf(page, mark, "backgroundColor")];
      expect(contrast(text, behind), `${mark}, ${scheme}`).toBeGreaterThanOrEqual(4.5);
    }
    if (scheme === "dark") expect(await lightParts(page)).toEqual([]);
    await readable(page, scheme);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/** No text of Stemma's own parts is under the contrast floor. */
async function readable(page: Page, scheme: string) {
  const found = await new AxeBuilder({ page }).exclude(".arras-root").withRules(["color-contrast"]).analyze();
  expect([scheme, found.violations.flatMap((v) => v.nodes.map((n) => `${n.target.join(" ")}: ${n.any[0]?.message}`))]).toEqual([scheme, []]);
}

/** The served page's Search view, with its current type, in each appearance. */
async function searching(page: Page, address: string) {
  await page.evaluate((to) => { window.location.href = to; }, `${address}#/search/all/1/coral`);
  await page.locator(".stemma-types a[aria-current]").waitFor();
  await page.getByTestId("stemma-search-total").filter({ hasText: "coral" }).waitFor();
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    if (scheme === "dark") expect(await lightParts(page)).toEqual([]);
    await readable(page, scheme);
  }
}

/** On a phone, the heading of the view under the notice is in the first screen. */
async function onAPhone(page: Page, address: string) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate((to) => { window.location.href = to; }, `${address}#/explore/stemma`);
  const heading = page.getByRole("main").getByRole("heading", { level: 1 });
  await heading.waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  const box = (await heading.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(812);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
}

const RECORDS = Array.from({ length: 25 }, (_, i) => `quotation invented-${i}`);
const MESSAGE = "25 part(s) of the report are shown as broken or withheld, with nothing highlighted for them; build report may refuse the report as it stands. Open the manuscript in the page to see why for each, or run `build report report`.";
/** As the page shows it: the command is set as code, with no backticks. */
const SHOWN = MESSAGE.replaceAll("`", "");

describe.skipIf(!browser)("the offline explorer's appearance", () => {
  let template = "";
  beforeAll(async () => {
    const dist = temporary();
    await writeExplorer(dist);
    template = readFileSync(join(dist, "explorer.template.html"), "utf8");
  }, 120_000);

  /** The worked example's page, with a long warning put into its notice's data. */
  function written(): string {
    const corpus = loadCorpus(readProject(example()));
    const out = exportGraph(corpus, { version: "9.9.9-test", template, manuscript: (has) => manuscriptView(corpus, [], has) });
    const html = out.files.find((f) => f.name === "explorer.html")!.text.replace(
      /(<script type="application\/json" id="stemma-banner">)([\s\S]*?)(<\/script>)/,
      (_, open: string, data: string, close: string) => {
        const banner = JSON.parse(data) as { warnings: unknown[] };
        banner.warnings = [{ code: "manuscript_incomplete", message: MESSAGE, records: RECORDS }];
        return `${open}${JSON.stringify(banner).replaceAll("<", "\\u003c")}${close}`;
      });
    const path = join(temporary(), "explorer.html");
    writeFileSync(path, html);
    return pathToFileURL(path).href;
  }

  test("UX-10: Stemma's parts follow light and dark with the same tokens", async () => {
    const { context, page, seen } = await watched();
    await page.goto(written());
    await opening(page).waitFor();
    await framed(page, "Documents");
    await documentsAppear(page);
    await toRecords(page);
    await framed(page, "Records");
    await appearances(page);
    await framed(page, "Manuscript");
    // UX-03 in a source panel too, where Stemma's reason names a command.
    await page.locator("a.stemma-quotation.stemma-broken, .stemma-reading a").first().click();
    expect(await page.locator(".stemma-pane").innerText()).not.toContain("`");
    expect(seen.errors).toEqual([]);
    await context.close();
  }, 60_000);

  test("UX-01, UX-02: on a phone a long warning stays in view, its records are folded, and the view's heading is on the first screen", async () => {
    const url = written();
    const { context, page } = await watched();
    await page.goto(url);
    await onAPhone(page, url);
    const notice = page.getByRole("region", { name: "About this export" });
    const warning = await notice.getByRole("note").innerText();
    expect(warning).toContain(SHOWN);
    // UX-03: plain words first, the code after them, and no Markdown in view.
    expect(warning.indexOf("manuscript_incomplete")).toBeGreaterThan(warning.indexOf(SHOWN));
    expect(await notice.innerText()).not.toContain("`");
    expect(await notice.getByRole("note").locator("code").allInnerTexts()).toEqual(["build report report", "manuscript_incomplete"]);
    expect(await notice.getByText(RECORDS[0]!, { exact: true }).isVisible()).toBe(false);
    await notice.getByText("Records named by this warning: 25").click();
    for (const record of [RECORDS[0]!, RECORDS[19]!]) expect(await notice.getByText(record, { exact: true }).isVisible()).toBe(true);
    expect(await notice.innerText()).toContain("and 5 more, listed in the export manifest");
    // UX-04: a quotation it names opens in the manuscript.
    await notice.getByRole("link", { name: RECORDS[0]!, exact: true }).click();
    await page.locator('section.stemma-source[data-route="#/manuscript/quotation/invented-0"], .stemma-pane').first().waitFor();
    expect(await page.evaluate(() => window.location.hash)).toBe("#/manuscript/quotation/invented-0");
    await context.close();
  }, 60_000);
});

describe.skipIf(!browser)("the served explorer's appearance", () => {
  test("UX-01, UX-10: it follows light and dark, and on a phone the view's heading is on the first screen", async () => {
    const { run, info } = await unused(example());
    const { context, page, seen } = await watched();
    try {
      await page.goto(pathToFileURL(info.launch_file).href);
      await page.getByTestId("data-identity").waitFor({ timeout: 60_000 });
      await opening(page).waitFor();
      await framed(page, "Documents");
      await documentsAppear(page);
      await toRecords(page);
      await framed(page, "Records");
      await appearances(page);
      await framed(page, "Manuscript");
      await searching(page, info.address);
      await framed(page, "Search");
      await onAPhone(page, info.address);
      // No folder of originals was given, so the one thing not found is an original,
      // and the browser logs a line for each time it was asked for.
      expect(seen.notFound.filter((u) => u !== `${info.address}original`)).toEqual([]);
      expect(seen.errors).toEqual(seen.notFound.map(() => expect.stringContaining("404")));
    } finally {
      await context.close();
      await run.stop();
    }
  }, 90_000);
});
