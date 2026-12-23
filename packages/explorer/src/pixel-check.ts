import type { HighlightBox } from "../../core/src/highlight.ts";

const MOST_DRAWINGS = 3;

export interface Drawn {
  width: number;
  height: number;
  getContext(kind: "2d"): { getImageData(x: number, y: number, width: number, height: number): { data: ArrayLike<number> } } | null;
}

function inEveryBox(canvas: Drawn, boxes: HighlightBox[], passes: (data: ArrayLike<number>) => boolean): boolean {
  const context = canvas.getContext("2d");
  if (!context) return false;
  const places = boxes.map((box) => {
    const left = Math.max(0, Math.floor(box.left * canvas.width));
    const top = Math.max(0, Math.floor(box.top * canvas.height));
    return { left, top, width: Math.min(canvas.width - left, Math.ceil(box.width * canvas.width)), height: Math.min(canvas.height - top, Math.ceil(box.height * canvas.height)) };
  });
  if (places.some((p) => p.width < 1 || p.height < 1)) return false;
  if (places.reduce((sum, p) => sum + p.width * p.height, 0) > MOST_DRAWINGS * canvas.width * canvas.height) return false;
  return places.every((p) => passes(context.getImageData(p.left, p.top, p.width, p.height).data));
}

const brightness = (data: ArrayLike<number>, at: number): number => 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;

export const drawnIn = (canvas: Drawn, boxes: HighlightBox[]): boolean => inEveryBox(canvas, boxes, (data) => {
  let dark = 0;
  let light = 0;
  for (let i = 0; i < data.length; i += 4) {
    const found = brightness(data, i);
    if (found < 175) dark++;
    else if (found > 215) light++;
  }
  const pixels = data.length / 4;
  return dark > pixels * 0.01 && light > pixels * 0.2;
});

export const markedIn = (canvas: Drawn, boxes: HighlightBox[]): boolean => inEveryBox(canvas, boxes, (data) => {
  const counts = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) counts[Math.min(255, Math.round(brightness(data, i)))]!++;
  const pixels = data.length / 4;
  let paper = 0;
  for (let seen = counts[0]!; seen <= Math.floor(pixels * 0.9); seen += counts[++paper]!);
  let ink = 0;
  let around = 0;
  for (let level = 0; level < 256; level++) {
    if (level < paper - 60) ink += counts[level]!;
    if (level > paper - 30) around += counts[level]!;
  }
  return ink > pixels * 0.02 && around > pixels * 0.2;
});
