// ============================================================
// 逃离亚特兰蒂斯(Atlantis)棋盘布局数据访问层
// ------------------------------------------------------------
// 布局数据由 tools/gen_board_layout.py 生成到 src/data/board-layout.json,
// 本模块只做「只读访问 + 几何换算」,不含任何玩法/状态逻辑
// (沉没、地形、效果、回合等由 game.ts 实现)。
//
// 坐标约定(见 board-config.ts):
//   - 棋盘地板顶层方块 y = FLOOR_Y,棋子/实体脚底 y = FLOOR_Y + 1
//   - 一格 = 2×2 方块,西北角方块坐标 (x0, z0)
//   - cellCenter() 返回方块坐标中心(不含 +0.5);
//     实体/玩家传送用 cellWorldCenter()(含 +0.5 的绝对坐标)
//
// 数据组成(需求方修正:安全岛不在棋盘 133 格内):
//   - 棋盘 133 格:40 陆 + 93 海,rows 只记录这 13 行;
//   - 安全岛 4 座 × 2 格 = 8 个 safe 格,贴在棋盘左右外侧,
//     不在 rows 里,单独由 islands 段记录(共 141 格)。
// ============================================================
import layout from "./data/board-layout.json";
import {
  CELL_SIZE,
  FLOOR_MAX_X,
  FLOOR_MAX_Z,
  FLOOR_MIN_X,
  FLOOR_MIN_Z,
  FLOOR_Y,
  ROW_COUNT,
  ROW_WIDTHS,
  SAFE_ISLAND_ROW_INDICES,
  TEMPLATE_FROM,
  TEMPLATE_TO,
} from "./board-config";

/** 格子类型:陆地 / 海 / 安全岛(安全岛既不算陆地也不算海) */
export type CellKind = "land" | "sea" | "safe";

/** 三维坐标(与引擎 Vector3 结构一致,便于直接传给 setBlockType / teleport) */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 方块矩形范围(含端点) */
export interface BlockArea {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** 一个基础格(2×2 方块) */
export interface BoardCell {
  /** 格 id,0..140,同时是 cells / cellById 的下标 */
  readonly id: number;
  /** 行号,0 = 最北(上),12 = 最南(下) */
  readonly row: number;
  /**
   * 列号,0 = 该行最左。
   * 安全岛格落在行列之外:左侧岛格 = -1,右侧岛格 = 该行行宽。
   */
  readonly col: number;
  readonly kind: CellKind;
  /** 安全岛序号(0..3);棋盘 133 格为 undefined */
  readonly island?: number;
  /** 该格西北角方块 x 坐标(占 x0、x0+1 两列) */
  readonly x0: number;
  /** 该格西北角方块 z 坐标(占 z0、z0+1 两行) */
  readonly z0: number;
  /** 邻居格 id:同行左右 + 上下行 x 区间重叠者,内部格共 6 个 */
  readonly neighbors: number[];
  /** 是否为中轴线行的中心海格 */
  readonly isCenter: boolean;
}

/** 棋盘布局(JSON 生成产物) */
export interface BoardLayout {
  /** 棋盘 13 行:每行按列顺序排列的格 id(共 133 个,不含安全岛) */
  rows: number[][];
  /** 4 座安全岛,每座 2 个格 id(顺序:上左、上右、下左、下右) */
  islands: number[][];
  /** 全部格:棋盘 133 + 安全岛 8 = 141(顺序与 id 一致) */
  cells: BoardCell[];
  /** id → 格 的索引表 */
  cellById: readonly BoardCell[];
}

/** 棋盘统计(棋盘格 / 岛格 / 各类地形的数量) */
export interface BoardStats {
  /** 全部格 = 棋盘 + 安全岛 */
  total: number;
  /** 棋盘 13 行内的格(133) */
  board: number;
  land: number;
  sea: number;
  /** 安全岛格(棋盘外,8) */
  safe: number;
  /** 安全岛座数(4) */
  islands: number;
}

/** 把 JSON 原始数据转成强类型格对象;kind 只接受三种字面量 */
function readCells(): BoardCell[] {
  return layout.cells.map((raw) => {
    const kind = raw.kind;
    if (kind !== "land" && kind !== "sea" && kind !== "safe") {
      throw new Error(`board-layout.json 出现未知格类型:${String(kind)}`);
    }
    const island = (raw as { island?: number }).island;
    if (kind === "safe" && island === undefined) {
      throw new Error(`board-layout.json 的安全岛格 ${raw.id} 缺少 island 序号`);
    }
    if (kind !== "safe" && island !== undefined) {
      throw new Error(`board-layout.json 的棋盘格 ${raw.id} 不应带 island 序号`);
    }
    return {
      id: raw.id,
      row: raw.row,
      col: raw.col,
      kind,
      island,
      x0: raw.x0,
      z0: raw.z0,
      neighbors: [...raw.neighbors],
      isCenter: raw.isCenter,
    };
  });
}

const CELLS: BoardCell[] = readCells();
const ROWS: number[][] = layout.rows.map((row) => [...row]);
const ISLAND_IDS: number[][] = layout.islands.map((group) => [...group]);

/** id → 格 索引表(与 cells 同序,便于 O(1) 查询) */
const CELL_BY_ID: BoardCell[] = buildCellIndex();

function buildCellIndex(): BoardCell[] {
  const index: BoardCell[] = [];
  for (const cell of CELLS) {
    index[cell.id] = cell;
  }
  return index;
}

/** 棋盘布局:rows / islands / cells / cellById 索引表 */
export const BOARD_LAYOUT: BoardLayout = {
  rows: ROWS,
  islands: ISLAND_IDS,
  cells: CELLS,
  cellById: CELL_BY_ID,
};

// ===== 派生缓存(只读,避免每帧重复 filter / BFS)=====
const BOARD_CELLS: BoardCell[] = CELLS.filter((cell) => cell.island === undefined);
const LAND_CELLS: BoardCell[] = CELLS.filter((cell) => cell.kind === "land");
const SEA_CELLS: BoardCell[] = CELLS.filter((cell) => cell.kind === "sea");
const SAFE_CELLS: BoardCell[] = CELLS.filter((cell) => cell.kind === "safe");
/** 4 座安全岛,每座 2 格;按「先上后下、先左后右」排序,岛内按行排序 */
const SAFE_ISLANDS: BoardCell[][] = buildSafeIslands();
/** 每行陆地块数(长度 ROW_COUNT,按行序) */
const ROW_LAND_COUNTS: number[] = ROWS.map(
  (rowIds) => rowIds.filter((id) => cellById(id).kind === "land").length,
);

/**
 * 取指定 id 的格;id 不存在时抛错(布局数据坏了要尽早暴露,不要静默返回空)。
 */
export function cellById(id: number): BoardCell {
  const cell = BOARD_LAYOUT.cellById[id];
  if (!cell) {
    throw new Error(`未知棋盘格 id:${id}`);
  }
  return cell;
}

/**
 * 单格中心(方块坐标,不含 +0.5)。
 * 棋子/实体落点基准:y = FLOOR_Y + 1 即脚底所在层。
 */
export function cellCenter(cell: BoardCell): Vec3 {
  return {
    x: cell.x0 + CELL_SIZE / 2,
    y: FLOOR_Y + 1,
    z: cell.z0 + CELL_SIZE / 2,
  };
}

/**
 * 单格世界中心(绝对坐标,含 +0.5)。
 * 实体/玩家传送请用这个,让实体正好站在 2×2 的几何中心。
 */
export function cellWorldCenter(cell: BoardCell): Vec3 {
  const center = cellCenter(cell);
  return { x: center.x + 0.5, y: center.y, z: center.z + 0.5 };
}

/** 单格 2×2 方块范围(含端点) */
export function cellBlockArea(cell: BoardCell): BlockArea {
  return {
    x0: cell.x0,
    x1: cell.x0 + CELL_SIZE - 1,
    z0: cell.z0,
    z1: cell.z0 + CELL_SIZE - 1,
  };
}

/** 两个格是否相邻(基于生成的邻接表,自身不算相邻) */
export function isAdjacent(aId: number, bId: number): boolean {
  const cell = BOARD_LAYOUT.cellById[aId];
  return cell ? cell.neighbors.includes(bId) : false;
}

/** 某格的全部邻居格 */
export function neighborsOf(id: number): BoardCell[] {
  return cellById(id).neighbors.map((neighborId) => cellById(neighborId));
}

/** 全部格(棋盘 133 + 安全岛 8 = 141;只读缓存,请勿修改返回的数组) */
export function allCells(): BoardCell[] {
  return CELLS;
}

/** 棋盘 13 行内的 133 格(不含安全岛;只读缓存,请勿修改返回的数组) */
export function boardCells(): BoardCell[] {
  return BOARD_CELLS;
}

/** 全部陆地格(只读缓存,请勿修改返回的数组) */
export function landCells(): BoardCell[] {
  return LAND_CELLS;
}

/** 全部海格(只读缓存,请勿修改返回的数组) */
export function seaCells(): BoardCell[] {
  return SEA_CELLS;
}

/** 全部安全岛格(棋盘外 8 格;只读缓存,请勿修改返回的数组) */
export function safeCells(): BoardCell[] {
  return SAFE_CELLS;
}

/** 4 座安全岛,每座 2 格;按「先上后下、先左后右」排序,岛内按行排序 */
export function safeIslands(): BoardCell[][] {
  return SAFE_ISLANDS;
}

function buildSafeIslands(): BoardCell[][] {
  const seen = new Set<number>();
  const islands: BoardCell[][] = [];
  for (const cell of SAFE_CELLS) {
    if (seen.has(cell.id)) continue;
    // 安全格之间按邻接关系分组:每座岛应是独立的一对
    const island: BoardCell[] = [];
    const stack: number[] = [cell.id];
    seen.add(cell.id);
    while (stack.length > 0) {
      const id = stack.pop();
      if (id === undefined) break;
      const current = cellById(id);
      island.push(current);
      for (const neighborId of current.neighbors) {
        const neighbor = CELL_BY_ID[neighborId];
        if (!neighbor || neighbor.kind !== "safe" || seen.has(neighborId)) continue;
        seen.add(neighborId);
        stack.push(neighborId);
      }
    }
    island.sort((a, b) => a.row - b.row || a.col - b.col);
    islands.push(island);
  }
  islands.sort((a, b) => a[0].row - b[0].row || a[0].col - b[0].col);
  return islands;
}

/** 每行陆地块数(长度 ROW_COUNT,按行序;每次返回新数组,可安全修改) */
export function landRowCounts(): number[] {
  return [...ROW_LAND_COUNTS];
}

/** 棋盘统计(棋盘 133 / 岛 8 / 合计 141、40 陆 / 93 海);每次返回新对象,可安全修改 */
export function boardStats(): BoardStats {
  return {
    total: CELLS.length,
    board: BOARD_CELLS.length,
    land: LAND_CELLS.length,
    sea: SEA_CELLS.length,
    safe: SAFE_CELLS.length,
    islands: SAFE_ISLANDS.length,
  };
}

/** 棋盘格数(13 行内,133) */
export const BOARD_CELL_COUNT = BOARD_CELLS.length;
/** 安全岛格数(棋盘外,8) */
export const ISLAND_CELL_COUNT = SAFE_CELLS.length;
/** 安全岛座数(4) */
export const ISLAND_COUNT = SAFE_ISLANDS.length;
/** 全部格数(棋盘 + 安全岛,141) */
export const CELL_COUNT = CELLS.length;

/**
 * 某座安全岛的"上岸海格":棋盘内、与该岛任一格相邻的海格(每岛恰好 2 个)。
 * 玩法侧上安全岛的移动判定就是"相邻海格 → 相邻 safe 格",与棋盘位置无关。
 */
export function islandGateCells(island: BoardCell[]): BoardCell[] {
  const ids = new Set<number>();
  for (const cell of island) {
    for (const neighborId of cell.neighbors) {
      const neighbor = cellById(neighborId);
      if (neighbor.kind === "sea") ids.add(neighborId);
    }
  }
  return [...ids].map((id) => cellById(id)).sort((a, b) => a.row - b.row || a.col - b.col);
}

/**
 * 某座岛固定刷海龙的那一格"上岸海格"。
 *
 * 方位固定规则(4 座岛统一,不随机):取**同时紧邻岛内两格**的上岸海格。
 * 每座岛的两格呈"一内一外"阶梯:靠棋盘外沿/角落的那格与岛内两格都相邻,
 * 另一格只与其中一格相邻 —— 所以这条判定等价于"最靠外/靠角落的那一格",
 * 并且可以校验唯一性(见 tools/gen_board_layout.py 的自检)。
 */
export function islandDragonCell(island: BoardCell[]): BoardCell | undefined {
  const gates = islandGateCells(island);
  const both = gates.filter((gate) =>
    island.every((member) => gate.neighbors.includes(member.id)),
  );
  const pool = both.length > 0 ? both : gates;
  return [...pool].sort(
    (a, b) => Math.abs(b.x0 + 1) - Math.abs(a.x0 + 1) || a.row - b.row,
  )[0];
}

/** 4 座安全岛的固定海龙落点(每岛 1 格,顺序与 safeIslands() 一致) */
export function islandDragonCells(): BoardCell[] {
  const cells: BoardCell[] = [];
  for (const island of SAFE_ISLANDS) {
    const cell = islandDragonCell(island);
    if (cell) cells.push(cell);
  }
  return cells;
}

// ===== 布局自检 =====
// 生成的 JSON 与 board-config.ts 若不同步(例如改了行宽却忘了重跑脚本),
// 会造成模板/常加载范围对不上、地图缺块;这里只在内容日志里告警,不中断运行。
function samePoint(a: Vec3, b: Vec3): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function checkLayout(): string[] {
  const problems: string[] = [];
  const meta = layout.meta;
  if (ROWS.length !== ROW_COUNT) {
    problems.push(`行数 ${ROWS.length} ≠ ${ROW_COUNT}`);
  }
  const rowCellCount = ROWS.reduce((sum, row) => sum + row.length, 0);
  if (rowCellCount !== BOARD_CELLS.length) {
    problems.push(`rows 格数合计 ${rowCellCount} ≠ 棋盘格数 ${BOARD_CELLS.length}`);
  }
  if (CELLS.length !== BOARD_CELLS.length + SAFE_CELLS.length) {
    problems.push(`cells 数量 ${CELLS.length} ≠ 棋盘 + 安全岛格数`);
  }
  CELLS.forEach((cell, index) => {
    if (cell.id !== index) problems.push(`cells[${index}] 的 id 是 ${cell.id}`);
  });
  if (meta.floorY !== FLOOR_Y) problems.push(`meta.floorY ${meta.floorY} ≠ ${FLOOR_Y}`);
  if (meta.cellSize !== CELL_SIZE) {
    problems.push(`meta.cellSize ${meta.cellSize} ≠ ${CELL_SIZE}`);
  }
  if (meta.cellCount !== CELLS.length) {
    problems.push(`meta.cellCount ${meta.cellCount} ≠ ${CELLS.length}`);
  }
  if (meta.boardCellCount !== BOARD_CELLS.length) {
    problems.push(`meta.boardCellCount ${meta.boardCellCount} ≠ ${BOARD_CELLS.length}`);
  }
  if (meta.landCount !== LAND_CELLS.length) {
    problems.push(`meta.landCount ${meta.landCount} ≠ ${LAND_CELLS.length}`);
  }
  if (meta.seaCount !== SEA_CELLS.length) {
    problems.push(`meta.seaCount ${meta.seaCount} ≠ ${SEA_CELLS.length}`);
  }
  if (meta.safeCount !== SAFE_CELLS.length) {
    problems.push(`meta.safeCount ${meta.safeCount} ≠ ${SAFE_CELLS.length}`);
  }
  if (meta.islandCount !== SAFE_ISLANDS.length) {
    problems.push(`meta.islandCount ${meta.islandCount} ≠ ${SAFE_ISLANDS.length}`);
  }
  if (!samePoint(meta.templateFrom, TEMPLATE_FROM)) {
    problems.push("meta.templateFrom 与 board-config.TEMPLATE_FROM 不一致");
  }
  if (!samePoint(meta.templateTo, TEMPLATE_TO)) {
    problems.push("meta.templateTo 与 board-config.TEMPLATE_TO 不一致");
  }
  for (const cell of CELLS) {
    for (const neighborId of cell.neighbors) {
      const neighbor = CELL_BY_ID[neighborId];
      if (!neighbor) {
        problems.push(`格 ${cell.id} 的邻居 ${neighborId} 不存在`);
      } else if (!neighbor.neighbors.includes(cell.id)) {
        problems.push(`格 ${cell.id} ↔ ${neighborId} 邻接不对称`);
      }
    }
    // 全部地板都必须落在 board-config 的地板范围内(否则模板/常加载会漏块)
    if (cell.x0 < FLOOR_MIN_X || cell.x0 + CELL_SIZE - 1 > FLOOR_MAX_X) {
      problems.push(`格 ${cell.id} 的 x 超出 FLOOR x 范围`);
    }
    if (cell.z0 < FLOOR_MIN_Z || cell.z0 + CELL_SIZE - 1 > FLOOR_MAX_Z) {
      problems.push(`格 ${cell.id} 的 z 超出 FLOOR z 范围`);
    }
    if (cell.z0 !== cell.row * CELL_SIZE + FLOOR_MIN_Z) {
      problems.push(`格 ${cell.id} 的 z0 与行号不对齐`);
    }
  }
  // 棋盘格:列号在 [0, 行宽),x0 = -行宽 + 2c,不得带 island 序号
  for (const cell of BOARD_CELLS) {
    if (cell.island !== undefined) problems.push(`棋盘格 ${cell.id} 带 island 序号`);
    if (cell.col < 0 || cell.col >= ROW_WIDTHS[cell.row]) {
      problems.push(`棋盘格 ${cell.id} 列号越界`);
    }
    if (cell.x0 !== cell.col * CELL_SIZE - ROW_WIDTHS[cell.row]) {
      problems.push(`棋盘格 ${cell.id} 的 x0 与居中对齐规则不符`);
    }
  }
  // 安全岛格:棋盘外(-1 或行宽),x0 = -(行宽+2) / 行宽,kind = safe
  const islandIds = ISLAND_IDS.flat();
  if (islandIds.length !== SAFE_CELLS.length) {
    problems.push(`islands 段格数 ${islandIds.length} ≠ 安全岛格数 ${SAFE_CELLS.length}`);
  }
  for (const island of ISLAND_IDS) {
    if (island.length !== 2) problems.push(`islands 段出现非 2 格的岛:${island.join(",")}`);
    for (const id of island) {
      const cell = CELL_BY_ID[id];
      if (!cell) {
        problems.push(`islands 段引用不存在的格 ${id}`);
        continue;
      }
      if (cell.kind !== "safe") problems.push(`岛格 ${id} 类型不是 safe`);
      if (!SAFE_ISLAND_ROW_INDICES.includes(cell.row)) {
        problems.push(`岛格 ${id} 不在 SAFE_ISLAND_ROWS 指定的行`);
      }
      const width = ROW_WIDTHS[cell.row];
      if (cell.col !== -1 && cell.col !== width) {
        problems.push(`岛格 ${id} 的列号 ${cell.col} 不是 -1 / ${width}`);
      }
      if (cell.x0 !== -width - CELL_SIZE && cell.x0 !== width) {
        problems.push(`岛格 ${id} 的 x0 ${cell.x0} 不在棋盘外侧`);
      }
    }
  }
  if (SAFE_CELLS.some((cell) => cell.island === undefined)) {
    problems.push("有安全岛格缺少 island 序号");
  }
  return problems;
}

const LAYOUT_PROBLEMS = checkLayout();
if (LAYOUT_PROBLEMS.length > 0) {
  console.warn(
    `[Bearcade atlantis] 棋盘布局自检发现 ${LAYOUT_PROBLEMS.length} 处异常(请重跑 tools/gen_board_layout.py):` +
      LAYOUT_PROBLEMS.slice(0, 6).join(";"),
  );
}
