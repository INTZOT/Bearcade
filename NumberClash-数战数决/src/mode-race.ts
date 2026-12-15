// ============================================================
// 团队竞速模式:
// - 数字拔河:目标 = 本局人数 × 每人目标分(默认 100),先达到目标分者胜;
// - 数字定值:目标 = 100~1200 之间的随机整百数,分数落在「目标 ± 容差」窗口内即胜;
//   容差随本局时间从 0 线性放宽到上限(默认 ±30),越拖越容易命中。
// 规则:红蓝两队各有一个累计数值;对自己使用道具 = 作用己方队伍,
// 击打他人 = 作用到对方所在队伍(打队友则作用己方);
// 超时:拔河比分数高者胜,定值比「离目标更近」者胜,打平算平局。
// 竞速模式每人最多持有 N 张运算卡(默认 4),超出的随机清理。
// ============================================================
import { GameMode, system, type Player, type Vector3 } from "@minecraft/server";
import type { MinigameRuntime } from "../../shared/minigame-core/runtime";
import { clearAllPlayerItems } from "../../shared/minigame-core/playerItems";
import { stripSectionCodes } from "../../shared/minigame-core/text";
import type { NumberClashConfig } from "./config";
import { MODE_NAMES, MODE_RULES } from "./config";
import { arenaCenterXZ, fallY, itemPads, raceSpawnPositions } from "./arena";
import {
  clearFieldItems,
  consumeMainhandItem,
  countFieldItems,
  enforceCardLimit,
  EXACT_GUARANTEE_POOLS,
  EXACT_POOL,
  padHasItem,
  RACE_POOL,
  spawnRandomItem,
  type ItemId,
  type NumItemDef,
} from "./items";
import { getNumberClashConfig } from "./numclash-config";
import {
  clearActionBar,
  clearHud,
  renderRaceActionBar,
  renderRaceHud,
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
import { playItemFx, playWinFx } from "./vfx";

export type TeamId = "red" | "blue";

export interface RaceSession {
  roomId: number;
  mode: "tug" | "exact";
  red: Set<string>;
  blue: Set<string>;
  scores: Record<TeamId, number>;
  totalPlayers: number;
  /** 本局胜利目标(拔河 = 人数×每人目标分;定值 = 随机整百数) */
  target: number;
  /** 定值模式:容差上限(±) */
  toleranceMax: number;
  /** 定值模式:上次播报过的容差(10/20/30 里程碑) */
  lastToleranceAnnounced: number;
  /** 定值模式:上次检查胜负时的容差值(容差每变大一点都要重新判定是否已进入窗口) */
  lastToleranceValue: number;
  /** 正式开始(倒计时结束)的 tick,用于计算已进行的时长 */
  playStartTick: number;
  /** 每名玩家最多持有的运算卡张数 */
  cardLimit: number;
  phase: "countdown" | "running" | "ending";
  /** 开局 3 秒倒计时结束 tick */
  countdownEndTick: number;
  endTick: number;
  nextItemTick: number;
  hudCounter: number;
  /** 定值模式超分提示状态(避免每次刷新都刷屏) */
  overTargetHinted: Record<TeamId, boolean>;
}

const sessions = new Map<number, RaceSession>();

const TEAM_NAMES: Record<TeamId, string> = { red: "红队", blue: "蓝队" };
const TEAM_COLORS: Record<TeamId, string> = { red: "§c", blue: "§9" };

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

function teamPlayers(
  runtime: MinigameRuntime,
  session: RaceSession,
  team: TeamId,
): Player[] {
  const ids = team === "red" ? session.red : session.blue;
  return runtime
    .roomPlayers(session.roomId)
    .filter((p) => p !== undefined && ids.has(p.id));
}

function teamOf(session: RaceSession, playerId: string): TeamId | undefined {
  if (session.red.has(playerId)) return "red";
  if (session.blue.has(playerId)) return "blue";
  return undefined;
}

function actionBar(player: Player, text: string): void {
  try {
    player.onScreenDisplay.setActionBar(text);
  } catch {
    // 忽略
  }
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

function secondsLeft(session: RaceSession): number {
  return Math.max(0, (session.endTick - system.currentTick) / 20);
}

/** 目标分文本(拔河 = 人数×每人目标;定值 = 随机整百数) */
function targetText(session: RaceSession): string {
  return session.mode === "tug"
    ? `${session.target}(人数 × 每人目标)`
    : `${session.target}`;
}

/** 数字定值:按已进行时长线性放宽的当前容差(0 → toleranceMax) */
function currentTolerance(session: RaceSession): number {
  if (session.mode !== "exact") return 0;
  const total = Math.max(1, session.endTick - session.playStartTick);
  const ratio = Math.min(1, Math.max(0, (system.currentTick - session.playStartTick) / total));
  return Math.min(session.toleranceMax, Math.floor(session.toleranceMax * ratio));
}

/** 本局目标:拔河 = 人数 × 每人目标分;定值 = [min,max] 内随机整十数 */
function rollTarget(mode: "tug" | "exact", players: number, cfg: NumberClashConfig): number {
  if (mode === "tug") {
    return Math.max(1, players) * Math.max(1, cfg.tugTargetPerPlayer);
  }
  const min = Math.max(10, Math.round(cfg.exactTargetMin / 10) * 10);
  const max = Math.max(min, Math.round(cfg.exactTargetMax / 10) * 10);
  const steps = Math.floor((max - min) / 10) + 1;
  return min + Math.floor(Math.random() * steps) * 10;
}

// ===================== 开局 =====================

export function startRaceSession(
  runtime: MinigameRuntime,
  roomId: number,
  players: Player[],
  mode: "tug" | "exact",
): void {
  const cfg = getCfg();
  const order = shuffle(players.map((p) => p.id));
  const red = new Set<string>();
  const blue = new Set<string>();
  order.forEach((id, index) => {
    if (index % 2 === 0) red.add(id);
    else blue.add(id);
  });

  const now = system.currentTick;
  const session: RaceSession = {
    roomId,
    mode,
    red,
    blue,
    scores: { red: 0, blue: 0 },
    totalPlayers: players.length,
    target: rollTarget(mode, players.length, cfg),
    toleranceMax: Math.max(0, Math.min(300, Math.round(cfg.exactToleranceMax))),
    lastToleranceAnnounced: 0,
    lastToleranceValue: 0,
    playStartTick: now + 60,
    cardLimit: Math.max(1, Math.round(cfg.raceCardLimit)),
    phase: "countdown",
    countdownEndTick: now + 60,
    endTick: now + 60 + Math.max(30, cfg.raceTimeLimitSeconds) * 20,
    nextItemTick: now,
    hudCounter: 0,
    overTargetHinted: { red: false, blue: false },
  };
  sessions.set(roomId, session);

  const byId = new Map(players.map((p) => [p.id, p]));
  for (const team of ["red", "blue"] as TeamId[]) {
    const members = [...(team === "red" ? red : blue)]
      .map((id) => byId.get(id))
      .filter((p): p is Player => p !== undefined);
    const spawns = raceSpawnPositions(cfg, team, Math.max(1, members.length));
    members.forEach((player, index) => {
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
      try {
        player.nameTag = `${TEAM_COLORS[team]}${stripSectionCodes(player.name)}§r`;
        player.chatNamePrefix = `${TEAM_COLORS[team]}[${TEAM_NAMES[team]}]§r `;
        player.chatNameSuffix = "§r";
      } catch {
        // 忽略
      }
      setOverheadTag(
        player,
        TEAM_NAMES[team],
        team === "red" ? TAG_COLORS.teamRed : TAG_COLORS.teamBlue,
      );
      player.sendMessage(
        `§6${MODE_NAMES[session.mode]}§r §7· §f你是 ${TEAM_COLORS[team]}${TEAM_NAMES[team]}\n` +
          `§7${MODE_RULES[session.mode]}\n` +
          `§7目标 §e${targetText(session)} §7· 时限 §e${Math.round(cfg.raceTimeLimitSeconds / 60)} 分钟` +
          `\n§7运算卡上限 §e${session.cardLimit} 张`,
      );
    });
  }

  runtime.announce(
    roomId,
    `§6=== 数战数决 §7· §e${MODE_NAMES[mode]} ===\n` +
      `§c红队 §f${red.size} 人 §7vs §9蓝队 §f${blue.size} 人\n` +
      `§7目标 §e${targetText(session)}§7,${MODE_RULES[mode]}\n` +
      (mode === "exact"
        ? `§7定值容差会随时间从 §e0§7 逐步放宽到 §e±${session.toleranceMax}§7。\n` +
          "§7本模式场地额外刷新 §e±5 / ×5 / ÷5 / 对50取反 / 对100取反§7(开局已保底刷新)。\n"
        : "") +
      `§7每人最多持有 §e${session.cardLimit}§7 张运算卡。\n` +
      "§7开局 3 秒倒计时内不能移动…",
  );
  lockMovement(players);
  // 数字定值:开局保底刷新 ±5/×5/÷5 与 对50/对100取反,保证新道具一定出现在场上
  refillItems(
    runtime,
    session,
    4,
    mode === "exact" ? EXACT_GUARANTEE_POOLS : [],
  );
  renderAllHud(runtime, session);
}

// ===================== 道具刷新(与数字炸弹同套台座) =====================

function refillItems(
  runtime: MinigameRuntime,
  session: RaceSession,
  maxSpawn = 2,
  guaranteePools: [ItemId, number][][] = [],
): void {
  const cfg = getCfg();
  const dim = runtime.roomDim(session.roomId);
  const pads = itemPads(cfg);
  const center = arenaCenterXZ(cfg);
  const players = session.red.size + session.blue.size;
  const target = Math.min(
    pads.length,
    Math.max(
      1,
      cfg.itemBaseCount + Math.floor((players * cfg.itemPerPlayers) / 2),
    ),
  );
  const current = countFieldItems(
    dim,
    { x: center.x + 0.5, y: cfg.floorY + 1, z: center.z + 0.5 },
    cfg.arenaRadius + 2,
  );
  if (current >= target) return;
  const fallback = session.mode === "exact" ? RACE_POOL : undefined;
  const freePads = shuffle(pads).filter((pad) => !padHasItem(dim, pad));
  let spawned = 0;
  const spawnFrom = (pool: [ItemId, number][]): boolean => {
    while (freePads.length > 0) {
      const pad = freePads.shift() as Vector3;
      if (spawnRandomItem(dim, pad, pool, fallback)) return true;
    }
    return false;
  };
  // 保底:先放指定的新道具组(例如 ±5 与 对50/100取反),确保开局就能看到
  for (const pool of guaranteePools) {
    if (spawned >= maxSpawn || current + spawned >= target) return;
    if (spawnFrom(pool)) spawned++;
  }
  const pool = session.mode === "exact" ? EXACT_POOL : RACE_POOL;
  while (spawned < maxSpawn && current + spawned < target && freePads.length > 0) {
    const pad = freePads.shift() as Vector3;
    if (spawnRandomItem(dim, pad, pool, fallback)) spawned++;
  }
}

// ===================== 分数变化与胜负 =====================

function broadcastScores(runtime: MinigameRuntime, session: RaceSession): void {
  const tol = currentTolerance(session);
  const targetPart =
    session.mode === "exact"
      ? `§f目标 §e${session.target}§8(±${tol})`
      : `§f目标 §e${session.target}`;
  const text = `§c红队 §f${session.scores.red} §7| §9蓝队 §f${session.scores.blue} §7| ${targetPart}`;
  for (const player of runtime.roomPlayers(session.roomId)) {
    if (!player) continue;
    actionBar(player, text);
  }
}

function checkWin(
  runtime: MinigameRuntime,
  session: RaceSession,
  team: TeamId,
): boolean {
  const score = session.scores[team];
  if (session.mode === "tug") {
    if (score < session.target) return false;
    finishRaceSession(runtime, session, team, "达到目标分");
    return true;
  }
  // 数字定值:落在「目标 ± 当前容差」窗口内即胜
  const tolerance = currentTolerance(session);
  const distance = Math.abs(score - session.target);
  if (distance > tolerance) {
    // 超出窗口时提示往回修正(每队只提示一次)
    if (score > session.target + tolerance && !session.overTargetHinted[team]) {
      session.overTargetHinted[team] = true;
      runtime.announce(
        session.roomId,
        `§e${TEAM_NAMES[team]}§7 已超出定值窗口(目标 §e${session.target}§7 当前容差 §e±${tolerance}§7,当前 §f${score}§7),需要靠 ÷、- 往回修正!`,
      );
    }
    return false;
  }
  session.overTargetHinted[team] = false;
  finishRaceSession(
    runtime,
    session,
    team,
    score === session.target ? "精确命中" : "进入定值窗口",
  );
  return true;
}

/** 作用到某队分数上;返回是否触发结算 */
function applyScore(
  runtime: MinigameRuntime,
  session: RaceSession,
  team: TeamId,
  nextScore: number,
): void {
  const score = Math.max(0, Math.min(1_000_000, Math.floor(nextScore)));
  session.scores[team] = score;
  broadcastScores(runtime, session);
  renderAllHud(runtime, session);
  if (session.phase === "running") {
    checkWin(runtime, session, team);
  }
}

// ===================== 结算 =====================

function finishRaceSession(
  runtime: MinigameRuntime,
  session: RaceSession,
  winner: TeamId | undefined,
  reason: string,
): void {
  if (session.phase === "ending") return;
  session.phase = "ending";
  const cfg = getCfg();
  const redScore = session.scores.red;
  const blueScore = session.scores.blue;
  const title = winner
    ? `§6${TEAM_NAMES[winner]} 获胜!§7(${reason})`
    : "§6双方打平!";
  runtime.announce(
    session.roomId,
    `§6=== ${MODE_NAMES[session.mode]} 结算 ===\n` +
      `${title}\n` +
      `§c红队 §f${redScore} §7| §9蓝队 §f${blueScore} §7| §f目标 §e${session.target}` +
      (session.mode === "exact" ? ` §8(±${currentTolerance(session)})` : ""),
  );
  // 结算庆祝:场地中心彩色爆炸粒子 + 升级音效
  const center = arenaCenterXZ(cfg);
  playWinFx(runtime.roomDim(session.roomId), {
    x: center.x,
    y: cfg.floorY + 1,
    z: center.z,
  });
  for (const player of runtime.roomPlayers(session.roomId)) {
    if (!player) continue;
    const myTeam = teamOf(session, player.id);
    const targetLine =
      session.mode === "exact"
        ? `§7目标 §e${session.target} §7(终局容差 §e±${session.toleranceMax}§7)`
        : `§7目标分 §e${session.target}`;
    renderTextHud(player, `§6数战数决 §7· §e${MODE_NAMES[session.mode]}`, [
      `§c红队 §f${redScore}  §7|  §9蓝队 §f${blueScore}`,
      targetLine,
      winner
        ? `${TEAM_COLORS[winner]}${TEAM_NAMES[winner]}§f 获胜`
        : "§f双方打平",
      myTeam
        ? `§7你是 ${TEAM_COLORS[myTeam]}${TEAM_NAMES[myTeam]}§7 · ${
            winner === myTeam ? "§a胜利" : winner ? "§c失败" : "§7平局"
          }`
        : "",
    ]);
    try {
      player.playSound(
        winner === myTeam ? "random.levelup" : "random.orb",
        { pitch: 1, volume: 1 },
      );
    } catch {
      // 忽略
    }
  }
  runtime.endGame(
    session.roomId,
    "游戏结束",
    `§e${title.replace(/^§6/, "")}`,
  );
  unlockRoomMovement(runtime, session.roomId);
  sessions.delete(session.roomId);
}

// ===================== 每 tick =====================

export function tickRaceSessions(runtime: MinigameRuntime): void {
  for (const [roomId, session] of [...sessions.entries()]) {
    try {
      if (runtime.getPhase(roomId) !== "running") {
        stopRaceSession(runtime, roomId);
        continue;
      }
      tickRaceSession(runtime, session);
    } catch (error) {
      console.warn(`[Bearcade numclash] 团队竞速 tick 异常 room=${roomId}`, error);
    }
  }
}

function tickRaceSession(runtime: MinigameRuntime, session: RaceSession): void {
  const cfg = getCfg();
  const now = system.currentTick;
  const roomPlayers = runtime.roomPlayers(session.roomId);
  if (roomPlayers.length === 0) {
    runtime.endGame(session.roomId, "玩家全部离开");
    sessions.delete(session.roomId);
    return;
  }
  if (session.phase === "ending") return;

  // 开局 3 秒倒计时:冻结移动,结束后正式开始计分与计时
  if (session.phase === "countdown") {
    if (now >= session.countdownEndTick) {
      session.phase = "running";
      unlockMovement(
        roomPlayers.filter((p): p is Player => p !== undefined),
      );
      runtime.announce(
        session.roomId,
        `§a开始!用道具给自己队加分,击打对手给他队“加”不该加的分!`,
      );
      playFor(runtime, session.roomId, "random.levelup", 1.1);
    }
    renderAllHud(runtime, session);
    return;
  }

  // 离场玩家从队伍中移除(断线/回大厅视为放弃)
  const present = new Set(roomPlayers.map((p) => p.id));
  let changed = false;
  for (const team of ["red", "blue"] as TeamId[]) {
    const set = team === "red" ? session.red : session.blue;
    for (const id of [...set]) {
      if (!present.has(id)) {
        set.delete(id);
        changed = true;
      }
    }
  }
  if (changed) {
    runtime.announce(session.roomId, "§7有玩家离开对局,其队伍继续比赛");
    if (session.red.size === 0 || session.blue.size === 0) {
      const winner: TeamId | undefined =
        session.red.size === 0 && session.blue.size === 0
          ? undefined
          : session.red.size === 0
            ? "blue"
            : "red";
      finishRaceSession(runtime, session, winner, "对方队伍无人");
      return;
    }
  }

  // 掉出场地拉回本方出生区
  for (const team of ["red", "blue"] as TeamId[]) {
    const members = teamPlayers(runtime, session, team);
    const spawns = raceSpawnPositions(cfg, team, Math.max(1, members.length));
    members.forEach((player, index) => {
      if (player.location.y < fallY(cfg)) {
        try {
          runtime.teleportPlayer(
            session.roomId,
            player,
            spawns[index] ?? spawns[0],
          );
        } catch {
          // 忽略
        }
      }
    });
  }

  if (now >= session.nextItemTick) {
    session.nextItemTick = now + Math.max(1, cfg.itemSpawnIntervalSeconds) * 20;
    refillItems(runtime, session, 2);
  }

  // 数字定值:容差随本局时间逐级放宽;容差每变大一点都重新判定两队是否已进入窗口
  if (session.mode === "exact") {
    const tolerance = currentTolerance(session);
    if (tolerance > session.lastToleranceValue) {
      session.lastToleranceValue = tolerance;
      const milestone = Math.floor(tolerance / 10) * 10;
      if (milestone > session.lastToleranceAnnounced) {
        session.lastToleranceAnnounced = milestone;
        runtime.announce(
          session.roomId,
          `§e定值条件放宽 §7· 目标 §f${session.target} §7当前容差 §e±${milestone}§7(上限 ±${session.toleranceMax})`,
        );
        playFor(runtime, session.roomId, "note.pling", 1.2);
      }
      for (const team of ["red", "blue"] as TeamId[]) {
        if (checkWin(runtime, session, team)) return;
      }
    }
  }

  session.hudCounter += 1;
  if (session.hudCounter % 5 === 0) {
    renderAllHud(runtime, session);
    // 运算卡持有限制:每 0.5 秒兜底检查一次(pickup 事件即时检查 + 这里兜底)
    for (const player of roomPlayers) {
      if (player) enforcePlayerCardLimit(session, player);
    }
  }

  if (now >= session.endTick) {
    timeUp(runtime, session);
  }
}

function timeUp(runtime: MinigameRuntime, session: RaceSession): void {
  const target = session.target;
  if (session.mode === "tug") {
    if (session.scores.red === session.scores.blue) {
      finishRaceSession(runtime, session, undefined, "时间到,平分");
    } else {
      finishRaceSession(
        runtime,
        session,
        session.scores.red > session.scores.blue ? "red" : "blue",
        "时间到,分数领先",
      );
    }
    return;
  }
  const redDistance = Math.abs(session.scores.red - target);
  const blueDistance = Math.abs(session.scores.blue - target);
  if (redDistance === blueDistance) {
    finishRaceSession(runtime, session, undefined, "时间到,距离相同");
  } else {
    finishRaceSession(
      runtime,
      session,
      redDistance < blueDistance ? "red" : "blue",
      "时间到,更接近目标",
    );
  }
}

// ===================== 道具使用 =====================

export function getRaceSession(roomId: number): RaceSession | undefined {
  return sessions.get(roomId);
}

export function raceHandleSelfUse(
  runtime: MinigameRuntime,
  roomId: number,
  player: Player,
  def: NumItemDef,
): boolean {
  const session = sessions.get(roomId);
  if (!session) return false;
  const team = teamOf(session, player.id);
  if (!team) return true;
  if (session.phase !== "running") return true;
  if (!def.selfUsable) {
    actionBar(player, "§7该道具只能击打他人使用");
    return true;
  }
  if (!def.raceScore) {
    actionBar(player, "§7该道具在本模式中不可用");
    return true;
  }
  consumeMainhandItem(player);
  const before = session.scores[team];
  const after = def.raceScore(before);
  applyScore(runtime, session, team, after);
  try {
    player.sendMessage(
      `§7对你队伍使用了 §f${def.name}§7:分数 §f${before} §7→ §e${after}`,
    );
  } catch {
    // 忽略
  }
  playItemFx(def.id, player.dimension, player.location);
  return true;
}

export function raceHandleHit(
  runtime: MinigameRuntime,
  roomId: number,
  attacker: Player,
  victim: Player,
  def: NumItemDef,
): boolean {
  const session = sessions.get(roomId);
  if (!session) return false;
  const attackerTeam = teamOf(session, attacker.id);
  const victimTeam = teamOf(session, victim.id);
  if (!attackerTeam || !victimTeam) return true;
  if (session.phase !== "running") return true;
  if (!def.hitUsable) return true;
  if (!def.raceScore) {
    actionBar(attacker, "§7该道具在本模式中不可用");
    return true;
  }
  consumeMainhandItem(attacker);
  const before = session.scores[victimTeam];
  const after = def.raceScore(before);
  applyScore(runtime, session, victimTeam, after);
  const relation = attackerTeam === victimTeam ? "队友" : "对方";
  try {
    attacker.sendMessage(
      `§7你对${relation}使用了 §f${def.name}§7,${TEAM_COLORS[victimTeam]}${TEAM_NAMES[victimTeam]}§7 分数 §f${before} §7→ §e${after}`,
    );
    victim.sendMessage(
      `§c你被 §e${stripSectionCodes(attacker.name)} §c使用了 §f${def.name}§c,${TEAM_NAMES[victimTeam]}分数 §f${before} §c→ §e${after}`,
    );
  } catch {
    // 忽略
  }
  // 各族道具的专属粒子 + 音效(以受击者位置为中心;对调类双方都播)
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
  return true;
}

// ===================== 运算卡持有限制 =====================

/** 把玩家的运算卡限制到本局上限;超限时随机清理并提示 */
function enforcePlayerCardLimit(session: RaceSession, player: Player): void {
  const removed = enforceCardLimit(player, session.cardLimit);
  if (removed <= 0) return;
  try {
    player.sendMessage(
      `§7运算卡最多持有 §e${session.cardLimit}§7 张,已随机清理 §e${removed}§7 张`,
    );
    player.playSound("random.pop", { pitch: 0.8, volume: 0.6 });
  } catch {
    // 忽略
  }
}

/** 拾取到运算卡后立即检查持有限制(供 game.ts 的 entityItemPickup 调用) */
export function raceEnforceCardLimit(roomId: number, player: Player): void {
  const session = sessions.get(roomId);
  if (!session) return;
  if (session.phase === "ending") return;
  enforcePlayerCardLimit(session, player);
}

// ===================== HUD =====================

function renderAllHud(runtime: MinigameRuntime, session: RaceSession): void {
  const left = secondsLeft(session);
  const tolerance = currentTolerance(session);
  const countdown = Math.max(
    0,
    (session.countdownEndTick - system.currentTick) / 20,
  );
  for (const player of runtime.roomPlayers(session.roomId)) {
    if (!player) continue;
    const team = teamOf(session, player.id);
    let hint: string | undefined;
    if (session.phase === "countdown") {
      hint = `§e准备开始 §f${Math.max(0, Math.ceil(countdown))} §e秒 §8(倒计时内不能移动)`;
    } else if (team && session.mode === "exact") {
      const score = session.scores[team];
      const distance = Math.abs(score - session.target);
      if (distance <= tolerance && tolerance > 0) {
        hint = "§a已在定值窗口内!";
      } else if (score > session.target + tolerance) {
        hint = `§c超出窗口 ${score - session.target - tolerance} 点,需要往回修正`;
      } else if (distance <= Math.max(10, tolerance + 20)) {
        hint = "§e接近定值窗口,小心超分";
      }
    } else if (team && session.mode === "tug") {
      const remaining = session.target - session.scores[team];
      if (remaining > 0 && remaining <= 100) {
        hint = `§e还差 ${remaining} 分到达目标`;
      }
    }
    if (session.phase === "ending") {
      hint = "§6对局结束,正在结算…";
    }
    renderRaceHud(player, {
      mode: session.mode,
      redScore: session.scores.red,
      blueScore: session.scores.blue,
      target: session.target,
      tolerance: session.mode === "exact" ? tolerance : undefined,
      secondsLeft: left,
      myTeam: team,
      hint,
    });
    renderRaceActionBar(player, {
      redScore: session.scores.red,
      blueScore: session.scores.blue,
      target: session.target,
      tolerance: session.mode === "exact" ? tolerance : undefined,
      secondsLeft: left,
      myTeam: team,
      countdownSeconds: session.phase === "countdown" ? countdown : undefined,
    });
  }
}

// ===================== 清理 =====================

export function stopRaceSession(runtime: MinigameRuntime, roomId: number): void {
  const session = sessions.get(roomId);
  if (!session) return;
  sessions.delete(roomId);
  unlockRoomMovement(runtime, roomId);
  const cfg = getCfg();
  clearFieldItems(
    runtime.roomDim(roomId),
    {
      x: Math.round(cfg.arenaCenter.x),
      y: cfg.floorY + 1,
      z: Math.round(cfg.arenaCenter.z),
    },
    cfg.arenaRadius + 4,
  );
  for (const player of runtime.roomPlayers(roomId)) {
    if (!player) continue;
    removeOverheadTag(player.id);
    clearHud(player);
    clearActionBar(player);
    try {
      player.nameTag = player.name;
      player.chatNamePrefix = undefined;
      player.chatNameSuffix = undefined;
    } catch {
      // 忽略
    }
  }
}

export function hasRaceSession(roomId: number): boolean {
  return sessions.has(roomId);
}
