// ============================================================
// 观战系统(参考 冰冻地板 / 豆腐渣地板):
// 淘汰后传送观战台 → 内置 follow_orbit 相机 + /camera attach_to_entity 跟随,
// 手持望远镜(右键/长按)切换观战目标;切换带 0.5s 平滑运镜。
// 注:依赖世界作弊(cheats)与实验开关 "Creator Cameras: New Third Person Presets";
// 自定义相机预设在本版本不加载,统一使用内置 follow_orbit。
// ============================================================
import {
  EasingType,
  EntityComponentTypes,
  GameMode,
  ItemLockMode,
  ItemStack,
  system,
  world,
  type EntityInventoryComponent,
  type Player,
} from "@minecraft/server";
import { clearAllPlayerItems } from "../../shared/minigame-core/playerItems";
import type { MinigameRuntime } from "../../shared/minigame-core/runtime";
import type { Vec3 } from "../../shared/minigame-core/types";

const SPECTATE_ITEM = "minecraft:spyglass";

const SPEC_OWNER_TAG = "bearcade:nc_spec_owner";
const SPEC_TARGET_TAG = "bearcade:nc_spec_target";
const ORBIT_RADIUS = 6;
const ORBIT_PITCH_DEG = 15;
const ORBIT_YAW_DEG = 0;
const GLIDE_TICKS = 10;

/** 各模式的观战状态只需提供 Map<观战者id, 目标id> */
export interface SpectatorState {
  spectators: Map<string, string>;
}

function orbitStartPos(target: Player): Vec3 {
  const rad = (ORBIT_PITCH_DEG * Math.PI) / 180;
  const yaw = (ORBIT_YAW_DEG * Math.PI) / 180;
  const h = ORBIT_RADIUS * Math.cos(rad);
  return {
    x: target.location.x + Math.sin(yaw) * h,
    y: target.location.y + ORBIT_RADIUS * Math.sin(rad),
    z: target.location.z + Math.cos(yaw) * h,
  };
}

function lookAt(
  cam: Vec3,
  eye: Vec3,
): { x: number; y: number; z: number } {
  const dx = eye.x - cam.x;
  const dy = eye.y - cam.y;
  const dz = eye.z - cam.z;
  const dist = Math.hypot(dx, dz);
  return {
    x: (Math.atan2(-dy, dist) * 180) / Math.PI,
    y: (Math.atan2(-dx, dz) * 180) / Math.PI,
    z: 0,
  };
}

function attachSpectateCamera(spectator: Player, target: Player): void {
  try {
    spectator.addTag(SPEC_OWNER_TAG);
    target.addTag(SPEC_TARGET_TAG);
    try {
      spectator.dimension.runCommand(
        `camera @a[tag=${SPEC_OWNER_TAG}] attach_to_entity @e[tag=${SPEC_TARGET_TAG}]`,
      );
    } finally {
      spectator.removeTag(SPEC_OWNER_TAG);
      target.removeTag(SPEC_TARGET_TAG);
    }
  } catch (error) {
    console.warn("[Bearcade numclash] 观战相机附加失败", error);
  }
}

function transitionSpectateCamera(spectator: Player, target: Player): void {
  try {
    const eye = {
      x: target.location.x,
      y: target.location.y + 1.6,
      z: target.location.z,
    };
    const dest = orbitStartPos(target);
    spectator.camera.setCamera("minecraft:free", {
      location: dest,
      rotation: lookAt(dest, eye),
      easeOptions: {
        easeTime: GLIDE_TICKS * 0.05,
        easeType: EasingType.Linear,
      },
    });
    system.runTimeout(() => {
      try {
        spectator.camera.setCamera("minecraft:follow_orbit");
        attachSpectateCamera(spectator, target);
      } catch (error) {
        console.warn("[Bearcade numclash] 观战相机附加失败", error);
      }
    }, GLIDE_TICKS + 2);
  } catch (error) {
    console.warn("[Bearcade numclash] 观战相机运镜失败", error);
  }
}

/** 让观战者观战指定目标 */
export function setSpectateTarget(
  state: SpectatorState,
  spectator: Player,
  target: Player | undefined,
): void {
  if (!target) {
    state.spectators.delete(spectator.id);
    try {
      spectator.camera.clear();
    } catch {
      // 忽略
    }
    return;
  }
  state.spectators.set(spectator.id, target.id);
  transitionSpectateCamera(spectator, target);
  try {
    spectator.sendMessage(
      `§7正在观战 §e${target.name}§7(手持望远镜可切换目标)`,
    );
  } catch {
    // 忽略
  }
}

/** 进入观战:清物品、给望远镜、锁槽位、传送观战台、相机跟随 */
export function enterSpectate(
  runtime: MinigameRuntime,
  roomId: number,
  state: SpectatorState,
  spectator: Player,
  spot: Vec3,
  target: Player | undefined,
): void {
  try {
    spectator.setGameMode(GameMode.Adventure);
  } catch {
    // 忽略
  }
  try {
    runtime.teleportPlayer(roomId, spectator, spot);
  } catch {
    // 忽略
  }
  clearAllPlayerItems(spectator);
  try {
    spectator.addEffect("minecraft:saturation", 999999, {
      amplifier: 0,
      showParticles: false,
    });
  } catch {
    // 忽略
  }
  try {
    const inventory = spectator.getComponent(
      EntityComponentTypes.Inventory,
    ) as EntityInventoryComponent | undefined;
    const spyglass = new ItemStack(SPECTATE_ITEM, 1);
    spyglass.lockMode = ItemLockMode.slot;
    inventory?.container?.addItem(spyglass);
  } catch {
    // 忽略
  }
  setSpectateTarget(state, spectator, target);
}

/** 观战维护:补望远镜/掉出观战台拉回/目标淘汰后自动重选 */
export function tickSpectators(
  runtime: MinigameRuntime,
  roomId: number,
  state: SpectatorState,
  aliveIds: string[],
  spot: Vec3,
): void {
  if (state.spectators.size === 0) return;
  const roomPlayers = runtime.roomPlayers(roomId);
  for (const [spectatorId, targetId] of [...state.spectators.entries()]) {
    const spectator = roomPlayers.find((p) => p !== undefined && p.id === spectatorId);
    if (!spectator) {
      // 玩家已经离开房间(回大厅/断线):清掉相机绑定,避免残留
      const gone = world.getAllPlayers().find((p) => p.id === spectatorId);
      try {
        gone?.camera.clear();
      } catch {
        // 忽略
      }
      state.spectators.delete(spectatorId);
      continue;
    }
    if (spectator.location.y < spot.y - 4) {
      try {
        runtime.teleportPlayer(roomId, spectator, spot);
      } catch {
        // 忽略
      }
    }
    // 确保还拿着望远镜(防止被意外丢弃/清空)
    ensureSpectateItem(spectator);
    if (!aliveIds.includes(targetId)) {
      const next = roomPlayers.find(
        (p) => p !== undefined && aliveIds.includes(p.id),
      );
      if (!next) {
        try {
          spectator.camera.clear();
        } catch {
          // 忽略
        }
        state.spectators.delete(spectatorId);
        continue;
      }
      setSpectateTarget(state, spectator, next);
    }
  }
}

function ensureSpectateItem(spectator: Player): void {
  try {
    const inventory = spectator.getComponent(
      EntityComponentTypes.Inventory,
    ) as EntityInventoryComponent | undefined;
    const container = inventory?.container;
    if (!container) return;
    for (let slot = 0; slot < container.size; slot++) {
      if (container.getItem(slot)?.typeId === SPECTATE_ITEM) return;
    }
    const spyglass = new ItemStack(SPECTATE_ITEM, 1);
    spyglass.lockMode = ItemLockMode.slot;
    container.addItem(spyglass);
  } catch {
    // 忽略
  }
}

/** 清除观战状态(相机/望远镜) */
export function clearSpectate(player: Player): void {
  try {
    player.camera.clear();
  } catch {
    // 忽略
  }
}

/** 观战切换:手持望远镜右键/长按 → 切到下一个观战目标 */
export function cycleSpectateTarget(
  runtime: MinigameRuntime,
  state: SpectatorState,
  spectator: Player,
  aliveIds: string[],
): void {
  if (!state.spectators.has(spectator.id)) return;
  if (aliveIds.length === 0) return;
  const current = state.spectators.get(spectator.id);
  const index = aliveIds.indexOf(current ?? "");
  const nextId = aliveIds[(index + 1) % aliveIds.length];
  const target = runtime
    .roomPlayers(
      runtime.roomIdFromDimension(spectator.dimension.id) ?? 0,
    )
    .find((p) => p !== undefined && p.id === nextId);
  if (target) setSpectateTarget(state, spectator, target);
}
