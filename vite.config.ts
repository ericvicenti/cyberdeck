import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Not here: on iris (Ubuntu) vite runs under the system Node 18, which lacks it.
const here = dirname(fileURLToPath(import.meta.url));

// Keep the renderer, worker, fonts and image decoders at the same pinned version.
// Versioned assets are additive on fleet installs so open tabs retain their build.
const require = createRequire(import.meta.url);
// The patched agents renderer uses the same SHA-256 implementation as the
// pinned Seed client. Resolve from its package even with nested dependencies.
const seedClientRequire = createRequire(require.resolve("@seed-hypermedia/client/package.json"));
const pdfRoot = dirname(require.resolve("pdfjs-dist/package.json"));
const pdfVersion = JSON.parse(readFileSync(join(pdfRoot, "package.json"), "utf8")).version;
const pdfAssets = ["cmaps", "standard_fonts", "wasm", "iccs"].flatMap(group =>
  readdirSync(join(pdfRoot, group)).map(name => ({ name: `assets/pdfjs-${pdfVersion}/${group}/${name}`, file: join(pdfRoot, group, name) })));

// The npm package omits Mozilla's complete viewer. Keep this release-matched
// subset local so a private PDF never needs a third-party viewer or asset host.
const archive = join(here, "ui/vendor/pdf-viewer", `web-${pdfVersion}.tar.gz`);
const archiveDigest = createHash("sha256").update(readFileSync(archive)).digest("hex");
if (archiveDigest !== "2b3d62849c1f9356f5adcd1f1f6401afd45e3fc5fdcb9604c1545194833d62f8") throw new Error("Unrecognized PDF viewer archive");
const bootstrap = readFileSync(join(here, "ui/vendor/pdf-viewer/boot.mjs"));
const viewerContents = new Map<string, Buffer>();
const extracted = mkdtempSync(join(tmpdir(), "cyberdeck-pdf-viewer-"));
try {
  execFileSync("tar", ["-xzf", archive, "-C", extracted]);
  for (const name of readdirSync(extracted, { recursive: true, withFileTypes: true })) {
    if (!name.isFile()) continue;
    // Node 18.19 (iris) has Dirent.path but not parentPath.
    const path = join(name.parentPath ?? (name as unknown as { path: string }).path, name.name);
    viewerContents.set(path.slice(extracted.length + 1), readFileSync(path));
  }
} finally { rmSync(extracted, { recursive: true, force: true }); }
for (const name of readdirSync(join(pdfRoot, "web/images"))) {
  viewerContents.set("web/images/" + name, readFileSync(join(pdfRoot, "web/images", name)));
}
viewerContents.set("build/pdf.mjs", readFileSync(join(pdfRoot, "build/pdf.mjs")));
const html = "web/viewer.html";
const index = viewerContents.get(html)!.toString();
// The parent supplies authenticated bytes and owns the document. The generic
// standalone URL/file loader and automatic print actions have no owner here.
viewerContents.set(html, Buffer.from(index.replace('<script src="../build/pdf.mjs" type="module"></script>', "")
  .replace('<script src="viewer.mjs" type="module"></script>', '<script src="boot.mjs" type="module"></script>')));
// The generic viewer exposes Next and Previous, but no direct occurrence
// selection. Guard the two release-specific extension points on upgrades.
const controller = "class PDFFindController {";
const countMatches = "    const pageMatchesCount = matches.length;";
const viewerModule = viewerContents.get("web/viewer.mjs")!.toString();
if (viewerModule.split(controller).length !== 2 || viewerModule.split(countMatches).length !== 2) throw new Error("Unrecognized PDF find controller");
const findSelection = readFileSync(join(here, "ui/vendor/pdf-viewer/find-selection.txt"), "utf8");
viewerContents.set("web/viewer.mjs", Buffer.from(viewerModule.replace(controller, controller + "\n" + findSelection)
  .replace(countMatches, countMatches + '\n    this._eventBus.dispatch("navigationfindpage", {pageIndex});')));
viewerContents.set("web/boot.mjs", bootstrap);
const viewerDigest = createHash("sha256");
for (const name of [...viewerContents.keys()].sort()) {
  viewerDigest.update(name).update("\0").update(createHash("sha256").update(viewerContents.get(name)!).digest());
}
const viewerBase = `assets/pdfjs-original-${pdfVersion}-${viewerDigest.digest("hex").slice(0, 16)}`;
const viewerFiles = new Map([...viewerContents].map(([name, bytes]) => [viewerBase + "/" + name, bytes]));
// The portal sends X-Frame-Options on HTTP documents. Construct the reader
// from this compile-time template inside the authenticated dashboard instead.
// Only packaged assets are substituted. The upstream CSP stays on the reader.
const viewerMarkup = viewerContents.get(html)!.toString()
  .replace('href="locale/locale.json"', `href="/${viewerBase}/web/locale/locale.json"`)
  .replace('href="viewer.css"', `href="/${viewerBase}/web/viewer.css"`)
  .replace('src="boot.mjs"', `src="/${viewerBase}/web/boot.mjs"`);
export default defineConfig({
  root: "ui",
  define: { __ORIGINAL_PDF_MARKUP__: JSON.stringify(viewerMarkup) },
  plugins: [react(), tailwindcss(), {
    name: "seed-plan-digest",
    enforce: "pre",
    resolveId(source, importer) {
      if (importer?.includes("/@seed-hypermedia/agents-ui/") &&
          (source === "@noble/hashes/sha2.js" || source === "@noble/hashes/utils.js"))
        return seedClientRequire.resolve(source);
    },
  }, {
    name: "pdf-preview-assets",
    generateBundle() {
      for (const [fileName, source] of viewerFiles) this.emitFile({ type: "asset", fileName, source });
      for (const asset of pdfAssets) this.emitFile({ type: "asset", fileName: asset.name, source: readFileSync(asset.file) });
      this.emitFile({ type: "asset", fileName: `assets/pdfjs-${pdfVersion}/LICENSE`, source: readFileSync(join(pdfRoot, "LICENSE")) });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split("?")[0].slice(1) || "";
        const viewer = viewerFiles.get(path);
        if (viewer) {
          const mime = path.endsWith(".mjs") ? "text/javascript" : path.endsWith(".html") ? "text/html" :
            path.endsWith(".css") ? "text/css" : path.endsWith(".svg") ? "image/svg+xml" : path.endsWith(".json") ? "application/json" : "text/plain";
          res.setHeader("Content-Type", mime); res.end(viewer); return;
        }
        const asset = pdfAssets.find(asset => `/${asset.name}` === req.url?.split("?")[0]);
        if (!asset) return next();
        res.setHeader("Content-Type", asset.name.endsWith(".wasm") ? "application/wasm" : asset.name.endsWith(".js") ? "text/javascript" : "application/octet-stream");
        res.end(readFileSync(asset.file));
      });
    },
  }],
  build: {
    outDir: "../dist/ui",
    emptyOutDir: true,
    rollupOptions: {
      input: { main: "ui/index.html", spotifyPlayer: "ui/spotify-player.html" },
    },
  },
  server: {
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4777",
        ws: true,
      },
    },
  },
});
