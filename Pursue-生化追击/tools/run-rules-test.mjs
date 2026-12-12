import { build } from "esbuild";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { mkdir, rm } from "node:fs/promises";

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(toolsDir, "test_rules.ts");
const tmpDir = path.join(toolsDir, ".tmp");
const outfile = path.join(tmpDir, "test_rules.mjs");

try {
  await mkdir(tmpDir, { recursive: true });
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node20",
    sourcemap: false,
    logLevel: "warning",
  });
  await import(pathToFileURL(outfile).href);
} finally {
  await rm(tmpDir, { recursive: true, force: true });
}
