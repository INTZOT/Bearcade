// 校验 NumberClash 包内 JSON 与贴图引用一致性(物品定义 / item_texture / 图标文件 / manifest)。
import { readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const gameDir = path.join(root, "NumberClash-数战数决");
let errors = 0;

function fail(message) {
  errors++;
  console.error("❌", message);
}

function ok(message) {
  console.log("✓", message);
}

const itemsDir = path.join(gameDir, "items");
const itemFiles = (await readdir(itemsDir)).filter((f) => f.endsWith(".json"));
const itemTextures = JSON.parse(
  await readFile(
    path.join(gameDir, "resource-pack", "textures", "item_texture.json"),
    "utf8",
  ),
).texture_data;
const iconFiles = await readdir(
  path.join(gameDir, "resource-pack", "textures", "items"),
);

for (const file of itemFiles) {
  const json = JSON.parse(await readFile(path.join(itemsDir, file), "utf8"));
  const item = json["minecraft:item"];
  if (!item) {
    fail(`${file}: 缺少 minecraft:item`);
    continue;
  }
  const identifier = item.description?.identifier;
  if (!identifier || !identifier.startsWith("bearcade:numclash_")) {
    fail(`${file}: identifier 非法 ${identifier}`);
  }
  const icon = item.components?.["minecraft:icon"]?.texture;
  if (!icon) {
    fail(`${file}: 缺少 icon`);
    continue;
  }
  if (!itemTextures[icon]) {
    fail(`${file}: item_texture.json 缺少 ${icon}`);
    continue;
  }
  const texturePath = itemTextures[icon].textures;
  const pngPath = path.join(gameDir, "resource-pack", `${texturePath}.png`);
  if (!existsSync(pngPath)) {
    fail(`${file}: 贴图文件不存在 ${texturePath}.png`);
  }
}

const expectedIcons = itemFiles.length;
if (Object.keys(itemTextures).length !== expectedIcons) {
  fail(
    `item_texture 条目数 ${Object.keys(itemTextures).length} != 物品定义数 ${expectedIcons}`,
  );
}
if (iconFiles.filter((f) => f.endsWith(".png")).length !== expectedIcons) {
  fail(`图标 png 数量与物品数不一致`);
}
ok(`物品定义 ${itemFiles.length} 个 / 图标 atlas 一致`);

// 每个物品必须带 on_use(否则 itemUse 事件不可靠)
for (const file of itemFiles) {
  const json = JSON.parse(await readFile(path.join(itemsDir, file), "utf8"));
  const components = json["minecraft:item"]?.components ?? {};
  if (!components["minecraft:on_use"]) fail(`${file}: 缺少 minecraft:on_use`);
  if (components["minecraft:on_use"]?.on_use?.event === undefined) {
    fail(`${file}: on_use 事件缺失`);
  }
  const eventName = components["minecraft:on_use"].on_use.event;
  if (!json["minecraft:item"]?.events?.[eventName]) {
    fail(`${file}: events 中缺少 ${eventName}`);
  }
}
ok("物品 on_use 组件/事件齐全");

// 粒子定义:JSON 可解析、identifier 与文件名一致、贴图存在
const particleDir = path.join(gameDir, "resource-pack", "particles");
if (existsSync(particleDir)) {
  const particleFiles = (await readdir(particleDir)).filter((f) =>
    f.endsWith(".json"),
  );
  for (const file of particleFiles) {
    const json = JSON.parse(await readFile(path.join(particleDir, file), "utf8"));
    const effect = json.particle_effect;
    const identifier = effect?.description?.identifier;
    if (!identifier || !identifier.startsWith("bearcade:numclash_")) {
      fail(`particles/${file}: identifier 非法 ${identifier}`);
    }
    const texture = effect?.description?.basic_render_parameters?.texture;
    if (!texture) {
      fail(`particles/${file}: 缺少 texture`);
    } else if (!existsSync(path.join(gameDir, "resource-pack", `${texture}.png`))) {
      fail(`particles/${file}: 贴图不存在 ${texture}.png`);
    }
    if (!effect?.components?.["minecraft:emitter_rate_instant"]) {
      fail(`particles/${file}: 缺少 emitter_rate_instant`);
    }
    if (!effect?.components?.["minecraft:particle_appearance_tinting"]) {
      fail(`particles/${file}: 缺少 particle_appearance_tinting`);
    }
  }
  ok(`粒子定义 ${particleFiles.length} 个(贴图/identifier/染色校验通过)`);
} else {
  fail("缺少 resource-pack/particles 目录");
}

// manifest
for (const manifestPath of [
  path.join(gameDir, "manifest.json"),
  path.join(gameDir, "resource-pack", "manifest.json"),
]) {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (!manifest.header?.uuid) fail(`${manifestPath}: 缺少 uuid`);
  if (!manifest.modules?.length) fail(`${manifestPath}: 缺少 modules`);
}
ok("行为包/资源包 manifest 可解析");

// packs.json 条目
const packs = JSON.parse(
  await readFile(path.join(root, "config", "packs.json"), "utf8"),
);
for (const id of ["numclash", "numclash_hud"]) {
  const entry = packs.packs.find((p) => p.id === id);
  if (!entry) fail(`packs.json 缺少 ${id}`);
  else if (!existsSync(path.join(root, entry.dir))) fail(`packs.json ${id} 目录不存在`);
}
ok("config/packs.json 条目存在");

// hud_screen 与模板一致(JSONC:只做存在性/大小检查)
const hud = path.join(gameDir, "resource-pack", "ui", "hud_screen.json");
if (!existsSync(hud)) fail("缺少 HUD hud_screen.json");
else ok(`HUD 文件存在(${(await readFile(hud)).length} bytes)`);

if (errors > 0) {
  console.error(`\n共 ${errors} 个问题`);
  process.exit(1);
}
console.log("\n全部校验通过");
