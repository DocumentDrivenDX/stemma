import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync,symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  blankEmbeddedMetadata, embeddedPictureMetadata, figureImages, imageFacts, LIMITS, METADATA_KINDS, placedCopy, placedSize, renderReport, runChecks,
} from "@stemma/core";
import { bleedOf, buildBook, converterArguments, findConverter } from "@stemma/publish";
import { type Corpus, isImagePath, loadCorpus, sha256 } from "@stemma/records";
import { readAsset, readProject } from "@stemma/workspace";
import { planImages } from "../packages/cli/src/figure-images.ts";
import { bookFiles, FIRST } from "./chapter-book.ts";
import { temporary } from "./helpers.ts";
import { unpacksLarge } from "./highlight-pdf.ts";
import { exifBlock, makeEps, makeJpeg, makeSvg, makeTiff, OWNER, pngWith, POSITION, SERIAL, textChunk } from "./image-fixtures.ts";
import { makePdf } from "./pdf.ts";
import { AT, type Rec } from "./source-view-fixture.ts";

const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString("latin1");
const SECRETS = [OWNER, SERIAL, "INVENTED-COMMENT", "INVENTED-XMP", "INVENTED-TAIL"];
const photo = () => makeJpeg(64, 32, { position: true, owner: true, serial: true, orientation: 6, comment: "INVENTED-COMMENT", xmp: "<x:xmpmeta><dc:creator>INVENTED-XMP</dc:creator></x:xmpmeta>" });

describe("what is read from a file", () => {
  test("a JPEG's size as it is turned, and its metadata by kind", () => {
    const facts = imageFacts(photo())!;
    expect(facts).toMatchObject({ format: "jpeg", width: 32, height: 64, orientation: 6, channels: 1, bits: 8 });
    expect([...facts.metadata.kinds].sort()).toEqual(["gps", "person", "serial", "text"]);
    expect(facts.metadata.positions).toHaveLength(1);
    expect(facts.metadata.positions[0]![0]).toBeCloseTo(POSITION.latitude, 6);
    expect(facts.metadata.positions[0]![1]).toBeCloseTo(POSITION.longitude, 6);
  });

  test("the copy of a JPEG holds the same coded picture, keeps only its turning, and loses the rest, appended data included", () => {
    const original = new Uint8Array(Buffer.concat([photo(), Buffer.from("INVENTED-TAIL")]));
    const before = sha256(original);
    expect(imageFacts(original)!.metadata.kinds.has("appended")).toBe(true);
    const copy = placedCopy(original, imageFacts(original)!)!;
    for (const secret of SECRETS) expect([secret, text(copy).includes(secret)]).toEqual([secret, false]);
    const coded = (bytes: Uint8Array) => text(bytes).slice(text(bytes).indexOf("\xff\xda"), text(bytes).indexOf("\xff\xd9"));
    expect(coded(copy)).toBe(coded(original));
    const after = imageFacts(copy)!;
    expect(after).toMatchObject({ width: 32, height: 64, orientation: 6 });
    expect([...after.metadata.kinds]).toEqual([]);
    expect(after.metadata.positions).toEqual([]);
    expect(sha256(original)).toBe(before);
    const upright = makeJpeg(16, 16, { position: true });
    expect(text(placedCopy(upright, imageFacts(upright)!)!)).not.toContain("Exif");
  });

  test("a JFIF preview and a JFXX segment are told and left out, and the JFIF header ends at its 16th byte", () => {
    const base = makeJpeg(16, 16);
    const rest = base.subarray(2)[1] === 0xe0 ? base.subarray(4 + (base[4]! << 8 | base[5]!)) : base.subarray(2);
    const app0 = (body: Buffer) => Buffer.concat([Buffer.from([0xff, 0xe0, (body.length + 2) >> 8, (body.length + 2) & 0xff]), body]);
    const header = (x: number, y: number, pixels = "") => app0(Buffer.concat([Buffer.from("JFIF\0\x01\x02\x01\0\x48\0\x48", "latin1"), Buffer.from([x, y]), Buffer.from(pixels)]));
    const jfxx = app0(Buffer.from("JFXX\0\x10INVENTED-EXTENSION", "latin1"));
    const original = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8]), header(2, 1, "SECRET"), jfxx, rest]));
    const facts = imageFacts(original)!;
    expect([...facts.metadata.kinds]).toEqual(["thumbnail"]);
    const copy = placedCopy(original, facts)!;
    expect(text(copy)).not.toContain("SECRET");
    expect(text(copy)).not.toContain("INVENTED-EXTENSION");
    expect(copy.subarray(2, 20)).toEqual(new Uint8Array(header(0, 0)));
    expect([...imageFacts(copy)!.metadata.kinds]).toEqual([]);
    const around = new Uint8Array(Buffer.concat([Buffer.from("%PDF-1.7\nstream\n"), original, Buffer.from("\nendstream\n%%EOF")]));
    expect([...embeddedPictureMetadata(around).kinds]).toEqual(["thumbnail"]);
    const blank = blankEmbeddedMetadata(around);
    expect(blank).toHaveLength(around.length);
    expect(text(blank)).not.toContain("SECRET");
    expect(text(blank)).not.toContain("INVENTED-EXTENSION");
    expect([...embeddedPictureMetadata(blank).kinds]).toEqual([]);
    const alone = (segment: Buffer) => [...imageFacts(new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8]), segment, rest])))!.metadata.kinds];
    expect(alone(jfxx)).toEqual(["thumbnail"]);
    expect(alone(app0(Buffer.from("INVENTED\0data")))).toEqual(["other"]);
    expect(alone(header(0, 0))).toEqual([]);
  });

  test("a PNG's text, Exif and compressed XMP are read, and its copy keeps the pixel chunks as they are", () => {
    const png = pngWith(40, 20, [textChunk("Author", OWNER), ["eXIf", exifBlock({ position: true }, true)], textChunk("Comment", "INVENTED-COMMENT")]);
    const facts = imageFacts(png)!;
    expect(facts).toMatchObject({ format: "png", width: 40, height: 20, bits: 8, channels: 3 });
    expect([...facts.metadata.kinds].sort()).toEqual(["gps", "person", "text"]);
    const copy = placedCopy(png, facts)!;
    for (const secret of [...SECRETS, "eXIf", "tEXt"]) expect([secret, text(copy).includes(secret)]).toEqual([secret, false]);
    const pixels = (bytes: Uint8Array) => text(bytes).slice(text(bytes).indexOf("IDAT"));
    expect(pixels(copy)).toBe(pixels(png));
    expect([...imageFacts(pngWith(4, 4))!.metadata.kinds]).toEqual([]);
  });

  test("a TIFF's size, kind and metadata are read with no library, and it is not placed as it is", () => {
    const facts = imageFacts(makeTiff(30, 10, { position: true, owner: true, photometric: 5 }))!;
    expect(facts).toMatchObject({ format: "tiff", width: 30, height: 10, cmyk: true, channels: 4, bits: 8, pages: 1 });
    expect([...facts.metadata.kinds].sort()).toEqual(["gps", "person"]);
    expect(placedCopy(makeTiff(4, 4), imageFacts(makeTiff(4, 4))!)).toBeUndefined();
  });

  test("an EPS drawing's comments are read", () => {
    const facts = imageFacts(makeEps(`%%For: (${OWNER})\n%%Creator: invented\n`))!;
    expect(facts).toMatchObject({ format: "eps", width: 200, height: 100 });
    expect([...facts.metadata.kinds].sort()).toEqual(["device", "person"]);
  });

  test("an SVG says what would not stay a drawing, and one that loads anything outside itself is marked", () => {
    expect(imageFacts(makeSvg())!).toMatchObject({ format: "svg", width: 200, height: 100, vector: { external: false, rasterized: [], dropped: [], pictures: false } });
    const busy = imageFacts(makeSvg('<filter id="f"/><foreignObject/><script/><text font-family="Invented Face">a</text>'))!.vector!;
    expect(busy.rasterized.join()).toContain("filter");
    expect(busy.dropped.join()).toContain("foreignObject");
    expect(busy.text).toEqual(["Invented Face"]);
    for (const outside of [
      '<image href="photo.png"/>', '<image xlink:href="../../stemma.json"/>', '<image href="/etc/hosts"/>', '<image href="https://example.invalid/a.png"/>',
      '<image href="&#46;&#46;/a.png"/>', '<svg:image xmlns:q="http://www.w3.org/1999/xlink" q:href="a.png"/>', '<use href="other.svg#x"/>',
      '<image href="data:image/svg+xml;base64,PHN2Zy8+"/>', '<feImage href="a.png"/>',
    ]) expect([outside, imageFacts(makeSvg(outside))!.vector!.external]).toEqual([outside, true]);
    for (const inside of ['<use href="#a"/>', '<a href="https://example.invalid/"><rect/></a>', '<!-- <image href="a.png"/> -->']) {
      expect([inside, imageFacts(makeSvg(inside))!.vector!.external]).toEqual([inside, false]);
    }
    const entity = new TextEncoder().encode('<!DOCTYPE svg [<!ENTITY x "a.png">]><svg xmlns="http://www.w3.org/2000/svg"><image href="&x;"/></svg>');
    expect(imageFacts(entity)!.broken).toContain("entities");
  });

  test("a JPEG inside an SVG or a PDF loses its metadata in the copy", () => {
    const inner = makeJpeg(16, 16, { position: true, owner: true });
    const svg = makeSvg(`<image width="10" height="10" xlink:href="data:image/jpeg;base64,${Buffer.from(inner).toString("base64")}"/>`);
    const facts = imageFacts(svg)!;
    expect([...facts.metadata.kinds].sort()).toEqual(["gps", "person"]);
    const copy = text(placedCopy(svg, facts)!);
    const held = Buffer.from(/base64,([A-Za-z0-9+/=]+)/.exec(copy)![1]!, "base64");
    expect(text(held)).not.toContain(OWNER);
    expect([...imageFacts(held)!.metadata.kinds]).toEqual([]);

    const around = new Uint8Array(Buffer.concat([Buffer.from("%PDF-1.7\nstream\n"), inner, Buffer.from("\nendstream\n%%EOF")]));
    expect([...embeddedPictureMetadata(around).kinds].sort()).toEqual(["gps", "person"]);
    const blank = blankEmbeddedMetadata(around);
    expect(blank).toHaveLength(around.length);
    expect(text(blank)).not.toContain(OWNER);
    expect([...embeddedPictureMetadata(blank).kinds]).toEqual([]);
  });

  test("cut or changed bytes of every format are read without failing", () => {
    const files = [photo(), pngWith(8, 8, [textChunk("Author", OWNER), ["eXIf", exifBlock({ position: true, owner: true, serial: true })]]), makeTiff(8, 8, { position: true }),
      makeEps(), makeSvg('<image href="data:image/png;base64,AAAA"/>'), new TextEncoder().encode("GIF89a\x01\0\x01\0\x80\0\0"), new TextEncoder().encode("RIFF\x10\0\0\0WEBPVP8X\x08\0\0\0")];
    for (const file of files) {
      for (let length = 0; length < file.length; length += Math.max(1, Math.floor(file.length / 60))) {
        for (const bytes of [file.slice(0, length), file.map((b, i) => (i === length ? b ^ 0xff : b))]) {
          const facts = imageFacts(bytes);
          if (facts) placedCopy(bytes, facts);
          blankEmbeddedMetadata(bytes);
        }
      }
    }
  });

  test("the placed size follows the width asked for and keeps a tall picture on its page", () => {
    const figure = { path: "m", line: 1, column: 1, chapter: "c", id: "fig-a", sha256: "", media: "", inAlternatives: false };
    expect(placedSize("6x9in", figure, { width: 100, height: 50 })).toEqual({ width: 322, height: 161 });
    expect(placedSize("6x9in", { ...figure, width: "50%" }, { width: 100, height: 50 })).toEqual({ width: 161, height: 80.5 });
    const tall = placedSize("6x9in", figure, { width: 100, height: 1000 });
    expect(tall.height).toBeCloseTo(532 * 0.8);
    expect(tall.width).toBeCloseTo(532 * 0.08);
  });
});

describe("the bleed a project asks for", () => {
  test("is a length above none and at most an inch, or is said not to be understood", () => {
    const of = (bleed: unknown) => bleedOf({ book_style: { bleed } as never });
    expect(of("0.125in")).toEqual({ points: 9, stated: "0.125 in" });
    expect(of("3mm")).toEqual({ points: 8.504, stated: "3 mm" });
    expect(of("72pt")).toMatchObject({ points: 72 });
    for (const bad of ["", "0mm", "2in", "-3mm", "3", "3cm", "3mm); #panic(", 9]) expect([bad, of(bad)]).toEqual([bad, { problem: expect.stringContaining("book_style.bleed") }]);
    expect(bleedOf({})).toBeUndefined();
  });

  test("only the copy made for print or for the archive differs from the book", () => {
    const corpus = pictured([]).corpus();
    expect(buildBook(corpus, "camera-ready", [], new Map(), { bleed: 9 }).typ).toContain("bleed: 9pt, numbering: ");
    expect(buildBook(corpus, "camera-ready", [], new Map(), { dated: true }).typ).toContain("date: auto)");
    expect(buildBook(corpus, "camera-ready").typ).toContain("date: none)");
    expect(buildBook(corpus, "camera-ready").typ).not.toContain("bleed");
  });
});

describe("the files a record may name", () => {
  test("a path is inside the project, with no step that leaves it or is hidden", () => {
    for (const path of ["images/a.png", "a b/é.jpg", "images/sources/a.png", "my sources/a.png"]) expect([path, isImagePath(path)]).toEqual([path, true]);
    for (const path of ["sources/a/original.png", "records/a.png", "Sources/a.png", "RECORDS/a.png", "sources./a.png", "records /a.png",
      "/etc/hosts","../a.png", "images/../../a.png", "~/a.png", "C:/a.png", "images\\a.png", ".git/config", "images/.hidden", "file:a.png", "a//b.png", ""]) {
      expect([path, isImagePath(path)]).toEqual([path, false]);
    }
  });

  test("nothing is read through a link or from outside the project", () => {
    const home = temporary();
    const root = join(home, "book");
    mkdirSync(join(root, "images"), { recursive: true });
    writeFileSync(join(home, "outside.png"), pngWith(4, 4));
    writeFileSync(join(root, "images/inside.png"), pngWith(4, 4));
    symlinkSync(join(home, "outside.png"), join(root, "images/link.png"));
    symlinkSync(home, join(root, "away"));
    expect(readAsset(root, "images/inside.png")).toHaveProperty("bytes");
    expect(readAsset(root, "images/link.png")).toEqual({ problem: "link" });
    expect(readAsset(root, "away/outside.png")).toEqual({ problem: "link" });
    expect(readAsset(root, "../outside.png")).toEqual({ problem: "refused_path" });
    expect(readAsset(root, join(home, "outside.png"))).toEqual({ problem: "refused_path" });
    expect(readAsset(root, "images/none.png")).toEqual({ problem: "missing" });
    expect(readAsset(root, "images")).toEqual({ problem: "not_a_file" });
    expect(readAsset(root, "images/inside.png", 10)).toEqual({ problem: "too_large" });
  });
});

const figure = (id: string, digest: string, media = "image/png", more = 'alt="An invented picture"') => `::: figure {#${id} sha256="${digest}" media="${media}" ${more}}\nCaption.\n:::\n`;
const imageRecord = (n: number, digest: string, more: Rec = {}): Rec => ({
  schema: "stemma.record/0", id: `img-${String(n).padStart(12, "0")}`, kind: "image", created: { at: AT, by: { kind: "person", name: "Author" } }, file_sha256: digest, ...more,
});

interface Pictured { id: string; file: Uint8Array; path?: string; media?: string; record?: Rec | null; attributes?: string }

function pictured(pictures: Pictured[], settings: Rec = {}): { root: string; corpus: () => Corpus } {
  const root = join(temporary(), "book");
  const chapter = `# One\n\n${pictures.map((p) => figure(p.id, sha256(p.file), p.media, p.attributes)).join("\n")}`;
  const records = pictures.flatMap((p, i) => (p.record === null ? [] : [imageRecord(i + 1, sha256(p.file), { file_path: p.path ?? `images/${p.id}`, ...p.record })]));
  const files = [...bookFiles({ chapters: { [FIRST]: chapter }, records, settings }), ...pictures.map((p) => ({ path: p.path ?? `images/${p.id}`, bytes: p.file }))];
  for (const file of files) {
    mkdirSync(dirname(join(root, file.path)), { recursive: true });
    writeFileSync(join(root, file.path), file.bytes);
  }
  return { root, corpus: () => loadCorpus(readProject(root)) };
}

const imageChecks = (corpus: Corpus) => runChecks(corpus, {}).body.results.filter((r) => r.check.startsWith("image."));
const outcomes = (corpus: Corpus, check: string) => imageChecks(corpus).filter((r) => r.check === check)
  .map((r) => [r.evidence.find((e) => e.name === "figure")!.value, r.outcome, r.reason_code ?? ""] as const).sort();
describe("the image checks", () => {
  test("resolution is reported at the placed size, against the default threshold or the project's", () => {
    const pictures = [{ id: "fig-low", file: pngWith(300, 150) }, { id: "fig-small", file: pngWith(300, 150, [textChunk("Software", "x")]), attributes: 'alt="a" width="20%"' }];
    const made = pictured(pictures);
    expect(outcomes(made.corpus(), "image.resolution")).toEqual([["fig-low", "fail", "below_threshold"], ["fig-small", "pass", ""]]);
    const found = imageChecks(made.corpus()).find((r) => r.check === "image.resolution" && r.outcome === "fail")!;
    expect(found.evidence).toContainEqual({ name: "effective_ppi", class: "metadata", value: "67" });
    expect(found.evidence).toContainEqual({ name: "threshold_ppi", class: "metadata", value: "300, the default" });
    expect(outcomes(pictured(pictures, { book_style: { print_threshold_ppi: 60 } }).corpus(), "image.resolution").map((o) => o[1])).toEqual(["pass", "pass"]);
  });

  test("alternative text, credit and permission are each asked for", () => {
    const corpus = pictured([
      { id: "fig-full", file: pngWith(8, 8), record: { credit: "Invented", permission: "Own work" } },
      { id: "fig-bare", file: pngWith(9, 9), attributes: 'width="50%"', record: {} },
      { id: "fig-licensed", file: pngWith(10, 10), record: { credit: "Invented", rights: { license: "CC BY 4.0" } } },
      { id: "fig-none", file: pngWith(11, 11), record: null },
    ]).corpus();
    expect(outcomes(corpus, "image.alt").filter((o) => o[1] === "fail")).toEqual([["fig-bare", "fail", "no_alt"]]);
    expect(outcomes(corpus, "image.credit")).toEqual([
      ["fig-bare", "fail", "no_credit"], ["fig-full", "pass", ""], ["fig-licensed", "pass", ""], ["fig-none", "unverifiable", "no_image_record"]]);
    expect(outcomes(corpus, "image.permission")).toEqual([
      ["fig-bare", "fail", "no_permission"], ["fig-full", "pass", ""], ["fig-licensed", "pass", ""], ["fig-none", "unverifiable", "no_image_record"]]);
    expect(runChecks(corpus, {}).body.not_run).toEqual([]);
  });

  test("metadata is reported by kind, and no value reaches the report; the files are not changed", () => {
    const made = pictured([{ id: "fig-photo", file: photo(), media: "image/jpeg" }, { id: "fig-owned", file: makeTiff(8, 8, { owner: true }), media: "image/tiff" }, { id: "fig-plain", file: pngWith(8, 8) }]);
    const body = runChecks(made.corpus(), {}).body;
    expect(outcomes(made.corpus(), "image.metadata")).toEqual([["fig-owned", "fail", "personal_metadata"], ["fig-photo", "fail", "location_metadata"], ["fig-plain", "pass", ""]]);
    const said = `${JSON.stringify(body)}\n${renderReport(body)}`;
    for (const secret of [...SECRETS, "12.575", "45.2625", "34'", "15'45"]) expect([secret, said.includes(secret)]).toEqual([secret, false]);
    expect(said).toContain(METADATA_KINDS.gps);
    expect(sha256(readFileSync(join(made.root, "images/fig-photo")))).toBe(sha256(photo()));
  });

  test("a file that is missing, changed, outside or reached through a link is not read, and each says why", () => {
    const made = pictured([
      { id: "fig-changed", file: pngWith(8, 8) }, { id: "fig-gone", file: pngWith(9, 9) }, { id: "fig-link", file: pngWith(10, 10) },
    ]);
    writeFileSync(join(made.root, "images/fig-changed"), pngWith(12, 12));
    Bun.spawnSync(["rm", join(made.root, "images/fig-gone"), join(made.root, "images/fig-link")]);
    writeFileSync(join(made.root, "..", "secret.png"), pngWith(10, 10));
    symlinkSync(join(made.root, "..", "secret.png"), join(made.root, "images/fig-link"));
    const read = figureImages(made.corpus());
    expect(read.map((i) => i.problem)).toEqual(["file_differs", "missing", "link"]);
    expect(read.some((i) => i.bytes !== undefined)).toBe(false);
    expect(outcomes(made.corpus(), "image.resolution").map((o) => o[2])).toEqual(["image_unreadable", "image_unreadable", "image_unreadable"]);
  });

  test("a record whose path leaves the project breaks a record rule, and its file is never read", () => {
    const file = pngWith(8, 8);
    const made = pictured([{ id: "fig-out", file, record: { file_path: "../outside.png" }, path: "images/unused" }]);
    writeFileSync(join(made.root, "..", "outside.png"), file);
    const corpus = made.corpus();
    expect(corpus.records.flatMap((f) => f.problems.map((p) => p.code))).toEqual(["bad_path"]);
    expect(figureImages(corpus)[0]!.bytes).toBeUndefined();
    expect(loadCorpus(readProject(pictured([{ id: "fig-a", file, record: { figure_id: "map" } }]).root)).records.flatMap((f) => f.problems.map((p) => p.code))).toEqual(["bad_figure_id"]);
  });
});

describe("what a build places", () => {
  test("each readable picture is set at its size with its alternative text, from a copy without metadata", async () => {
    const made = pictured([
      { id: "fig-photo", file: photo(), media: "image/jpeg" }, { id: "fig-draw", file: makeSvg(), media: "image/svg+xml", attributes: 'width="50%"' },
      { id: "fig-link", file: makeSvg('<image href="other.png"/>'), media: "image/svg+xml" }, { id: "fig-junk", file: new TextEncoder().encode("not a picture"), media: "image/png" },
    ]);
    const corpus = made.corpus();
    const plan = await planImages(corpus, made.root);
    expect(plan.placed.map((p) => [p.figure.id, p.asset])).toEqual([["fig-photo", "assets/figure-1.jpg"], ["fig-draw", "assets/figure-2.svg"]]);
    expect(plan.unplaced.map((u) => [u.figure.id, u.reason])).toEqual([["fig-link", "format_not_placed"], ["fig-junk", "format_not_placed"]]);
    expect(text(plan.placed[0]!.bytes)).not.toContain(OWNER);
    const book = buildBook(corpus, "camera-ready", [], new Map(plan.placed.map((p) => [p.key, p])));
    expect(book.typ).toContain('#image("assets/figure-1.jpg", width: ');
    expect(book.typ).toContain('#image("assets/figure-2.svg", width: 161.000pt, height: 80.500pt, fit: "contain"');
    expect(book.typ).toContain('alt: "An invented picture")');
    expect(book.placedFigures).toBe(2);
    expect(book.figures.map((f) => f.id)).toEqual(["fig-link", "fig-junk"]);
  });

  test("a PDF figure is sized by its page, and one that does not hold a font it uses is reported", async () => {
    const made = pictured([{ id: "fig-page", file: makePdf({ pages: [["An invented label."], ["A second page."]] }), media: "application/pdf" }]);
    const plan = await planImages(made.corpus(), made.root);
    expect(plan.unplaced).toEqual([]);
    expect(plan.vector.map((v) => [v.check, v.outcome, v.reason ?? ""])).toEqual([["image.vector", "pass", ""], ["image.font", "fail", "font_not_embedded"]]);
    expect(plan.vector[1]!.detail).toContain("Helvetica");
    expect(plan.placed[0]!.size.height).toBeGreaterThan(0);
    expect(plan.notes.join()).toContain("only the first is placed");
  });

  test("a PDF figure that passes a reading limit is not placed and says which, one that is damaged says so, and the others are placed", async () => {
    const made = pictured([
      { id: "fig-heavy", file: unpacksLarge(512), media: "application/pdf" }, { id: "fig-cut", file: makePdf({ pages: [["x"]] }).slice(0, 200), media: "application/pdf" },
      { id: "fig-plain", file: pngWith(8, 8) },
    ]);
    const shipped = LIMITS.pdf_memory_bytes;
    let plan;
    try {
      LIMITS.pdf_memory_bytes = process.memoryUsage.rss() + 512 * 1048576;
      plan = await planImages(made.corpus(), made.root);
    } finally {
      LIMITS.pdf_memory_bytes = shipped;
    }
    expect(plan.placed.map((p) => p.figure.id)).toEqual(["fig-plain"]);
    expect(plan.unplaced.map((u) => [u.figure.id, u.reason, u.why])).toEqual([
      ["fig-heavy", "format_not_placed", expect.stringMatching(/^reading the PDF needed more than the limit of [\d.]+ GiB of memory/)],
      ["fig-cut", "format_not_placed", "the PDF cannot be read: it may be damaged or protected by a password"],
    ]);
  }, 60_000);

  test("a TIFF or EPS is not converted unless the command names a converter, and the project's settings cannot", async () => {
    const made = pictured([{ id: "fig-tiff", file: makeTiff(8, 8), media: "image/tiff" }, { id: "fig-eps", file: makeEps(), media: "application/postscript" }],
      { tools: [{ name: "magick", version: "7" }] });
    const plan = await planImages(made.corpus(), made.root);
    expect(plan.placed).toEqual([]);
    expect(plan.unplaced.map((u) => u.reason)).toEqual(["no_converter", "no_converter"]);
  });

  test("known converters are called in their own form, and any other with the input and output", () => {
    expect(converterArguments("sips", "tiff", "in", "out")).toEqual(["-s", "format", "png", "in", "--out", "out"]);
    expect(converterArguments("magick.exe", "tiff", "in", "out")).toEqual(["in[0]", "out"]);
    for (const name of ["gs", "gs-10.03", "ghostscript", "gswin64c.exe", "GSWIN32.EXE"]) {
      for (const from of ["eps", "tiff"] as const) expect([name, converterArguments(name, from, "in", "out")[0]]).toEqual([name, "-dSAFER"]);
    }
    expect(converterArguments("mine", "eps", "in", "out")).toEqual(["in", "out"]);
  });

  test("a program inside the project, or one that is not installed, is not run", () => {
    const made = pictured([{ id: "fig-tiff", file: makeTiff(8, 8), media: "image/tiff" }]);
    writeFileSync(join(made.root, "convert.sh"), "#!/bin/sh\n");
    chmodSync(join(made.root, "convert.sh"), 0o755);
    expect(findConverter(join(made.root, "convert.sh"), made.root)).toEqual({ problem: expect.stringContaining("inside the project") });
    const outside = join(made.root, "..", "link.sh");
    symlinkSync(join(made.root, "convert.sh"), outside);
    expect(findConverter(outside, made.root)).toEqual({ problem: expect.stringContaining("inside the project") });
    expect(findConverter("no-such-converter-here", made.root)).toEqual({ problem: expect.stringContaining("is installed") });
  });

  test.skipIf(process.platform === "win32")("a program Stemma does not know by name is never asked its version, and a link to Ghostscript is called as Ghostscript", async () => {
    const tools = temporary();
    const write = (name: string) => {
      writeFileSync(join(tools, name), `#!/bin/sh\necho "$@" >> '${join(tools, `${name}.calls`)}'\necho "${name} 1.0"\n`);
      chmodSync(join(tools, name), 0o755);
      return join(tools, name);
    };
    const project = temporary();
    expect(findConverter(write("mine"), project)).toMatchObject({ name: "mine", version: "not asked of the program" });
    expect(existsSync(join(tools, "mine.calls"))).toBe(false);
    symlinkSync(write("gs"), join(tools, "linked"));
    expect(findConverter(join(tools, "linked"), project)).toMatchObject({ name: "linked", calledAs: "gs", version: "gs 1.0" });
    const made = pictured([{ id: "fig-png", file: pngWith(8, 8), media: "image/png" }]);
    const plan = await planImages(made.corpus(), made.root, { tiff: join(tools, "mine"), eps: join(tools, "mine") });
    expect([plan.ran, existsSync(join(tools, "mine.calls"))]).toEqual([undefined, false]);
  });

  test.skipIf(process.platform === "win32")("a named converter is recorded, its losses said, and a changed pixel size or a drawing gone to pixels is not hidden", async () => {
    const tiff = makeTiff(8, 8, { photometric: 5, position: true });
    const made = pictured([{ id: "fig-tiff", file: tiff, media: "image/tiff" }, { id: "fig-eps", file: makeEps(), media: "application/postscript" }]);
    const tools = temporary();
    const script = (name: string, gives: Uint8Array, more = ""): string => {
      writeFileSync(join(tools, `${name}.png`), gives);
      writeFileSync(join(tools, name), `#!/bin/sh\n[ "$1" = --version ] && { echo "${name} 1.0"; exit 0; }\n${more}cp '${join(tools, `${name}.png`)}' "$2"\n`);
      chmodSync(join(tools, name), 0o755);
      return join(tools, name);
    };
    const good = script("keeps-size", pngWith(8, 8, [textChunk("Author", OWNER)]), 'echo spoiled > "$1"\n');
    const plan = await planImages(made.corpus(), made.root, { tiff: good, eps: good });
    expect(plan.unplaced).toEqual([]);
    expect(plan.placed[0]!.conversion).toEqual({
      tool: { name: "keeps-size", version: "not asked of the program" }, input_sha256: sha256(tiff), output_sha256: sha256(pngWith(8, 8, [textChunk("Author", OWNER)])),
      losses: ["CMYK colour is not kept: a PNG holds none"],
    });
    expect(text(plan.placed[0]!.bytes)).not.toContain(OWNER);
    expect(sha256(readFileSync(join(made.root, "images/fig-tiff")))).toBe(sha256(tiff));
    expect(plan.vector).toEqual([expect.objectContaining({ check: "image.vector", outcome: "fail", reason: "content_changes", detail: expect.stringContaining("did not stay vector") })]);

    const scaled = await planImages(made.corpus(), made.root, { tiff: script("scales", pngWith(16, 16)) });
    expect(scaled.unplaced[0]).toMatchObject({ reason: "conversion_failed", why: expect.stringContaining("16 by 16 pixels for a picture of 8 by 8") });
    writeFileSync(join(tools, "fails"), "#!/bin/sh\nexit 3\n");
    chmodSync(join(tools, "fails"), 0o755);
    const failed = await planImages(made.corpus(), made.root, { tiff: join(tools, "fails") });
    expect(failed.unplaced[0]).toMatchObject({ reason: "conversion_failed", why: "fails ended with exit status 3" });
  });
});
