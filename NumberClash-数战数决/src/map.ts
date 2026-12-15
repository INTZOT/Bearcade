// ============================================================
// 数战数决场地构建(/bearcade:numclash_buildmap)
// 在模板维度生成:圆形竞技场 + 13 个道具台 + 准备台 + 观战台 + 装饰灯柱。
// 之后执行 /bearcade:tmp ap numclash 应用到全部房间。
// ============================================================
import { BlockVolume, type Dimension } from "@minecraft/server";
import { getNumberClashConfig } from "./numclash-config";
import { arenaCenterXZ, itemPads } from "./arena";
import { TEMPLATE_FROM, TEMPLATE_SPAWN, TEMPLATE_TO } from "./config";

const AIR = "minecraft:air";
const BARRIER = "minecraft:barrier";

function setBlock(
  dim: Dimension,
  x: number,
  y: number,
  z: number,
  type: string,
): void {
  try {
    dim.setBlockType({ x, y, z }, type);
  } catch {
    // 单个方块失败不影响整体
  }
}

function fill(
  dim: Dimension,
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
  type: string,
): void {
  try {
    dim.fillBlocks(new BlockVolume(from, to), type);
  } catch (error) {
    console.warn("[Bearcade numclash] 区域填充失败,退化为逐块填充", error);
    const minX = Math.min(from.x, to.x);
    const maxX = Math.max(from.x, to.x);
    const minY = Math.min(from.y, to.y);
    const maxY = Math.max(from.y, to.y);
    const minZ = Math.min(from.z, to.z);
    const maxZ = Math.max(from.z, to.z);
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          setBlock(dim, x, y, z, type);
        }
      }
    }
  }
}

/** 圆盘填充(以中心为圆心) */
function disc(
  dim: Dimension,
  cx: number,
  cz: number,
  radius: number,
  y: number,
  pick: (dist: number, x: number, z: number) => string,
): void {
  const r = Math.ceil(radius);
  for (let x = cx - r; x <= cx + r; x++) {
    for (let z = cz - r; z <= cz + r; z++) {
      const dist = Math.hypot(x - cx, z - cz);
      if (dist > radius) continue;
      setBlock(dim, x, y, z, pick(dist, x, z));
    }
  }
}

function ringWalls(
  dim: Dimension,
  cx: number,
  cz: number,
  radius: number,
  floorY: number,
  height = 3,
): void {
  const r = Math.ceil(radius);
  for (let x = cx - r; x <= cx + r; x++) {
    for (let z = cz - r; z <= cz + r; z++) {
      const dist = Math.hypot(x - cx, z - cz);
      if (dist < radius - 0.6 || dist > radius + 0.6) continue;
      setBlock(dim, x, floorY + 1, z, "minecraft:polished_blackstone_brick_wall");
      for (let dy = 2; dy <= height + 1; dy++) {
        setBlock(dim, x, floorY + dy, z, BARRIER);
      }
    }
  }
}

/** 准备台/观战台:方形平台 + 隐形围栏 */
function squarePlatform(
  dim: Dimension,
  cx: number,
  cz: number,
  half: number,
  floorY: number,
  floorBlock: string,
): void {
  for (let x = cx - half; x <= cx + half; x++) {
    for (let z = cz - half; z <= cz + half; z++) {
      const edge = Math.abs(x - cx) === half || Math.abs(z - cz) === half;
      if (edge) {
        setBlock(dim, x, floorY, z, "minecraft:polished_deepslate");
        for (let dy = 1; dy <= 3; dy++) {
          setBlock(dim, x, floorY + dy, z, BARRIER);
        }
      } else {
        // 棋盘格地砖
        const tile = (Math.abs(x - cx) + Math.abs(z - cz)) % 2 === 0;
        setBlock(
          dim,
          x,
          floorY,
          z,
          tile ? floorBlock : "minecraft:smooth_stone",
        );
      }
    }
  }
  // 四角灯
  setBlock(dim, cx - half, floorY + 2, cz - half, "minecraft:sea_lantern");
  setBlock(dim, cx + half, floorY + 2, cz - half, "minecraft:sea_lantern");
  setBlock(dim, cx - half, floorY + 2, cz + half, "minecraft:sea_lantern");
  setBlock(dim, cx + half, floorY + 2, cz + half, "minecraft:sea_lantern");
}

/** 在模板维度生成数战数决场地 */
export function buildNumClashMap(dim: Dimension): void {
  const cfg = getNumberClashConfig();
  const center = arenaCenterXZ(cfg);
  const floorY = Math.floor(cfg.floorY);
  const radius = Math.max(8, Math.floor(cfg.arenaRadius));

  // 1. 清空模板范围(含提前清出上方空间)
  fill(
    dim,
    {
      x: TEMPLATE_FROM.x,
      y: Math.min(TEMPLATE_FROM.y, floorY - 5),
      z: TEMPLATE_FROM.z,
    },
    {
      x: TEMPLATE_TO.x,
      y: TEMPLATE_TO.y,
      z: TEMPLATE_TO.z,
    },
    AIR,
  );

  // 2. 圆形场地:三层地板(顶层按同心环配色)
  disc(dim, center.x, center.z, radius, floorY - 2, () => "minecraft:stone");
  disc(
    dim,
    center.x,
    center.z,
    radius,
    floorY - 1,
    () => "minecraft:polished_deepslate",
  );
  disc(dim, center.x, center.z, radius, floorY, (dist) => {
    if (dist <= 2.5) return "minecraft:gold_block";
    if (dist <= 4.5) return "minecraft:polished_blackstone";
    if (dist >= radius - 2.5) return "minecraft:polished_deepslate";
    const band = Math.floor(dist / 3) % 2;
    return band === 0 ? "minecraft:light_gray_concrete" : "minecraft:gray_concrete";
  });

  // 3. 外圈隐形围栏 + 装饰墙
  ringWalls(dim, center.x, center.z, radius + 1, floorY, 3);

  // 4. 道具台(3×3 黑石台座 + 海晶灯中心)
  for (const pad of itemPads(cfg)) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const x = pad.x + dx;
        const z = pad.z + dz;
        if (dx === 0 && dz === 0) {
          setBlock(dim, x, floorY, z, "minecraft:sea_lantern");
        } else {
          setBlock(dim, x, floorY, z, "minecraft:polished_blackstone_bricks");
        }
      }
    }
  }

  // 5. 团队出生区标记(红/蓝各 3×3)
  for (const [teamX, block] of [
    [-11, "minecraft:red_concrete"],
    [11, "minecraft:blue_concrete"],
  ] as [number, string][]) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        setBlock(dim, center.x + teamX + dx, floorY, center.z + dz, block);
      }
    }
  }

  // 6. 准备台(北侧)与观战台(南侧)
  const prep = cfg.prepSpawn;
  squarePlatform(
    dim,
    Math.floor(prep.x),
    Math.floor(prep.z),
    3,
    floorY,
    "minecraft:polished_andesite",
  );
  const spec = cfg.spectateSpot;
  squarePlatform(
    dim,
    Math.floor(spec.x),
    Math.floor(spec.z),
    2,
    floorY,
    "minecraft:smooth_quartz",
  );

  // 7. 四角装饰灯柱
  for (const angle of [Math.PI / 4, (Math.PI * 3) / 4, (Math.PI * 5) / 4, (Math.PI * 7) / 4]) {
    const px = center.x + Math.round((radius + 4) * Math.cos(angle));
    const pz = center.z + Math.round((radius + 4) * Math.sin(angle));
    for (let y = floorY + 1; y <= floorY + 4; y++) {
      setBlock(dim, px, y, pz, "minecraft:polished_basalt");
    }
    setBlock(dim, px, floorY + 5, pz, "minecraft:sea_lantern");
  }

  // 8. 模板维度建图落点平台(避免 /bearcade:tmp tp 后掉虚空)
  const spawn = TEMPLATE_SPAWN;
  for (let dx = -2; dx <= 2; dx++) {
    for (let dz = -2; dz <= 2; dz++) {
      setBlock(
        dim,
        spawn.x + dx,
        spawn.y - 1,
        spawn.z + dz,
        Math.abs(dx) === 2 || Math.abs(dz) === 2
          ? "minecraft:polished_deepslate"
          : "minecraft:smooth_stone",
      );
    }
  }

  console.warn(
    `[Bearcade numclash] 场地已生成:center=(${center.x},${floorY},${center.z}) radius=${radius}`,
  );
}
