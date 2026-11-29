// How the served page gets a typeset PDF (CONTRACT-005 M, "Typeset pages"): the
// bytes come as a signed call with a proved answer, are checked against the
// digest asked for, and are drawn by the same pdf.js, with the same limits, as
// an original. One PDF is held at a time.
import { CannotDraw, type PdfEngine, type PdfPages } from "./pdf-engine.ts";
import type { PageData } from "./Pages.tsx";
import { CallFailed, type Read, type Server } from "./remote.ts";

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");

export function pageData(server: Server, read: Read, engine: PdfEngine, lost: (error: CallFailed) => void): PageData & { close(): void } {
  let held: { key: string; pdf: Promise<PdfPages> } | undefined;
  const told = async <T,>(call: Promise<T>): Promise<T> => {
    try {
      return await call;
    } catch (error) {
      if (error instanceof CallFailed && error.trouble !== "failed") lost(error);
      throw error;
    }
  };
  const close = () => {
    void held?.pdf.then((pdf) => pdf.close(), () => {});
    held = undefined;
  };
  const open = async (kind: string, sha256: string): Promise<PdfPages> => {
    const bytes = await told(server.bytes("/api/pages-pdf", { kind, sha256 }));
    if (hex(await crypto.subtle.digest("SHA-256", bytes)) !== sha256) throw new CannotDraw("What arrived is not the PDF asked for, so it is not drawn.");
    return engine.open(bytes, (name) => told(server.bytes("/pdfjs-data", { name })));
  };
  return {
    read,
    pdf(kind, sha256) {
      const key = `${kind} ${sha256}`;
      if (held?.key !== key) {
        close();
        const mine = (held = { key, pdf: open(kind, sha256) });
        mine.pdf.catch(() => held === mine && (held = undefined));
      }
      return held!.pdf;
    },
    close,
  };
}
