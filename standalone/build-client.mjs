// Standalone client build: the same Bun.build configuration the Muse
// space SDK uses for this app (see vendor/space-sdk/dist/build.js —
// production NODE_ENV, assets/[name]-[hash] naming, tailwind plugin),
// minus the hosted platform's publish guard. Output: client/dist.

import { rm } from "node:fs/promises";
import { basename } from "node:path";
import tailwindPlugin from "bun-plugin-tailwind";

const OUTDIR = "./client/dist";

await rm(OUTDIR, { force: true, recursive: true });
const result = await Bun.build({
  entrypoints: ["./client/index.html"],
  outdir: OUTDIR,
  minify: true,
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  naming: {
    asset: "assets/[name]-[hash].[ext]",
    chunk: "assets/[name]-[hash].[ext]",
    entry: "[name].[ext]",
  },
  plugins: [tailwindPlugin],
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  throw new Error("client build failed; see logged diagnostics");
}

// Bun emits imported-asset URLs as bare ./<name>-<hash>.<ext>; re-prefix
// them to ./assets/... so they resolve inside client/dist (same fix the
// SDK build applies).
const assetFiles = result.outputs
  .filter((output) => output.kind === "asset")
  .map((output) => basename(output.path));
for (const output of result.outputs) {
  if (!/\.(js|css|html)$/.test(output.path)) continue;
  let text = await output.text();
  let changed = false;
  for (const name of assetFiles) {
    const bare = `./${name}`;
    if (text.includes(bare)) {
      text = text.split(bare).join(`./assets/${name}`);
      changed = true;
    }
  }
  if (changed) await Bun.write(output.path, text);
}
// Copy client/public (PWA manifest, service worker, icons) to the dist
// root untouched: installability needs them at stable unhashed paths
// (/manifest.webmanifest, /sw.js for root scope, /icons/...).
import { cp } from "node:fs/promises";
await cp("./client/public", OUTDIR, { recursive: true });

// Inject the PWA <link> tags into the built index.html. They cannot
// live in client/index.html: Bun's HTML bundler tries to resolve the
// absolute hrefs as bundle assets and fails the build.
const indexPath = `${OUTDIR}/index.html`;
const indexHtml = await Bun.file(indexPath).text();
const pwaLinks = [
  '<link rel="manifest" href="/manifest.webmanifest" />',
  '<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />',
  '<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png" />',
].join("");
await Bun.write(indexPath, indexHtml.replace("</head>", `${pwaLinks}</head>`));

console.log(`client built -> ${OUTDIR}`);
