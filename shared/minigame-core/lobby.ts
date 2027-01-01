import { world, type Dimension } from "@minecraft/server";

export const OVERWORLD_DIMENSION_ID = "minecraft:overworld";
export const MAIN_CITY_DIMENSION_ID = "bearcade:maincity";

/** 已注册的主城优先于各游戏沿用的原版大厅默认值。 */
export function getLobbyDimension(
  configuredId = OVERWORLD_DIMENSION_ID,
): Dimension {
  const preferredId =
    configuredId === OVERWORLD_DIMENSION_ID ? MAIN_CITY_DIMENSION_ID : configuredId;
  try {
    return world.getDimension(preferredId);
  } catch {
    // 常规地图未注册自定义主城,仍以原版主世界为大厅。
    return world.getDimension(OVERWORLD_DIMENSION_ID);
  }
}
