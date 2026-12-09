// `spot-check`: deterministic author working PDF showing original source pages
// with Stemma's SHA-256-verified highlights or labelled dashed scan estimates
// (CONTRACT-002 B; CONTRACT-005 M, "Highlighting on originals").
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import {
  type Highlight, type HighlightTarget, InvalidInput, MOST_ORIGINAL_BYTES, noHighlight, originalPage, SourceTexts,
  SourceViews, type SourceView, targetRanges, textOriginals,
} from "@stemma/core";
import { citedPages } from "../../core/src/checks/locators.ts";
import { anchorsOf } from "../../core/src/passages.ts";
import { compileTypst, obtainTypst, type SpotCheckItem, type SpotCheckPage, spotCheckTypst, TYPST_VERSION } from "@stemma/publish";
import { blockText, idOf, isObject, isRetired } from "@stemma/records";
import { createHighlighter, createOriginals, resolveProjectOriginals } from "@stemma/server";
import { checkNewFile, checkOutputDirectory, projectRelative, RefusedOutput, writeOutputFiles } from "@stemma/workspace";
import { highlightCommand } from "./browse.ts";
import { typstFailure } from "./chapter-build.ts";
import { CommandError, emit, openCorpus, type Options, requireProject, usageError, VERSION } from "./context.ts";
import { storeForChecks } from "./restricted-store.ts";

const DEFAULT_OUT = "build/spot-check/spot-check.pdf";
const WORDS_AROUND = 240;
const FALLBACK_TEXT_LIMIT = 4_000;

function workLabel(view: SourceView): string {
  const w = view.work;
  if (!w) return "Unknown source";
  const name = w.title ? `${w.key ? `${w.key} — ` : ""}${w.title}` : w.key ?? w.id;
  return w.part_of?.title ? `${name} (in ${w.part_of.title})` : name;
}

function formatViewLocator(view: SourceView): string | undefined {
  return view.locator ? `${view.locator.label} ${view.locator.value}` : undefined;
}

/** Verifies the leading magic bytes match the recorded image media type. */
function validImageMagic(bytes: Buffer, mediaType: string): boolean {
  if (mediaType === "image/png") {
    return bytes.length >= 8
      && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }
  if (mediaType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return false;
}

function validPdfMagic(bytes: Buffer): boolean {
  return bytes.length >= 5 && bytes.subarray(0, 5).toString("latin1") === "%PDF-";
}

function partPlainText(part: { blocks: { content: string }[] }): string {
  const text = part.blocks.map((b) => blockText(b as never)).join("\n\n").trim();
  return text.length > FALLBACK_TEXT_LIMIT ? `${text.slice(0, FALLBACK_TEXT_LIMIT)}…` : text;
}

/** Tests whether Typst can embed one specific asset/page so one bad original never kills the whole packet. */
function assetEmbedsCleanly(typst: string, workDir: string, asset: { file: string; kind: "pdf" | "image"; page?: number }): string | undefined {
  const probeTyp = join(workDir, "probe.typ");
  const probePdf = join(workDir, "probe.pdf");
  const call = asset.kind === "pdf"
    ? `#image(${JSON.stringify(asset.file)}, page: ${asset.page ?? 1}, width: 50%)\n`
    : `#image(${JSON.stringify(asset.file)}, width: 50%)\n`;
  writeFileSync(probeTyp, call);
  try {
    compileTypst(typst, workDir, probeTyp, probePdf);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message.split("\n")[0] : "Typst could not embed the original page.";
  } finally {
    rmSync(probeTyp, { force: true });
    rmSync(probePdf, { force: true });
  }
}

export async function spotCheckCommand(options: Options, ids: string[]): Promise<number> {
  if (ids.length === 0) throw usageError("spot-check needs at least one citation or passage ID.");
  const root = requireProject(options);
  const explicitOut = options.out !== undefined;
  const outArg = options.out ?? DEFAULT_OUT;
  if (!/\.pdf$/i.test(outArg)) {
    throw new CommandError(5, "refused_path", `Cannot write a spot-check PDF at ${outArg}: the output path must end in .pdf. Nothing was written.`);
  }
  const outFull = resolve(root, outArg);
  const outDir = dirname(outFull);
  const outName = basename(outFull);
  try {
    // Must be git-ignored and outside records/, sources/, manuscript/, research/.
    checkOutputDirectory(root, outDir, [outName]);
    // Explicit --out never overwrites an existing file or symlink; only the default working path is replaced on rerun.
    if (explicitOut) checkNewFile(root, outFull);
  } catch (error) {
    if (error instanceof RefusedOutput) {
      throw new CommandError(5, "refused_path", `Cannot write a spot-check PDF at ${outArg}: ${error.message} Nothing was written.`);
    }
    throw error;
  }
  const rel = projectRelative(root, outArg) || outArg;

  // Validate all requested IDs before checking STEMMA_DATA so bad IDs always exit 5 cleanly and report all at once.
  const corpus = openCorpus(root);
  const badIds = ids.filter((id) => {
    const kind = corpus.byId.get(id)?.data?.kind;
    return kind !== "citation" && kind !== "passage";
  });
  if (badIds.length > 0) {
    throw new InvalidInput(`${badIds.map((id) => JSON.stringify(id)).join(", ")} ${badIds.length === 1 ? "is" : "are"} not citation or passage record(s) in this project.`);
  }

  const dataDir = process.env.STEMMA_DATA;
  if (!dataDir) {
    throw new CommandError(4, "no_data_directory", "The plugin's data directory is not known, so the pinned Typst cannot be found or fetched. Run Stemma through its launcher.");
  }

  const typst = await obtainTypst(dataDir, (line) => process.stderr.write(`${line}\n`));

  const views = new SourceViews(corpus);
  const texts = new SourceTexts(corpus);
  const textOrig = textOriginals(corpus);
  const places = await resolveProjectOriginals(dataDir, root, options.originals ?? []);
  const originals = createOriginals(root, places.places);
  const highlighter = createHighlighter(highlightCommand());
  const workDir = mkdtempSync(join(tmpdir(), "stemma-spot-check-"));
  // Store only on-disk filename and kind (not 256 MiB Buffers) to keep memory bounded across items.
  const assetBySha = new Map<string, { file: string; kind: "pdf" | "image"; size: number }>();
  const unreadableSha = new Map<string, string>();
  let nextAsset = 0;

  try {
    const items: SpotCheckItem[] = [];
    for (const id of ids) {
      const record = corpus.byId.get(id)!;
      const kind = record.data!.kind as "citation" | "passage";
      const view = views.view(kind === "citation" ? { kind: "citation", id } : { kind: "passage", id });
      const pages: SpotCheckPage[] = [];
      let missingPages: string[] | undefined;

      interface PageEntry {
        textId: string;
        index: number;
        label?: string;
        passageId?: string;
        before?: string;
        quoted?: string;
        after?: string;
      }
      const entries: PageEntry[] = [];
      if (view.state === "highlighted" && view.source_text && view.segments.length > 0) {
        const passageId = kind === "passage" ? id : view.passages[0]?.passage;
        for (const seg of view.segments) {
          entries.push({
            textId: view.source_text.id,
            index: seg.index,
            ...(seg.printed_label ? { label: seg.printed_label } : {}),
            ...(passageId ? { passageId } : {}),
            before: seg.before,
            quoted: seg.quoted,
            after: seg.after,
          });
        }
      } else if (kind === "citation" && view.state === "highlighted" && view.passages.length > 0) {
        for (const pointer of view.passages) {
          const pv = views.view({ kind: "passage", id: pointer.passage });
          if (pv.state !== "highlighted" || !pv.source_text) continue;
          for (const seg of pv.segments) {
            entries.push({
              textId: pv.source_text.id,
              index: seg.index,
              ...(seg.printed_label ? { label: seg.printed_label } : {}),
              passageId: pointer.passage,
              before: seg.before,
              quoted: seg.quoted,
              after: seg.after,
            });
          }
        }
      } else if (kind === "citation" && view.work?.id && isObject(record.data!.locator)) {
        const wanted = citedPages(record.data!.locator);
        if (wanted && wanted.length > 0) {
          const wantedSet = new Set(wanted);
          const candidateSources = [view.work.id, ...(view.work.part_of?.id ? [view.work.part_of.id] : [])];
          for (const srcId of candidateSources) {
            for (const tv of texts.of(srcId).views) {
              if (!tv.paged) continue;
              const textId = idOf(tv.loaded.manifest);
              if (!textId) continue;
              const foundLabels = new Set<string>();
              for (const part of tv.parts) {
                if (part.label !== undefined && wantedSet.has(part.label)) {
                  foundLabels.add(part.label);
                  entries.push({
                    textId,
                    index: part.index,
                    label: part.label,
                    before: partPlainText(part as unknown as { blocks: { content: string }[] }),
                  });
                }
              }
              if (entries.length > 0) {
                const absent = wanted.filter((p) => !foundLabels.has(p));
                if (absent.length > 0) missingPages = absent;
                break;
              }
            }
            if (entries.length > 0) break;
          }
        }
      }

      for (const entry of entries) {
        const info = textOrig[entry.textId];
        const orig = info ? originalPage(info, entry.index) : { state: "none" as const, reason: "no_page_mapping" as const, why: "No source text record was found for this part." };
        const fallbackFields = {
          source_text: entry.textId,
          ...(entry.label ? { label: entry.label } : {}),
          ...(entry.before !== undefined ? { before: entry.before } : {}),
          ...(entry.quoted !== undefined ? { quoted: entry.quoted } : {}),
          ...(entry.after !== undefined ? { after: entry.after } : {}),
        };
        if (orig.state === "none") {
          pages.push({
            index: entry.index,
            ...fallbackFields,
            original_state: orig.reason,
            original_why: orig.why,
            highlight: noHighlight("no_pdf_page"),
          });
          continue;
        }
        if (orig.size > MOST_ORIGINAL_BYTES) {
          pages.push({
            index: entry.index,
            ...fallbackFields,
            original_state: "too_large",
            original_why: `The original file exceeds the ${MOST_ORIGINAL_BYTES} byte limit.`,
            highlight: noHighlight("too_large"),
          });
          continue;
        }

        const cachedBad = unreadableSha.get(orig.sha256);
        if (cachedBad !== undefined) {
          pages.push({
            index: entry.index,
            ...fallbackFields,
            original_state: "unreadable",
            original_why: cachedBad,
            highlight: noHighlight("unreadable"),
          });
          continue;
        }

        let loaded = assetBySha.get(orig.sha256);
        if (!loaded) {
          const found = await originals.read(orig.sha256, orig.size);
          if ("refused" in found) {
            const state = found.refused === "original_changed" ? "changed" : "not_held";
            pages.push({
              index: entry.index,
              ...fallbackFields,
              original_state: state,
              original_why: state === "changed"
                ? "A file of the recorded size was found, but its SHA-256 differs from the recorded original."
                : "No file with the recorded SHA-256 was found in .stemma/originals/, in saved places (`originals add`), or in the --originals folders.",
              highlight: noHighlight(state),
            });
            continue;
          }
          if (orig.state === "pdf" && !validPdfMagic(found.bytes)) {
            const why = "The recorded original does not start with a PDF header, so it cannot be embedded.";
            unreadableSha.set(orig.sha256, why);
            pages.push({ index: entry.index, ...fallbackFields, original_state: "unreadable", original_why: why, highlight: noHighlight("unreadable") });
            continue;
          }
          if (orig.state === "image" && !validImageMagic(found.bytes, orig.media_type)) {
            const why = `The original's bytes do not match its recorded media type (${orig.media_type}), so it cannot be embedded.`;
            unreadableSha.set(orig.sha256, why);
            pages.push({ index: entry.index, ...fallbackFields, original_state: "unreadable", original_why: why, highlight: noHighlight("unreadable") });
            continue;
          }
          const ext = orig.state === "pdf" ? "pdf" : orig.media_type === "image/png" ? "png" : "jpg";
          const file = `orig-${nextAsset++}.${ext}`;
          writeFileSync(join(workDir, file), found.bytes);
          loaded = { file, kind: orig.state, size: orig.size };
          assetBySha.set(orig.sha256, loaded);
        }

        const asset = { file: loaded.file, kind: orig.state, ...(orig.state === "pdf" ? { page: orig.page } : {}) };
        let highlight: Highlight;
        let refusedEmbedWhy: string | undefined;

        if (orig.state === "image") {
          highlight = noHighlight("page_image");
        } else if (!entry.passageId) {
          highlight = noHighlight("no_segment");
        } else {
          const passageRec = corpus.byId.get(entry.passageId)?.data;
          const tv = texts.view(entry.textId);
          const anchor = passageRec && !isRetired(passageRec) ? anchorsOf(passageRec).find((a) => a.index === entry.index) : undefined;
          const ranges = tv && anchor ? targetRanges(tv, anchor.index, anchor.stream, anchor.start, anchor.end) : { refused: "no_segment" as const };
          if ("refused" in ranges && ranges.refused === "no_segment") {
            highlight = noHighlight("no_segment");
          } else {
            // Mirror server/answers.ts: pass `unsupported_text` / `hyphen_split` with words so the highlighter can attempt a scan estimate.
            const target: HighlightTarget = {
              sha256: orig.sha256,
              size: orig.size,
              page: orig.page,
              page_count: orig.page_count,
              ...("ranges" in ranges
                ? { text_sha256: ranges.text_sha256, ranges: ranges.ranges, ...(ranges.unspaced ? { unspaced: true } : {}) }
                : { text_sha256: "", ranges: [] }),
              ...("refused" in ranges ? { refused: ranges.refused as "hyphen_split" | "unsupported_text" } : {}),
              ...(entry.quoted !== undefined
                ? { words: { quoted: entry.quoted, before: (entry.before ?? "").slice(-WORDS_AROUND), after: (entry.after ?? "").slice(0, WORDS_AROUND) } }
                : {}),
            };
            const filePath = join(workDir, loaded.file);
            highlight = await highlighter.place(target, async () => ({ bytes: readFileSync(filePath), release() {} }));
            // CONTRACT-005 M: a PDF whose page count differs from the record, or that is unreadable, shows no page.
            if (highlight.state === "none" && (highlight.reason === "page_count" || highlight.reason === "unreadable")) {
              refusedEmbedWhy = highlight.why;
            }
          }
        }

        // Verify Typst can actually embed this page (catches encrypted PDFs, page count mismatch on unlinked pages, or corrupt images).
        if (!refusedEmbedWhy) {
          const probeErr = assetEmbedsCleanly(typst, workDir, asset);
          if (probeErr !== undefined) {
            refusedEmbedWhy = `The original page could not be embedded by Typst (${probeErr}). Showing converted source text instead.`;
          }
        }

        if (refusedEmbedWhy) {
          pages.push({
            index: entry.index,
            ...fallbackFields,
            original_state: "unreadable",
            original_why: refusedEmbedWhy,
            highlight: highlight.state === "none" ? highlight : noHighlight("unreadable"),
          });
          continue;
        }

        pages.push({
          index: entry.index,
          ...fallbackFields,
          asset,
          original_state: orig.state,
          highlight,
        });
      }

      const loc = formatViewLocator(view);
      const passageQuoted = entries.map((e) => e.quoted).filter((q): q is string => Boolean(q)).join(" … ");
      const quotation = view.citation?.quotation ?? (passageQuoted || undefined);
      items.push({
        id,
        kind,
        work: workLabel(view),
        ...(loc ? { locator: loc } : {}),
        ...(view.citation?.sentence ? { sentence: view.citation.sentence } : {}),
        ...(quotation ? { quotation } : {}),
        view_state: view.state,
        view_why: view.why,
        ...(missingPages ? { missing_pages: missingPages } : {}),
        pages,
      });
    }

    const typSource = spotCheckTypst(items, { ...(options.note ? { note: options.note } : {}), stemmaVersion: VERSION });
    const typPath = join(workDir, "spot-check.typ");
    const pdfTemp = join(workDir, "spot-check.pdf");
    writeFileSync(typPath, typSource);

    try {
      compileTypst(typst, workDir, typPath, pdfTemp);
    } catch (error) {
      throw typstFailure(error, "No spot-check PDF was written.", corpus, storeForChecks(options, root, corpus)) ?? error;
    }

    writeOutputFiles(outDir, [{ name: outName, content: [new Uint8Array(readFileSync(pdfTemp))] }]);

    const summaryItems = items.map((item) => ({
      id: item.id,
      kind: item.kind,
      work: item.work,
      ...(item.locator ? { locator: item.locator } : {}),
      view_state: item.view_state,
      view_why: item.view_why,
      ...(item.missing_pages ? { missing_pages: item.missing_pages } : {}),
      pages: item.pages.map((p) => ({
        index: p.index,
        ...(p.label ? { label: p.label } : {}),
        ...(p.source_text ? { source_text: p.source_text } : {}),
        original_state: p.original_state,
        ...(p.original_why ? { original_why: p.original_why } : {}),
        highlight_state: p.highlight.state,
        boxes: p.highlight.state === "none" ? 0 : p.highlight.boxes.length,
        ...(p.highlight.state === "estimate" ? { method: p.highlight.method } : {}),
        ...(p.highlight.state === "none" ? { reason: p.highlight.reason } : {}),
      })),
    }));

    const lines = [
      `Wrote spot-check working PDF to ${rel} with Typst ${TYPST_VERSION} (${items.length} item(s)).`,
      "Author working packet only: it embeds original source pages (which may hold restricted positions, personal download stamps, or copyrighted material) and is not a reviewer package.",
      ...places.warnings.map((w) => `WARNING originals_place: ${w}`),
      ...summaryItems.map((it) => {
        const whyNote = it.view_state !== "highlighted" ? ` [${it.view_state}: ${it.view_why}]` : "";
        const missingNote = it.missing_pages ? ` (missing cited pages: ${it.missing_pages.join(", ")})` : "";
        const desc = it.pages.length === 0
          ? `no source page${whyNote}`
          : `${it.pages.map((p) => {
              const label = p.label ? `p. ${p.label}` : `part ${p.index}`;
              return `${label}: original=${p.original_state}, highlight=${p.highlight_state}${p.boxes > 0 ? ` (${p.boxes} box(es))` : p.reason ? ` (${p.reason})` : ""}`;
            }).join("; ")}${whyNote}${missingNote}`;
        return `  ${it.id}: ${desc}`;
      }),
    ];
    emit(options, { pdf: rel, typst: TYPST_VERSION, items: summaryItems, warnings: places.warnings }, `${lines.join("\n")}\n`);
    return 0;
  } finally {
    highlighter.close();
    rmSync(workDir, { recursive: true, force: true });
  }
}
