// The `source` commands.
import { sourceAdmission } from "../edit.ts";
import { sourceCapture, sourceEnrich, sourceHistoryCommand, sourceList, sourceTag, sourceTitle } from "../enrich.ts";
import { sourceLocate } from "../locate.ts";
import { sourceRefetch } from "../refetch.ts";
import { sourceCompare, sourceConvert, sourceLabel, sourcePages, sourceSeal, sourceVerify } from "../sources.ts";
import { type CommandGroup, FLAG, LIST, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "source",
  options: {
    actor: STRING, source: STRING, origin: STRING, "acquired-at": STRING, "source-version": STRING, from: STRING,
    "add-identifier": LIST, set: LIST, author: LIST, lookup: STRING, replace: FLAG, add: LIST, remove: LIST,
    tag: LIST, stage: STRING, has: LIST, note: STRING, url: STRING, kind: STRING, private: STRING, original: STRING, fetch: FLAG, reason: STRING,
    "text-layer": STRING, "page-numbers": STRING, out: STRING, "held-at": STRING, description: STRING, image: LIST,
    transcription: STRING, method: STRING, recognition: STRING, tool: STRING, "tool-version": STRING, "page-map": STRING,
    "auto-pages": FLAG, identity: STRING, "coverage-note": STRING, name: STRING, with: STRING, against: STRING, independent: FLAG,
    repository: STRING, commit: STRING, path: STRING, search: STRING, all: FLAG,
  },
  usage: [
    "  source capture <original> --actor <kind>:<name> --acquired-at <time> [--source <id|key>] [--origin <text>]",
    "             [--source-version <text>] [--repository <address> --commit <40 hex> --path <path in it>]",
    "  source enrich <id|key> --actor <kind>:<name> [--from <text>] [--add-identifier <scheme>:<value>]...",
    '             [--set <name>=<value>]... [--author "<Family, Given>"]... [--replace] | --lookup <resolution id>',
    "  source tag <id|key>... --actor <kind>:<name> [--add <tag>]... [--remove <tag>]... [--from <text>]",
    "  source title (<id|key>... | --all) --actor <kind>:<name>   copy the title a source's capture states (a web page's",
    "             title or first heading) into a record that has none, logged as derived by script; a recorded title is kept",
    "  source list [--tag <tag|namespace:>]... [--stage record|captured|text] [--has identifiers|lookup|tags]...",
    "  source history <id|key>",
    "  source admit <id|key> --actor person:<name> [--reason <text>] [--search <id>]",
    "  source reject <id|key> --actor person:<name> [--reason <text>] [--search <id>]",
    "  source locate <upstream id|source id|key> --actor <kind>:<name> [--note <text>]",
    "             (--url <address> --kind publisher|web_archive|archive [--fetch] | --private <label> [--original <file>])",
    "             adds another place an original can be had from, or compares one; only the upstream record changes",
    "  source refetch [<id|key>]... --actor <kind>:<name>   fetch captured web pages again; keep a changed page as a",
    "             new capture beside the old one, and report each page and where its passages' words stand now",
    "  source pages <original> [--text-layer <file>] [--page-numbers <file>] [--out <file>]",
    "  source convert [<original>] --source <id|key> --acquired-at <time> --actor <kind>:<name> [--origin <text>]",
    "             [--source-version <text>] [--held-at <text>] [--description <text>] [--image <file>]...",
    "             [--transcription <file> | --text-layer <file>] [--method born_text|text_layer|markup|ocr|manual]",
    "             [--recognition <text>] [--tool <name> --tool-version <version>] [--page-map <file> | --auto-pages]",
    "             [--page-numbers <file>] [--identity <file>] [--coverage-note <text>] [--note <text>] [--name <name>]",
    "             [--repository <address> --commit <40 hex> --path <path in it>]  a file from a code repository, kept",
    "             line for line; Stemma reads no repository and runs nothing from one",
    "  source label <text id> --page-map <file> --actor <kind>:<name>",
    "  source seal <text id> --actor person:<name> [--note <text>]",
    "  source verify <text id> --original <file> --actor <kind>:<name>",
    "  source compare <text id> --with <text file> --against <text> [--independent] --actor <kind>:<name>",
  ],
  commands: {
    "source capture": { options: ["actor", "source", "origin", "acquired-at", "source-version", "repository", "commit", "path"],args: 1, writes: true, run: (options, rest) => sourceCapture(options, rest[0]) },
    "source enrich": { options: ["actor", "from", "add-identifier", "set", "author", "lookup", "replace"], args: 1, writes: true, run: (options, rest) => sourceEnrich(options, rest[0]) },
    "source tag": { options: ["actor", "from", "add", "remove"], writes: true, run: sourceTag },
    "source title": { options: ["actor", "all"], writes: true, run: sourceTitle },
    "source list": { options: ["tag", "stage", "has"], args: 0, run: sourceList },
    "source history": { options: [], args: 1, run: (options, rest) => sourceHistoryCommand(options, rest[0]) },
    "source admit": { options: ["actor", "reason", "search"], args: 1, writes: true, run: (options, rest) => sourceAdmission(options, rest[0], "admitted") },
    "source reject": { options: ["actor", "reason", "search"], args: 1, writes: true, run: (options, rest) => sourceAdmission(options, rest[0], "rejected") },
    "source locate": { options: ["actor", "url", "kind", "private", "note", "fetch", "original"], args: 1, writes: true, run: (options, rest) => sourceLocate(options, rest[0]) },
    "source refetch": { options: ["actor"], writes: true, run: sourceRefetch },
    "source pages": { options: ["text-layer", "page-numbers", "out"], args: 1, run: (options, rest) => sourcePages(options, rest[0]) },
    "source convert": {
      options: ["actor", "source", "origin", "acquired-at", "source-version", "held-at", "description", "image", "text-layer", "transcription", "method", "recognition", "tool", "tool-version", "page-map", "auto-pages", "page-numbers", "identity", "coverage-note", "note", "name", "repository", "commit", "path"],
      args: 1,
      writes: true,
      run: sourceConvert,
    },
    "source label": { options: ["actor", "page-map"], args: 1, writes: true, run: (options, rest) => sourceLabel(options, rest[0]) },
    "source seal": { options: ["actor", "note"], args: 1, writes: true, run: (options, rest) => sourceSeal(options, rest[0]) },
    "source verify": { options: ["actor", "original"], args: 1, writes: true, run: (options, rest) => sourceVerify(options, rest[0]) },
    "source compare": { options: ["actor", "with", "against", "independent"], args: 1, writes: true, run: (options, rest) => sourceCompare(options, rest[0]) },
  },
};
