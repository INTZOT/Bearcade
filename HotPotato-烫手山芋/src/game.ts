// ============================================================
// 烫手山芋(HotPotato)玩法实现
// - 随机一人持有烫手山芋(快捷栏 9 格锁定马铃薯)
// - 持有者左键击打 4.5 格内其他存活玩家即可传递(有冷却)
// - 引信归零时持有者被炸飞淘汰,剩余玩家重抽持有者
// - 最后存活者获胜
// - 玩法仅修改玩家状态,不修改地图方块;场地由 border 围住
// ============================================================
import {
  EntityComponentTypes,
  GameMode,
  ItemLockMode,
  ItemStack,
  Player,
  TextPrimitive,
  system,
  world,
} from "@minecraft/server";
import type { MinigameHooks } from "../../shared/minigame-core/types";
import type { MinigameRuntime } from "../../shared/minigame-core/runtime";
import {
  clearHudTitle,
  hudMessage,
  setHudTitle,
} from "../../shared/minigame-core/scoreboardHud";
import { stripSectionCodes } from "../../shared/minigame-core/text";
import { getHotPotatoConfig, openHotPotatoConfig } from "./hotpotato-config";
import {
  POTATO_HOTBAR_SLOTS,
  POTATO_ITEM,
  ROOM_COUNT,
  START_POSITIONS,
} from "./config";

const SATURATION_EFFECT = "minecraft:saturation";
const RESISTANCE_EFFECT = "minecraft:resistance";
const SPEED_EFFECT = "minecraft:speed";
// Script API 的效果等级从 0 开始:2 = 速度 III,1 = 速度 II。
const CHASER_SPEED = 2;
const RUNNER_SPEED = 1;
const EFFECT_REFRESH_TICKS = 20;
const HUD_UPDATE_TICKS = 10;
const ACTIONBAR_UPDATE_TICKS = 20;
const GAME_TICK_TICKS = 5;

const EXPLOSION_MESSAGES: ((name: string) => string)[] = [
  (name) => `${name} 被烫飞了`,
  (name) => `${name} 被高温的土豆烤熟了`,
  (name) => `${name} 爆炸了`,
  (name) => `${name} 被烫得原地升天`,
  (name) => `${name} 没拿稳，土豆在手心里炸了`,
  (name) => `${name} 抱着土豆一起飞走了`,
  (name) => `${name} 变成了香喷喷的烤土豆`,
  (name) => `${name} 被山芋的热情融化了`,
  (name) => `${name} 再也没能把土豆传出去`,
];

interface HotPotatoSession {
  roomId: number;
  alive: Set<string>;
  names: Map<string, string>;
  holderId?: string;
  round: number;
  fuseEndTick: number;
  nextPassTick: number;
  ended: boolean;
  markers: Map<string, TextPrimitive>;
  originalNameTags: Map<string, string>;
  lastHudTick: number;
  lastActionbarTick: number;
  lastExplosionMessage: number;
}

const sessions = new Map<number, HotPotatoSession>();
const speedEffectWarnings = new Set<string>();
let getRuntimeRef: (() => MinigameRuntime) | undefined;
let initialized = false;

// ============================================================
// 基础工具
// ============================================================

function safeRoomPlayers(roomId: number): Player[] {
  try {
    return getRuntimeRef?.()?.roomPlayers(roomId) ?? [];
  } catch {
    return [];
  }
}

function roomIdFromDimension(dimensionId: string): number | undefined {
  const match = /^bearcade:hotpotato_(\d+)$/.exec(dimensionId);
  if (!match) return undefined;
  const roomId = Number(match[1]);
  return roomId >= 1 && roomId <= ROOM_COUNT ? roomId : undefined;
}

function displayName(player: Player): string {
  try {
    return stripSectionCodes(player.name);
  } catch {
    return "玩家";
  }
}

function findPlayerInRoom(roomId: number, playerId: string): Player | undefined {
  return safeRoomPlayers(roomId).find((player) => player.id === playerId);
}

function playerInventory(player: Player) {
  try {
    return player.getComponent(EntityComponentTypes.Inventory)?.container;
  } catch {
    return undefined;
  }
}

function clearInventory(player: Player): void {
  const container = playerInventory(player);
  if (!container) return;
  for (let slot = 0; slot < container.size; slot++) {
    try {
      container.setItem(slot, undefined);
    } catch {
      // 忽略单槽失败
    }
  }
}

function clearPotatoes(player: Player): void {
  const container = playerInventory(player);
  if (!container) return;
  for (let slot = 0; slot < container.size; slot++) {
    try {
      if (container.getItem(slot)?.typeId === POTATO_ITEM) {
        container.setItem(slot, undefined);
      }
    } catch {
      // 忽略单槽失败
    }
  }
}

/** 持有者快捷栏 9 格放满锁定马铃薯 */
function givePotatoes(player: Player): void {
  const container = playerInventory(player);
  if (!container) return;
  clearPotatoes(player);
  for (let slot = 0; slot < POTATO_HOTBAR_SLOTS && slot < container.size; slot++) {
    try {
      const item = new ItemStack(POTATO_ITEM, 1);
      item.lockMode = ItemLockMode.inventory;
      container.setItem(slot, item);
    } catch {
      // 忽略单槽失败
    }
  }
}

/** 房间内持续饱和与抗性;持有者速度 III,其他存活玩家速度 II,无粒子 */
function applyRoomEffects(player: Player, speedAmplifier?: number): void {
  try {
    player.addEffect(SATURATION_EFFECT, 100, {
      amplifier: 255,
      showParticles: false,
    });
  } catch {
    // 忽略
  }
  try {
    player.addEffect(RESISTANCE_EFFECT, 100, {
      amplifier: 255,
      showParticles: false,
    });
  } catch {
    // 忽略
  }
  try {
    if (speedAmplifier === undefined) {
      player.removeEffect(SPEED_EFFECT);
    } else {
      const currentSpeed = player.getEffect(SPEED_EFFECT);
      // Bedrock keeps a stronger active effect when a weaker one is added.
      if (currentSpeed && currentSpeed.amplifier !== speedAmplifier) {
        player.removeEffect(SPEED_EFFECT);
      }
      player.addEffect(SPEED_EFFECT, 100, {
        amplifier: speedAmplifier,
        showParticles: false,
      });
      const active = player.getEffect(SPEED_EFFECT);
      if (!active || active.amplifier !== speedAmplifier) {
        const key = `${player.id}:${speedAmplifier}`;
        if (!speedEffectWarnings.has(key)) {
          speedEffectWarnings.add(key);
          console.warn(
            `[Bearcade HotPotato] ${player.name} 的速度效果未按预期生效 (minecraft:speed, requested=${speedAmplifier}, active=${active?.amplifier ?? "none"})`,
          );
        }
      } else {
        speedEffectWarnings.delete(`${player.id}:${speedAmplifier}`);
      }
    }
  } catch (error) {
    if (speedAmplifier !== undefined) {
      const key = `${player.id}:${speedAmplifier}`;
      if (!speedEffectWarnings.has(key)) {
        speedEffectWarnings.add(key);
        console.warn(
          `[Bearcade HotPotato] ${player.name} 的速度效果调用失败 (minecraft:speed, amplifier=${speedAmplifier})`,
          error,
        );
      }
    }
  }
}

function clearRoomEffects(player: Player): void {
  for (const effect of [SATURATION_EFFECT, RESISTANCE_EFFECT, SPEED_EFFECT]) {
    try {
      player.removeEffect(effect);
    } catch {
      // 忽略
    }
  }
}

function startPositionFor(index: number, total: number) {
  const pool = START_POSITIONS;
  if (pool.length === 0) return { x: 0, y: 60, z: 18 };
  if (total > 0 && total <= pool.length) {
    return pool[Math.floor((index * pool.length) / total)] ?? pool[0];
  }
  return pool[index % pool.length] ?? pool[0];
}

function currentFuseSeconds(session: HotPotatoSession): number {
  const cfg = getHotPotatoConfig();
  const seconds =
    cfg.fuseStartSeconds - (session.round - 1) * cfg.fuseDecreaseSeconds;
  return Math.max(cfg.fuseFloorSeconds, seconds);
}

// ============================================================
// 持有者红名标记
// ============================================================

function restoreNameTag(session: HotPotatoSession, playerId: string, player?: Player): void {
  if (player) {
    try {
      player.nameTag = session.originalNameTags.get(playerId) ?? player.name;
    } catch {
      // 玩家可能已失效
    }
  }
  session.originalNameTags.delete(playerId);
}

function removePlayerMarker(
  session: HotPotatoSession,
  playerId: string,
  player?: Player,
): void {
  try {
    session.markers.get(playerId)?.remove();
  } catch {
    // 标记已失效
  }
  session.markers.delete(playerId);
  restoreNameTag(session, playerId, player);
}

function removeMarker(session: HotPotatoSession): void {
  for (const [playerId, marker] of session.markers) {
    try {
      marker.remove();
    } catch {
      // 标记已失效
    }
    const player = world.getAllPlayers().find((candidate) => candidate.id === playerId);
    restoreNameTag(session, playerId, player);
  }
  session.markers.clear();
  for (const playerId of [...session.originalNameTags.keys()]) {
    const player = world.getAllPlayers().find((candidate) => candidate.id === playerId);
    restoreNameTag(session, playerId, player);
  }
}

/** 用附着于玩家实体的 TextPrimitive 显示名字,潜行时也保持可见。 */
function refreshPlayerMarkers(
  session: HotPotatoSession,
  players = safeRoomPlayers(session.roomId),
): void {
  const online = new Set(players.map((player) => player.id));
  for (const [playerId] of session.markers) {
    if (!online.has(playerId)) {
      const player = world.getAllPlayers().find((candidate) => candidate.id === playerId);
      removePlayerMarker(session, playerId, player);
    }
  }

  for (const player of players) {
    try {
      let shape = session.markers.get(player.id);
      if (!shape) {
        session.originalNameTags.set(player.id, player.nameTag);
        player.nameTag = "";
        shape = new TextPrimitive(
          { x: 0, y: 2.25, z: 0 },
          displayName(player),
        );
        shape.attachedTo = player;
        shape.depthTest = false;
        shape.backgroundColorOverride = { red: 0, green: 0, blue: 0, alpha: 0 };
        world.primitiveShapesManager.addText(shape, player.dimension);
        session.markers.set(player.id, shape);
      }
      const isHolder = session.holderId === player.id;
      const isAlive = session.alive.has(player.id);
      shape.setText(displayName(player));
      shape.color = isHolder
        ? { red: 1, green: 0.2, blue: 0.2, alpha: 1 }
        : isAlive
          ? { red: 1, green: 1, blue: 1, alpha: 1 }
          : { red: 0.65, green: 0.65, blue: 0.65, alpha: 1 };
      shape.scale = isHolder ? 1.15 : 0.9;
    } catch (error) {
      console.warn(`[Bearcade HotPotato] 创建/更新 ${player.name} 的名字标记失败`, error);
    }
  }
}

// ============================================================
// HUD / 提示
// ============================================================

function refreshHud(session: HotPotatoSession, players: Player[]): void {
  const holderName = session.holderId
    ? session.names.get(session.holderId) ?? "?"
    : "—";
  const remain = Math.max(0, (session.fuseEndTick - system.currentTick) / 20);
  for (const player of players) {
    const eliminatedTag = session.alive.has(player.id) ? "" : "§8[已出局] §r";
    const text =
      `§6§l烫手山芋\n` +
      `${eliminatedTag}§7存活 §e${session.alive.size} §7人 · 第 §e${session.round} §7轮\n` +
      `§7持有者: §c${holderName}\n` +
      `§7引信: §c${remain.toFixed(1)}s`;
    try {
      setHudTitle(player, hudMessage([{ text }]), 30);
    } catch {
      // 忽略单个玩家失败
    }
  }
}

function refreshActionBars(session: HotPotatoSession, players: Player[]): void {
  const holderName = session.holderId
    ? session.names.get(session.holderId) ?? "?"
    : "?";
  const cfg = getHotPotatoConfig();
  for (const player of players) {
    try {
      if (!session.alive.has(player.id)) {
        player.onScreenDisplay.setActionBar("§7你已出局，等待本局结束…");
      } else if (session.holderId === player.id) {
        player.onScreenDisplay.setActionBar(
          `§c你拿着烫手山芋！§7左键点击 ${cfg.passRange} 格内的其他玩家传出去`,
        );
      } else {
        player.onScreenDisplay.setActionBar(
          `§7躲开 §c${holderName}§7！别被他把山芋塞过来`,
        );
      }
    } catch {
      // 忽略
    }
  }
}

// ============================================================
// 持有者 / 引信 / 淘汰
// ============================================================

function assignHolder(session: HotPotatoSession, player: Player): void {
  if (session.holderId && session.holderId !== player.id) {
    const oldHolder = findPlayerInRoom(session.roomId, session.holderId);
    if (oldHolder) {
      clearPotatoes(oldHolder);
      applyRoomEffects(oldHolder, RUNNER_SPEED);
    }
  }
  session.holderId = player.id;
  clearPotatoes(player);
  givePotatoes(player);
  applyRoomEffects(player, CHASER_SPEED);
  refreshPlayerMarkers(session);
}

function pickAlivePlayer(session: HotPotatoSession): Player | undefined {
  const candidates = safeRoomPlayers(session.roomId).filter((player) =>
    session.alive.has(player.id),
  );
  if (candidates.length === 0) return undefined;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function pickExplosionMessage(session: HotPotatoSession, name: string): string {
  if (EXPLOSION_MESSAGES.length === 0) return `${name} 爆炸了`;
  let index = Math.floor(Math.random() * EXPLOSION_MESSAGES.length);
  if (
    EXPLOSION_MESSAGES.length > 1 &&
    index === session.lastExplosionMessage
  ) {
    index = (index + 1) % EXPLOSION_MESSAGES.length;
  }
  session.lastExplosionMessage = index;
  return EXPLOSION_MESSAGES[index]!(name);
}

function finishGame(session: HotPotatoSession, winnerName?: string): void {
  if (session.ended) return;
  session.ended = true;
  removeMarker(session);
  const runtime = getRuntimeRef?.();
  const roomId = session.roomId;
  const players = safeRoomPlayers(roomId);
  for (const player of players) {
    try {
      player.onScreenDisplay.setActionBar("");
    } catch {
      // 忽略
    }
    try {
      const text = winnerName
        ? `§6§l烫手山芋\n§7本局结束\n§b${winnerName} §7获胜！`
        : "§6§l烫手山芋\n§7本局结束\n§7无人生还";
      setHudTitle(player, hudMessage([{ text }]), 100);
    } catch {
      // 忽略
    }
  }
  try {
    if (winnerName) {
      runtime?.endGame(roomId, "最后存活", `§b${winnerName} §7获得了胜利！`);
    } else {
      runtime?.endGame(roomId, "全员淘汰", "§7本局无人生还！");
    }
  } catch (error) {
    console.warn("[Bearcade HotPotato] 结束对局失败", error);
  }
  sessions.delete(roomId);
}

function eliminateHolder(session: HotPotatoSession): void {
  const roomId = session.roomId;
  const runtime = getRuntimeRef?.();
  const cfg = getHotPotatoConfig();
  const holderId = session.holderId;
  if (!holderId || !session.alive.has(holderId)) {
    // 理论上不会走到;兜底为无主山芋重抽
    session.holderId = undefined;
    removeMarker(session);
    const replacement = pickAlivePlayer(session);
    if (!replacement) {
      finishGame(session);
      return;
    }
    assignHolder(session, replacement);
    session.fuseEndTick = system.currentTick + currentFuseSeconds(session) * 20;
    session.nextPassTick = system.currentTick;
    return;
  }
  const holder = findPlayerInRoom(roomId, holderId);
  const holderName = session.names.get(holderId) ?? "?";
  const message = pickExplosionMessage(session, holderName);
  if (holder) {
    try {
      holder.dimension.spawnParticle(
        "minecraft:explosion_particle",
        holder.location,
      );
    } catch {
      // 忽略
    }
    try {
      holder.dimension.playSound("random.explode", holder.location, {
        volume: 1.4,
        pitch: 0.9,
      });
    } catch {
      // 忽略
    }
    clearPotatoes(holder);
    try {
      holder.setGameMode(GameMode.Spectator);
    } catch {
      // 忽略
    }
    try {
      runtime?.teleportPlayer(roomId, holder, cfg.spectateSpot);
    } catch {
      // 忽略
    }
  }
  session.alive.delete(holderId);
  session.holderId = undefined;
  // 只移除被淘汰者的实体名字,其余玩家的常亮名字继续保留。
  removePlayerMarker(session, holderId, holder);
  try {
    runtime?.announce(roomId, `§e${message}`);
  } catch {
    // 忽略
  }

  if (session.alive.size === 0) {
    finishGame(session);
    return;
  }
  if (session.alive.size === 1) {
    const winnerId = [...session.alive][0]!;
    finishGame(session, session.names.get(winnerId) ?? "幸存者");
    return;
  }

  session.round += 1;
  const nextHolder = pickAlivePlayer(session);
  if (!nextHolder) {
    finishGame(session);
    return;
  }
  assignHolder(session, nextHolder);
  session.fuseEndTick = system.currentTick + currentFuseSeconds(session) * 20;
  session.nextPassTick = system.currentTick;
  try {
    runtime?.announce(
      roomId,
      `§e新的烫手山芋持有者: §c${displayName(nextHolder)}§e！`,
    );
  } catch {
    // 忽略
  }
}

// ============================================================
// 玩家掉线/离开
// ============================================================

function handlePlayerGone(session: HotPotatoSession, playerId: string): void {
  if (!session.alive.has(playerId)) return;
  const roomId = session.roomId;
  const runtime = getRuntimeRef?.();
  const name = session.names.get(playerId) ?? "玩家";
  const wasHolder = session.holderId === playerId;

  session.alive.delete(playerId);
  if (wasHolder) {
    session.holderId = undefined;
  }
  const player = world.getAllPlayers().find((p) => p.id === playerId);
  removePlayerMarker(session, playerId, player);
  if (player) {
    clearPotatoes(player);
    applyRoomEffects(player);
  }

  try {
    if (wasHolder) {
      runtime?.announce(
        roomId,
        `§7${name} 离开了对局，烫手山芋将在剩余玩家中重新抽取！`,
      );
    } else {
      runtime?.announce(roomId, `§7${name} 离开了对局`);
    }
  } catch {
    // 忽略
  }

  if (session.alive.size === 0) {
    finishGame(session);
    return;
  }
  if (session.alive.size === 1) {
    const winnerId = [...session.alive][0]!;
    finishGame(session, session.names.get(winnerId) ?? "幸存者");
    return;
  }
  if (!wasHolder) return;

  const nextHolder = pickAlivePlayer(session);
  if (!nextHolder) {
    finishGame(session);
    return;
  }
  assignHolder(session, nextHolder);
  session.fuseEndTick = system.currentTick + currentFuseSeconds(session) * 20;
  session.nextPassTick = system.currentTick;
  try {
    runtime?.announce(
      roomId,
      `§e新的烫手山芋持有者: §c${displayName(nextHolder)}§e！`,
    );
  } catch {
    // 忽略
  }
}

// ============================================================
// 主循环
// ============================================================

function tickSessions(): void {
  const runtime = getRuntimeRef?.();
  if (!runtime) return;
  const now = system.currentTick;
  for (const session of [...sessions.values()]) {
    try {
      if (session.ended) continue;
      if (runtime.getPhase(session.roomId) !== "running") {
        removeMarker(session);
        sessions.delete(session.roomId);
        continue;
      }
      const players = safeRoomPlayers(session.roomId);
      const online = new Map(players.map((player) => [player.id, player]));

      // 存活玩家掉线/离开检测
      for (const id of [...session.alive]) {
        if (!online.has(id)) {
          handlePlayerGone(session, id);
          if (session.ended) break;
        }
      }
      if (session.ended) continue;

      if (
        session.holderId &&
        !online.has(session.holderId) &&
        session.alive.has(session.holderId)
      ) {
        handlePlayerGone(session, session.holderId);
        if (session.ended) continue;
      }

      // 引信
      if (now >= session.fuseEndTick) {
        eliminateHolder(session);
        if (session.ended) continue;
      }

      if (now - session.lastHudTick >= HUD_UPDATE_TICKS) {
        session.lastHudTick = now;
        refreshHud(session, players);
      }
      if (now - session.lastActionbarTick >= ACTIONBAR_UPDATE_TICKS) {
        session.lastActionbarTick = now;
        refreshActionBars(session, players);
      }
    } catch (error) {
      console.warn("[Bearcade HotPotato] 循环异常", error);
    }
  }
}

function tickRoomEffects(): void {
  const runtime = getRuntimeRef?.();
  if (!runtime) return;
  for (let roomId = 1; roomId <= ROOM_COUNT; roomId++) {
    const session = sessions.get(roomId);
    for (const player of safeRoomPlayers(roomId)) {
      const inRunningGame =
        session !== undefined &&
        !session.ended &&
        runtime.getPhase(roomId) === "running" &&
        session.alive.has(player.id);
      const speedAmplifier = !inRunningGame
        ? undefined
        : session.holderId === player.id
          ? CHASER_SPEED
          : RUNNER_SPEED;
      applyRoomEffects(player, speedAmplifier);
    }
  }
}

// ============================================================
// 开局 / 清理 / 钩子
// ============================================================

function startGame(roomId: number, players: Player[]): void {
  const runtime = getRuntimeRef?.();
  const old = sessions.get(roomId);
  if (old) {
    removeMarker(old);
    sessions.delete(roomId);
  }
  const names = new Map<string, string>();
  const alive = new Set<string>();
  const originalNameTags = new Map<string, string>();
  for (const player of players) {
    names.set(player.id, displayName(player));
    originalNameTags.set(player.id, player.nameTag);
    alive.add(player.id);
  }
  const session: HotPotatoSession = {
    roomId,
    alive,
    names,
    markers: new Map(),
    originalNameTags,
    round: 1,
    fuseEndTick: system.currentTick,
    nextPassTick: 0,
    ended: false,
    lastHudTick: 0,
    lastActionbarTick: 0,
    lastExplosionMessage: -1,
  };
  sessions.set(roomId, session);
  refreshPlayerMarkers(session, players);

  players.forEach((player, index) => {
    try {
      player.setGameMode(GameMode.Adventure);
    } catch {
      // 忽略
    }
    clearInventory(player);
    applyRoomEffects(player, RUNNER_SPEED);
    try {
      runtime?.teleportPlayer(roomId, player, startPositionFor(index, players.length));
    } catch {
      // 忽略
    }
  });

  const initialHolder = pickAlivePlayer(session);
  if (initialHolder) {
    assignHolder(session, initialHolder);
    session.fuseEndTick = system.currentTick + currentFuseSeconds(session) * 20;
    try {
      runtime?.announce(
        roomId,
        `§e对局开始！§e${displayName(initialHolder)} §7拿到了烫手山芋！`,
      );
    } catch {
      // 忽略
    }
  } else {
    session.fuseEndTick = system.currentTick + currentFuseSeconds(session) * 20;
  }
  refreshHud(session, safeRoomPlayers(roomId));
  refreshActionBars(session, safeRoomPlayers(roomId));
}

function cleanupRoom(roomId: number): void {
  const session = sessions.get(roomId);
  if (session) {
    removeMarker(session);
    sessions.delete(roomId);
  }
  for (const player of safeRoomPlayers(roomId)) {
    try {
      clearHudTitle(player);
    } catch {
      // 忽略
    }
    try {
      player.onScreenDisplay.setActionBar("");
    } catch {
      // 忽略
    }
    clearPotatoes(player);
    clearRoomEffects(player);
    try {
      player.setGameMode(GameMode.Adventure);
    } catch {
      // 忽略
    }
  }
}

export function makeHotPotatoHooks(
  getRuntime: () => MinigameRuntime,
): MinigameHooks {
  getRuntimeRef = getRuntime;
  return {
    onGameStart(roomId, players) {
      startGame(roomId, players);
    },
    onBeforeReset(roomId) {
      cleanupRoom(roomId);
    },
    openConfig(player) {
      openHotPotatoConfig(player, getRuntime());
    },
  };
}

export function initHotPotato(getRuntime: () => MinigameRuntime): void {
  getRuntimeRef = getRuntime;
  if (initialized) return;
  initialized = true;

  // 房间内持续保持饱和 + 抗性(无粒子),等待与对局都生效
  system.runInterval(tickRoomEffects, EFFECT_REFRESH_TICKS);
  system.runInterval(tickSessions, GAME_TICK_TICKS);

  // 房间里禁止玩家互相伤害(也不让任何意外伤害打断对局)
  world.beforeEvents.entityHurt.subscribe((event) => {
    try {
      if (event.hurtEntity.typeId !== "minecraft:player") return;
      if (roomIdFromDimension(event.hurtEntity.dimension.id) === undefined) {
        return;
      }
      event.cancel = true;
    } catch {
      // 忽略
    }
  });

  // 持有者左键击打其他存活玩家 → 传递烫手山芋
  world.afterEvents.entityHitEntity.subscribe((event) => {
    try {
      const attacker = event.damagingEntity;
      const target = event.hitEntity;
      if (!(attacker instanceof Player) || !(target instanceof Player)) return;
      const roomId = roomIdFromDimension(attacker.dimension.id);
      if (roomId === undefined) return;
      if (target.dimension.id !== attacker.dimension.id) return;
      const session = sessions.get(roomId);
      if (!session || session.ended) return;
      if (session.holderId !== attacker.id) return;
      if (!session.alive.has(target.id)) return;
      if (system.currentTick < session.nextPassTick) return;
      const cfg = getHotPotatoConfig();
      const a = attacker.location;
      const b = target.location;
      if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > cfg.passRange) {
        return;
      }

      // 房间内会取消实际伤害,因此手动补足原版攻击的击退与受击反馈。
      let dx = b.x - a.x;
      let dz = b.z - a.z;
      let horizontalLength = Math.hypot(dx, dz);
      if (horizontalLength < 0.001) {
        const look = attacker.getViewDirection();
        dx = look.x;
        dz = look.z;
        horizontalLength = Math.hypot(dx, dz) || 1;
      }
      try {
        target.applyKnockback(
          { x: (dx / horizontalLength) * 0.48, z: (dz / horizontalLength) * 0.48 },
          0.22,
        );
      } catch (error) {
        console.warn("[Bearcade HotPotato] 攻击击退失败", error);
      }
      try {
        target.dimension.playSound("game.player.hurt", target.location);
        target.dimension.spawnParticle("minecraft:critical_hit_emitter", {
          x: target.location.x,
          y: target.location.y + 1,
          z: target.location.z,
        });
      } catch (error) {
        console.warn("[Bearcade HotPotato] 攻击反馈粒子/音效失败", error);
      }

      assignHolder(session, target);
      session.nextPassTick = system.currentTick + cfg.passCooldownTicks;
      refreshHud(session, safeRoomPlayers(roomId));
      refreshActionBars(session, safeRoomPlayers(roomId));
      try {
        target.playSound("random.orb", { pitch: 1.35, volume: 0.9 });
      } catch {
        // 忽略
      }
      try {
        target.onScreenDisplay.setActionBar("§c你拿到了烫手山芋！");
      } catch {
        // 忽略
      }
      try {
        attacker.sendMessage(`§a已把烫手山芋传给了 ${displayName(target)}`);
      } catch {
        // 忽略
      }
    } catch (error) {
      console.warn("[Bearcade HotPotato] 传递判定异常", error);
    }
  });

  console.warn("[Bearcade hotpotato] 玩法事件已注册");
}
