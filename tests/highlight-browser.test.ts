// Marks on originals in headless Chromium (US-123; CONTRACT-005 M,
// "Highlighting on originals"): the boxes against the pixels pdf.js draws, from
// every place a source view appears, and the reasons shown when nothing is
// browsers; without it these tests are skipped, and say so.
import { afterAll, describe, expect, test } from "bun:test";
import { pathToFileURL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { type Browser, chromium, type Page } from "@playwright/test";
import {
  createOriginals,
  createSession,
  listen,
  type Verdict,
} from "@stemma/server";
import { answersOf } from "../packages/server/src/answers.ts";
import { buildServed } from "../packages/explorer/build.ts";
import { servedData } from "../packages/graph/src/export.ts";
import { manuscriptView } from "../packages/publish/src/index.ts";
import { openCorpus } from "../packages/cli/src/context.ts";
import { endRuns, Run } from "./browse-run.ts";
import { line, pageText, rawPdf, stream } from "./highlight-pdf.ts";
import {
  CITATION,
  folderOf,
  imageTie,
  originalPng,
  PASSAGES,
  pdfTie,
  writeOriginalsProject,
} from "./originals-fixture.ts";
import { anchorOf, citation, passage } from "./source-view-fixture.ts";
import { opening } from "./explorer-views.ts";

const browser: Browser | undefined = await chromium
  .launch()
  .catch((error: unknown) => {
    if (!String(error).includes("Executable doesn't exist")) throw error;
    console.warn(
      "SKIPPED the marks on originals' browser tests: headless Chromium is not fetched (./scripts/dev.sh browsers).",
    );
    return undefined;
  });
afterAll(async () => {
  await browser?.close();
  await endRuns();
});

/** The size, on the page, of the invented layout's words, and its scale. */
const SIZE = 20;
const SCALE = 1.25;

/**
 * An invented page whose words are placed by most of what moves text: a scaled
 * and shifted coordinate system, character and word spacing, narrowed letters,
 * kerning, leading, and a raised run. `quoted` and `rest` are the fill colors of
 * the words the passage quotes and of all others.
 */
const layout = (quoted: string, rest: string): string =>
  [
    `q ${SCALE} 0 0 ${SCALE} -20 -150 cm`,
    `BT /F1 ${SIZE} Tf 26 TL 0.6 Tc 3 Tw 90 Tz 60 720 Td`,
    `${rest} (Harbour log, an invented page.) Tj T* T*`,
    `[(Boats left the )] TJ ${quoted} [(quay at )-40(dawn and)] TJ`,
    `T* (came back with) Tj ${rest} ( the evening tide.) Tj`,
    `T* (Nobody ) Tj 7 Ts (ever) Tj 0 Ts ( counted them twice.) Tj`,
    "ET Q",
  ].join("\n");
const QUOTE = "quay at dawn and\ncame back with";
const FULL = rawPdf({ content: layout("0 g", "0 g") });

/** A project whose one page of source text is what the PDF's page gives, with the quotation in it. */
async function project(
  bytes: Uint8Array,
  words = QUOTE,
  text?: string,
): Promise<string> {
  const pages = [
    {
      label: "1",
      blocks: [
        { role: "undetermined", content: text ?? (await pageText(bytes)) },
      ],
    },
  ];
  const one = passage(
    PASSAGES.one.id,
    [anchorOf(pages, 0, "main", words)],
    words,
    { locator: { label: "page", value: "1" } },
  );
  return writeOriginalsProject(pdfTie(bytes, 1), {
    pages,
    records: [one, citation(CITATION, one)],
  });
}

async function opened(
  dir: string,
  places: string[],
  viewport = { width: 1500, height: 950 },
) {
  const run = await Run.command([
    "browse",
    "--no-open",
    "--format",
    "json",
    "--project",
    dir,
    ...places.flatMap((p) => ["--originals", p]),
  ]);
  await run.until(() => run.stdout.includes("\n"));
  const info = JSON.parse(run.stdout.split("\n")[0]!) as {
    launch_file: string;
    address: string;
  };
  return {
    ...(await visit(pathToFileURL(info.launch_file).href, viewport)),
    run,
    origin: info.address,
  };
}

async function visit(address: string, viewport = { width: 1500, height: 950 }) {
  const context = await browser!.newContext({ viewport });
  const page = await context.newPage();
  const wrong: string[] = [];
  await context.exposeBinding(
    "stemmaViolation",
    (_source, text: string) => void wrong.push(text),
  );
  await context.addInitScript(() =>
    document.addEventListener(
      "securitypolicyviolation",
      (e) =>
        void (
          window as unknown as { stemmaViolation(t: string): void }
        ).stemmaViolation(`${e.violatedDirective} ${e.blockedURI}`),
    ),
  );
  page.on(
    "console",
    (message) =>
      void (
        ["error", "warning"].includes(message.type()) &&
        wrong.push(message.text())
      ),
  );
  page.on("pageerror", (error) => void wrong.push(String(error)));
  await page.goto(address);
  await opening(page).waitFor();
  return {
    context,
    page,
    wrong,
    go: (hash: string) =>
      page.evaluate((to) => {
        window.location.hash = to;
      }, hash),
  };
}

const figure = (page: Page) =>
  page.locator('.stemma-original figure[data-original="drawn"]').first();
const settled = async (page: Page): Promise<string> => {
  const found = page
    .locator(
      '.stemma-original figure[data-original="drawn"]:not([data-highlight="asking"])',
    )
    .first();
  await found.waitFor({ timeout: 30_000 });
  return (await found.getAttribute("data-highlight"))!;
};

interface Canvas {
  width: number;
  height: number;
  dark: number[];
}
/** The pixels pdf.js made dark, as positions in the canvas. */
const darkPixels = (page: Page): Promise<Canvas> =>
  figure(page)
    .locator("canvas")
    .evaluate((element: HTMLCanvasElement) => {
      const { data } = element
        .getContext("2d")!
        .getImageData(0, 0, element.width, element.height);
      const dark: number[] = [];
      for (let i = 0; i < data.length; i += 4)
        if (data[i]! < 140) dark.push(i / 4);
      return { width: element.width, height: element.height, dark };
    });

/** Each box as laid out on the screen, as fractions of the canvas as laid out. */
const shownBoxes = (page: Page) =>
  figure(page).evaluate((element) => {
    const canvas = element.querySelector("canvas")!.getBoundingClientRect();
    return [...element.querySelectorAll(".stemma-box")].map((box) => {
      const at = box.getBoundingClientRect();
      return {
        left: (at.left - canvas.left) / canvas.width,
        top: (at.top - canvas.top) / canvas.height,
        right: (at.right - canvas.left) / canvas.width,
        bottom: (at.bottom - canvas.top) / canvas.height,
      };
    });
  });

describe.skipIf(!browser)(
  "the original beside a passage in the documents view",
  () => {
    test("it is shown at a readable width, steps larger and back with the boxes on the words, and Escape puts it away; on a phone it fills the sheet", async () => {
      const it = await opened(await project(FULL), [
        folderOf({ "a.pdf": FULL }),
      ]);
      try {
        await it.go(`#/documents/passage/${PASSAGES.one.id}`);
        const toggle = it.page.getByRole("button", {
          name: /^Show the original page/,
        });
        await toggle.click();
        expect(await settled(it.page)).toBe("boxes");
        expect(
          (await figure(it.page).locator("canvas").boundingBox())!.width,
        ).toBeGreaterThan(700);
        const before = await shownBoxes(it.page);
        expect(before.length).toBe(2);
        const larger = figure(it.page).getByRole("button", { name: "Larger" });
        await larger.click();
        await larger.click();
        await figure(it.page).getByText("200% of the width").waitFor();
        for (const [i, box] of (await shownBoxes(it.page)).entries())
          for (const side of ["left", "top", "right", "bottom"] as const)
            expect(box[side]).toBeCloseTo(before[i]![side], 2);
        await figure(it.page)
          .getByRole("button", { name: "Fit to width" })
          .click();
        await figure(it.page).getByText("Fitted to the width").waitFor();
        expect(
          await figure(it.page)
            .getByRole("button", { name: "Smaller" })
            .isDisabled(),
        ).toBe(true);
        await it.page.keyboard.press("Escape");
        await figure(it.page).waitFor({ state: "detached" });
        expect(await toggle.getAttribute("aria-expanded")).toBe("false");
        expect(it.wrong).toEqual([]);
      } finally {
        await it.context.close();
        await it.run.stop();
      }
      const phone = await opened(
        await project(FULL),
        [folderOf({ "a.pdf": FULL })],
        { width: 390, height: 844 },
      );
      try {
        await phone.go(`#/documents/passage/${PASSAGES.one.id}`);
        await phone.page
          .getByRole("button", { name: /^Show the original page/ })
          .click();
        expect(await settled(phone.page)).toBe("boxes");
        expect(
          (await figure(phone.page).locator("canvas").boundingBox())!.width,
        ).toBeGreaterThan(300);
        expect(
          await phone.page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(390);
      } finally {
        await phone.context.close();
        await phone.run.stop();
      }
    }, 120_000);
  },
);

describe.skipIf(!browser)(
  "US-123 the quoted words marked on the original",
  () => {
    test("US-123-AC1: every pixel of the quoted words is in a box, no pixel of any other word is, and the screen is tinted there and nowhere else", async () => {
      const inkOf = async (bytes: Uint8Array): Promise<Canvas> => {
        const it = await opened(await project(bytes), [
          folderOf({ "a.pdf": bytes }),
        ]);
        try {
          await it.go(`#/explore/stemma/Passage/${PASSAGES.one.id}`);
          await settled(it.page);
          return await darkPixels(it.page);
        } finally {
          await it.context.close();
          await it.run.stop();
        }
      };
      const quoted = await inkOf(rawPdf({ content: layout("0 g", "1 g") }));
      const others = await inkOf(rawPdf({ content: layout("1 g", "0 g") }));
      expect(quoted.dark.length).toBeGreaterThan(5000);
      expect(others.dark.length).toBeGreaterThan(5000);

      const it = await opened(await project(FULL), [
        folderOf({ "a.pdf": FULL }),
      ]);
      try {
        await it.go(`#/explore/stemma/Passage/${PASSAGES.one.id}`);
        expect(await settled(it.page)).toBe("boxes");
        const full = await darkPixels(it.page);
        expect([full.width, full.height]).toEqual([
          quoted.width,
          quoted.height,
        ]);
        const boxes = await shownBoxes(it.page);
        expect(boxes.length).toBe(2);
        const boxOf = (pixel: number, allow: number) => {
          const x = (pixel % full.width) + 0.5;
          const y = Math.floor(pixel / full.width) + 0.5;
          return boxes.findIndex(
            (b) =>
              x >= b.left * full.width - allow &&
              x <= b.right * full.width + allow &&
              y >= b.top * full.height - allow &&
              y <= b.bottom * full.height + allow,
          );
        };
        expect(quoted.dark.filter((p) => boxOf(p, 1.5) < 0)).toEqual([]);
        expect(others.dark.filter((p) => boxOf(p, -1) >= 0)).toEqual([]);
        const em = (SIZE * SCALE * full.width) / 600;
        for (const [i, box] of boxes.entries()) {
          const across = quoted.dark
            .filter((p) => boxOf(p, 1.5) === i)
            .map((p) => p % full.width);
          expect(Math.min(...across) - box.left * full.width).toBeLessThan(
            0.15 * em,
          );
          expect(box.right * full.width - Math.max(...across)).toBeLessThan(
            0.15 * em,
          );
          expect((box.bottom - box.top) * full.height).toBeLessThan(1.35 * em);
        }

        const sheet = figure(it.page).locator(".stemma-leaf");
        const shot = await sheet.screenshot();
        const blank = await it.context.newPage();
        const tinted = await blank.evaluate(async (data) => {
          const picture = await createImageBitmap(
            await (await fetch(`data:image/png;base64,${data}`)).blob(),
          );
          const canvas = new OffscreenCanvas(picture.width, picture.height);
          const context = canvas.getContext("2d")!;
          context.drawImage(picture, 0, 0);
          const pixels = context.getImageData(
            0,
            0,
            picture.width,
            picture.height,
          ).data;
          const found: number[] = [];
          for (let i = 0; i < pixels.length; i += 4)
            if (
              pixels[i]! > 200 &&
              pixels[i + 1]! > 180 &&
              pixels[i + 2]! < 190
            )
              found.push(i / 4);
          return { width: picture.width, height: picture.height, found };
        }, shot.toString("base64"));
        const share = (ink: Canvas) => {
          const yellow = new Set(tinted.found);
          const near = (p: number) => {
            const x = Math.round(
              (((p % ink.width) + 0.5) / ink.width) * tinted.width,
            );
            const y = Math.round(
              ((Math.floor(p / ink.width) + 0.5) / ink.height) * tinted.height,
            );
            return [-2, -1, 0, 1, 2].some((dx) =>
              [-2, -1, 0, 1, 2].some((dy) =>
                yellow.has((y + dy) * tinted.width + x + dx),
              ),
            );
          };
          return ink.dark.filter(near).length / ink.dark.length;
        };
        expect(share(quoted)).toBeGreaterThan(0.99);
        expect(share(others)).toBeLessThan(0.01);

        const caption = await figure(it.page).locator("figcaption").innerText();
        expect(caption).toContain(
          "Highlighted on the original. The boxes are positions from the PDF’s text layer.",
        );
        expect(caption).not.toContain("not highlighted");
        expect(
          await figure(it.page).locator("canvas").getAttribute("aria-label"),
        ).toContain("with boxes marking the quoted words");

        await it.go("#/manuscript");
        await it.page
          .locator("a.stemma-quotation[data-quotation=one]")
          .first()
          .click();
        expect(await settled(it.page)).toBe("boxes");
        await it.page.locator("a.stemma-citation").first().click();
        await it.page.locator(".stemma-pane .stemma-box").first().waitFor();
        await it.page.locator("a.stemma-entry").first().click();
        await it.page
          .getByText("Shown first is the first quotation of this work")
          .waitFor();
        expect(await settled(it.page)).toBe("boxes");
        expect(await it.page.locator(".stemma-pane mark").count()).toBe(1);
        if (process.env.STEMMA_SCREENSHOT)
          await it.page.screenshot({ path: process.env.STEMMA_SCREENSHOT });
        expect(
          (
            await new AxeBuilder({ page: it.page })
              .include(".stemma-source")
              .analyze()
          ).violations,
        ).toEqual([]);
        const before = await shownBoxes(it.page);
        await figure(it.page).getByRole("button", { name: "Larger" }).click();
        const after = await shownBoxes(it.page);
        for (const [i, box] of after.entries())
          for (const side of ["left", "top", "right", "bottom"] as const)
            expect(box[side]).toBeCloseTo(before[i]![side], 2);
        expect(it.wrong).toEqual([]);
      } finally {
        await it.context.close();
        await it.run.stop();
      }
    }, 180_000);

    test("US-123-AC10 and AC11: with a ligature and a word split at a line end, every pixel of the quoted words is in a box and no pixel of any other word is", async () => {
      const log = (quoted: string, rest: string) =>
        rawPdf({
          content: [
            `BT /L ${SIZE} Tf 26 TL 60 720 Td ${rest} (Harbour log, an invented page.) Tj`,
            `T* (We say the keel can ) Tj ${quoted} (\\001nally not be-) Tj`,
            `T* (come sound) Tj ${rest} ( by the evening.) Tj ET`,
          ].join("\n"),
          fonts: "/L 6 0 R",
          objects: [
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [1 /fi] >> >>",
          ],
        });
      const words = "ﬁnally not be-\ncome sound";
      const seen = async (bytes: Uint8Array) => {
        const it = await opened(await project(bytes, words), [
          folderOf({ "a.pdf": bytes }),
        ]);
        try {
          await it.go(`#/explore/stemma/Passage/${PASSAGES.one.id}`);
          const state = await settled(it.page);
          expect(it.wrong).toEqual([]);
          return {
            state,
            ink: await darkPixels(it.page),
            boxes: await shownBoxes(it.page),
          };
        } finally {
          await it.context.close();
          await it.run.stop();
        }
      };
      const quoted = await seen(log("0 g", "1 g"));
      const others = await seen(log("1 g", "0 g"));
      const { state, ink: full, boxes } = await seen(log("0 g", "0 g"));
      expect([state, boxes.length]).toEqual(["boxes", 2]);
      expect(quoted.ink.dark.length).toBeGreaterThan(2000);
      expect(others.ink.dark.length).toBeGreaterThan(2000);
      const within = (pixel: number, allow: number) => {
        const x = (pixel % full.width) + 0.5;
        const y = Math.floor(pixel / full.width) + 0.5;
        return boxes.some(
          (b) =>
            x >= b.left * full.width - allow &&
            x <= b.right * full.width + allow &&
            y >= b.top * full.height - allow &&
            y <= b.bottom * full.height + allow,
        );
      };
      expect(quoted.ink.dark.filter((p) => !within(p, 1.5))).toEqual([]);
      expect(others.ink.dark.filter((p) => within(p, -1))).toEqual([]);
    }, 180_000);

    test("US-123-AC8: an estimate on a scan looks unlike a highlight and says in words that it is one; one over blank paper is not shown", async () => {
      const paper = stream(
        "/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode",
        "c3b48c>",
      );
      const ink = Array.from(
        { length: 65 },
        (_, i) => `${40 + i * 6} 699 2.5 13 re f`,
      ).join(" ");
      const words = "A scanned page of an invented book.";
      const scanned = (marks: string) =>
        rawPdf({
          content: `q 600 0 0 800 0 0 cm /Im Do Q\n${marks}\nBT 3 Tr ET\n${line(words)}`,
          resources: "/XObject << /Im 6 0 R >>",
          objects: [paper],
        });
      for (const [expected, bytes] of [
        ["estimate", scanned(ink)],
        ["pixels_disagree", scanned("")],
      ] as const) {
        const it = await opened(await project(bytes, "scanned page"), [
          folderOf({ "a.pdf": bytes }),
        ]);
        try {
          await it.go(`#/explore/stemma/Passage/${PASSAGES.one.id}`);
          expect(await settled(it.page)).toBe(expected);
          expect(await it.page.locator(".stemma-box").count()).toBe(0);
          const caption = await figure(it.page)
            .locator("figcaption")
            .innerText();
          expect(caption).not.toContain("Highlighted on the original");
          if (expected === "estimate") {
            expect(caption).toContain(
              "Approximate highlight: an estimated place on a page read as a scan.",
            );
            expect(caption).toContain("text that is not seen on the page");
            expect(caption).toContain("It is not a check of the quotation");
            const mark = figure(it.page).locator(".stemma-estimate");
            expect(await mark.count()).toBe(1);
            expect(
              await mark.evaluate((e) => [
                getComputedStyle(e).outlineStyle,
                getComputedStyle(e).backgroundColor,
              ]),
            ).toEqual(["dashed", "rgba(0, 0, 0, 0)"]);
            expect(
              await figure(it.page)
                .locator("canvas")
                .getAttribute("aria-label"),
            ).toContain("dashed boxes estimating where the quoted words are");
            expect(
              (
                await new AxeBuilder({ page: it.page })
                  .include(".stemma-source")
                  .analyze()
              ).violations,
            ).toEqual([]);
            if (process.env.STEMMA_SCREENSHOT)
              await it.page.screenshot({ path: process.env.STEMMA_SCREENSHOT });
          } else {
            expect(caption).toContain("The original is not highlighted.");
            expect(await it.page.locator(".stemma-estimate").count()).toBe(0);
          }
          expect(it.wrong).toEqual([]);
        } finally {
          await it.context.close();
          await it.run.stop();
        }
      }
    }, 180_000);

    test("US-123-AC2, AC4 and AC5: the page says why nothing is marked, for invisible text that is no scan's, covered words, other text, and a page image", async () => {
      const picture = stream(
        "/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode",
        "f0>",
      );
      const words = "A scanned page of an invented book.";
      const unseen = rawPdf({
        content: `q 560 0 0 60 20 680 cm /Im Do Q\nBT 3 Tr ET\n${line(words)}`,
        resources: "/XObject << /Im 6 0 R >>",
        objects: [picture],
      });
      const covered = rawPdf({ content: `${line(words)}\n90 690 80 30 re f` });
      const other = await pageText(rawPdf({ content: line(words) }));
      const cases = [
        [
          "recognition_layer",
          unseen,
          undefined,
          "on a page that is not read as a scan",
        ],
        [
          "covered",
          covered,
          undefined,
          "Something else is painted over or under quoted words",
        ],
        [
          "text_differs",
          rawPdf({ content: line(words.replace("book", "tome")) }),
          other,
          "not exactly the source text’s page",
        ],
      ] as const;
      for (const [expected, bytes, text, why] of cases) {
        const it = await opened(await project(bytes, "scanned page", text), [
          folderOf({ "a.pdf": bytes }),
        ]);
        try {
          await it.go(`#/explore/stemma/Passage/${PASSAGES.one.id}`);
          expect(await settled(it.page)).toBe(expected);
          const caption = await figure(it.page)
            .locator("figcaption")
            .innerText();
          expect(caption).toContain("The original is not highlighted.");
          expect(caption).toContain(why);
          expect(await it.page.locator(".stemma-box").count()).toBe(0);
          expect(
            await it.page.locator("section.stemma-source mark").innerText(),
          ).toBe("scanned page");
          expect(it.wrong).toEqual([]);
        } finally {
          await it.context.close();
          await it.run.stop();
        }
      }
      const images = [0, 1, 2].map(originalPng);
      const it = await opened(writeOriginalsProject(imageTie(images)), [
        folderOf(
          Object.fromEntries(images.map((bytes, i) => [`${i}.png`, bytes])),
        ),
      ]);
      try {
        await it.go(`#/explore/stemma/Passage/${PASSAGES.one.id}`);
        expect(await settled(it.page)).toBe("page_image");
        expect(
          await figure(it.page).locator("figcaption").innerText(),
        ).toContain("A page image holds no word positions");
        expect(await it.page.locator(".stemma-box").count()).toBe(0);
      } finally {
        await it.context.close();
        await it.run.stop();
      }
    }, 180_000);

    test("US-123-AC6: boxes over nothing drawn, or for another page or file, are not shown", async () => {
      const dir = await project(FULL);
      const corpus = openCorpus(dir);
      const data = servedData(corpus, {
        version: "0",
        manuscript: (exported) => manuscriptView(corpus, [], exported),
      });
      const answer = await answersOf(data);
      const verdict: Verdict = {
        state: "current",
        data_identity: data.data_identity,
        process: { ask: answer } as never,
      };
      const assets = await buildServed();
      const nowhere = { left: 0.7, top: 0.8, width: 0.2, height: 0.05 };
      const answers = [
        ["pixels_disagree", {}],
        ["failed", { page: 2 }],
        ["failed", { sha256: "0".repeat(64) }],
        [
          "pixels_disagree",
          {
            boxes: Array.from({ length: 500 }, () => ({
              left: 0,
              top: 0,
              width: 1,
              height: 1,
            })),
          },
        ],
      ] as const;
      for (const [expected, change] of answers) {
        const session = createSession(() => {});
        const server = await listen({
          assets,
          session,
          check: async () => verdict,
          originals: createOriginals(dir, [folderOf({ "a.pdf": FULL })]),
          highlighter: {
            place: async (target) => ({
              state: "boxes",
              sha256: target.sha256,
              page: target.page,
              page_count: target.page_count,
              boxes: [nowhere],
              ...(change as object),
            }),
            close: () => {},
          },
        });
        const it = await visit(`${server.address}#code=${session.code}`);
        try {
          await it.go(`#/explore/stemma/Passage/${PASSAGES.one.id}`);
          expect(await settled(it.page)).toBe(expected);
          expect(await it.page.locator(".stemma-box").count()).toBe(0);
          expect(
            await figure(it.page).locator("figcaption").innerText(),
          ).toContain("The original is not highlighted.");
        } finally {
          await it.context.close();
          await server.close();
        }
      }
    }, 120_000);
  },
);
