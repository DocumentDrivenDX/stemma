import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PLACEHOLDERS } from "../graph/src/page.ts";
import type { PdfAssets } from "../server/src/http.ts";
import { PDF_SCRIPTS, pdfData } from "../server/src/pdf-assets.ts";
import { NO_CONFIG_FLAG } from "../cli/src/runtime.ts";

const root = join(import.meta.dir, "../..");

const packageDir = (name: string, from: string): string => dirname(Bun.resolveSync(`${name}/package.json`, from));

export function explorerLicenses(): Record<string, string> {
  const arras = packageDir("@documentdrivendx/arras-ui", root);
  const reactDom = packageDir("react-dom", root);
  const query = packageDir("@tanstack/react-query", arras);
  const files: [string, string][] = [
    ["arras-ui.md", join(arras, "LICENSE.md")],
    ["react.txt", join(packageDir("react", root), "LICENSE")],
    ["react-dom.txt", join(reactDom, "LICENSE")],
    ["scheduler.txt", join(packageDir("scheduler", reactDom), "LICENSE")],
    ["tanstack-react-query.txt", join(query, "LICENSE")],
    ["tanstack-query-core.txt", join(packageDir("@tanstack/query-core", query), "LICENSE")],
    ["tailwindcss.txt", join(packageDir("tailwindcss", root), "LICENSE")],
    ["graphql.txt", join(import.meta.dir, "licenses/graphql-LICENSE.txt")],
  ];
  return Object.fromEntries(files.map(([name, path]) => [name, readFileSync(path, "utf8").replace(/\r\n?/g, "\n")]));
}

const unixText = (path: string) => readFileSync(path, "utf8").replace(/\r\n?/g, "\n");

export function servedLicenses(): Record<string, string> {
  const pdfjs = packageDir("pdfjs-dist", root);
  const files: [string, string][] = [
    ["pdfjs-dist.txt", join(pdfjs, "LICENSE")],
    ["pdfjs-openjpeg.txt", join(pdfjs, "wasm/LICENSE_PDFJS_OPENJPEG")],
    ["openjpeg.txt", join(pdfjs, "wasm/LICENSE_OPENJPEG")],
    ["pdfjs-jbig2.txt", join(pdfjs, "wasm/LICENSE_PDFJS_JBIG2")],
    ["jbig2.txt", join(pdfjs, "wasm/LICENSE_JBIG2")],
    ["core-js.txt", join(packageDir("core-js", root), "LICENSE")],
  ];
  return Object.fromEntries(files.map(([name, path]) => [name, unixText(path)]));
}

export function pdfScripts(): Record<string, string> {
  const pdfjs = packageDir("pdfjs-dist", root);
  const library = (path: string) => unixText(join(pdfjs, path)).replace(/\n\/\/# sourceMappingURL=.*\n?$/, "\n");
  const entry = Object.keys(PDF_SCRIPTS).filter((path) => path !== "/pdf-worker.js").reverse();
  return {
    "pdf-worker.js": entry.map((path) => `import ${JSON.stringify(path)};\n`).join(""),
    "pdf.worker.min.js": library("legacy/build/pdf.worker.min.mjs"),
    "openjpeg_nowasm_fallback.js": library("wasm/openjpeg_nowasm_fallback.js"),
    "jbig2_nowasm_fallback.js": library("wasm/jbig2_nowasm_fallback.js"),
  };
}

export function servedPdf(): PdfAssets {
  const files = pdfScripts();
  return { scripts: Object.fromEntries(Object.entries(PDF_SCRIPTS).map(([path, file]) => [path, files[file]!])), data: pdfData(packageDir("pdfjs-dist", root)) };
}

const scriptText = (text: string): string => text.replace(/<(?=\/script|script|!--)/gi, "\\x3C");

export async function bundleHost(entry: "host.tsx" | "served.tsx" = "host.tsx") {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "src", entry)], target: "browser", format: "esm", minify: true,
    define: { "process.env.NODE_ENV": '"production"' }, metafile: true,
  });
  if (!built.success || built.outputs.length !== 1) throw new Error(built.logs.join("\n"));
  return { script: await built.outputs[0]!.text(), inputs: Object.keys(built.metafile!.inputs) };
}

function stemmaStyles(): string {
  const directory = mkdtempSync(join(tmpdir(), "stemma-explorer-"));
  try {
    const output = join(directory, "page.css");
    const done = Bun.spawnSync([
      process.execPath, "--no-install", "--no-env-file", NO_CONFIG_FLAG, "--bun",
      join(root, "node_modules/.bin/tailwindcss"), "--input", join(import.meta.dir, "src/page.css"), "--output", output, "--minify",
    ], { cwd: root });
    if (done.exitCode !== 0) throw new Error(done.stderr.toString());
    return readFileSync(output, "utf8");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function pageStyles(): string {
  const arras = readFileSync(join(packageDir("@documentdrivendx/arras-ui", root), "dist/styles.css"), "utf8");
  const layout = unixText(join(import.meta.dir, "src/layout.css"));
  return `${arras}\n${stemmaStyles()}\n${layout}`.replace(/\r\n?/g, "\n");
}

export async function buildServed(): Promise<{ html: string; js: string; css: string; pdf: PdfAssets }> {
  const js = (await bundleHost("served.tsx")).script;
  const html = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="referrer" content="no-referrer">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>Stemma explorer</title>",
    '<link rel="icon" href="data:,">',
    '<link rel="stylesheet" href="/app.css">',
    "</head>",
    "<body>",
    '<div id="root"></div>',
    "<noscript>This page needs JavaScript.</noscript>",
    '<script type="module" src="/app.js"></script>',
    "</body>",
    "</html>",
    "",
  ].join("\n");
  return { html, js, css: pageStyles(), pdf: servedPdf() };
}

export async function buildTemplate(): Promise<string> {
  const script = scriptText((await bundleHost()).script);
  if (/[\r\0]/.test(script)) throw new Error("The explorer script holds a character the page would change.");
  const styles = pageStyles();
  if (/<\/style/i.test(styles)) throw new Error("The explorer styles would end their element.");
  const hash = new Bun.CryptoHasher("sha256").update(script).digest("base64");
  const policy = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
  const data = (id: string, mark: string) => `<script type="application/json" id="${id}">${mark}</script>`;
  const licenses = Object.entries(explorerLicenses()).map(([name, text]) => `=== ${name} ===\n${text}`).join("\n");
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    '<meta name="referrer" content="no-referrer">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>Stemma explorer</title>",
    `<style>${styles}</style>`,
    "</head>",
    "<body>",
    '<div id="root"></div>',
    "<noscript>This page needs JavaScript to show the graph. It sends no request.</noscript>",
    data("stemma-banner", PLACEHOLDERS.banner!),
    data("stemma-module", PLACEHOLDERS.stemma!),
    data("stemma-graph", PLACEHOLDERS.graph!),
    data("stemma-sourceviews", PLACEHOLDERS.sourceviews!),
    data("stemma-manuscript", PLACEHOLDERS.manuscript!),
    data("stemma-maps", PLACEHOLDERS.maps!),
    `<script type="module">${script}</script>`,
    `<script type="text/plain" id="stemma-licenses">${scriptText(licenses)}</script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}
