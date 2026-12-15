// ============================================================
// 逃离亚特兰蒂斯:对局数据与规则核心(纯逻辑,不含 UI/实体)
// 棋盘格来自 board.ts(布局 JSON 生成),这里维护每格地形/背面效果/是否沉没,
// 小人/小船/海怪的落点与移动,以及回合步骤。
// ============================================================
import {
  BOARD_LAYOUT,
  cellById,
  islandDragonCells,
  landCells,
  neighborsOf,
  seaCells,
  type BoardCell,
  type CellKind,
} from "./board";
import {
  BOAT_CAPACITY,
  CREATURE_POOL,
  EFFECT_POOL,
  MOVE_POINTS,
  TERRAIN_COUNTS,
  TILE_ITEM,
  TOKEN_VALUES,
  TURN_SECONDS,
} from "./rules-config";
import type { MeepleColor } from "./models";

export type Terrain = "beach" | "forest" | "mountain";
export type TileEffect =
  | "shark"
  | "whale"
  | "boat"
  | "whirlpool"
  | "dolphin"
  | "wind"
  | "moveDragon"
  | "moveShark"
  | "moveWhale"
  | "antiShark"
  | "antiWhale"
  | "volcano";
export type CreatureKind = "dragon" | "shark" | "whale";

/** 手牌(回合开始可打出的牌) */
export type HandTile = "dolphin" | "wind" | "moveDragon" | "moveShark" | "moveWhale";
/** 防御牌(回合外响应) */
export type DefenseTile = "antiShark" | "antiWhale";

export interface CellState {
  id: number;
  kind: CellKind;
  /** 陆地地形(仅 land 且未沉没) */
  terrain?: Terrain;
  /** 陆地背面效果(仅 land 且未沉没) */
  effect?: TileEffect;
  /** 是否已沉没(land 专用) */
  sunken: boolean;
}

export type TokenLoc =
  | { kind: "limbo" }
  | { kind: "land"; cellId: number }
  | { kind: "sea"; cellId: number }
  | { kind: "boat"; boatId: number }
  | { kind: "safe"; cellId: number }
  | { kind: "removed" };

export interface TokenState {
  id: number;
  /** 玩家座位号(players 下标) */
  owner: number;
  /** 底部分值 1/2/3/4/5/6 */
  value: number;
  loc: TokenLoc;
  entityId?: string;
}

export interface BoatState {
  id: number;
  cellId: number;
  tokens: number[];
  entityId?: string;
}

export interface CreatureState {
  id: number;
  kind: CreatureKind;
  cellId: number;
  entityId?: string;
}

export interface PlayerState {
  playerId: string;
  name: string;
  seat: number;
  color: MeepleColor;
  hand: HandTile[];
  defense: DefenseTile[];
  /** 已救出小人分值合计(实时) */
  rescued: number;
  /** 本局已救出的小人 id(用于结算展示) */
  rescuedTokens: number[];
}

export type SetupStage = "people" | "boats" | "done";

export interface SetupState {
  stage: SetupStage;
  /** 人物放置顺序(座位号轮转) */
  order: number[];
  /** 当前放人物在 order 中的位置(放船阶段改为按 boatSeats 推进) */
  pos: number;
  /** 剩余待放船数 */
  boatsLeft: number;
  /** 需要多放一轮的座位(人数+2 超出部分,由最后几位玩家各多放 1 艘) */
  extraBoatSeats: number[];
  /**
   * 完整的放船顺序(长度 = 船总数):前 N 条按回合顺序每人 1 条,
   * 超出的部分按 extraBoatSeats 再各放 1 条。
   * 放船阶段当前轮到谁、每个玩家还该放几条,都从这一份顺序推导,
   * 避免"船数/轮转/离线代放"三套逻辑各算一套导致轮次错位。
   */
  boatSeats: number[];
}

export type TurnStep = "hand" | "move" | "sink" | "creature" | "done";

export interface PendingDefense {
  /** 防守方座位 */
  seat: number;
  tile: DefenseTile;
  /** 触发来源生物 id */
  creatureId: number;
  /** 若拒绝将受害的小人 id */
  victimTokenIds: number[];
  /** 拒绝后可能被摧毁的船 id(鲸鱼) */
  victimBoatId?: number;
  deadlineTick: number;
  resolved: boolean;
}

export interface Session {
  roomId: number;
  phase: "setup" | "playing" | "ended";
  players: PlayerState[];
  /** 回合顺序(座位号) */
  order: number[];
  turnPos: number;
  /** 已进行的行动回合数(用于显示"第 N 轮") */
  turnCount: number;
  step: TurnStep;
  movesLeft: number;
  /** 本回合已游动过的落水小人 id */
  swamTokens: Set<number>;
  board: CellState[];
  tokens: TokenState[];
  boats: BoatState[];
  creatures: CreatureState[];
  /** 备用生物数量(尚未登场) */
  reserve: Record<CreatureKind, number>;
  setup: SetupState;
  turnDeadline?: number;
  turnSeconds: number;
  log: string[];
  ended: boolean;
  /** 终局原因(用于结算展示) */
  endReason?: string;
  pendingDefense?: PendingDefense;
  /** 多目标防御响应的队列(鲨鱼一次吃到多家的落水者时逐个询问) */
  pendingDefenseQueue?: PendingDefense[];
}

// ============================================================
// 基础工具
// ============================================================

export function shuffle<T>(list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function tokenById(session: Session, id: number): TokenState | undefined {
  return session.tokens.find((t) => t.id === id);
}

export function boatById(session: Session, id: number): BoatState | undefined {
  return session.boats.find((b) => b.id === id);
}

export function creatureById(session: Session, id: number): CreatureState | undefined {
  return session.creatures.find((c) => c.id === id);
}

/**
 * 船上小人按"从前到后"排序返回(船头 = boat.tokens[0],即先上船的人)。
 * 渲染站位与"点按选择第几位小人"的表单都使用同一顺序。
 */
export function boatTokensFrontToBack(
  session: Session,
  boat: BoatState,
): TokenState[] {
  const out: TokenState[] = [];
  for (const tokenId of boat.tokens) {
    const token = tokenById(session, tokenId);
    if (token) out.push(token);
  }
  return out;
}

export function cellState(session: Session, cellId: number): CellState {
  return session.board[cellId];
}

export function currentSeat(session: Session): number {
  return session.order[session.turnPos % session.order.length];
}

export function seatPlayer(session: Session, seat: number): PlayerState {
  return session.players[seat];
}

/** 该格当前是否可承载"海面"落点(海格或已沉没的陆地格) */
export function isOpenWater(cell: BoardCell): boolean {
  return cell.kind === "sea";
}

export function isSeaCell(session: Session, cellId: number): boolean {
  const cell = cellById(cellId);
  if (cell.kind === "sea") return true;
  // 已沉没的陆地格视作海
  return cell.kind === "land" && session.board[cellId].sunken;
}

/** 该格当前是否算作水面(海格或已沉没陆地) */
export function isWaterCell(session: Session, cell: BoardCell): boolean {
  return isSeaCell(session, cell.id);
}

/** 格内所有海面单位(落水小人/船/生物) */
export function tokensAtSea(session: Session, cellId: number): TokenState[] {
  return session.tokens.filter((t) => t.loc.kind === "sea" && t.loc.cellId === cellId);
}

export function boatsAt(session: Session, cellId: number): BoatState[] {
  return session.boats.filter((b) => b.cellId === cellId);
}

export function creaturesAt(session: Session, cellId: number): CreatureState[] {
  return session.creatures.filter((c) => c.cellId === cellId);
}

/** 该海格是否对落水者有直接威胁(鲨鱼) */
export function sharkAt(session: Session, cellId: number): CreatureState | undefined {
  return session.creatures.find((c) => c.kind === "shark" && c.cellId === cellId);
}

export function dragonAt(session: Session, cellId: number): CreatureState | undefined {
  return session.creatures.find((c) => c.kind === "dragon" && c.cellId === cellId);
}

export function whaleAt(session: Session, cellId: number): CreatureState | undefined {
  return session.creatures.find((c) => c.kind === "whale" && c.cellId === cellId);
}

// ============================================================
// 建局:地形 / 背面效果 / 小人 / 初始生物
// ============================================================

function buildTerrainDeck(): Terrain[] {
  const deck: Terrain[] = [];
  for (let i = 0; i < TERRAIN_COUNTS.beach; i++) deck.push("beach");
  for (let i = 0; i < TERRAIN_COUNTS.forest; i++) deck.push("forest");
  for (let i = 0; i < TERRAIN_COUNTS.mountain; i++) deck.push("mountain");
  return shuffle(deck);
}

function buildEffectDeck(count: number): TileEffect[] {
  const deck: TileEffect[] = [];
  for (const [effect, amount] of Object.entries(EFFECT_POOL)) {
    for (let i = 0; i < amount; i++) deck.push(effect as TileEffect);
  }
  return shuffle(deck).slice(0, count);
}

/**
 * 初始化棋盘:随机地形 + 随机背面效果(volcanoCount 张火山随机落在山地格)。
 * 只有 40 块陆地参与地形/背面效果(16 沙滩 / 16 森林 / 8 山地);
 * 棋盘外的 8 个安全岛格(safe)不参与,永远不沉没。
 */
export function createBoardState(volcanoCount = 1): CellState[] {
  const board: CellState[] = BOARD_LAYOUT.cells.map((cell) => ({
    id: cell.id,
    kind: cell.kind,
    sunken: false,
  }));
  const lands = landCells();
  const terrains = buildTerrainDeck();
  // 火山数量不能超过山地数量,也不能让效果不够铺
  const safeVolcanoCount = Math.max(1, Math.min(volcanoCount, TERRAIN_COUNTS.mountain));
  const landsTotal = lands.length;
  const effects = buildEffectDeck(landsTotal - safeVolcanoCount);
  // 先铺地形
  const landOrder = shuffle(lands.map((c) => c.id));
  landOrder.forEach((cellId, index) => {
    board[cellId].terrain = terrains[index];
  });
  // 火山落在随机山地格
  const mountainIds = shuffle(landOrder.filter((id) => board[id].terrain === "mountain"));
  for (let i = 0; i < safeVolcanoCount; i++) {
    const cellId = mountainIds[i];
    if (cellId !== undefined) board[cellId].effect = "volcano";
  }
  // 其余格子随机铺效果
  let effectIndex = 0;
  for (const cellId of landOrder) {
    if (board[cellId].effect === "volcano") continue;
    board[cellId].effect = effects[effectIndex++];
  }
  return board;
}

/**
 * 初始海龙位置(总数 CREATURE_POOL.dragon = 5 条,数量不变):
 *   1) **四角各 1 条**:分别刷在 4 座安全岛各自两个"上岸海格"中的同一方位——
 *      固定取**同时紧邻岛内两格**的那格(见 board.islandDragonCells(),
 *      即最靠棋盘外沿/角落的一格),不随机,4 座岛方位统一、落点可预期;
 *   2) **第 5 条保持原来的"中间/全盘分散"位**:以这 4 格为种子,在剩余海格里
 *      贪心取"离已选格最远"的一格 —— 本布局下正好落在棋盘正中的中心海格
 *      (格 66,第 7 行第 6 列),也就是原来 5 条里居中那条的位置。
 */
function pickDragonCells(count: number): number[] {
  const picked = islandDragonCells()
    .map((cell) => cell.id)
    .slice(0, count);
  const seas = seaCells().map((cell) => cell.id);
  while (picked.length < count && picked.length < seas.length) {
    let bestId = -1;
    let bestScore = -1;
    for (const cand of seas) {
      if (picked.includes(cand)) continue;
      let minDist = Number.MAX_SAFE_INTEGER;
      for (const p of picked) {
        minDist = Math.min(minDist, hexDistance(cand, p));
      }
      if (minDist > bestScore) {
        bestScore = minDist;
        bestId = cand;
      }
    }
    if (bestId < 0) break;
    picked.push(bestId);
  }
  return picked;
}

/** 海格之间的近似格距离(BFS 步数) */
export function hexDistance(fromId: number, toId: number): number {
  if (fromId === toId) return 0;
  const visited = new Set<number>([fromId]);
  let frontier = [fromId];
  let dist = 0;
  while (frontier.length > 0 && dist < 40) {
    dist += 1;
    const next: number[] = [];
    for (const id of frontier) {
      for (const n of neighborsOf(id)) {
        if (visited.has(n.id)) continue;
        if (n.kind !== "sea") continue;
        if (n.id === toId) return dist;
        visited.add(n.id);
        next.push(n.id);
      }
    }
    frontier = next;
  }
  return 99;
}

export interface PlayerSeed {
  playerId: string;
  name: string;
  color: MeepleColor;
}

/** 建立对局(不生成实体) */
export function createSession(
  roomId: number,
  seeds: PlayerSeed[],
  turnSeconds: number = TURN_SECONDS,
  volcanoCount = 1,
): Session {
  const board = createBoardState(volcanoCount);
  const players: PlayerState[] = seeds.map((seed, seat) => ({
    playerId: seed.playerId,
    name: seed.name,
    seat,
    color: seed.color,
    hand: [],
    defense: [],
    rescued: 0,
    rescuedTokens: [],
  }));
  const order = shuffle(players.map((p) => p.seat));
  // 小人:每人 10 个,分值随机分配
  const tokens: TokenState[] = [];
  let tokenId = 0;
  for (const player of players) {
    const values = shuffle(TOKEN_VALUES.map((v) => v));
    for (const value of values) {
      tokens.push({ id: tokenId++, owner: player.seat, value, loc: { kind: "limbo" } });
    }
  }
  // 初始海龙
  const creatures: CreatureState[] = [];
  const dragonCells = pickDragonCells(CREATURE_POOL.dragon);
  let creatureId = 0;
  for (const cellId of dragonCells) {
    creatures.push({ id: creatureId++, kind: "dragon", cellId });
  }
  const extraBoatCount = Math.max(0, Math.min(players.length + 2, 6) - players.length);
  const totalBoats = Math.min(players.length + 2, 6);
  const extraBoatSeats = order.slice(order.length - extraBoatCount);
  const setup: SetupState = {
    stage: "people",
    order,
    pos: 0,
    boatsLeft: totalBoats,
    extraBoatSeats,
    boatSeats: [...order, ...extraBoatSeats],
  };
  const session: Session = {
    roomId,
    phase: "setup",
    players,
    order,
    turnPos: 0,
    turnCount: 0,
    step: "hand",
    movesLeft: MOVE_POINTS,
    swamTokens: new Set<number>(),
    board,
    tokens,
    boats: [],
    creatures,
    reserve: {
      dragon: CREATURE_POOL.dragon - dragonCells.length,
      shark: CREATURE_POOL.shark,
      whale: CREATURE_POOL.whale,
    },
    setup,
    turnSeconds,
    log: [],
    ended: false,
  };
  return session;
}

// ============================================================
// 准备阶段:放小人 / 放船
// ============================================================

export function unplacedTokensOf(session: Session, seat: number): TokenState[] {
  return session.tokens.filter((t) => t.owner === seat && t.loc.kind === "limbo");
}

/** 四人及以下不可叠放,五人以上可叠放 */
export function stackingAllowed(session: Session): boolean {
  return session.players.length > 4;
}

/** 准备阶段可放小人的陆地块 */
export function tokenPlacementCells(session: Session, tokenId: number): BoardCell[] {
  const token = tokenById(session, tokenId);
  if (!token) return [];
  const occupied = new Set<number>();
  if (!stackingAllowed(session)) {
    for (const t of session.tokens) {
      if (t.loc.kind === "land") occupied.add(t.loc.cellId);
    }
  }
  return landCells().filter((cell) => session.board[cell.id].sunken === false && !occupied.has(cell.id));
}

export function placeToken(session: Session, tokenId: number, cellId: number): void {
  const token = tokenById(session, tokenId);
  if (!token) return;
  token.loc = { kind: "land", cellId };
  session.log.push(`§7${session.players[token.owner].name} 放置 1 名小人`);
}

/** 准备阶段可放船的海格:邻接陆地(未沉没)的空海格,且该格无船 */
export function boatPlacementCells(session: Session): BoardCell[] {
  const used = new Set(session.boats.map((b) => b.cellId));
  return seaCells().filter((cell) => {
    if (used.has(cell.id)) return false;
    return neighborsOf(cell.id).some((n) => n.kind === "land" && !session.board[n.id].sunken);
  });
}

export function placeBoat(session: Session, seat: number, cellId: number): void {
  const boat: BoatState = {
    id: session.boats.length === 0 ? 0 : Math.max(...session.boats.map((b) => b.id)) + 1,
    cellId,
    tokens: [],
  };
  session.boats.push(boat);
  session.setup.boatsLeft -= 1;
  session.log.push(`§7${session.players[seat].name} 放置 1 条小船`);
}

/** 已经放下的船数(boatsLeft 从总数递减;离线代放/无合法格跳过也计入) */
export function boatsPlaced(session: Session): number {
  const total = session.setup.boatSeats.length;
  return Math.max(0, Math.min(total, total - session.setup.boatsLeft));
}

/** 还未放船的顺序(第一个元素 = 当前该谁放) */
export function remainingBoatSeats(session: Session): number[] {
  return session.setup.boatSeats.slice(boatsPlaced(session));
}

/**
 * 该座位在放船阶段还该放几条船。
 * 用于:准备阶段发放小船物品、回归补发、放船成功/代理代放后扣物品。
 */
export function remainingBoatsForSeat(session: Session, seat: number): number {
  return remainingBoatSeats(session).filter((s) => s === seat).length;
}

/** 当前准备阶段应操作的座位 */
export function setupCurrentSeat(session: Session): number {
  const { stage, order, pos, boatSeats } = session.setup;
  if (stage === "people") return order[pos % order.length];
  if (stage === "boats") {
    const placed = boatsPlaced(session);
    return boatSeats[placed] ?? boatSeats[boatSeats.length - 1] ?? order[0];
  }
  return order[0];
}

/** 准备阶段推进到下一步(人物放完→放船;船放完→开局) */
export function advanceSetup(session: Session, seat: number): void {
  const setup = session.setup;
  if (setup.stage === "people") {
    setup.pos += 1;
    const everyoneDone = setup.order.every((s) => unplacedTokensOf(session, s).length === 0);
    if (everyoneDone) {
      setup.stage = "boats";
      setup.pos = 0;
    }
    return;
  }
  if (setup.stage === "boats") {
    if (setup.boatsLeft <= 0) {
      setup.stage = "done";
    }
    return;
  }
  void seat;
}

// ============================================================
// 回合流转
// ============================================================

export function beginTurn(session: Session, tick: number): void {
  session.step = "hand";
  session.movesLeft = MOVE_POINTS;
  session.swamTokens.clear();
  session.turnDeadline = tick + Math.round(session.turnSeconds * 20);
}

export function endTurn(session: Session, tick: number): void {
  session.turnPos = (session.turnPos + 1) % session.order.length;
  session.turnCount += 1;
  beginTurn(session, tick);
}

/** 当前是第几轮(所有玩家各行动一次为一轮) */
export function roundNumber(session: Session): number {
  return Math.floor(session.turnCount / Math.max(1, session.players.length)) + 1;
}

export function turnDeadlineReached(session: Session, tick: number): boolean {
  return session.turnDeadline !== undefined && tick >= session.turnDeadline;
}

/**
 * 跳过当前步(玩家点击「下一步 / 跳过」物品,或望远镜潜行+右键的上下文动作)。
 * hand → move → sink → creature → done;生物阶段的掷骰校验与结束回合由 UI 层处理。
 */
export function skipStep(session: Session): void {
  if (session.step === "hand") session.step = "move";
  else if (session.step === "move") session.step = "sink";
  else if (session.step === "sink") session.step = "creature";
  else if (session.step === "creature") session.step = "done";
}

// ============================================================
// 移动:小人
// ============================================================

export interface TokenMoveOption {
  tokenId: number;
  label: string;
  to: TokenLoc;
  /** 目标格(海格/陆地格/安全岛) */
  cellId: number;
  countsAsSwim: boolean;
  /** 目标格有鲨鱼(落水者会被吃) */
  danger?: string;
}

function locLabel(session: Session, loc: TokenLoc): string {
  switch (loc.kind) {
    case "land": {
      const cell = cellById(loc.cellId);
      return `陆地(第${cell.row + 1}行)`;
    }
    case "sea": {
      const cell = cellById(loc.cellId);
      return `海面(第${cell.row + 1}行)`;
    }
    case "boat": {
      const boat = boatById(session, loc.boatId);
      return boat ? `小船#${boat.id + 1}` : "小船";
    }
    case "safe": {
      const cell = cellById(loc.cellId);
      return `安全岛(第${cell.row + 1}行)`;
    }
    case "limbo":
      return "未放置";
    case "removed":
      return "已淘汰";
  }
}

export function tokenLabel(session: Session, token: TokenState): string {
  // 注意:放置完成后分值必须保密(需求方规则),UI 里一律不带分值
  return `小人 #${token.id + 1}·${locLabel(session, token.loc)}`;
}

/** 计算一个小人当前可做的单步移动(每次消耗 1 点行动力) */
export function tokenMoveOptions(session: Session, tokenId: number): TokenMoveOption[] {
  const token = tokenById(session, tokenId);
  if (!token) return [];
  const options: TokenMoveOption[] = [];
  const push = (to: TokenLoc, cellId: number, label: string, countsAsSwim: boolean, danger?: string) => {
    options.push({ tokenId, to, cellId, label, countsAsSwim, danger });
  };
  const loc = token.loc;
  if (loc.kind === "land") {
    for (const neighbor of neighborsOf(loc.cellId)) {
      if (neighbor.kind === "land" && !session.board[neighbor.id].sunken) {
        push({ kind: "land", cellId: neighbor.id }, neighbor.id, `上岸走到 第${neighbor.row + 1}行 陆地`, false);
      }
      if (isWaterCell(session, neighbor)) {
        // 跳海(沉没的陆地格也算海)
        const danger = sharkAt(session, neighbor.id)
          ? "该格有鲨鱼,跳下去会被吃掉!"
          : dragonAt(session, neighbor.id)
            ? "该格有海龙,跳下去会被吃掉!"
            : undefined;
        push({ kind: "sea", cellId: neighbor.id }, neighbor.id, `跳海 第${neighbor.row + 1}行 海面`, true, danger);
        for (const boat of boatsAt(session, neighbor.id)) {
          if (boat.tokens.length < BOAT_CAPACITY) {
            push({ kind: "boat", boatId: boat.id }, neighbor.id, `登上 小船#${boat.id + 1}`, false);
          }
        }
      }
    }
  } else if (loc.kind === "sea") {
    const swam = session.swamTokens.has(tokenId);
    for (const boat of boatsAt(session, loc.cellId)) {
      if (boat.tokens.length < BOAT_CAPACITY) {
        push({ kind: "boat", boatId: boat.id }, loc.cellId, `从同格登上 小船#${boat.id + 1}`, false);
      }
    }
    for (const neighbor of neighborsOf(loc.cellId)) {
      // 安全岛(棋盘左右外侧的 safe 格)与相邻海格六邻接:只要相邻就能一步登岛
      if (neighbor.kind === "safe") {
        push({ kind: "safe", cellId: neighbor.id }, neighbor.id, `登上安全岛(第${neighbor.row + 1}行)`, false);
      }
      if (neighbor.kind === "sea" || isWaterCell(session, neighbor)) {
        if (swam) continue;
        const danger = sharkAt(session, neighbor.id)
          ? "该格有鲨鱼,游过去会被吃掉!"
          : dragonAt(session, neighbor.id)
            ? "该格有海龙,游过去会被吃掉!"
            : undefined;
        push({ kind: "sea", cellId: neighbor.id }, neighbor.id, `游泳 第${neighbor.row + 1}行 海面`, true, danger);
      }
    }
  } else if (loc.kind === "boat") {
    const boat = boatById(session, loc.boatId);
    if (!boat) return [];
    // 同格跳海
    const sharkBelow = sharkAt(session, boat.cellId)
      ? "该格有鲨鱼,跳下去会被吃掉!"
      : dragonAt(session, boat.cellId)
        ? "该格有海龙,跳下去会被吃掉!"
        : undefined;
    push({ kind: "sea", cellId: boat.cellId }, boat.cellId, "从船上跳入海中", false, sharkBelow);
    for (const neighbor of neighborsOf(boat.cellId)) {
      // 从船上直接登岛:安全岛在棋盘外侧,只要与船所在海格相邻即可
      if (neighbor.kind === "safe") {
        push({ kind: "safe", cellId: neighbor.id }, neighbor.id, `从船上登安全岛(第${neighbor.row + 1}行)`, false);
      }
      // 换乘另一条船必须"下水 → 游泳 → 上船"三步:
      // 这里不再提供一步直接换乘的选项,避免玩家误触。
    }
  }
  return options;
}

/** 该小人本回合已使用的"游泳"次数(简化:落水者每回合最多游 1 格由 swamTokens 控制) */
export function movedSwimCount(session: Session, tokenId: number): number {
  return session.swamTokens.has(tokenId) ? 1 : 0;
}

export interface MoveResult {
  ok: boolean;
  message?: string;
  /** 移动后因危险被移除 */
  removed?: boolean;
  /** 新增救出的小人 */
  rescuedTokens?: number[];
}

function sameDestination(a: TokenMoveOption, b: TokenMoveOption): boolean {
  if (a.to.kind !== b.to.kind) return false;
  if (a.cellId !== b.cellId) return false;
  if (a.to.kind === "boat" && b.to.kind === "boat") return a.to.boatId === b.to.boatId;
  return true;
}

/** 执行一步小人移动;会重新校验回合/阶段/行动力/落点合法性(防旧表单/旧选择态越权) */
export function applyTokenMove(session: Session, tokenId: number, option: TokenMoveOption): MoveResult {
  const token = tokenById(session, tokenId);
  if (!token) return { ok: false, message: "小人不存在" };
  if (session.phase !== "playing" || session.ended) return { ok: false, message: "对局已结束" };
  if (session.step !== "move") return { ok: false, message: "现在不是移动阶段" };
  if (session.movesLeft <= 0) return { ok: false, message: "本回合行动力已用完" };
  if (token.owner !== currentSeat(session)) return { ok: false, message: "现在不是你的回合" };
  if (!tokenMoveOptions(session, tokenId).some((o) => sameDestination(o, option))) {
    return { ok: false, message: "该移动已失效(位置/行动力/回合已变化)" };
  }
  // 从船上/海中离开后,旧船占位清理
  if (token.loc.kind === "boat") {
    const boat = boatById(session, token.loc.boatId);
    if (boat) boat.tokens = boat.tokens.filter((id) => id !== tokenId);
  }
  token.loc = option.to;
  if (option.countsAsSwim) session.swamTokens.add(tokenId);
  if (option.to.kind === "boat") {
    const boat = boatById(session, option.to.boatId);
    if (boat && !boat.tokens.includes(tokenId)) boat.tokens.push(tokenId);
  }
  session.movesLeft = Math.max(0, session.movesLeft - 1);
  if (option.to.kind === "safe") {
    const player = session.players[token.owner];
    player.rescued += token.value;
    player.rescuedTokens.push(token.id);
    return { ok: true, rescuedTokens: [tokenId], message: `小人登岛!` };
  }
  if (option.to.kind === "sea") {
    if (sharkAt(session, option.to.cellId)) {
      token.loc = { kind: "removed" };
      return { ok: true, removed: true, message: "小人被鲨鱼吃掉了!" };
    }
    if (dragonAt(session, option.to.cellId)) {
      token.loc = { kind: "removed" };
      return { ok: true, removed: true, message: "小人被海龙吃掉了!" };
    }
  }
  return { ok: true };
}

// ============================================================
// 移动:小船
// ============================================================

/** 该船由谁控制:空船=谁都能开;有人=人数最多的玩家(平手=都能开) */
export function boatController(session: Session, boat: BoatState): number | undefined {
  if (boat.tokens.length === 0) return undefined;
  const counts = new Map<number, number>();
  for (const tokenId of boat.tokens) {
    const token = tokenById(session, tokenId);
    if (!token) continue;
    counts.set(token.owner, (counts.get(token.owner) ?? 0) + 1);
  }
  let best = -1;
  let bestSeat = -1;
  let tie = false;
  for (const [seat, count] of counts) {
    if (count > best) {
      best = count;
      bestSeat = seat;
      tie = false;
    } else if (count === best) {
      tie = true;
    }
  }
  return tie ? undefined : bestSeat;
}

export function canControlBoat(session: Session, seat: number, boat: BoatState): boolean {
  const controller = boatController(session, boat);
  return controller === undefined || controller === seat;
}

export interface BoatMoveOption {
  boatId: number;
  label: string;
  cellId: number;
  danger?: string;
}

export function boatMoveOptions(session: Session, boatId: number): BoatMoveOption[] {
  const boat = boatById(session, boatId);
  if (!boat) return [];
  const options: BoatMoveOption[] = [];
  for (const neighbor of neighborsOf(boat.cellId)) {
    if (!isWaterCell(session, neighbor)) continue;
    if (boatsAt(session, neighbor.id).length > 0) continue;
    const dragon = dragonAt(session, neighbor.id);
    const whale = whaleAt(session, neighbor.id);
    let danger: string | undefined;
    if (boat.tokens.length > 0 && dragon) danger = "该格有海龙,载人船会被摧毁!";
    else if (boat.tokens.length > 0 && whale) danger = "该格有鲸鱼,船会被掀翻!";
    options.push({
      boatId,
      cellId: neighbor.id,
      label: `航线 → 第${neighbor.row + 1}行 海面`,
      danger,
    });
  }
  return options;
}

export interface BoatMoveResult {
  ok: boolean;
  message?: string;
  destroyed?: boolean;
  /** 因鲸鱼掀翻而落水的小人 id */
  capsizedTokenIds?: number[];
}

export interface BoatMoveOptions {
  /** 是否消耗 1 点行动力(手牌"顺风"不消耗) */
  consumePoint?: boolean;
  /** 手牌"顺风":3 格内任意空海格,不做邻接/阶段/控制权校验 */
  allowAnySea?: boolean;
}

/** 执行小船移动;会重新校验回合/阶段/行动力/航线合法性(防旧表单/旧选择态越权) */
export function applyBoatMove(
  session: Session,
  option: BoatMoveOption,
  opts: BoatMoveOptions = {},
): BoatMoveResult {
  const boat = boatById(session, option.boatId);
  if (!boat) return { ok: false, message: "船不存在" };
  if (session.phase !== "playing" || session.ended) return { ok: false, message: "对局已结束" };
  if (opts.allowAnySea) {
    if (!seaCellsWithin(session, boat.cellId, 3).includes(option.cellId)) {
      return { ok: false, message: "超出顺风移动范围" };
    }
    if (!isSeaCell(session, option.cellId)) return { ok: false, message: "目标不是海面" };
    if (session.boats.some((b) => b.id !== boat.id && b.cellId === option.cellId)) {
      return { ok: false, message: "目标海格已有船" };
    }
  } else {
    if (session.step !== "move") return { ok: false, message: "现在不是移动阶段" };
    if (session.movesLeft <= 0) return { ok: false, message: "本回合行动力已用完" };
    if (!canControlBoat(session, currentSeat(session), boat)) {
      return { ok: false, message: "这条船不归你控制" };
    }
    if (session.boats.some((b) => b.id !== boat.id && b.cellId === option.cellId)) {
      return { ok: false, message: "目标海格已有其它船" };
    }
    if (!boatMoveOptions(session, boat.id).some((o) => o.cellId === option.cellId)) {
      return { ok: false, message: "该航线已失效" };
    }
  }
  if (opts.consumePoint !== false) session.movesLeft = Math.max(0, session.movesLeft - 1);
  boat.cellId = option.cellId;
  const dragon = dragonAt(session, option.cellId);
  const whale = whaleAt(session, option.cellId);
  if (boat.tokens.length > 0 && dragon) {
    // 海龙:船与船上小人一起移除
    for (const tokenId of [...boat.tokens]) {
      const token = tokenById(session, tokenId);
      if (token) token.loc = { kind: "removed" };
    }
    session.boats = session.boats.filter((b) => b.id !== boat.id);
    return { ok: true, destroyed: true, message: "载人船撞上海龙,船和小人一起消失!" };
  }
  if (boat.tokens.length > 0 && whale) {
    // 鲸鱼:掀翻船,人不死(落水)
    const capsized = [...boat.tokens];
    for (const tokenId of capsized) {
      const token = tokenById(session, tokenId);
      if (token) token.loc = { kind: "sea", cellId: option.cellId };
    }
    session.boats = session.boats.filter((b) => b.id !== boat.id);
    // 同格有鲨鱼则吃掉落水者
    if (sharkAt(session, option.cellId)) {
      for (const tokenId of capsized) {
        const token = tokenById(session, tokenId);
        if (token) token.loc = { kind: "removed" };
      }
      return { ok: true, destroyed: true, capsizedTokenIds: capsized, message: "鲸鱼掀翻船,落水者又被鲨鱼吃掉!" };
    }
    return { ok: true, destroyed: true, capsizedTokenIds: capsized, message: "鲸鱼掀翻了船,小人落水!" };
  }
  return { ok: true };
}

// ============================================================
// 沉没陆地
// ============================================================

const TERRAIN_RANK: Record<Terrain, number> = { beach: 0, forest: 1, mountain: 2 };

/** 该陆地格是否邻接"开阔水面"(海格或已沉没格)——仅用于提示,不限制沉没顺序 */
export function isCoastal(session: Session, cellId: number): boolean {
  return neighborsOf(cellId).some((n) => isWaterCell(session, n));
}

/**
 * 当前可沉没的陆地块:按 沙滩→森林→山地 优先级筛出最低等级。
 * 注意:需求方确认"不一定非要挨着海",所以不做邻接限制。
 */
export function sinkCandidates(session: Session): BoardCell[] {
  const all = landCells().filter((cell) => !session.board[cell.id].sunken);
  if (all.length === 0) return [];
  const ranks = all.map((cell) => TERRAIN_RANK[session.board[cell.id].terrain ?? "mountain"]);
  const minRank = Math.min(...ranks);
  return all.filter((cell) => TERRAIN_RANK[session.board[cell.id].terrain ?? "mountain"] === minRank);
}

export interface SinkResult {
  ok: boolean;
  message: string;
  effect?: TileEffect;
  /** 翻出火山,终局 */
  volcano?: boolean;
  /** 因沉没/效果被移除的小人 */
  removedTokenIds: number[];
  /** 落水小人 */
  fellTokenIds: number[];
  /** 新登场的生物 id */
  spawnedCreatureIds: number[];
  /** 新登场的船 id */
  spawnedBoatIds: number[];
}

/** 沉没一块陆地,结算落水与背面效果(不含 UI 选择,船效果自动取前 3 人) */
export function sinkTile(session: Session, cellId: number): SinkResult {
  const result: SinkResult = {
    ok: false,
    message: "",
    removedTokenIds: [],
    fellTokenIds: [],
    spawnedCreatureIds: [],
    spawnedBoatIds: [],
  };
  const state = session.board[cellId];
  if (state.kind !== "land" || state.sunken) {
    result.message = "该格不是可沉没的陆地";
    return result;
  }
  // 1. 格上的小人落入海中
  for (const token of session.tokens) {
    if (token.loc.kind === "land" && token.loc.cellId === cellId) {
      token.loc = { kind: "sea", cellId };
      result.fellTokenIds.push(token.id);
    }
  }
  // 2. 陆地沉没
  const effect = state.effect;
  state.sunken = true;
  state.terrain = undefined;
  state.effect = undefined;
  result.ok = true;
  result.effect = effect;
  // 3. 结算背面效果
  switch (effect) {
    case "shark": {
      session.reserve.shark = Math.max(0, session.reserve.shark - 1);
      const creature: CreatureState = {
        id: nextCreatureId(session),
        kind: "shark",
        cellId,
      };
      session.creatures.push(creature);
      result.spawnedCreatureIds.push(creature.id);
      for (const token of tokensAtSea(session, cellId)) {
        token.loc = { kind: "removed" };
        result.removedTokenIds.push(token.id);
      }
      result.message = "翻出鲨鱼:该格落水者被吃掉,鲨鱼登场!";
      break;
    }
    case "whale": {
      session.reserve.whale = Math.max(0, session.reserve.whale - 1);
      const creature: CreatureState = {
        id: nextCreatureId(session),
        kind: "whale",
        cellId,
      };
      session.creatures.push(creature);
      result.spawnedCreatureIds.push(creature.id);
      result.message = "翻出鲸鱼:鲸鱼登场!";
      break;
    }
    case "boat": {
      const boat: BoatState = { id: nextBoatId(session), cellId, tokens: [] };
      session.boats.push(boat);
      result.spawnedBoatIds.push(boat.id);
      const swimmers = tokensAtSea(session, cellId).slice(0, BOAT_CAPACITY);
      for (const token of swimmers) {
        token.loc = { kind: "boat", boatId: boat.id };
        boat.tokens.push(token.id);
      }
      result.message = "翻出小船:海格出现一条空船,落水者上船!";
      break;
    }
    case "whirlpool": {
      const affected = [cellId, ...neighborsOf(cellId).filter((n) => isWaterCell(session, n)).map((n) => n.id)];
      for (const token of session.tokens) {
        if (
          (token.loc.kind === "sea" && affected.includes(token.loc.cellId)) ||
          (token.loc.kind === "boat" && affected.includes(boatById(session, token.loc.boatId)?.cellId ?? -1))
        ) {
          token.loc = { kind: "removed" };
          result.removedTokenIds.push(token.id);
        }
      }
      session.boats = session.boats.filter((b) => !affected.includes(b.cellId));
      session.creatures = session.creatures.filter((c) => !affected.includes(c.cellId));
      result.message = "翻出漩涡:本格与相邻海格的小船、生物、落水者全部消失!";
      break;
    }
    case "volcano": {
      result.volcano = true;
      result.message = "翻出火山!亚特兰蒂斯彻底沉没,本局立即结束!";
      break;
    }
    default: {
      // 手牌 / 防御牌:收进当前玩家手中
      if (effect && TILE_ITEM[effect]) {
        const seat = currentSeat(session);
        const player = seatPlayer(session, seat);
        if (effect === "antiShark" || effect === "antiWhale") player.defense.push(effect);
        else player.hand.push(effect as HandTile);
        result.message = `翻出${effectName(effect)}:收入手牌`;
      } else {
        result.message = "陆地沉没";
      }
    }
  }
  return result;
}

export function effectName(effect: TileEffect | undefined): string {
  switch (effect) {
    case "shark":
      return "鲨鱼";
    case "whale":
      return "鲸鱼";
    case "boat":
      return "小船";
    case "whirlpool":
      return "漩涡";
    case "dolphin":
      return "海豚";
    case "wind":
      return "顺风";
    case "moveDragon":
      return "驱策海龙";
    case "moveShark":
      return "驱策鲨鱼";
    case "moveWhale":
      return "驱策鲸鱼";
    case "antiShark":
      return "防鲨";
    case "antiWhale":
      return "防鲸";
    case "volcano":
      return "火山";
    default:
      return "无";
  }
}

export function nextCreatureId(session: Session): number {
  return session.creatures.length === 0 ? 0 : Math.max(...session.creatures.map((c) => c.id)) + 1;
}

export function nextBoatId(session: Session): number {
  return session.boats.length === 0 ? 0 : Math.max(...session.boats.map((b) => b.id)) + 1;
}

// ============================================================
// 生物:骰子 / 移动 / 攻击
// ============================================================

export const DIE_FACES: CreatureKind[] = ["dragon", "shark", "whale"];

export function rollCreatureDie(): CreatureKind {
  return DIE_FACES[Math.floor(Math.random() * DIE_FACES.length)];
}

export function creatureName(kind: CreatureKind): string {
  return kind === "dragon" ? "海龙" : kind === "shark" ? "鲨鱼" : "鲸鱼";
}

export function creatureSpeed(kind: CreatureKind): number {
  return kind === "dragon" ? 1 : kind === "shark" ? 2 : 3;
}

/**
 * 生物下一"步"可移动到的相邻海格(一步一结算)。
 * 鲨鱼 / 鲸鱼每回合可连续走多步(见 creatureSpeed),海龙 1 步;
 * 也可以少走或直接跳过。
 * 规则:
 * - 不能进入已有其它生物的海格;
 * - 鲸鱼 / 海龙不能进入"空船所在格"(载人船格可以进入并攻击);
 * - 只计算与当前位置相邻的水格(已沉没陆地也算海)。
 */
export function creatureMoveTargets(session: Session, creatureId: number): number[] {
  const creature = creatureById(session, creatureId);
  if (!creature) return [];
  const targets: number[] = [];
  for (const neighbor of neighborsOf(creature.cellId)) {
    if (!isWaterCell(session, neighbor)) continue;
    if (
      session.creatures.some(
        (c) => c.id !== creatureId && c.cellId === neighbor.id,
      )
    ) {
      continue;
    }
    if (
      (creature.kind === "whale" || creature.kind === "dragon") &&
      boatsAt(session, neighbor.id).some((boat) => boat.tokens.length === 0)
    ) {
      // 鲸鱼 / 海龙不能进入空船所在的格子
      continue;
    }
    targets.push(neighbor.id);
  }
  return targets;
}

export interface CreatureMoveResult {
  ok: boolean;
  message: string;
  removedTokenIds: number[];
  destroyedBoatIds: number[];
  capsizedTokenIds: number[];
  /** 需要防守方玩家响应(暂未结算伤害);多目标时用 pendingDefenses 队列 */
  pendingDefense?: PendingDefense;
  pendingDefenses?: PendingDefense[];
}

/** 生物移动与攻击结算;若攻击对象持有防御牌,则返回 pendingDefense(多目标时为队列)而不是直接结算 */
export function applyCreatureMove(
  session: Session,
  creatureId: number,
  cellId: number,
  tick: number,
  defenseSeconds: number,
  opts: { allowAnySea?: boolean } = {},
): CreatureMoveResult {
  const result: CreatureMoveResult = {
    ok: false,
    message: "",
    removedTokenIds: [],
    destroyedBoatIds: [],
    capsizedTokenIds: [],
  };
  const creature = creatureById(session, creatureId);
  if (!creature) {
    result.message = "生物不存在";
    return result;
  }
  if (session.phase !== "playing" || session.ended) {
    result.message = "对局已结束";
    return result;
  }
  if (opts.allowAnySea) {
    if (!isSeaCell(session, cellId)) {
      result.message = "目标不是海面";
      return result;
    }
    if (session.creatures.some((c) => c.id !== creatureId && c.cellId === cellId)) {
      result.message = "目标海格已有其他生物";
      return result;
    }
    if (
      (creature.kind === "whale" || creature.kind === "dragon") &&
      boatsAt(session, cellId).some((boat) => boat.tokens.length === 0)
    ) {
      result.message = "鲸鱼/海龙不能进入空船所在的格子";
      return result;
    }
  } else if (!creatureMoveTargets(session, creatureId).includes(cellId)) {
    result.message = "该生物无法移动到目标格";
    return result;
  }
  creature.cellId = cellId;
  result.ok = true;
  const cell = cellById(cellId);
  result.message = `${creatureName(creature.kind)}移动到第 ${cell.row + 1} 行海面`;
  const boats = boatsAt(session, cellId);
  const swimmers = tokensAtSea(session, cellId);

  if (creature.kind === "dragon") {
    // 海龙:遇到非空船 → 船和船上人一起移除;同格落水者也会被吃掉(需求方确认)
    for (const boat of boats) {
      if (boat.tokens.length === 0) continue;
      for (const tokenId of [...boat.tokens]) {
        const token = tokenById(session, tokenId);
        if (token) token.loc = { kind: "removed" };
        result.removedTokenIds.push(tokenId);
      }
      session.boats = session.boats.filter((b) => b.id !== boat.id);
      result.destroyedBoatIds.push(boat.id);
    }
    const swimmersHere = tokensAtSea(session, cellId);
    for (const token of swimmersHere) {
      token.loc = { kind: "removed" };
      result.removedTokenIds.push(token.id);
    }
    if (result.removedTokenIds.length > 0) {
      result.message = `海龙摧毁了载人船并吃掉了 ${result.removedTokenIds.length} 名落水者!`;
    }
  } else if (creature.kind === "whale") {
    // 鲸鱼:掀翻非空船(人不死),同格鲨鱼会吃掉落水者
    for (const boat of boats) {
      if (boat.tokens.length === 0) continue;
      const controller = boatController(session, boat);
      if (controller !== undefined) {
        const hasDefense = findDefense(session, controller, "antiWhale");
        if (hasDefense) {
          result.pendingDefense = {
            seat: controller,
            tile: "antiWhale",
            creatureId,
            victimTokenIds: [...boat.tokens],
            victimBoatId: boat.id,
            deadlineTick: tick + Math.round(defenseSeconds * 20),
            resolved: false,
          };
          result.message = `${session.players[controller].name} 可以使用【防鲸】牌`;
          return result;
        }
      }
      result.capsizedTokenIds.push(...boat.tokens);
      session.boats = session.boats.filter((b) => b.id !== boat.id);
      result.destroyedBoatIds.push(boat.id);
      const sharkHere = signeSharkAt(session, cellId);
      for (const tokenId of boat.tokens) {
        const token = tokenById(session, tokenId);
        if (!token) continue;
        token.loc = { kind: "sea", cellId };
        if (sharkHere) {
          token.loc = { kind: "removed" };
          result.removedTokenIds.push(tokenId);
        }
      }
    }
    if (result.destroyedBoatIds.length > 0) result.message = "鲸鱼掀翻了载人船,小人落水!";
  } else {
    // 鲨鱼:吃掉落水者(不影响船);多家落水者都持防御牌时排队逐个询问
    const defenders = new Map<number, number[]>();
    for (const token of swimmers) {
      const list = defenders.get(token.owner) ?? [];
      list.push(token.id);
      defenders.set(token.owner, list);
    }
    const defenseQueue: PendingDefense[] = [];
    for (const [owner, tokenIds] of defenders) {
      if (!findDefense(session, owner, "antiShark")) continue;
      defenseQueue.push({
        seat: owner,
        tile: "antiShark",
        creatureId,
        victimTokenIds: tokenIds,
        deadlineTick: tick + Math.round(defenseSeconds * 20),
        resolved: false,
      });
    }
    if (defenseQueue.length > 0) {
      result.pendingDefense = defenseQueue[0];
      result.pendingDefenses = defenseQueue;
      result.message = `${session.players[defenseQueue[0].seat].name} 可以使用【防鲨】牌`;
      return result;
    }
    for (const token of swimmers) {
      token.loc = { kind: "removed" };
      result.removedTokenIds.push(token.id);
    }
    if (result.removedTokenIds.length > 0) result.message = `鲨鱼吃掉了 ${result.removedTokenIds.length} 名落水者!`;
  }
  return result;
}

/** 该格是否有鲨鱼(内部工具) */
function signeSharkAt(session: Session, cellId: number): boolean {
  return session.creatures.some((c) => c.kind === "shark" && c.cellId === cellId);
}

/** 输出船上人数最多的玩家(平手取最小座位) */
export function boatDefenseSeat(session: Session, boat: BoatState): number | undefined {
  const counts = new Map<number, number>();
  for (const tokenId of boat.tokens) {
    const token = tokenById(session, tokenId);
    if (!token) continue;
    counts.set(token.owner, (counts.get(token.owner) ?? 0) + 1);
  }
  if (counts.size === 0) return undefined;
  let best = -1;
  let bestSeat: number | undefined;
  for (const [seat, count] of counts) {
    if (count > best) {
      best = count;
      bestSeat = seat;
    }
  }
  return bestSeat;
}

export function findDefense(session: Session, seat: number, tile: DefenseTile): boolean {
  return session.players[seat]?.defense.includes(tile) ?? false;
}

/** 结算被推迟的防御(接受/拒绝) */
export function resolvePendingDefense(
  session: Session,
  accept: boolean,
  pendingOverride?: PendingDefense,
): { used: boolean; message: string } {
  const pending = pendingOverride ?? session.pendingDefense;
  if (!pending || pending.resolved) return { used: false, message: "没有待响应的防御" };
  pending.resolved = true;
  session.pendingDefense = undefined;
  const player = session.players[pending.seat];
  if (accept && player.defense.includes(pending.tile)) {
    player.defense = player.defense.filter((t) => t !== pending.tile);
    // 移除生物
    session.creatures = session.creatures.filter((c) => c.id !== pending.creatureId);
    if (pending.tile === "antiWhale" && pending.victimBoatId !== undefined) {
      // 鲸鱼被移除,船保留
      return { used: true, message: `【防鲸】生效:鲸鱼被移除,船安然无恙` };
    }
    return {
      used: true,
      message: `【${pending.tile === "antiShark" ? "防鲨" : "防鲸"}】生效:生物被移除,小人得救`,
    };
  }
  // 拒绝/超时:执行原伤害
  if (pending.tile === "antiShark") {
    for (const id of pending.victimTokenIds) {
      const token = tokenById(session, id);
      if (token) token.loc = { kind: "removed" };
    }
    return { used: false, message: "鲨鱼吃掉了落水者" };
  }
  // 防鲸失败:船被掀翻
  if (pending.victimBoatId !== undefined) {
    const boat = boatById(session, pending.victimBoatId);
    if (boat) {
      const cellId = boat.cellId;
      session.boats = session.boats.filter((b) => b.id !== boat.id);
      for (const tokenId of boat.tokens) {
        const token = tokenById(session, tokenId);
        if (!token) continue;
        token.loc = { kind: "sea", cellId };
        if (sharkAt(session, cellId)) token.loc = { kind: "removed" };
      }
    }
  }
  return { used: false, message: "鲸鱼掀翻了载人船" };
}

// ============================================================
// 手牌效果(移生物类)与结算
// ============================================================

/**
 * 手牌:把某类生物移到任意空海格(空格 = 无任何生物;沉没陆地也算海)。
 * 鲸鱼 / 海龙不能选择"空船所在格"(与正常移动一致)。
 */
export function emptySeaCellsForCreature(session: Session, kind?: CreatureKind): number[] {
  return BOARD_LAYOUT.cells
    .filter((cell) => isWaterCell(session, cell))
    .filter((cell) => session.creatures.every((c) => c.cellId !== cell.id))
    .filter((cell) => {
      if (kind !== "whale" && kind !== "dragon") return true;
      return !boatsAt(session, cell.id).some((boat) => boat.tokens.length === 0);
    })
    .map((cell) => cell.id);
}

/** 落水者/船可移动到的海格(BFS 距离 ≤ steps);沉没陆地也算海 */
export function seaCellsWithin(session: Session, fromCellId: number, steps: number): number[] {
  const visited = new Set<number>([fromCellId]);
  let frontier: number[] = [fromCellId];
  const out: number[] = [];
  for (let depth = 1; depth <= steps; depth++) {
    const next: number[] = [];
    for (const id of frontier) {
      for (const neighbor of neighborsOf(id)) {
        if (visited.has(neighbor.id)) continue;
        if (!isWaterCell(session, neighbor)) continue;
        visited.add(neighbor.id);
        next.push(neighbor.id);
        out.push(neighbor.id);
      }
    }
    frontier = next;
  }
  return out;
}

// ============================================================
// 计分与结束
// ============================================================

export function scoreOf(session: Session, seat: number): number {
  return session.players[seat]?.rescued ?? 0;
}

export function rescuedCountOf(session: Session, seat: number): number {
  return session.tokens.filter((t) => t.owner === seat && t.loc.kind === "safe").length;
}

/** 本局是否应结束(火山 / 所有小人已离场) */
export function shouldEnd(session: Session): boolean {
  if (session.ended) return true;
  return session.tokens.every((t) => t.loc.kind === "safe" || t.loc.kind === "removed");
}

export function rankPlayers(session: Session): PlayerState[] {
  return [...session.players].sort((a, b) => b.rescued - a.rescued);
}
