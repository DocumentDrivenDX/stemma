// `build reviewer` through the command line with the pinned Typst, and the
// package's page in a browser with the network off, from a comment to its
// import (FR-46, FR-79; US-067, US-069, US-104). All text and every place is
// invented.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";
import { type Browser, chromium } from "@playwright/test";
import { obtainTypst } from "@stemma/publish";
import { canonical, recordPath, sha256 } from "@stemma/records";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { bookFiles, FIRST } from "./chapter-book.ts";
import { builtCli, ROOT, temporary } from "./helpers.ts";
import { rawPdf, stream } from "./highlight-pdf.ts";
import { makeJpeg } from "./image-fixtures.ts";
import { AT, type Rec } from "./source-view-fixture.ts";

const DATA = join(ROOT, ".tools");
let cli = "";
beforeAll(async () => {
  cli = await builtCli();
  await obtainTypst(DATA, (line) => process.stderr.write(`${line}\n`));
}, 180_000);

let browser: Browser | undefined;
try {
  browser = await chromium.launch();
} catch (error) {
  if (!String(error).includes("Executable doesn't exist")) throw error;
  console.warn("SKIPPED the reviewer page's browser test: headless Chromium is not fetched (./scripts/dev.sh browsers).");
}
afterAll(async () => browser?.close());

/** Invented words an extract note holds, which the chapter then copies out at length. */
const COPIED = "Every islet of the invented atoll rests upon a rim that has grown while its floor went down";
const SECRET = { lat: "-12.34567", lon: "98.76543" };
const CLAIM = "clm-packageclaim001";
const made = (id: string, kind: string, more: Rec): Rec => ({ schema: "stemma.record/0", id, kind, created: { at: AT, by: { kind: "person", name: "Quill Placeholder" } }, ...more });
const unreviewed = { review: { state: "unreviewed" } };

/**
 * A one-page PDF figure that holds a photograph with an invented GPS position,
 * compressed a second time, so that a build cannot take the position out.
 */
function pictureHolding(): Uint8Array {
  const photo = Buffer.from(deflateSync(makeJpeg(64, 32, { position: true }))).toString("latin1");
  return rawPdf({
    content: "q 64 0 0 32 40 700 cm /Im Do Q",
    resources: "/XObject << /Im 6 0 R >>",
    objects: [stream("/Type /XObject /Subtype /Image /Width 64 /Height 32 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter [/FlateDecode /DCTDecode]", photo)],
  });
}

function project(figure?: Uint8Array): string {
  const root = join(temporary(), "book");
  const chapter = [
    "# The Rim",
    "",
    `As one visitor put it, ${COPIED.toLowerCase()}, and so it stands[@volume1850 page="2" id="cit-onepage00001"].`,
    "",
    `The hut stands at ${SECRET.lat}, ${SECRET.lon} by the shore.`,
    "",
    ...(figure ? [`::: figure {#fig-site sha256="${sha256(figure)}" media="application/pdf" alt="An invented plate"}`, "A plate.", ":::", ""] : []),
  ].join("\n");
  const records: Rec[] = [
    made("nte-packagenote001", "note", { type: "extract", source: "src-volume000001", passages: ["psg-onepage00001"], body: COPIED, ...unreviewed }),
    made(CLAIM, "claim", { text: "The invented rim grew as its floor sank.", role: "claim", chapters: [FIRST], reason: `The note says ${COPIED}.`, confidence: "medium", ...unreviewed }),
    made("att-packageattest1", "attestation", { claim: CLAIM, evidence: "nte-packagenote001", stance: "supports", basis: "It says so.", ...unreviewed }),
    made("aia-packageactivit", "ai_activity", { mode: "drafting", model: "invented-model", chapter: FIRST, records: [CLAIM], summary: "SECRETSUMMARY of what was drafted", performed: { at: AT, by: { kind: "model", name: "invented-model" } } }),
    made("plc-packageplace01", "place", { label: "A hut", feature_type: "hut", ...unreviewed }),
    made("loc-packagesite001", "place_location", { place: "plc-packageplace01", sensitivity: { class: "restricted", release: "withhold" }, geometry: { type: "Point", positions: [SECRET] }, certainty: "certain", method: "surveyed", evidence: ["nte-packagenote001"], ...unreviewed }),
    ...(figure ? [made("img-packageplate1", "image", { file_sha256: sha256(figure), file_path: "images/plate.pdf", credit: "Invented", permission: "Own work" })] : []),
  ];
  if (figure) {
    mkdirSync(join(root, "images"), { recursive: true });
    writeFileSync(join(root, "images/plate.pdf"), figure);
  }
  for (const file of bookFiles({ chapters: { [FIRST]: chapter } })) {
    mkdirSync(dirname(join(root, file.path)), { recursive: true });
    writeFileSync(join(root, file.path), file.bytes);
  }
  for (const record of records) {
    const path = join(root, recordPath(String(record.kind), String(record.id)));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, canonical(record));
  }
  writeFileSync(join(root, ".gitignore"), "build/\n.stemma/\n");
  const git = (...args: string[]) => spawnSync("git", ["-C", root, "-c", "user.name=A", "-c", "user.email=a@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "book");
  return root;
}

const run = (root: string, ...args: string[]) => {
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args, "--project", root], { stdin: "ignore", env: { ...process.env, STEMMA_DATA: DATA } });
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
};
const read = (root: string, path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));
const PACKAGE = "build/reviewer/package";

describe("build reviewer", () => {
  let root = "";
  let said = { code: 0, out: "", err: "" };
  beforeAll(() => {
    root = project();
    said = run(root, "build", "reviewer");
  }, 180_000);

  test("US-067: the package is written with open findings, and holds the four items and no source file", () => {
    expect([said.code, said.err]).toEqual([1, ""]);
    expect(readdirSync(join(root, "build/reviewer")).sort()).toEqual(["book.typ", "build.json", "package", "report.json", "report.txt"]);
    expect(readdirSync(join(root, PACKAGE)).sort()).toEqual([
      "README.txt", "arras-static.json", "book.pdf", "disclosure.json", "disclosure.txt", "explorer.html", "report.json", "report.txt",
      "stemma.export.json", "stemma.graph.json", "stemma.package.json", "stemma.states.json", "stemma.umf.json",
    ]);
    const manifest = read(root, `${PACKAGE}/stemma.package.json`);
    expect(manifest).toMatchObject({ schema: "stemma.reviewer-package/0", audience: "reviewer", source_files: "none", label: "open_findings" });
    for (const [name, digest] of Object.entries(manifest.files)) expect({ name, digest: sha256(readFileSync(join(root, PACKAGE, name))) }).toEqual({ name, digest: String(digest) });
    expect(read(root, "build/reviewer/build.json")).toMatchObject({ schema: "stemma.build-record/0", mode: "reviewer", label: "open_findings" });
  });

  test("no part Stemma writes holds the source text, the coordinate, a name, a local path or the AI record's words", () => {
    for (const name of readdirSync(join(root, PACKAGE)).filter((n) => n !== "book.pdf")) {
      const text = readFileSync(join(root, PACKAGE, name), "utf8");
      // The page carries Stemma's own code and styles; its data elements are what hold the project's words.
      for (const secret of ["rests upon a rim", "RESTS UPON A RIM", SECRET.lat, SECRET.lon, "Quill Placeholder", "SECRETSUMMARY", "nothing more is known", root, ROOT]) {
        expect({ name, secret, found: text.includes(secret) }).toEqual({ name, secret, found: false });
      }
    }
    expect(readFileSync(join(root, PACKAGE, "stemma.graph.json"), "utf8")).toContain("The invented rim grew as its floor sank.");
    expect(readFileSync(join(root, PACKAGE, "disclosure.txt"), "utf8")).toContain("invented-model");
  });

  test("US-067-AC3, AC7: the copy and the coordinate in the PDF are findings; the package says it can disclose, not where", () => {
    expect(said.out).toContain("WARNINGS. The package was written");
    const authors = read(root, "build/reviewer/report.json").body.results as { check: string; open: boolean; subject: string; reason_code?: string; evidence: { name: string; value: string }[] }[];
    const leak = authors.filter((r) => r.check === "package.leak" && r.reason_code === "source_text_in_part");
    expect(leak.length).toBeGreaterThan(0);
    expect(leak[0]!.evidence.find((e) => e.name === "positions")!.value).toContain("PDF page");
    expect(authors.some((r) => r.check === "restricted.leak" && r.subject === "book.pdf" && r.open)).toBe(true);
    expect(authors.filter((r) => r.reason_code === "left_in_generated_part")).toEqual([]);
    const packaged = read(root, `${PACKAGE}/report.json`).body;
    expect(packaged.label).toBe("open_findings");
    expect(packaged.warnings.join(" ")).toContain("can disclose the position of a restricted site");
    expect(packaged.results.filter((r: { check: string }) => r.check === "restricted.leak" || r.check === "coordinate.stray")).toEqual([]);
    expect(packaged.withheld_results.map((w: { check: string }) => w.check)).toEqual(expect.arrayContaining(["coordinate.stray", "restricted.leak"]));
    const text = readFileSync(join(root, PACKAGE, "report.txt"), "utf8");
    expect(text).toContain("A reviewer cannot rerun these checks");
    expect(text).toContain("package.leak");
    expect(text).toContain("text found: (redacted)");
  });

  test("the author may dismiss the finding of a quotation they print on purpose, and the next package says so", () => {
    const leak = (read(root, "build/reviewer/report.json").body.results as { check: string; finding_key: string; reason_code?: string }[])
      .find((r) => r.reason_code === "source_text_in_part")!;
    const noted = run(root, "annotate", "--finding", leak.finding_key, "--effect", "dismiss", "--reason", "SECRETREASON: printed on purpose", "--actor", "person:Quill Placeholder");
    expect(noted.code, noted.out + noted.err).toBe(0);
    // Automatic conversion refuses once because this fixture deliberately holds invalid legacy records.
    expect(noted.err).toContain("Automatic storage conversion did not run");
    expect(run(root, "annotate", "list").out).toContain("applies: the finding it was written on is dismissed");
    const again = run(root, "build", "reviewer");
    expect(again.err).toBe("");
    const packaged = read(root, `${PACKAGE}/report.json`).body.results.find((r: { reason_code?: string }) => r.reason_code === "source_text_in_part");
    expect(packaged.open).toBe(false);
    expect(packaged.annotations).toEqual([{ id: expect.any(String), effect: "dismiss", by: "person", reason: { redacted: true } }]);
    for (const name of ["report.json", "report.txt", "disclosure.json", "disclosure.txt", "stemma.graph.json", "explorer.html"]) {
      const text = readFileSync(join(root, PACKAGE, name), "utf8");
      expect({ name, found: /SECRETREASON|Quill Placeholder/.test(text) }).toEqual({ name, found: false });
    }
  }, 180_000);

  test.skipIf(!browser)("US-104: offline, a reviewer comments on a claim and saves one file, which the author imports", async () => {
    const page = await (await browser!.newContext({ offline: true, acceptDownloads: true })).newPage();
    const outside: string[] = [];
    const errors: string[] = [];
    page.on("request", (request) => {
      if (!/^(file|data|blob):/.test(request.url())) outside.push(request.url());
    });
    page.on("console", (message) => {
      if (message.type() === "error" || message.type() === "warning") errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${pathToFileURL(join(root, PACKAGE, "explorer.html")).href}#/explore/stemma/Claim/${CLAIM}`);
    await page.getByText("Stemma reviewer export.").waitFor();
    await page.getByText("Comment on this claim", { exact: false }).first().click();
    // What `review import` would not save is refused here, with why, and the words stay to be changed.
    await page.getByLabel("Your comment on this claim").fill("See /Users/someone/notes.txt");
    await page.getByRole("button", { name: "Add comment" }).click();
    await page.getByText("The comment cannot be added: it holds a path to a file on a computer", { exact: false }).waitFor();
    await page.getByLabel("Your comment on this claim").fill("Does the floor really sink? <b>Not markup</b>");
    await page.getByRole("button", { name: "Add comment" }).click();
    await page.getByRole("link", { name: "Your comments (1)" }).click();
    await page.getByText("Comments live only in this page", { exact: false }).first().waitFor();
    await page.getByText("<b>Not markup</b>", { exact: false }).waitFor();
    await page.getByLabel(/Your name/).fill("https://example.org/me?token=invented123");
    await page.getByRole("alert").getByText("The name cannot be used", { exact: false }).waitFor();
    await page.getByRole("button", { name: "Save comment file" }).click();
    await page.getByText("Your comments are all still here.", { exact: false }).waitFor();
    await page.getByLabel(/Your name/).fill("A Reader");
    // Delete, undo, then save.
    await page.getByRole("button", { name: `Delete comment on claim ${CLAIM}` }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save comment file" }).click()]);
    const file = join(temporary(), download.suggestedFilename());
    await download.saveAs(file);
    await page.getByText("Save requested.", { exact: false }).waitFor();
    expect(outside).toEqual([]);
    expect(errors).toEqual([]);
    expect(existsSync(file)).toBe(true);
    // The saved file is in the one form, and the command line reads it.
    const saved = readFileSync(file, "utf8");
    expect(saved).toBe(canonical(JSON.parse(saved)));
    const imported = run(root, "review", "import", file);
    expect([imported.code, imported.err]).toEqual([0, ""]);
    expect(imported.out).toContain("Imported 1 comment(s).");
    expect(imported.out).toContain("Made on earlier claim text: 0.");
    expect(imported.out).toContain("Does the floor really sink?");
    await page.context().close();
  }, 60_000);

  test("picture data that book.pdf still carries is printed with the disclosures, and the package warns of it", () => {
    // Without such a picture nothing is said of one.
    expect(said.out).not.toContain("image.metadata");
    const pictured = project(pictureHolding());
    const built = run(pictured, "build", "reviewer");
    expect([built.code, built.err]).toEqual([1, ""]);
    const first = built.out.slice(0, built.out.indexOf("Built the reviewer package"));
    expect(first).toStartWith("WARNINGS. The package was written");
    expect(first).toContain("[image.metadata]");
    for (const name of ["README.txt", "report.txt"]) {
      expect(readFileSync(join(pictured, PACKAGE, name), "utf8")).toContain("WARNING: A picture in book.pdf still holds data inside its file");
    }
    expect(read(pictured, `${PACKAGE}/stemma.package.json`).warnings.join(" ")).toContain("A picture in book.pdf still holds data");
    const carried = (read(pictured, "build/reviewer/report.json").body.results as { check: string; open: boolean; reason_code?: string; evidence: { name: string; value: string }[] }[])
      .find((r) => r.check === "image.metadata" && r.reason_code === "carried_into_pdf")!;
    expect(carried.open).toBe(true);
    expect(carried.evidence.find((e) => e.name === "metadata_found")!.value).toContain("GPS");
    for (const name of ["README.txt", "report.txt", "report.json"]) expect(readFileSync(join(pictured, PACKAGE, name), "utf8")).not.toContain("12.575");
  }, 180_000);

  test("a folder holding what no build wrote is left alone", () => {
    writeFileSync(join(root, PACKAGE, "mine.txt"), "keep\n");
    const refused = run(root, "build", "reviewer");
    expect(refused.code).toBe(5);
    expect(readFileSync(join(root, PACKAGE, "mine.txt"), "utf8")).toBe("keep\n");
  }, 60_000);
});
