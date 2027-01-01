import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const packsConfig = JSON.parse(
  readFileSync(resolve(root, "config/packs.json"), "utf8"),
);
const compiled = await build({
  absWorkingDir: root,
  entryPoints: ["FrozenFloor-冰冻地板/src/melt-geometry.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`;
const { getMeltVolumes } = await import(moduleUrl);
const radii = [
  [6, 28],
  [8, 25],
  [9, 23],
  [10, 21],
  [11, 19],
  [12, 17],
  [14, 17],
];

test("registers a newer gameplay pack so old installed dev packs cannot shadow it", () => {
  const pack = packsConfig.packs.find((item) => item.id === "frozenfloor");
  assert.ok(pack);
  const [major, minor, patch] = pack.version ?? packsConfig.projectVersion;
  assert.ok(major > 0 || minor > 0 || patch > 2);
});

function keysFor(volumes, requiredBlock, layerFromY) {
  const keys = new Set();
  for (const volume of volumes) {
    if (!volume.includeTypes.includes(requiredBlock)) continue;
    assert.equal(volume.from.z, volume.to.z);
    assert.ok(volume.from.x <= volume.to.x);
    assert.ok(volume.from.y <= volume.to.y);
    for (let x = volume.from.x; x <= volume.to.x; x++) {
      for (let y = volume.from.y; y <= volume.to.y; y++) {
        if (layerFromY !== undefined && y < layerFromY) continue;
        const key = `${x},${y},${volume.from.z}`;
        assert.ok(!keys.has(key), `duplicate fill at ${key}`);
        keys.add(key);
      }
    }
  }
  return keys;
}

test("melts every layer of the inner and outer rings while keeping the new arena", () => {
  for (let stage = 0; stage < radii.length - 1; stage++) {
    const current = { inner: radii[stage][0], outer: radii[stage][1] };
    const next = { inner: radii[stage + 1][0], outer: radii[stage + 1][1] };
    const volumes = getMeltVolumes(0, 0, 65, current, next);
    const actual = keysFor(volumes, "minecraft:blue_ice");
    const expected = new Set();
    for (let dz = -current.outer; dz <= current.outer; dz++) {
      for (let dx = -current.outer; dx <= current.outer; dx++) {
        const distance = Math.hypot(dx, dz);
        if (
          distance >= current.inner &&
          distance <= current.outer &&
          (distance < next.inner || distance > next.outer)
        ) {
          for (let y = 59; y <= 65; y++) {
            expected.add(`${dx},${y},${dz}`);
          }
        }
      }
    }
    assert.deepEqual(actual, expected, `wrong melted ring in round ${stage + 1}`);
    for (const volume of volumes.filter((item) =>
      item.includeTypes.includes("minecraft:blue_ice"),
    )) {
      assert.equal(volume.from.y, 59);
      assert.equal(volume.to.y, 65);
    }
  }
});

test("also clears ice and snow on the newly melted surface", () => {
  const volumes = getMeltVolumes(0, 0, 65, { inner: 6, outer: 28 }, { inner: 8, outer: 25 });
  const surfaceKeys = keysFor(volumes, "minecraft:snow_layer", 66);
  const blueIceKeys = keysFor(volumes, "minecraft:blue_ice");
  assert.equal(surfaceKeys.size, (blueIceKeys.size / 7) * 3);
  for (const volume of volumes.filter((item) =>
    item.includeTypes.includes("minecraft:snow_layer") && item.from.y === 66,
  )) {
    assert.equal(volume.from.y, 66);
    assert.equal(volume.to.y, 68);
  }
});
