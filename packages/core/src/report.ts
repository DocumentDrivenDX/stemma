import type { LeftOutRule }from "./checks/identifier-numbers.ts";
import type { OpenTakeover } from "./intake-groups.ts";
import type { Coverage } from "./verification.ts";

export type Outcome = "pass" | "fail" | "unverifiable";

export interface BuildFacts {
  citation_style: { id: string; placement: "notes"; stated?: string };
  style_status: "unverified";
  notes: string[];
}

export interface Evidence { name: string; class: "source_text" | "manuscript" | "metadata" | "location"; value: string }

export const KEYED_FROM: unique symbol = Symbol("stemma.keyed-from");
export const HIDDEN_KEY: unique symbol = Symbol("stemma.hidden-key");

export interface Result {
  [KEYED_FROM]?: string[];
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
  annotations: { id: string; effect: string; by: string; reason: string }[];
  coverage_only?: boolean;
  withheld?: boolean;
  confirmed_by?: string;
  open: boolean;
}

export interface NotRun { check: string; reason: "not_implemented" }

export interface LeftOutNumber { subject: string; where: string; number: string; rule: LeftOutRule }

export interface Unreviewed{ record: string; kind: string; reason: "unreviewed" | "not_admitted"; locations: string[] }

export interface Summary {
  pass: number; fail: number; unverifiable: number; open: number; dismissed: number; confirmed: number;
  unreviewed: number; could_not_check: number; not_implemented: number;
}

export interface ReportBody {
  mode: "work" | "draft" | "camera-ready" | "reviewer";
  build?: BuildFacts;
  scope: "all";
  changed: string[];
  inputs: { corpus_sha256: string; manuscript: { path: string; sha256: string }[]; research: { path: string; sha256: string }[]; profiles: string[] };
  tools: Record<string, string>;
  results: Result[];
  not_run: NotRun[];
  verification: Coverage[];
  unreviewed: Unreviewed[];
  not_quotes?: { path: string; line: number; column: number }[];
  numbers_left_out?: LeftOutNumber[];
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
