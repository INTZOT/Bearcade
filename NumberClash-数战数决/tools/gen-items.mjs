// 生成 NumberClash 自定义物品 JSON(行为包 items/)。
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const DIR = path.join(process.cwd(), "NumberClash-数战数决", "items");

/** key=图标/后缀, name=中文显示名, stack=最大堆叠 */
const ITEMS = [
  { key: "plus1", name: "+1", stack: 16 },
  { key: "plus2", name: "+2", stack: 16 },
  { key: "plus3", name: "+3", stack: 16 },
  { key: "plus5", name: "+5", stack: 16 },
  { key: "minus1", name: "-1", stack: 16 },
  { key: "minus2", name: "-2", stack: 16 },
  { key: "minus3", name: "-3", stack: 16 },
  { key: "minus5", name: "-5", stack: 16 },
  { key: "mul2", name: "×2", stack: 16 },
  { key: "mul3", name: "×3", stack: 16 },
  { key: "mul5", name: "×5", stack: 16 },
  { key: "div2", name: "÷2", stack: 16 },
  { key: "div3", name: "÷3", stack: 16 },
  { key: "div5", name: "÷5", stack: 16 },
  { key: "reflect10", name: "对10取反", stack: 16 },
  { key: "reflect20", name: "对20取反", stack: 16 },
  { key: "reflect50", name: "对50取反", stack: 16 },
  { key: "reflect100", name: "对100取反", stack: 16 },
  { key: "swap", name: "对调", stack: 16 },
  { key: "mode", name: "模式投票", stack: 1 },
];

await mkdir(DIR, { recursive: true });

for (const item of ITEMS) {
  const data = {
    format_version: "1.20.30",
    "minecraft:item": {
      description: {
        identifier: `bearcade:numclash_${item.key}`,
        menu_category: { category: "items" },
      },
      components: {
        "minecraft:max_stack_size": item.stack,
        "minecraft:icon": { texture: `bearcade_numclash_${item.key}` },
        "minecraft:display_name": { value: item.name },
        "minecraft:cooldown": {
          duration: 0.1,
          category: "bearcade_numclash_item",
        },
        "minecraft:on_use": {
          on_use: { event: "bearcade:numclash_swing" },
        },
      },
      events: {
        "bearcade:numclash_swing": { swing: {} },
      },
    },
  };
  const file = path.join(DIR, `numclash_${item.key}.item.json`);
  await writeFile(file, JSON.stringify(data, null, 2) + "\n", "utf8");
  console.log("已生成", path.basename(file));
}
