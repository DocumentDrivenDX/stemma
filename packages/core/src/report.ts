// The stemma.check-report/0 shapes (CONTRACT-002 C and E).
import type { LeftOutRule }from "./checks/identifier-numbers.ts";
import type { OpenTakeover } from "./intake-groups.ts";
import type { Coverage } from "./verification.ts";

export type Outcome = "pass" | "fail" | "unverifiable";

/** What a build says of itself beside its results. */
export interface BuildFacts {
  citation_style: { id: string; placement: "notes"; stated?: string };
  /** BR-810: Chicago stays unverified until an approved example set passes. */
  style_status: "unverified";
  /** What the PDF does not keep, changes, or leaves out, in plain words. */
  notes: string[];
}

export interface Evidence { name: string; class: "source_text" | "manuscript" | "metadata" | "location"; value: string }

/**
 * Two things a result carries in memory only: a symbol key is in no report
 * written from it. They are what withholding needs and no output may hold.
 */
export const KEYED_FROM: unique symbol = Symbol("stemma.keyed-from");
export const HIDDEN_KEY: unique symbol = Symbol("stemma.hidden-key");

export interface Result {
  /** Project text whose digest is in the finding key, whether or not the finding quotes it. */
  [KEYED_FROM]?: string[];
  /** The key a withheld finding had before, by which a note written then is still matched. It is never printed. */
  [HIDDEN_KEY]?: string;
  finding_key: string;
  check: string;
  outcome: Outcome;
  reason_code?: string;
  subject: string;
  sentence?: { text: string; sha256: string };
  source?: string;
  item?: { record: string; content_sha256: string };
  evidence: Evidence[];
  fixes: string[];
  rules: string[];
  message: string;
  why: string;
  suggestions: string[];
  /** The notes that apply, each with who wrote it and why. */
  annotations: { id: string; effect: string; by: string; reason: string }[];
  /** Set when nothing shows anything wrong and the result only says what was not covered. It is not open. */
  coverage_only?: boolean;
  /** Set when text of this finding was withheld because it held part of a restricted value. No note can bind it. */
  withheld?: boolean;
  /** A person's source-details review that covers what could not be compared. */
  confirmed_by?: string;
  open: boolean;
}

/** A check that applies to the project and that this version cannot run. */
export interface NotRun { check: string; reason: "not_implemented" }

/** A number in a citing sentence that is marked as an identifier, so `number.present` did not look for it. */
export interface LeftOutNumber { subject: string; where: string; number: string; rule: LeftOutRule }

export interface Unreviewed{ record: string; kind: string; reason: "unreviewed" | "not_admitted"; locations: string[] }

export interface Summary {
  pass: number; fail: number; unverifiable: number; open: number; dismissed: number; confirmed: number;
  unreviewed: number; could_not_check: number; not_implemented: number;
}

export interface ReportBody {
  mode: "work" | "draft" | "camera-ready" | "reviewer";
  /** What a build says of itself. Present only in a build's report. */
  build?: BuildFacts;
  scope: "all";
  changed: string[];
  inputs: { corpus_sha256: string; manuscript: { path: string; sha256: string }[]; research: { path: string; sha256: string }[]; profiles: string[] };
  tools: Record<string, string>;
  results: Result[];
  not_run: NotRun[];
  /** What has been compared with and reviewed for each source file. Not findings. */
  verification: Coverage[];
  unreviewed: Unreviewed[];
  /** Where the manuscript marks words `.not-quote`, which no check reads as a quotation. Present only where it does. */
  not_quotes?: { path: string; line: number; column: number }[];
  /** The numbers in citing sentences that `number.present` did not look for, and why. Present only where there are any. */
  numbers_left_out?: LeftOutNumber[];
  /** Open takeover items grouped by cause. Present only where takeover left any. They are not findings. */
  takeover?: OpenTakeover;
  redaction: "none";
  label: "checked_clean" | "open_findings";
  summary: Summary;
}

export interface CheckReport {
  schema: "stemma.check-report/0";
  body: ReportBody;
  run: { started: string; duration_ms: number; platform: string };
}
