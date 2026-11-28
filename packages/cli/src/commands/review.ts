// `review add`, `review list` and `coverage`.
import { coverage, reviewAdd, reviewList } from "../sources.ts";
import { type CommandGroup, LIST, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "review",
  options: {
    actor: STRING, scope: STRING, pages: STRING, passage: STRING, fields: STRING, against: STRING, outcome: STRING,
    flag: LIST, "original-sha256": STRING, note: STRING,
  },
  usage: [
    "  review add <text id> --scope whole_page|passage|quotations|page_number|source_details --against <text>",
    "             --outcome agrees|corrected|disagrees|flagged --actor <kind>:<name> [--pages <indexes>]",
    "             [--passage <id>] [--fields <list>] [--flag \"<index>|<reading>|<suggestion>|<note>\"]...",
    "             [--original-sha256 <hex>] [--note <text>]",
    "  review list [<text id>]",
    "  coverage [<text id>]",
  ],
  commands: {
    "review add": { options: ["actor", "scope", "pages", "passage", "fields", "against", "outcome", "flag", "original-sha256", "note"], args: 1, writes: true, run: (options, rest) => reviewAdd(options, rest[0]) },
    "review list": { options: [], args: 1, run: (options, rest) => reviewList(options, rest[0]) },
    coverage: { options: [], args: 1, run: (options, rest) => coverage(options, rest[0]) },
  },
  notYet: ["review import", "review comment", "review baseline", "review needed"],
};
