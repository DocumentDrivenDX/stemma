// `spot-check`: deterministic author working PDF showing original source pages
// with Stemma's SHA-256-verified highlights or labelled dashed scan estimates
// (CONTRACT-002 B; CONTRACT-005 M, "Highlighting on originals").
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  type Highlight, type HighlightTarget, InvalidInput, noHighlight, originalPage, SourceTexts, SourceViews, type SourceView,
  targetRanges, textOriginals,
} from "@stemma/core";
import { citedPages } from "../../core/src/checks/locators.ts";
import { anchorsOf } from "../../core/src/passages.ts";
import { compileTypst, obtainTypst, type SpotCheckItem, type SpotCheckPage, spotCheckTypst, TYPST_VERSION } from "@stemma/publish";
import { idOf, isObject, isRetired } from "@stemma/records";
import { createHighlighter, createOriginals, originalPlaces } from "@stemma/server";
import { projectRelative, safeTarget } from "@stemma/workspace";
import { highlightCommand } from "./browse.ts";
import { typstFailure } from "./chapter-build.ts";
import { CommandError, emit, openCorpus, type Options, requireProject, usageError, VERSION } from "./context.ts";
import { storeForChecks } from "./restricted-store.ts";

const RESERVED = /^(?:(?:records|sources|manuscript|\.stemma|\.git)(?:\/|$)|(?:stemma\.json|rules\.md)$)/;
const MAX_ORIGINAL_BYTES = 256 * 1024 * 1024;

function workLabel(view: SourceView): string {
  const w = view.work;
  if (!w) return "Unknown source";
  const name = w.title ? `${w.key ? `${w.key} — ` : ""}${w.title}` : w.key ?? w.id;
  return w.part_of?.title ? `${name} (in ${w.part_of.title})` : name;
}

function formatViewLocator(view: SourceView): string | undefined {
  return view.locator ? `${view.locator.label} ${view.locator.value}` : undefined;
}

export async function spotCheckCommand(options: Options, ids: string[]): Promise<number> {
  if (ids.length === 0) throw usageError("spot-check needs at least one citation or passage ID.");
  const root = requireProject(options);
  const outArg = options.out ?? "build/spot-check/spot-check.pdf";
  const rel = projectRelative(root, outArg);
  if (rel === "" || RESERVED.test(rel)) {
    throw new CommandError(5, "refused_path", `Cannot write a spot-check PDF at ${rel || "."}: choose a file outside records/, sources/, manuscript/, .stemma/, stemma.json, and rules.md. Nothing was written.`);
  }
  const outFull = safeTarget(root, rel);

  const dataDir = process.env.STEMMA_DATA;
  if (!dataDir) {
    throw new CommandError(4, "no_data_directory", "The plugin's data directory is not known, so the pinned Typst cannot be found or fetched. Run Stemma through its launcher.");
  }

  const corpus = openCorpus(root);
  const views = new SourceViews(corpus);
  const texts = new SourceTexts(corpus);
  const textOrig = textOriginals(corpus);
  const places = await originalPlaces(root, options.originals ?? []);
  const originals = createOriginals(root, places.places);
  const highlighter = createHighlighter(highlightCommand());
  const workDir = mkdtempSync(join(tmpdir(), "stemma-spot-check-"));
  const assetBySha = new Map<string, { file: string; kind: "pdf" | "image"; bytes: Buffer }>();
  let nextAsset = 0;

  try {
    const items: SpotCheckItem[] = [];
    for (const id of ids) {
      const record = corpus.byId.get(id);
      const kind = record?.data?.kind;
      if (kind !== "citation" && kind !== "passage") {
        throw new InvalidInput(`${JSON.stringify(id)} is not a citation or passage record in this project.`);
      }
      const view = views.view(kind === "citation" ? { kind: "citation", id } : { kind: "passage", id });
      const pages: SpotCheckPage[] = [];

      // Collect page parts: highlighted segments from the view, or fallback to cited page labels for an unlinked citation.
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
      } else if (kind === "citation" && view.work?.id && isObject(record?.data?.locator)) {
        const wanted = citedPages(record.data.locator);
        if (wanted && wanted.length > 0) {
          const wantedSet = new Set(wanted);
          for (const tv of texts.of(view.work.id).views) {
            if (!tv.paged) continue;
            const textId = idOf(tv.loaded.manifest);
            if (!textId) continue;
            for (const part of tv.parts) {
              if (part.label !== undefined && wantedSet.has(part.label)) {
                entries.push({ textId, index: part.index, label: part.label });
              }
            }
            if (entries.length > 0) break;
          }
        }
      }

      for (const entry of entries) {
        const info = textOrig[entry.textId];
        const orig = info ? originalPage(info, entry.index) : { state: "none" as const, reason: "no_page_mapping" as const, why: "No source text record was found for this part." };
        if (orig.state === "none") {
          pages.push({
            index: entry.index,
            ...(entry.label ? { label: entry.label } : {}),
            original_state: orig.reason,
            original_why: orig.why,
            highlight: noHighlight("no_pdf_page"),
            ...(entry.before !== undefined ? { before: entry.before } : {}),
            ...(entry.quoted !== undefined ? { quoted: entry.quoted } : {}),
            ...(entry.after !== undefined ? { after: entry.after } : {}),
          });
          continue;
        }
        if (orig.size > MAX_ORIGINAL_BYTES) {
          pages.push({
            index: entry.index,
            ...(entry.label ? { label: entry.label } : {}),
            original_state: "too_large",
            original_why: "The original file exceeds the 256 MiB limit.",
            highlight: noHighlight("too_large"),
            ...(entry.before !== undefined ? { before: entry.before } : {}),
            ...(entry.quoted !== undefined ? { quoted: entry.quoted } : {}),
            ...(entry.after !== undefined ? { after: entry.after } : {}),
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
              ...(entry.label ? { label: entry.label } : {}),
              original_state: state,
              original_why: state === "changed"
                ? "A file of the recorded size was found, but its SHA-256 differs from the recorded original."
                : "No file with the recorded SHA-256 was found in .stemma/originals/ or in the --originals folders.",
              highlight: noHighlight(state),
              ...(entry.before !== undefined ? { before: entry.before } : {}),
              ...(entry.quoted !== undefined ? { quoted: entry.quoted } : {}),
              ...(entry.after !== undefined ? { after: entry.after } : {}),
            });
            continue;
          }
          const ext = orig.state === "pdf" ? "pdf" : orig.media_type === "image/png" ? "png" : "jpg";
          const file = `orig-${nextAsset++}.${ext}`;
          writeFileSync(join(workDir, file), found.bytes);
          loaded = { file, kind: orig.state, bytes: found.bytes };
          assetBySha.set(orig.sha256, loaded);
        }

        let highlight: Highlight;
        if (orig.state === "image") {
          highlight = noHighlight("page_image");
        } else if (!entry.passageId) {
          highlight = noHighlight("no_segment");
        } else {
          const passageRec = corpus.byId.get(entry.passageId)?.data;
          const tv = texts.view(entry.textId);
          const anchor = passageRec && !isRetired(passageRec) ? anchorsOf(passageRec).find((a) => a.index === entry.index) : undefined;
          const ranges = tv && anchor ? targetRanges(tv, anchor.index, anchor.stream, anchor.start, anchor.end) : { refused: "no_segment" as const };
          if ("refused" in ranges && !("text_sha256" in ranges)) {
            highlight = noHighlight(ranges.refused);
          } else {
            const target: HighlightTarget = {
              sha256: orig.sha256,
              size: orig.size,
              page: orig.page,
              page_count: orig.page_count,
              text_sha256: ranges.text_sha256,
              ranges: ranges.ranges,
              ...(ranges.unspaced ? { unspaced: true } : {}),
              ...("refused" in ranges ? { refused: ranges.refused } : {}),
              ...(entry.quoted !== undefined ? { words: { quoted: entry.quoted, before: entry.before ?? "", after: entry.after ?? "" } } : {}),
            };
            const bytes = loaded.bytes;
            highlight = await highlighter.place(target, async () => ({ bytes, release() {} }));
          }
        }

        pages.push({
          index: entry.index,
          ...(entry.label ? { label: entry.label } : {}),
          asset: { file: loaded.file, kind: orig.state, ...(orig.state === "pdf" ? { page: orig.page } : {}) },
          original_state: orig.state,
          highlight,
          ...(entry.before !== undefined ? { before: entry.before } : {}),
          ...(entry.quoted !== undefined ? { quoted: entry.quoted } : {}),
          ...(entry.after !== undefined ? { after: entry.after } : {}),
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
        pages,
      });
    }

    const typSource = spotCheckTypst(items, { ...(options.note ? { note: options.note } : {}), stemmaVersion: VERSION });
    const typPath = join(workDir, "spot-check.typ");
    const pdfTemp = join(workDir, "spot-check.pdf");
    writeFileSync(typPath, typSource);

    try {
      const typst = await obtainTypst(dataDir, (line) => process.stderr.write(`${line}\n`));
      compileTypst(typst, workDir, typPath, pdfTemp);
    } catch (error) {
      throw typstFailure(error, "No spot-check PDF was written.", corpus, storeForChecks(options, root, corpus)) ?? error;
    }

    mkdirSync(dirname(outFull), { recursive: true });
    const staged = `${outFull}.tmp`;
    writeFileSync(staged, readFileSync(pdfTemp));
    renameSync(staged, outFull);

    const summaryItems = items.map((item) => ({
      id: item.id,
      kind: item.kind,
      work: item.work,
      ...(item.locator ? { locator: item.locator } : {}),
      view_state: item.view_state,
      pages: item.pages.map((p) => ({
        index: p.index,
        ...(p.label ? { label: p.label } : {}),
        original_state: p.original_state,
        highlight_state: p.highlight.state,
        boxes: p.highlight.state === "none" ? 0 : p.highlight.boxes.length,
        ...(p.highlight.state === "estimate" ? { method: p.highlight.method } : {}),
        ...(p.highlight.state === "none" ? { reason: p.highlight.reason } : {}),
      })),
    }));

    const lines = [
      `Wrote spot-check working PDF to ${rel} with Typst ${TYPST_VERSION} (${items.length} item(s)).`,
      "Author working packet only: it embeds original source pages and is not a reviewer package.",
      ...places.warnings.map((w) => `WARNING originals_place: ${w}`),
      ...summaryItems.map((it) => {
        const desc = it.pages.length === 0
          ? `no source page (${it.view_state})`
          : it.pages.map((p) => {
              const label = p.label ? `p. ${p.label}` : `part ${p.index}`;
              return `${label}: original=${p.original_state}, highlight=${p.highlight_state}${p.boxes > 0 ? ` (${p.boxes} box(es))` : p.reason ? ` (${p.reason})` : ""}`;
            }).join("; ");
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
