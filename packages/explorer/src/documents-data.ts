// Where the documents view's data comes from: made in the page from the
// export's own graph and manuscript, or asked of the server, which makes the
// same from the same data and can also give a source file's whole text.
import type { DocumentText } from "../../core/src/document-text.ts";
import { type DocumentsPage, type EvidenceDocument, EvidenceDocuments, type GraphRecord } from "../../core/src/evidence-documents.ts";
import type { ManuscriptView } from "../../core/src/manuscript-view.ts";
import type { DocumentsData } from "./Documents.tsx";
import type { Read } from "./remote.ts";

/** The offline page's: made once, the first time the view asks. */
export function localDocuments(graphText: () => string, manuscript: ManuscriptView): DocumentsData {
  let made: EvidenceDocuments | undefined;
  const all = () => (made ??= new EvidenceDocuments((JSON.parse(graphText()) as { records: GraphRecord[] }).records, manuscript));
  return {
    list: async (asked) => all().page(asked),
    document: async (asked) => {
      const id = "id" in asked ? asked.id : all().sourceOf(asked.passage);
      return id === undefined ? undefined : all().document(id);
    },
    report: manuscript.state !== "none",
    chapters: manuscript.chapters !== undefined,
  };
}

/** The served page's. */
export function servedDocuments(read: Read, has: { report: boolean; chapters: boolean }): DocumentsData {
  return {
    list: ({ text, offset, limit }) => read<DocumentsPage>("/api/documents", { ...(text === "" ? {} : { text }), offset, limit }),
    document: async (asked) => (await read<EvidenceDocument | null>("/api/document", asked)) ?? undefined,
    text: (source, file) => read<DocumentText | null>("/api/document-text", { source, text: file }),
    ...has,
  };
}
