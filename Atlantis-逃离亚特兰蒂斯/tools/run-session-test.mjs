// 用 esbuild 把 TypeScript 测试打包成可被 Node 直接执行的 ESM,然后运行。
// 用法:node tools/run-session-test.mjs
import { build } from "esbuild";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { mkdir, rm } from "node:fs/promises";

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(toolsDir, "test_session.ts");
// 不使用系统临时目录(沙箱可能禁止写),临时产物放包内 tools/.tmp 并在结束后删除
const tmpDir = path.join(toolsDir, ".tmp");
const outfile = path.join(tmpDir, "test_session.mjs");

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
