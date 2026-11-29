// A file of the project that a record names, such as a figure's image. The path
// comes from the project's own words, so nothing is read through a link or from
// outside the project (CONTRACT-006 G, "Images").
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { type AssetRead, isImagePath } from "@stemma/records";

/** The largest image file that is read (a design assumption of SD-008). */
export const MOST_ASSET_BYTES = 500 * 1024 * 1024;

export function readAsset(root: string, path: string, limit = MOST_ASSET_BYTES): AssetRead {
  if (!isImagePath(path)) return { problem: "refused_path" };
  const steps = path.split("/");
  let at = root;
  try {
    for (const [i, step] of steps.entries()) {
      at = join(at, step);
      const found = lstatSync(at, { throwIfNoEntry: false });
      if (!found) return { problem: "missing" };
      if (found.isSymbolicLink()) return { problem: "link" };
      if (i < steps.length - 1 ? !found.isDirectory() : !found.isFile()) return { problem: "not_a_file" };
    }
    // A junction or another kind of link that is not seen as one still has to lead nowhere outside.
    if (!realpathSync(at).startsWith(`${realpathSync(root)}${sep}`)) return { problem: "link" };
    const handle = openSync(at, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = fstatSync(handle);
      if (!stat.isFile()) return { problem: "not_a_file" };
      if (stat.size > limit) return { problem: "too_large" };
      return { bytes: new Uint8Array(readFileSync(handle)) };
    } finally {
      closeSync(handle);
    }
  } catch {
    return { problem: "unreadable" };
  }
}
