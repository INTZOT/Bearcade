import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const targets = [
  path.join(root, "animation_controllers"),
  path.join(root, "resource-pack", "animation_controllers"),
  path.join(root, "resource-pack", "entity"),
];

let changedFiles = 0;
let changedCalls = 0;

function visit(file) {
  if (!file.endsWith(".json")) return;
  const source = readFileSync(file, "utf8");
  let count = 0;
  const migrated = source.replace(
    /query\.is_item_name_any\('([^']+)',\s*0,\s*/g,
    (_, slot) => {
      count++;
      return `query.is_item_name_any('${slot}', `;
    },
  );
  if (count === 0 || migrated === source) return;
  writeFileSync(file, migrated);
  changedFiles++;
  changedCalls += count;
  console.log(`${path.relative(root, file)}: ${count}`);
}

function walk(target) {
  if (!statSync(target).isDirectory()) {
    visit(target);
    return;
  }
  for (const name of readdirSync(target)) {
    const child = path.join(target, name);
    if (statSync(child).isDirectory()) walk(child);
    else visit(child);
  }
}

for (const target of targets) walk(target);
console.log(`迁移完成：${changedFiles} 个文件，${changedCalls} 处调用`);
