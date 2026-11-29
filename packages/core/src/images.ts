// What an image file is, read from its bytes with no image library (CONTRACT-006
// G, "Images"): its format and size, the metadata it holds by kind, what a
// vector drawing would lose, and a copy without the metadata a PDF would
// otherwise carry. Nothing here changes a file: a copy is new bytes. What is
// read from an image is untrusted: every offset is checked and nothing is run.
import { inflateSync } from "node:zlib";

export type ImageFormat = "png" | "jpeg" | "gif" | "webp" | "svg" | "pdf" | "tiff" | "eps";

/** The formats the pinned Typst reads itself, so that they are placed with no conversion. */
export const PLACED_FORMATS: readonly ImageFormat[] = ["png", "jpeg", "gif", "webp", "svg", "pdf"];
export const RASTER_FORMATS: readonly ImageFormat[] = ["png", "jpeg", "gif", "webp", "tiff"];

export const MEDIA_TYPES: Record<ImageFormat, string[]> = {
  png: ["image/png"], jpeg: ["image/jpeg"], gif: ["image/gif"], webp: ["image/webp"], svg: ["image/svg+xml"], pdf: ["application/pdf"],
  tiff: ["image/tiff"], eps: ["application/postscript", "application/eps", "image/eps", "image/x-eps"],
};

/** The largest side of a picture that is placed (a design assumption of SD-008). */
export const MOST_PIXELS = 20_000;

// What metadata can tell, by kind. Values are never reported.
export const METADATA_KINDS = {
  gps: "a GPS position",
  place_names: "the names of places",
  person: "a person's or owner's name (creator, owner, credit or copyright)",
  serial: "a serial number or unique ID of a camera, lens or picture",
  text: "free text (a title, description, comment or keywords)",
  thumbnail: "a small preview picture, which can show what was cropped or covered",
  maker_note: "a camera maker's own data, which can hold anything",
  file_path: "the path of a file on someone's computer",
  appended: "other data appended after the picture, which can be another picture or a video",
  date: "a date and time",
  device: "the camera, computer or program that made it",
  other: "other embedded data that was not decoded",
} as const;
export type MetadataKind = keyof typeof METADATA_KINDS;
/** The kinds that say where something was. */
export const PLACE_METADATA: readonly MetadataKind[] = ["gps", "place_names"];
/** The kinds that can say who or what, beyond when and with which program. */
export const PERSONAL_METADATA: readonly MetadataKind[] = ["person", "serial", "text", "thumbnail", "maker_note", "file_path", "appended"];

export interface Metadata {
  kinds: Set<MetadataKind>;
  /** Positions in degrees, for comparing with stored restricted values only. Never printed. */
  positions: [number, number][];
  /** The metadata's own words, for the same comparison only. Never printed. */
  strings: string[];
}

export interface VectorFacts {
  /** The file names another file or address to load: such a drawing is not placed. */
  external: boolean;
  /** What the pinned typesetter would draw as pixels, drop, or may set in another face, in plain words. */
  rasterized: string[];
  dropped: string[];
  /** The font families the drawing's text names; empty names for text that names none. Undefined where it has no text. */
  text?: string[];
  /** It holds pictures made of pixels, whose resolution is not worked out. */
  pictures: boolean;
}

export interface ImageFacts {
  format: ImageFormat;
  /** Pixels for a raster picture, and the drawing's own units for a vector one, as it is shown: turned as its orientation says. */
  width?: number;
  height?: number;
  /** The Exif orientation, 1 to 8. */
  orientation: number;
  /** For a raster picture: its colour channels and bits for each, whether it is CMYK, and how many pictures the file holds. */
  channels?: number;
  bits?: number;
  cmyk?: boolean;
  pages?: number;
  metadata: Metadata;
  vector?: VectorFacts;
  /** Why the file cannot be read as the format its start says it is. */
  broken?: string;
}

const emptyMetadata = (): Metadata => ({ kinds: new Set(), positions: [], strings: [] });

const MOST_STRING = 2000;
const keep = (told: Metadata, text: string): void => {
  const words = text.replace(/\0+/g, " ").trim().slice(0, MOST_STRING);
  if (words !== "" && told.strings.length < 500) told.strings.push(words);
};

const ascii = (bytes: Uint8Array, from: number, to: number): string => new TextDecoder("latin1").decode(bytes.subarray(from, Math.max(from, to)));
const utf8 = (bytes: Uint8Array): string => new TextDecoder("utf-8").decode(bytes);
const starts = (bytes: Uint8Array, text: string, at = 0): boolean => ascii(bytes, at, at + text.length) === text;
const uint = (bytes: Uint8Array, at: number, size: number, little: boolean): number => {
  let value = 0;
  for (let i = 0; i < size; i++) value = value * 256 + (bytes[at + (little ? size - 1 - i : i)] ?? 0);
  return value;
};
const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

/** The format a file's first bytes show, whatever its name says. */
export function imageFormat(bytes: Uint8Array): ImageFormat | undefined {
  if (bytes[0] === 0x89 && starts(bytes, "PNG", 1)) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (starts(bytes, "GIF87a") || starts(bytes, "GIF89a")) return "gif";
  if (starts(bytes, "RIFF") && starts(bytes, "WEBP", 8)) return "webp";
  if (starts(bytes, "%PDF-")) return "pdf";
  if (starts(bytes, "II*\0") || starts(bytes, "MM\0*")) return "tiff";
  if (starts(bytes, "%!PS") || (bytes[0] === 0xc5 && bytes[1] === 0xd0 && bytes[2] === 0xd3 && bytes[3] === 0xc6)) return "eps";
  const head = ascii(bytes, 0, 65_536).replace(/^ï»¿/, "").trimStart();
  return head.startsWith("<") && /<(?:[\w.-]+:)?svg[\s/>]/.test(head) ? "svg" : undefined;
}

// Exif, which is a TIFF directory; also the directories of a TIFF file itself.

interface IfdEntry { tag: number; type: number; count: number; at: number; length: number }
const TYPE_SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

function readIfd(bytes: Uint8Array, at: number, little: boolean): { entries: Map<number, IfdEntry>; next: number } {
  const entries = new Map<number, IfdEntry>();
  if (at < 8 || at + 2 > bytes.length) return { entries, next: 0 };
  const count = uint(bytes, at, 2, little);
  for (let i = 0; i < count && at + 14 + i * 12 <= bytes.length; i++) {
    const row = at + 2 + i * 12;
    const type = uint(bytes, row + 2, 2, little);
    const n = uint(bytes, row + 4, 4, little);
    const length = (TYPE_SIZES[type] ?? 1) * n;
    const held = length <= 4 ? row + 8 : uint(bytes, row + 8, 4, little);
    if (held + length <= bytes.length) entries.set(uint(bytes, row, 2, little), { tag: uint(bytes, row, 2, little), type, count: n, at: held, length });
  }
  const end = at + 2 + count * 12;
  return { entries, next: end + 4 <= bytes.length ? uint(bytes, end, 4, little) : 0 };
}

const numberOf = (bytes: Uint8Array, entry: IfdEntry | undefined, little: boolean): number | undefined =>
  entry && entry.count > 0 ? uint(bytes, entry.at, Math.min(TYPE_SIZES[entry.type] ?? 1, 4), little) : undefined;

/** Degrees from the three rationals of a GPS latitude or longitude. */
function degrees(bytes: Uint8Array, entry: IfdEntry | undefined, little: boolean): number | undefined {
  if (!entry || entry.type !== 5 || entry.count < 1) return undefined;
  let total = 0;
  for (let i = 0; i < Math.min(entry.count, 3); i++) {
    const below = uint(bytes, entry.at + i * 8 + 4, 4, little);
    if (below === 0) return i === 0 ? undefined : total;
    total += uint(bytes, entry.at + i * 8, 4, little) / below / 60 ** i;
  }
  return total;
}

/** The tags that tell something, by the directory they stand in. */
const TOLD_TAGS: Record<number, MetadataKind> = {
  0x010e: "text", 0x010f: "device", 0x0110: "device", 0x0131: "device", 0x013c: "device", 0x0132: "date", 0x013b: "person", 0x8298: "person",
  0x9c9b: "text", 0x9c9c: "text", 0x9c9d: "person", 0x9c9e: "text", 0x9c9f: "text",
  0x9003: "date", 0x9004: "date", 0x9286: "text", 0x927c: "maker_note", 0xa420: "serial", 0xa430: "person", 0xa431: "serial", 0xa435: "serial",
};

function tellTags(bytes: Uint8Array, entries: Map<number, IfdEntry>, told: Metadata): void {
  for (const entry of entries.values()) {
    const kind = TOLD_TAGS[entry.tag];
    if (kind === undefined || entry.length === 0) continue;
    const held = bytes.subarray(entry.at, entry.at + entry.length);
    // A field of blanks says nothing.
    if (held.every((b) => b === 0 || b === 0x20)) continue;
    told.kinds.add(kind);
    if (kind === "text" || kind === "person") keep(told, entry.tag >= 0x9c9b && entry.tag <= 0x9c9f ? new TextDecoder("utf-16le").decode(held) : utf8(held));
  }
}

interface Tiff { entries: Map<number, IfdEntry>; next: number; little: boolean }

/** Reads a TIFF structure, telling what its tags say. Undefined where it is none. */
function readTiffStructure(bytes: Uint8Array, told: Metadata): Tiff | undefined {
  const little = starts(bytes, "II");
  if ((!little && !starts(bytes, "MM")) || uint(bytes, 2, 2, little) !== 42) return undefined;
  const first = readIfd(bytes, uint(bytes, 4, 4, little), little);
  const { entries } = first;
  tellTags(bytes, entries, told);
  const exif = numberOf(bytes, entries.get(0x8769), little);
  if (exif !== undefined) tellTags(bytes, readIfd(bytes, exif, little).entries, told);
  const gpsAt = numberOf(bytes, entries.get(0x8825), little);
  if (gpsAt !== undefined) {
    const gps = readIfd(bytes, gpsAt, little).entries;
    // Tag 0 is only the version of the block.
    if ([...gps.keys()].some((tag) => tag !== 0)) told.kinds.add("gps");
    for (const [latRef, lat, lonRef, lon] of [[1, 2, 3, 4], [19, 20, 21, 22]] as const) {
      const north = degrees(bytes, gps.get(lat), little);
      const east = degrees(bytes, gps.get(lon), little);
      if (north === undefined || east === undefined) continue;
      const sign = (tag: number, negative: string) => (ascii(bytes, gps.get(tag)?.at ?? 0, (gps.get(tag)?.at ?? 0) + 1).toUpperCase() === negative ? -1 : 1);
      told.positions.push([sign(latRef, "S") * north, sign(lonRef, "W") * east]);
    }
  }
  const xmp = entries.get(0x02bc);
  if (xmp) tellXmp(utf8(bytes.subarray(xmp.at, xmp.at + xmp.length)), told);
  for (const tag of [0x83bb, 0x8649]) {
    const iptc = entries.get(tag);
    if (iptc) tellIptc(bytes.subarray(iptc.at, iptc.at + iptc.length), told);
  }
  return { ...first, little };
}

const orientationOf = (bytes: Uint8Array, tiff: Tiff): number => {
  const value = numberOf(bytes, tiff.entries.get(0x0112), tiff.little) ?? 1;
  return value >= 1 && value <= 8 ? value : 1;
};

/** An Exif block: its tags, a preview picture where it holds one, and its orientation. */
function tellExif(bytes: Uint8Array, told: Metadata): number {
  const tiff = readTiffStructure(bytes, told);
  if (!tiff) {
    told.kinds.add("other");
    return 1;
  }
  if (tiff.next !== 0 && readIfd(bytes, tiff.next, tiff.little).entries.has(0x0201)) told.kinds.add("thumbnail");
  return orientationOf(bytes, tiff);
}

const XMP_NAMES: [RegExp, MetadataKind][] = [
  [/GPS(?:Dest)?(?:Latitude|Longitude)\b/, "gps"],
  [/(?:photoshop:(?:City|State|Country)|Iptc4xmpCore:(?:Location|CountryCode)|Iptc4xmpExt:Location(?:Shown|Created))\b/, "place_names"],
  [/(?:dc:creator|dc:rights|photoshop:Credit|xmpRights:Owner|aux:OwnerName|exifEX:CameraOwnerName|Iptc4xmpCore:CreatorContactInfo|tiff:Artist|cc:attributionName)\b/, "person"],
  [/(?:aux:(?:SerialNumber|LensSerialNumber)|exifEX:(?:BodySerialNumber|LensSerialNumber)|exif:ImageUniqueID)\b/, "serial"],
  [/(?:dc:(?:description|title|subject)|exif:UserComment|photoshop:Headline)\b/, "text"],
  [/(?:xmp:Thumbnails|xapGImg:image)\b/, "thumbnail"],
  [/(?:xmp:(?:CreateDate|ModifyDate)|photoshop:DateCreated|exif:DateTimeOriginal|dc:date)\b/, "date"],
];

/** An XMP packet, which is XML: the kinds its property names show, and its positions. */
function tellXmp(text: string, told: Metadata): void {
  let any = false;
  for (const [pattern, kind] of XMP_NAMES) {
    if (pattern.test(text)) {
      told.kinds.add(kind);
      any = true;
    }
  }
  if (!any) told.kinds.add("other");
  const value = (name: string): number | undefined => {
    const found = new RegExp(`${name}(?:\\s*=\\s*["']|[^<>]*>\\s*)(\\d{1,3}),(\\d{1,2}(?:\\.\\d+)?)(?:,(\\d{1,2}(?:\\.\\d+)?))?([NSEW])`).exec(text);
    if (!found) return undefined;
    return (Number(found[1]) + Number(found[2]) / 60 + Number(found[3] ?? 0) / 3600) * (found[4] === "S" || found[4] === "W" ? -1 : 1);
  };
  const north = value("GPSLatitude");
  const east = value("GPSLongitude");
  if (north !== undefined && east !== undefined) told.positions.push([north, east]);
  keep(told, text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "));
}

const IPTC_KINDS: Record<number, MetadataKind> = {
  5: "text", 25: "text", 105: "text", 120: "text", 55: "date", 80: "person", 85: "person", 110: "person", 115: "person", 116: "person", 118: "person",
  122: "person", 90: "place_names", 92: "place_names", 95: "place_names", 100: "place_names", 101: "place_names", 26: "place_names", 27: "place_names",
};

/** IPTC records of the picture, wherever they are wrapped: each starts with the bytes 1C 02. */
function tellIptc(bytes: Uint8Array, told: Metadata): void {
  for (let at = 0; at + 5 <= bytes.length; ) {
    if (bytes[at] !== 0x1c || bytes[at + 1] !== 0x02) {
      at++;
      continue;
    }
    const length = uint(bytes, at + 3, 2, false);
    const kind = IPTC_KINDS[bytes[at + 2]!];
    if (kind !== undefined && length > 0 && at + 5 + length <= bytes.length) {
      told.kinds.add(kind);
      if (kind !== "date") keep(told, utf8(bytes.subarray(at + 5, at + 5 + length)));
    }
    at += 5 + length;
  }
}

// JPEG: a chain of segments, then the picture's coded data with more segments between its scans.

interface Segment { marker: number; at: number; end: number; data: Uint8Array }

/** The segments of the JPEG that starts at `from`, and where its end mark ends. Undefined where the chain breaks. */
function jpegSegments(bytes: Uint8Array, from = 0): { segments: Segment[]; scans: [number, number][]; end: number } | undefined {
  if (bytes[from] !== 0xff || bytes[from + 1] !== 0xd8) return undefined;
  const segments: Segment[] = [];
  const scans: [number, number][] = [];
  let at = from + 2;
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) return undefined;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9) return { segments, scans, end: at + 2 };
    if (marker === 0x00 || marker === 0xd8) return undefined;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const length = uint(bytes, at + 2, 2, false);
    if (length < 2 || at + 2 + length > bytes.length) return undefined;
    const end = at + 2 + length;
    segments.push({ marker, at, end, data: bytes.subarray(at + 4, end) });
    at = end;
    if (marker !== 0xda) continue;
    // Coded data: it ends at a marker that is neither a stuffed byte nor a restart.
    let next = at;
    while (next + 1 < bytes.length) {
      next = bytes.indexOf(0xff, next);
      if (next < 0 || next + 1 >= bytes.length) return undefined;
      const follows = bytes[next + 1]!;
      if (follows !== 0x00 && follows !== 0xff && (follows < 0xd0 || follows > 0xd7)) break;
      next += follows === 0xff ? 1 : 2;
    }
    scans.push([at, next]);
    at = next;
  }
  return undefined;
}

const EXIF_HEAD = "Exif\0\0";
const XMP_HEAD = "http://ns.adobe.com/xap/1.0/\0";
const FRAME_MARKERS = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf];

/** A JFIF header without a preview: its name, version, density, and a preview of 0 by 0 pixels. */
const JFIF_BYTES = 14;
const isJfif = (s: Segment): boolean => s.marker === 0xe0 && starts(s.data, "JFIF\0") && s.data.length >= JFIF_BYTES;

/** Whether a segment is one a copy keeps: not an application's own data or a comment. JFIF's header, a colour profile and Adobe's colour transform are needed to draw it. */
const needed = (s: Segment): boolean => (s.marker < 0xe0 || s.marker > 0xef) && s.marker !== 0xfe
  || isJfif(s)
  || s.marker === 0xe2 && starts(s.data, "ICC_PROFILE\0")
  || s.marker === 0xee && starts(s.data, "Adobe");

/**
 * An APP0 segment. A JFIF header can carry a small preview after it, and a JFXX
 * segment is a preview or more of one. Neither is needed to draw the picture.
 */
function tellApp0(s: Segment, told: Metadata): void {
  if (isJfif(s)) {
    if (s.data[12] !== 0 && s.data[13] !== 0) told.kinds.add("thumbnail");
    else if (s.data.subarray(JFIF_BYTES).some((b) => b !== 0)) told.kinds.add("other");
  } else if (starts(s.data, "JFXX\0")) told.kinds.add("thumbnail");
  else if (s.data.some((b) => b !== 0)) told.kinds.add("other");
}

/** A kept segment as a copy holds it: a JFIF header ends at its 16th byte, with no preview. */
function copied(bytes: Uint8Array, s: Segment): Uint8Array {
  if (!isJfif(s)) return bytes.subarray(s.at, s.end);
  return concat([new Uint8Array([0xff, 0xe0, 0, JFIF_BYTES + 2]), s.data.subarray(0, JFIF_BYTES - 2), new Uint8Array(2)]);
}

function tellSegment(s: Segment, told: Metadata): number | undefined {
  // A segment overwritten with zeros says nothing.
  if (!needed(s) && s.data.every((b) => b === 0)) return undefined;
  if (s.marker === 0xe0) {
    tellApp0(s, told);
    return undefined;
  }
  if (s.marker === 0xe1 && starts(s.data, EXIF_HEAD)) return tellExif(s.data.subarray(EXIF_HEAD.length), told);
  if (s.marker === 0xe1 && starts(s.data, XMP_HEAD)) tellXmp(utf8(s.data.subarray(XMP_HEAD.length)), told);
  else if (s.marker === 0xfe) {
    told.kinds.add("text");
    keep(told, utf8(s.data));
  } else if (s.marker === 0xed) tellIptc(s.data, told);
  else if (s.marker === 0xe2 && starts(s.data, "MPF\0")) told.kinds.add("appended");
  else if (!needed(s) && s.data.some((b) => b !== 0)) told.kinds.add("other");
  return undefined;
}

function inspectJpeg(bytes: Uint8Array, facts: ImageFacts): void {
  const read = jpegSegments(bytes);
  if (!read) {
    facts.broken = "its parts do not follow on as a JPEG's do";
    return;
  }
  for (const segment of read.segments) {
    const orientation = tellSegment(segment, facts.metadata);
    if (orientation !== undefined) facts.orientation = orientation;
    if (FRAME_MARKERS.includes(segment.marker) && segment.data.length >= 6) {
      facts.bits = segment.data[0]!;
      facts.height = uint(segment.data, 1, 2, false);
      facts.width = uint(segment.data, 3, 2, false);
      facts.channels = segment.data[5]!;
      facts.cmyk = facts.channels === 4;
    }
  }
  if (bytes.subarray(read.end).some((b) => b !== 0)) facts.metadata.kinds.add("appended");
  if (!facts.width || !facts.height) facts.broken = "it states no size";
}

/** The smallest Exif block that says only how the picture is turned, which the typesetter follows. */
const orientationOnly = (orientation: number): Uint8Array => new Uint8Array([
  0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0,
]);

/** A copy of a JPEG with the same coded picture, byte for byte, and without its metadata. */
function stripJpeg(bytes: Uint8Array, orientation: number): Uint8Array | undefined {
  const read = jpegSegments(bytes);
  if (!read) return undefined;
  const pieces: [number, Uint8Array][] = [
    ...read.segments.filter(needed).map((s): [number, Uint8Array] => [s.at, copied(bytes, s)]),
    ...read.scans.map(([from, to]): [number, Uint8Array] => [from, bytes.subarray(from, to)]),
  ];
  pieces.sort(([a], [b]) => a - b);
  const turned = orientation === 1 ? [] : (() => {
    const body = concat([new TextEncoder().encode(EXIF_HEAD), orientationOnly(orientation)]);
    return [new Uint8Array([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff]), body];
  })();
  const jfif = pieces.length > 0 && pieces[0]![1][1] === 0xe0 ? 1 : 0;
  return concat([
    new Uint8Array([0xff, 0xd8]), ...pieces.slice(0, jfif).map((p) => p[1]), ...turned, ...pieces.slice(jfif).map((p) => p[1]), new Uint8Array([0xff, 0xd9]),
  ]);
}

/** Where JPEG pictures stand in other bytes, such as those a PDF holds as they are. */
function* jpegsWithin(bytes: Uint8Array): Generator<Segment[]> {
  for (let at = bytes.indexOf(0xff); at >= 0 && at + 3 < bytes.length; at = bytes.indexOf(0xff, at + 1)) {
    if (bytes[at + 1] !== 0xd8 || bytes[at + 2] !== 0xff) continue;
    const read = jpegSegments(bytes, at);
    if (!read) continue;
    yield read.segments;
    at = read.end - 1;
  }
}

/**
 * A copy of the same length in which the metadata of every JPEG found as it
 * stands is overwritten with zeros, so that nothing that counts bytes breaks.
 * Orientation goes with it: a PDF takes no turning from a picture's metadata.
 * A picture a PDF holds compressed a second time is not reached.
 */
export function blankEmbeddedMetadata(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes);
  for (const segments of jpegsWithin(bytes)) {
    for (const segment of segments) {
      if (!needed(segment)) out.fill(0, segment.at + 4, segment.end);
      // The preview's size and pixels, which stand after the rest of a JFIF header.
      else if (isJfif(segment)) out.fill(0, segment.at + 4 + JFIF_BYTES - 2, segment.end);
    }
  }
  return out;
}

const MOST_INFLATED = 64 * 1024 * 1024;

const inflated = (bytes: Uint8Array): Uint8Array | undefined => {
  try {
    return new Uint8Array(inflateSync(bytes, { maxOutputLength: MOST_INFLATED }));
  } catch {
    return undefined;
  }
};

/**
 * The metadata of the JPEG pictures held in a PDF's bytes, as they stand or
 * (`compressed`) also inside its compressed streams. It looks at no other
 * metadata of the PDF.
 */
export function embeddedPictureMetadata(bytes: Uint8Array, compressed = false): Metadata {
  const told = emptyMetadata();
  const look = (held: Uint8Array) => {
    for (const segments of jpegsWithin(held)) for (const segment of segments) tellSegment(segment, told);
  };
  look(bytes);
  if (compressed) {
    const text = ascii(bytes, 0, bytes.length);
    for (const found of text.matchAll(/stream\r?\n/g)) {
      if (text.startsWith("end", found.index - 3)) continue;
      const from = found.index + found[0].length;
      const to = text.indexOf("endstream", from);
      const held = to < 0 ? undefined : inflated(bytes.subarray(from, to));
      if (held) look(held);
    }
  }
  return told;
}

// PNG: a chain of named chunks.

interface Chunk { name: string; at: number; end: number; data: Uint8Array }

function pngChunks(bytes: Uint8Array): { chunks: Chunk[]; end: number } | undefined {
  const chunks: Chunk[] = [];
  for (let at = 8; at + 12 <= bytes.length; ) {
    const length = uint(bytes, at, 4, false);
    if (at + 12 + length > bytes.length) return undefined;
    const name = ascii(bytes, at + 4, at + 8);
    chunks.push({ name, at, end: at + 12 + length, data: bytes.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
    if (name === "IEND") return { chunks, end: at };
  }
  return undefined;
}

/** The chunks that say how the picture is drawn. Every other one is left out of a copy. */
const PNG_DRAWN = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "cICP", "bKGD", "pHYs", "hIST", "sPLT", "acTL", "fcTL", "fdAT"]);

/** One text chunk: its keyword, and its words where they can be had. */
function pngText(chunk: Chunk): { keyword: string; text: string } | undefined {
  const zero = chunk.data.indexOf(0);
  if (zero < 0) return undefined;
  const keyword = ascii(chunk.data, 0, zero);
  let rest = chunk.data.subarray(zero + 1);
  if (chunk.name === "tEXt") return { keyword, text: ascii(rest, 0, rest.length) };
  let packed = chunk.name === "zTXt";
  if (packed) rest = rest.subarray(1);
  else {
    packed = rest[0] === 1;
    rest = rest.subarray(2);
    for (let skip = 0; skip < 2; skip++) rest = rest.subarray(rest.indexOf(0) + 1);
  }
  const held = packed ? inflated(rest) : rest;
  return held ? { keyword, text: utf8(held) } : undefined;
}

function tellPngText(chunk: Chunk, told: Metadata): void {
  const found = pngText(chunk);
  if (!found) {
    told.kinds.add("other");
    return;
  }
  const { keyword, text } = found;
  const profile = /^Raw profile type (exif|iptc|xmp|app1|8bim)$/i.exec(keyword);
  if (profile) {
    // ImageMagick writes a profile as its name, its length, and then hexadecimal.
    const hex = text.trim().split(/\n/).slice(2).join("").replace(/\s/g, "");
    const held = new Uint8Array(Buffer.from(hex, "hex"));
    if (starts(held, EXIF_HEAD)) tellExif(held.subarray(EXIF_HEAD.length), told);
    else if (starts(held, XMP_HEAD)) tellXmp(utf8(held.subarray(XMP_HEAD.length)), told);
    else {
      told.kinds.add("other");
      tellIptc(held, told);
    }
  } else if (keyword === "XML:com.adobe.xmp") tellXmp(text, told);
  else if (text.trim() !== "") {
    const kind: MetadataKind = /^(author|copyright|artist)$/i.test(keyword) ? "person" : /^(software|source)$/i.test(keyword) ? "device"
      : /^(creation time|date)/i.test(keyword) ? "date" : "text";
    told.kinds.add(kind);
    if (kind === "person" || kind === "text") keep(told, text);
  }
}

function inspectPng(bytes: Uint8Array, facts: ImageFacts): void {
  const read = pngChunks(bytes);
  const header = read?.chunks[0];
  if (!read || header?.name !== "IHDR" || header.data.length < 13) {
    facts.broken = "its parts do not follow on as a PNG's do";
    return;
  }
  facts.width = uint(header.data, 0, 4, false);
  facts.height = uint(header.data, 4, 4, false);
  facts.bits = header.data[8]!;
  facts.channels = ({ 0: 1, 2: 3, 3: 3, 4: 2, 6: 4 } as Record<number, number>)[header.data[9]!] ?? 3;
  for (const chunk of read.chunks) {
    if (chunk.name === "eXIf") facts.orientation = tellExif(chunk.data, facts.metadata);
    else if (chunk.name === "tEXt" || chunk.name === "zTXt" || chunk.name === "iTXt") tellPngText(chunk, facts.metadata);
    else if (chunk.name === "tIME") facts.metadata.kinds.add("date");
    else if (!PNG_DRAWN.has(chunk.name)) facts.metadata.kinds.add("other");
  }
  if (bytes.length > read.end) facts.metadata.kinds.add("appended");
  if (!facts.width || !facts.height) facts.broken = "it states no size";
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (bytes: Uint8Array): number => (bytes.reduce((c, b) => CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
const word = (n: number): Uint8Array => new Uint8Array([n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);

/** A copy of a PNG with the same pixel chunks, byte for byte, and without its metadata. */
function stripPng(bytes: Uint8Array, orientation: number): Uint8Array | undefined {
  const read = pngChunks(bytes);
  if (!read) return undefined;
  const kept = read.chunks.filter((c) => PNG_DRAWN.has(c.name)).map((c) => bytes.subarray(c.at, c.end));
  if (orientation !== 1) {
    const data = orientationOnly(orientation);
    const body = concat([new TextEncoder().encode("eXIf"), data]);
    kept.splice(1, 0, concat([word(data.length), body, word(crc(body))]));
  }
  return concat([bytes.subarray(0, 8), ...kept]);
}

// GIF and WebP. The typesetter decodes both and carries none of their metadata.

function inspectGif(bytes: Uint8Array, facts: ImageFacts): void {
  facts.width = uint(bytes, 6, 2, true);
  facts.height = uint(bytes, 8, 2, true);
  facts.bits = 8;
  facts.channels = 3;
  let pages = 0;
  const table = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  let at = 13 + table(bytes[10] ?? 0);
  /** The sub-blocks from `at`, each with its length first, up to an empty one. */
  const blocks = (): Uint8Array => {
    const held: Uint8Array[] = [];
    while (at < bytes.length && bytes[at] !== 0) {
      held.push(bytes.subarray(at + 1, at + 1 + bytes[at]!));
      at += 1 + bytes[at]!;
    }
    at++;
    return concat(held);
  };
  while (at < bytes.length && bytes[at] !== 0x3b) {
    if (bytes[at] === 0x2c) {
      pages++;
      at += 10 + table(bytes[at + 9] ?? 0) + 1;
      blocks();
    } else if (bytes[at] === 0x21) {
      const label = bytes[at + 1];
      at += 2;
      const xmp = label === 0xff && starts(bytes, "XMP DataXMP", at + 1);
      if (xmp) {
        // The packet is written as it stands, not in sub-blocks, so it is read up to its own end.
        const from = at + 12;
        const held = ascii(bytes, from, bytes.length);
        const end = held.indexOf("<?xpacket end");
        tellXmp(utf8(bytes.subarray(from, end < 0 ? bytes.length : from + end)), facts.metadata);
        at = from + (end < 0 ? held.length : end);
        const done = bytes.indexOf(0, at);
        at = done < 0 ? bytes.length : done;
        while (bytes[at] === 0) at++;
        continue;
      }
      const data = blocks();
      if (label === 0xfe && data.length > 0) {
        facts.metadata.kinds.add("text");
        keep(facts.metadata, utf8(data));
      }
    } else break;
  }
  facts.pages = pages;
  if (!facts.width || !facts.height || pages === 0) facts.broken = "it holds no picture that can be read";
}

function inspectWebp(bytes: Uint8Array, facts: ImageFacts): void {
  facts.bits = 8;
  facts.channels = 3;
  let frames = 0;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const name = ascii(bytes, at, at + 4);
    const length = uint(bytes, at + 4, 4, true);
    const data = bytes.subarray(at + 8, at + 8 + length);
    if (name === "VP8X" && data.length >= 10) {
      facts.width = 1 + uint(data, 4, 3, true);
      facts.height = 1 + uint(data, 7, 3, true);
    } else if (name === "VP8 " && data.length >= 10 && !facts.width) {
      facts.width = uint(data, 6, 2, true) & 0x3fff;
      facts.height = uint(data, 8, 2, true) & 0x3fff;
    } else if (name === "VP8L" && data.length >= 5 && !facts.width) {
      const packed = uint(data, 1, 4, true);
      facts.width = 1 + (packed & 0x3fff);
      facts.height = 1 + ((packed >>> 14) & 0x3fff);
    } else if (name === "EXIF") facts.orientation = tellExif(starts(data, EXIF_HEAD) ? data.subarray(EXIF_HEAD.length) : data, facts.metadata);
    else if (name === "XMP ") tellXmp(utf8(data), facts.metadata);
    else if (name === "ANMF") frames++;
    at += 8 + length + (length % 2);
  }
  if (frames > 0) facts.pages = frames;
  if (!facts.width || !facts.height) facts.broken = "it states no size";
}

function inspectTiff(bytes: Uint8Array, facts: ImageFacts): void {
  const tiff = readTiffStructure(bytes, facts.metadata);
  if (!tiff) {
    facts.broken = "its directory cannot be read";
    return;
  }
  const value = (tag: number) => numberOf(bytes, tiff.entries.get(tag), tiff.little);
  const width = value(0x0100);
  const height = value(0x0101);
  if (width) facts.width = width;
  if (height) facts.height = height;
  facts.bits = value(0x0102) ?? 1;
  facts.channels = value(0x0115) ?? 1;
  facts.cmyk = value(0x0106) === 5;
  facts.orientation = orientationOf(bytes, tiff);
  const seen = new Set<number>();
  let pages = 1;
  for (let next = tiff.next; next !== 0 && !seen.has(next) && seen.size < 1000; ) {
    seen.add(next);
    const page = readIfd(bytes, next, tiff.little);
    // A directory marked as a smaller copy of another is not a picture of its own.
    if (page.entries.size > 0 && ((numberOf(bytes, page.entries.get(0x00fe), tiff.little) ?? 0) & 1) === 0) pages++;
    else if (page.entries.size > 0) facts.metadata.kinds.add("thumbnail");
    next = page.next;
  }
  facts.pages = pages;
  if (!facts.width || !facts.height) facts.broken = "it states no size";
}

function inspectEps(bytes: Uint8Array, facts: ImageFacts): void {
  const text = ascii(bytes, 0, Math.min(bytes.length, 4 * 1024 * 1024));
  const comments: [RegExp, MetadataKind][] = [
    [/^%%For:\s*\S/m, "person"], [/^%%Copyright:\s*\S/m, "person"], [/^%%Title:\s*\S/m, "text"], [/^%%CreationDate:\s*\S/m, "date"], [/^%%Creator:\s*\S/m, "device"],
  ];
  for (const [pattern, kind] of comments) if (pattern.test(text)) facts.metadata.kinds.add(kind);
  for (const found of text.matchAll(/^%%(?:For|Copyright|Title):(.*)$/gm)) keep(facts.metadata, found[1]!);
  const xmp = /<x:xmpmeta[\s\S]*?<\/x:xmpmeta>/.exec(text);
  if (xmp) tellXmp(utf8(new Uint8Array(Buffer.from(xmp[0], "latin1"))), facts.metadata);
  const box = /^%%BoundingBox:\s*(-?\d+)\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)/m.exec(text);
  if (box && Number(box[3]) > Number(box[1]) && Number(box[4]) > Number(box[2])) {
    facts.width = Number(box[3]) - Number(box[1]);
    facts.height = Number(box[4]) - Number(box[2]);
  }
}

// SVG, which is XML. It is read with a small tag reader: what keeps the build
// inside its own folder is the typesetter's root, not this reader.

interface Tag { name: string; attributes: [string, string][]; closing: boolean; at: number; end: number }

const XML_NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescaped = (value: string): string => value.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (all, name: string) => {
  if (!name.startsWith("#")) return XML_NAMED[name] ?? all;
  const code = name.startsWith("#x") ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : all;
});

/** Comments, CDATA and processing instructions, with their places kept so that offsets still hold. */
const SKIPPED = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g;

function tags(text: string): Tag[] {
  const plain = text.replace(SKIPPED, (all) => " ".repeat(all.length));
  const out: Tag[] = [];
  const pattern = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^\s=<>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/g;
  for (const found of plain.matchAll(pattern)) {
    const attributes = [...found[3]!.matchAll(/([^\s=<>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((a): [string, string] => [a[1]!, unescaped(a[2] ?? a[3] ?? "")]);
    out.push({ name: found[2]!, attributes, closing: found[1] === "/", at: found.index, end: found.index + found[0].length });
  }
  return out;
}

const local = (name: string): string => name.slice(name.indexOf(":") + 1);
const attribute = (tag: Tag, name: string): string | undefined => tag.attributes.find(([n]) => n === name)?.[1];
/** The elements whose `href` the typesetter loads. */
const LOADS = new Set(["image", "feImage", "use"]);
const DATA_PICTURE = /^data:image\/(png|jpe?g|gif|webp)[;,]/i;

const UNITS: Record<string, number> = { "": 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };
const length = (value: string | undefined): number | undefined => {
  const found = /^\s*(\d*\.?\d+(?:e\d+)?)\s*(px|pt|pc|in|cm|mm|)\s*$/i.exec(value ?? "");
  return found ? Number(found[1]) * UNITS[found[2]!.toLowerCase()]! : undefined;
};

function inspectSvg(bytes: Uint8Array, facts: ImageFacts): void {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    facts.broken = "it is compressed";
    return;
  }
  const text = utf8(bytes);
  const vector: VectorFacts = { external: false, rasterized: [], dropped: [], pictures: false };
  facts.vector = vector;
  // An entity of the file's own could write any reference in another form.
  if (/<!ENTITY/i.test(text)) facts.broken = "it declares XML entities of its own, which Stemma does not follow";
  const found = tags(text);
  const root = found.find((t) => local(t.name) === "svg" && !t.closing);
  if (!root) {
    facts.broken = "it holds no drawing";
    return;
  }
  const box = attribute(root, "viewBox")?.trim().split(/[\s,]+/).map(Number);
  const width = length(attribute(root, "width")) ?? (box?.length === 4 ? box[2] : undefined);
  const height = length(attribute(root, "height")) ?? (box?.length === 4 ? box[3] : undefined);
  if (width! > 0 && height! > 0) {
    facts.width = width!;
    facts.height = height!;
  }
  const rasterized = new Set<string>();
  const dropped = new Set<string>();
  const families = new Set<string>();
  let texts = false;
  for (const tag of found.filter((t) => !t.closing)) {
    const name = local(tag.name);
    if (name === "filter") rasterized.add("filter effects, which are drawn as pixels");
    if (name === "foreignObject") dropped.add("foreign content such as HTML text (foreignObject)");
    if (name === "script") dropped.add("scripts");
    if (["animate", "animateTransform", "animateMotion", "set"].includes(name)) dropped.add("animation");
    if (name === "text") texts = true;
    for (const [key, value] of tag.attributes) {
      if (local(key) === "font-family") for (const family of value.split(",")) families.add(family.trim().replace(/^["']|["']$/g, ""));
      if (local(key) === "style" || key === "style") {
        for (const style of value.matchAll(/font-family\s*:\s*([^;]+)/g)) for (const family of style[1]!.split(",")) families.add(family.trim().replace(/^["']|["']$/g, ""));
      }
      if (local(key) !== "href" || !LOADS.has(name)) continue;
      const target = value.trim();
      if (target === "" || target.startsWith("#")) continue;
      if (DATA_PICTURE.test(target) && name !== "use") {
        vector.pictures = true;
        const picture = dataPicture(target);
        const inner = picture && imageFacts(picture.bytes);
        if (inner) for (const kind of inner.metadata.kinds) facts.metadata.kinds.add(kind);
        if (inner) {
          facts.metadata.positions.push(...inner.metadata.positions);
          facts.metadata.strings.push(...inner.metadata.strings);
        }
      } else vector.external = true;
    }
  }
  for (const found of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    for (const style of found[1]!.matchAll(/font-family\s*:\s*([^;}]+)/g)) for (const family of style[1]!.split(",")) families.add(family.trim().replace(/^["']|["']$/g, ""));
  }
  for (const found of text.matchAll(/<(?:[\w.-]+:)?metadata[\s>][\s\S]*?<\/(?:[\w.-]+:)?metadata>/g)) tellXmp(found[0], facts.metadata);
  if (/(?:sodipodi:(?:docname|absref)|inkscape:export-filename)\s*=\s*["']\s*(?:\/|[A-Za-z]:\\|file:|~)/.test(text)) facts.metadata.kinds.add("file_path");
  vector.rasterized = [...rasterized];
  vector.dropped = [...dropped];
  if (texts) vector.text = [...families].filter((f) => f !== "");
}

/** The bytes of a picture an SVG holds in a `data:` address written in base64. */
function dataPicture(address: string): { type: string; bytes: Uint8Array } | undefined {
  const found = /^data:(image\/[a-z+.-]+)(?:;[^;,]*)*;base64,([A-Za-z0-9+/=\s]*)$/i.exec(address);
  return found ? { type: found[1]!.toLowerCase(), bytes: new Uint8Array(Buffer.from(found[2]!, "base64")) } : undefined;
}

/** A copy of an SVG whose embedded JPEG and PNG pictures are without their metadata. The typesetter carries no other metadata of an SVG. */
function stripSvg(bytes: Uint8Array): Uint8Array | undefined {
  const text = utf8(bytes);
  let out = "";
  let from = 0;
  for (const tag of tags(text).filter((t) => !t.closing && LOADS.has(local(t.name)))) {
    const written = text.slice(tag.at, tag.end);
    let changed = false;
    let failed = false;
    const made = written.replace(/(\s)([^\s=<>/]+)(\s*=\s*)("[^"]*"|'[^']*')/g, (all, space: string, key: string, equals: string, quoted: string) => {
      const value = unescaped(quoted.slice(1, -1)).trim();
      if (local(key) !== "href" || !/^data:image\/(png|jpe?g)[;,]/i.test(value)) return all;
      const picture = dataPicture(value);
      const inner = picture && imageFacts(picture.bytes);
      const copy = inner && (inner.format === "jpeg" || inner.format === "png") ? placedCopy(picture.bytes, inner) : undefined;
      if (!picture || !copy) {
        failed = true;
        return all;
      }
      changed = true;
      return `${space}${key}${equals}"data:${picture.type};base64,${Buffer.from(copy).toString("base64")}"`;
    });
    if (failed) return undefined;
    if (!changed) continue;
    out += text.slice(from, tag.at) + made;
    from = tag.end;
  }
  return from === 0 ? bytes : new TextEncoder().encode(out + text.slice(from));
}

/** What a file is, or undefined where it is none of the formats Stemma reads. */
export function imageFacts(bytes: Uint8Array): ImageFacts | undefined {
  const format = imageFormat(bytes);
  if (!format) return undefined;
  const facts: ImageFacts = { format, orientation: 1, metadata: emptyMetadata() };
  if (format === "png") inspectPng(bytes, facts);
  else if (format === "jpeg") inspectJpeg(bytes, facts);
  else if (format === "gif") inspectGif(bytes, facts);
  else if (format === "webp") inspectWebp(bytes, facts);
  else if (format === "tiff") inspectTiff(bytes, facts);
  else if (format === "eps") inspectEps(bytes, facts);
  else if (format === "svg") inspectSvg(bytes, facts);
  else facts.metadata = embeddedPictureMetadata(bytes);
  // A picture turned a quarter is as wide as it was high.
  if (facts.orientation >= 5 && facts.width && facts.height) [facts.width, facts.height] = [facts.height, facts.width];
  return facts;
}

/**
 * The copy of a file that a PDF is made from: the same picture, not resampled or
 * coded again, without the metadata the typesetter would carry into the PDF.
 * Undefined where no such copy can be made, so that the file is not placed. The
 * file itself is never changed.
 */
export function placedCopy(bytes: Uint8Array, facts: ImageFacts): Uint8Array | undefined {
  if (facts.broken !== undefined) return undefined;
  if (facts.format === "jpeg") return stripJpeg(bytes, facts.orientation);
  if (facts.format === "png") return stripPng(bytes, facts.orientation);
  if (facts.format === "svg") return stripSvg(bytes);
  if (facts.format === "pdf") return blankEmbeddedMetadata(bytes);
  return facts.format === "gif" || facts.format === "webp" ? bytes : undefined;
}

/** The kinds a picture's metadata tells, in plain words and in a fixed order. Never a value. */
export const toldKinds = (metadata: Metadata): string[] => (Object.keys(METADATA_KINDS) as MetadataKind[])
  .filter((kind) => metadata.kinds.has(kind)).map((kind) => METADATA_KINDS[kind]);
