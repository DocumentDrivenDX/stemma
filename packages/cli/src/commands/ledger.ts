// `ledger` and `ledger sheet`.
import { ledgerCommand, ledgerSheetCommand } from "../ledger.ts";
import { type CommandGroup, FLAG, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "ledger",
  options: { chapter: STRING, actionable: FLAG },
  usage: [
    "  ledger [--chapter <id>] [--actionable]",
    "             show each citation as one checking row: sentence, source, locator, extract, findings, model verdict, repair",
    "  ledger sheet <file> [--chapter <id>] [--actionable]",
    "             write or refresh a docsync.sheet/1 JSON ledger for syncing with .xlsx, Google Sheets, or Office 365",
  ],
  commands: {
    ledger: { options: ["chapter", "actionable"], args: 0, run: (options) => ledgerCommand(options) },
    "ledger sheet": { options: ["chapter", "actionable"], args: 1, writes: true, run: (options, rest) => ledgerSheetCommand(options, rest[0]) },
  },
};
