# Running `stemma check` in another repository's CI

Authors install the plugin and never need this page. It is for a repository
that keeps a Stemma project (often in a subfolder) and wants its CI to run
`stemma check` without Claude Code or the plugin. You download one file, check
its digest, and run it with a pinned Bun. No package is installed.

## What each release holds

Each release after 0.0.26 attaches two files to its
[GitHub release](https://github.com/DocumentDrivenDX/stemma/releases):

| File | What it is |
|---|---|
| `stemma.js` | Stemma's command line as one file. It needs nothing beside it to run `check`, `doctor` and `version`. |
| `stemma.js.sha256` | Its SHA-256, in the format `sha256sum --check` reads. |

The download addresses are:

```text
https://github.com/DocumentDrivenDX/stemma/releases/download/v<version>/stemma.js
https://github.com/DocumentDrivenDX/stemma/releases/download/v<version>/stemma.js.sha256
```

The release-tag run builds and attaches them, and never replaces a file already
attached under that version. The licenses of Stemma and of the code bundled in
the file are in a comment at its top.

## Pin the digest

Read the digest once from that release's `stemma.js.sha256` and write it into
your workflow, next to the version. Check the downloaded file against your
written digest, not against a `stemma.js.sha256` downloaded in the same run:
that one comes from the same place as the file, so it shows only that the
download was not damaged. To move to a new release, change the version and the
digest together.

A digest from the same publisher does not protect you against that publisher's
account being misused. To check the file independently, check out the release
tag and run `./scripts/dev.sh release-file <dir>`, which builds the same file
and digest. Whether a build on another machine gives the same bytes has not been
shown yet.

## Bun

The file runs only on **Bun 1.4.5**, the version Stemma pins. On any other
version it exits with code 4 and checks nothing. Start it with all three of
these flags:

```sh
bun --no-install --no-env-file --config=/dev/null stemma.js check --project <absolute path to the project>
```

Without `--no-install` it exits with code 4. The other two flags stop Bun from
loading a `.env` or `bunfig.toml` in the working directory.

The plugin's launcher gets Bun from the npm registry and checks a pinned
SHA-512 before unpacking it. A CI step can do the same. For Linux on x64 the
package is
`https://registry.npmjs.org/@oven/bun-linux-x64-baseline/-/bun-linux-x64-baseline-1.4.5.tgz`
and its SHA-512, base64, is
`s8yMwYcFnnrA178gji0gZbkE2WVDej/Ti1x770oPfihxyRxSMNhGhiAQNXV53aDeraZxksdvKV/RAdQBCd0qPA==`.
The digests for the other systems are in
[`scripts/stemma.sh`](../scripts/stemma.sh). A setup action that installs
Bun 1.4.5 works too, if you pin the action to a commit.

## What `check` needs and does

- **Nothing beside the file.** The code of every library is inside it. Stemma
  ships no native module. The PDF library inside the file can use an optional
  native drawing package, `@napi-rs/canvas`, which is never shipped; `check`
  never loads the PDF library.
- **No network.** `check` works offline.
- **git, where it can use it.** Like every command, `check` lists the project's
  files with `git` when the project is in a repository git can read, and
  otherwise looks at every file that is not hidden, outside hidden, `build` and
  `node_modules` folders. GitHub's runners have git, and `actions/checkout`
  makes such a repository. It fetches
  one commit unless told otherwise, and in such a shallow clone of a project that
  holds catalog files the catalog checks (`catalog.incomplete`,
  `catalog.revert_resurrected`) say `unverifiable`. Where that
  commit holds none and earlier ones did, they give no result. Give it
  `fetch-depth: 0` for them to read the history.
  [disposable-clone.md](disposable-clone.md) says what else was seen to differ in
  a copy, and what a clone lacks.
- **It writes one file:** the full report, at `.stemma/reports/check.json`
  inside the project.

Other commands, such as those that read a PDF, serve or export the explorer, or
typeset, need files the plugin keeps beside its own copy of the command line.
They are not supported from this file: use the plugin for them. The same holds
for a worker that runs `passage find`, `passage capture` or `source convert` in
a [disposable clone](disposable-clone.md) (decided 2026-12-25).

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Checked, and nothing is open |
| 1 | Checked, and findings are open: a report, not a failure |
| 2 | Usage error |
| 3 | The project cannot be read well enough to check |
| 4 | Wrong Bun version, or Bun started without `--no-install` |
| 5 | The request is not valid as given |
| 70 | Internal error; no result may be read as a pass |

Stemma reports findings; it never asks you to stop work for them. The example
below fails the step only when the check could not run (any code above 1) and
puts the report in the run's summary. Whether open findings should fail your
build is your decision; Stemma's own repository makes no check required.

## Example: a check-only GitHub Actions step

Replace the version, the digest and the project path. This step runs on a Linux
x64 runner.

```yaml
      - uses: actions/checkout@<pinned commit>
        with:
          fetch-depth: 0
      - name: Stemma check
        env:
          STEMMA_VERSION: "<a release version later than 0.0.26>"
          STEMMA_SHA256: "<the digest in that release's stemma.js.sha256>"
          BUN_VERSION: "1.4.5"
          BUN_SHA512: "s8yMwYcFnnrA178gji0gZbkE2WVDej/Ti1x770oPfihxyRxSMNhGhiAQNXV53aDeraZxksdvKV/RAdQBCd0qPA=="
          PROJECT: "${{ github.workspace }}/<path to the Stemma project>"
        run: |
          tools="$RUNNER_TEMP/stemma"
          mkdir -p "$tools"
          cd "$tools"
          curl -fsSL --proto '=https' --proto-redir '=https' -o bun.tgz \
            "https://registry.npmjs.org/@oven/bun-linux-x64-baseline/-/bun-linux-x64-baseline-$BUN_VERSION.tgz"
          if [ "$(openssl dgst -sha512 -binary bun.tgz | openssl base64 -A)" != "$BUN_SHA512" ]; then
            echo "::error::The Bun archive does not match its pinned digest."; exit 1
          fi
          tar -xzf bun.tgz package/bin/bun
          curl -fsSL --proto '=https' --proto-redir '=https' -o stemma.js \
            "https://github.com/DocumentDrivenDX/stemma/releases/download/v$STEMMA_VERSION/stemma.js"
          echo "$STEMMA_SHA256  stemma.js" | sha256sum --check --strict
          code=0
          ./package/bin/bun --no-install --no-env-file --config=/dev/null stemma.js \
            check --project "$PROJECT" --summary > check.txt || code=$?
          cat check.txt
          { echo '```text'; cat check.txt; echo '```'; } >> "$GITHUB_STEP_SUMMARY"
          # 1 means findings are open: a report, not a failure.
          [ "$code" -le 1 ] || exit "$code"
```

`--summary` prints the report by check. Leave it out for every finding, or use
`--format json` instead to get the report as one JSON document on standard output.
