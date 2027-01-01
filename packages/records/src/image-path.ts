import { isLocalPath } from "./local-path.ts";

const KEPT_FOLDERS = /^(sources|records)[. ]*$/i;

export const isImagePath = (value: string): boolean =>
  value.length <= 1000 && !/[\u0000-\u001f\u007f\\]/.test(value) && !/^[A-Za-z]:/.test(value) && !isLocalPath(value, true)
  && value.split("/").every((step) => step !== "" && !step.startsWith(".")) && !KEPT_FOLDERS.test(value.split("/")[0]!);

export type AssetRead = { bytes: Uint8Array } | { problem: AssetProblem };
export type AssetProblem = "not_here" | "missing" | "link" | "not_a_file" | "too_large" | "unreadable" | "refused_path";
