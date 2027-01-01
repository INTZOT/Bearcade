import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const packsConfig = JSON.parse(
  readFileSync(resolve(root, "config/packs.json"), "utf8"),
);
const compiled = await build({
  absWorkingDir: root,
  entryPoints: ["NumberClash-数战数决/src/numclash-migration.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`;
const {
  isLegacyNumberClashTemplateBounds,
  migrateLegacyNumberClashConfig,
} = await import(moduleUrl);

test("registers a newer gameplay pack so old installed dev packs cannot shadow it", () => {
  const pack = packsConfig.packs.find((item) => item.id === "numclash");
  assert.deepEqual(pack?.version, [0, 0, 2]);
});

test("moves legacy players, spawns, spectators, and refreshed items to the tabletop", () => {
  const oldConfig = {
    prepSpawn: { x: 0, y: 65, z: 27 },
    arenaCenter: { x: 0, y: 64, z: 0 },
    floorY: 64,
    arenaRadius: 19,
    spectateSpot: { x: 0, y: 65, z: -27 },
    defaultMode: "bomb",
  };
  const migrated = migrateLegacyNumberClashConfig(oldConfig);
  assert.equal(migrated.changed, true);
  assert.equal(migrated.config.floorY, 80);
  assert.equal(migrated.config.arenaCenter.y, 80);
  assert.equal(migrated.config.prepSpawn.y, 81);
  assert.equal(migrated.config.spectateSpot.y, 81);
  assert.equal(oldConfig.floorY, 64);
  assert.equal(oldConfig.prepSpawn.y, 65);
});

test("does not change a saved custom-height setup", () => {
  const customConfig = {
    prepSpawn: { x: 2, y: 95, z: 8 },
    arenaCenter: { x: 12, y: 94, z: -6 },
    floorY: 94,
    arenaRadius: 19,
    spectateSpot: { x: 2, y: 95, z: -9 },
    defaultMode: "bomb",
  };
  const result = migrateLegacyNumberClashConfig(customConfig);
  assert.equal(result.changed, false);
  assert.deepEqual(result.config, customConfig);
});

test("recognizes only the old default tabletop selection", () => {
  assert.equal(
    isLegacyNumberClashTemplateBounds(
      JSON.stringify({
        from: { x: -22, y: 60, z: -30 },
        to: { x: 22, y: 70, z: 30 },
      }),
    ),
    true,
  );
  assert.equal(
    isLegacyNumberClashTemplateBounds(
      JSON.stringify({
        from: { x: -20, y: 50, z: -30 },
        to: { x: 20, y: 70, z: 30 },
      }),
    ),
    false,
  );
  assert.equal(isLegacyNumberClashTemplateBounds("broken-json"), false);
});
