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

const arenaBuild = await build({
  absWorkingDir: root,
  entryPoints: ["NumberClash-数战数决/src/arena.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const arenaUrl = `data:text/javascript;base64,${Buffer.from(arenaBuild.outputFiles[0].text).toString("base64")}`;
const { itemPads, bombSpawnPositions, raceSpawnPositions, inArena } = await import(arenaUrl);
const tabletop = {
  prepSpawn: { x: 0, y: 81, z: 21 },
  arenaCenter: { x: 0, y: 80, z: 0 },
  floorY: 80,
  arenaRadius: 19,
  arenaHalfX: 22,
  arenaHalfZ: 17,
  spectateSpot: { x: 0, y: 97, z: -30 },
};

test("the saved map's rectangular tabletop includes the real floor corners", () => {
  assert.equal(inArena(tabletop, 22, 17), true);
  assert.equal(inArena(tabletop, -22, -17), true);
  assert.equal(inArena(tabletop, 22.6, 0), false);
  assert.equal(inArena(tabletop, 0, 17.6), false);
});

test("tabletop spawns and refreshed items use standing height Y=81", () => {
  const positions = [
    ...itemPads(tabletop),
    ...bombSpawnPositions(tabletop, 16),
    ...raceSpawnPositions(tabletop, "red", 8),
    ...raceSpawnPositions(tabletop, "blue", 8),
  ];
  assert.ok(positions.length > 30);
  assert.ok(positions.every((position) => position.y === 81));
  assert.ok(positions.every((position) => inArena(tabletop, position.x, position.z)));
});


test("registers a newer gameplay pack so old installed dev packs cannot shadow it", () => {
  const pack = packsConfig.packs.find((item) => item.id === "numclash");
  assert.ok(pack);
  const [major, minor, patch] = pack.version ?? packsConfig.projectVersion;
  assert.ok(major > 0 || minor > 0 || patch > 2);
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
