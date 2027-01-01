import { TABLE_FLOOR_Y, type NumberClashConfig } from "./config";

const LEGACY_FLOOR_Y = new Set([60, 64]);

export function migrateLegacyNumberClashConfig(
  saved: NumberClashConfig,
): { config: NumberClashConfig; changed: boolean } {
  const config: NumberClashConfig = {
    ...saved,
    arenaCenter: { ...saved.arenaCenter },
    prepSpawn: { ...saved.prepSpawn },
    spectateSpot: { ...saved.spectateSpot },
  };
  let changed = false;

  if (LEGACY_FLOOR_Y.has(config.floorY)) {
    config.floorY = TABLE_FLOOR_Y;
    changed = true;
  }
  if (LEGACY_FLOOR_Y.has(config.arenaCenter.y)) {
    config.arenaCenter.y = TABLE_FLOOR_Y;
    changed = true;
  }
  if (LEGACY_FLOOR_Y.has(Math.floor(config.prepSpawn.y) - 1)) {
    config.prepSpawn.y = TABLE_FLOOR_Y + 1;
    changed = true;
  }
  if (LEGACY_FLOOR_Y.has(Math.floor(config.spectateSpot.y) - 1)) {
    config.spectateSpot.y = TABLE_FLOOR_Y + 1;
    changed = true;
  }

  return { config, changed };
}

/** 只迁移旧版默认的桌底范围,保留玩家自行配置的其它地图区域。 */
export function isLegacyNumberClashTemplateBounds(raw: string): boolean {
  try {
    const bounds = JSON.parse(raw) as {
      from?: { x?: unknown; y?: unknown; z?: unknown };
      to?: { x?: unknown; y?: unknown; z?: unknown };
    };
    return bounds.from?.x === -22 &&
      bounds.from.y === 60 &&
      bounds.from.z === -30 &&
      bounds.to?.x === 22 &&
      bounds.to.y === 70 &&
      bounds.to.z === 30;
  } catch {
    return false;
  }
}
