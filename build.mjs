import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const { code } = await build({
  entryPoints: ["src/bookmarklet.js"],
  bundle: false,
  minify: true,
  write: false,
  target: "es2020",
  format: "iife",
}).then((r) => ({ code: r.outputFiles[0].text.trim().replace(/;$/, "") }));

const href = `javascript:${encodeURIComponent(code)}`;
const template = await readFile("src/install.html", "utf8");
const escapeAttr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

await mkdir("dist", { recursive: true });
await writeFile("dist/bookmarklet.js", code + "\n");
await writeFile("dist/bookmarklet.txt", href + "\n");
await writeFile(
  "dist/index.html",
  template
    .replace("{{HREF}}", () => escapeAttr(href))
    .replace("{{SIZE}}", (href.length / 1024).toFixed(1))
    .replace("{{CODE}}", () => code.replace(/<\/script/gi, "<\\/script")),
);
console.log(`built dist/ (${href.length} chars)`);
