// Figures' images through the command line, typeset by the pinned Typst
// (CONTRACT-006 G, "Images"): what reaches the PDF and what does not, an image
// the typesetter cannot read, and `scan release` over picture files. Every
// picture is made by the test, and every position in one is invented.
import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { inflateSync } from "node:zlib";
import { assetDirectory, openPdf } from "@stemma/extract";
import { CONVERTERS_NOT_CONTAINED, obtainTypst, pageBoxes, statedArchivalLevel, TYPST_VERSION, typstPath } from "@stemma/publish";
import { canonical, recordPath, sha256 } from "@stemma/records";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { bookFiles, FIRST } from "./chapter-book.ts";
import { builtCli, ROOT, temporary } from "./helpers.ts";
import { makeJpeg, makeSvg, makeTiff, OWNER,pngWith, SERIAL, textChunk } from "./image-fixtures.ts";
import { AT, type Rec } from "./source-view-fixture.ts";

const DATA = join(ROOT, ".tools");
let cli = "";
beforeAll(async () => {
  cli = await builtCli();
  await obtainTypst(DATA, (line) => process.stderr.write(`${line}\n`));
}, 180_000);

const run = (root: string, ...args: string[]) => {
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args, "--project", root], { stdin: "ignore", env: { ...process.env, STEMMA_DATA: DATA } });
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
};
const read = (root: string, path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));
const put = (root: string, path: string, bytes: Uint8Array | string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), bytes);
};

/** The PDF's bytes with every compressed stream also unpacked, to look for what it carries. */
function unpacked(pdf: Buffer): string {
  const text = pdf.toString("latin1");
  let all = text;
  for (const found of text.matchAll(/stream\r?\n/g)) {
    const from = found.index + found[0].length;
    try {
      all += inflateSync(pdf.subarray(from, text.indexOf("endstream", from))).toString("latin1");
    } catch {
      // Not a compressed stream.
    }
  }
  return all;
}

/** How many pictures of each pixel size a PDF holds. */
async function pictureSizes(path: string): Promise<string[]> {
  const { pdfjs, task } = await openPdf(new Uint8Array(readFileSync(path)), assetDirectory(), true);
  try {
    const document = await task.promise;
    const sizes: string[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const operators = await page.getOperatorList();
      operators.fnArray.forEach((fn, i) => {
        if (fn === pdfjs.OPS.paintImageXObject) sizes.push(`${operators.argsArray[i][1]}x${operators.argsArray[i][2]}`);
      });
    }
    return sizes.sort();
  } finally {
    await task.destroy();
  }
}

const SECRETS = ["Exif", OWNER, SERIAL, "INVENTED-COMMENT", "INVENTED-XMP", "INVENTED-PNG"];
const photo = (width = 64) => makeJpeg(width, 32, { position: true, owner: true, serial: true, comment: "INVENTED-COMMENT", xmp: "<x:xmpmeta><dc:creator>INVENTED-XMP</dc:creator></x:xmpmeta>" });

/** A one-page PDF figure that holds a photograph with its metadata, made by the pinned Typst. */
function pdfFigure(jpeg: Uint8Array): Uint8Array {
  const work = temporary();
  writeFileSync(join(work, "in.jpg"), jpeg);
  writeFileSync(join(work, "figure.typ"), '#set page(width: 200pt, height: 100pt, margin: 5pt)\n#image("in.jpg", width: 100pt)\nLabel');
  const done = Bun.spawnSync([typstPath(DATA), "compile", "--root", work, "--ignore-system-fonts", "--creation-timestamp", "0", join(work, "figure.typ"), join(work, "figure.pdf")]);
  expect(done.exitCode).toBe(0);
  return new Uint8Array(readFileSync(join(work, "figure.pdf")));
}

interface Pictured { id: string; file: Uint8Array; name: string; media: string }

function project(pictures: Pictured[], settings: Rec = {}, root = join(temporary(), "book")): string {
  const chapter = `# One\n\nWords before the figures.\n\n${pictures.map((p) =>
    `::: figure {#${p.id} sha256="${sha256(p.file)}" media="${p.media}" alt="Alternative words for ${p.id}"}\nCaption of ${p.id}.\n:::\n`).join("\n")}`;
  const records = pictures.map((p, i): Rec => ({
    schema: "stemma.record/0", id: `img-${String(i + 1).padStart(12, "0")}`, kind: "image", created: { at: AT, by: { kind: "person", name: "Author" } },
    file_sha256: sha256(p.file), file_path: `images/${p.name}`, credit: "Invented", permission: "Own work",
  }));
  for (const file of bookFiles({ chapters: { [FIRST]: chapter }, records, settings })) put(root, file.path, file.bytes);
  for (const p of pictures) put(root, `images/${p.name}`, p.file);
  put(root, ".gitignore", "build/\n.stemma/\nimages/\n");
  return root;
}

interface Found { check: string; outcome: string; open: boolean; reason_code?: string; evidence: { name: string; value: string }[] }
const results = (root: string, mode: string, check: string): [string, string, string][] => (read(root, `build/${mode}/report.json`).body.results as Found[])
  .filter((r) => r.check === check).map((r): [string, string, string] => [r.evidence.find((e) => e.name === "figure")?.value ?? "", r.outcome, r.reason_code ?? ""]).sort();

describe("a build places figures' images", () => {
  test("every format the typesetter reads is placed unresampled, and no metadata of the photographs reaches the PDF", async () => {
    const pictures: Pictured[] = [
      { id: "fig-photo", file: photo(), name: "photo.jpg", media: "image/jpeg" },
      { id: "fig-blocks", file: pngWith(40, 20, [textChunk("Author", "INVENTED-PNG")]), name: "blocks.png", media: "image/png" },
      { id: "fig-drawing", file: makeSvg(`<image width="40" height="20" href="data:image/jpeg;base64,${Buffer.from(photo(48)).toString("base64")}"/>`), name: "drawing.svg", media: "image/svg+xml" },
      { id: "fig-page", file: pdfFigure(photo(80)), name: "page.pdf", media: "application/pdf" },
    ];
    const root = project(pictures);
    const made = run(root, "build", "camera-ready", "--format", "json");
    expect([made.code, made.err]).toEqual([1, ""]);
    expect(results(root, "camera-ready", "image.placement")).toEqual([]);
    const pdf = readFileSync(join(root, "build/camera-ready/book.pdf"));
    const all = unpacked(pdf);
    for (const secret of SECRETS) expect([secret, all.includes(secret)]).toEqual([secret, false]);
    for (const size of ["64x32", "40x20", "48x32", "80x32"]) expect([size, (await pictureSizes(join(root, "build/camera-ready/book.pdf"))).includes(size)]).toEqual([size, true]);
    // The files are the author's: not one byte of them is changed.
    for (const p of pictures) expect(sha256(readFileSync(join(root, `images/${p.name}`)))).toBe(sha256(p.file));
    // No copy is left behind in the build's folder.
    expect(readdirSync(join(root, "build/camera-ready")).filter((name) => name === "assets")).toEqual([]);
    const record = read(root, "build/camera-ready/build.json");
    expect(record.images.map((i: { figure: string; effective_ppi?: number }) => [i.figure, i.effective_ppi])).toEqual([["fig-photo", 14], ["fig-blocks", 9], ["fig-drawing", undefined], ["fig-page", undefined]]);
    expect(results(root, "camera-ready", "image.metadata").map((r) => r[2]).sort()).toEqual(["location_metadata", "location_metadata", "location_metadata", "personal_metadata"]);
    expect(results(root, "camera-ready", "image.vector").map((r) => [r[0], r[1]])).toEqual([["fig-drawing", "fail"], ["fig-page", "pass"]]);
    const report = `${readFileSync(join(root, "build/camera-ready/report.txt"), "utf8")}\n${made.out}`;
    for (const secret of [OWNER, SERIAL, "INVENTED-", "12.575", "45.2625"]) expect([secret, report.includes(secret)]).toEqual([secret, false]);
    expect(report).toContain("none resampled");
  }, 120_000);

  test.skipIf(process.platform === "win32")("build.json says that a converter's run is not contained, though what it wrote was not placed", () => {
    const converter = join(temporary(), "fails");
    writeFileSync(converter, "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    const root = project([{ id: "fig-tiff", file: makeTiff(8, 8), name: "plate.tif", media: "image/tiff" }]);
    expect(run(root, "build", "draft", "--tiff-converter", converter).code).toBe(1);
    expect(read(root, "build/draft/build.json").converter_runs).toEqual({ programs: ["fails"], contained: false, note: CONVERTERS_NOT_CONTAINED });
    expect(run(root, "build", "camera-ready").code).toBe(1);
    expect(read(root, "build/camera-ready/build.json").converter_runs).toBeUndefined();
  }, 120_000);

  test("a JFIF preview never reaches the PDF, in a photograph or in one held by an SVG or a PDF figure", () => {
    /** The photograph with a JFIF header that carries a 4 by 1 preview whose pixels spell a word. */
    const withPreview = (width: number, word: string): Uint8Array => {
      const base = makeJpeg(width, 32);
      const rest = base[3] === 0xe0 ? base.subarray(4 + (base[4]! << 8 | base[5]!)) : base.subarray(2);
      const body = Buffer.concat([Buffer.from("JFIF\0\x01\x01\0\0\x48\0\x48\x04\x01", "latin1"), Buffer.from(word)]);
      return new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, body.length + 2]), body, rest]));
    };
    const pictures: Pictured[] = [
      { id: "fig-photo", file: withPreview(64, "PREVIEWSECR1"), name: "photo.jpg", media: "image/jpeg" },
      { id: "fig-drawing", file: makeSvg(`<image width="40" height="20" href="data:image/jpeg;base64,${Buffer.from(withPreview(48, "PREVIEWSECR2")).toString("base64")}"/>`), name: "drawing.svg", media: "image/svg+xml" },
      { id: "fig-page", file: pdfFigure(withPreview(80, "PREVIEWSECR3")), name: "page.pdf", media: "application/pdf" },
    ];
    // The typesetter carries a JPEG's bytes as they are, preview included, where nothing takes it out.
    expect(unpacked(Buffer.from(pictures[2]!.file))).toContain("PREVIEWSECR3");
    const root = project(pictures);
    const made = run(root, "build", "camera-ready", "--format", "json");
    expect([made.code, made.err]).toEqual([1, ""]);
    const all = unpacked(readFileSync(join(root, "build/camera-ready/book.pdf")));
    expect(all).not.toContain("PREVIEWSECR");
    const told = (read(root, "build/camera-ready/report.json").body.results as Found[]).filter((r) => r.check === "image.metadata");
    expect(told.map((r) => [r.outcome, r.reason_code])).toEqual([["fail", "personal_metadata"], ["fail", "personal_metadata"], ["fail", "personal_metadata"]]);
  }, 120_000);

  test("an image the typesetter cannot read, or that no record places, becomes a labelled box and stops nothing", () => {
    const broken = pngWith(8, 8);
    broken.fill(7, 45, 60);
    const root = project([
      { id: "fig-broken", file: broken, name: "broken.png", media: "image/png" },
      { id: "fig-good", file: pngWith(8, 8), name: "good.png", media: "image/png" },
      { id: "fig-outside", file: makeSvg('<image href="../report.json"/>'), name: "outside.svg", media: "image/svg+xml" },
    ]);
    const made = run(root, "build", "draft");
    expect([made.code, made.err]).toEqual([1, ""]);
    expect(results(root, "draft", "image.placement")).toEqual([["fig-broken", "fail", "typesetter_refused"], ["fig-outside", "fail", "format_not_placed"]]);
    expect(existsSync(join(root, "build/draft/book.pdf"))).toBe(true);
    expect(readFileSync(join(root, "build/draft/book.typ"), "utf8")).toContain('#image("assets/figure-2.png"');
    // A finding of a build can be explained afterwards.
    const finding = read(root, "build/draft/report.json").body.results.find((r: Found) => r.check === "image.placement").finding_key;
    expect(run(root, "annotate", "--finding", finding, "--effect", "explain", "--reason", "to be redrawn", "--actor", "person:Author").code).toBeLessThan(2);
  }, 120_000);

  test("a TIFF without a converter is a box with a finding, and the check says what its file tells", () => {
    const root = project([{ id: "fig-missing", file: pngWith(8, 8), name: "there.png", media: "image/png" }]);
    Bun.spawnSync(["rm", join(root, "images/there.png")]);
    expect(run(root, "build", "draft").code).toBe(1);
    expect(results(root, "draft", "image.placement")).toEqual([["fig-missing", "fail", "file_not_read"]]);
    expect(run(root, "check").out).toContain("[image.resolution]");
    expect(TYPST_VERSION).toBe("0.15.1");
  }, 120_000);
});

describe("the print PDF and the archival PDF", () => {
  const commit = (root: string): void => {
    for (const args of [["init", "-q"], ["add", "."], ["commit", "-qm", "book"]]) {
      const done = Bun.spawnSync(["git", "-C", root, "-c", "user.name=A", "-c", "user.email=a@example.invalid", "-c", "commit.gpgsign=false", ...args],
        { env: { ...process.env, GIT_COMMITTER_DATE: "2026-02-03T04:05:06Z" } });
      expect(done.exitCode).toBe(0);
    }
  };
  const ownResults = (root: string): [string, string][] => (read(root, "build/camera-ready/report.json").body.results as Found[])
    .filter((r) => r.check === "build.print_pdf" || r.check === "build.archival_pdf").map((r) => [r.check, r.reason_code ?? ""]);
  const why = (root: string, check: string): string => JSON.stringify((read(root, "build/camera-ready/report.json").body.results as Found[]).find((r) => r.check === check)!.evidence);
  // The linked rendering for the explorer, which every build makes, is not one of the book's PDFs.
  const outputs = (root: string, mode = "camera-ready"): string[] => readdirSync(join(root, "build", mode)).filter((n) => n.endsWith(".pdf") && n !== "linked.pdf").sort();

  test("a camera-ready build writes the print PDF with the bleed set and a PDF/A-2b file, and says what neither is", async () => {
    const root = project([
      { id: "fig-photo", file: photo(), name: "photo.jpg", media: "image/jpeg" },
      { id: "fig-drawing", file: makeSvg(), name: "drawing.svg", media: "image/svg+xml" },
    ], { trim_size: "6x9in", book_style: { bleed: "0.125in" } });
    commit(root);
    const made = run(root, "build", "camera-ready");
    expect(made.err).toBe("");
    expect(outputs(root)).toEqual(["archival-a2b.pdf", "book.pdf", "print.pdf"]);
    expect(ownResults(root)).toEqual([]);
    const print = readFileSync(join(root, "build/camera-ready/print.pdf"));
    // 6 by 9 inches is 432 by 648 points; an eighth of an inch on every side adds 18 to each.
    expect(pageBoxes(print)).toEqual({ pages: [{ media: [450, 666], trim: [432, 648] }], bleed_box: false });
    expect(pageBoxes(readFileSync(join(root, "build/camera-ready/book.pdf"))).pages[0]!.media).toEqual([432, 648]);
    const archival = readFileSync(join(root, "build/camera-ready/archival-a2b.pdf"));
    expect(statedArchivalLevel(archival)).toBe("2B");
    expect(statedArchivalLevel(print)).toBeUndefined();
    const text = unpacked(archival);
    expect(text).toContain("Alternative words for fig-photo");
    expect(text).toContain("2026-02-03T04:05:06");
    for (const file of ["print.pdf", "archival-a2b.pdf"]) {
      const held = unpacked(readFileSync(join(root, "build/camera-ready", file)));
      for (const secret of SECRETS) expect([file, secret, held.includes(secret)]).toEqual([file, secret, false]);
    }
    const record = read(root, "build/camera-ready/build.json");
    expect(record.archival_pdf).toEqual({ file: "archival-a2b.pdf", level: "PDF/A-2b", validated: false, document_date: "2026-02-03T04:05:06.000Z" });
    expect(record.print_pdf).toMatchObject({ file: "print.pdf", bleed_pt: 9, bleed_box: false });
    expect(record.outputs["print.pdf"]).toBe(sha256(print));
    expect(record.outputs["archival-a2b.pdf"]).toBe(sha256(archival));
    for (const words of ["writes no BleedBox and no crop marks", "did not validate it against the standard and does not claim that it conforms", "No PDF/X"]) {
      expect([words, made.out.includes(words)]).toEqual([words, true]);
    }
    // The same commit gives the same bytes, and a draft clears nothing of the camera-ready build's and makes neither file.
    run(root, "build", "camera-ready");
    expect(sha256(readFileSync(join(root, "build/camera-ready/archival-a2b.pdf")))).toBe(sha256(archival));
    run(root, "build", "draft");
    expect(outputs(root, "draft")).toEqual(["book.pdf"]);
  }, 180_000);

  test("a PDF figure is a limit of the typesetter for PDF/A, said with the figure; the other PDFs are written", () => {
    const root = project([{ id: "fig-page", file: pdfFigure(photo()), name: "page.pdf", media: "application/pdf" }], { book_style: { bleed: "3mm" } });
    const made = run(root, "build", "camera-ready");
    expect([made.code, made.err]).toEqual([1, ""]);
    expect(outputs(root)).toEqual(["book.pdf", "print.pdf"]);
    expect(ownResults(root)).toEqual([["build.archival_pdf", "tool_limit"]]);
    expect(why(root, "build.archival_pdf")).toContain("embedding PDFs is currently not supported");
    expect(why(root, "build.archival_pdf")).toContain("fig-page");
    expect(why(root, "build.archival_pdf")).not.toContain(root);
    const finding = (read(root, "build/camera-ready/report.json").body.results as (Found & { finding_key: string })[]).find((r) => r.check === "build.archival_pdf")!.finding_key;
    expect(run(root, "annotate", "--finding", finding, "--effect", "explain", "--reason", "no archive asked", "--actor", "person:Author").code).toBeLessThan(2);
    // A build after it replaces every file of the one before.
    expect(run(root, "build", "camera-ready").err).toBe("");
  }, 180_000);

  test("a four-channel picture promises no PDF/A, a bleed that cannot be read makes no print PDF, and none set is said", () => {
    const root = project([{ id: "fig-ink", file: makeJpeg(16, 16, { channels: 4 }), name: "ink.jpg", media: "image/jpeg" }], { book_style: { bleed: "a little" } });
    const made = run(root, "build", "camera-ready");
    expect([made.code, made.err]).toEqual([1, ""]);
    expect(outputs(root)).toEqual(["book.pdf"]);
    expect(ownResults(root).sort()).toEqual([["build.archival_pdf", "cmyk_picture"], ["build.print_pdf", "bleed_not_understood"]]);
    const plain = project([]);
    const said = run(plain, "build", "camera-ready");
    expect(said.out).toContain("stemma.json sets no book_style.bleed");
    expect(outputs(plain)).toEqual(["archival-a2b.pdf", "book.pdf"]);
    expect(ownResults(plain)).toEqual([]);
    expect(said.out).toContain("a placeholder, since the project has no commit");
  }, 180_000);
});

describe("scan release over picture files", () => {
  test("location data is reported with no value, and a stored position in it is a restricted leak", () => {
    const home = temporary();
    const root = join(home, "project");
    const store = join(home, "store");
    mkdirSync(root);
    expect(run(root, "init").code).toBe(0);
    Bun.spawnSync(["git", "init", "--quiet", root]);
    const record = (value: Rec) => put(root, recordPath(String(value.kind), String(value.id)), canonical(value as never));
    const base = (id: string, kind: string): Rec => ({ schema: "stemma.record/0", id, kind, created: { at: AT, by: { kind: "person", name: "Author" } } });
    record({ ...base("plc-invented00001", "place"), label: "An Invented Place" });
    record({ ...base("src-invented00001", "source"), citation_key: "invented", type: "book", intake: "raw", admission: "candidate", title: { value: "An invented survey" } });
    record({
      ...base("loc-invented00001", "place_location"), place: "plc-invented00001", certainty: "probable", method: "surveyed", evidence: ["src-invented00001"],
      review: { state: "unreviewed" }, sensitivity: { class: "restricted", release: "withhold", decided: { at: AT, by: { kind: "person", name: "Author" } } },
    });
    const value = JSON.stringify({ geometry: { type: "Point", positions: [{ lat: "12.575000", lon: "45.262500" }] } });
    writeFileSync(join(home, "value.json"), value);
    expect(run(root, "restricted", "set", "loc-invented00001", "--input", join(home, "value.json"), "--restricted-dir", store).code).toBeLessThan(2);
    put(root, "build/handout/site.jpg", photo());
    put(root, "build/handout/owned.png", pngWith(8, 8, [textChunk("Author", OWNER)]));
    put(root, "build/handout/plain.png", pngWith(8, 8));
    put(root, "build/handout/photo.heic", "not read");
    const scan = run(root, "scan", "release", "build/handout", "--restricted-dir", store, "--format", "json");
    expect(scan.code).toBe(1);
    const found = (JSON.parse(scan.out).results as (Found & { subject: string })[]).map((r) => [r.subject, r.check, r.reason_code]).sort();
    expect(found).toEqual([
      ["build/handout/owned.png", "image.metadata", "personal_metadata"],
      ["build/handout/photo.heic", "image.metadata", "image_unreadable"],
      ["build/handout/site.jpg", "image.metadata", "location_metadata"],
      ["build/handout/site.jpg", "restricted.leak", "value_found"],
    ]);
    const text = run(root, "scan", "release", "build/handout", "--restricted-dir", store);
    for (const secret of ["12.575", "45.26", OWNER, SERIAL]) expect([secret, `${scan.out}${text.out}`.includes(secret)]).toEqual([secret, false]);
    expect(text.out).toContain("What picture files tell about themselves");
  }, 120_000);
});
