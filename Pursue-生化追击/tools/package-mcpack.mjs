import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { zipDirectory } from "../../scripts/zip.mjs";

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const name = process.argv[2];
if (name !== "pursue" && name !== "pursue_hud" && name !== "addon") {
  throw new Error("用法: node tools/package-mcpack.mjs <pursue|pursue_hud|addon>");
}

const staging =
  name === "addon"
    ? path.join(root, "dist", "staging")
    : path.join(root, "dist", "staging", name);
const packages = path.join(root, "dist", "packages");
mkdirSync(packages, { recursive: true });
const output = path.join(packages, name === "addon" ? "bearcade.mcaddon" : `${name}.mcpack`);
await zipDirectory(staging, output);
console.log(`已生成 ${output}`);
