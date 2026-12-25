import { assetDirectory, unreadable } from "./index.ts";
import { openPdf } from "./pdf-open.ts";

export interface PdfFigure {
  pages: number;
  width: number;
  height: number;
  picturesOnly: boolean;
  pictures: number;
  unembedded: string[];
}

export async function readPdfFigure(bytes: Uint8Array): Promise<PdfFigure> {
  const { pdfjs, task } = await openPdf(bytes, assetDirectory(), true, true);
  try {
    const document = await task.promise;
    const page = await document.getPage(1);
    const { width, height } = page.getViewport({ scale: 1 });
    const operators = await page.getOperatorList();
    const { OPS } = pdfjs;
    const paints = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObject]);
    const pictures = operators.fnArray.filter((fn) => paints.has(fn)).length;
    const draws = operators.fnArray.some((fn) => fn === OPS.constructPath || fn === OPS.showText || fn === OPS.shadingFill);
    const fonts = new Set(operators.fnArray.flatMap((fn, i) => (fn === OPS.setFont ? [String(operators.argsArray[i][0])] : [])));
    const unembedded = [...fonts].flatMap((id) => {
      const font = page.commonObjs.has(id) ? page.commonObjs.get(id) as { name?: string; missingFile?: boolean } : undefined;
      return font?.missingFile ? [font.name ?? "an unnamed font"] : [];
    });
    return { pages: document.numPages, width, height, picturesOnly: pictures > 0 && !draws, pictures, unembedded: [...new Set(unembedded)].sort() };
  } catch (error) {
    throw unreadable(error);
  } finally {
    await task.destroy();
  }
}
