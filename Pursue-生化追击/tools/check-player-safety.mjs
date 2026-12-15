import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const gameRoot = path.join(root, "Pursue-生化追击");

// 行为侧覆盖 minecraft:player 仍然禁止(会覆盖服务端玩家实体)。
// 客户端渲染覆盖 resource-pack/entity/player.entity.json 是允许的:
// 枪械 viewmodel / 假手臂 / 虚拟准星都依赖它。
const forbidden = [path.join(gameRoot, "entities", "player.json")];
const clientOverride = path.join(
  gameRoot,
  "resource-pack",
  "entity",
  "player.entity.json",
);

const failures = [];
for (const file of forbidden) {
  if (existsSync(file)) {
    failures.push(`仍存在会覆盖原版玩家行为实体的文件: ${path.relative(root, file)}`);
  }
}

if (!existsSync(clientOverride)) {
  failures.push(
    "缺少 resource-pack/entity/player.entity.json(枪械 viewmodel / 虚拟准星渲染所需)",
  );
} else {
  try {
    JSON.parse(readFileSync(clientOverride, "utf8"));
  } catch (error) {
    failures.push(`玩家客户端实体 JSON 无法解析: ${error.message}`);
  }
}

// 旧版三参数 is_item_name_any('slot.weapon.mainhand', 0, ...) 已不合法;
// 容器槽形式 ('slot.hotbar', 8, ...) 是合法写法,不受影响。
const legacyMolang = [];
function walk(directory) {
  if (!existsSync(directory)) return;
  for (const name of readdirSync(directory)) {
    if (name === "docs" || name === "node_modules") continue;
    const file = path.join(directory, name);
    if (statSync(file).isDirectory()) {
      walk(file);
    } else if (
      file.endsWith(".json") &&
      /query\.is_item_name_any\(\s*'slot\.weapon\.mainhand'\s*,\s*\d+\s*,/.test(
        readFileSync(file, "utf8"),
      )
    ) {
      legacyMolang.push(path.relative(root, file));
    }
  }
}
walk(path.join(gameRoot, "resource-pack"));
walk(path.join(gameRoot, "entities"));
if (legacyMolang.length > 0) {
  failures.push(`仍有旧版 is_item_name_any 三参数调用: ${legacyMolang.join(", ")}`);
}

if (failures.length > 0) {
  console.error(failures.map((message) => `✗ ${message}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log(
    "✓ 未覆盖玩家行为实体,客户端枪械 viewmodel 已启用,枪械 Molang 查询格式正常",
  );
}
