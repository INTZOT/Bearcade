// ============================================================
// 数战数决玩法总控:
// - 准备区:发放「模式投票」物品,玩家投票选择本局模式(数字炸弹/数字拔河/数字定值);
// - 开局:按票数最多的模式启动对应玩法;
// - 事件路由:全场免伤、道具 U(右键/长按)与 D(击打)、观战望远镜切换、离场清理;
// - 结算:各模式负责胜负与排名,重置时统一清理。
// ============================================================
import {
  EntityComponentTypes,
  EntityDamageCause,
  GameMode,
  ItemLockMode,
  system,
  world,
  type EntityInventoryComponent,
  type Player,
} from "@minecraft/server";
import { CustomForm } from "@minecraft/server-ui";
import type { MinigameHooks } from "../../shared/minigame-core/types";
import type { MinigameRuntime } from "../../shared/minigame-core/runtime";
import { stripSectionCodes } from "../../shared/minigame-core/text";
import { clearAllPlayerItems } from "../../shared/minigame-core/playerItems";
import {
  MODE_IDS,
  MODE_NAMES,
  MODE_RULES,
  MODE_TAGLINES,
  type ModeId,
} from "./config";
import {
  buildModeVoteItem,
  clearVoteItems,
  heldNumItemDef,
  itemDefFromTypeId,
  VOTE_ITEM_TYPE,
} from "./items";
import { fallY } from "./arena";
import { clearActionBar, clearHud, renderPrepHud } from "./hud";
import { setMovementLocked, unlockRoomMovement } from "./control";
import { removeOverheadTag } from "./shapes";
import {
  bombHitUse,
  bombSelfUse,
  bombSpectateCycle,
  getBombSession,
  hasBombSession,
  startBombSession,
  stopBombSession,
  tickBombSessions,
} from "./mode-bomb";
import {
  hasRaceSession,
  raceEnforceCardLimit,
  raceHandleHit,
  raceHandleSelfUse,
  startRaceSession,
  stopRaceSession,
  tickRaceSessions,
} from "./mode-race";
import {
  getNumberClashConfig,
  openNumberClashConfig,
} from "./numclash-config";

const SPYGLASS = "minecraft:spyglass";

let runtimeRef: MinigameRuntime | undefined;

/** 房间当前运行的模式(仅 running 期间存在) */
const roomModes = new Map<number, ModeId>();
/** 准备区投票:roomId -> (playerId -> mode) */
const roomVotes = new Map<number, Map<string, ModeId>>();

function getRuntime(): MinigameRuntime {
  if (!runtimeRef) throw new Error("numclash runtime not ready");
  return runtimeRef;
}

/**
 * D 道具统一入口:攻击者主手持有数战数决道具时对其目标使用。
 * 返回是否真的结算了道具效果。
 */
function applyItemHit(
  runtime: MinigameRuntime,
  attacker: Player,
  victim: Player,
): boolean {
  const roomId = runtime.roomIdFromDimension(victim.dimension.id);
  if (roomId === undefined) return false;
  if (attacker.dimension.id !== victim.dimension.id) return false;
  const def = heldNumItemDef(attacker);
  if (!def) return false;
  const mode = roomModes.get(roomId);
  if (mode === "bomb") {
    bombHitUse(runtime, roomId, attacker, victim, def);
    return true;
  }
  if (mode === "tug" || mode === "exact") {
    raceHandleHit(runtime, roomId, attacker, victim, def);
    return true;
  }
  return false;
}

/** 同一 tick 内 entityHitEntity 与 entityHurt 可能同时上报同一次攻击,去重用 */
const recentHits = new Map<string, number>();

function hitKey(attackerId: string, victimId: string): string {
  return `${attackerId}:${victimId}`;
}

function isDuplicateHit(key: string): boolean {
  const last = recentHits.get(key);
  return last !== undefined && system.currentTick - last <= 1;
}

function recordHit(key: string): void {
  recentHits.set(key, system.currentTick);
  if (recentHits.size <= 200) return;
  const now = system.currentTick;
  for (const [otherKey, tick] of recentHits) {
    if (now - tick > 40) recentHits.delete(otherKey);
  }
}

// ===================== 准备区投票 =====================

function votesOf(roomId: number): Map<string, ModeId> {
  let votes = roomVotes.get(roomId);
  if (!votes) {
    votes = new Map();
    roomVotes.set(roomId, votes);
  }
  return votes;
}

function voteCounts(
  roomId: number,
  presentIds: Set<string>,
): Record<ModeId, number> {
  const counts: Record<ModeId, number> = { bomb: 0, tug: 0, exact: 0 };
  for (const [playerId, mode] of votesOf(roomId)) {
    if (!presentIds.has(playerId)) continue;
    counts[mode] += 1;
  }
  return counts;
}

function decideMode(roomId: number, players: Player[]): ModeId {
  const cfg = getNumberClashConfig();
  const counts = voteCounts(roomId, new Set(players.map((p) => p.id)));
  const max = Math.max(...MODE_IDS.map((mode) => counts[mode]));
  if (max <= 0) return cfg.defaultMode;
  const tied = MODE_IDS.filter((mode) => counts[mode] === max);
  if (tied.includes(cfg.defaultMode)) return cfg.defaultMode;
  return tied[0];
}

function prepHudForRoom(roomId: number): void {
  const runtime = getRuntime();
  const players = runtime.roomPlayers(roomId);
  const presentIds = new Set(players.map((p) => p.id));
  const counts = voteCounts(roomId, presentIds);
  for (const player of players) {
    if (!player) continue;
    renderPrepHud(player, counts, players.length);
  }
}

function hasVoteItem(player: Player): boolean {
  try {
    const inventory = player.getComponent(
      EntityComponentTypes.Inventory,
    ) as EntityInventoryComponent | undefined;
    const container = inventory?.container;
    if (!container) return false;
    for (let slot = 0; slot < container.size; slot++) {
      if (container.getItem(slot)?.typeId === VOTE_ITEM_TYPE) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function ensureVoteItem(player: Player): void {
  if (hasVoteItem(player)) return;
  try {
    const inventory = player.getComponent(
      EntityComponentTypes.Inventory,
    ) as EntityInventoryComponent | undefined;
    inventory?.container?.addItem(buildModeVoteItem(ItemLockMode.slot));
  } catch (error) {
    console.warn("[Bearcade numclash] 发放模式投票物品失败", error);
  }
}

function openModeVoteForm(roomId: number, player: Player): void {
  const runtime = getRuntime();
  if (runtime.getPhase(roomId) === "running") return;
  const current = votesOf(roomId).get(player.id);
  const form = new CustomForm(player, "数战数决 · 模式投票");
  form.label("选择本局模式;票数最多的模式开局,平票时采用默认模式。");
  form.spacer();
  for (const mode of MODE_IDS) {
    // 注意:DDUI 按钮文本不解析 § 颜色码,这里一律使用纯文本
    const mark = current === mode ? "(已投) " : "";
    form.button(`${mark}${MODE_NAMES[mode]} · ${MODE_TAGLINES[mode]}`, () => {
      votesOf(roomId).set(player.id, mode);
      form.close();
      try {
        player.sendMessage(
          `§a你投票给 §e${MODE_NAMES[mode]}§a。§7规则:${MODE_RULES[mode]}`,
        );
      } catch {
        // 忽略
      }
      prepHudForRoom(roomId);
    });
  }
  form.spacer();
  form.label("开赛后不能再投票");
  form.show().catch((error) => console.warn("[Bearcade numclash] 投票表单失败", error));
}

// ===================== 开局/结算钩子 =====================

function startMode(roomId: number, mode: ModeId, players: Player[]): void {
  const runtime = getRuntime();
  roomModes.set(roomId, mode);
  for (const player of players) clearVoteItems(player);
  const votes = voteCounts(roomId, new Set(players.map((p) => p.id)));
  const voteText = MODE_IDS.map(
    (item) => `§7${MODE_NAMES[item]} §f${votes[item]}`,
  ).join(" §8/ ");
  runtime.announce(
    roomId,
    `§6本局模式:§e${MODE_NAMES[mode]}§r §8(${voteText}§8)`,
  );
  if (mode === "bomb") {
    startBombSession(runtime, roomId, players);
  } else {
    startRaceSession(runtime, roomId, players, mode === "tug" ? "tug" : "exact");
  }
}

export function makeNumClashHooks(
  getRuntimeFn: () => MinigameRuntime,
): MinigameHooks {
  return {
    onGameStart(roomId, players) {
      const runtime = getRuntimeFn();
      runtimeRef = runtime;
      const mode = decideMode(roomId, players);
      startMode(roomId, mode, players);
    },
    onBeforeReset(roomId) {
      const runtime = getRuntimeFn();
      // 兜底解除开局倒计时的移动锁定,避免玩家被冻结着回大厅
      unlockRoomMovement(runtime, roomId);
      const mode = roomModes.get(roomId);
      if (mode === "bomb") stopBombSession(runtime, roomId);
      else if (mode === "tug" || mode === "exact") stopRaceSession(runtime, roomId);
      roomModes.delete(roomId);
      roomVotes.delete(roomId);
      for (const player of runtime.roomPlayers(roomId)) {
        if (!player) continue;
        removeOverheadTag(player.id);
        clearHud(player);
        clearActionBar(player);
        clearVoteItems(player);
        try {
          player.camera.clear();
        } catch {
          // 忽略
        }
        try {
          player.setGameMode(GameMode.Adventure);
          player.nameTag = player.name;
          player.chatNamePrefix = undefined;
          player.chatNameSuffix = undefined;
        } catch {
          // 忽略
        }
        try {
          clearAllPlayerItems(player);
        } catch {
          // 忽略
        }
      }
    },
    openConfig(player) {
      openNumberClashConfig(player, getRuntimeFn());
    },
  };
}

// ===================== 事件装配 =====================

export function initNumClash(getRuntimeFn: () => MinigameRuntime): void {
  runtimeRef = getRuntimeFn();
  const runtime = getRuntimeFn();
  let prepCounter = 0;

  // 全场免伤 + 近战攻击兜底检测:伤害取消后,把"手持道具击打"转成道具效果。
  // before 事件处于受限上下文:延迟到 system.run 再读主手/结算。
  world.beforeEvents.entityHurt.subscribe((event) => {
    const victim = event.hurtEntity;
    if (!victim || victim.typeId !== "minecraft:player") return;
    const roomId = runtime.roomIdFromDimension(victim.dimension.id);
    if (roomId === undefined) return;
    event.cancel = true;
    if (event.damageSource?.cause !== EntityDamageCause.entityAttack) return;
    const attacker = event.damageSource.damagingEntity;
    if (!attacker || attacker.typeId !== "minecraft:player") return;
    if (attacker.id === victim.id) return;
    const attackerId = attacker.id;
    const victimId = victim.id;
    const key = hitKey(attackerId, victimId);
    system.run(() => {
      try {
        if (isDuplicateHit(key)) return;
        recordHit(key);
        const players = world.getAllPlayers();
        const atk = players.find((p) => p.id === attackerId);
        const vic = players.find((p) => p.id === victimId);
        if (!atk || !vic) return;
        if (runtime.roomIdFromDimension(vic.dimension.id) !== roomId) return;
        applyItemHit(runtime, atk, vic);
      } catch (error) {
        console.warn("[Bearcade numclash] 击打道具结算异常", error);
      }
    });
  });

  // D 道具主入口(与上面的兜底按 tick 去重)
  world.afterEvents.entityHitEntity.subscribe((event) => {
    try {
      const attacker = event.damagingEntity;
      const victim = event.hitEntity;
      if (attacker.typeId !== "minecraft:player") return;
      if (victim.typeId !== "minecraft:player") return;
      const roomId = runtime.roomIdFromDimension(victim.dimension.id);
      if (roomId === undefined) return;
      if (attacker.dimension.id !== victim.dimension.id) return;
      const key = hitKey(attacker.id, victim.id);
      if (isDuplicateHit(key)) return;
      recordHit(key);
      applyItemHit(runtime, attacker as Player, victim as Player);
    } catch (error) {
      console.warn("[Bearcade numclash] entityHitEntity 处理异常", error);
    }
  });

  // U 使用道具 / 模式投票 / 观战望远镜切换
  world.afterEvents.itemUse.subscribe((event) => {
    try {
      const player = event.source;
      const roomId = runtime.roomIdFromDimension(player.dimension.id);
      if (roomId === undefined) return;
      const typeId = event.itemStack.typeId;
      if (typeId === VOTE_ITEM_TYPE) {
        openModeVoteForm(roomId, player);
        return;
      }
      if (typeId === SPYGLASS) {
        bombSpectateCycle(runtime, roomId, player);
        return;
      }
      const def = itemDefFromTypeId(typeId);
      if (!def) return;
      const mode = roomModes.get(roomId);
      if (mode === "bomb") {
        bombSelfUse(runtime, roomId, player, def);
      } else if (mode === "tug" || mode === "exact") {
        raceHandleSelfUse(runtime, roomId, player, def);
      }
    } catch (error) {
      console.warn("[Bearcade numclash] itemUse 处理异常", error);
    }
  });

  // 拾取运算卡:竞速模式立即检查"最多持有 N 张"的限制
  try {
    world.afterEvents.entityItemPickup.subscribe((event) => {
      try {
        const entity = event.entity;
        if (entity.typeId !== "minecraft:player") return;
        const player = entity as Player;
        const roomId = runtime.roomIdFromDimension(player.dimension.id);
        if (roomId === undefined) return;
        const mode = roomModes.get(roomId);
        if (mode !== "tug" && mode !== "exact") return;
        raceEnforceCardLimit(roomId, player);
      } catch (error) {
        console.warn("[Bearcade numclash] 拾取运算卡处理异常", error);
      }
    });
  } catch (error) {
    // 个别版本没有该事件时降级为 tick 里的 0.5s 兜底检查
    console.warn(
      "[Bearcade numclash] entityItemPickup 事件不可用,运算卡上限改由 tick 兜底",
      error,
    );
  }

  // 进入/离开房间维度:准备区发投票物品、清 HUD 与浮空字、清观战相机
  world.afterEvents.playerDimensionChange.subscribe((event) => {
    try {
      const player = event.player;
      const toRoom = runtime.roomIdFromDimension(event.toDimension.id);
      const fromRoom = runtime.roomIdFromDimension(event.fromDimension.id);
      if (fromRoom !== undefined) {
        removeOverheadTag(player.id);
        clearHud(player);
        clearActionBar(player);
        // 离开房间时解除开局倒计时的移动锁定(断线/回大厅/被强制传送兜底)
        setMovementLocked(player, false);
        try {
          player.camera.clear();
        } catch {
          // 忽略
        }
        roomVotes.get(fromRoom)?.delete(player.id);
        if (toRoom === undefined) {
          try {
            player.setGameMode(GameMode.Adventure);
            player.nameTag = player.name;
            player.chatNamePrefix = undefined;
            player.chatNameSuffix = undefined;
          } catch {
            // 忽略
          }
        }
      }
      if (toRoom !== undefined && runtime.getPhase(toRoom) !== "running") {
        ensureVoteItem(player);
        prepHudForRoom(toRoom);
      }
    } catch (error) {
      console.warn("[Bearcade numclash] 维度切换处理异常", error);
    }
  });

  // 主循环(2 tick):各模式玩法推进 + 准备区维护 + 掉出场地兜底
  system.runInterval(() => {
    try {
      tickBombSessions(runtime);
      tickRaceSessions(runtime);
    } catch (error) {
      console.warn("[Bearcade numclash] 玩法 tick 异常", error);
    }
    prepCounter++;
    if (prepCounter % 10 !== 0) return;
    for (let roomId = 1; roomId <= runtime.config.roomCount; roomId++) {
      try {
        const phase = runtime.getPhase(roomId);
        const players = runtime.roomPlayers(roomId);
        if (phase === "running") {
          // 运行中人数归零:强制收尾(runtime 的 endGameWhenBelowMin 已关闭)
          if (players.length === 0) {
            runtime.endGame(roomId, "玩家全部离开");
          }
          continue;
        }
        // 准备区:确保投票物品 + 刷新投票 HUD
        for (const player of players) {
          if (!player) continue;
          ensureVoteItem(player);
          if (player.location.y < fallY(getNumberClashConfig()) - 10) {
            try {
              runtime.teleportPlayer(
                roomId,
                player,
                getNumberClashConfig().prepSpawn,
              );
            } catch {
              // 忽略
            }
          }
        }
        if (players.length > 0) prepHudForRoom(roomId);
      } catch (error) {
        console.warn(`[Bearcade numclash] 房间 ${roomId} 维护异常`, error);
      }
    }
  }, 2);

  // 调试日志(每 10 秒)
  system.runInterval(() => {
    if (!runtime.isDebug()) return;
    for (let roomId = 1; roomId <= runtime.config.roomCount; roomId++) {
      const bomb = getBombSession(roomId);
      if (!bomb) continue;
      runtime.dbg(
        `room=${roomId} bomb round=${bomb.round} phase=${bomb.phase} alive=${bomb.alive.size} bombs=${bomb.bombs.join(",")}`,
      );
    }
  }, 200);
}

// 供调试/扩展使用
export function isRoomPlaying(roomId: number): boolean {
  return hasBombSession(roomId) || hasRaceSession(roomId);
}

export function runningMode(roomId: number): ModeId | undefined {
  return roomModes.get(roomId);
}

export function playerName(player: Player): string {
  return stripSectionCodes(player.name);
}
