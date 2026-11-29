// `review add`, `review list` and `coverage`, and a reviewer's comments:
// `review comment …` and `review import`.
import { reviewComment, reviewImport } from "../review-comments.ts";
import { coverage, reviewAdd, reviewList } from "../sources.ts";
import { type CommandGroup, LIST, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "review",
  options: {
    actor: STRING, scope: STRING, pages: STRING, passage: STRING, fields: STRING, against: STRING, outcome: STRING,
    flag: LIST, "original-sha256": STRING, note: STRING, export: STRING, claim: LIST, input: STRING, file: STRING, reviewer: STRING,
  },
  usage: [
    "  review add <text id> --scope whole_page|passage|quotations|page_number|source_details --against <text>",
    "             --outcome agrees|corrected|disagrees|flagged --actor <kind>:<name> [--pages <indexes>]",
    "             [--passage <id>] [--fields <list>] [--flag \"<index>|<reading>|<suggestion>|<note>\"]...",
    "             [--original-sha256 <hex>] [--note <text>]",
    "  review list [<text id>]",
    "  coverage [<text id>]",
    "  review comment add --export <dir> --claim <id> --input <text file> --file <comment file> [--reviewer <name>]",
    "  review comment list --file <comment file>",
    "  review comment edit <comment id> --input <text file> --file <comment file> | review comment remove <comment id> --file <comment file>",
    "  review import <comment file>",
  ],
  commands: {
    // They need no project and write only the reviewer's own file, so no project lock is taken.
    "review comment": { options: ["export", "claim", "input", "file", "reviewer"], run: (options, rest) => reviewComment(options, rest) },
    "review import": { options: [], args: 1, writes: true, run: (options, rest) => reviewImport(options, rest) },
    "review add": { options: ["actor", "scope", "pages", "passage", "fields", "against", "outcome", "flag", "original-sha256", "note"], args: 1, writes: true, run: (options, rest) => reviewAdd(options, rest[0]) },
    "review list": { options: [], args: 1, run: (options, rest) => reviewList(options, rest[0]) },
    coverage: { options: [], args: 1, run: (options, rest) => coverage(options, rest[0]) },
  },
  notYet: ["review baseline", "review needed"],
};
