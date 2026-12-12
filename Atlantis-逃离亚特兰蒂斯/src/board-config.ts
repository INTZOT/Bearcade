// ============================================================
// 逃离亚特兰蒂斯(Atlantis)棋盘几何与材质配置
// ------------------------------------------------------------
// 棋盘布局数据由 tools/gen_board_layout.py 生成到 src/data/board-layout.json,
// 本文件保存棋盘/地图/玩法模块共用的几何、材质与场地范围常量。
//
// 几何约定(需求方给定):
//   - 13 行(北 → 南),每行格子数见 ROW_WIDTHS(对称)
//   - 每个基础格 = 2×2 方块;第 r 行占 z ∈ [ROW_Z_BASE+2r, ROW_Z_BASE+2r+2)
//   - 行内水平居中:第 r 行 x ∈ [-w, +w),第 c 列 x ∈ [-w+2c, -w+2c+2)
//   - 相邻行宽度差为奇数(±1 或首尾 ±3),居中后天然错开 1 格,
//     上下邻接 = x 区间重叠,内部格因此是六邻接(见 src/board.ts)
//   - 棋盘 133 格 = 40 陆 + 93 海;安全岛不在棋盘内,而是 4 座 × 2 格
//     贴在棋盘左右外侧(见 SAFE_ISLAND_ROWS),合计 141 格
//   - 玩家/棋子脚底 y = FLOOR_Y + 1(FLOOR_Y 是地板顶层方块所在 y)
// ============================================================

/** 地板顶层方块 y;玩家/棋子脚底 y = FLOOR_Y + 1 */
export const FLOOR_Y = 63;

/** 每个基础格的边长(方块数) */
export const CELL_SIZE = 2;

/** 第 0 行(最北)的 z 起点;第 r 行占 z ∈ [ROW_Z_BASE + 2r, ROW_Z_BASE + 2r + 2) */
export const ROW_Z_BASE = -13;

/** 行数(北 → 南)。整个棋盘 z 占 [-13, +13),共 26 格 */
export const ROW_COUNT = 13;

/** 每行格子数(北 → 南,上下对称;最中间第 7 行 11 格) */
export const ROW_WIDTHS = [7, 10, 11, 10, 11, 12, 11, 12, 11, 10, 11, 10, 7] as const;

/** 每行陆地块数(仅第 4~10 行,即 index 3..9 有陆地,共 40 块;陆地在该行居中) */
export const LAND_COUNTS = [0, 0, 0, 4, 5, 8, 6, 8, 5, 4, 0, 0, 0] as const;

/** 中轴线行(第 7 行,index 6):w=11,中心格恒为海,陆地 3+3 */
export const CENTER_ROW = 6;

/** 中轴线行的中心列(第 6 列,index 5),该格恒为海 */
export const CENTER_COL = 5;

/**
 * 安全岛所在的两对行:(上岛, 下岛),与 tools/gen_board_layout.py 一致。
 * 安全岛**不在棋盘 133 格内**:每座岛 2 格贴在棋盘左/右外侧,
 * 分别紧邻这两行最左/最右的"上岸海格"(x0 = ∓行宽),
 * 岛格 x0 = -(行宽 + 2)(左)/ 行宽(右),z 与所在行相同。
 */
export const SAFE_ISLAND_ROWS = [
  [1, 2],
  [10, 11],
] as const;

/** 安全岛涉及的行(index,展平):[1, 2, 10, 11] */
export const SAFE_ISLAND_ROW_INDICES: readonly number[] = SAFE_ISLAND_ROWS.flatMap(
  (pair) => [...pair],
);

/** 棋盘最宽行的一半(行宽最大值 / 1,即 12) */
const HALF_MAX_WIDTH = Math.max(...ROW_WIDTHS);

/** 棋盘方块 x 范围(含端点):最宽行 w=12 → x ∈ [-12, 11] */
export const BOARD_MIN_X = -HALF_MAX_WIDTH;
export const BOARD_MAX_X = HALF_MAX_WIDTH - 1;

/** 棋盘方块 z 范围(含端点):13 行 × 2 格 → z ∈ [-13, 12] */
export const BOARD_MIN_Z = ROW_Z_BASE;
export const BOARD_MAX_Z = ROW_Z_BASE + ROW_COUNT * CELL_SIZE - 1;

/** 安全岛格最外侧的 x0(左 = -(行宽+2),右 = 行宽) */
const ISLAND_MIN_X0 = Math.min(
  ...SAFE_ISLAND_ROW_INDICES.map((row) => -(ROW_WIDTHS[row] + CELL_SIZE)),
);
const ISLAND_MAX_X0 = Math.max(...SAFE_ISLAND_ROW_INDICES.map((row) => ROW_WIDTHS[row]));

/** 全部地板(棋盘 133 格 + 安全岛 8 格)的方块 x 范围(含端点):x ∈ [-13, 12] */
export const FLOOR_MIN_X = Math.min(BOARD_MIN_X, ISLAND_MIN_X0);
export const FLOOR_MAX_X = Math.max(BOARD_MAX_X, ISLAND_MAX_X0 + CELL_SIZE - 1);

/** 全部地板的方块 z 范围(含端点):安全岛与棋盘同行,z ∈ [-13, 12] */
export const FLOOR_MIN_Z = BOARD_MIN_Z;
export const FLOOR_MAX_Z = BOARD_MAX_Z;

// ===== 材质表(方块 id)=====
// 棋盘方块全部为自定义方块(定义在 behavior pack 的 blocks/ 目录,
// 贴图/几何体由 tools/gen_board_blocks.py 生成):
//   - 4 个"海底棋盘基座"象限块,2×2 拼成一块带边框的棋盘格(整格高);
//   - 陆地薄片:沙滩/森林/高山(厚度递增)+ 安全岛薄片,每格 2×2 由 4 块拼成。
export const BLOCKS = {
  /** 海底棋盘基座(2×2 拼合,带边框,整格高):四象限各一块 */
  baseNw: "bearcade:atlantis_base_nw",
  baseNe: "bearcade:atlantis_base_ne",
  baseSw: "bearcade:atlantis_base_sw",
  baseSe: "bearcade:atlantis_base_se",

  /** 棋盘/平台下方垫层(填缝用) */
  backing: "minecraft:deepslate_tiles",
  /** 准备平台地面 */
  prep: "minecraft:smooth_stone",
  /** 准备平台边缘 */
  prepEdge: "minecraft:polished_andesite",
  /** 屏障(自定义维度是空维度,防玩家掉落虚空) */
  barrier: "minecraft:barrier",
  /** 清场用的空气 */
  air: "minecraft:air",
  /** 灯柱装饰 */
  lamp: "minecraft:sea_lantern",
} as const;

/**
 * 陆地/安全岛薄片:每种 4 个象限块(2×2 拼成一块带边框的薄片),
 * 顺序固定为 nw, ne, sw, se(与 map.ts 的 BASE_QUADRANTS 顺序一致)。
 */
export const PLATE_BLOCKS = {
  beach: [
    "bearcade:atlantis_plate_beach_nw",
    "bearcade:atlantis_plate_beach_ne",
    "bearcade:atlantis_plate_beach_sw",
    "bearcade:atlantis_plate_beach_se",
  ],
  forest: [
    "bearcade:atlantis_plate_forest_nw",
    "bearcade:atlantis_plate_forest_ne",
    "bearcade:atlantis_plate_forest_sw",
    "bearcade:atlantis_plate_forest_se",
  ],
  mountain: [
    "bearcade:atlantis_plate_mountain_nw",
    "bearcade:atlantis_plate_mountain_ne",
    "bearcade:atlantis_plate_mountain_sw",
    "bearcade:atlantis_plate_mountain_se",
  ],
  safe: [
    "bearcade:atlantis_plate_safe_nw",
    "bearcade:atlantis_plate_safe_ne",
    "bearcade:atlantis_plate_safe_sw",
    "bearcade:atlantis_plate_safe_se",
  ],
} as const;

/** 薄片种类 */
export type PlateKind = keyof typeof PLATE_BLOCKS;

/** 取某格的薄片象限方块(dx,dz ∈ {0,1},顺序 nw/ne/sw/se) */
export function plateBlock(kind: PlateKind, dx: number, dz: number): string {
  return PLATE_BLOCKS[kind][dz * 2 + dx];
}

/** 陆地薄片厚度(单位:1/16 方块)。沙滩 < 森林 < 高山,安全岛取中间值 */
export const PLATE_THICKNESS = {
  beach: 2,
  forest: 4,
  mountain: 6,
  safe: 4,
} as const;

/** 某种薄片的高度(方块单位) */
export function plateHeight(kind: keyof typeof PLATE_THICKNESS): number {
  return PLATE_THICKNESS[kind] / 16;
}
// ===== 准备/操作平台(棋盘南侧,13×7)=====
/** 平台方块范围(含端点);地板 y = FLOOR_Y(下层 y = FLOOR_Y - 1),玩家站在 FLOOR_Y + 1 */
export const PREP_PLATFORM = { x0: -6, x1: 6, z0: 16, z1: 22 } as const;

/** 平台几何中心(13×7 → 0, 19) */
export const PREP_CENTER = {
  x: (PREP_PLATFORM.x0 + PREP_PLATFORM.x1) / 2,
  z: (PREP_PLATFORM.z0 + PREP_PLATFORM.z1) / 2,
} as const;

/** Core 入房传送点(脚底 y = FLOOR_Y + 1,即站在平台地板上) */
export const PREP_SPAWN = {
  x: PREP_CENTER.x,
  y: FLOOR_Y + 1,
  z: PREP_CENTER.z,
} as const;

// ===== 模板 / 常加载范围 =====
// 内容包围盒(全部建造物):
//   棋盘/安全岛 2 层地板 + 四周 1 格屏障 + 平台/桥 2 格高栏杆 + 四角灯柱
//   x[-14, 13] · y[62, 66] · z[-14, 23]
// 常加载区域 = 内容包围盒(不含边距)
// 模板捕获范围 = 内容包围盒外扩 1 格边距(与 gen_board_layout.py 的 meta 完全一致)

/** 内容包围盒(地板 + 外围 1 格屏障;安全岛使 x 两端各外扩 1 格) */
export const CONTENT_MIN_X = FLOOR_MIN_X - 1; // -13 -1 屏障 = -14
export const CONTENT_MAX_X = FLOOR_MAX_X + 1; // 12 +1 屏障 = 13
export const CONTENT_MIN_Y = FLOOR_Y - 1; // 62:垫层
export const CONTENT_MAX_Y = FLOOR_Y + 3; // 66:灯柱顶
export const CONTENT_MIN_Z = FLOOR_MIN_Z - 1; // -13 -1 屏障 = -14
export const CONTENT_MAX_Z = Math.max(FLOOR_MAX_Z + 1, PREP_PLATFORM.z1 + 1); // 12 +1 / 22 +1 = 23

export const TEMPLATE_FROM = {
  x: CONTENT_MIN_X - 1, // -14 -1 边距 = -15
  y: CONTENT_MIN_Y - 1, // 62 -1 边距 = 61
  z: CONTENT_MIN_Z - 1, // -14 -1 边距 = -15
};
export const TEMPLATE_TO = {
  x: CONTENT_MAX_X + 1, // 13 +1 边距 = 14
  y: CONTENT_MAX_Y + 1, // 66 +1 边距 = 67
  z: CONTENT_MAX_Z + 1, // 23 +1 边距 = 24
};

/** 常加载区域:只覆盖实际内容(不含模板边距),节省每包 chunk 上限;已含全部安全岛与屏障 */
export const TICKING_FROM = {
  x: CONTENT_MIN_X,
  y: CONTENT_MIN_Y,
  z: CONTENT_MIN_Z,
};
export const TICKING_TO = {
  x: CONTENT_MAX_X,
  y: CONTENT_MAX_Y,
  z: CONTENT_MAX_Z,
};

/** 开发命令 /bearcade:tmp tp atlantis 进入模板维度的落点(平台中心,脚底 y = 64) */
export const TEMPLATE_SPAWN = {
  x: PREP_SPAWN.x,
  y: PREP_SPAWN.y,
  z: PREP_SPAWN.z,
};
