import { build } from "esbuild";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

const { code } = await build({
  entryPoints: ["src/bookmarklet.js"],
  bundle: false,
  minify: true,
  write: false,
  target: "es2020",
  format: "iife",
}).then((r) => ({ code: r.outputFiles[0].text.trim().replace(/;$/, "") }));

// The bookmark is a tiny loader that pulls the full script from where the site is hosted, because the
// script itself (tens of KB) is too long to be a usable javascript: bookmark.
// Set ANNO_BASE to host it elsewhere, e.g. ANNO_BASE=http://localhost:8000/ npm run build
const base = (process.env.ANNO_BASE || "https://tonyfast.github.io/anno/").replace(/\/?$/, "/");
// `mode` "read" opens the reading interface (no editing tools); otherwise a second click just toggles.
const makeLoader = (mode) =>
  `(()=>{var a=window.__anno__;if(a){${mode === "read" ? 'a.setMode("read")' : "a.toggle()"};return}` +
  `${mode === "read" ? 'window.__anno_mode__="read";' : ""}var s=document.createElement("script");` +
  `s.src=${JSON.stringify(base + "bookmarklet.js")};` +
  `s.onerror=()=>alert("anno: could not load "+s.src+" (this page may block external scripts)");` +
  `(document.head||document.documentElement).appendChild(s)})()`;
const href = `javascript:${encodeURIComponent(makeLoader("edit"))}`;
const readHref = `javascript:${encodeURIComponent(makeLoader("read"))}`;
const template = await readFile("src/install.html", "utf8");
const escapeAttr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

await mkdir("dist", { recursive: true });
await writeFile("dist/bookmarklet.js", code + "\n");
await cp("samples", "dist/samples", { recursive: true, filter: (file) => !file.endsWith(".DS_Store") });
await writeFile("dist/loader.txt", href + "\n");
await writeFile("dist/loader-read.txt", readHref + "\n");
await writeFile(
  "dist/index.html",
  template
    .replaceAll("{{HREF}}", () => escapeAttr(href))
    .replaceAll("{{READ_HREF}}", () => escapeAttr(readHref))
    .replace("{{SIZE}}", String(href.length))
    .replace("{{CODE}}", () => code.replace(/<\/script/gi, "<\\/script")),
);
console.log(`built dist/: bookmark ${href.length} chars -> ${base}bookmarklet.js (${(code.length / 1024).toFixed(1)} KB)`);
