// ============================================================
// 逃离亚特兰蒂斯(Atlantis)地图构建
// ------------------------------------------------------------
// 由管理员命令 /bearcade:atlantis_buildmap 在模板维度生成:
//   - 棋盘 133 格 + 棋盘左右外侧的 4 座安全岛 8 格 = 141 个基础格,每格 2×2 方块
//       y = FLOOR_Y-1 : 垫层(填缝)
//       y = FLOOR_Y   : 海底棋盘基座(4 个象限块拼成一块带边框的 2×2 棋盘格,整格高)
//       y = FLOOR_Y+1 : 陆地/安全岛薄片(很薄的板;沙滩 < 森林 < 高山)
//   - 棋盘/安全岛四周外一格 2 格高屏障(自定义维度是空维度,防止玩家掉虚空)
//   - 南侧准备/操作平台(13×7,地面 prep/prepEdge,外圈 2 格高栏杆)
//   - 平台 → 棋盘的桥/通道(中轴 x∈[-1,1]、z∈[13,15],两侧 2 格高护栏;
//     桥面所在位置的棋盘南侧屏障/平台北侧屏障会自动开口)
//   - 四角海晶灯灯柱(装饰与照明)
// 游戏过程中不重建地图;房间重置只从模板重新复制。
// 沉没/地形变化在开局由 paintCell 按格重刷,本模块只负责静态底图。
// ============================================================
import { type Dimension } from "@minecraft/server";
import {
  BLOCKS,
  BOARD_MAX_X,
  BOARD_MAX_Z,
  BOARD_MIN_X,
  BOARD_MIN_Z,
  CONTENT_MAX_X,
  CONTENT_MAX_Z,
  CONTENT_MIN_X,
  CONTENT_MIN_Z,
  FLOOR_Y,
  PREP_PLATFORM,
  plateBlock,
  type PlateKind,
} from "./board-config";
import { BOARD_LAYOUT, type BoardCell } from "./board";

/** 垫层 y(棋盘/平台下方,填缝用) */
const BACKING_Y = FLOOR_Y - 1;
/** 棋盘基座 y(整格高;顶面 = FLOOR_Y + 1) */
const BASE_Y = FLOOR_Y;
/** 薄片 y(陆地/安全岛薄片铺在基座上方) */
const PLATE_Y = FLOOR_Y + 1;
/** 建造前清场范围(在旧地图上重建时把旧方块清干净) */
const CLEAR_PAD = 2;
const CLEAR_TOP_Y = FLOOR_Y + 6;
/** 四角灯柱高度(灯柱顶 = FLOOR_Y + 3) */
const LAMP_HEIGHT = 3;
/** 平台 → 棋盘的桥/通道范围(含端点,方块坐标) */
export const BRIDGE = { x0: -1, x1: 1, z0: 13, z1: 15 } as const;

/** 水平四邻接偏移 */
const NEIGHBOR_OFFSETS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** 基座四象限:dx,dz → 方块 id(2×2 拼成一块带边框的棋盘格) */
const BASE_QUADRANTS: readonly (readonly [number, number, string])[] = [
  [0, 0, BLOCKS.baseNw],
  [1, 0, BLOCKS.baseNe],
  [0, 1, BLOCKS.baseSw],
  [1, 1, BLOCKS.baseSe],
] as const;

/** paintCell 支持的地形样式(landBase = 沙滩色占位) */
export type CellPaintStyle =
  | "sea"
  | "sunk"
  | "beach"
  | "forest"
  | "mountain"
  | "safe"
  | "landBase";

/** 场地地板格的用途:棋盘 / 准备平台(决定栏杆高度) */
type FloorKind = "board" | "prep" | "bridge";

/** 带用途的地板方块位置 */
interface FloorPosition {
  x: number;
  z: number;
  kind: FloorKind;
}

/**
 * 单格方块容错写入:自定义维度区块未加载或坐标越界时单块失败,
 * 不影响其余方块(参考 Trio-轮转井字棋/src/map.ts 的写法)。
 */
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
    // 忽略单个方块失败,保证构建命令尽量完整执行
  }
}

/** 顶面薄片种类;sea/sunk 返回 undefined 表示不铺(露出基座) */
function styleTopKind(style: CellPaintStyle): PlateKind | undefined {
  switch (style) {
    case "sea":
    case "sunk":
      return undefined;
    case "beach":
    case "landBase":
      return "beach";
    case "forest":
      return "forest";
    case "mountain":
      return "mountain";
    case "safe":
      return "safe";
  }
}

/** 建造时陆地占位薄片(真实地形开局由 paintBoard 重刷) */
function buildTimeTopKind(cell: BoardCell): PlateKind | undefined {
  if (cell.kind === "land") return "beach";
  if (cell.kind === "safe") return "safe";
  return undefined;
}

/**
 * 构建整张地图(在模板维度调用一次)。
 * 先清空内容包围盒(支持在旧地图上直接重建),再铺基座/薄片/屏障/平台/灯柱。
 */
export function buildAtlantisMap(dim: Dimension): void {
  /** 地板方块位置(按块),用于沿轮廓围屏障 */
  const floorPositions: FloorPosition[] = [];
  /** 地板方块键集合,用于 O(1) 判断某位置是否已有地板 */
  const floorKeys = new Set<string>();

  const addFloor = (x: number, z: number, kind: FloorKind): void => {
    floorPositions.push({ x, z, kind });
    floorKeys.add(`${x},${z}`);
  };

  // ---- 0) 清场:把内容包围盒内旧方块全部清空(便于换新设计后重建)----
  // 内容包围盒 = 全部地板(棋盘 + 安全岛)+ 外围 1 格屏障 + 平台,见 board-config.ts
  for (let x = CONTENT_MIN_X - CLEAR_PAD; x <= CONTENT_MAX_X + CLEAR_PAD; x++) {
    for (let z = CONTENT_MIN_Z - CLEAR_PAD; z <= CONTENT_MAX_Z + CLEAR_PAD; z++) {
      for (let y = BACKING_Y; y <= CLEAR_TOP_Y; y++) {
        setBlock(dim, x, y, z, BLOCKS.air);
      }
    }
  }

  // ---- 1) 全部 141 格(棋盘 133 + 安全岛 8):垫层 + 海底棋盘基座(4 象限)+ 薄片 ----
  for (const cell of BOARD_LAYOUT.cells) {
    const topKind = buildTimeTopKind(cell);
    for (const [dx, dz, baseId] of BASE_QUADRANTS) {
      const x = cell.x0 + dx;
      const z = cell.z0 + dz;
      setBlock(dim, x, BACKING_Y, z, BLOCKS.backing);
      setBlock(dim, x, BASE_Y, z, baseId);
      if (topKind) setBlock(dim, x, PLATE_Y, z, plateBlock(topKind, dx, dz));
      addFloor(x, z, "board");
    }
  }

  // ---- 1.5) 桥/通道:平台(z=16..22)→ 棋盘(z≤12) ----
  // 桥面 x∈[-1,1]、z∈[13,15];先登记为地板,后面的屏障生成会自动跳过
  // 这些位置(即棋盘南侧 z=13 / 平台北侧 z=15 的屏障自动开口),桥两侧
  // 仍会按"地板外一圈"补 2 格高护栏,防止玩家(跳跃已恢复)从桥上掉下去。
  for (let x = BRIDGE.x0; x <= BRIDGE.x1; x++) {
    for (let z = BRIDGE.z0; z <= BRIDGE.z1; z++) {
      setBlock(dim, x, BACKING_Y, z, BLOCKS.prepEdge);
      setBlock(dim, x, BASE_Y, z, BLOCKS.prep);
      addFloor(x, z, "bridge");
    }
  }

  // ---- 2) 准备/操作平台(13×7,边缘 prepEdge)----
  for (let x = PREP_PLATFORM.x0; x <= PREP_PLATFORM.x1; x++) {
    for (let z = PREP_PLATFORM.z0; z <= PREP_PLATFORM.z1; z++) {
      const isEdge =
        x === PREP_PLATFORM.x0 ||
        x === PREP_PLATFORM.x1 ||
        z === PREP_PLATFORM.z0 ||
        z === PREP_PLATFORM.z1;
      const material = isEdge ? BLOCKS.prepEdge : BLOCKS.prep;
      setBlock(dim, x, BACKING_Y, z, BLOCKS.prepEdge);
      setBlock(dim, x, BASE_Y, z, material);
      addFloor(x, z, "prep");
    }
  }

  // ---- 3) 屏障:棋盘/安全岛/桥/平台统一 2 格高(沿地板轮廓外一格)----
  // 跳跃已恢复(需求方要求),1 格栏杆会被直接跳过,所以平台与桥的护栏也提高到
  // 2 格;行宽交替是 2 格台阶,按「四邻接且无地板」补块,台阶缺口也会补上,
  // 避免玩家从错位行的侧缘走出场地。位置先汇总去重,再统一放置。
  const barrierCells = new Map<string, { x: number; z: number; height: number }>();
  const addBarrier = (x: number, z: number, height: number): void => {
    const key = `${x},${z}`;
    if (floorKeys.has(key)) return;
    const existing = barrierCells.get(key);
    if (existing) {
      existing.height = Math.max(existing.height, height);
      return;
    }
    barrierCells.set(key, { x, z, height });
  };

  for (const floor of floorPositions) {
    // 棋盘 2 格高 + 平台/桥 2 格高(跳跃可越过 1 格,统一 2 格)
    for (const [dx, dz] of NEIGHBOR_OFFSETS) {
      addBarrier(floor.x + dx, floor.z + dz, 2);
    }
  }

  // ---- 4) 平台栏杆四角补块(对角缺口走不出去,补齐后围栏视觉连续)----
  for (const [x, z] of [
    [PREP_PLATFORM.x0 - 1, PREP_PLATFORM.z0 - 1],
    [PREP_PLATFORM.x1 + 1, PREP_PLATFORM.z0 - 1],
    [PREP_PLATFORM.x0 - 1, PREP_PLATFORM.z1 + 1],
    [PREP_PLATFORM.x1 + 1, PREP_PLATFORM.z1 + 1],
  ] as const) {
    addBarrier(x, z, 2);
  }

  for (const barrier of barrierCells.values()) {
    for (let level = 1; level <= barrier.height; level++) {
      setBlock(dim, barrier.x, FLOOR_Y + level, barrier.z, BLOCKS.barrier);
    }
  }

  // ---- 5) 四角灯柱(位于屏障圈外的对角,不影响围合)----
  for (const [x, z] of [
    [BOARD_MIN_X - 1, BOARD_MIN_Z - 1],
    [BOARD_MAX_X + 1, BOARD_MIN_Z - 1],
    [BOARD_MIN_X - 1, BOARD_MAX_Z + 1],
    [BOARD_MAX_X + 1, BOARD_MAX_Z + 1],
  ] as const) {
    const key = `${x},${z}`;
    if (floorKeys.has(key) || barrierCells.has(key)) continue;
    // 底座落在 y = FLOOR_Y(与地板同高),上面 3 格海晶灯
    setBlock(dim, x, FLOOR_Y, z, BLOCKS.prepEdge);
    for (let level = 1; level <= LAMP_HEIGHT; level++) {
      setBlock(dim, x, FLOOR_Y + level, z, BLOCKS.lamp);
    }
  }
}

/**
 * 重刷某格 2×2 的外观:
 *   - 基座(海底棋盘方块)始终补齐,保证旧模板/重刷都正确;
 *   - 顶层薄片:地形/安全岛铺薄片,海面/沉没格清空露出基座。
 * 玩法侧用它刷新地形 / 沉没 / 安全岛;不需要重建整张地图。
 */
export function paintCell(
  dim: Dimension,
  cell: BoardCell,
  style: CellPaintStyle,
): void {
  const topKind = styleTopKind(style);
  for (const [dx, dz, baseId] of BASE_QUADRANTS) {
    const x = cell.x0 + dx;
    const z = cell.z0 + dz;
    setBlock(dim, x, BASE_Y, z, baseId);
    setBlock(
      dim,
      x,
      PLATE_Y,
      z,
      topKind ? plateBlock(topKind, dx, dz) : BLOCKS.air,
    );
  }
}
