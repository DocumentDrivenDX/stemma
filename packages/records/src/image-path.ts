// Where an image record may say its file is (CONTRACT-001 G, "Image records").
// A build reads that file and puts it into a PDF, so the words of a record, which
// anyone who writes into the project can write, reach no file outside it.
import { isLocalPath } from "./local-path.ts";

/**
 * A path inside the project, written with "/": no step is empty, ".", ".." or
 * hidden, and it names no drive, share or home folder. What the path leads
 * through on disk is the reader's to refuse.
 */
export const isImagePath = (value: string): boolean =>
  value.length <= 1000 && !/[\u0000-\u001f\u007f\\]/.test(value) && !/^[A-Za-z]:/.test(value) && !isLocalPath(value, true)
  && value.split("/").every((step) => step !== "" && !step.startsWith("."));

/** What reading a file of the project gave: its bytes, or why they are not had. */
export type AssetRead = { bytes: Uint8Array } | { problem: AssetProblem };
export type AssetProblem = "not_here" | "missing" | "link" | "not_a_file" | "too_large" | "unreadable" | "refused_path";
