// ============================================================
// 场地几何:道具刷新点 / 开局站位 / 队伍站位 / 判定
// 与 map.ts 建图共用同一套算法,保证"建出来的场地"和"逻辑里的点"一致。
// ============================================================
import type { NumberClashConfig } from "./config";
import type { Vec3 } from "../../shared/minigame-core/types";

/** 环形道具台数量(外加中心 1 个) */
export const PAD_RING_COUNT = 12;

export interface XZ {
  x: number;
  z: number;
}

export function arenaCenterXZ(cfg: NumberClashConfig): XZ {
  return {
    x: Math.floor(cfg.arenaCenter.x),
    z: Math.floor(cfg.arenaCenter.z),
  };
}

/** 道具刷新点(方块坐标;生成物品时再 +0.5 居中) */
export function itemPads(cfg: NumberClashConfig): Vec3[] {
  const center = arenaCenterXZ(cfg);
  const radius = Math.max(5, cfg.arenaRadius - 5);
  const pads: Vec3[] = [];
  for (let i = 0; i < PAD_RING_COUNT; i++) {
    const angle = (i / PAD_RING_COUNT) * Math.PI * 2 + Math.PI / PAD_RING_COUNT;
    pads.push({
      x: center.x + Math.round(radius * Math.cos(angle)),
      y: cfg.floorY + 1,
      z: center.z + Math.round(radius * Math.sin(angle)),
    });
  }
  pads.push({ x: center.x, y: cfg.floorY + 1, z: center.z });
  return pads;
}

/** 数字炸弹模式的环形开局站位(环形散开,避免叠在一起) */
export function bombSpawnPositions(
  cfg: NumberClashConfig,
  count: number,
): Vec3[] {
  const center = arenaCenterXZ(cfg);
  const radius = Math.max(4, cfg.arenaRadius - 8);
  const out: Vec3[] = [];
  for (let i = 0; i < Math.max(1, count); i++) {
    const angle = (i / Math.max(1, count)) * Math.PI * 2;
    out.push({
      x: center.x + Math.round(radius * Math.cos(angle)),
      y: cfg.floorY + 1,
      z: center.z + Math.round(radius * Math.sin(angle)),
    });
  }
  return out;
}

/**
 * 团队竞速模式站位:红队在西侧(角度 π 附近)、蓝队在东侧(角度 0 附近),
 * 同队玩家在各自半弧上均匀散开。
 */
export function raceSpawnPositions(
  cfg: NumberClashConfig,
  team: "red" | "blue",
  count: number,
): Vec3[] {
  const center = arenaCenterXZ(cfg);
  const radius = Math.max(4, cfg.arenaRadius - 8);
  const baseAngle = team === "red" ? Math.PI : 0;
  const spread = Math.min(Math.PI * 0.7, 0.22 * Math.max(1, count));
  const out: Vec3[] = [];
  for (let i = 0; i < Math.max(1, count); i++) {
    const t = count <= 1 ? 0.5 : i / (count - 1);
    const angle = baseAngle - spread / 2 + spread * t;
    out.push({
      x: center.x + Math.round(radius * Math.cos(angle)),
      y: cfg.floorY + 1,
      z: center.z + Math.round(radius * Math.sin(angle)),
    });
  }
  return out;
}

/** 是否在圆形场地内(x/z,含边界) */
export function inArena(cfg: NumberClashConfig, x: number, z: number): boolean {
  const center = arenaCenterXZ(cfg);
  const dx = x - center.x;
  const dz = z - center.z;
  return Math.hypot(dx, dz) <= cfg.arenaRadius + 0.5;
}

/** 掉到该 y 以下视为掉出场地,需要拉回 */
export function fallY(cfg: NumberClashConfig): number {
  return cfg.floorY - 8;
}
