// ============================================================
// 数战数决场地构建(/bearcade:numclash_buildmap)
// 在模板维度生成:矩形竞技场(白区 + 屏障墙) + 准备平台 + 观战平台。
// 之后执行 /bearcade:tmp ap numclash 应用到全部房间。
// ============================================================
import { BlockVolume, type Dimension } from "@minecraft/server";
import { getNumberClashConfig } from "./numclash-config";
import { arenaCenterXZ } from "./arena";
import { TEMPLATE_FROM, TEMPLATE_TO } from "./config";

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

/** 矩形平地(顶层 y) */
function platform(
  dim: Dimension,
  cx: number,
  cz: number,
  halfX: number,
  halfZ: number,
  y: number,
  block: string,
): void {
  fill(
    dim,
    { x: cx - halfX, y, z: cz - halfZ },
    { x: cx + halfX, y, z: cz + halfZ },
    block,
  );
}

/** 在模板维度生成数战数决场地 */
export function buildNumClashMap(dim: Dimension): void {
  const cfg = getNumberClashConfig();
  const center = arenaCenterXZ(cfg);
  const floorY = Math.floor(cfg.floorY);
  const hx = Math.max(4, Math.floor(cfg.arenaHalfX ?? cfg.arenaRadius));
  const hz = Math.max(4, Math.floor(cfg.arenaHalfZ ?? cfg.arenaRadius));
  const minX = center.x - hx;
  const maxX = center.x + hx;
  const minZ = center.z - hz;
  const maxZ = center.z + hz;

  // 1. 清空模板范围(含提前清出上方空间)
  fill(
    dim,
    {
      x: TEMPLATE_FROM.x,
      y: Math.min(TEMPLATE_FROM.y, floorY - 4),
      z: TEMPLATE_FROM.z,
    },
    {
      x: TEMPLATE_TO.x,
      y: TEMPLATE_TO.y,
      z: TEMPLATE_TO.z,
    },
    AIR,
  );

  // 2. 矩形地板:顶层白色混凝土,下面 4 层木板垫层
  fill(
    dim,
    { x: minX, y: floorY - 4, z: minZ },
    { x: maxX, y: floorY - 3, z: maxZ },
    "minecraft:dark_oak_planks",
  );
  fill(
    dim,
    { x: minX, y: floorY - 2, z: minZ },
    { x: maxX, y: floorY - 1, z: maxZ },
    "minecraft:oak_planks",
  );
  fill(
    dim,
    { x: minX, y: floorY, z: minZ },
    { x: maxX, y: floorY, z: maxZ },
    "minecraft:white_concrete",
  );

  // 3. 矩形屏障墙:外墙脚一圈黑色混凝土,上方 5 层屏障
  const wx0 = minX - 1;
  const wx1 = maxX + 1;
  const wz0 = minZ - 1;
  const wz1 = maxZ + 1;
  const wall = (x: number, z: number): void => {
    setBlock(dim, x, floorY, z, "minecraft:black_concrete");
    for (let dy = 1; dy <= 5; dy++) {
      setBlock(dim, x, floorY + dy, z, BARRIER);
    }
  };
  for (let x = wx0; x <= wx1; x++) {
    wall(x, wz0);
    wall(x, wz1);
  }
  for (let z = wz0 + 1; z <= wz1 - 1; z++) {
    wall(wx0, z);
    wall(wx1, z);
  }

  // 4. 准备平台(位于 prepSpawn 脚下,7×7 云杉木板)
  const prep = cfg.prepSpawn;
  const px = Math.floor(prep.x);
  const pz = Math.floor(prep.z);
  const py = Math.floor(prep.y) - 1;
  platform(dim, px, pz, 3, 3, py, "minecraft:spruce_planks");
  fill(
    dim,
    { x: px - 3, y: py + 1, z: pz - 3 },
    { x: px + 3, y: py + 4, z: pz + 3 },
    AIR,
  );

  // 5. 观战平台(位于 spectateSpot 脚下,5×5 深色橡木木板)
  const spec = cfg.spectateSpot;
  const sx = Math.floor(spec.x);
  const sz = Math.floor(spec.z);
  const sy = Math.floor(spec.y) - 1;
  platform(dim, sx, sz, 2, 2, sy, "minecraft:dark_oak_planks");
  fill(
    dim,
    { x: sx - 2, y: sy + 1, z: sz - 2 },
    { x: sx + 2, y: sy + 4, z: sz + 2 },
    AIR,
  );

  console.warn(
    `[Bearcade numclash] 场地已生成:center=(${center.x},${floorY},${center.z}) rect=${hx * 2 + 1}x${hz * 2 + 1} wall=${hx * 2 + 3}x${hz * 2 + 3}`,
  );
}
