import { BlockVolume, type Dimension } from "@minecraft/server";
import { getMeltVolumes, type Radius } from "./melt-geometry";

/** 整层移除退圈的方块并清理其上方的冰雪装饰。 */
export function meltIceBand(
  dimension: Dimension,
  centerX: number,
  centerZ: number,
  topY: number,
  current: Radius,
  next: Radius,
): void {
  for (const volume of getMeltVolumes(
    centerX,
    centerZ,
    topY,
    current,
    next,
  )) {
    dimension.fillBlocks(
      new BlockVolume(volume.from, volume.to),
      "minecraft:air",
      { blockFilter: { includeTypes: volume.includeTypes } },
    );
  }
}
