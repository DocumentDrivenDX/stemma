import { dlopen, FFIType } from "bun:ffi";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

export const ROOT = join(import.meta.dir, "..");

export const WINDOWS = process.platform === "win32";
export const slashed = (path: string): string => path.replaceAll("\\", "/");

export async function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<undefined>((resolve) => (timer = setTimeout(resolve, ms, undefined)))]);
  } finally {
    clearTimeout(timer);
  }
}

const made: string[] = [];
export function removeTemporaries(): void {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export function temporary(): string {
  const dir = mkdtempSync(join(tmpdir(), "stemma-test-"));
  made.push(dir);
  return dir;
}

const clonefile = (() => {
  if (process.platform !== "darwin") return undefined;
  try {
    const lib = dlopen("/usr/lib/libSystem.B.dylib", { clonefile: { args: [FFIType.cstring, FFIType.cstring, FFIType.u32], returns: FFIType.i32 } });
    return (from: string, to: string): boolean => lib.symbols.clonefile(Buffer.from(`${from}\0`), Buffer.from(`${to}\0`), 0) === 0;
  } catch {
    return undefined;
  }
})();

export function copyTree(from: string, to: string, leave: string[] = []): string {
  if (clonefile?.(from, to)) {
    for (const path of leave) rmSync(join(to, path), { recursive: true, force: true });
    return to;
  }
  const left = new Set(leave.map((path) => join(from, path)));
  cpSync(from, to, { recursive: true, filter: (path) => !left.has(path) });
  return to;
}

export const copyExample = (to: string, leave = [".stemma", "build", "report/build", "report/report.pdf"]): string =>
  copyTree(join(ROOT, "examples/coral-reefs"), to, leave);

export async function builtCli(to = join(temporary(), "dist")): Promise<string> {
  const given = process.env.STEMMA_TEST_DIST;
  if (given) return join(given, "stemma.js");
  const { bundle } = await import("../scripts/build.ts");
  return bundle(to);
}

export function fixture(name: string, parent = temporary()): string {
  const dir = join(parent, name);
  cpSync(join(ROOT, "fixtures", name), dir, { recursive: true });
  return dir;
}

export function zip(entries: Record<string, string>, stated?: number): Uint8Array {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const raw = Buffer.from(text);
    const packed = name === "mimetype" ? raw : deflateRawSync(raw);
    const method = name === "mimetype" ? 0 : 8;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(raw) >>> 0, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(Buffer.byteLength(name), 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(crc32(raw) >>> 0, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(stated ?? raw.length, 24);
    entry.writeUInt16LE(Buffer.byteLength(name), 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), packed);
    central.push(entry, Buffer.from(name));
    offset += 30 + Buffer.byteLength(name) + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}
