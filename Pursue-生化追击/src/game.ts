import {
  EnchantmentType,
  EntityComponentTypes,
  EntityDamageCause,
  EquipmentSlot,
  GameMode,
  ItemComponentTypes,
  ItemLockMode,
  ItemStack,
  system,
  world,
  type Entity,
  type EntityEquippableComponent,
  type ItemDyeableComponent,
  type ItemEnchantableComponent,
  type Player,
  type ScoreboardObjective,
  type Vector3,
} from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import {
  clearHudTitle,
  hudMessage,
  setHudTitle,
} from "../../shared/minigame-core/scoreboardHud";
import {
  loadGameConfig,
  saveGameConfig,
} from "../../shared/minigame-core/configStore";
import type { MinigameHooks } from "../../shared/minigame-core/types";
import type { MinigameRuntime } from "../../shared/minigame-core/runtime";
import {
  GAME_ID,
  PREP_SPAWN,
  PURSUE_CONFIG_DEFAULTS,
  ROOM_COUNT,
  type PursueConfig,
  type PursuePos,
} from "./config";
import {
  CLASS_JOBS,
  CLASS_SELECTORS,
  DOORS,
  EXIT_CHECK,
  HUMAN_SPAWN,
  RESPAWN_POINTS,
  TAG_DISPLAY,
  TAG_GAME,
  TAG_HUMAN,
  TAG_SPECTATOR,
  TAG_ZOMBIE,
  ZOMBIE_SPAWN,
  initialZombieCount,
  type JobId,
  type Team,
} from "./rules";
import {
  ensureClassSelectorBlocks,
  ensureGunDisplays,
  openDoor,
  placeClosedDoors,
} from "./map";

const TICK_INTERVAL = 5;
const HUD_INTERVAL = 20;
const CLASS_CHECK_INTERVAL = 10;
const INFECTION_FREEZE_TICKS = 8;
// 虚拟准星渲染开关:玩家实体 render controller 读取该计分板(1=显示)。
const CROSSHAIR_OBJECTIVE = "pursue_crosshair";
const EXIT_BLOCK: PursuePos = { x: EXIT_CHECK.x, y: EXIT_CHECK.y + 1, z: EXIT_CHECK.z };
const FIRE_INTERVAL_TICKS: Record<JobId, number> = {
  1: 0,
  2: 3,
  3: 3,
  4: 0,
  5: 2,
};
const PELLETS_PER_SHOT: Record<JobId, number> = {
  1: 12,
  2: 1,
  3: 1,
  4: 12,
  5: 1,
};
const RELOAD_TICKS: Record<JobId, number> = {
  1: 50,
  2: 60,
  3: 90,
  4: 55,
  5: 45,
};
const MUZZLE_PARTICLE_BY_JOB: Record<JobId, string> = {
  1: "bearcade:pursue_m590shoot1",
  2: "bearcade:pursue_hk416shoot1",
  3: "bearcade:pursue_m249shoot1",
  4: "bearcade:pursue_m590shoot1",
  5: "bearcade:pursue_mp5shoot1",
};
// 每发子弹的水平/垂直击退强度(M249 单独在命中逻辑里处理)。
const KNOCKBACK_BY_JOB: Record<JobId, { horizontal: number; vertical: number }> = {
  1: { horizontal: 0.85, vertical: 0.28 },
  2: { horizontal: 0.4, vertical: 0.14 },
  3: { horizontal: 0, vertical: 0 },
  4: { horizontal: 0.95, vertical: 0.32 },
  5: { horizontal: 0.28, vertical: 0.1 },
};

type RoundPhase = "gate_wait" | "gate_timer" | "plane_wait" | "escape" | "finished";

interface PlayerRoundState {
  playerId: string;
  name: string;
  job: JobId;
  team: Team;
  doorTriggers: number;
  infections: number;
  damage: number;
  kills: number;
  escapedOrder?: number;
  escapedTick?: number;
  infectedAtTick?: number;
  lastPosition: PursuePos;
}

interface PursueRound {
  roomId: number;
  startTick: number;
  phase: RoundPhase;
  gateIndex: number;
  deadlineTick?: number;
  escaped: string[];
  winner?: "human" | "zombie";
  ended: boolean;
  nextHudTick: number;
  nextParticleTick: number;
  particleIndex: number;
  zombieReleaseTick: number;
  zombieGateOpen: boolean;
  /** 当前僵尸重生点(随开门逐步向前推进,继承旧图设计)。 */
  respawnPoint: PursuePos;
  players: Map<string, PlayerRoundState>;
}

let getRuntimeRef: (() => MinigameRuntime) | undefined;
let config: PursueConfig = { ...PURSUE_CONFIG_DEFAULTS };
let initialized = false;

const rounds = new Map<number, PursueRound>();
const roundByPlayer = new Map<string, number>();
const prepJobs = new Map<string, JobId>();
const objectives = new Map<string, ScoreboardObjective>();
const nextPrepCheck = new Map<number, number>();
const bulletShooters = new Map<string, string>();
const pendingRespawnPositions = new Map<string, PursuePos>();
const weaponFireRuns = new Map<string, number>();
const weaponReloads = new Set<string>();
// 正在走"脚本致死"流程的玩家,避免同一 tick 多次结算死亡。
const scriptDying = new Set<string>();
// 脚本致死时的击杀归属:死者 id -> 击杀者 id(kill() 的伤害来源不可靠)。
const pendingKillCredits = new Map<string, string>();
// 简介表单打开冷却。
const introOpenedAt = new Map<string, number>();
// 行动栏优先级:大厅选枪提示临时压过其他临时提示。
const actionBarPriorityUntil = new Map<string, number>();
// 选择开启虚拟准星的玩家(默认关闭 = 保留原版准星,绝不擅自隐藏)。
const virtualCrosshairPlayers = new Set<string>();

function getRuntime(): MinigameRuntime {
  if (!getRuntimeRef) {
    throw new Error("Pursue runtime is not initialized");
  }
  return getRuntimeRef();
}

export function getPursueConfig(): PursueConfig {
  return config;
}

export function loadPursueConfig(): PursueConfig {
  const loaded = loadGameConfig<PursueConfig>(GAME_ID, PURSUE_CONFIG_DEFAULTS);
  const legacyPrepSpawn =
    loaded.prepSpawn &&
    loaded.prepSpawn.x === 167 &&
    loaded.prepSpawn.z === 179 &&
    (loaded.prepSpawn.y === 78 || loaded.prepSpawn.y === 96);
  config = {
    ...PURSUE_CONFIG_DEFAULTS,
    ...loaded,
    prepSpawn: legacyPrepSpawn ? PREP_SPAWN : loaded.prepSpawn ?? PREP_SPAWN,
  };
  if (legacyPrepSpawn) saveGameConfig(GAME_ID, config);
  return config;
}

export function savePursueConfig(next: PursueConfig): void {
  config = {
    ...next,
    prepSeconds: Math.max(10, Math.min(180, Math.round(next.prepSeconds))),
    doorSeconds: Math.max(5, Math.min(120, Math.round(next.doorSeconds))),
    planeWaitSeconds: Math.max(10, Math.min(180, Math.round(next.planeWaitSeconds))),
    escapeSeconds: Math.max(10, Math.min(120, Math.round(next.escapeSeconds))),
  };
  saveGameConfig(GAME_ID, config);
  const runtime = getRuntimeRef?.();
  if (runtime) {
    runtime.config.startDelayTicks = config.prepSeconds * 20;
    runtime.config.prepSpawn = config.prepSpawn;
  }
}

export function makePursueHooks(
  getRuntime: () => MinigameRuntime,
): MinigameHooks {
  getRuntimeRef = getRuntime;
  return {
    onGameStart(roomId, players) {
      startRound(roomId, players);
    },
    onBeforeReset(roomId) {
      cleanupRound(roomId);
    },
    onRoomReset(roomId) {
      const dim = getRuntime().roomDim(roomId);
      placeClosedDoors(dim);
      prepareExitBlock(dim);
      ensureGunDisplays(dim);
    },
    canPlace() {
      return false;
    },
    canBreak() {
      return false;
    },
    openConfig(player) {
      openConfigForm(player);
    },
  };
}

export function initPursue(getRuntime: () => MinigameRuntime): void {
  getRuntimeRef = getRuntime;
  if (initialized) return;
  initialized = true;

  world.beforeEvents.entityHurt.subscribe((event) => {
    // 大厅展示物(盔甲架等)不可被击打。
    if (event.hurtEntity.typeId !== "minecraft:player") {
      try {
        if (event.hurtEntity.getTags().includes(TAG_DISPLAY)) {
          event.cancel = true;
        }
      } catch {
        // Entity may already be invalid.
      }
      return;
    }
    const victimId = event.hurtEntity.id;
    const victimRoundId = roundByPlayer.get(victimId);
    if (victimRoundId === undefined) return;
    const round = rounds.get(victimRoundId);
    const victim = round?.players.get(victimId);
    if (!round || !victim || round.phase === "finished") return;

    // 脚本致死流程中的 kill() 需要放行,否则会被下面的"全部转脚本结算"取消。
    if (scriptDying.has(victimId)) return;

    // 摔落伤害统一关闭。
    if (event.damageSource.cause === EntityDamageCause.fall) {
      event.cancel = true;
      return;
    }

    const victimPlayer = event.hurtEntity as Player;
    const sourcePlayer = damageSourcePlayer(event.damageSource);
    const sourceRoundId = sourcePlayer
      ? roundByPlayer.get(sourcePlayer.id)
      : undefined;
    const source =
      sourceRoundId === round.roomId && sourcePlayer
        ? round.players.get(sourcePlayer.id)
        : undefined;

    // 同队免伤。
    if (
      source &&
      source.playerId !== victim.playerId &&
      victim.team === source.team
    ) {
      event.cancel = true;
      return;
    }

    // 对局内玩家的原版伤害全部改为脚本结算(绕过受伤无敌帧/护甲/抗性):
    // 僵尸近战对人类一击必杀,其它来源按原版数值扣血。
    event.cancel = true;
    const damage =
      source?.team === "zombie" && victim.team === "human"
        ? playerMaxHealth(victimPlayer)
        : Math.max(0, event.damage);
    system.run(() => {
      applyScriptDamage(round, victimPlayer, damage, sourcePlayer);
    });
  });

  // 大厅展示物(盔甲架等)不可被交互(点击、换装、骑乘等)。
  world.beforeEvents.playerInteractWithEntity.subscribe((event) => {
    try {
      if (event.target.getTags().includes(TAG_DISPLAY)) {
        event.cancel = true;
      }
    } catch {
      // Entity may already be invalid.
    }
  });

  world.afterEvents.itemStartUse.subscribe((event) => {
    const player = event.source;
    const roundId = roundByPlayer.get(player.id);
    if (roundId === undefined) return;
    const round = rounds.get(roundId);
    const state = round?.players.get(player.id);
    if (!round || !state || round.phase === "finished") return;

    // 槽位 7 的"简介"物品:打开玩法说明表单(人类/僵尸都可看)。
    if (event.itemStack.typeId === "bearcade:pursue_p") {
      openIntroForm(player);
      return;
    }

    // 槽位 8 的准星开关:仅玩家主动选择时才隐藏原版准星。
    if (
      event.itemStack.typeId === "bearcade:pursue_sight" ||
      event.itemStack.typeId === "bearcade:pursue_nosight"
    ) {
      setVirtualCrosshair(
        player,
        event.itemStack.typeId === "bearcade:pursue_nosight",
      );
      return;
    }

    if (state.team !== "human") return;
    const weapon = weaponForItem(event.itemStack.typeId);
    if (!weapon) return;
    stopWeaponFire(player.id);
    if (weapon.mode === "loaded") {
      startWeaponFire(round, player, state, weapon.job);
    } else {
      startWeaponReload(round, player, state, weapon.job);
    }
  });

  world.afterEvents.itemStopUse.subscribe((event) => {
    stopWeaponFire(event.source.id);
  });

  world.afterEvents.projectileHitEntity.subscribe((event) => {
    bulletShooters.delete(event.projectile.id);
  });

  world.afterEvents.entitySpawn.subscribe((event) => {
    const entity = event.entity;
    if (!entity.typeId.startsWith("bearcade:pursue_bullet_")) return;
    const projectileId = entity.id;
    try {
      let nearest: Player | undefined;
      let nearestDistance = 6;
      for (const player of entity.dimension.getPlayers()) {
        const distance = Math.hypot(
          player.location.x - entity.location.x,
          player.location.y - entity.location.y,
          player.location.z - entity.location.z,
        );
        if (distance < nearestDistance) {
          nearest = player;
          nearestDistance = distance;
        }
      }
      if (nearest) {
        bulletShooters.set(projectileId, nearest.id);
        system.runTimeout(() => bulletShooters.delete(projectileId), 120);
      }
    } catch {
      // The projectile may be removed during the same tick.
    }
  });

  world.afterEvents.entityDie.subscribe((event) => {
    const dead = event.deadEntity;
    if (dead.typeId !== "minecraft:player") return;
    const roundId = roundByPlayer.get(dead.id);
    if (roundId === undefined) return;
    const round = rounds.get(roundId);
    const victim = round?.players.get(dead.id);
    if (!round || !victim) return;
    scriptDying.delete(dead.id);
    // kill() 的伤害来源不可靠,优先使用脚本记下的击杀归属。
    const creditedId = pendingKillCredits.get(dead.id);
    pendingKillCredits.delete(dead.id);
    const killer =
      (creditedId ? findPlayer(creditedId) : undefined) ??
      damageSourcePlayer(event.damageSource);
    const attacker = killer ? round.players.get(killer.id) : undefined;
    if (attacker?.team === "human" && victim.team === "zombie") {
      attacker.kills += 1;
    }
    if (victim.team === "human" && round.phase !== "finished") {
      stopWeaponFire(dead.id);
      pendingRespawnPositions.set(dead.id, { ...victim.lastPosition });
      victim.team = "zombie";
      if (attacker?.team === "zombie") attacker.infections += 1;
      announce(
        round.roomId,
        `§a${victim.name} §f死亡后已转化为僵尸。`,
      );
    }
  });

  world.afterEvents.playerSpawn.subscribe((event) => {
    if (event.initialSpawn) return;
    const roundId = roundByPlayer.get(event.player.id);
    if (roundId === undefined) return;
    const round = rounds.get(roundId);
    const state = round?.players.get(event.player.id);
    if (round && state && state.team === "zombie") {
      const deathPosition = pendingRespawnPositions.get(event.player.id);
      system.run(() => {
        pendingRespawnPositions.delete(event.player.id);
        removeRoleTags(event.player);
        event.player.addTag(TAG_GAME);
        event.player.addTag(TAG_ZOMBIE);
        event.player.nameTag = `§a${state.name}`;
        applyZombieLoadout(event.player);
        if (deathPosition) {
          event.player.teleport(deathPosition, {
            dimension: getRuntime().roomDim(round.roomId),
          });
        }
      });
    }
  });

  system.runInterval(tick, TICK_INTERVAL);
}

export function printPursueDiag(player: Player): void {
  const runtime = getRuntimeRef?.();
  if (!runtime) {
    player.sendMessage("§c运行时尚未初始化");
    return;
  }
  const roomId = runtime.roomIdFromDimension(player.dimension.id);
  if (roomId === undefined) {
    player.sendMessage("§c你当前不在生化追击房间维度中");
    return;
  }
  const round = rounds.get(roomId);
  player.sendMessage(
    [
      `§e生化追击房间 ${roomId}`,
      `§f运行时阶段：§b${runtime.getPhase(roomId)}`,
      round
        ? `§f玩法阶段：§b${round.phase}，门 ${round.gateIndex + 1}，僵尸 ${[...round.players.values()].filter((item) => item.team === "zombie").length}，人类 ${[...round.players.values()].filter((item) => item.team === "human").length}`
        : "§7当前没有玩法状态",
      round?.deadlineTick !== undefined
        ? `§f截止 tick：§b${round.deadlineTick}（剩余 ${secondsLeft(round.deadlineTick)} 秒）`
        : "§7没有阶段倒计时",
      `§f已逃生：§b${round?.escaped.length ?? 0}，人口头数：§b${player.dimension.getPlayers().length}`,
    ].join("\n"),
  );
}

interface DamageSourceLike {
  damagingEntity?: Entity;
  damagingProjectile?: Entity;
}

function damageSourcePlayer(source: DamageSourceLike | undefined): Player | undefined {
  if (source?.damagingEntity?.typeId === "minecraft:player") {
    return source.damagingEntity as Player;
  }
  const projectileId = source?.damagingProjectile?.id;
  return projectileId ? findPlayer(bulletShooters.get(projectileId) ?? "") : undefined;
}

interface WeaponSelection {
  job: JobId;
  mode: "loaded" | "empty";
}

function weaponForItem(typeId: string): WeaponSelection | undefined {
  for (const job of Object.values(CLASS_JOBS)) {
    if (typeId === job.gunItem) return { job: job.id, mode: "loaded" };
    if (typeId === job.ammoItem || typeId === job.reserveItem) {
      return { job: job.id, mode: "empty" };
    }
  }
  return undefined;
}

function startWeaponFire(
  round: PursueRound,
  player: Player,
  state: PlayerRoundState,
  jobId: JobId,
): void {
  const job = CLASS_JOBS[jobId];
  fireWeaponShot(round, player, state, jobId);
  const interval = FIRE_INTERVAL_TICKS[jobId];
  if (interval <= 0 || getScoreValue(job.ammoObjective, player, 0) <= 0) return;

  const run = system.runInterval(() => {
    const stillValid =
      player.isValid &&
      roundByPlayer.get(player.id) === round.roomId &&
      !round.ended &&
      state.team === "human" &&
      mainhandType(player) === job.gunItem;
    if (!stillValid || !fireWeaponShot(round, player, state, jobId)) {
      stopWeaponFire(player.id);
    }
  }, interval);
  weaponFireRuns.set(player.id, run);
}

function stopWeaponFire(playerId: string): void {
  const run = weaponFireRuns.get(playerId);
  if (run !== undefined) {
    system.clearRun(run);
    weaponFireRuns.delete(playerId);
  }
}

function fireWeaponShot(
  round: PursueRound,
  player: Player,
  state: PlayerRoundState,
  jobId: JobId,
): boolean {
  if (round.ended || state.team !== "human" || !player.isValid) return false;
  const job = CLASS_JOBS[jobId];
  const ammo = getScoreValue(job.ammoObjective, player, job.loadedAmmo);
  if (ammo <= 0) {
    setScore(job.ammoObjective, player, 0);
    setMainhand(player, job.ammoItem);
    showActionBar(player, `§c${job.name}弹匣已空，按住使用键换弹`);
    return false;
  }

  setScore(job.ammoObjective, player, ammo - 1);
  const view = normalize(player.getViewDirection());
  const pellets = PELLETS_PER_SHOT[jobId];
  for (let index = 0; index < pellets; index++) {
    const direction =
      pellets === 1 ? view : normalize({
        x: view.x + (Math.random() - 0.5) * 0.055,
        y: view.y + (Math.random() - 0.5) * 0.045,
        z: view.z + (Math.random() - 0.5) * 0.055,
      });
    applyWeaponHitscan(round, player, state, jobId, direction);
  }

  try {
    const origin = player.getHeadLocation();
    player.dimension.spawnParticle(MUZZLE_PARTICLE_BY_JOB[jobId], {
      x: origin.x + view.x * 1.1,
      y: origin.y + view.y * 1.1,
      z: origin.z + view.z * 1.1,
    });
    player.playSound(jobId === 2 ? "hk416shoot" : jobId === 3 ? "m249shoot" : jobId === 4 ? "m590shoot" : "mp5shoot");
  } catch {
    // Sound availability can vary while the resource pack is reloading.
  }

  if (ammo - 1 <= 0) {
    setMainhand(player, job.ammoItem);
    stopWeaponFire(player.id);
    showActionBar(player, `§c${job.name}弹匣已空，按住使用键换弹`);
    return false;
  }
  return true;
}

function applyWeaponHitscan(
  round: PursueRound,
  player: Player,
  state: PlayerRoundState,
  jobId: JobId,
  direction: Vector3,
): void {
  const dimension = player.dimension;
  const origin = player.getHeadLocation();
  const hits = dimension
    .getEntitiesFromRay(origin, direction, {
      maxDistance: 80,
      includeLiquidBlocks: true,
    })
    .filter((hit) => hit.entity.typeId === "minecraft:player" && hit.entity.id !== player.id)
    .sort((left, right) => left.distance - right.distance);
  const target = hits[0]?.entity as Player | undefined;
  if (!target) return;
  const targetState = round.players.get(target.id);
  if (!targetState || targetState.team === state.team || targetState.team !== "zombie") {
    return;
  }
  if (state.team !== "human") return;

  if (jobId === 3) {
    try {
      target.applyKnockback(
        { x: direction.x * 5.5, z: direction.z * 5.5 },
        0.7,
      );
    } catch {
      // The target may disconnect at the same tick as the hit.
    }
    return;
  }

  // 击退:不同枪械给不同强度的水平推力(子弹命中不再只扣血)。
  try {
    const knockback = KNOCKBACK_BY_JOB[jobId];
    target.applyKnockback(
      { x: direction.x * knockback.horizontal, z: direction.z * knockback.horizontal },
      knockback.vertical,
    );
  } catch {
    // The target may disconnect at the same tick as the hit.
  }

  try {
    // 伤害由脚本直接结算(无原版受伤冷却/护甲/抗性影响),
    // 每发子弹都会真实扣血,伤害数值即 CLASS_JOBS.damage。
    applyScriptDamage(round, target, CLASS_JOBS[jobId].damage, player);
    dimension.spawnParticle("bearcade:pursue_damage", {
      x: target.location.x,
      y: target.location.y + 1,
      z: target.location.z,
    });
  } catch {
    // The ray can resolve an entity that is removed during the same tick.
  }
}

function startWeaponReload(
  round: PursueRound,
  player: Player,
  state: PlayerRoundState,
  jobId: JobId,
): void {
  if (weaponReloads.has(player.id)) return;
  const job = CLASS_JOBS[jobId];
  const reserve = getScoreValue(job.reserveObjective, player, 0);
  if (reserve <= 0) {
    showActionBar(player, "§c没有备用弹药");
    return;
  }
  weaponReloads.add(player.id);
  showActionBar(player, `§e正在为 ${job.name} 换弹…`);
  system.runTimeout(() => {
    weaponReloads.delete(player.id);
    if (!player.isValid || round.ended || state.team !== "human") return;
    if (mainhandType(player) !== job.ammoItem && mainhandType(player) !== job.reserveItem) {
      return;
    }
    const currentReserve = getScoreValue(job.reserveObjective, player, 0);
    const loaded = Math.min(job.loadedAmmo, currentReserve);
    setScore(job.ammoObjective, player, loaded);
    setScore(job.reserveObjective, player, currentReserve - loaded);
    setMainhand(player, job.gunItem);
    showActionBar(
      player,
      `§a换弹完成：§f${loaded} §7/ §f${currentReserve - loaded}`,
    );
  }, RELOAD_TICKS[jobId]);
}

function mainhandType(player: Player): string | undefined {
  try {
    return (player.getComponent(EntityComponentTypes.Equippable) as EntityEquippableComponent | undefined)
      ?.getEquipment(EquipmentSlot.Mainhand)
      ?.typeId;
  } catch {
    return undefined;
  }
}

function setMainhand(player: Player, typeId: string): void {
  try {
    (player.getComponent(EntityComponentTypes.Equippable) as EntityEquippableComponent | undefined)
      ?.setEquipment(EquipmentSlot.Mainhand, lockedSlotItem(typeId));
  } catch {
    // Ignore a transient inventory write while the player is respawning.
  }
}

function getScoreValue(objectiveId: string, player: Player, fallback: number): number {
  try {
    return objectives.get(objectiveId)?.getScore(player) ?? fallback;
  } catch {
    return fallback;
  }
}

function normalize(vector: Vector3): Vector3 {
  const length = Math.hypot(vector.x, vector.y, vector.z) || 1;
  return {
    x: vector.x / length,
    y: vector.y / length,
    z: vector.z / length,
  };
}

function tick(): void {
  const runtime = getRuntimeRef?.();
  if (!runtime) return;
  for (let roomId = 1; roomId <= ROOM_COUNT; roomId++) {
    const phase = runtime.getPhase(roomId);
    if (phase === "pending") {
      tickPreparation(roomId);
      continue;
    }
    if (phase !== "running") continue;
    const round = rounds.get(roomId);
    if (round) tickRound(round);
  }
}

function tickPreparation(roomId: number): void {
  const runtime = getRuntimeRef?.();
  if (!runtime) return;
  const nextCheck = nextPrepCheck.get(roomId) ?? 0;
  if (system.currentTick < nextCheck) return;
  nextPrepCheck.set(roomId, system.currentTick + CLASS_CHECK_INTERVAL);
  const dim = runtime.roomDim(roomId);
  ensureGunDisplays(dim);
  for (const player of dim.getPlayers()) {
    if (!player.isValid) continue;
    let onSelector = false;
    for (const selector of CLASS_SELECTORS) {
      const location = player.location;
      if (
        Math.hypot(
          location.x - selector.location.x,
          location.z - selector.location.z,
        ) <= 2.2 &&
        Math.abs(location.y - selector.location.y) <= 4
      ) {
        prepJobs.set(player.id, selector.job);
        const job = CLASS_JOBS[selector.job];
        // 选枪提示拥有最高优先级:站在金块上时持续显示,压过弹药/换弹等临时提示。
        showPriorityActionBar(player, `§b已选择：§f${job.name}`, CLASS_CHECK_INTERVAL + 15);
        onSelector = true;
        break;
      }
    }
    if (!onSelector) clearActionBarPriority(player);
  }
}

function startRound(roomId: number, players: Player[]): void {
  const old = rounds.get(roomId);
  if (old) cleanupRound(roomId);

  const orderedPlayers = shuffle(players);
  const zombieCount = initialZombieCount(orderedPlayers.length);
  const zombieIds = new Set(
    orderedPlayers.slice(0, zombieCount).map((player) => player.id),
  );
  const round: PursueRound = {
    roomId,
    startTick: system.currentTick,
    phase: "gate_wait",
    gateIndex: 0,
    escaped: [],
    ended: false,
    nextHudTick: system.currentTick,
    nextParticleTick: system.currentTick + 20,
    particleIndex: 1,
    zombieReleaseTick: system.currentTick + 5 * 20,
    zombieGateOpen: false,
    respawnPoint: { ...RESPAWN_POINTS[0] },
    players: new Map(),
  };

  ensureObjectives();
  for (const player of players) {
    const team: Team = zombieIds.has(player.id) ? "zombie" : "human";
    const selectedJob = prepJobs.get(player.id) ?? 5;
    const state: PlayerRoundState = {
      playerId: player.id,
      name: player.name,
      job: selectedJob,
      team,
      doorTriggers: 0,
      infections: 0,
      damage: 0,
      kills: 0,
      lastPosition:
        team === "human" ? { ...HUMAN_SPAWN } : { ...ZOMBIE_SPAWN },
    };
    round.players.set(player.id, state);
    roundByPlayer.set(player.id, roomId);
    applyRole(player, state, true);
  }
  rounds.set(roomId, round);

  const dim = getRuntime().roomDim(roomId);
  placeClosedDoors(dim);
  ensureClassSelectorBlocks(dim);
  ensureGunDisplays(dim);
  prepareExitBlock(dim, false);
  refillAllAmmo(round);
  setAllSpawnPoints(round, RESPAWN_POINTS[0]);
  runFunction(dim, "path");

  const message = [
    "§c§l生化追击",
    `§f本局共有 §b${players.length} §f名玩家`,
    `§2初始僵尸 §f${zombieCount} §7名，人类 §b${players.length - zombieCount} §7名`,
    "§e僵尸起跑门将在 5 秒后开启。",
    "§e沿粒子路径前往终点，第一名人类登机即宣告人类胜利！",
  ].join("\n");
  announce(roomId, message);
  titleAll(roomId, "§c§l尸潮来袭", "§f战斗，逃亡，存活到终点！");
  updateHud(round);
}

function tickRound(round: PursueRound): void {
  if (round.ended) return;
  const runtime = getRuntimeRef?.();
  if (!runtime) return;
  const dim = runtime.roomDim(round.roomId);
  const players = dim.getPlayers();
  if (players.length === 0) {
    finishRound(round, "zombie", "房间内已无玩家");
    return;
  }
  for (const player of players) {
    const state = round.players.get(player.id);
    if (state?.team === "human") {
      state.lastPosition = { ...player.location };
    }
  }
  if (!round.zombieGateOpen && system.currentTick >= round.zombieReleaseTick) {
    round.zombieGateOpen = true;
    openDoor(dim, -1);
    announce(round.roomId, "§2僵尸起跑门已开启，开始追击！");
    titleAll(round.roomId, "§2§l僵尸出动", "§f人类继续沿路径逃生");
  }
  if (
    round.phase !== "escape" &&
    activeHumans(round, players).length === 0
  ) {
    finishRound(
      round,
      round.winner ?? "zombie",
      "人类已全部感染或离场",
    );
    return;
  }

  if (system.currentTick >= round.nextParticleTick) {
    round.nextParticleTick += 20;
    runFunction(dim, `pulse${round.particleIndex}`);
    round.particleIndex = round.particleIndex >= 3 ? 1 : round.particleIndex + 1;
  }
  if (system.currentTick >= round.nextHudTick) {
    round.nextHudTick += HUD_INTERVAL;
    maintainRoleEffects(round, players);
    updateHud(round);
  }

  if (round.phase === "gate_wait") {
    const door = DOORS[round.gateIndex];
    if (!door) return;
    const candidate = nearestHumanAt(round, players, door.trigger, door.radius);
    if (candidate) {
      const state = round.players.get(candidate.id);
      if (state) state.doorTriggers += 1;
      round.phase = "gate_timer";
      round.deadlineTick = system.currentTick + config.doorSeconds * 20;
      announce(
        round.roomId,
        `§b${safeName(candidate)} §f已抵达${door.name}，将在 §e${config.doorSeconds} 秒§f后开启。`,
      );
      titleAll(
        round.roomId,
        `§e${door.name}已触发`,
        `§f请人类坚守 ${config.doorSeconds} 秒`,
      );
    }
    return;
  }

  if (round.phase === "gate_timer" && tickReached(round.deadlineTick)) {
    const door = DOORS[round.gateIndex];
    if (!door) return;
    openDoor(dim, round.gateIndex);
    setAllSpawnPoints(round, door.respawn);
    refillAllAmmo(round);
    const opened = round.gateIndex + 1;
    announce(
      round.roomId,
      `§a${door.name}已开启，逃生进度 §e${opened}/3§a，子弹已补满！`,
    );
    titleAll(
      round.roomId,
      `§a${door.name}已开启`,
      `§f逃生进度 ${opened}/3，继续前进！`,
    );
    if (round.gateIndex < 2) {
      round.gateIndex += 1;
      round.phase = "gate_wait";
      round.deadlineTick = undefined;
    } else {
      round.phase = "plane_wait";
      round.deadlineTick = system.currentTick + config.planeWaitSeconds * 20;
      applyFinalChase(round, players);
    announce(
      round.roomId,
      `§e三道门已全部开启！逃生进度 3/3，飞机将在 ${config.planeWaitSeconds} 秒后抵达。`,
    );
    }
    return;
  }

  if (round.phase === "plane_wait" && tickReached(round.deadlineTick)) {
    openDoor(dim, 3);
    setExitBlock(dim, true);
    setAllSpawnPoints(round, RESPAWN_POINTS[4]);
    refillAllAmmo(round);
    round.phase = "escape";
    round.deadlineTick = system.currentTick + config.escapeSeconds * 20;
    announce(
      round.roomId,
      `§a飞机已抵达！人类需在 ${config.escapeSeconds} 秒内登上飞机。`,
    );
    titleAll(round.roomId, "§a§l飞机已抵达", "§f第一名登机者将锁定人类胜利");
    return;
  }

  if (round.phase === "escape") {
    for (const player of players) {
      const state = round.players.get(player.id);
      if (state?.team !== "human" || state.escapedOrder !== undefined) continue;
      if (isAtExit(player, dim)) {
        registerEscape(round, player, state);
      }
    }
    if (
      round.players.size > 0 &&
      activeHumans(round, players).length === 0
    ) {
      finishRound(
        round,
        round.winner ?? (round.escaped.length > 0 ? "human" : "zombie"),
        "本局所有玩家均已结算",
      );
      return;
    }
    if (tickReached(round.deadlineTick)) {
      for (const player of players) {
        const state = round.players.get(player.id);
        if (state?.team === "human") {
          convertToZombie(player, state);
        }
      }
      announce(round.roomId, "§4逃生时间结束，未登机的人类已被感染。");
      finishRound(
        round,
        round.winner ?? (round.escaped.length > 0 ? "human" : "zombie"),
        "逃生时间结束",
      );
      return;
    }
    if (activeHumans(round, players).length === 0) {
      finishRound(
        round,
        round.winner ?? "zombie",
        "人类已全部感染",
      );
    }
  }
}

function registerEscape(
  round: PursueRound,
  player: Player,
  state: PlayerRoundState,
): void {
  state.escapedOrder = round.escaped.length + 1;
  state.escapedTick = system.currentTick - round.startTick;
  state.team = "spectator";
  round.escaped.push(player.id);
  if (!round.winner) round.winner = "human";
  removeRoleTags(player);
  player.addTag(TAG_SPECTATOR);
  try {
    player.setGameMode(GameMode.Spectator);
    player.onScreenDisplay.setTitle("§b§l成功逃生", {
      subtitle: `§f你是第 §e${state.escapedOrder} §f名登机者`,
      fadeInDuration: 5,
      stayDuration: 50,
      fadeOutDuration: 10,
    });
  } catch {
    // Ignore transient playback failures.
  }
  announce(
    round.roomId,
    `§b${state.name} §f成功登上飞机，排名 §e${state.escapedOrder} §f！`,
  );
}

function activeHumans(round: PursueRound, players: Player[]): Player[] {
  const ids = new Set(players.map((player) => player.id));
  return players.filter((player) => {
    if (!ids.has(player.id)) return false;
    return round.players.get(player.id)?.team === "human";
  });
}

function nearestHumanAt(
  round: PursueRound,
  players: Player[],
  position: PursuePos,
  radius: number,
): Player | undefined {
  let best: Player | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const player of players) {
    if (round.players.get(player.id)?.team !== "human") continue;
    const distance = Math.hypot(
      player.location.x - position.x,
      player.location.z - position.z,
    );
    if (
      distance <= radius &&
      Math.abs(player.location.y - position.y) <= 12 &&
      distance < bestDistance
    ) {
      best = player;
      bestDistance = distance;
    }
  }
  return best;
}

function isAtExit(player: Player, dimension: ReturnType<MinigameRuntime["roomDim"]>): boolean {
  if (
    Math.hypot(
      player.location.x - EXIT_CHECK.x,
      player.location.z - EXIT_CHECK.z,
    ) > 10
  ) {
    return false;
  }
  try {
    const block = dimension.getBlock({
      x: Math.floor(player.location.x),
      y: Math.floor(player.location.y) - 1,
      z: Math.floor(player.location.z),
    });
    return block?.typeId === "minecraft:gold_block";
  } catch {
    return false;
  }
}

function handleHumanInfection(
  roomId: number,
  victimId: string,
  infectorId: string | undefined,
  position: PursuePos,
): void {
  const round = rounds.get(roomId);
  if (!round || round.phase === "finished") return;
  const player = findPlayer(victimId);
  if (!player) return;
  const victim = round.players.get(victimId);
  if (!victim || victim.team !== "human") return;
  if (
    victim.infectedAtTick !== undefined &&
    system.currentTick - victim.infectedAtTick < INFECTION_FREEZE_TICKS
  ) {
    return;
  }
  victim.infectedAtTick = system.currentTick;
  victim.lastPosition = position;
  const infector = infectorId ? round.players.get(infectorId) : undefined;
  if (infector?.team === "zombie") infector.infections += 1;
  convertToZombie(player, victim);
  try {
    player.teleport(position, { dimension: getRuntime().roomDim(roomId) });
  } catch {
    // Cancelled lethal damage normally leaves the player at this exact spot.
  }
  // 聊天框感染提示:谁感染了谁。
  if (infector?.team === "zombie") {
    announce(roomId, `§2${infector.name} §f感染了 §b${victim.name}§f!`);
  } else {
    announce(roomId, `§2${victim.name} §f已被感染!`);
  }
  titleAll(
    roomId,
    "§c感染扩张",
    `§f${victim.name} 已被感染`,
  );
  const players = getRuntime().roomDim(roomId).getPlayers();
  if (activeHumans(round, players).length === 0) {
    finishRound(round, round.winner ?? "zombie", "人类已全部感染");
  }
}

function convertToZombie(player: Player, state: PlayerRoundState): void {
  if (state.team !== "human") return;
  stopWeaponFire(player.id);
  state.team = "zombie";
  removeRoleTags(player);
  player.addTag(TAG_ZOMBIE);
  player.nameTag = `§a${state.name}`;
  applyZombieLoadout(player);
  // 聊天提示统一在 handleHumanInfection 里发出(带感染来源)。
}

function finishRound(
  round: PursueRound,
  winner: "human" | "zombie",
  reason: string,
): void {
  if (round.ended) return;
  round.ended = true;
  round.phase = "finished";
  round.winner = winner;
  const result = formatResults(round, winner);
  const delay = INFECTION_FREEZE_TICKS;
  system.runTimeout(() => {
    const runtime = getRuntimeRef?.();
    if (!runtime) return;
    runtime.endGame(
      round.roomId,
      reason,
      `§l${winner === "human" ? "§b人类胜利" : "§2僵尸胜利"}\n${result}`,
    );
  }, delay);
}

function formatResults(
  round: PursueRound,
  winner: "human" | "zombie",
): string {
  const players = [...round.players.values()];
  const escaped = round.escaped
    .map((id) => players.find((player) => player.playerId === id))
    .filter((player): player is PlayerRoundState => Boolean(player))
    .slice(0, 3);
  const doors = [...players]
    .filter((player) => player.doorTriggers > 0)
    .sort((a, b) => b.doorTriggers - a.doorTriggers)
    .slice(0, 3);
  const infections = [...players]
    .filter((player) => player.infections > 0)
    .sort((a, b) => b.infections - a.infections)
    .slice(0, 3);
  const damage = [...players]
    .filter((player) => player.damage > 0)
    .sort((a, b) => b.damage - a.damage)
    .slice(0, 3);
  const kills = [...players]
    .filter((player) => player.kills > 0)
    .sort((a, b) => b.kills - a.kills)
    .slice(0, 3);

  const lines = [`§l${winner === "human" ? "§b人类胜利" : "§2僵尸胜利"}`];
  lines.push(
    `§e登机榜：${
      escaped.length
        ? escaped
            .map(
              (player, index) =>
                `${index + 1}. ${player.name}（${formatDuration(player.escapedTick ?? 0)}）`,
            )
            .join("  ")
        : "无人登机"
    }`,
  );
  lines.push(
    `§e开门榜：${leaderboardText(doors, (player) => `${player.doorTriggers} 次`)}`,
  );
  lines.push(
    `§e感染榜：${leaderboardText(infections, (player) => `${player.infections} 人`)}`,
  );
  lines.push(
    `§e伤害榜：${leaderboardText(damage, (player) => `${Math.round(player.damage)} 点`)}`,
  );
  lines.push(
    `§e击杀榜：${leaderboardText(kills, (player) => `${player.kills} 人`)}`,
  );
  return lines.join("\n");
}

function formatDuration(ticks: number): string {
  return `${Math.ceil(ticks / 20)} 秒`;
}

function leaderboardText(
  players: PlayerRoundState[],
  value: (player: PlayerRoundState) => string,
): string {
  if (players.length === 0) return "无记录";
  return players
    .map((player, index) => `${index + 1}. ${player.name} ${value(player)}`)
    .join("  ");
}

function cleanupRound(roomId: number): void {
  const round = rounds.get(roomId);
  const runtime = getRuntimeRef?.();
  if (runtime) {
    const dim = runtime.roomDim(roomId);
    placeClosedDoors(dim);
    prepareExitBlock(dim, false);
    cleanupDynamicEntities(dim);
    for (const player of dim.getPlayers()) resetPlayer(player);
  }
  if (round) {
    for (const playerId of round.players.keys()) {
      stopWeaponFire(playerId);
      weaponReloads.delete(playerId);
      roundByPlayer.delete(playerId);
      prepJobs.delete(playerId);
      pendingRespawnPositions.delete(playerId);
    }
    for (const [projectileId, playerId] of bulletShooters) {
      if (round.players.has(playerId)) bulletShooters.delete(projectileId);
    }
  }
  nextPrepCheck.delete(roomId);
  rounds.delete(roomId);
}

function cleanupDynamicEntities(
  dimension: ReturnType<MinigameRuntime["roomDim"]>,
): void {
  try {
    for (const entity of dimension.getEntities()) {
      if (entity.typeId === "minecraft:player") continue;
      if (entity.typeId === "minecraft:painting") continue;
      try {
        if (entity.getTags().includes(TAG_DISPLAY)) continue;
      } catch {
        // Ignore invalid entities.
      }
      try {
        entity.remove();
      } catch {
        // Ignore entities that unload during cleanup.
      }
    }
  } catch {
    // Room dimension may already be unavailable.
  }
}

function prepareExitBlock(
  dimension: ReturnType<MinigameRuntime["roomDim"]>,
  unlocked = false,
): void {
  try {
    dimension
      .getBlock(EXIT_BLOCK)
      ?.setType(unlocked ? "minecraft:gold_block" : "minecraft:iron_block");
  } catch {
    // Exit block is optional while the arena is not initialized.
  }
  // 旧版撤离点判定比地面高了一格:清掉旧位置残留的悬浮铁/金块(静态房间不会重建地图)。
  try {
    const legacy = {
      x: EXIT_CHECK.x,
      y: EXIT_CHECK.y + 2,
      z: EXIT_CHECK.z,
    };
    const block = dimension.getBlock(legacy);
    if (
      block &&
      (block.typeId === "minecraft:gold_block" ||
        block.typeId === "minecraft:iron_block")
    ) {
      block.setType("minecraft:air");
    }
  } catch {
    // Ignore when the legacy spot is unloaded.
  }
}

function setExitBlock(
  dimension: ReturnType<MinigameRuntime["roomDim"]>,
  unlocked: boolean,
): void {
  prepareExitBlock(dimension, unlocked);
}

function setAllSpawnPoints(round: PursueRound, position: PursuePos): void {
  round.respawnPoint = { ...position };
  const dim = getRuntime().roomDim(round.roomId);
  for (const player of dim.getPlayers()) {
    const state = round.players.get(player.id);
    if (!state || state.team === "spectator") continue;
    try {
      player.setSpawnPoint({
        dimension: dim,
        x: position.x + 0.5,
        y: position.y,
        z: position.z + 0.5,
      });
    } catch {
      // Ignore a player disconnecting during the update.
    }
  }
}

function maintainRoleEffects(round: PursueRound, players: Player[]): void {
  for (const player of players) {
    const state = round.players.get(player.id);
    if (!state) continue;
    try {
      player.addEffect("minecraft:saturation", 100, {
        amplifier: 4,
        showParticles: false,
      });
      if (state.team === "human") {
        const job = CLASS_JOBS[state.job];
        player.addEffect("minecraft:speed", 100, {
          amplifier: job.speedAmplifier,
          showParticles: false,
        });
      } else if (state.team === "zombie" && round.phase !== "gate_wait") {
        player.addEffect("minecraft:speed", 100, {
          amplifier: round.phase === "plane_wait" || round.phase === "escape" ? 1 : 0,
          showParticles: false,
        });
      }
    } catch {
      // Ignore a transient entity state.
    }
  }
}

function applyFinalChase(round: PursueRound, players: Player[]): void {
  for (const player of players) {
    if (round.players.get(player.id)?.team !== "zombie") continue;
    try {
      player.addEffect("minecraft:speed", 400, {
        amplifier: 1,
        showParticles: false,
      });
    } catch {
      // Ignore.
    }
  }
}

function updateHud(round: PursueRound): void {
  const runtime = getRuntimeRef?.();
  if (!runtime) return;
  const players = runtime.roomDim(round.roomId).getPlayers();
  const humans = activeHumans(round, players).length;
  const zombies = players.filter(
    (player) => round.players.get(player.id)?.team === "zombie",
  ).length;
  const openedDoors =
    round.phase === "plane_wait" || round.phase === "escape" || round.phase === "finished"
      ? 3
      : round.gateIndex;
  let line = "";
  if (round.phase === "gate_wait") {
    line = `§e目标 §f${DOORS[round.gateIndex]?.name ?? "下一道门"}`;
  } else if (round.phase === "gate_timer") {
    line = `§e${DOORS[round.gateIndex]?.name ?? "大门"} §f${secondsLeft(round.deadlineTick)}s`;
  } else if (round.phase === "plane_wait") {
    line = `§e飞机 §f${secondsLeft(round.deadlineTick)}s`;
  } else if (round.phase === "escape") {
    line = `§e逃生 §f${secondsLeft(round.deadlineTick)}s`;
  }
  // 右侧 HUD 宽度有限,主动把每行压短,避免长句被裁切/出屏。
  const text = [
    "§c§l生化追击",
    `§f人 §b${humans}  §f尸 §2${zombies}`,
    `§e开门 §f${openedDoors}/3`,
    line,
    `§7${round.winner ? "人类胜利已锁定" : "感染全部 / 登机逃生"}`,
  ].join("\n");
  for (const player of players) {
    const state = round.players.get(player.id);
    let personal = text;
    if (state?.team === "human") {
      const job = CLASS_JOBS[state.job];
      personal += `\n§e${job.name} §f${getScoreValue(job.ammoObjective, player, job.loadedAmmo)}§7/§f${getScoreValue(job.reserveObjective, player, job.reserveAmmo)}`;
    }
    setHudTitle(player, hudMessage([{ text: personal }]), 45);
  }
}

function secondsLeft(deadline: number | undefined): number {
  if (deadline === undefined) return 0;
  return Math.max(0, Math.ceil((deadline - system.currentTick) / 20));
}

function tickReached(deadline: number | undefined): boolean {
  return deadline !== undefined && system.currentTick >= deadline;
}

function applyRole(player: Player, state: PlayerRoundState, teleport: boolean): void {
  player.setGameMode(GameMode.Adventure);
  player.nameTag =
    state.team === "human" ? `§b${state.name}` : state.team === "zombie" ? `§a${state.name}` : state.name;
  removeRoleTags(player);
  player.addTag(TAG_GAME);
  player.addTag(state.team === "human" ? TAG_HUMAN : TAG_ZOMBIE);
  try {
    player.runCommand("effect @s clear");
    player.resetLevel();
    player.addExperience(-player.xpEarnedAtCurrentLevel);
  } catch {
    // Commands are a convenience; component-based setup below is authoritative.
  }
  fillHealth(player);
  if (state.team === "human") applyHumanLoadout(player, state.job);
  else applyZombieLoadout(player);
  if (teleport) {
    const dim = getRuntime().roomDim(roundByPlayer.get(player.id) ?? 1);
    player.teleport(
      state.team === "human" ? HUMAN_SPAWN : ZOMBIE_SPAWN,
      { dimension: dim },
    );
  }
}

function applyHumanLoadout(player: Player, jobId: JobId): void {
  const job = CLASS_JOBS[jobId];
  const inventory = player.getComponent(EntityComponentTypes.Inventory);
  inventory?.container.clearAll();
  const equipment = player.getComponent(
    EntityComponentTypes.Equippable,
  ) as EntityEquippableComponent | undefined;
  equipment?.setEquipment(EquipmentSlot.Head, lockedItem("minecraft:leather_helmet"));
  equipment?.setEquipment(EquipmentSlot.Chest, lockedItem("minecraft:leather_chestplate"));
  equipment?.setEquipment(EquipmentSlot.Legs, lockedItem("minecraft:leather_leggings"));
  equipment?.setEquipment(EquipmentSlot.Feet, lockedItem("minecraft:leather_boots"));
  equipment?.setEquipment(EquipmentSlot.Offhand);

  const container = inventory?.container;
  if (container) {
    container.setItem(0, lockedSlotItem(job.gunItem));
    // 槽位 7:简介;槽位 8:虚拟准星开关(默认关闭,玩家主动开启才隐藏原版准星)。
    container.setItem(7, lockedSlotItem("bearcade:pursue_p"));
    container.setItem(
      8,
      lockedSlotItem(
        virtualCrosshairPlayers.has(player.id)
          ? "bearcade:pursue_sight"
          : "bearcade:pursue_nosight",
      ),
    );
  }
  setScore(
    CROSSHAIR_OBJECTIVE,
    player,
    virtualCrosshairPlayers.has(player.id) ? 1 : 0,
  );
  try {
    player.selectedSlotIndex = 0;
  } catch {
    // selectedSlotIndex can be transiently unavailable while respawning.
  }
  refillAmmo(player, jobId);
}

function applyZombieLoadout(player: Player): void {
  const inventory = player.getComponent(EntityComponentTypes.Inventory);
  inventory?.container.clearAll();
  inventory?.container.setItem(7, lockedSlotItem("bearcade:pursue_p"));
  // 僵尸不参与虚拟准星;如果之前开着,转僵尸时恢复原版准星。
  if (virtualCrosshairPlayers.delete(player.id)) {
    try {
      player.runCommand("hud @s reset crosshair");
    } catch {
      // Ignore.
    }
  }
  setScore(CROSSHAIR_OBJECTIVE, player, 0);
  const equipment = player.getComponent(
    EntityComponentTypes.Equippable,
  ) as EntityEquippableComponent | undefined;
  // 僵尸外观:僵尸头 + 染绿的皮革套,远处一眼能看出阵营。
  // 脚本血量不吃护甲减免,这套只用于辨识。
  equipment?.setEquipment(EquipmentSlot.Head, lockedItem("minecraft:zombie_head"));
  equipment?.setEquipment(
    EquipmentSlot.Chest,
    dyedLeather("minecraft:leather_chestplate"),
  );
  equipment?.setEquipment(
    EquipmentSlot.Legs,
    dyedLeather("minecraft:leather_leggings"),
  );
  equipment?.setEquipment(
    EquipmentSlot.Feet,
    dyedLeather("minecraft:leather_boots"),
  );
  equipment?.setEquipment(EquipmentSlot.Offhand);
  equipment?.setEquipment(EquipmentSlot.Mainhand, zombieSword());
  const roomId = roundByPlayer.get(player.id);
  const state = roomId === undefined ? undefined : rounds.get(roomId)?.players.get(player.id);
  if (state?.team === "zombie") player.nameTag = `§a${state.name}`;
  heal(player);
}

function resetPlayer(player: Player): void {
  try {
    player.getComponent(EntityComponentTypes.Inventory)?.container.clearAll();
    const equipment = player.getComponent(
      EntityComponentTypes.Equippable,
    ) as EntityEquippableComponent | undefined;
    equipment?.setEquipment(EquipmentSlot.Head);
    equipment?.setEquipment(EquipmentSlot.Chest);
    equipment?.setEquipment(EquipmentSlot.Legs);
    equipment?.setEquipment(EquipmentSlot.Feet);
    equipment?.setEquipment(EquipmentSlot.Mainhand);
    equipment?.setEquipment(EquipmentSlot.Offhand);
    player.runCommand("effect @s clear");
    player.resetLevel();
    player.addExperience(-player.xpEarnedAtCurrentLevel);
    player.setSpawnPoint(undefined);
    player.setGameMode(GameMode.Adventure);
    removeRoleTags(player);
    player.nameTag = player.name;
    clearHudTitle(player);
    clearActionBarPriority(player);
    virtualCrosshairPlayers.delete(player.id);
    setScore(CROSSHAIR_OBJECTIVE, player, 0);
    try {
      player.runCommand("hud @s reset crosshair");
    } catch {
      // Ignore.
    }
  } catch {
    // Ignore transient disconnect states.
  }
}

function removeRoleTags(player: Player): void {
  for (const tag of [TAG_HUMAN, TAG_ZOMBIE, TAG_SPECTATOR, TAG_GAME]) {
    try {
      player.removeTag(tag);
    } catch {
      // Ignore.
    }
  }
}

function lockedItem(typeId: string): ItemStack {
  const item = new ItemStack(typeId, 1);
  item.lockMode = ItemLockMode.inventory;
  return item;
}

function lockedSlotItem(typeId: string): ItemStack {
  const item = new ItemStack(typeId, 1);
  item.lockMode = ItemLockMode.slot;
  return item;
}

/**
 * 僵尸近战武器:下界合金剑 + 锋利(取该附魔允许的最高等级)。
 * 伤害不足的部分由 maintainRoleEffects 里的力量效果补足,保证一击必杀。
 */
function zombieSword(): ItemStack {
  const item = new ItemStack("minecraft:netherite_sword", 1);
  try {
    const enchantmentType = new EnchantmentType("sharpness");
    const enchantable = item.getComponent(
      ItemComponentTypes.Enchantable,
    ) as ItemEnchantableComponent | undefined;
    enchantable?.addEnchantment({
      type: enchantmentType,
      level: enchantmentType.maxLevel,
    });
  } catch {
    // 附魔失败时仍然发放普通下界合金剑。
  }
  item.lockMode = ItemLockMode.inventory;
  return item;
}

function heal(player: Player): void {
  try {
    const health = player.getComponent(EntityComponentTypes.Health);
    health?.resetToMaxValue();
    player.addEffect("minecraft:regeneration", 40, {
      amplifier: 4,
      showParticles: false,
    });
  } catch {
    // Ignore transient disconnect states.
  }
}

function fillHealth(player: Player): void {
  try {
    player.getComponent(EntityComponentTypes.Health)?.resetToMaxValue();
    player.addEffect("minecraft:saturation", 72000, {
      amplifier: 4,
      showParticles: false,
    });
    player.addEffect("minecraft:fire_resistance", 72000, {
      amplifier: 0,
      showParticles: false,
    });
  } catch {
    // Ignore.
  }
}

/** 玩家最大生命值(僵尸近战一击必杀时按这个值结算)。 */
function playerMaxHealth(player: Player): number {
  try {
    return player.getComponent(EntityComponentTypes.Health)?.effectiveMax ?? 20;
  } catch {
    return 20;
  }
}

/** 染成"僵尸绿"的皮革护甲:脚本血量不吃护甲减免,这套只是外观。 */
function dyedLeather(typeId: string): ItemStack {
  const item = new ItemStack(typeId, 1);
  try {
    const dyeable = item.getComponent(
      ItemComponentTypes.Dyeable,
    ) as ItemDyeableComponent | undefined;
    if (dyeable) {
      // RGB 取值是 0~1.0(不是 0~255),深绿用于僵尸辨识。
      dyeable.color = {
        red: 48 / 255,
        green: 148 / 255,
        blue: 62 / 255,
      };
    }
  } catch {
    // 染色失败时仍发放原色皮革护甲。
  }
  item.lockMode = ItemLockMode.inventory;
  return item;
}

/** 槽位 7 的"简介"物品:右键/长按打开玩法说明表单。 */
function openIntroForm(player: Player): void {
  const now = system.currentTick;
  const last = introOpenedAt.get(player.id) ?? -100;
  if (now - last < 20) return;
  introOpenedAt.set(player.id, now);
  try {
    const form = new ActionFormData()
      .title("§c生化追击 · 简介")
      .body(
        [
          "§e【目标】",
          "§f人类:打开 3 道门 → 前往停机坪 → 登上飞机逃生。",
          "§f僵尸:感染所有人类,或在最终 40 秒内阻止他们登机。",
          "",
          "§e【流程】",
          "§7· 准备阶段 60 秒:到金块选枪区选择职业",
          "§7· 每道门需要人类进入触发区,开启 35 秒倒计时",
          "§7· 第 3 道门开启后,飞机 60 秒后抵达,人类有 40 秒登机",
          "§7· 第一名登机者锁定人类胜利,其余人类继续逃生",
          "§7· 40 秒结束仍未登机的人类会全部转化为僵尸",
          "",
          "§e【枪械操作】",
          "§7· 左键:轻击(近战);右键/按住使用键:开火",
          "§7· 弹匣打空时按住使用键换弹",
          "§7· 僵尸近战对人类一击必杀,不要贴脸",
          "",
          "§e【提示】",
          "§7· 同队无友伤;摔落伤害已关闭",
          "§7· HUD 右侧显示人数、开门进度和当前阶段",
        ].join("\n"),
      )
      .button("知道了");
    void form.show(player);
  } catch {
    // 断线等极端情况下打开失败,忽略。
  }
}

/**
 * 脚本托管伤害:直接写 Health 组件,绕过原版受伤无敌帧/护甲/抗性。
 * 好处:自动武器每发都真实扣血,伤害榜数值精确,僵尸也可以一击必杀人类。
 */
function applyScriptDamage(
  round: PursueRound,
  victim: Player,
  amount: number,
  attacker?: Player,
): void {
  if (round.ended || amount <= 0 || !victim.isValid) return;
  if (scriptDying.has(victim.id)) return;
  const victimState = round.players.get(victim.id);
  if (!victimState) return;
  const health = victim.getComponent(EntityComponentTypes.Health);
  if (!health) return;
  const before = health.currentValue;
  if (before <= 0) return;

  const dealt = Math.min(amount, before);
  const attackerState = attacker ? round.players.get(attacker.id) : undefined;
  if (attackerState?.team === "human" && victimState.team === "zombie") {
    attackerState.damage += dealt;
  }

  try {
    victim.dimension.spawnParticle("bearcade:pursue_damage", {
      x: victim.location.x,
      y: victim.location.y + 1,
      z: victim.location.z,
    });
  } catch {
    // 目标区块可能刚好未加载。
  }

  if (before > dealt) {
    try {
      health.setCurrentValue(before - dealt);
    } catch {
      // 目标断线等极端情况,忽略。
    }
    return;
  }

  // ---- 致死分支 ----
  scriptDying.add(victim.id);
  const roomId = round.roomId;
  const position = { ...victim.location };

  if (victimState.team === "human") {
    // 人类:原地转化为僵尸(会重置血量/装备)。
    const infectorId =
      attackerState?.team === "zombie" ? attackerState.playerId : undefined;
    system.run(() => {
      scriptDying.delete(victim.id);
      handleHumanInfection(roomId, victim.id, infectorId, position);
    });
    return;
  }

  // 僵尸被击倒:走原版"死亡→玩家重生"流程,重生点使用随开门逐步推进的
  // respawnPoint(旧图设计),而不是回到最初的僵尸出生点。
  if (attackerState?.team === "human") {
    pendingKillCredits.set(victim.id, attackerState.playerId);
    announce(
      roomId,
      `§b${attackerState.name} §f击倒了 §2${victimState.name}§f!`,
    );
  }
  const killerName = attackerState?.name ?? "环境";
  system.run(() => {
    if (!victim.isValid) {
      scriptDying.delete(victim.id);
      return;
    }
    let killed = false;
    try {
      killed = victim.kill();
    } catch {
      killed = false;
    }
    if (killed) return; // entityDie 监听器会清理 scriptDying 并处理击杀归属

    // 兜底:kill() 失败时手动送回当前推进后的重生点。
    scriptDying.delete(victim.id);
    const current = rounds.get(roomId);
    const state = current?.players.get(victim.id);
    if (!current || !state || current.ended || !victim.isValid) return;
    try {
      health.resetToMaxValue();
    } catch {
      // ignore
    }
    try {
      victim.teleport(current.respawnPoint, {
        dimension: getRuntime().roomDim(roomId),
      });
    } catch {
      // ignore
    }
    applyZombieLoadout(victim);
    try {
      victim.onScreenDisplay.setTitle("§c你被击倒了", {
        subtitle: `§7最后一击：${killerName}`,
        fadeInDuration: 0,
        stayDuration: 25,
        fadeOutDuration: 10,
      });
    } catch {
      // ignore
    }
  });
}

function ensureObjectives(): void {
  for (const job of Object.values(CLASS_JOBS)) {
    for (const id of [job.ammoObjective, job.reserveObjective]) {
      if (objectives.has(id)) continue;
      try {
        const objective =
          world.scoreboard.getObjective(id) ??
          world.scoreboard.addObjective(id, id);
        objectives.set(id, objective);
      } catch (error) {
        console.warn(`[Bearcade pursue] 创建弹药计分板失败 ${id}`, error);
      }
    }
  }
  if (!objectives.has(CROSSHAIR_OBJECTIVE)) {
    try {
      const objective =
        world.scoreboard.getObjective(CROSSHAIR_OBJECTIVE) ??
        world.scoreboard.addObjective(CROSSHAIR_OBJECTIVE, CROSSHAIR_OBJECTIVE);
      objectives.set(CROSSHAIR_OBJECTIVE, objective);
    } catch (error) {
      console.warn("[Bearcade pursue] 创建准星计分板失败", error);
    }
  }
}

function refillAllAmmo(round: PursueRound): void {
  const dim = getRuntime().roomDim(round.roomId);
  for (const player of dim.getPlayers()) {
    const state = round.players.get(player.id);
    if (state?.team === "human") refillAmmo(player, state.job);
  }
}

function refillAmmo(player: Player, jobId: JobId): void {
  const job = CLASS_JOBS[jobId];
  setScore(job.ammoObjective, player, job.loadedAmmo);
  setScore(job.reserveObjective, player, job.reserveAmmo);
  // 只在玩家手里还拿着空仓/备用弹物品时才切回枪械;
  // 已经握着枪时不再"重新发一把",避免每轮补给都重置枪械。
  const hand = mainhandType(player);
  if (hand === job.ammoItem || hand === job.reserveItem) {
    setMainhand(player, job.gunItem);
  }
}

function setScore(
  objectiveId: string,
  player: Player,
  value: number,
): void {
  let objective = objectives.get(objectiveId);
  if (!objective) {
    try {
      objective =
        world.scoreboard.getObjective(objectiveId) ??
        world.scoreboard.addObjective(objectiveId, objectiveId);
      objectives.set(objectiveId, objective);
    } catch {
      return;
    }
  }
  try {
    objective.setScore(player, value);
  } catch {
    // Scoreboard updates can fail during a respawn tick.
  }
}

function runFunction(
  dimension: ReturnType<MinigameRuntime["roomDim"]>,
  name: string,
): void {
  try {
    dimension.runCommand(`function bearcade_pursue/particles/${name}`);
  } catch {
    // Particle chunks may not be loaded yet; the next pulse will try again.
  }
}

function announce(roomId: number, message: string): void {
  getRuntimeRef?.().announce(roomId, message);
}

/** 普通行动栏提示:有更高优先级的提示(如大厅选枪)时不覆盖。 */
function showActionBar(player: Player, message: string): void {
  const until = actionBarPriorityUntil.get(player.id) ?? 0;
  if (system.currentTick < until) return;
  try {
    player.onScreenDisplay.setActionBar(message);
  } catch {
    // Ignore transient disconnect.
  }
}

/** 高优先级行动栏提示(大厅选枪),holdTicks 内压过其他临时提示。 */
function showPriorityActionBar(
  player: Player,
  message: string,
  holdTicks = CLASS_CHECK_INTERVAL + 10,
): void {
  actionBarPriorityUntil.set(player.id, system.currentTick + holdTicks);
  try {
    player.onScreenDisplay.setActionBar(message);
  } catch {
    // Ignore transient disconnect.
  }
}

function clearActionBarPriority(player: Player): void {
  actionBarPriorityUntil.delete(player.id);
}

/** 虚拟准星开关:只在玩家主动开启时隐藏原版准星。 */
function setVirtualCrosshair(player: Player, enabled: boolean): void {
  const inventory = player.getComponent(EntityComponentTypes.Inventory);
  if (enabled) {
    virtualCrosshairPlayers.add(player.id);
    setScore(CROSSHAIR_OBJECTIVE, player, 1);
    try {
      player.runCommand("hud @s hide crosshair");
    } catch {
      // Ignore command failures during respawn.
    }
    inventory?.container.setItem(8, lockedSlotItem("bearcade:pursue_sight"));
    showActionBar(player, "§b虚拟准星：§a开启");
  } else {
    virtualCrosshairPlayers.delete(player.id);
    setScore(CROSSHAIR_OBJECTIVE, player, 0);
    try {
      player.runCommand("hud @s reset crosshair");
    } catch {
      // Ignore command failures during respawn.
    }
    inventory?.container.setItem(8, lockedSlotItem("bearcade:pursue_nosight"));
    showActionBar(player, "§b虚拟准星：§c关闭(使用原版准星)");
  }
}

function titleAll(roomId: number, title: string, subtitle: string): void {
  const dim = getRuntimeRef?.().roomDim(roomId);
  if (!dim) return;
  for (const player of dim.getPlayers()) {
    try {
      player.onScreenDisplay.setTitle(title, {
        subtitle,
        fadeInDuration: 5,
        stayDuration: 50,
        fadeOutDuration: 10,
      });
    } catch {
      // Ignore transient playback errors.
    }
  }
}

function findPlayer(playerId: string): Player | undefined {
  return world.getAllPlayers().find((player) => player.id === playerId);
}

function safeName(player: Player): string {
  try {
    return player.name;
  } catch {
    return "玩家";
  }
}

function shuffle<T>(values: T[]): T[] {
  const copy = [...values];
  for (let index = copy.length - 1; index > 0; index--) {
    const target = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[target]] = [copy[target], copy[index]];
  }
  return copy;
}

function openConfigForm(player: Player): void {
  const runtime = getRuntimeRef?.();
  const form = new ActionFormData()
    .title("生化追击配置")
    .body(
      [
        `准备时间：${config.prepSeconds} 秒`,
        `每道门倒计时：${config.doorSeconds} 秒`,
        `飞机等待：${config.planeWaitSeconds} 秒`,
        `最终逃生：${config.escapeSeconds} 秒`,
      ].join("\n"),
    )
    .button(`准备时间 +10 秒`)
    .button(`每道门 +5 秒`)
    .button(`飞机等待 +10 秒`)
    .button(`最终逃生 +10 秒`)
    .button("恢复默认")
    .button("关闭");
  void form.show(player).then((response) => {
    if (response.canceled) return;
    const next = { ...config };
    switch (response.selection) {
      case 0:
        next.prepSeconds += 10;
        break;
      case 1:
        next.doorSeconds += 5;
        break;
      case 2:
        next.planeWaitSeconds += 10;
        break;
      case 3:
        next.escapeSeconds += 10;
        break;
      case 4:
        Object.assign(next, PURSUE_CONFIG_DEFAULTS);
        break;
      default:
        return;
    }
    savePursueConfig(next);
    if (runtime) {
      runtime.config.startDelayTicks = config.prepSeconds * 20;
      runtime.config.prepSpawn = config.prepSpawn;
    }
    player.sendMessage("§a配置已保存。");
  });
}
