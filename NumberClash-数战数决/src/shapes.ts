// ============================================================
// 头顶浮空字:数字炸弹模式的公开数字 / 团队竞速的队伍标记
// 使用 ScriptAPI TextPrimitive(attachedTo 玩家),动态改字/改色。
// ============================================================
import { TextPrimitive, world, type Player, type RGBA } from "@minecraft/server";

interface OverheadTag {
  shape: TextPrimitive;
  text: string;
}

const tags = new Map<string, OverheadTag>();

/** 浮空字相对玩家脚底的高度(避开头顶昵称,实测 2.55 会与昵称重合) */
const OVERHEAD_Y = 3.4;
/** 浮空字缩放(越大越醒目) */
const OVERHEAD_SCALE = 2.0;

export const TAG_COLORS = {
  white: { red: 1, green: 1, blue: 1, alpha: 1 } as RGBA,
  gold: { red: 1, green: 0.86, blue: 0.25, alpha: 1 } as RGBA,
  red: { red: 1, green: 0.32, blue: 0.28, alpha: 1 } as RGBA,
  grey: { red: 0.72, green: 0.72, blue: 0.72, alpha: 1 } as RGBA,
  teamRed: { red: 1, green: 0.45, blue: 0.42, alpha: 1 } as RGBA,
  teamBlue: { red: 0.45, green: 0.68, blue: 1, alpha: 1 } as RGBA,
  dark: { red: 0.2, green: 0.2, blue: 0.2, alpha: 0.55 } as RGBA,
};

/** 设置/更新玩家头顶浮空字(同玩家复用同一个 shape) */
export function setOverheadTag(
  player: Player,
  text: string,
  color: RGBA = TAG_COLORS.white,
): void {
  const existing = tags.get(player.id);
  if (existing) {
    try {
      existing.shape.attachedTo = player;
      existing.shape.color = color;
      if (existing.text !== text) {
        existing.shape.setText(text);
        existing.text = text;
      }
      return;
    } catch {
      tags.delete(player.id);
    }
  }
  try {
    const shape = new TextPrimitive({ x: 0, y: OVERHEAD_Y, z: 0 }, text);
    shape.scale = OVERHEAD_SCALE;
    shape.color = color;
    shape.backgroundColorOverride = {
      red: 0,
      green: 0,
      blue: 0,
      alpha: 0.62,
    };
    shape.depthTest = false;
    shape.attachedTo = player;
    world.primitiveShapesManager.addText(shape, player.dimension);
    tags.set(player.id, { shape, text });
  } catch (error) {
    console.warn("[Bearcade numclash] 头顶浮空字创建失败", error);
  }
}

export function removeOverheadTag(playerId: string): void {
  const entry = tags.get(playerId);
  if (!entry) return;
  tags.delete(playerId);
  try {
    entry.shape.remove();
  } catch {
    try {
      world.primitiveShapesManager.removeText(entry.shape);
    } catch {
      // 忽略
    }
  }
}

export function clearOverheadTags(): void {
  for (const playerId of [...tags.keys()]) {
    removeOverheadTag(playerId);
  }
}

/** 玩家离开维度/断线时清理(防止残留到大厅) */
export function clearOverheadTagForPlayers(players: Player[]): void {
  for (const player of players) {
    removeOverheadTag(player.id);
  }
}
