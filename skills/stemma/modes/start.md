# Starting a project

For a new report or book, and for a chapter already taken over: the same steps
give both the same records. Keep it short. The author answers what they know
now and goes straight on to their work.

## Steps

1. If the directory is not a Stemma project yet, run `init`.
2. Ask once, in one message, in plain words:
   - the **thesis**: what the work argues;
   - the **audience**: who it is for;
   - the **scope**: what it covers and leaves out;
   - the **citation style** they use;
   - optionally, the **theoretical constructs** the work leans on, with what each
     means in it, and the **research methodology**. Say that both are optional
     and can be added or changed at any time.

   Any answer may be left blank. Do not ask for anything else, do not ask again
   for what they skipped, and do not hold back research or writing until they
   answer. Where they have already said some of it, use their words and ask only
   for the rest.
3. Write only what they stated to a file outside the project, and run:

   ```sh
   setup --input <absolute file> --actor person:<their name>
   ```

   Use `person:` only when every value is in the author's own words as given.
   Anything you worded, condensed or proposed is `model:<your model name>`; run
   `setup` separately for those, and say they are your wording. The input, every
   field optional:

   ```json
   {
     "thesis": "…", "audience": "…", "scope": "…",
     "citation_style": "chicago-notes-bibliography",
     "constructs": [{"label": "…", "definition": "…", "ownership": "author"}],
     "methodology": "…"
   }
   ```

   `{}` creates only what is missing. A construct's `ownership` is `author` or
   `borrowed`; for a borrowed one, give `origin_source` the ID of its source
   record when the project has it. Leave out what the author did not say.
4. Tell them what the project now holds and what is missing, as the command
   shows it. A missing input is not a problem to fix. Add no placeholder text.

## Citation style

Stemma formats one style: Chicago, notes and bibliography, named
`chicago-notes-bibliography`. When the author uses another, leave
`citation_style` out, say plainly that Stemma cannot format theirs, and, if they
want it kept, record their words as a standing rule or a decision-log entry.
With no style stated, Stemma uses the Chicago style by default; never record
that default as their choice.

## Changing what is recorded

`setup` never replaces anything by itself. Where an answer differs from what is
recorded, it writes the rest, shows both values and exits 1. Show the author
both. Only when they choose the new one, run it again with the name in
`replace`: `thesis`, `audience`, `scope`, `citation_style`, `methodology` or
`construct:<label>`. A revision keeps one current statement; git keeps the
earlier ones. Where several records hold a thesis or a methodology, change the
one they mean with `record edit`.

## Standing rules and the logs

- **Standing rules** are `rules.md`, which you read at the start of every
  session. Add a rule only when the author states one, under
  `## RULE-<number> <title>`, never reusing a number. `rules check` reports a
  malformed or repeated heading. Rules guide you; Stemma cannot make a model
  follow them.
- **Changelog, errata and decision log** exist from `setup`, empty. Add an entry
  only when something happened or the author asks:

  ```sh
  log add --record <governing record id> --input <absolute file> --actor <kind>:<name>
  ```

  The input is `{"text": "…"}`, with any of `date` (YYYY-MM-DD), `version`,
  `cause`, `fix` and `chapter`. Give the date when you know it; the command
  fills none. `setup` with `{}` lists the records and their IDs. The decision
  log is for decisions about the work; admitting or rejecting a source is
  `source admit` or `source reject`.
- **Registers** of claims and constructs are those records themselves. There is
  no register file to keep. Show them with `browse` or `record search`;
  `setup`'s output also lists the constructs.

## What this does not do

The thesis is recorded as a claim, so `check` reports it as incomplete until it
has a note behind it, a confidence level and a reason (`claim.complete`). That
is expected at the start; say so and carry on. Checks on constructs are not
built yet, and `check` lists them as not run once a construct is recorded. No
step depends on the methodology yet. Stemma writes no changelog or errata entry
by itself.
