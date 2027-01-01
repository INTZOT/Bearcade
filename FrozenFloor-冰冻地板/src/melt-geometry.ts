import { ICE_LAYER_COUNT } from "./config";

export interface Radius {
  inner: number;
  outer: number;
}

export interface MeltVolume {
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  includeTypes: string[];
}

const FLOOR_BLOCKS = [
  "minecraft:blue_ice",
  "minecraft:packed_ice",
  "minecraft:ice",
  "minecraft:snow",
  "minecraft:snow_layer",
];
const SURFACE_BLOCKS = [
  "minecraft:ice",
  "minecraft:snow",
  "minecraft:snow_layer",
];

/** 把本轮退出安全区的内外两圈压成逐排填充体积。 */
export function getMeltVolumes(
  centerX: number,
  centerZ: number,
  topY: number,
  current: Radius,
  next: Radius,
): MeltVolume[] {
  const width = Math.ceil(current.outer);
  const bottomY = topY - (ICE_LAYER_COUNT - 1);
  const volumes: MeltVolume[] = [];
  for (let dz = -width; dz <= width; dz++) {
    const z = centerZ + dz;
    let startX: number | undefined;
    for (let dx = -width; dx <= width + 1; dx++) {
      const x = centerX + dx;
      const distance = Math.hypot(dx, dz);
      if (
        distance >= current.inner && distance <= current.outer &&
        (distance < next.inner || distance > next.outer)
      ) {
        startX ??= x;
      } else if (startX !== undefined) {
        const from = { x: startX, z };
        const to = { x: x - 1, z };
        volumes.push({
          from: { ...from, y: bottomY },
          to: { ...to, y: topY },
          includeTypes: FLOOR_BLOCKS,
        });
        volumes.push({
          from: { ...from, y: topY + 1 },
          to: { ...to, y: topY + 3 },
          includeTypes: SURFACE_BLOCKS,
        });
        startX = undefined;
      }
    }
  }
  return volumes;
}
