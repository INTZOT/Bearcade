// ============================================================
// 运行时房间:实体同步 / 坐标 / 相机 / 出生点 / 锁定物品 / 手牌物品
// 交互状态(选中单位/持牌/全局视角)保存在 RuntimeRoom 上,由 ui.ts 读写。
// ============================================================
import {
  world,
  ItemLockMode,
  ItemStack,
  EntityComponentTypes,
  InputPermissionCategory,
  type Dimension,
  type Entity,
  type Player,
  type VanillaEntityIdentifier,
} from "@minecraft/server";
import {
  BOARD_LAYOUT,
  cellById,
  cellCenter,
  type BoardCell,
} from "./board";
import { FLOOR_Y, PLATE_THICKNESS, PREP_PLATFORM } from "./board-config";
import { paintCell, type CellPaintStyle } from "./map";
import {
  ACTION_ITEM,
  ACTION_SLOT,
  ATLANTIS_CONFIG_DEFAULTS,
  BOAT_ITEM,
  LOGBOOK_SLOT,
  SEAT_OFFSETS,
  STEP_ITEM,
  STEP_SLOT,
  TILE_INFO,
  TILE_ITEM,
  tokenItemId,
  tokenValueFromItemId,
  type AtlantisConfig,
} from "./rules-config";
import {
  BOAT_ENTITY,
  DRAGON_ENTITY,
  MEEPLE_ENTITY,
  SHARK_ENTITY,
  WHALE_ENTITY,
  type MeepleColor,
} from "./models";
import {
  boatTokensFrontToBack,
  currentSeat,
  remainingBoatsForSeat,
  roundNumber,
  setupCurrentSeat,
} from "./session";
import type {
  CreatureKind,
  CreatureState,
  HandTile,
  Session,
  TokenState,
} from "./session";

/** 棋子/生物朝向(0 = 朝 +Z 南) */
export const PIECE_YAW = 0;

/** 船上三个小人的前后间距(沿船身方向,船体长 1.875 格) */
const BOAT_SEAT_SPACING = 0.52;

/**
 * 点选交互状态(每个玩家一份,存在房间上):
 * - heldTile:出牌阶段已持牌;stage=unit 先点目标单位,stage=cell 再点目标格
 * - token / boat:移动阶段选中自己的单位,等待点目标格
 * - creaturePick:生物阶段掷完骰,等待点一只对应生物
 * - creature:已选中生物,等待点目标海格
 *
 * 准备阶段不保存选中态:放人改为"手持分值小人右键陆地格"(物品栏即状态),
 * 未放置的小人不再在平台上实体化展示。
 */
export type RoomSelection =
  | {
      kind: "heldTile";
      tile: HandTile;
      stage: "unit" | "cell";
      unitId?: number;
      targets?: number[];
    }
  | { kind: "token"; tokenId: number }
  | { kind: "boat"; boatId: number }
  | { kind: "creaturePick"; creatureKind: CreatureKind }
  | { kind: "creature"; creatureId: number; targets: number[] };

export interface RuntimeRoom {
  roomId: number;
  session: Session;
  tokenEntityByToken: Map<number, string>;
  boatEntityByBoat: Map<number, string>;
  creatureEntityByCreature: Map<number, string>;
  /** playerId -> 当前点选状态 */
  selections: Map<string, RoomSelection>;
  /** 正在使用全局俯瞰视角的玩家(锁移动 + 自由相机) */
  globalView: Set<string>;
  /** 生物阶段本回合掷出的生物(掷出后等待玩家点击对应生物) */
  creatureRoll?: { seat: number; kind: CreatureKind };
  /** 生物阶段本回合已重掷次数(现规则:生物骰只能掷一次,已不再重掷) */
  creatureRerolls: number;
  /** 本回合生物还可走的步数(一步一结算;鲨鱼 2 / 鲸鱼 3 / 海龙 1) */
  creatureStepsLeft: number;
  /** 本回合已经行动过的生物 id(一回合只能操作一只) */
  creatureActiveId?: number;
  lastHudTick: number;
  ending: boolean;
  /** 防御结算后要做的事:结束回合 / 回到出牌阶段 */
  pendingAfterDefense?: "endTurn" | "hand";
  /** 当前回合玩家连续离线 tick 计数(用于自动跳过) */
  offlineTicks: number;
  /** 下一次让随机代理行动的系统 tick(当前回合玩家离线时由 game.ts 排程) */
  nextAgentTick: number;
  /** 准备阶段最近一次有进展的系统 tick(用于挂机超时自动放置) */
  setupTick: number;
  /** 本局点击调试(actionbar 打印 [click:...]):/bearcade:atlantis_clicktest 开启 */
  debugClicks: boolean;
}

export const rooms = new Map<number, RuntimeRoom>();

export function getRoom(roomId: number): RuntimeRoom | undefined {
  return rooms.get(roomId);
}

export function roomDimension(roomId: number): Dimension {
  return world.getDimension(`bearcade:atlantis_${roomId}`);
}

export function registerRoom(roomId: number, session: Session): RuntimeRoom {
  const runtime: RuntimeRoom = {
    roomId,
    session,
    tokenEntityByToken: new Map(),
    boatEntityByBoat: new Map(),
    creatureEntityByCreature: new Map(),
    selections: new Map(),
    globalView: new Set(),
    creatureRerolls: 0,
    creatureStepsLeft: 0,
    lastHudTick: 0,
    ending: false,
    offlineTicks: 0,
    nextAgentTick: 0,
    setupTick: 0,
    debugClicks: false,
  };
  rooms.set(roomId, runtime);
  return runtime;
}

export function dropRoom(roomId: number): void {
  const room = rooms.get(roomId);
  if (room) clearRoomEntities(room);
  rooms.delete(roomId);
}

/** 清空本局点选/视角状态(换局、清理、阶段切换用) */
export function clearRoomInteractionState(room: RuntimeRoom): void {
  room.selections.clear();
  room.globalView.clear();
  room.creatureRoll = undefined;
  room.creatureRerolls = 0;
  room.creatureStepsLeft = 0;
  room.creatureActiveId = undefined;
  room.pendingAfterDefense = undefined;
}

// ============================================================
// 棋盘外观刷新
// ============================================================

/**
 * 按对局状态刷新整张棋盘的地形/沉没外观。
 * 覆盖全部 141 格:棋盘 133 格(40 陆按随机地形刷薄片、海格露出基座、沉没格清薄片)
 * + 棋盘外侧 4 座安全岛的 8 格(固定铺安全岛薄片,kind = safe)。
 */
export function paintBoard(room: RuntimeRoom): void {
  const dim = roomDimension(room.roomId);
  for (const cell of BOARD_LAYOUT.cells) {
    const state = room.session.board[cell.id];
    if (cell.kind === "safe") {
      paintCell(dim, cell, "safe");
    } else if (cell.kind === "sea") {
      paintCell(dim, cell, "sea");
    } else if (state.sunken) {
      paintCell(dim, cell, "sunk");
    } else if (state.terrain === "forest") {
      paintCell(dim, cell, "forest");
    } else if (state.terrain === "mountain") {
      paintCell(dim, cell, "mountain");
    } else {
      paintCell(dim, cell, "beach");
    }
  }
}

/** 沉没单格后刷新外观 */
export function paintSunkCell(room: RuntimeRoom, cellId: number): void {
  const dim = roomDimension(room.roomId);
  paintCell(dim, cellById(cellId), "sunk");
}

/**
 * 把房间恢复成"建图完成后的初始状态"(对局结束/中断时调用):
 *   - 海面格:只留 y = FLOOR_Y 的海底基座,y = FLOOR_Y + 1 顶层清空;
 *   - 陆地块:铺沙滩占位薄片(与 buildmap 后一致,下一局由 paintBoard 重刷真实地形);
 *   - 安全岛(棋盘外侧 8 格):铺安全岛薄片;
 *   - 清空房间维度里除玩家以外的全部实体(棋子/船/生物/掉落物)。
 * 调用方必须保证顺序:先恢复方块与清实体,再 dropRoom。
 * 房间维度已不可用(重置/卸载)时静默忽略,不影响结束流程。
 */
export function restoreInitialMap(room: RuntimeRoom): void {
  try {
    const dim = roomDimension(room.roomId);
    for (const cell of BOARD_LAYOUT.cells) {
      const style: CellPaintStyle =
        cell.kind === "safe" ? "safe" : cell.kind === "land" ? "landBase" : "sea";
      paintCell(dim, cell, style);
    }
  } catch (error) {
    console.warn("[Bearcade atlantis] 恢复初始地图失败(房间维度可能已不可用)", error);
  }
  // 映射表里的实体
  clearRoomEntities(room);
  // 兜底:清掉未被映射表跟踪的实体(生成失败残留、掉落物等);玩家本身不受影响
  try {
    const dim = roomDimension(room.roomId);
    for (const entity of dim.getEntities()) {
      if (entity.typeId === "minecraft:player") continue;
      try {
        entity.remove();
      } catch {
        // 忽略单个实体移除失败
      }
    }
  } catch {
    // 维度已不可用:忽略
  }
}

// ============================================================
// 坐标
// ============================================================

/**
 * 格中心绝对坐标:2×2 格的世界范围是 [x0, x0+2),正中央就是 (x0+1, z0+1)。
 * 实体(小人/船/生物)都放在这里;棋盘格中心不再偏移 +0.5。
 */
export function cellAbsolute(
  cellId: number,
  y = FLOOR_Y + 1,
): { x: number; y: number; z: number } {
  const center = cellCenter(cellById(cellId));
  return { x: center.x, y, z: center.z };
}

/** 开局自由走动时玩家的出生点(准备平台最南一排,面朝棋盘) */
export function spawnAbsolute(seat: number): { x: number; y: number; z: number } {
  const offset = SEAT_OFFSETS[seat] ?? { x: 0, y: 0, z: 0 };
  return { x: offset.x + 0.5, y: FLOOR_Y + 1, z: PREP_PLATFORM.z1 - 0.5 };
}

// ============================================================
// 实体同步
// ============================================================

const TOKEN_STACK_OFFSETS: Array<[number, number]> = [
  [0, 0],
  [-0.45, 0],
  [0.45, 0],
  [0, -0.45],
  [0, 0.45],
  [-0.45, -0.45],
  [0.45, -0.45],
  [-0.45, 0.45],
  [0.45, 0.45],
];

function spawnEntityAt(
  dim: Dimension,
  typeId: string,
  location: { x: number; y: number; z: number },
  yaw: number,
): Entity | undefined {
  try {
    const entity = dim.spawnEntity(typeId as VanillaEntityIdentifier, location);
    entity.teleport(location, {
      checkForBlocks: false,
      rotation: { x: 0, y: yaw },
    });
    return entity;
  } catch (error) {
    console.warn(`[Bearcade atlantis] 生成实体失败 ${typeId}`, error);
    return undefined;
  }
}

function tokenTypeId(token: TokenState, session: Session): string {
  const color: MeepleColor = session.players[token.owner]?.color ?? "red";
  return MEEPLE_ENTITY[color];
}

/** 小人当前可见的格 id(在船上时取船所在格) */
export function tokenCellId(session: Session, token: TokenState): number | undefined {
  const loc = token.loc;
  if (loc.kind === "land" || loc.kind === "sea" || loc.kind === "safe") return loc.cellId;
  if (loc.kind === "boat") {
    const boat = session.boats.find((b) => b.id === loc.boatId);
    return boat?.cellId;
  }
  return undefined;
}

function tokenPlateOffset(session: Session, token: TokenState): number {
  if (token.loc.kind === "land") {
    const terrain = session.board[token.loc.cellId]?.terrain;
    return terrain ? PLATE_THICKNESS[terrain] / 16 : 0;
  }
  if (token.loc.kind === "safe") return PLATE_THICKNESS.safe / 16;
  return 0;
}

export function syncEntities(room: RuntimeRoom): void {
  const { session } = room;
  const dim = roomDimension(room.roomId);

  // ---- 小人:船上的沿船身方向竖排,其余按所在格分组 ----
  // 准备阶段未放置的小人只在物品栏里(手持分值小人放置),不在平台上实体化展示。
  const groups = new Map<number, TokenState[]>();
  const boatGroups = new Map<number, TokenState[]>();
  for (const token of session.tokens) {
    if (token.loc.kind === "removed" || token.loc.kind === "limbo") {
      // 已淘汰 / 仍在物品栏里的未放置小人:确保没有残留实体
      const existing = room.tokenEntityByToken.get(token.id);
      if (existing) {
        removeEntityById(room.roomId, existing);
        room.tokenEntityByToken.delete(token.id);
      }
      continue;
    }
    if (token.loc.kind === "boat") {
      const list = boatGroups.get(token.loc.boatId) ?? [];
      list.push(token);
      boatGroups.set(token.loc.boatId, list);
      continue;
    }
    const cellId = tokenCellId(session, token);
    if (cellId === undefined) continue;
    const list = groups.get(cellId) ?? [];
    list.push(token);
    groups.set(cellId, list);
  }

  const placeToken = (
    token: TokenState,
    location: { x: number; y: number; z: number },
  ): void => {
    const entityId = room.tokenEntityByToken.get(token.id);
    if (!entityId) {
      const entity = spawnEntityAt(dim, tokenTypeId(token, session), location, PIECE_YAW);
      if (entity) room.tokenEntityByToken.set(token.id, entity.id);
      return;
    }
    const entity = world.getEntity(entityId);
    if (!entity) {
      room.tokenEntityByToken.delete(token.id);
      const spawned = spawnEntityAt(dim, tokenTypeId(token, session), location, PIECE_YAW);
      if (spawned) room.tokenEntityByToken.set(token.id, spawned.id);
      return;
    }
    try {
      entity.teleport(location, { checkForBlocks: false, rotation: { x: 0, y: PIECE_YAW } });
    } catch {
      // 忽略单实体传送失败
    }
  };

  for (const [cellId, tokens] of groups) {
    const base = cellAbsolute(cellId);
    tokens.forEach((token, index) => {
      const [ox, oz] = stackOffset(index, tokens.length, 0.3);
      const y = base.y + tokenPlateOffset(session, token);
      placeToken(token, { x: base.x + ox, y, z: base.z + oz });
    });
  }

  // 船上小人:按"从前到后"(boat.tokens 顺序)沿船身竖排,
  // 人跟船同朝向,不再挤在格子中心互相遮挡。
  const yawRad = (PIECE_YAW * Math.PI) / 180;
  const sinYaw = Math.sin(yawRad);
  const cosYaw = Math.cos(yawRad);
  for (const boatId of boatGroups.keys()) {
    const boat = session.boats.find((b) => b.id === boatId);
    if (!boat) continue;
    const base = cellAbsolute(boat.cellId);
    const ordered = boatTokensFrontToBack(session, boat);
    const count = Math.max(1, ordered.length);
    ordered.forEach((token, index) => {
      // 船头(第 1 位)在局部 +Z 方向,依次向船尾排。
      const along = ((count - 1) / 2 - index) * BOAT_SEAT_SPACING;
      // yaw 0 = 朝 +Z;局部 +Z 在世界中的方向为 (-sin(yaw), cos(yaw))
      placeToken(token, {
        x: base.x - sinYaw * along,
        y: base.y + 0.55,
        z: base.z + cosYaw * along,
      });
    });
  }

  // ---- 小船 ----
  const boatIds = new Set<number>();
  for (const boat of session.boats) {
    boatIds.add(boat.id);
    const base = cellAbsolute(boat.cellId);
    const location = { x: base.x, y: base.y, z: base.z };
    const existing = room.boatEntityByBoat.get(boat.id);
    if (!existing) {
      const entity = spawnEntityAt(dim, BOAT_ENTITY, location, PIECE_YAW);
      if (entity) room.boatEntityByBoat.set(boat.id, entity.id);
    } else {
      const entity = world.getEntity(existing);
      if (!entity) {
        room.boatEntityByBoat.delete(boat.id);
        const spawned = spawnEntityAt(dim, BOAT_ENTITY, location, PIECE_YAW);
        if (spawned) room.boatEntityByBoat.set(boat.id, spawned.id);
      } else {
        try {
          entity.teleport(location, { checkForBlocks: false, rotation: { x: 0, y: PIECE_YAW } });
        } catch {
          // 忽略
        }
      }
    }
  }
  for (const boatId of [...room.boatEntityByBoat.keys()]) {
    if (!boatIds.has(boatId)) {
      removeEntityById(room.roomId, room.boatEntityByBoat.get(boatId));
      room.boatEntityByBoat.delete(boatId);
    }
  }

  // ---- 生物 ----
  const creatureIds = new Set<number>();
  const creatureGroups = new Map<number, CreatureState[]>();
  for (const creature of session.creatures) {
    creatureIds.add(creature.id);
    const list = creatureGroups.get(creature.cellId) ?? [];
    list.push(creature);
    creatureGroups.set(creature.cellId, list);
  }
  for (const [cellId, creatures] of creatureGroups) {
    const base = cellAbsolute(cellId);
    creatures.forEach((creature, index) => {
      const [ox, oz] = stackOffset(index, creatures.length, 0.35);
      const location = { x: base.x + ox, y: base.y, z: base.z + oz };
      const typeId =
        creature.kind === "dragon"
          ? DRAGON_ENTITY
          : creature.kind === "shark"
            ? SHARK_ENTITY
            : WHALE_ENTITY;
      const existing = room.creatureEntityByCreature.get(creature.id);
      if (!existing) {
        const entity = spawnEntityAt(dim, typeId, location, PIECE_YAW);
        if (entity) room.creatureEntityByCreature.set(creature.id, entity.id);
      } else {
        const entity = world.getEntity(existing);
        if (!entity) {
          room.creatureEntityByCreature.delete(creature.id);
          const spawned = spawnEntityAt(dim, typeId, location, PIECE_YAW);
          if (spawned) room.creatureEntityByCreature.set(creature.id, spawned.id);
        } else {
          try {
            entity.teleport(location, { checkForBlocks: false, rotation: { x: 0, y: PIECE_YAW } });
          } catch {
            // 忽略
          }
        }
      }
    });
  }
  for (const creatureId of [...room.creatureEntityByCreature.keys()]) {
    if (!creatureIds.has(creatureId)) {
      removeEntityById(room.roomId, room.creatureEntityByCreature.get(creatureId));
      room.creatureEntityByCreature.delete(creatureId);
    }
  }
}

/** 计算每格内同类实体的排布偏移(避免叠在一起) */
function stackOffset(index: number, total: number, spread: number): [number, number] {
  if (total <= 1) return [0, 0];
  if (total === 2) return index === 0 ? [-spread, 0] : [spread, 0];
  const item = TOKEN_STACK_OFFSETS[index % TOKEN_STACK_OFFSETS.length];
  return [item[0] * (spread / 0.45), item[1] * (spread / 0.45)];
}

function removeEntityById(roomId: number, entityId: string | undefined): void {
  if (!entityId) return;
  const entity = world.getEntity(entityId);
  if (!entity) return;
  try {
    entity.remove();
  } catch {
    // 已不存在则忽略
  }
  void roomId;
}

/** 清空本房间所有棋子实体 */
export function clearRoomEntities(room: RuntimeRoom): void {
  for (const id of room.tokenEntityByToken.values()) removeEntityById(room.roomId, id);
  for (const id of room.boatEntityByBoat.values()) removeEntityById(room.roomId, id);
  for (const id of room.creatureEntityByCreature.values()) removeEntityById(room.roomId, id);
  room.tokenEntityByToken.clear();
  room.boatEntityByBoat.clear();
  room.creatureEntityByCreature.clear();
}

// ------------------------------------------------------------
// 实体 id → 逻辑 id 反查(点击实体时用)
// ------------------------------------------------------------

export function findTokenIdByEntity(room: RuntimeRoom, entityId: string): number | undefined {
  for (const [tokenId, id] of room.tokenEntityByToken) {
    if (id === entityId) return tokenId;
  }
  return undefined;
}

export function findBoatIdByEntity(room: RuntimeRoom, entityId: string): number | undefined {
  for (const [boatId, id] of room.boatEntityByBoat) {
    if (id === entityId) return boatId;
  }
  return undefined;
}

export function findCreatureIdByEntity(room: RuntimeRoom, entityId: string): number | undefined {
  for (const [creatureId, id] of room.creatureEntityByCreature) {
    if (id === entityId) return creatureId;
  }
  return undefined;
}

// ============================================================
// 相机 / 输入
// ============================================================

export function lookRotation(
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
): { x: number; y: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const dist = Math.hypot(dx, dz);
  return {
    x: (Math.atan2(-dy, dist) * 180) / Math.PI,
    y: (Math.atan2(-dx, dz) * 180) / Math.PI,
  };
}

/** 设置全局俯瞰相机(free 预设,依赖世界作弊;失败只记录日志) */
export function applyTableCamera(player: Player, cfg: AtlantisConfig): void {
  try {
    const from = cfg.cameraLocation ?? ATLANTIS_CONFIG_DEFAULTS.cameraLocation;
    const to = cfg.cameraTarget ?? ATLANTIS_CONFIG_DEFAULTS.cameraTarget;
    player.camera.setCamera("minecraft:free", {
      location: from,
      rotation: { ...lookRotation(from, to), z: 0 } as { x: number; y: number; z: number },
    });
    try {
      player.camera.setFov({ fov: 70 });
    } catch {
      // 忽略
    }
  } catch (error) {
    console.warn("[Bearcade atlantis] 全局视角设置失败(需世界作弊)", error);
    player.sendMessage("§c全局视角设置失败(世界未开启作弊?),将使用普通视角");
  }
}

export function clearPlayerCamera(player: Player): void {
  try {
    player.camera.clear();
  } catch {
    // 忽略
  }
}

export function setMovementLocked(player: Player, locked: boolean): void {
  try {
    player.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, !locked);
    player.inputPermissions.setPermissionCategory(InputPermissionCategory.Jump, !locked);
  } catch (error) {
    console.warn("[Bearcade atlantis] 移动锁定失败", error);
  }
}

// ============================================================
// 饱食度:开局/重连/重生统一补满
// ============================================================

/** 饱食度兜底效果(API 无直接 setFoodLevel,用 saturation 填满饥饿值) */
export const SATURATION_EFFECT = "minecraft:saturation";
/** 覆盖整局时长(2 小时),避免长局中途失效 */
const SATURATION_DURATION_TICKS = 2 * 60 * 60 * 20;
/** 等级 5(amplifier 4):一次回复 5 点饥饿值,足够把空饥饿值补满 */
const SATURATION_AMPLIFIER = 4;

/**
 * 开局面玩家 / 重连玩家 / 重生玩家统一补满饱食度。
 * saturation 会同时填充饥饿值与饱和度,对局中不会因饥饿掉血或无法冲刺。
 */
export function applySaturation(player: Player): void {
  try {
    player.addEffect(SATURATION_EFFECT, SATURATION_DURATION_TICKS, {
      amplifier: SATURATION_AMPLIFIER,
      showParticles: false,
    });
  } catch (error) {
    console.warn("[Bearcade atlantis] 补满饱食度失败", error);
  }
}

/** 清理饱食度效果(onBeforeReset 的 cleanupMatch 调用) */
export function clearSaturation(player: Player): void {
  try {
    player.removeEffect(SATURATION_EFFECT);
  } catch {
    // 效果不存在 / 玩家已离线:忽略
  }
}

// ============================================================
// 锁定物品(望远镜)与手牌/分值小人物品
// ============================================================

export function giveLockedItem(player: Player, itemId: string, slot: number): void {
  try {
    const item = new ItemStack(itemId);
    item.lockMode = ItemLockMode.slot;
    const container = player.getComponent(EntityComponentTypes.Inventory)?.container;
    if (!container) return;
    container.setItem(slot, item);
  } catch (error) {
    console.warn(`[Bearcade atlantis] 发放锁定物品失败 ${itemId}`, error);
  }
}

/** 手牌/防御牌 -> 物品 id */
export function tileItemId(effect: string): string | undefined {
  return TILE_ITEM[effect];
}

/** 给玩家发一张手牌物品 */
export function giveTileItem(player: Player, effect: string): boolean {
  const itemId = tileItemId(effect);
  if (!itemId) return false;
  try {
    const container = player.getComponent(EntityComponentTypes.Inventory)?.container;
    if (!container) return false;
    const item = new ItemStack(itemId, 1);
    // 手牌不可丢弃/合成,避免道具与手牌列表不同步
    item.lockMode = ItemLockMode.inventory;
    // 工具提示里写清效果(顺风=船至多 3 格;海豚=落水者至多 3 海格)
    const tileInfo = TILE_INFO[effect];
    if (tileInfo?.desc) {
      try {
        item.setLore([`§7${tileInfo.desc}`]);
      } catch {
        // 旧版本/异常情况下不影响发牌
      }
    }
    const leftover = container.addItem(item);
    if (leftover) {
      player.sendMessage("§c背包已满,手牌掉落在地上");
      player.dimension.spawnItem(item, player.location);
      return false;
    }
    return true;
  } catch (error) {
    console.warn("[Bearcade atlantis] 发放手牌失败", error);
    return false;
  }
}

/** 消耗一张手牌物品 */
export function consumeTileItem(player: Player, effect: string): void {
  const itemId = tileItemId(effect);
  if (!itemId) return;
  try {
    const container = player.getComponent(EntityComponentTypes.Inventory)?.container;
    if (!container) return;
    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      if (!item || item.typeId !== itemId) continue;
      if (item.amount <= 1) container.setItem(slot, undefined);
      else {
        item.amount -= 1;
        container.setItem(slot, item);
      }
      return;
    }
  } catch (error) {
    console.warn("[Bearcade atlantis] 消耗手牌失败", error);
  }
}

/** 清理对局内物品(结束后由 onBeforeReset 调用) */
export function clearGameItems(player: Player): void {
  try {
    const container = player.getComponent(EntityComponentTypes.Inventory)?.container;
    if (!container) return;
    for (let slot = 0; slot < container.size; slot++) container.setItem(slot, undefined);
  } catch {
    // 忽略
  }
}

// ------------------------------------------------------------
// 准备阶段:分值小人物品(手持摆放)
// ------------------------------------------------------------

/** 该玩家仍未放置(limbo)小人的分值分布:分值 → 数量 */
export function limboValueCounts(session: Session, seat: number): Map<number, number> {
  const counts = new Map<number, number>();
  for (const token of session.tokens) {
    if (token.owner !== seat || token.loc.kind !== "limbo") continue;
    counts.set(token.value, (counts.get(token.value) ?? 0) + 1);
  }
  return counts;
}

/** 当前手持物品对应的分值(不是分值小人物品时返回 undefined) */
export function heldTokenValue(player: Player): number | undefined {
  return tokenValueFromItemId(heldItemId(player));
}

/** 当前手持物品 id(取不到返回空串) */
export function heldItemId(player: Player): string {
  try {
    const container = player.getComponent(EntityComponentTypes.Inventory)?.container;
    return container?.getItem(player.selectedSlotIndex)?.typeId ?? "";
  } catch {
    return "";
  }
}

/** 当前是否手持「小船」物品(准备阶段放船的唯一入口) */
export function heldBoatItem(player: Player): boolean {
  return heldItemId(player) === BOAT_ITEM;
}

/**
 * 让物品栏里的「分值小人」物品与 session 里该玩家仍未放置的小人一一对应:
 * 多退少补,全部锁定为 ItemLockMode.inventory(不可丢弃/合成,防物品与状态不同步)。
 * 准备阶段开始、轮到该玩家放人、重连补发时调用;幂等。
 */
export function syncSetupTokenItems(player: Player, session: Session, seat: number): void {
  const desired = limboValueCounts(session, seat);
  try {
    const container = player.getComponent(EntityComponentTypes.Inventory)?.container;
    if (!container) return;
    const remaining = new Map(desired);
    // 1) 核对现有物品:超出的清掉/削减,不足的记账
    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      if (!item) continue;
      const value = tokenValueFromItemId(item.typeId);
      if (value === undefined) continue;
      const need = remaining.get(value) ?? 0;
      if (need <= 0) {
        container.setItem(slot, undefined);
        continue;
      }
      if (item.amount > need) {
        // 这一堆超出需求量:只保留 need 个,其余清掉
        item.amount = need;
        item.lockMode = ItemLockMode.inventory;
        container.setItem(slot, item);
        remaining.set(value, 0);
      } else {
        remaining.set(value, need - item.amount);
      }
    }
    // 2) 补足缺少的数量(先填已有同类堆叠,再占用空格)
    for (const [value, need] of remaining) {
      let left = need;
      if (left <= 0) continue;
      const itemId = tokenItemId(value);
      for (let slot = 0; slot < container.size && left > 0; slot++) {
        const item = container.getItem(slot);
        if (!item || item.typeId !== itemId) continue;
        const space = item.maxAmount - item.amount;
        if (space <= 0) continue;
        const add = Math.min(space, left);
        item.amount += add;
        item.lockMode = ItemLockMode.inventory;
        container.setItem(slot, item);
        left -= add;
      }
      while (left > 0) {
        const slot = container.firstEmptySlot();
        if (slot === undefined) {
          player.sendMessage("§c背包已满,没能领到全部分值小人;腾出空间后会自动补发");
          break;
        }
        const stack = new ItemStack(itemId, Math.min(64, left));
        stack.lockMode = ItemLockMode.inventory;
        container.setItem(slot, stack);
        left -= stack.amount;
      }
    }
  } catch (error) {
    console.warn("[Bearcade atlantis] 同步分值小人物品失败", error);
  }
}

/** 扣掉 1 个某分值的小人物品(找不到也继续,以服务端 session 为准) */
export function consumeTokenItem(player: Player, value: number): boolean {
  const itemId = tokenItemId(value);
  try {
    const container = player.getComponent(EntityComponentTypes.Inventory)?.container;
    if (!container) return false;
    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      if (!item || item.typeId !== itemId) continue;
      if (item.amount <= 1) {
        container.setItem(slot, undefined);
      } else {
        item.amount -= 1;
        item.lockMode = ItemLockMode.inventory;
        container.setItem(slot, item);
      }
      return true;
    }
  } catch (error) {
    console.warn("[Bearcade atlantis] 扣除分值小人物品失败", error);
  }
  return false;
}

/** 清掉物品栏里全部分值小人物品(进入正式回合时兜底) */
export function clearSetupTokenItems(player: Player): void {
  try {
    const container = player.getComponent(EntityComponentTypes.Inventory)?.container;
    if (!container) return;
    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      if (!item) continue;
      if (tokenValueFromItemId(item.typeId) !== undefined) container.setItem(slot, undefined);
    }
  } catch {
    // 忽略
  }
}

// ------------------------------------------------------------
// 准备阶段:小船物品(手持摆放)
// ------------------------------------------------------------

/** 物品栏里还有几个「小船」物品 */
export function countBoatItems(player: Player): number {
  try {
    const container = player.getComponent(EntityComponentTypes.Inventory)?.container;
    if (!container) return 0;
    let count = 0;
    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      if (item?.typeId === BOAT_ITEM) count += item.amount;
    }
    return count;
  } catch {
    return 0;
  }
}

/**
 * 让物品栏里的「小船」物品与 session 里该玩家还没放的船数一一对应:
 * 多退少补,锁定 ItemLockMode.inventory。放船阶段开始、轮到该玩家、重连补发时调用;幂等。
 * 船数分配见 session.remainingBoatsForSeat(总数 min(人数+2,6),多出的给轮转最后几名玩家)。
 */
export function syncSetupBoatItems(player: Player, session: Session, seat: number): void {
  const desired = remainingBoatsForSeat(session, seat);
  try {
    const container = player.getComponent(EntityComponentTypes.Inventory)?.container;
    if (!container) return;
    let count = 0;
    // 1) 清掉多余的,统计保留的数量
    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      if (!item || item.typeId !== BOAT_ITEM) continue;
      const keep = Math.max(0, Math.min(item.amount, desired - count));
      if (keep <= 0) {
        container.setItem(slot, undefined);
        continue;
      }
      if (keep < item.amount) {
        item.amount = keep;
        item.lockMode = ItemLockMode.inventory;
        container.setItem(slot, item);
      }
      count += keep;
    }
    // 2) 补足缺少的数量(max_stack_size = 1,一件一个槽)
    while (count < desired) {
      let slot: number | undefined;
      for (let index = 0; index < container.size; index++) {
        // 预留「下一步」/望远镜的锁定槽,避免先占后覆盖
        if (index === STEP_SLOT || index === ACTION_SLOT) continue;
        if (!container.getItem(index)) {
          slot = index;
          break;
        }
      }
      if (slot === undefined) {
        player.sendMessage("§c背包已满,没能领到全部小船;腾出空间后会自动补发");
        break;
      }
      const stack = new ItemStack(BOAT_ITEM, 1);
      stack.lockMode = ItemLockMode.inventory;
      container.setItem(slot, stack);
      count += 1;
    }
  } catch (error) {
    console.warn("[Bearcade atlantis] 同步小船物品失败", error);
  }
}

/** 扣掉 1 个小船物品(找不到也继续,以服务端 session 为准) */
export function consumeBoatItem(player: Player): boolean {
  try {
    const container = player.getComponent(EntityComponentTypes.Inventory)?.container;
    if (!container) return false;
    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      if (!item || item.typeId !== BOAT_ITEM) continue;
      if (item.amount <= 1) {
        container.setItem(slot, undefined);
      } else {
        item.amount -= 1;
        item.lockMode = ItemLockMode.inventory;
        container.setItem(slot, item);
      }
      return true;
    }
  } catch (error) {
    console.warn("[Bearcade atlantis] 扣除小船物品失败", error);
  }
  return false;
}

/** 清掉物品栏里全部小船物品(放船阶段结束/开局/清理时兜底) */
export function clearSetupBoatItems(player: Player): void {
  try {
    const container = player.getComponent(EntityComponentTypes.Inventory)?.container;
    if (!container) return;
    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      if (item?.typeId === BOAT_ITEM) container.setItem(slot, undefined);
    }
  } catch {
    // 忽略
  }
}

// ============================================================
// 提示与广播
// ============================================================

const TURN_STEP_LABEL: Record<Session["step"], string> = {
  hand: "出牌",
  move: "移动",
  sink: "沉没",
  creature: "生物",
  done: "结束",
};

/** 行动栏前缀:当前轮次 + 轮到谁 + 步骤(让玩家随时看到轮次) */
function turnStatusPrefix(player: Player): string {
  try {
    const match = /^bearcade:atlantis_(\d+)$/.exec(player.dimension.id);
    if (!match) return "";
    const room = rooms.get(Number(match[1]));
    if (!room) return "";
    const session = room.session;
    if (session.phase === "setup") {
      const setupSeat = setupCurrentSeat(session);
      return `§7[准备 · ${session.players[setupSeat]?.name ?? "?"}] §r`;
    }
    if (session.phase !== "playing" || session.ended) return "";
    const seat = currentSeat(session);
    const mySeat = session.players.find((p) => p.playerId === player.id)?.seat;
    const who =
      mySeat === seat
        ? "§a你的回合"
        : `轮到 ${session.players[seat]?.name ?? "?"}`;
    return `§7[第 ${roundNumber(session)} 轮 · ${who}§7 · ${TURN_STEP_LABEL[session.step] ?? ""}] §r`;
  } catch {
    return "";
  }
}

/** 动作栏提示(自动带当前轮次前缀) */
export function actionBar(player: Player, text: string): void {
  try {
    player.onScreenDisplay.setActionBar(turnStatusPrefix(player) + text);
  } catch {
    // 忽略
  }
}

/** 房间内所有人聊天提示 */
export function roomAnnounce(room: RuntimeRoom, text: string): void {
  for (const player of roomDimension(room.roomId).getPlayers()) {
    try {
      player.sendMessage(text);
    } catch {
      // 忽略
    }
  }
}

/** 把方块坐标转成棋盘格 id(调用前需确保在该维度) */
export function blockToCellId(x: number, y: number, z: number): number | undefined {
  if (y < FLOOR_Y - 1 || y > FLOOR_Y + 4) return undefined;
  for (const cell of BOARD_LAYOUT.cells) {
    if (x >= cell.x0 && x <= cell.x0 + 1 && z >= cell.z0 && z <= cell.z0 + 1) return cell.id;
  }
  return undefined;
}

/** 该格是不是陆地/海面(可选校验) */
export function cellKind(cellId: number): BoardCell["kind"] {
  return cellById(cellId).kind;
}

/** 手牌槽位常量导出(供 game.ts 使用) */
export const HOTBAR_ACTION_SLOT = ACTION_SLOT;
export const HOTBAR_LOGBOOK_SLOT = LOGBOOK_SLOT;
export const HOTBAR_STEP_SLOT = STEP_SLOT;
export const ACTION_ITEM_ID = ACTION_ITEM;
export const STEP_ITEM_ID = STEP_ITEM;
export const BOAT_ITEM_ID = BOAT_ITEM;
