import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

async function loadEsbuild() {
  try {
    return await import("esbuild");
  } catch {
    const require = createRequire(import.meta.url);
    const fallback = join(here, "../../../extensions/hypeproof-chat/node_modules/esbuild");
    return require(fallback);
  }
}

export async function buildDemo() {
  const esbuild = await loadEsbuild();
  await esbuild.build({
    entryPoints: [join(here, "demo.mjs")],
    bundle: true,
    outfile: join(here, "demo.js"),
    format: "esm",
    platform: "browser",
    logLevel: "silent",
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await buildDemo();
  console.log("built demo/demo.js");
}
