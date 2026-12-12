// ============================================================
// 输入控制:开局倒计时期间冻结玩家移动(Movement = 侧移/跳跃/潜行/上下载具,
// 相机保持可用,方便在 3 秒倒计时里观察场地、自己的数字与已公布的炸弹)。
// ============================================================
import { InputPermissionCategory, type Player } from "@minecraft/server";
import type { MinigameRuntime } from "../../shared/minigame-core/runtime";

export function setMovementLocked(player: Player, locked: boolean): void {
  try {
    player.inputPermissions.setPermissionCategory(
      InputPermissionCategory.Movement,
      !locked,
    );
  } catch (error) {
    console.warn("[Bearcade numclash] 设置移动锁定失败", error);
  }
}

export function lockMovement(players: Player[]): void {
  for (const player of players) {
    if (player) setMovementLocked(player, true);
  }
}

export function unlockMovement(players: Player[]): void {
  for (const player of players) {
    if (player) setMovementLocked(player, false);
  }
}

/** 冻结房间内全部玩家移动(开局倒计时用) */
export function lockRoomMovement(runtime: MinigameRuntime, roomId: number): void {
  lockMovement(
    runtime.roomPlayers(roomId).filter((p): p is Player => p !== undefined),
  );
}

/** 恢复房间内全部玩家移动(倒计时结束/重置兜底用) */
export function unlockRoomMovement(runtime: MinigameRuntime, roomId: number): void {
  unlockMovement(
    runtime.roomPlayers(roomId).filter((p): p is Player => p !== undefined),
  );
}
