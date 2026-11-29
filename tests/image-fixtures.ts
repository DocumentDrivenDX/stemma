// Invented pictures for the image tests, written byte by byte so that they need
// no library or program. Each pictures a flat grey field or coloured blocks and
// nothing real. The metadata in them, a position included, is made up.
import { crc32 } from "node:zlib";
import { makePng } from "./png.ts";

const u16 = (n: number, little = false): Buffer => {
  const out = Buffer.alloc(2);
  if (little) out.writeUInt16LE(n);
  else out.writeUInt16BE(n);
  return out;
};
const u32 = (n: number, little = false): Buffer => {
  const out = Buffer.alloc(4);
  if (little) out.writeUInt32LE(n >>> 0);
  else out.writeUInt32BE(n >>> 0);
  return out;
};

/** The invented position the pictures say they were taken at, as degrees. */
export const POSITION = { latitude: 12.575, longitude: 45.2625 };
export const OWNER = "Invented Photographer";
export const SERIAL = "SN-000-INVENTED";

interface Entry { tag: number; type: number; count: number; value: Buffer }

const ascii = (tag: number, text: string): Entry => ({ tag, type: 2, count: text.length + 1, value: Buffer.from(`${text}\0`, "latin1") });
const short = (tag: number, n: number, little: boolean): Entry => ({ tag, type: 3, count: 1, value: u16(n, little) });
const long = (tag: number, n: number, little: boolean): Entry => ({ tag, type: 4, count: 1, value: u32(n, little) });
const rationals = (tag: number, values: [number, number][], little: boolean): Entry => ({
  tag, type: 5, count: values.length, value: Buffer.concat(values.flatMap(([a, b]) => [u32(a, little), u32(b, little)])),
});

/** One TIFF directory at `at`, with the values that do not fit in an entry after it. */
function directory(entries: Entry[], at: number, little: boolean): Buffer {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  let spill = at + 2 + sorted.length * 12 + 4;
  const rows: Buffer[] = [u16(sorted.length, little)];
  const rest: Buffer[] = [];
  for (const entry of sorted) {
    let held: Buffer;
    if (entry.value.length <= 4) held = Buffer.concat([entry.value, Buffer.alloc(4 - entry.value.length)]);
    else {
      held = u32(spill, little);
      const padded = entry.value.length % 2 ? Buffer.concat([entry.value, Buffer.alloc(1)]) : entry.value;
      rest.push(padded);
      spill += padded.length;
    }
    rows.push(u16(entry.tag, little), u16(entry.type, little), u32(entry.count, little), held);
  }
  return Buffer.concat([...rows, u32(0, little), ...rest]);
}

export interface Told { position?: boolean; owner?: boolean; serial?: boolean; orientation?: number }

/** An Exif block (the TIFF structure alone) saying what is asked. */
export function exifBlock(told: Told, little = false): Buffer {
  const head = Buffer.concat([Buffer.from(little ? "II" : "MM"), u16(42, little), u32(8, little)]);
  const build = (gpsAt: number, subAt: number) => directory([
    ...(told.orientation === undefined ? [] : [short(0x0112, told.orientation, little)]),
    ...(told.owner ? [ascii(0x013b, OWNER)] : []),
    ...(told.serial ? [long(0x8769, subAt, little)] : []),
    ...(told.position ? [long(0x8825, gpsAt, little)] : []),
  ], 8, little);
  const size = build(0, 0).length;
  const sub = told.serial ? directory([ascii(0xa431, SERIAL)], 8 + size, little) : Buffer.alloc(0);
  const gpsAt = 8 + size + sub.length;
  const gps = told.position
    ? directory([
      ascii(0x0001, "N"), rationals(0x0002, [[12, 1], [34, 1], [30, 1]], little),
      ascii(0x0003, "E"), rationals(0x0004, [[45, 1], [15, 1], [45, 1]], little),
    ], gpsAt, little)
    : Buffer.alloc(0);
  return Buffer.concat([head, build(gpsAt, 8 + size), sub, gps]);
}

const segment = (marker: number, data: Buffer): Buffer => Buffer.concat([Buffer.from([0xff, marker]), u16(data.length + 2), data]);

/**
 * A flat baseline JPEG of `width` by `height` pixels, grey unless four channels (CMYK) are asked for: every block holds
 * only a zero difference and the end mark, each coded in one bit.
 */
export function makeJpeg(width: number, height: number, told: Told & { comment?: string; xmp?: string; channels?: 1 | 4 } = {}): Uint8Array {
  const channels = Array.from({ length: told.channels ?? 1 }, (_, i) => i + 1);
  const blocks = Math.ceil(width / 8) * Math.ceil(height / 8) * channels.length;
  const scan = Buffer.alloc(Math.ceil((blocks * 2) / 8));
  const spare = scan.length * 8 - blocks * 2;
  if (spare > 0) scan[scan.length - 1] = (1 << spare) - 1;
  const huffman = (kind: number): Buffer => Buffer.from([kind, 1, ...new Array<number>(15).fill(0), 0]);
  const exif = told.position || told.owner || told.serial || told.orientation !== undefined;
  return new Uint8Array(Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])),
    ...(exif ? [segment(0xe1, Buffer.concat([Buffer.from("Exif\0\0", "latin1"), exifBlock(told)]))] : []),
    ...(told.xmp === undefined ? [] : [segment(0xe1, Buffer.from(`http://ns.adobe.com/xap/1.0/\0${told.xmp}`, "utf8"))]),
    ...(told.comment === undefined ? [] : [segment(0xfe, Buffer.from(told.comment, "utf8"))]),
    segment(0xdb, Buffer.from([0, ...new Array<number>(64).fill(1)])),
    segment(0xc0, Buffer.from([8, ...u16(height), ...u16(width), channels.length, ...channels.flatMap((id) => [id, 0x11, 0])])),
    segment(0xc4, huffman(0x00)),
    segment(0xc4, huffman(0x10)),
    segment(0xda, Buffer.from([channels.length, ...channels.flatMap((id) => [id, 0]), 0, 63, 0])),
    scan,
    Buffer.from([0xff, 0xd9]),
  ]));
}

const pngChunk = (name: string, data: Buffer): Buffer => {
  const body = Buffer.concat([Buffer.from(name, "latin1"), data]);
  return Buffer.concat([u32(data.length), body, u32(crc32(body) >>> 0)]);
};

/** A PNG of coloured blocks, with the extra chunks given after its header. */
export function pngWith(width: number, height: number, chunks: [string, Buffer][] = []): Uint8Array {
  const plain = Buffer.from(makePng(width, height, (x, y) => [(x * 7) % 256, (y * 5) % 256, 128]));
  return new Uint8Array(Buffer.concat([plain.subarray(0, 33), ...chunks.map(([name, data]) => pngChunk(name, data)), plain.subarray(33)]));
}

export const textChunk = (keyword: string, text: string): [string, Buffer] => ["tEXt", Buffer.from(`${keyword}\0${text}`, "latin1")];

/** An uncompressed RGB TIFF, with a position and an owner where asked. `bits` and `photometric` state other kinds of file. */
export function makeTiff(width: number, height: number, told: Told & { bits?: number; photometric?: number } = {}): Uint8Array {
  const little = true;
  const samples = told.photometric === 5 ? 4 : 3;
  const bits = told.bits ?? 8;
  const pixels = Buffer.alloc(width * height * samples * (bits / 8), 0x80);
  const bitsValue = Buffer.concat(Array.from({ length: samples }, () => u16(bits, little)));
  const entries = (stripAt: number, gpsAt: number): Entry[] => [
    long(0x0100, width, little), long(0x0101, height, little),
    { tag: 0x0102, type: 3, count: samples, value: bitsValue },
    short(0x0103, 1, little), short(0x0106, told.photometric ?? 2, little), long(0x0111, stripAt, little),
    ...(told.orientation === undefined ? [] : [short(0x0112, told.orientation, little)]),
    short(0x0115, samples, little), long(0x0116, height, little), long(0x0117, pixels.length, little),
    ...(told.owner ? [ascii(0x013b, OWNER)] : []),
    ...(told.position ? [long(0x8825, gpsAt, little)] : []),
  ];
  const stripAt = 8;
  const ifdAt = stripAt + pixels.length + (pixels.length % 2);
  const size = directory(entries(0, 0), ifdAt, little).length;
  const gps = told.position
    ? directory([
      ascii(0x0001, "N"), rationals(0x0002, [[12, 1], [34, 1], [30, 1]], little),
      ascii(0x0003, "E"), rationals(0x0004, [[45, 1], [15, 1], [45, 1]], little),
    ], ifdAt + size, little)
    : Buffer.alloc(0);
  return new Uint8Array(Buffer.concat([
    Buffer.from("II"), u16(42, little), u32(ifdAt, little), pixels, Buffer.alloc(pixels.length % 2),
    directory(entries(stripAt, ifdAt + size), ifdAt, little), gps,
  ]));
}

/** A small drawing of one rectangle, 200 by 100 units, with whatever else is put inside it. */
export const makeSvg = (inside = "", attributes = 'width="200" height="100" viewBox="0 0 200 100"'): Uint8Array => new TextEncoder().encode(
  `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attributes}>\n<rect x="10" y="10" width="180" height="80" fill="#336699"/>\n${inside}\n</svg>\n`,
);

/** A PostScript drawing of one rectangle. Nothing in the tests runs it as PostScript. */
export const makeEps = (comments = ""): Uint8Array => new TextEncoder().encode(
  `%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 200 100\n${comments}%%EndComments\nnewpath 10 10 moveto 190 10 lineto 190 90 lineto closepath fill\nshowpage\n%%EOF\n`,
);
