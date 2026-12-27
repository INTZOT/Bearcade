// ============================================================
// 逃离亚特兰蒂斯:运行时钩子、事件、计时器与生命周期
// 交互层见 ui.ts(点击实体/方块 + 望远镜视角);本文件只负责事件注册与计时兜底。
// ============================================================
import {
  system,
  world,
  InputPermissionCategory,
  type Entity,
  type Player,
} from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import type { MinigameHooks } from "../../shared/minigame-core/types";
import type { MinigameRuntime } from "../../shared/minigame-core/runtime";
import { clearHudTitle } from "../../shared/minigame-core/scoreboardHud";
import { loadGameConfig, saveGameConfig } from "../../shared/minigame-core/configStore";
import { FLOOR_Y, PREP_PLATFORM } from "./board-config";
import { ROOM_COUNT } from "./config";
import {
  ATLANTIS_CONFIG_DEFAULTS,
  ACTION_ITEM,
  tokenValueFromItemId,
  type AtlantisConfig,
} from "./rules-config";
import {
  ACTION_ITEM_ID,
  BOAT_ITEM_ID,
  HOTBAR_ACTION_SLOT,
  HOTBAR_STEP_SLOT,
  STEP_ITEM_ID,
  actionBar,
  applySaturation,
  applyTableCamera,
  blockToCellId,
  clearGameItems,
  clearPlayerCamera,
  clearRoomInteractionState,
  clearSaturation,
  clearSetupBoatItems,
  clearSetupTokenItems,
  dropRoom,
  getRoom,
  findBoatIdByEntity,
  findCreatureIdByEntity,
  findTokenIdByEntity,
  giveLockedItem,
  giveTileItem,
  heldItemId,
  paintBoard,
  registerRoom,
  restoreInitialMap,
  roomDimension,
  roomAnnounce,
  setMovementLocked,
  spawnAbsolute,
  syncEntities,
  syncSetupBoatItems,
  syncSetupTokenItems,
  tokenCellId,
  rooms,
  type RuntimeRoom,
} from "./room";
import { MEEPLE_COLORS } from "./models";
import {
  boatMoveOptions,
  createSession,
  creatureName,
  roundNumber,
  setupCurrentSeat,
  tokenMoveOptions,
  type PlayerSeed,
} from "./session";
import {
  agentPlayStep,
  autoPlayTurn,
  autoSetupStep,
  beginSetupPhase,
  configureUi,
  autoSkipEmptyHandStep,
  handleActionItemUse,
  handleBlockClick,
  handleDefenseTimeout,
  handleEntityClick,
  handleStepItemUse,
  handleTileItemUse,
  handTileFromItemId,
  isBlockClickRelevant,
  isEntityClickRelevant,
  openDefenseForm,
  positionPlayersForMatch,
  refreshHud,
} from "./ui";

const GAME_ID = "atlantis";

/** 房间 tick 间隔 & 离线代理每步间隔(10 tick = 0.5 秒,一回合约数秒走完) */
const AGENT_STEP_INTERVAL_TICKS = 10;

// ------------------------------------------------------------
// 运行时配置
// ------------------------------------------------------------

let atlantisConfig: AtlantisConfig = { ...ATLANTIS_CONFIG_DEFAULTS };
let getRuntimeRef: (() => MinigameRuntime) | undefined;

export function getAtlantisConfig(): AtlantisConfig {
  return atlantisConfig;
}

export function loadAtlantisConfig(): AtlantisConfig {
  atlantisConfig = loadGameConfig<AtlantisConfig>(GAME_ID, ATLANTIS_CONFIG_DEFAULTS);
  return atlantisConfig;
}

export function saveAtlantisConfig(cfg: AtlantisConfig): void {
  atlantisConfig = cfg;
  saveGameConfig(GAME_ID, cfg);
}

// ------------------------------------------------------------
// 游戏钩子
// ------------------------------------------------------------

export function makeAtlantisHooks(getRuntime: () => MinigameRuntime): MinigameHooks {
  getRuntimeRef = getRuntime;
  return {
    onGameStart(roomId, players) {
      startMatch(roomId, players);
    },
    onBeforeReset(roomId) {
      cleanupMatch(roomId);
    },
    onRoomReset(roomId) {
      void roomId;
    },
    canPlace() {
      return false;
    },
    canBreak() {
      return false;
    },
    openConfig(player) {
      openAtlantisConfigForm(player);
    },
  };
}

// ------------------------------------------------------------
// 开局 / 清理
// ------------------------------------------------------------

function startMatch(roomId: number, players: Player[]): void {
  const old = getRoom(roomId);
  if (old) {
    // 上一局残留(正常结束会先走 cleanupMatch,这里只做兜底)
    restoreInitialMap(old);
    dropRoom(roomId);
  }
  const seeds: PlayerSeed[] = players.map((player, index) => ({
    playerId: player.id,
    name: safeName(player),
    color: MEEPLE_COLORS[index % MEEPLE_COLORS.length],
  }));
  const session = createSession(
    roomId,
    seeds,
    atlantisConfig.turnSeconds,
    atlantisConfig.volcanoCount,
  );
  const room = registerRoom(roomId, session);
  room.pendingAfterDefense = undefined;
  room.setupTick = system.currentTick;
  paintBoard(room);
  // 不坐席、不锁相机:玩家在准备平台自由走动(跳跃可用),全部操作靠点击
  positionPlayersForMatch(room);
  syncEntities(room);
  refreshHud(room);
  system.runTimeout(() => {
    const current = getRoom(roomId);
    if (!current) return;
    beginSetupPhase(current);
  }, 20);
}

function safeName(player: Player): string {
  try {
    return player.name;
  } catch {
    return "玩家";
  }
}

/**
 * 结算/中断清理(由 onBeforeReset 调用,覆盖 /bearcade:quit、玩家人数不足结束、
 * 火山终局、正常结束等所有重置路径):
 *   1) 清相机、恢复移动与跳跃权限、清对局物品与 HUD;
 *   2) 先把 141 格(棋盘 133 + 安全岛 8)恢复成建图初始外观、清空房间实体;
 *   3) 最后 dropRoom。
 */
function cleanupMatch(roomId: number): void {
  const room = getRoom(roomId);
  if (room) clearRoomInteractionState(room);
  for (const player of roomPlayersSafe(roomId)) {
    try {
      clearPlayerCamera(player);
      setMovementLocked(player, false);
      player.inputPermissions.setPermissionCategory(InputPermissionCategory.Jump, true);
      // 饱食度效果按需求在 cleanup 时清除(Core 回大厅时也会兜底清全部效果)
      clearSaturation(player);
      clearSetupTokenItems(player);
      clearSetupBoatItems(player);
      clearGameItems(player);
      clearHudTitle(player);
    } catch {
      // 忽略单玩家清理失败
    }
  }
  if (room) {
    room.session.ended = true;
    room.session.phase = "ended";
    // 顺序:先恢复方块与清实体,再 dropRoom(维度不可用时 restoreInitialMap 内部吞掉异常)
    try {
      restoreInitialMap(room);
    } catch (error) {
      console.warn("[Bearcade atlantis] 恢复初始地图失败", error);
    }
    dropRoom(roomId);
  }
}

// ------------------------------------------------------------
// 事件注册
// ------------------------------------------------------------

let initialized = false;
/** 兜底点击的视线距离(与实体碰撞箱放大配合,保证走到棋盘旁能点到) */
const CLICK_RAY_DISTANCE = 6;
/** 同 tick 内多个方块交互事件去重 */
const lastBlockEventTick = new Map<string, number>();
/** 实体点击 tick(用于取消同 tick 的方块点击,避免"点实体又误点脚下格子") */
const lastEntityClickTick = new Map<string, number>();
/** 延迟 1 tick 处理的方块点击(等实体点击事件取消) */
interface PendingBlockClick {
  cellId: number;
  tick: number;
  /** event = playerInteractWithBlock;ray = itemUse 视线兜底 */
  source: ClickSource;
}
/** 本次点击的来源:before/after 交互事件 / itemUse 射线兜底 / 左键(轻点)实体备用通道 */
type ClickSource = "before" | "event" | "ray" | "hit";
const pendingBlockClicks = new Map<string, PendingBlockClick>();
/**
 * 本次右键已经作为物品动作处理:压掉同 tick 的方块事件,
 * 避免"按下一步随机沉一块"之后方块事件又沉/点一次(双重结算)。
 */
const suppressBlockClickTicks = new Map<string, number>();
/** 望远镜/手牌/"下一步"物品"使用"同 tick 去重(右键方块与右键空气可能同时派发) */
const lastWandUseTick = new Map<string, number>();
const lastTileUseTick = new Map<string, number>();
const lastStepUseTick = new Map<string, number>();

export function initAtlantis(): void {
  if (initialized) return;
  initialized = true;
  configureUi({
    getConfig: () => atlantisConfig,
    requestEndGame: (roomId, reason, message) => {
      const runtime = getRuntimeRef?.();
      if (runtime) runtime.endGame(roomId, reason, message);
    },
  });

  // 点方块(兜底通道 1):物品带 on_use 时 after 事件可能完全不派发,
  // 但 before 事件仍会派发(Mahjong 等包的实机经验)。这里只登记并延迟 1 tick
  // 到正常上下文处理,与 after/itemUse 共用 pendingBlockClicks 同 tick 去重。
  world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      if (event.isFirstEvent === false) return;
      const room = findRoom(player);
      if (!room) return;
      // 潜行+右键 = 只使用物品(交给 itemUse 的上下文动作/持牌);
      // 例外:移动阶段已选中单位时,下蹲点按 = 移动确认,所以要照常登记方块点击。
      if (safeSneaking(player)) {
        const session = room.session;
        const selection = room.selections.get(player.id);
        const moveConfirm =
          session.phase === "playing" &&
          !session.ended &&
          session.step === "move" &&
          (selection?.kind === "token" || selection?.kind === "boat");
        if (!moveConfirm) return;
      }
      // 分值小人/小船只在准备阶段对应环节可点击放置;其它阶段交给 itemUse 提示
      const held = event.itemStack?.typeId ?? "";
      if (tokenValueFromItemId(held) !== undefined) {
        if (room.session.phase !== "setup" || room.session.setup.stage !== "people") return;
      }
      if (held === BOAT_ITEM_ID) {
        if (room.session.phase !== "setup" || room.session.setup.stage !== "boats") return;
      }
      const cellId = blockToCellId(
        event.block.location.x,
        event.block.location.y,
        event.block.location.z,
      );
      if (cellId === undefined) return;
      if (!isBlockClickRelevant(room, player, cellId)) return;
      scheduleBlockClick(player, cellId, system.currentTick, "before");
    } catch {
      // before 事件里玩家/方块可能已失效
    }
  });

  // 点方块:先延迟 1 tick,等实体点击事件决定是否取消
  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    const player = event.player;
    const tick = system.currentTick;
    if (lastBlockEventTick.get(player.id) === tick) return;
    lastBlockEventTick.set(player.id, tick);
    const room = findRoom(player);
    if (!room) return;
    const session = room.session;
    const selection = room.selections.get(player.id);
    const heldItem = heldItemId(player);
    const cellId = blockToCellId(
      event.block.location.x,
      event.block.location.y,
      event.block.location.z,
    );
    // 「下一步」「望远镜」「手牌」不再拦截棋盘点击:点击棋盘格始终优先走格子交互
    // (否则手持这些常驻物品时无法选中单位/移动/翻地块)
    void useStepItem;
    // 优先级 1:手持分值小人 → 准备阶段放人(不触发望远镜视角切换)
    if (tokenValueFromItemId(heldItem) !== undefined) {
      if (session.phase !== "setup" || session.setup.stage !== "people") {
        actionBar(player, "§7分值小人只在准备阶段的放人环节使用");
        return;
      }
      if (cellId === undefined) {
        actionBar(player, "§7手持小人:右键棋盘上的陆地格放置");
        return;
      }
      scheduleBlockClick(player, cellId, tick, "event");
      return;
    }
    // 优先级 2:手持「小船」物品 → 准备阶段放船(放船的唯一入口)
    if (heldItem === BOAT_ITEM_ID) {
      if (session.phase !== "setup" || session.setup.stage !== "boats") {
        actionBar(player, "§7「小船」物品只在准备阶段的放船环节使用");
        return;
      }
      if (cellId === undefined) {
        actionBar(player, "§7手持小船:右键棋盘上的合法海格放置");
        return;
      }
      scheduleBlockClick(player, cellId, tick, "event");
      return;
    }
    // 优先级 3:准备阶段点棋盘一律走放人/放船提示。
    // 修复"轮到我放船却放不下去":此前手持望远镜(或「下一步」)点海格会被当成
    // 视角切换/跳过,玩家手里只剩望远镜时永远放不了船;现在垫子上的点击不会误触。
    if (session.phase === "setup" && cellId !== undefined && !selection) {
      if (session.setup.stage === "people") {
        actionBar(player, "§7放小人:先选中物品栏里对应分值的「小人」,再右键陆地格");
      } else if (session.setup.stage === "boats") {
        actionBar(player, "§7放船:先选中物品栏里的「小船」,再右键合法海格");
      }
      return;
    }
    // 望远镜/手牌只在"右键空气"(itemUse)时切换/持牌;点方块一律当作棋盘交互
    void useWand;
    void useTileItem;
    if (cellId === undefined) return;
    // 手持带 on_use 的 Atlantis 物品且该格当前点了没意义时,把这次右键让给 itemUse
    // (例如「下一步」在生物阶段掷骰、手牌在出牌阶段持牌),避免 after 事件把物品动作吞掉。
    if (isAtlantisItem(heldItem) && !isBlockClickRelevant(room, player, cellId)) return;
    scheduleBlockClick(player, cellId, tick, "event");
  });

  // 点实体:小人/小船/生物(返回 true 表示这次点击已被交互逻辑消费)
  world.afterEvents.playerInteractWithEntity.subscribe((event) => {
    try {
      const player = event.player;
      const target = event.target;
      if (!target) return;
      const room = findRoom(player);
      if (!room) return;
      // 潜行+右键默认只使用物品;但移动阶段已选中单位时,
      // 下蹲点按实体 = 对实体脚下格子执行移动确认。
      if (safeSneaking(player)) {
        const session = room.session;
        const selection = room.selections.get(player.id);
        const moveConfirm =
          session.phase === "playing" &&
          !session.ended &&
          session.step === "move" &&
          (selection?.kind === "token" || selection?.kind === "boat");
        if (!moveConfirm) return;
      }
      if (
        isAtlantisItem(heldItemId(player)) &&
        !isEntityClickRelevant(room, player, target.id)
      ) {
        return;
      }
      consumeEntityClick(player, target, "event");
    } catch {
      // 忽略实体已失效等异常
    }
  });

  // 左键/轻点实体:右键交互被物品 on_use 吞掉时的备用通道
  // (棋子/船/生物都带 damage_sensor deals_damage=no,左键不会造成伤害)
  world.afterEvents.entityHitEntity.subscribe((event) => {
    try {
      const attacker = event.damagingEntity;
      const target = event.hitEntity;
      if (!attacker || !target) return;
      if (attacker.typeId !== "minecraft:player") return;
      consumeEntityClick(attacker as Player, target, "hit");
    } catch {
      // 忽略实体已失效等异常
    }
  });

  // 使用物品(右键空气/方块):
  //   「下一步」→ 跳过/随机沉没/掷骰
  //   「小船」  → 准备阶段放船提示
  //   分值小人 → 准备阶段放人提示
  //   望远镜   → 切换全局视角 / 潜行时上下文动作
  //   手牌     → 持牌/取消持牌
  // 重要:带 minecraft:on_use 的自定义物品会让右键方块/实体不再派发
  // playerInteractWithBlock / playerInteractWithEntity(实机 v1102 的根因),
  // 因此这里先做"万能兜底":把视线命中的实体/棋盘格当成点击处理。
  world.afterEvents.itemUse.subscribe((event) => {
    const player = event.source;
    const itemId = event.itemStack?.typeId ?? "";
    const room = findRoom(player);
    if (!room) return;
    const tick = system.currentTick;
    // 同 tick 已由方块/实体事件处理过这次右键 → 不再重复执行物品动作
    if (pendingBlockClicks.get(player.id)?.tick === tick) return;
    if (lastEntityClickTick.get(player.id) === tick) return;
    // 潜行+右键 = 强制只用物品(保留"潜行+右键望远镜=上下文动作/掷骰"的既有入口);
    // 但移动阶段已选中单位时,潜行右键优先当作"移动确认",避免 itemUse 先于交互事件
    // 派发时把这一步吞成物品动作。
    if (safeSneaking(player)) {
      if (tryCrouchMoveConfirm(player, room)) return;
      // 同时压掉同 tick 的方块事件,避免"物品动作 + 方块点击"各结算一次
      suppressBlockClickTicks.set(player.id, tick);
    } else if (tryViewClick(player, room)) {
      return;
    }
    if (itemId === STEP_ITEM_ID) {
      useStepItem(player);
      return;
    }
    if (itemId === BOAT_ITEM_ID) {
      useBoatItem(player);
      return;
    }
    const tokenValue = tokenValueFromItemId(itemId);
    if (tokenValue !== undefined) {
      if (room.session.phase === "setup" && room.session.setup.stage === "people") {
        actionBar(player, `§a手持分值 ${tokenValue} 的小人:右键棋盘陆地格放置`);
      } else {
        actionBar(player, "§7分值小人只在准备阶段的放人环节使用");
      }
      return;
    }
    if (itemId === ACTION_ITEM) {
      useWand(player, safeSneaking(player));
      return;
    }
    if (handTileFromItemId(itemId)) {
      useTileItem(player, itemId);
      return;
    }
    if (itemId.startsWith("bearcade:atlantis_tile_")) {
      actionBar(player, "§7防御牌会在你被生物伤害时自动弹出响应窗口");
    }
  });

  // 重生/维度变化:保持在房间里的自由状态,并补发望远镜
  world.afterEvents.playerSpawn.subscribe((event) => {
    const player = event.player;
    const room = findRoom(player);
    if (!room) return;
    const session = room.session;
    if (session.phase === "ended") return;
    const seat = session.players.find((p) => p.playerId === player.id)?.seat;
    if (seat !== undefined) {
      const pos = spawnAbsolute(seat);
      try {
        player.teleport(pos, { checkForBlocks: false, rotation: { x: 0, y: 180 } });
      } catch {
        // 忽略
      }
    }
    if (room.globalView.has(player.id)) {
      applyTableCamera(player, atlantisConfig);
      setMovementLocked(player, true);
    } else {
      clearPlayerCamera(player);
      // 移动 + 跳跃都解锁(跳跃已恢复;掉出场地由虚空救援兜底)
      setMovementLocked(player, false);
    }
    // 重生后重新保证饱食度满 + 两件锁定物品仍在(死亡掉落/被清背包的兜底)
    applySaturation(player);
    try {
      giveLockedItem(player, STEP_ITEM_ID, HOTBAR_STEP_SLOT);
      giveLockedItem(player, ACTION_ITEM_ID, HOTBAR_ACTION_SLOT);
    } catch {
      // 忽略
    }
    // 准备阶段重生:按 session 幂等补回当前环节的物品(放人 = 分值小人;放船 = 小船)
    if (seat !== undefined && session.phase === "setup") {
      if (session.setup.stage === "people") {
        syncSetupTokenItems(player, session, seat);
      } else if (session.setup.stage === "boats") {
        syncSetupBoatItems(player, session, seat);
      }
    }
  });

  world.beforeEvents.playerLeave.subscribe((event) => {
    try {
      const room = findRoom(event.player);
      if (!room) return;
      if (room.session.ended) return;
      const seatPlayer = room.session.players.find(
        (p) => p.playerId === event.player.id,
      );
      if (!seatPlayer) return;
      const roomId = room.roomId;
      const name = seatPlayer.name;
      // beforeEvents 处于受限上下文,消息延后到 system.run 再发
      system.run(() => {
        const current = getRoom(roomId);
        if (!current) return;
        roomAnnounce(
          current,
          `§7${name} 已离线,由随机代理接管;输入 /bearcade:atlantis_rejoin 可回到对局`,
        );
      });
    } catch {
      // 断线时 Player 对象可能已不可用,忽略
    }
  });

  // 10 tick(0.5 秒)检查一次:防御超时、离线代理(每 ~10 tick 走一步)、HUD 等
  system.runInterval(tickRooms, AGENT_STEP_INTERVAL_TICKS);

  // 房间维度内持续夜视:等待开局与对局期间都保持;离开维度后最多残留几秒
  system.runInterval(() => {
    for (let roomId = 1; roomId <= ROOM_COUNT; roomId++) {
      let players: Player[];
      try {
        players = roomDimension(roomId).getPlayers();
      } catch {
        continue;
      }
      for (const player of players) {
        try {
          player.addEffect("minecraft:night_vision", 60, {
            amplifier: 0,
            showParticles: false,
          });
        } catch {
          // 忽略单个玩家失败
        }
      }
    }
  }, 20);

  console.warn("[Bearcade atlantis] 玩法事件已注册");
}

/** 延迟 1 tick 处理方块点击(等实体点击事件取消,避免点到实体又误点脚下格子) */
function scheduleBlockClick(
  player: Player,
  cellId: number,
  tick: number,
  source: ClickSource,
): void {
  // 本次右键已经作为物品动作处理:不再执行方块事件(防止双重结算)
  if (suppressBlockClickTicks.get(player.id) === tick) return;
  const pending = pendingBlockClicks.get(player.id);
  if (pending && pending.tick === tick) return;
  pendingBlockClicks.set(player.id, { cellId, tick, source });
  system.runTimeout(() => {
    const current = pendingBlockClicks.get(player.id);
    if (!current || current.tick !== tick) return;
    pendingBlockClicks.delete(player.id);
    if (lastEntityClickTick.get(player.id) === tick) return;
    if (suppressBlockClickTicks.get(player.id) === tick) return;
    try {
      handleBlockClick(player, current.cellId);
    } catch (error) {
      console.warn("[Bearcade atlantis] 处理方块点击失败", error);
    }
    debugClick(player, `[click:block #${current.cellId}]`, current.source);
  }, 1);
}

/** 视线命中的方块对应的棋盘格(仅用于 itemUse 兜底;取不到返回 undefined) */
function viewBlockCellId(
  player: Player,
  maxDistance = CLICK_RAY_DISTANCE,
): number | undefined {
  try {
    const hit = player.getBlockFromViewDirection({
      maxDistance,
      includeLiquidBlocks: false,
      includePassableBlocks: false,
    });
    const loc = hit?.block?.location;
    if (!loc) return undefined;
    return blockToCellId(loc.x, loc.y, loc.z);
  } catch {
    return undefined;
  }
}

/** 处理一次实体点击(事件/射线共用);返回是否消费了这次点击 */
function consumeEntityClick(
  player: Player,
  target: Entity,
  source: ClickSource,
): boolean {
  const tick = system.currentTick;
  if (lastEntityClickTick.get(player.id) === tick) return false;
  const typeId = entityTypeId(target);
  let handled = false;
  try {
    handled = handleEntityClick(player, target.id);
  } catch (error) {
    console.warn("[Bearcade atlantis] 处理实体点击失败", error);
  }
  if (!handled) return false;
  lastEntityClickTick.set(player.id, tick);
  pendingBlockClicks.delete(player.id);
  debugClick(player, `[click:entity ${typeId}]`, source);
  return true;
}

/**
 * itemUse 万能兜底:视线先实体、后方块。
 * 只有当前状态下"点了有意义"的目标才消费这次右键;否则返回 false,
 * 让「下一步/望远镜/手牌」等物品动作照常执行。
 */
function tryViewClick(player: Player, room: RuntimeRoom): boolean {
  try {
    const hits = player.getEntitiesFromViewDirection({
      maxDistance: CLICK_RAY_DISTANCE,
      ignoreBlockCollision: true,
    });
    for (const hit of hits) {
      const target = hit.entity;
      if (!target) continue;
      if (!isEntityClickRelevant(room, player, target.id)) continue;
      if (consumeEntityClick(player, target, "ray")) return true;
    }
  } catch (error) {
    console.warn("[Bearcade atlantis] 实体视线兜底失败", error);
  }
  const cellId = viewBlockCellId(player);
  if (cellId === undefined) return false;
  if (!isBlockClickRelevant(room, player, cellId)) {
    // 这一格当前点了也没用:把这次右键让给物品动作,并压掉同 tick 的方块事件
    suppressBlockClickTicks.set(player.id, system.currentTick);
    return false;
  }
  scheduleBlockClick(player, cellId, system.currentTick, "ray");
  return true;
}

/** 视线命中的实体/方块对应的棋盘格(不校验目标是否合法) */
function viewClickCellId(player: Player, room: RuntimeRoom): number | undefined {
  const session = room.session;
  try {
    const hits = player.getEntitiesFromViewDirection({
      maxDistance: CLICK_RAY_DISTANCE,
      ignoreBlockCollision: true,
    });
    for (const hit of hits) {
      const entity = hit.entity;
      if (!entity) continue;
      const tokenId = findTokenIdByEntity(room, entity.id);
      if (tokenId !== undefined) {
        const token = session.tokens.find((t) => t.id === tokenId);
        return token ? tokenCellId(session, token) : undefined;
      }
      const boatId = findBoatIdByEntity(room, entity.id);
      if (boatId !== undefined) {
        return session.boats.find((b) => b.id === boatId)?.cellId;
      }
      const creatureId = findCreatureIdByEntity(room, entity.id);
      if (creatureId !== undefined) {
        return session.creatures.find((c) => c.id === creatureId)?.cellId;
      }
    }
  } catch {
    // 忽略射线异常
  }
  return viewBlockCellId(player);
}

/**
 * 潜行右键优先作为"移动确认":视线目标格是当前选中单位的合法落点时,
 * 登记方块点击(下蹲点按 = 移动);否则返回 false,让物品动作照常执行。
 */
function tryCrouchMoveConfirm(player: Player, room: RuntimeRoom): boolean {
  const session = room.session;
  if (
    session.phase !== "playing" ||
    session.ended ||
    session.step !== "move"
  ) {
    return false;
  }
  const selection = room.selections.get(player.id);
  if (!selection || (selection.kind !== "token" && selection.kind !== "boat")) {
    return false;
  }
  const cellId = viewClickCellId(player, room);
  if (cellId === undefined) return false;
  const valid =
    selection.kind === "token"
      ? tokenMoveOptions(session, selection.tokenId).some((o) => o.cellId === cellId)
      : boatMoveOptions(session, selection.boatId).some((o) => o.cellId === cellId);
  if (!valid) return false;
  scheduleBlockClick(player, cellId, system.currentTick, "ray");
  return true;
}

function entityTypeId(entity: Entity): string {
  try {
    return entity.typeId;
  } catch {
    return "unknown";
  }
}

/** 是否是本包自定义物品(都带 minecraft:on_use,itemUse 会稳定派发) */
function isAtlantisItem(itemId: string): boolean {
  return itemId.startsWith("bearcade:atlantis_");
}

/**
 * 点击调试:玩家有 op tag、房间调试开启(/bearcade:debug atlantis enable),
 * 或本局由 /bearcade:atlantis_clicktest 打开 debugClicks 时,
 * 用 actionbar 打印 [click:block #id] / [click:entity 类型](并写 console.warn)。
 */
function debugClick(player: Player, tag: string, source: ClickSource): void {
  const room = findRoom(player);
  if (!room) return;
  let enabled = room.debugClicks;
  if (!enabled) {
    try {
      enabled = getRuntimeRef?.().isDebug() === true;
    } catch {
      enabled = false;
    }
  }
  if (!enabled) {
    try {
      enabled = player.hasTag("op");
    } catch {
      enabled = false;
    }
  }
  if (!enabled) return;
  const text = `${tag} [${source}]`;
  actionBar(player, `§7${text}`);
  console.warn(`[Bearcade atlantis] ${safeName(player)} ${text}`);
}

/** 使用望远镜(同一 tick 只处理一次) */
function useWand(player: Player, sneaking: boolean): void {
  const tick = system.currentTick;
  if (lastWandUseTick.get(player.id) === tick) return;
  lastWandUseTick.set(player.id, tick);
  handleActionItemUse(player, sneaking);
}

/** 使用手牌物品(同一 tick 只处理一次) */
function useTileItem(player: Player, itemId: string): void {
  const tick = system.currentTick;
  if (lastTileUseTick.get(player.id) === tick) return;
  lastTileUseTick.set(player.id, tick);
  handleTileItemUse(player, itemId);
}

/** 使用「下一步 / 跳过」物品(同一 tick 只处理一次;点击兜底由 itemUse 订阅统一处理) */
function useStepItem(player: Player): void {
  const tick = system.currentTick;
  if (lastStepUseTick.get(player.id) === tick) return;
  lastStepUseTick.set(player.id, tick);
  handleStepItemUse(player);
}

/** 使用「小船」物品:准备阶段放船提示(实际放船靠点击兜底/方块事件) */
function useBoatItem(player: Player): void {
  const room = findRoom(player);
  if (!room) return;
  const session = room.session;
  if (session.phase !== "setup" || session.setup.stage !== "boats") {
    actionBar(player, "§7「小船」物品只在准备阶段的放船环节使用");
    return;
  }
  actionBar(player, "§7手持小船:右键棋盘上的合法海格放置");
}

function safeSneaking(player: Player): boolean {
  try {
    return player.isSneaking;
  } catch {
    return false;
  }
}

function findRoom(player: Player): RuntimeRoom | undefined {
  try {
    const match = /^bearcade:atlantis_(\d+)$/.exec(player.dimension.id);
    if (!match) return undefined;
    return getRoom(Number(match[1]));
  } catch {
    return undefined;
  }
}

/** 安全取房间在线玩家(维度未加载/已移除时不抛错) */
function roomPlayersSafe(roomId: number): Player[] {
  try {
    return roomDimension(roomId).getPlayers();
  } catch {
    return [];
  }
}

// ------------------------------------------------------------
// 中途退出回归(/bearcade:atlantis_rejoin)
// ------------------------------------------------------------

/**
 * 回归对局:把玩家送回自己仍在进行的房间与座位,解锁移动、清相机、发望远镜,
 * 并按 session 里的 hand/defense 数组补发手牌与防御牌物品。
 * Core 契约:重连时 initialSpawn 会先把玩家送回大厅并初始化数据(清空背包),
 * 本函数在那之后执行;玩家进房间维度后 Core 的 dimensionChange 会自动重新绑定。
 */
export function rejoinAtlantis(player: Player): boolean {
  const runtime = getRuntimeRef?.();
  let target: { room: RuntimeRoom; seat: number } | undefined;
  for (const room of rooms.values()) {
    const session = room.session;
    if (session.ended || session.phase === "ended") continue;
    if (session.phase !== "setup" && session.phase !== "playing") continue;
    const seat = session.players.find((p) => p.playerId === player.id)?.seat;
    if (seat === undefined) continue;
    // 运行时已结束/正在重置的房间不算"可回归"
    if (runtime) {
      try {
        if (runtime.getPhase(room.roomId) !== "running") continue;
      } catch {
        continue;
      }
    }
    target = { room, seat };
    break;
  }
  if (!target) {
    player.sendMessage("§c当前没有可回归的对局");
    return false;
  }
  const { room, seat } = target;
  const session = room.session;
  const me = session.players[seat];
  const dimensionId = `bearcade:atlantis_${room.roomId}`;
  let inRoom = false;
  try {
    inRoom = player.dimension.id === dimensionId;
  } catch {
    inRoom = false;
  }
  if (inRoom) {
    player.sendMessage("§7你已经在这一局里了");
    refreshHud(room);
    return true;
  }
  const pos = rejoinSpawn(room, seat);
  try {
    player.teleport(pos, {
      dimension: roomDimension(room.roomId),
      checkForBlocks: false,
      rotation: { x: 0, y: 180 },
    });
  } catch (error) {
    console.warn("[Bearcade atlantis] 回归对局传送失败", error);
    player.sendMessage("§c回归失败:传送被拒绝,请稍后再试");
    return false;
  }
  // 交互状态与视角复位(离线期间可能残留选择态/全局视角)
  room.globalView.delete(player.id);
  room.selections.delete(player.id);
  clearPlayerCamera(player);
  // 移动 + 跳跃都恢复(Core 重连会重置输入权限;跳跃已恢复,掉出场地由虚空救援兜底)
  setMovementLocked(player, false);
  // 重连同样补满饱食度,并补发「下一步」+ 望远镜两件锁定物品
  applySaturation(player);
  giveLockedItem(player, STEP_ITEM_ID, HOTBAR_STEP_SLOT);
  giveLockedItem(player, ACTION_ITEM_ID, HOTBAR_ACTION_SLOT);
  try {
    player.selectedSlotIndex = 0;
  } catch {
    // 忽略
  }
  // 按 session 补发手牌与防御牌(Core 重连已清空背包)
  for (const tile of me.hand) giveTileItem(player, tile);
  for (const tile of me.defense) giveTileItem(player, tile);
  // 准备阶段:按当前阶段补发对应物品(放人 = 分值小人;放船 = 未放的小船)
  if (session.phase === "setup" && session.setup.stage === "people") {
    clearSetupBoatItems(player);
    syncSetupTokenItems(player, session, seat);
  } else if (session.phase === "setup" && session.setup.stage === "boats") {
    clearSetupTokenItems(player);
    syncSetupBoatItems(player, session, seat);
  } else {
    // 正式对局中:清掉任何残留的放人/放船物品
    clearSetupTokenItems(player);
    clearSetupBoatItems(player);
  }
  refreshHud(room);
  roomAnnounce(room, `§a${me.name} 回到对局`);
  actionBar(player, rejoinHint(room, seat));
  // 若正等待他响应防御牌,重新打开响应窗口(离线时已由代理随机结算,不会走到这里)
  const pending = session.pendingDefense;
  if (pending && !pending.resolved && pending.seat === seat) {
    openDefenseForm(room, pending);
  }
  return true;
}

/** 回归落点:优先用自己的座位点,若被其他玩家占住则沿 x 错开(不超出准备平台) */
function rejoinSpawn(
  room: RuntimeRoom,
  seat: number,
): { x: number; y: number; z: number } {
  const base = spawnAbsolute(seat);
  const others = roomPlayersSafe(room.roomId);
  const minX = PREP_PLATFORM.x0 + 0.5;
  const maxX = PREP_PLATFORM.x1 - 0.5;
  for (const offset of [0, 1, -1, 2, -2, 3, -3]) {
    const x = Math.max(minX, Math.min(maxX, base.x + offset));
    const occupied = others.some((p) => {
      try {
        return Math.hypot(p.location.x - x, p.location.z - base.z) < 0.9;
      } catch {
        return false;
      }
    });
    if (!occupied) return { x, y: base.y, z: base.z };
  }
  return base;
}

/** 回归后立即在 actionbar 提示当前该做什么 */
function rejoinHint(room: RuntimeRoom, seat: number): string {
  const session = room.session;
  if (session.phase === "setup") {
    return session.setup.stage === "people"
      ? "§a准备阶段:手持物品栏里的小人,右键棋盘陆地格放置(物品名上的分值 = 小人分值)"
      : "§a准备阶段:手持物品栏里的「小船」,轮到你时右键合法海格放置";
  }
  if (session.ended || session.phase !== "playing") return "§7本局已结束";
  const current = session.order[session.turnPos % session.order.length];
  const prefix = `§7第 ${roundNumber(session)} 轮 · `;
  if (current !== seat) {
    return `${prefix}§7等待 §e${session.players[current]?.name ?? "?"}§7 行动…`;
  }
  switch (session.step) {
    case "hand":
      return "§a轮到你了(出牌):右键手牌物品持牌,再按提示点目标单位/目标格;右键「下一步」跳过出牌";
    case "move":
      return `§a轮到你了(移动):点击自己的小人/船选中,再点目标格(剩 ${session.movesLeft} 点);右键「下一步」结束移动`;
    case "sink":
      return "§a轮到你了(沉没):点击一块合法陆地格沉没;右键「下一步」= 随机沉一块并进入生物阶段";
    case "creature":
      return room.creatureRoll
        ? `§a轮到你了(生物):点击一只${creatureName(room.creatureRoll.kind)},每次点相邻海格移动一步(最多 3 步);按「下一步」= 结束生物行动`
        : "§a轮到你了(生物):右键「下一步」掷生物骰(每回合只能掷一次)";
    default:
      return "§7本回合已结束";
  }
}

// ------------------------------------------------------------
// 0.5 秒 tick:防御窗口 / 离线代理 / 回合计时 / HUD
// ------------------------------------------------------------

function tickRooms(): void {
  const tick = system.currentTick;
  for (const room of [...rooms.values()]) {
    const session = room.session;
    // 对局已结束:先把地图恢复成建图初始状态并清实体,再清掉本房间运行时状态,
    // 等待 Core 重置并送玩家回大厅(火山终局/所有小人离场/正常结束都会走到这里)。
    if (session.ended) {
      restoreInitialMapSafely(room);
      dropRoom(room.roomId);
      continue;
    }
    // 运行时已不在"运行中"(被 /bearcade:quit、人数不足、管理员中止等):立即恢复场地并清理
    let runtimePhase: string | undefined;
    try {
      runtimePhase = getRuntimeRef?.().getPhase(room.roomId);
    } catch {
      runtimePhase = undefined;
    }
    if (runtimePhase !== undefined && runtimePhase !== "running") {
      restoreInitialMapSafely(room);
      dropRoom(room.roomId);
      continue;
    }
    // 掉虚空救援:玩家从平台/桥上掉下去时传回准备平台出生点(跳跃已恢复的安全兜底)
    rescueFallenPlayers(room);
    // 注意:不再因"房间维度内 0 名玩家"清场。
    // 中途退出/全体掉线时对局必须保留(随机代理接管),玩家可用 /bearcade:atlantis_rejoin 回归。
    if (tick - room.lastHudTick >= 20) {
      room.lastHudTick = tick;
      refreshHud(room);
    }
    // 防御响应超时
    const pending = session.pendingDefense;
    if (pending && !pending.resolved) {
      if (tick >= pending.deadlineTick) handleDefenseTimeout(room);
      continue;
    }
    if (session.phase === "playing") {
      // 没有手牌时出牌阶段自动跳过(玩家在线/离线都适用)
      if (autoSkipEmptyHandStep(room)) continue;
      const players = roomPlayersSafe(room.roomId);
      const seat = session.order[session.turnPos % session.order.length];
      const playerId = session.players[seat]?.playerId;
      const online = players.some((p) => p.id === playerId);
      room.offlineTicks = online ? 0 : room.offlineTicks + 1;
      if (!online) {
        // 当前回合玩家离线:每 ~10 tick 让随机代理走一小步,玩家一旦回来立即停手
        if (tick >= room.nextAgentTick) {
          room.nextAgentTick = tick + AGENT_STEP_INTERVAL_TICKS;
          try {
            agentPlayStep(room);
          } catch (error) {
            console.warn("[Bearcade atlantis] 离线代理执行异常", error);
          }
        }
        // 代理接管期间不走"回合计时结束"兜底,避免把对局直接收掉
        continue;
      }
      room.nextAgentTick = 0;
      if (session.turnDeadline !== undefined && tick >= session.turnDeadline) {
        roomAnnounce(room, "§c回合计时结束,自动操作");
        autoPlayTurn(room);
        continue;
      }
    } else if (session.phase === "setup") {
      // 注意:放船阶段不是按 pos 轮转,必须用 setupCurrentSeat
      const seat = setupCurrentSeat(session);
      const playerId = session.players[seat]?.playerId;
      const online = roomPlayersSafe(room.roomId).some((p) => p.id === playerId);
      room.offlineTicks = online ? 0 : room.offlineTicks + 1;
      // 离线 3 秒(10 tick 轮询 × 6)自动放;在线但挂机 45 秒也自动放(避免准备阶段永久卡住)
      if ((!online && room.offlineTicks >= 6) || tick - room.setupTick > 45 * 20) {
        room.offlineTicks = 0;
        room.setupTick = tick;
        autoSetupStep(room);
      }
    }
  }
}

// ------------------------------------------------------------
// 地图恢复 / 掉虚空救援
// ------------------------------------------------------------

/** 恢复初始地图 + 清实体(维度不可用时只记录日志,不阻断重置流程) */
function restoreInitialMapSafely(room: RuntimeRoom): void {
  try {
    restoreInitialMap(room);
  } catch (error) {
    console.warn("[Bearcade atlantis] 恢复初始地图失败(继续清理房间)", error);
  }
}

/**
 * 掉虚空救援:房间维度内玩家 y < FLOOR_Y - 2 时传回准备平台出生点并提示。
 * 跳跃恢复后由准备平台/桥的 2 格护栏防掉出,这里是最后兜底。
 */
function rescueFallenPlayers(room: RuntimeRoom): void {
  const session = room.session;
  if (session.phase === "ended") return;
  const fallLimit = FLOOR_Y - 2;
  for (const player of roomPlayersSafe(room.roomId)) {
    let y: number;
    try {
      y = player.location.y;
    } catch {
      continue;
    }
    if (y >= fallLimit) continue;
    const seat = session.players.find((p) => p.playerId === player.id)?.seat;
    if (seat === undefined) continue;
    const pos = spawnAbsolute(seat);
    try {
      player.teleport(pos, { checkForBlocks: false, rotation: { x: 0, y: 180 } });
      actionBar(player, "§c你掉出了场地,已传回准备平台(跳跃已恢复,注意 2 格护栏)");
    } catch (error) {
      console.warn("[Bearcade atlantis] 虚空救援传送失败", error);
    }
  }
}

// ------------------------------------------------------------
// 运行时配置界面(/bearcade:config atlantis)
// ------------------------------------------------------------

function openAtlantisConfigForm(player: Player): void {
  const cfg = atlantisConfig;
  const body =
    `回合限时:${cfg.turnSeconds} 秒\n防御窗口:${cfg.defenseSeconds} 秒\n` +
    `火山数量:${cfg.volcanoCount}\n` +
    `准备区:(${cfg.prepSpawn.x}, ${cfg.prepSpawn.y}, ${cfg.prepSpawn.z})\n` +
    `全局视角机位:(${cfg.cameraLocation.x.toFixed(1)}, ${cfg.cameraLocation.y.toFixed(
      1,
    )}, ${cfg.cameraLocation.z.toFixed(1)})`;
  const form = new ActionFormData()
    .title("逃离亚特兰蒂斯 · 运行时配置")
    .body(body);
  form.button("回合限时 +30 秒");
  form.button("回合限时 -30 秒");
  form.button("防御窗口 +5 秒");
  form.button("防御窗口 -5 秒");
  form.button("火山数量切换(1/2)");
  form.button("准备区 = 你当前位置");
  form.button("全局视角机位 = 你当前位置(看向棋盘中心)");
  form.button("恢复默认");
  form
    .show(player)
    .then((res) => {
      if (res.canceled || res.selection === undefined) return;
      const next: AtlantisConfig = {
        ...cfg,
        prepSpawn: { ...cfg.prepSpawn },
        cameraLocation: { ...cfg.cameraLocation },
        cameraTarget: { ...cfg.cameraTarget },
      };
      switch (res.selection) {
        case 0:
          next.turnSeconds = Math.min(300, cfg.turnSeconds + 30);
          break;
        case 1:
          next.turnSeconds = Math.max(30, cfg.turnSeconds - 30);
          break;
        case 2:
          next.defenseSeconds = Math.min(60, cfg.defenseSeconds + 5);
          break;
        case 3:
          next.defenseSeconds = Math.max(5, cfg.defenseSeconds - 5);
          break;
        case 4:
          next.volcanoCount = cfg.volcanoCount >= 2 ? 1 : 2;
          break;
        case 5: {
          const loc = player.location;
          next.prepSpawn = { x: Math.floor(loc.x), y: Math.floor(loc.y), z: Math.floor(loc.z) };
          const runtime = getRuntimeRef?.();
          if (runtime) runtime.config.prepSpawn = next.prepSpawn;
          break;
        }
        case 6: {
          next.cameraLocation = { x: player.location.x, y: player.location.y, z: player.location.z };
          next.cameraTarget = { x: -0.5, y: FLOOR_Y + 1, z: 0 };
          break;
        }
        case 7:
          Object.assign(next, ATLANTIS_CONFIG_DEFAULTS);
          next.prepSpawn = { ...ATLANTIS_CONFIG_DEFAULTS.prepSpawn };
          next.cameraLocation = { ...ATLANTIS_CONFIG_DEFAULTS.cameraLocation };
          next.cameraTarget = { ...ATLANTIS_CONFIG_DEFAULTS.cameraTarget };
          break;
        default:
          return;
      }
      saveAtlantisConfig(next);
      player.sendMessage("§a配置已保存(准备区/视角对下一次开局生效,可继续调整)");
      if (res.selection === 6) {
        applyTableCamera(player, next);
      }
    })
    .catch(() => undefined);
}

// ------------------------------------------------------------
// 调试自检命令(/bearcade:atlantis_diag)
// ------------------------------------------------------------

export function printDiag(player: Player): void {
  const room = findRoom(player);
  if (!room) {
    player.sendMessage("§c你不在逃离亚特兰蒂斯的房间维度里");
    return;
  }
  const s = room.session;
  const counts = { land: 0, sea: 0, boat: 0, safe: 0, limbo: 0, removed: 0 };
  for (const t of s.tokens) counts[t.loc.kind] += 1;
  const lines = [
    "§6=== 逃离亚特兰蒂斯 自检 ===",
    `§7房间:${room.roomId} · 阶段:${s.phase} · 准备:${s.setup.stage}/${s.setup.pos} · 船序:${s.setup.boatSeats.join(",")} · 剩船 ${s.setup.boatsLeft}`,
    `§7回合:seat ${s.order[s.turnPos % s.order.length]} · 步骤 ${s.step} · 剩余移动 ${s.movesLeft}`,
    `§7小人:陆 ${counts.land} / 海 ${counts.sea} / 船 ${counts.boat} / 安全岛 ${counts.safe} / 未放 ${counts.limbo} / 淘汰 ${counts.removed}`,
    `§7船:${s.boats.length} · 生物:海龙 ${s.creatures.filter((c) => c.kind === "dragon").length} / 鲨鱼 ${
      s.creatures.filter((c) => c.kind === "shark").length
    } / 鲸鱼 ${s.creatures.filter((c) => c.kind === "whale").length} · 备用 ${JSON.stringify(s.reserve)}`,
    `§7沉没:${s.board.filter((c) => c.sunken).length}/40 · 实体:小人 ${room.tokenEntityByToken.size} / 船 ${
      room.boatEntityByBoat.size
    } / 生物 ${room.creatureEntityByCreature.size}`,
    `§7手牌:${s.players.map((p) => `${p.name}:${p.hand.length}+${p.defense.length}`).join(" · ")}`,
    `§7选中:${[...room.selections.entries()].map(([id, sel]) => `${id.slice(0, 6)}:${sel.kind}`).join(" · ") || "无"}`,
    `§7全局视角:${room.globalView.size} 人 · 生物骰:${
      room.creatureRoll ? room.creatureRoll.kind : "未掷"
    } · 防御:${s.pendingDefense ? `seat ${s.pendingDefense.seat} 待响应` : "无"}`,
  ];
  for (const line of lines) player.sendMessage(line);
}

// ------------------------------------------------------------
// 点击射线自检(/bearcade:atlantis_clicktest)
// ------------------------------------------------------------

/**
 * 管理员点击自检:用与 itemUse 兜底完全相同的两条射线各测一次并报告命中,
 * 同时打开本局 debugClicks,之后每次方块/实体点击都会在 actionbar 打印 [click:...]。
 */
export function clickTest(player: Player): void {
  const room = findRoom(player);
  if (!room) {
    player.sendMessage("§c你不在逃离亚特兰蒂斯的房间维度里");
    return;
  }
  room.debugClicks = true;
  actionBar(player, "§6点击测试:面向 6 格内的棋子/棋盘格(已开启本局 [click:...] 调试)");
  player.sendMessage("§6=== 逃离亚特兰蒂斯 · 点击射线测试 ===");
  player.sendMessage("§7距离 6 格:先实体射线、后方块射线;本命令只报告命中,不执行点击。");

  const entityHits: string[] = [];
  try {
    const hits = player.getEntitiesFromViewDirection({
      maxDistance: CLICK_RAY_DISTANCE,
      ignoreBlockCollision: true,
    });
    for (const hit of hits.slice(0, 8)) {
      const entity = hit.entity;
      if (!entity) continue;
      const typeId = entityTypeId(entity);
      const tokenId = findTokenIdByEntity(room, entity.id);
      const boatId = findBoatIdByEntity(room, entity.id);
      const creatureId = findCreatureIdByEntity(room, entity.id);
      const role =
        tokenId !== undefined
          ? `小人#${tokenId + 1}`
          : boatId !== undefined
            ? `小船#${boatId + 1}`
            : creatureId !== undefined
              ? `生物#${creatureId + 1}`
              : "非本局实体";
      const relevant = isEntityClickRelevant(room, player, entity.id);
      entityHits.push(
        `§f${typeId}§7(${role}, ${hit.distance.toFixed(1)} 格, ${
          relevant ? "§a可点§7" : "§c不消费§7"
        })`,
      );
    }
    player.sendMessage(
      entityHits.length > 0
        ? `§a实体射线:命中 ${entityHits.length} 个 → ${entityHits.join(" · ")}`
        : "§7实体射线:未命中(检查是否面向棋子、距离是否 ≤6 格、实体碰撞箱是否已加载)",
    );
  } catch (error) {
    player.sendMessage(`§c实体射线失败:${error}`);
  }

  let blockCellId: number | undefined;
  try {
    const hit = player.getBlockFromViewDirection({
      maxDistance: CLICK_RAY_DISTANCE,
      includeLiquidBlocks: false,
      includePassableBlocks: false,
    });
    if (!hit) {
      player.sendMessage("§7方块射线:未命中");
    } else {
      const loc = hit.block.location;
      blockCellId = blockToCellId(loc.x, loc.y, loc.z);
      const relevant =
        blockCellId !== undefined && isBlockClickRelevant(room, player, blockCellId);
      player.sendMessage(
        `§a方块射线:§f${hit.block.typeId}§7 @(${loc.x}, ${loc.y}, ${loc.z}) → ` +
          (blockCellId === undefined
            ? "§c不在棋盘格范围"
            : `§a棋盘格 #${blockCellId}§7(${
                relevant ? "§a可点§7" : "§c不消费(会走物品动作)§7"
              })`),
      );
    }
  } catch (error) {
    player.sendMessage(`§c方块射线失败:${error}`);
  }

  const summary = `§6点击测试:实体 ${entityHits.length} 个 · 方块 ${
    blockCellId === undefined ? "无" : `#${blockCellId}`
  } · 本局点击调试已开启`;
  actionBar(player, summary);
  player.sendMessage(summary);
}

// 供 ui 使用(避免循环导入导出告警)
export { openDefenseForm };
