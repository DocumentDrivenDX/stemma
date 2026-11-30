// The argument map and the places map drawn in headless Chromium (US-095,
// US-096), from the offline page and from the served one: the kinds told apart
// without color, every item and link in words and reached by keyboard, record
// text inert, no restricted position, no request, and a large map that says it is
// partial. Everything is invented. Fetch the browser with ./scripts/dev.sh
// browsers; without it these tests are skipped, and say so.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { exportGraph } from "@stemma/graph";
import { writeExplorer } from "../scripts/build.ts";
import { endRuns } from "./browse-run.ts";
import { browser, HOSTILE, unused, watched } from "./browse-page.ts";
import { opening } from "./explorer-views.ts";
import { temporary } from "./helpers.ts";
import { ARGUMENT, base, claim, load, ONE, PLACES, point, SECRET, SHELTER, SOURCE, type Value, writeProject } from "./maps-fixture.ts";

afterAll(async () => {
  await browser?.close();
  await endRuns();
});

const RECORDS: Value[] = [...ARGUMENT, ...PLACES, claim("clm-hostile0000001", "objection", { text: `Zebra ${HOSTILE}` })];

/** More of each than a drawing holds. */
const LARGE: Value[] = [
  ...ARGUMENT, ...PLACES,
  ...Array.from({ length: 200 }, (_, i) => claim(`clm-many${String(i).padStart(10, "0")}`, "claim")),
  ...Array.from({ length: 330 }, (_, i): Value => ({
    ...base(`loc-many${String(i).padStart(10, "0")}`, "place_location"), place: SHELTER, certainty: "possible", method: "stated_by_source",
    evidence: [SOURCE], review: { state: "unreviewed" }, geometry: point(`${(i % 30) / 10}`, `${Math.floor(i / 30) / 10}`),
  })),
];

let template = "";
beforeAll(async () => {
  if (!browser) return;
  const dist = temporary();
  await writeExplorer(dist);
  template = readFileSync(join(dist, "explorer.template.html"), "utf8");
}, 120_000);

function offlineFile(records: Value[]): string {
  const out = exportGraph(load(records), { version: "9.9.9-test", template });
  const text = out.files.find((f) => f.name === "explorer.html")!.text;
  expect(text).not.toContain(SECRET);
  const path = join(temporary(), "explorer.html");
  writeFileSync(path, text);
  return path;
}

async function offline(path: string, viewport = { width: 1400, height: 900 }) {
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
  return { page, seen };
}

const quiet = { requests: [], errors: [], dialogs: [] };
const nav = (page: Page, name: string) => page.getByRole("navigation", { name: "Views" }).getByRole("link", { name, exact: true });
const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });
const counts = async (page: Page) => (await page.getByTestId("stemma-map-counts").innerText()).match(/\d+/g)!.map(Number);

/** axe finds nothing in the map or the views, in light and in dark. */
async function accessible(page: Page) {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const found = await new AxeBuilder({ page }).include("main").include(".stemma-views").analyze();
    expect([scheme, found.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])]).toEqual([scheme, []]);
  }
}

/** Nothing a record says ran, was loaded, or became markup, and no restricted position is anywhere in the page. */
async function inert(page: Page) {
  expect(await page.evaluate(() => (window as { __ran?: number }).__ran)).toBeUndefined();
  expect(await page.locator('img, iframe, main script, main a[href^="http"]').count()).toBe(0);
  expect(await page.content()).not.toContain(SECRET);
}

/** The argument map in either page: the drawing, the same items and links in words, a chapter's scope, and a record opened and left. */
async function argumentMapWorks(page: Page) {
  await nav(page, "Argument map").click();
  await heading(page, /^Argument map: the whole project/).waitFor();
  expect(await nav(page, "Argument map").getAttribute("aria-current")).toBe("page");
  const [items, links, unverified] = await counts(page);
  expect(unverified).toBe(links);
  const drawing = page.locator("svg.stemma-map");
  await drawing.waitFor();
  expect([await drawing.locator("a[data-node]").count(), await drawing.locator("g[data-link]").count()]).toEqual([items!, links!]);
  // Without color: the kinds are named in words, and their outlines and lines differ.
  const said = await drawing.textContent();
  for (const words of ["Thesis", "Claim", "Rival reading", "Objection", "Note", "Construct", "Relation: attacks", "contradicts", "? unverified"]) expect(said).toContain(words);
  const boxes = (id: string) => drawing.locator(`a[data-node="${id}"] .stemma-map-box`);
  expect(await boxes("clm-thesis00000001").count()).toBe(2);
  expect(await boxes("clm-rival000000001").getAttribute("stroke-dasharray")).toBe("9 5");
  expect(await boxes("clm-main0000000001").getAttribute("stroke-dasharray")).toBeNull();
  expect(await boxes("con-invented00001").evaluate((e) => e.tagName)).toBe("polygon");
  const against = drawing.locator('g[data-link="att-against0000001"] path');
  expect([await against.getAttribute("marker-end"), await against.getAttribute("stroke-dasharray")]).toEqual(["url(#stemma-end-bar)", "2 4"]);
  // There is nothing to change.
  expect(await page.locator("main input, main textarea, main [contenteditable]").count()).toBe(0);
  await accessible(page);
  await page.getByRole("button", { name: "Zoom in" }).click();
  expect(Number(await drawing.getAttribute("width"))).toBeGreaterThan(Number((await drawing.getAttribute("viewBox"))!.split(" ")[2]));

  await page.getByRole("button", { name: "List", exact: true }).click();
  const list = page.getByTestId("stemma-map-list");
  expect([await list.locator("li[data-item]").count(), await list.locator("li[data-link]").count()]).toEqual([items!, links!]);
  const words = await list.innerText();
  for (const part of ["Rival readings and objections", "contradicts", "unverified: no review is recorded for it; support is not judged for this stance", "<script>window.__ran=1</script>"]) {
    expect(words).toContain(part);
  }
  // The hidden character in the hostile text is shown as its code point.
  expect(words).toContain("U+202E");
  await accessible(page);

  await page.getByRole("combobox", { name: /Scope/ }).selectOption(`chapter:${ONE}`);
  await heading(page, /^Argument map: chapter/).waitFor();
  expect(await page.locator('li[data-item="clm-elsewhere00001"]').count()).toBe(0);
  expect((await counts(page))[0]).toBeLessThan(items!);
  await page.getByRole("button", { name: "Map", exact: true }).click();

  // By keyboard: from the drawing to the record, and back to the same scope.
  const box = page.locator('svg.stemma-map a[data-node="clm-rival000000001"]');
  await box.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("main").getByRole("heading", { level: 1, name: "Invented clm-rival000000001" }).waitFor();
  await page.goBack();
  await heading(page, /^Argument map: chapter/).waitFor();

  await page.getByRole("button", { name: "List", exact: true }).click();
  await page.getByRole("link", { name: "Map the branch of Invented clm-premise0000001" }).first().click();
  await heading(page, /^Argument map: the branch of Invented clm-premise0000001/).waitFor();
}

async function placesMapWorks(page: Page) {
  await nav(page, "Places").click();
  await heading(page, "Places").waitFor();
  const main = page.getByRole("main");
  expect(await main.innerText()).toContain("There is no background map");
  expect(await main.innerText()).toContain("show a public location beside a restricted one");
  const drawing = page.locator("svg.stemma-map-places");
  expect(await drawing.locator("a[data-mark]").count()).toBe(3);
  // A circle only for the one stated distance; the released area is hatched and says so.
  expect(await drawing.locator("ellipse").count()).toBe(1);
  const hidden = drawing.locator('a[data-mark="loc-area0000000001"]');
  expect(await hidden.locator("polygon").getAttribute("fill")).toBe("url(#stemma-hatch)");
  expect(await hidden.textContent()).toContain("Restricted: broad area");
  expect(await hidden.locator("circle, ellipse").count()).toBe(0);
  for (const name of ["loc-hidden00000001", "loc-excess00000001", "loc-broken00000001", "loc-noarea00000001", "loc-untraced000001"]) {
    expect(await drawing.locator(`[data-mark="${name}"]`).count()).toBe(0);
  }
  const notDrawn = await page.getByRole("region", { name: "Not drawn" }).innerText();
  for (const part of ["Restricted: not shown", "because no broad area is recorded", "untraced", "no position is recorded", "no location is recorded"]) expect(notDrawn).toContain(part);
  await accessible(page);

  const where = () => drawing.locator('a[data-mark="loc-one00000000001"] circle').getAttribute("cx");
  const before = await where();
  await page.getByRole("button", { name: "Move east" }).click();
  // What has left the view is out of the drawing and of the keyboard's way, and is said to be.
  expect(await main.innerText()).toContain("lie outside this view");
  await page.getByRole("button", { name: "Zoom out" }).click();
  expect(Number(await where())).not.toBe(Number(before));
  await page.getByRole("button", { name: "Fit", exact: true }).click();
  expect(await where()).toBe(before);

  await drawing.locator('a[data-mark="loc-one00000000001"]').focus();
  await page.keyboard.press("Enter");
  const chosen = page.getByRole("region", { name: "Chosen place" });
  await chosen.waitFor();
  const told = await chosen.innerText();
  for (const part of ["The Invented Shelter", "they differ", "An invented book", "longitude 11.5, latitude 22.5", "Stated uncertainty 10000 m", "Uncertainty distance not stated", "Restricted: broad area.", "untraced", "unverified"]) {
    expect(told).toContain(part);
  }
  await chosen.getByRole("link", { name: "Open the place’s record" }).click();
  await page.getByRole("main").getByRole("heading", { level: 1, name: "The Invented Shelter" }).waitFor();
  await page.goBack();
  await chosen.waitFor();

  await page.getByRole("button", { name: "List", exact: true }).click();
  const list = await page.getByTestId("stemma-map-list").innerText();
  expect(list.match(/Location [A-Z], according to/g)!.length).toBe(3);
  await accessible(page);
}

describe.skipIf(!browser)("US-095 and US-096 the maps drawn", () => {
  test("in the offline page, with the network off: both maps, with the same in words, and nothing requested or run", async () => {
    const { page, seen } = await offline(offlineFile(RECORDS));
    await argumentMapWorks(page);
    await inert(page);
    await placesMapWorks(page);
    await inert(page);
    expect(seen).toEqual(quiet);
    await page.context().close();
  }, 120_000);

  test("in the served page, reading only from its own server", async () => {
    const dir = writeProject(temporary(), RECORDS);
    const { run, info } = await unused(dir);
    const { context, page, seen } = await watched();
    const bodies: string[] = [];
    page.on("response", (response) => void response.text().then((text) => bodies.push(text), () => {}));
    try {
      await page.goto(pathToFileURL(info.launch_file).href);
      await opening(page).waitFor();
      await argumentMapWorks(page);
      await inert(page);
      await placesMapWorks(page);
      await inert(page);
      expect(seen.requests.filter((r) => !r.includes(info.address) && !/ (file|data|blob):/.test(r))).toEqual([]);
      expect(seen.requests.some((r) => r.endsWith("/api/maps"))).toBe(true);
      expect(bodies.some((b) => b.includes("The Invented Shelter"))).toBe(true);
      expect(bodies.some((b) => b.includes(SECRET))).toBe(false);
      expect([seen.errors, seen.dialogs]).toEqual([[], []]);
    } finally {
      await context.close();
      await run.stop();
    }
  }, 120_000);

  test("a large map draws a part, says so, and lists all of it a page at a time; a narrow screen opens on the list", async () => {
    const path = offlineFile(LARGE);
    const { page, seen } = await offline(path);
    await nav(page, "Argument map").click();
    const partial = page.getByTestId("stemma-map-partial");
    expect(await partial.innerText()).toContain("This drawing is partial: 120 of");
    expect(await page.locator("svg.stemma-map a[data-node]").count()).toBe(120);
    await page.getByRole("button", { name: "List", exact: true }).click();
    const [items] = await counts(page);
    expect(await page.locator("li[data-item]").count()).toBe(100);
    for (let left = items! - 100; left > 0; left -= 100) await page.getByRole("button", { name: /^Show \d+ more$/ }).click();
    expect(await page.locator("li[data-item]").count()).toBe(items!);

    await nav(page, "Places").click();
    await page.getByRole("button", { name: "Map", exact: true }).click();
    expect(await partial.innerText()).toContain("300 of 333 locations are drawn");
    expect(await page.locator("a[data-mark]").count()).toBeLessThanOrEqual(300);
    expect(seen).toEqual(quiet);
    await page.context().close();

    const small = await offline(path, { width: 375, height: 812 });
    for (const [view, name] of [["Argument map", /^Argument map/], ["Places", "Places"]] as const) {
      await nav(small.page, view).click();
      await heading(small.page, name).waitFor();
      expect(await small.page.getByRole("button", { name: "List", exact: true }).getAttribute("aria-pressed")).toBe("true");
      expect((await heading(small.page, name).boundingBox())!.y).toBeLessThan(812);
      expect(await small.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    }
    await small.page.getByRole("button", { name: "Map", exact: true }).click();
    expect(await small.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    expect(small.seen).toEqual(quiet);
    await small.page.context().close();
  }, 120_000);
});
