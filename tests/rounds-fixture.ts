// A taken-over project to work through in rounds: one invented Word chapter,
// taken over in this process. All text and every work in it is invented.
import { join } from "node:path";
import { runChecks } from "../packages/core/src/index.ts";
import { planTakeover } from "../packages/intake/src/index.ts";
import { type Corpus, loadCorpus } from "../packages/records/src/index.ts";
import { initProject, randomToken, readProject, withWriteLock, writeStaged } from "../packages/workspace/src/index.ts";
import { temporary, zip } from "./helpers.ts";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const run = (text: string) => `<w:r><w:t xml:space="preserve">${escape(text)}</w:t></w:r>`;
export const paragraph = (inner: string, style = "") => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${inner}</w:p>`;
export const text = (value: string, style = "") => paragraph(run(value), style);
export const footnoted = (value: string, id: number) => paragraph(`${run(value)}<w:r><w:footnoteReference w:id="${id}"/></w:r>`);
export const references = (...entries: string[]) => text("References", "H1") + entries.map((e) => text(e)).join("");

export function docx(body: string, footnotes: Record<number, string> = {}): Uint8Array {
  return zip({
    "word/document.xml": `<w:document ${W}><w:body>${body}</w:body></w:document>`,
    "word/styles.xml": `<w:styles ${W}><w:style w:styleId="H1"><w:name w:val="heading 1"/></w:style></w:styles>`,
    "word/footnotes.xml": `<w:footnotes ${W}>${Object.entries(footnotes).map(([id, value]) => `<w:footnote w:id="${id}">${text(value)}</w:footnote>`).join("")}</w:footnotes>`,
  });
}

export interface Project { root: string }

export function newProject(): Project {
  const root = join(temporary(), "reef");
  initProject(root);
  return { root };
}

export function takeOver(project: Project, name: string, bytes: Uint8Array): void {
  withWriteLock(project.root, () => {
    const content = readProject(project.root);
    const plan = planTakeover({ content, file: { name, bytes }, actor: { kind: "software", name: "test" }, now: new Date("2026-01-05T09:00:00Z"), token: randomToken, version: "0.0.0" });
    if (plan.status !== "imported") throw new Error(plan.status);
    writeStaged(project.root, plan.files, new Map([["stemma.json", content.settings.bytes!]].filter(([path]) => plan.files.some((f) => f.path === path)) as [string, Uint8Array][]));
  });
}

export const corpusOf = (project: Project): Corpus => loadCorpus(readProject(project.root));
export const resultsOf = (corpus: Corpus) => runChecks(corpus, {}).body.results;
