import {
  system,
  world,
  GameMode,
  type Player,
} from "@minecraft/server";
import type { MinigameHooks } from "../../shared/minigame-core/types";
import { stripSectionCodes } from "../../shared/minigame-core/text";
import type { MinigameRuntime } from "../../shared/minigame-core/runtime";
import {
  clearHudTitle,
  ensureObjective as ensureHudObjective,
  hudMessage,
  releaseObjective,
  scoreToken,
  setHudTitle,
  setObjectiveScore,
} from "../../shared/minigame-core/scoreboardHud";
import { getBridgeConfig, openBridgeConfig } from "./bridge-config";
import { applyLoadout, clearPlayerInventory } from "./loadout";
import {
  BRIDGE_WOOLS,
  SPAWN_PROTECT_RADIUS,
} from "./config";

type Team = "red" | "blue";

interface CoreRegion {
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
}

interface Session {
  teams: { red: string[]; blue: string[] };
  scores: { red: number; blue: number };
  target: number;
  roundActive: boolean;
  placedBlocks: Set<string>;
}

const sessions = new Map<number, Session>();

function objectiveId(roomId: number): string {
  return `bearcade:bw_score_${roomId}`;
}

function teamName(team: Team): string {
  return team === "red" ? "红队" : "蓝队";
}

function teamColor(team: Team): string {
  return team === "red" ? "§c" : "§9";
}

/** 玩家名字染色:头顶名牌(nameTag)与聊天名字(chatNamePrefix/Suffix) */
function setTeamName(player: Player, team?: Team): void {
  if (team) {
    player.nameTag = `${teamColor(team)}${stripSectionCodes(player.name)}§r`;
    player.chatNamePrefix = teamColor(team);
    player.chatNameSuffix = "§r";
  } else {
    player.nameTag = player.name;
    player.chatNamePrefix = undefined;
    player.chatNameSuffix = undefined;
  }
}

function teamOf(session: Session, playerId: string): Team | undefined {
  if (session.teams.red.includes(playerId)) return "red";
  if (session.teams.blue.includes(playerId)) return "blue";
  return undefined;
}

function playerName(
  runtime: MinigameRuntime,
  roomId: number,
  playerId: string,
): string {
  return stripSectionCodes(
    runtime.roomPlayers(roomId).find((p) => p.id === playerId)?.name ??
      playerId,
  );
}

function teamScoreName(roomId: number, team: Team): string {
  return team === "red" ? `bw_r${roomId}` : `bw_b${roomId}`;
}

function ensureObjective(roomId: number, target: number): void {
  // 分数数据仅作 rawtext score 数据源,不再占用全局 Sidebar 显示槽
  ensureHudObjective(
    objectiveId(roomId),
    `急速战桥 · 目标 ${target} 分`,
  );
}

function setScore(roomId: number, participant: string, score: number): void {
  const objective = world.scoreboard.getObjective(objectiveId(roomId));
  if (objective) setObjectiveScore(objective, participant, score);
}

function refreshScoreboard(roomId: number, session: Session): void {
  setScore(roomId, teamScoreName(roomId, "red"), session.scores.red);
  setScore(roomId, teamScoreName(roomId, "blue"), session.scores.blue);
}

function clearFieldEntities(
  runtime: MinigameRuntime,
  roomId: number,
): void {
  for (const entity of runtime.roomDim(roomId).getEntities()) {
    if (entity.typeId === "minecraft:player") continue;
    try {
      entity.remove();
    } catch (error) {
      console.warn(
        `[Bearcade bridgewar] 清理实体失败(${entity.typeId})`,
        error,
      );
    }
  }
}

function clearPlacedBlocks(
  runtime: MinigameRuntime,
  roomId: number,
  session: Session,
): void {
  const dim = runtime.roomDim(roomId);
  for (const key of [...session.placedBlocks]) {
    const [x, y, z] = key.split(",").map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      session.placedBlocks.delete(key);
      continue;
    }
    try {
      const block = dim.getBlock({ x, y, z });
      if (block && BRIDGE_WOOLS.includes(block.typeId)) {
        dim.setBlockType({ x, y, z }, "minecraft:air");
      }
      session.placedBlocks.delete(key);
    } catch (error) {
      console.warn(`[Bearcade bridgewar] 清除本回合搭桥方块失败 ${key}`, error);
    }
  }
}

function teamSpawn(team: Team) {
  const cfg = getBridgeConfig();
  return team === "red" ? cfg.redSpawn : cfg.blueSpawn;
}

function isInside(
  region: CoreRegion,
  location: { x: number; y: number; z: number },
  extraHeight = 0,
): boolean {
  const x = Math.floor(location.x);
  const y = Math.floor(location.y);
  const z = Math.floor(location.z);
  return (
    x >= region.from.x &&
    x <= region.to.x &&
    y >= region.from.y &&
    y <= region.to.y + extraHeight &&
    z >= region.from.z &&
    z <= region.to.z
  );
}

function inMapBoundary(location: { x: number; y: number; z: number }): boolean {
  const boundary = getBridgeConfig().mapBoundary;
  return (
    location.x >= boundary.from.x &&
    location.x <= boundary.to.x &&
    location.y >= boundary.from.y &&
    location.y <= boundary.to.y &&
    location.z >= boundary.from.z &&
    location.z <= boundary.to.z
  );
}

function isInProtectedZone(
  location: { x: number; y: number; z: number },
): boolean {
  const cfg = getBridgeConfig();
  // 得分要落进洞里,放置保护还要覆盖洞口和上方通行空间。
  if (isInside(cfg.redCore, location, 3) || isInside(cfg.blueCore, location, 3)) {
    return true;
  }
  for (const spawn of [cfg.redSpawn, cfg.blueSpawn]) {
    if (
      Math.abs(location.x - spawn.x) <= SPAWN_PROTECT_RADIUS &&
      Math.abs(location.y - spawn.y) <= SPAWN_PROTECT_RADIUS &&
      Math.abs(location.z - spawn.z) <= SPAWN_PROTECT_RADIUS
    ) {
      return true;
    }
  }
  return false;
}

function updateHud(
  runtime: MinigameRuntime,
  roomId: number,
  session: Session,
): void {
  const objective = world.scoreboard.getObjective(objectiveId(roomId));
  for (const player of runtime.roomPlayers(roomId)) {
    const team = teamOf(session, player.id);
    if (!team) continue;
    setHudTitle(
      player,
      hudMessage([
        { text: "§e急速战桥§r 目标 " },
        { text: String(session.target) },
        { text: "\n" },
        { text: "§c红 " },
        objective
          ? scoreToken(teamScoreName(roomId, "red"), objectiveId(roomId))
          : { text: String(session.scores.red) },
        { text: "  §9蓝 " },
        objective
          ? scoreToken(teamScoreName(roomId, "blue"), objectiveId(roomId))
          : { text: String(session.scores.blue) },
        { text: "\n" },
        { text: `${teamColor(team)}${teamName(team)}§r` },
      ]),
    );
  }
}

async function startRound(
  runtime: MinigameRuntime,
  roomId: number,
  session: Session,
): Promise<void> {
  // 阶段守卫:quit/强制中止后 phase 已离开 running(玩家已送回大厅),
  // 已排队的回合开始必须跳过,否则会出现"空房回合开始"与重置竞态
  if (
    runtime.getPhase(roomId) !== "running" ||
    sessions.get(roomId) !== session
  ) {
    return;
  }
  try {
    clearPlacedBlocks(runtime, roomId, session);
    clearFieldEntities(runtime, roomId);
    await runtime.resetRoom(roomId);
    // 玩家可能在异步复制模板时离开并触发结算;旧回合不可再把玩家拉回场内。
    if (
      runtime.getPhase(roomId) !== "running" ||
      sessions.get(roomId) !== session
    ) {
      return;
    }
    session.roundActive = true;

    for (const player of runtime.roomPlayers(roomId)) {
      const team = teamOf(session, player.id);
      if (!team) continue;
      // 对局内用生存模式,方块限制由 before 事件(羊毛/边界/保护区)控制
      player.setGameMode(GameMode.Survival);
      runtime.teleportPlayer(roomId, player, teamSpawn(team));
      // 死亡时在己方基地复活,避免回到大厅触发少人结束
      player.setSpawnPoint({
        dimension: runtime.roomDim(roomId),
        x: teamSpawn(team).x,
        y: teamSpawn(team).y,
        z: teamSpawn(team).z,
      });
      applyLoadout(team, player);
      setTeamName(player, team);
    }

    runtime.announce(
      roomId,
      `§a回合开始!红队 ${session.teams.red.length} 人 / 蓝队 ${session.teams.blue.length} 人,冲进对方核心区得分!`,
    );
    updateHud(runtime, roomId, session);
  } catch (error) {
    // 回合场地重置失败:结束本局,避免 roundActive=false 导致房间永久卡在 running
    console.warn(`[Bearcade bridgewar] 回合开始失败 room=${roomId}`, error);
    try {
      runtime.endGame(
        roomId,
        "回合重置失败",
        "§c回合场地重置失败,游戏结束",
      );
    } catch {
      // 状态可能已被其他路径置为 resetting,忽略
    }
  }
}

function scoreRound(
  runtime: MinigameRuntime,
  roomId: number,
  session: Session,
  team: Team,
): void {
  if (!session.roundActive) return;
  session.roundActive = false;
  session.scores[team] += 1;
  refreshScoreboard(roomId, session);
  runtime.announce(
    roomId,
    `${teamColor(team)}${teamName(team)} 得分!比分 ${session.scores.red}:${session.scores.blue}`,
  );

  if (session.scores[team] >= session.target) {
    runtime.endGame(
      roomId,
      "游戏结束",
      `${teamColor(team)}${teamName(team)} 获胜!比分 ${session.scores.red}:${session.scores.blue}`,
    );
    return;
  }
  system.run(() => {
    if (
      runtime.getPhase(roomId) !== "running" ||
      sessions.get(roomId) !== session
    ) {
      return;
    }
    clearPlacedBlocks(runtime, roomId, session);
    clearFieldEntities(runtime, roomId);
    for (const player of runtime.roomPlayers(roomId)) {
      const playerTeam = teamOf(session, player.id);
      if (!playerTeam) continue;
      player.setGameMode(GameMode.Survival);
      runtime.teleportPlayer(roomId, player, teamSpawn(playerTeam));
      player.setSpawnPoint({
        dimension: runtime.roomDim(roomId),
        x: teamSpawn(playerTeam).x,
        y: teamSpawn(playerTeam).y,
        z: teamSpawn(playerTeam).z,
      });
      applyLoadout(playerTeam, player);
      setTeamName(player, playerTeam);
    }
    session.roundActive = true;
    runtime.announce(roomId, "§a新回合开始!双方已回到出生点,桥面已清空。");
    updateHud(runtime, roomId, session);
  });
}

function assignTeams(players: Player[]): Session["teams"] {
  const shuffled = [...players].sort(() => Math.random() - 0.5);
  const half = Math.floor(shuffled.length / 2);
  const teams = {
    red: shuffled.slice(0, half).map((p) => p.id),
    blue: shuffled.slice(half, half * 2).map((p) => p.id),
  };
  // 奇数人数:多出的一人随机分给一队
  if (shuffled.length % 2 === 1) {
    const extra = shuffled[shuffled.length - 1];
    if (Math.random() < 0.5) {
      teams.red.push(extra.id);
    } else {
      teams.blue.push(extra.id);
    }
  }
  return teams;
}

export function makeGameHooks(
  getRuntime: () => MinigameRuntime,
): MinigameHooks {
  return {
    onGameStart(roomId, players) {
      const runtime = getRuntime();
      const session: Session = {
        teams: assignTeams(players),
        scores: { red: 0, blue: 0 },
        target: getBridgeConfig().winScore,
        roundActive: false,
        placedBlocks: new Set(),
      };
      sessions.set(roomId, session);
      ensureObjective(roomId, session.target);
      refreshScoreboard(roomId, session);

      const redNames = session.teams.red
        .map((id) => playerName(runtime, roomId, id))
        .join("、");
      const blueNames = session.teams.blue
        .map((id) => playerName(runtime, roomId, id))
        .join("、");
      runtime.announce(
        roomId,
        `§a队伍分配:§c红队:${redNames} §r/ §9蓝队:${blueNames}`,
      );
      void startRound(runtime, roomId, session);
    },
    onBeforeReset(roomId) {
      const runtime = getRuntime();
      const session = sessions.get(roomId);
      if (session) clearPlacedBlocks(runtime, roomId, session);
      for (const player of runtime.roomPlayers(roomId)) {
        clearPlayerInventory(player);
        player.setGameMode(GameMode.Adventure);
        setTeamName(player);
        // 重置对局内设置的队伍出生点重生点,结束后回默认(大厅)
        try {
          player.setSpawnPoint(undefined);
        } catch {
          // 忽略,不影响重置流程
        }
      }
      for (const player of runtime.roomPlayers(roomId)) {
        clearHudTitle(player);
      }
      sessions.delete(roomId);
      releaseObjective(objectiveId(roomId));
    },
    canPlace(event, roomId) {
      const session = sessions.get(roomId);
      if (!session || !session.roundActive) return false;
      const loc = event.block.location;
      if (!inMapBoundary(loc)) return false;
      const typeId = event.permutationToPlace.type.id;
      if (!BRIDGE_WOOLS.includes(typeId)) return false;
      if (isInProtectedZone(loc)) return false;
      return true;
    },
    canBreak(event, roomId) {
      const session = sessions.get(roomId);
      if (!session || !session.roundActive) return false;
      return (
        BRIDGE_WOOLS.includes(event.block.typeId) &&
        inMapBoundary(event.block.location)
      );
    },
    openConfig(player) {
      openBridgeConfig(player, getRuntime());
    },
  };
}

export function initBridgeWar(getRuntime: () => MinigameRuntime): void {
  // 记录允许放置的红/蓝羊毛,得分后立即只清除本局搭出的桥。
  world.afterEvents.playerPlaceBlock.subscribe((event) => {
    const runtime = getRuntime();
    const roomId = runtime.roomIdFromDimension(event.dimension.id);
    if (roomId === undefined) return;
    const session = sessions.get(roomId);
    const block = event.block;
    if (
      !session?.roundActive ||
      !BRIDGE_WOOLS.includes(block.typeId) ||
      !inMapBoundary(block.location)
    ) {
      return;
    }
    const loc = block.location;
    session.placedBlocks.add(`${Math.floor(loc.x)},${Math.floor(loc.y)},${Math.floor(loc.z)}`);
  });

  // 死亡复活:回基地、回满血、应用装备
  world.afterEvents.playerSpawn.subscribe((event) => {
    const runtime = getRuntime();
    const roomId = runtime.roomIdFromDimension(event.player.dimension.id);
    if (roomId === undefined) return;
    const session = sessions.get(roomId);
    if (!session) return;
    const team = teamOf(session, event.player.id);
    if (!team) return;
    const player = event.player;
    player.setGameMode(GameMode.Survival);
    runtime.teleportPlayer(roomId, player, teamSpawn(team));
    applyLoadout(team, player);
    setTeamName(player, team);
  });

  // 取消友军伤害(同房间同队伍玩家互相攻击不造成伤害)
  world.beforeEvents.entityHurt.subscribe((event) => {
    const attacker = event.damageSource?.damagingEntity;
    const victim = event.hurtEntity;
    if (
      !attacker ||
      attacker.typeId !== "minecraft:player" ||
      victim.typeId !== "minecraft:player"
    ) {
      return;
    }
    const runtime = getRuntime();
    const roomId = runtime.roomIdFromDimension(victim.dimension.id);
    if (roomId === undefined) return;
    const session = sessions.get(roomId);
    if (!session) return;
    // 回合结束到下一回合开始之间禁止玩家互相造成伤害
    if (!session.roundActive) {
      event.cancel = true;
      return;
    }
    const victimTeam = teamOf(session, victim.id);
    const attackerTeam = teamOf(session, attacker.id);
    if (victimTeam && victimTeam === attackerTeam) {
      event.cancel = true;
    }
  });

  // 虚空复活 / 核心区得分 / actionbar
  system.runInterval(() => {
    const runtime = getRuntime();
    for (const [roomId, session] of [...sessions.entries()]) {
      try {
        const players = runtime.roomPlayers(roomId);
        const present = new Set(players.map((p) => p.id));
        if (
          !session.teams.red.some((id) => present.has(id)) ||
          !session.teams.blue.some((id) => present.has(id))
        ) {
          runtime.endGame(roomId, "队伍无人", "§c有一方队伍已无人,游戏结束");
          continue;
        }

        for (const player of players) {
          const team = teamOf(session, player.id);
          if (!team) continue;
          // 虚空判定跟随地图最低层(模板下沿 -10),不再写死 -20
          const voidY = getBridgeConfig().mapBoundary.from.y - 10;
          if (player.location.y < voidY) {
            player.kill();
            player.sendMessage("§c你掉入虚空,已被击杀");
            continue;
          }
          const cfg = getBridgeConfig();
          const ownCore = team === "red" ? cfg.redCore : cfg.blueCore;
          if (isInside(ownCore, player.location)) {
            runtime.teleportPlayer(roomId, player, teamSpawn(team));
            player.sendMessage("§c你进入了己方核心区,已传送回出生点");
            continue;
          }
          // 回合结束到下一回合开始之间禁止得分
          if (session.roundActive) {
            const core =
              team === "red" ? cfg.blueCore : cfg.redCore;
            if (isInside(core, player.location)) {
              void scoreRound(runtime, roomId, session, team);
            }
          }
        }
        updateHud(runtime, roomId, session);
      } catch (error) {
        console.warn(
          `[Bearcade bridgewar] 对局 tick 异常 room=${roomId}`,
          error,
        );
      }
    }
  }, 10);
}
