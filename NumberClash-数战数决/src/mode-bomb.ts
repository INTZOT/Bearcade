// ============================================================
// 数字炸弹模式(FFA 淘汰赛)
// 流程:开局分配 0~19 公开数字 → 每回合开始公布炸弹数字(回合逐渐变短、
// 炸弹数逐渐变多,每隔几回合出现一次规则炸弹)→ 回合结束时数字被炸中者淘汰 →
// 最后存活者获胜,排名按淘汰顺序逆序。
// ============================================================
import { GameMode, system, world, type Player } from "@minecraft/server";
import type { MinigameRuntime } from "../../shared/minigame-core/runtime";
import { clearAllPlayerItems } from "../../shared/minigame-core/playerItems";
import { stripSectionCodes } from "../../shared/minigame-core/text";
import type { NumberClashConfig } from "./config";
import { MODE_RULES } from "./config";
import {
  arenaCenterXZ,
  bombSpawnPositions,
  fallY,
  itemPads,
} from "./arena";
import {
  BOMB_POOL,
  clearFieldItems,
  consumeMainhandItem,
  countFieldItems,
  padHasItem,
  scatterNumItems,
  spawnRandomItem,
  type NumItemDef,
} from "./items";
import { getNumberClashConfig } from "./numclash-config";
import {
  clearActionBar,
  clearHud,
  renderBombActionBar,
  renderBombHud,
  renderBombSpectatorActionBar,
  renderBombSpectatorHud,
  renderTextHud,
} from "./hud";
import {
  lockMovement,
  unlockMovement,
  unlockRoomMovement,
} from "./control";
import {
  removeOverheadTag,
  setOverheadTag,
  TAG_COLORS,
} from "./shapes";
import {
  cycleSpectateTarget,
  enterSpectate,
  tickSpectators,
  type SpectatorState,
} from "./spectator";
import { playEliminationFx, playItemFx, playWinFx } from "./vfx";

type BombPhase = "countdown" | "play" | "intermission" | "ending";

export interface BombSession extends SpectatorState {
  roomId: number;
  /** 玩家 id → 当前数字(0~19) */
  numbers: Map<string, number>;
  /** 仍存活(在房内)的玩家 id */
  alive: Set<string>;
  /** 淘汰记录:名次(按淘汰顺序逆序;同一轮淘汰并列) */
  ranks: Map<string, { name: string; rank: number }>;
  round: number;
  phase: BombPhase;
  phaseEndTick: number;
  /** 开局 3 秒倒计时结束 tick(仅 countdown 阶段有效) */
  countdownEndTick: number;
  bombs: number[];
  bombLabel: string;
  lastBombSignature: string;
  totalPlayers: number;
  nextItemTick: number;
  hudCounter: number;
  lastWarnSecond: number;
  winnerName?: string;
}

const sessions = new Map<number, BombSession>();

// ===================== 工具 =====================

function getCfg(): NumberClashConfig {
  return getNumberClashConfig();
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function alivePlayers(runtime: MinigameRuntime, session: BombSession): Player[] {
  return runtime
    .roomPlayers(session.roomId)
    .filter((p) => p !== undefined && session.alive.has(p.id));
}

function aliveIds(session: BombSession): string[] {
  return [...session.alive];
}

function playerById(
  runtime: MinigameRuntime,
  roomId: number,
  id: string | undefined,
): Player | undefined {
  if (!id) return undefined;
  return runtime.roomPlayers(roomId).find((p) => p !== undefined && p.id === id);
}

function numberColor(session: BombSession, number: number) {
  return session.bombs.includes(number) ? TAG_COLORS.red : TAG_COLORS.white;
}

function refreshNumberTag(session: BombSession, player: Player): void {
  const number = session.numbers.get(player.id);
  if (number === undefined) return;
  setOverheadTag(player, `${number}`, numberColor(session, number));
}

function broadcast(session: BombSession, runtime: MinigameRuntime, message: string): void {
  runtime.announce(session.roomId, message);
}

function playFor(
  runtime: MinigameRuntime,
  roomId: number,
  soundId: string,
  pitch = 1,
): void {
  for (const player of runtime.roomPlayers(roomId)) {
    try {
      player?.playSound(soundId, { pitch, volume: 1 });
    } catch {
      // 忽略
    }
  }
}

function actionBar(player: Player, text: string): void {
  try {
    player.onScreenDisplay.setActionBar(text);
  } catch {
    // 忽略
  }
}

// ===================== 回合时长/炸弹数 =====================

function roundDurationSeconds(cfg: NumberClashConfig, round: number): number {
  const decrease = ((round - 1) * cfg.bombDecreaseTenths) / 10;
  return Math.max(cfg.bombMinSeconds, cfg.bombStartSeconds - decrease);
}

function roundBombCount(cfg: NumberClashConfig, round: number): number {
  const step = Math.max(1, cfg.bombIncreaseEveryRounds);
  const extra = Math.floor((round - 1) / step);
  return Math.min(cfg.bombMaxCount, Math.max(1, cfg.bombStartCount + extra));
}

function sampleNumbers(count: number, from: number[], exclude: number[] = []): number[] {
  const pool = from.filter((n) => !exclude.includes(n));
  const out: number[] = [];
  while (out.length < count && pool.length > 0) {
    out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  }
  return out;
}

interface BombDraw {
  bombs: number[];
  label: string;
}

/** 规则炸弹:连号带 / 同尾数 / 同十位 / 同奇偶 */
function drawPatternBombs(count: number): BombDraw | undefined {
  const patterns: string[] = ["band"];
  if (count <= 2) patterns.push("tail");
  if (count <= 10) patterns.push("decade", "parity");
  const pattern = patterns[Math.floor(Math.random() * patterns.length)];

  if (pattern === "band") {
    const start = Math.floor(Math.random() * (20 - count + 1));
    const bombs = Array.from({ length: count }, (_, i) => start + i);
    return { bombs, label: `连号带 ${start}~${start + count - 1}` };
  }
  if (pattern === "tail") {
    const digit = Math.floor(Math.random() * 10);
    const bombs = [digit, digit + 10];
    return { bombs, label: `尾数全为 ${digit}` };
  }
  if (pattern === "decade") {
    const low = Math.random() < 0.5;
    const base = low ? 0 : 10;
    const bombs = sampleNumbers(
      count,
      Array.from({ length: 10 }, (_, i) => base + i),
    ).sort((a, b) => a - b);
    return { bombs, label: `${low ? "0~9" : "10~19"} 十位段` };
  }
  // parity
  const even = Math.random() < 0.5;
  const bombs = sampleNumbers(
    count,
    Array.from({ length: 10 }, (_, i) => i * 2 + (even ? 0 : 1)),
  ).sort((a, b) => a - b);
  return { bombs, label: even ? "全为偶数" : "全为奇数" };
}

function drawBombs(cfg: NumberClashConfig, session: BombSession): BombDraw {
  const count = roundBombCount(cfg, session.round);
  const usePattern =
    cfg.patternRoundEvery > 0 &&
    session.round % cfg.patternRoundEvery === 0 &&
    count >= 2;
  let result: BombDraw | undefined;
  if (usePattern) {
    result = drawPatternBombs(count);
  }
  if (!result) {
    const bombs = sampleNumbers(
      count,
      Array.from({ length: 20 }, (_, i) => i),
    ).sort((a, b) => a - b);
    result = { bombs, label: "" };
  }
  // 防"连续两轮完全相同":重抽一次纯随机
  let signature = result.bombs.join(",");
  if (count < 20 && signature === session.lastBombSignature) {
    const bombs = sampleNumbers(
      count,
      Array.from({ length: 20 }, (_, i) => i),
    ).sort((a, b) => a - b);
    result = { bombs, label: "" };
    signature = bombs.join(",");
  }
  session.lastBombSignature = signature;
  return result;
}

// ===================== 道具刷新 =====================

function itemTargetCount(cfg: NumberClashConfig, padCount: number, players: number): number {
  const target =
    cfg.itemBaseCount + Math.floor((players * cfg.itemPerPlayers) / 2);
  return Math.min(padCount, Math.max(1, target));
}

/** 场上道具不足时补充(每次最多 2 个,逐个回合滚动补给) */
function refillItems(
  runtime: MinigameRuntime,
  session: BombSession,
  maxSpawn = 2,
): void {
  const cfg = getCfg();
  const dim = runtime.roomDim(session.roomId);
  const pads = itemPads(cfg);
  const center = arenaCenterXZ(cfg);
  const target = itemTargetCount(cfg, pads.length, session.alive.size);
  const current = countFieldItems(dim, {
    x: center.x + 0.5,
    y: cfg.floorY + 1,
    z: center.z + 0.5,
  }, cfg.arenaRadius + 2);
  if (current >= target) return;
  let spawned = 0;
  for (const pad of shuffle(pads)) {
    if (spawned >= maxSpawn || current + spawned >= target) break;
    if (padHasItem(dim, pad)) continue;
    spawnRandomItem(dim, pad, BOMB_POOL);
    spawned++;
  }
}

// ===================== 开局 =====================

export function startBombSession(
  runtime: MinigameRuntime,
  roomId: number,
  players: Player[],
): void {
  const cfg = getCfg();
  const pool = shuffle(Array.from({ length: 20 }, (_, i) => i));
  const numbers = new Map<string, number>();
  players.forEach((player, index) => {
    numbers.set(player.id, pool[index % pool.length]);
  });

  const session: BombSession = {
    roomId,
    numbers,
    alive: new Set(players.map((p) => p.id)),
    ranks: new Map(),
    round: 0,
    phase: "intermission",
    phaseEndTick: system.currentTick + 60,
    countdownEndTick: 0,
    bombs: [],
    bombLabel: "",
    lastBombSignature: "",
    totalPlayers: players.length,
    spectators: new Map(),
    nextItemTick: system.currentTick,
    hudCounter: 0,
    lastWarnSecond: -1,
  };
  sessions.set(roomId, session);

  const spawns = bombSpawnPositions(cfg, players.length);
  players.forEach((player, index) => {
    try {
      player.setGameMode(GameMode.Adventure);
    } catch {
      // 忽略
    }
    clearAllPlayerItems(player);
    try {
      player.addEffect("minecraft:saturation", 999999, {
        amplifier: 0,
        showParticles: false,
      });
    } catch {
      // 忽略
    }
    try {
      runtime.teleportPlayer(roomId, player, spawns[index] ?? spawns[0]);
    } catch {
      // 忽略
    }
    const number = numbers.get(player.id) ?? 0;
    setOverheadTag(player, `${number}`, TAG_COLORS.white);
    player.sendMessage(
      `§6§l数字炸弹§r §7· §f你是 §e${number}§f 号数字\n` +
        "§7每回合开始会公布炸弹数字,回合结束时数字被炸中即淘汰。\n" +
        "§7道具: §f右键/长按§7对自己使用; §f击打其他玩家§7对目标使用(不掉血)。",
    );
  });

  broadcast(
    session,
    runtime,
    `§6=== 数战数决 §7· §e数字炸弹 ===\n§f${players.length} 名玩家 · ${MODE_RULES.bomb}\n§7开局 3 秒倒计时内不能移动,看清楚自己的数字与第一轮炸弹!`,
  );
  // 先把第一回合的炸弹抽出来公布,再冻结 3 秒倒计时(期间可环顾四周、不能移动)
  beginRound(runtime, session);
  session.phase = "countdown";
  session.countdownEndTick = system.currentTick + 60;
  session.phaseEndTick += 60; // 第一回合计时从倒计时结束后才开始
  lockMovement(players);
  renderAllHud(runtime, session);
}

// ===================== 回合流转 =====================

function beginRound(runtime: MinigameRuntime, session: BombSession): void {
  const cfg = getCfg();
  session.round += 1;
  const durationSeconds = roundDurationSeconds(cfg, session.round);
  const draw = drawBombs(cfg, session);
  session.bombs = draw.bombs;
  session.bombLabel = draw.label;
  session.phase = "play";
  session.phaseEndTick = system.currentTick + Math.round(durationSeconds * 20);
  session.lastWarnSecond = -1;

  const bombText = draw.bombs.map((n) => `§c${n}`).join("§7、");
  const patternText = draw.label ? ` §8(${draw.label})` : "";
  broadcast(
    session,
    runtime,
    `§e第 ${session.round} 回合 §7· §f${durationSeconds.toFixed(1)} 秒 §7| §f炸弹 §7: ${bombText}${patternText}`,
  );
  playFor(runtime, session.roomId, "note.pling", 1 + Math.min(0.6, session.round * 0.05));
  for (const player of alivePlayers(runtime, session)) {
    refreshNumberTag(session, player);
  }
  refillItems(runtime, session, 3);
  renderAllHud(runtime, session);
}

/**
 * 回合结束:炸弹结算。同一轮被淘汰的玩家并列同一名次
 * (名次 = 淘汰后剩余存活人数 + 1)。
 */
function resolveExplosion(runtime: MinigameRuntime, session: BombSession): void {
  const bombSet = new Set(session.bombs);
  const victims = alivePlayers(runtime, session).filter((player) => {
    const number = session.numbers.get(player.id);
    return number !== undefined && bombSet.has(number);
  });
  const bombText = session.bombs.map((n) => `§c${n}`).join("§7、");

  if (victims.length > 0) {
    playFor(runtime, session.roomId, "random.explode", 0.9);
    for (const victim of victims) session.alive.delete(victim.id);
    const rank = session.alive.size + 1;
    for (const victim of victims) {
      session.ranks.set(victim.id, { name: victim.name, rank });
    }
    const names = victims.map((p) => `§f${stripSectionCodes(p.name)}`).join("§7、");
    broadcast(
      session,
      runtime,
      `§c§l炸弹 ${bombText} §c§l爆炸!§r\n§7被淘汰:${names} §8(第 ${rank} 名)`,
    );
    for (const victim of victims) {
      eliminateBombPlayer(runtime, session, victim, rank);
    }
  } else {
    broadcast(
      session,
      runtime,
      `§7炸弹 ${bombText} §7没有命中任何人`,
    );
  }

  if (checkBombEnd(runtime, session)) return;

  session.phase = "intermission";
  session.phaseEndTick =
    system.currentTick + Math.max(1, getCfg().roundIntermissionSeconds) * 20;
  session.bombs = [];
  renderAllHud(runtime, session);
}

function eliminateBombPlayer(
  runtime: MinigameRuntime,
  session: BombSession,
  player: Player,
  rank: number,
): void {
  const cfg = getCfg();
  // 淘汰演出:爆炸粒子 + 爆炸音效(在传送观战台之前、原地播放)
  playEliminationFx(player.dimension, player.location);
  scatterNumItems(player);
  removeOverheadTag(player.id);
  unlockMovement([player]);
  const target = alivePlayers(runtime, session)[0];
  enterSpectate(
    runtime,
    session.roomId,
    session,
    player,
    cfg.spectateSpot,
    target,
  );
  player.sendMessage(
    `§c你被淘汰了 §8(第 ${rank} 名)§7,可以手持望远镜观战,使用 /bearcade:lobby 可提前回大厅(仍计入排名)。`,
  );
}

// ===================== 结束与排名 =====================

function rankEntries(
  session: BombSession,
): { name: string; rank: number }[] {
  return [...session.ranks.values()].sort((a, b) => a.rank - b.rank);
}

function rankingLines(session: BombSession): string[] {
  const entries = rankEntries(session);
  const lines: string[] = [];
  let lastRank = -1;
  for (const entry of entries) {
    if (entry.rank !== lastRank) {
      lines.push(`§e第 ${entry.rank} 名 §f${stripSectionCodes(entry.name)}`);
      lastRank = entry.rank;
    } else {
      // 同一名次(同一轮淘汰)并列显示
      lines[lines.length - 1] += `§7、§f${stripSectionCodes(entry.name)}`;
    }
  }
  const unranked = session.totalPlayers - entries.length;
  if (unranked > 0) lines.push(`§8另有 ${unranked} 人提前退出,未计入排名`);
  return lines;
}

function checkBombEnd(runtime: MinigameRuntime, session: BombSession): boolean {
  if (session.alive.size <= 1) {
    finishBombSession(runtime, session);
    return true;
  }
  return false;
}

function finishBombSession(runtime: MinigameRuntime, session: BombSession): void {
  if (session.phase === "ending") return;
  session.phase = "ending";
  const winnerId = [...session.alive][0];
  const winner = playerById(runtime, session.roomId, winnerId);
  if (winnerId) {
    const name = winner?.name ?? session.ranks.get(winnerId)?.name ?? "玩家";
    session.ranks.set(winnerId, { name, rank: 1 });
  }
  const lines = rankingLines(session);
  const title = winner
    ? `§6${stripSectionCodes(winner.name)} 活到了最后,获得胜利!`
    : "§6全员出局,本局平局!";
  broadcast(session, runtime, `§6=== 最终排名 ===\n${lines.join("\n")}`);
  runtime.announce(session.roomId, title);
  playFor(runtime, session.roomId, "random.levelup", 1);
  // 结算庆祝:场地中心彩色爆炸粒子
  const cfg = getCfg();
  const center = arenaCenterXZ(cfg);
  playWinFx(runtime.roomDim(session.roomId), {
    x: center.x,
    y: cfg.floorY + 1,
    z: center.z,
  });
  // 结算 HUD:每人看到完整排名与自己的名次
  for (const player of runtime.roomPlayers(session.roomId)) {
    if (!player) continue;
    const ownRank = session.ranks.get(player.id)?.rank;
    const hudLines = [...lines];
    hudLines.push("§8——————");
    hudLines.push(
      ownRank !== undefined
        ? `§7你的名次 §e第 ${ownRank} 名`
        : "§7你已提前退出,未计入排名",
    );
    renderTextHud(player, `${HEADER_END}`, hudLines.slice(0, 9));
  }
  runtime.endGame(session.roomId, "游戏结束", `§e${title.replace(/^§6/, "")}`);
  unlockRoomMovement(runtime, session.roomId);
  sessions.delete(session.roomId);
}

const HEADER_END = "§6数战数决 §7· §e数字炸弹";

// ===================== 每 tick 逻辑 =====================

export function tickBombSessions(runtime: MinigameRuntime): void {
  for (const [roomId, session] of [...sessions.entries()]) {
    try {
      if (runtime.getPhase(roomId) !== "running") {
        stopBombSession(runtime, roomId);
        continue;
      }
      tickBombSession(runtime, session);
    } catch (error) {
      console.warn(`[Bearcade numclash] 数字炸弹 tick 异常 room=${roomId}`, error);
    }
  }
}

function tickBombSession(runtime: MinigameRuntime, session: BombSession): void {
  const cfg = getCfg();
  const roomId = session.roomId;
  const now = system.currentTick;
  const roomPlayers = runtime.roomPlayers(roomId);

  // 全员离开:必须终止对局,避免房间卡在 running
  if (roomPlayers.length === 0) {
    runtime.endGame(roomId, "玩家全部离开");
    sessions.delete(roomId);
    return;
  }

  // 存活玩家离开房间(回大厅/断线)= 弃赛,不计入排名
  const present = new Set(roomPlayers.map((p) => p.id));
  for (const id of [...session.alive]) {
    if (!present.has(id)) {
      session.alive.delete(id);
      broadcast(session, runtime, "§7有玩家离开对局,视为弃赛 §8(不计入排名)");
    }
  }
  if (session.phase !== "ending" && checkBombEnd(runtime, session)) return;

  session.hudCounter += 1;
  const updateHud = session.hudCounter % 5 === 0;

  if (session.phase === "countdown") {
    // 开局 3 秒:冻结移动,倒计时结束解冻并正式开打
    if (now >= session.countdownEndTick) {
      session.phase = "play";
      unlockMovement(alivePlayers(runtime, session));
      playFor(runtime, roomId, "random.levelup", 1.2);
      broadcast(session, runtime, "§a开始!用道具调整自己的数字,或把别人推进炸弹!");
      renderAllHud(runtime, session);
    } else {
      // 倒计时期间每 tick 刷新 actionbar 的 3/2/1
      renderAllHud(runtime, session);
    }
  } else if (session.phase === "play") {
    if (now >= session.phaseEndTick) {
      resolveExplosion(runtime, session);
      return;
    }
    // 最后 3 秒逐秒提示(声音提示;文字由 actionbar 常驻状态里的 ⚠ 呈现)
    const secondsLeft = Math.ceil((session.phaseEndTick - now) / 20);
    if (secondsLeft <= 3 && secondsLeft !== session.lastWarnSecond) {
      session.lastWarnSecond = secondsLeft;
      playFor(runtime, roomId, "note.hat", 1);
    }
    if (now >= session.nextItemTick) {
      session.nextItemTick = now + Math.max(1, cfg.itemSpawnIntervalSeconds) * 20;
      refillItems(runtime, session, 2);
    }
    // 掉出场地拉回
    for (const player of alivePlayers(runtime, session)) {
      if (player.location.y < fallY(cfg)) {
        try {
          runtime.teleportPlayer(roomId, player, {
            x: Math.round(cfg.arenaCenter.x),
            y: cfg.floorY + 1,
            z: Math.round(cfg.arenaCenter.z),
          });
        } catch {
          // 忽略
        }
      }
    }
  } else if (session.phase === "intermission") {
    if (now >= session.nextItemTick) {
      session.nextItemTick = now + Math.max(1, cfg.itemSpawnIntervalSeconds) * 20;
      refillItems(runtime, session, 2);
    }
    if (now >= session.phaseEndTick) {
      beginRound(runtime, session);
      return;
    }
  }

  const alive = alivePlayers(runtime, session);
  const aliveIdList = alive.map((p) => p.id);
  tickSpectators(runtime, roomId, session, aliveIdList, cfg.spectateSpot);

  if (updateHud) {
    renderAllHud(runtime, session);
  }
}

// ===================== HUD =====================

function renderAllHud(runtime: MinigameRuntime, session: BombSession): void {
  const roomId = session.roomId;
  const alive = alivePlayers(runtime, session);
  const aliveIds = alive.map((p) => p.id);
  const now = system.currentTick;
  const endTick =
    session.phase === "countdown" ? session.countdownEndTick : session.phaseEndTick;
  const secondsLeft = Math.max(0, (endTick - now) / 20);
  for (const player of runtime.roomPlayers(roomId)) {
    if (!player) continue;
    if (session.alive.has(player.id)) {
      const myNumber = session.numbers.get(player.id);
      renderBombHud(player, {
        round: Math.max(1, session.round),
        secondsLeft,
        bombs: session.bombs,
        myNumber,
        alive: alive.length,
        total: session.totalPlayers,
        phase: session.phase,
      });
      renderBombActionBar(player, {
        phase: session.phase,
        round: Math.max(1, session.round),
        secondsLeft,
        bombs: session.bombs,
        myNumber,
        alive: alive.length,
      });
      continue;
    }
    const targetId = session.spectators.get(player.id);
    const target = roomPlayersById(runtime, roomId, targetId);
    const targetName = target ? stripSectionCodes(target.name) : undefined;
    const rank = session.ranks.get(player.id)?.rank;
    renderBombSpectatorHud(player, {
      rank,
      alive: aliveIds.length,
      total: session.totalPlayers,
      targetName,
      secondsLeft: session.phase === "play" ? secondsLeft : 0,
    });
    renderBombSpectatorActionBar(player, {
      rank,
      alive: aliveIds.length,
      targetName,
    });
  }
}

function roomPlayersById(
  runtime: MinigameRuntime,
  roomId: number,
  id: string | undefined,
): Player | undefined {
  if (!id) return undefined;
  return runtime.roomPlayers(roomId).find((p) => p !== undefined && p.id === id);
}

// ===================== 道具使用 =====================

export function getBombSession(roomId: number): BombSession | undefined {
  return sessions.get(roomId);
}

/** U:手持右键/长按对自己使用。返回 true 表示已处理(无论是否消耗) */
export function bombSelfUse(
  runtime: MinigameRuntime,
  roomId: number,
  player: Player,
  def: NumItemDef,
): boolean {
  const session = sessions.get(roomId);
  if (!session) return false;
  if (!session.alive.has(player.id)) {
    actionBar(player, "§7观战中不能使用道具");
    return true;
  }
  if (session.phase !== "play") {
    actionBar(player, "§7回合未开始,暂时不能使用道具");
    return true;
  }
  if (!def.selfUsable) {
    actionBar(player, "§7该道具只能击打他人使用");
    return true;
  }
  const current = session.numbers.get(player.id) ?? 0;
  const next = def.bombNumber(current);
  session.numbers.set(player.id, next);
  consumeMainhandItem(player);
  refreshNumberTag(session, player);
  try {
    player.sendMessage(`§7对你使用了 §f${def.name}§7:数字 §f${current} §7→ §e${next}`);
  } catch {
    // 忽略
  }
  playItemFx(def.id, player.dimension, player.location);
  renderAllHud(runtime, session);
  return true;
}

/** D:手持击打其他玩家后对目标使用。返回 true 表示已处理 */
export function bombHitUse(
  runtime: MinigameRuntime,
  roomId: number,
  attacker: Player,
  victim: Player,
  def: NumItemDef,
): boolean {
  const session = sessions.get(roomId);
  if (!session) return false;
  if (
    !session.alive.has(attacker.id) ||
    !session.alive.has(victim.id) ||
    attacker.id === victim.id
  ) {
    return true;
  }
  if (session.phase !== "play") {
    actionBar(attacker, "§7回合未开始,暂时不能使用道具");
    return true;
  }
  if (!def.hitUsable) return true;

  const attackerNumber = session.numbers.get(attacker.id) ?? 0;
  const victimNumber = session.numbers.get(victim.id) ?? 0;
  if (def.swap) {
    session.numbers.set(attacker.id, victimNumber);
    session.numbers.set(victim.id, attackerNumber);
  } else {
    session.numbers.set(victim.id, def.bombNumber(victimNumber));
  }
  consumeMainhandItem(attacker);
  refreshNumberTag(session, attacker);
  refreshNumberTag(session, victim);
  const victimNew = session.numbers.get(victim.id) ?? 0;
  try {
    attacker.sendMessage(
      def.swap
        ? `§7与 §e${stripSectionCodes(victim.name)} §7对调数字: §f${attackerNumber} §7↔ §f${victimNumber}`
        : `§7你对 §e${stripSectionCodes(victim.name)} §7使用了 §f${def.name} §7: §f${victimNumber} §7→ §e${victimNew}`,
    );
    victim.sendMessage(
      def.swap
        ? `§c你被 §e${stripSectionCodes(attacker.name)} §c对调了数字: §f${victimNumber} §c↔ §f${attackerNumber}`
        : `§c你被 §e${stripSectionCodes(attacker.name)} §c使用了 §f${def.name} §c: §f${victimNumber} §c→ §e${victimNew}`,
    );
  } catch {
    // 忽略
  }
  // 各族道具的专属粒子 + 音效(以受击者位置为中心;对调双方数字都变,两边都播)
  playItemFx(def.id, victim.dimension, victim.location);
  if (def.swap) {
    playItemFx(def.id, attacker.dimension, attacker.location);
  }
  try {
    victim.playSound("entity.player.hurt", { pitch: 1.2, volume: 0.55 });
    victim.dimension.spawnParticle("minecraft:critical_hit_emitter", {
      x: victim.location.x,
      y: victim.location.y + 1,
      z: victim.location.z,
    });
  } catch {
    // 忽略
  }
  renderAllHud(runtime, session);
  return true;
}

/** 观战者使用望远镜:切到下一个存活玩家 */
export function bombSpectateCycle(
  runtime: MinigameRuntime,
  roomId: number,
  player: Player,
): boolean {
  const session = sessions.get(roomId);
  if (!session) return false;
  if (!session.spectators.has(player.id)) return false;
  cycleSpectateTarget(runtime, session, player, aliveIds(session));
  return true;
}

// ===================== 清理 =====================

export function stopBombSession(runtime: MinigameRuntime, roomId: number): void {
  const session = sessions.get(roomId);
  if (!session) return;
  sessions.delete(roomId);
  unlockRoomMovement(runtime, roomId);
  const cfg = getCfg();
  clearFieldItems(
    runtime.roomDim(roomId),
    { x: Math.round(cfg.arenaCenter.x), y: cfg.floorY + 1, z: Math.round(cfg.arenaCenter.z) },
    cfg.arenaRadius + 4,
  );
  for (const player of runtime.roomPlayers(roomId)) {
    if (!player) continue;
    removeOverheadTag(player.id);
    clearHud(player);
    clearActionBar(player);
    try {
      player.camera.clear();
    } catch {
      // 忽略
    }
  }
  for (const spectatorId of [...session.spectators.keys()]) {
    const spectator = world.getAllPlayers().find((p) => p.id === spectatorId);
    try {
      spectator?.camera.clear();
    } catch {
      // 忽略
    }
  }
}

export function hasBombSession(roomId: number): boolean {
  return sessions.has(roomId);
}
