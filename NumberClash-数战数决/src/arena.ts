// ============================================================
// 场地几何:道具刷新点 / 开局站位 / 队伍站位 / 判定
// 与 map.ts 建图共用同一套算法,保证"建出来的场地"和"逻辑里的点"一致。
// 新图(算学书房)为矩形白区,道具台/站位按矩形分布。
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

/** 场地矩形半宽/半深(以中心为原点,单位格) */
function rectHalf(cfg: NumberClashConfig): { hx: number; hz: number } {
  const fallback = Math.floor(cfg.arenaRadius);
  return {
    hx: Math.max(4, Math.floor(cfg.arenaHalfX ?? fallback)),
    hz: Math.max(4, Math.floor(cfg.arenaHalfZ ?? fallback)),
  };
}

/**
 * 沿矩形周界均匀取 count 个格点(从西北角开始顺时针):
 * 北边 → 东边 → 南边 → 西边。
 */
function rectPerimeter(
  cx: number,
  cz: number,
  hx: number,
  hz: number,
  count: number,
): XZ[] {
  const n = Math.max(1, count);
  const w = hx * 2;
  const d = hz * 2;
  const per = 2 * (w + d);
  const out: XZ[] = [];
  for (let i = 0; i < n; i++) {
    let t = Math.round((i * per) / n) % per;
    if (t < 0) t += per;
    let lx: number;
    let lz: number;
    if (t <= w) {
      lx = -hx + t;
      lz = -hz;
    } else if (t <= w + d) {
      lx = hx;
      lz = -hz + (t - w);
    } else if (t <= 2 * w + d) {
      lx = hx - (t - w - d);
      lz = hz;
    } else {
      lx = -hx;
      lz = hz - (t - 2 * w - d);
    }
    out.push({ x: cx + lx, z: cz + lz });
  }
  return out;
}

/** 道具刷新点(方块坐标;生成物品时再 +0.5 居中) */
export function itemPads(cfg: NumberClashConfig): Vec3[] {
  const center = arenaCenterXZ(cfg);
  const { hx, hz } = rectHalf(cfg);
  const pads: Vec3[] = [];
  const ring = rectPerimeter(
    center.x,
    center.z,
    Math.max(4, hx - 6),
    Math.max(4, hz - 6),
    PAD_RING_COUNT,
  );
  for (const p of ring) {
    pads.push({ x: p.x, y: cfg.floorY + 1, z: p.z });
  }
  pads.push({ x: center.x, y: cfg.floorY + 1, z: center.z });
  return pads;
}

/** 数字炸弹模式的矩形周界开局站位 */
export function bombSpawnPositions(
  cfg: NumberClashConfig,
  count: number,
): Vec3[] {
  const center = arenaCenterXZ(cfg);
  const { hx, hz } = rectHalf(cfg);
  const pts = rectPerimeter(
    center.x,
    center.z,
    Math.max(4, hx - 8),
    Math.max(4, hz - 8),
    Math.max(1, count),
  );
  return pts.map((p) => ({ x: p.x, y: cfg.floorY + 1, z: p.z }));
}

/**
 * 团队竞速模式站位:红队在西侧(-x)、蓝队在东侧(+x),
 * 同队玩家在各自竖边上沿 z 方向均分。
 */
export function raceSpawnPositions(
  cfg: NumberClashConfig,
  team: "red" | "blue",
  count: number,
): Vec3[] {
  const center = arenaCenterXZ(cfg);
  const { hx, hz } = rectHalf(cfg);
  const x = center.x + (team === "red" ? -(hx - 8) : hx - 8);
  const span = Math.max(4, hz - 8);
  const out: Vec3[] = [];
  for (let i = 0; i < Math.max(1, count); i++) {
    const t = count <= 1 ? 0.5 : i / (count - 1);
    const z = center.z + Math.round(-span + 2 * span * t);
    out.push({ x, y: cfg.floorY + 1, z });
  }
  return out;
}

/** 是否在矩形场地内(x/z,含边界) */
export function inArena(cfg: NumberClashConfig, x: number, z: number): boolean {
  const center = arenaCenterXZ(cfg);
  const halfX = cfg.arenaHalfX ?? cfg.arenaRadius;
  const halfZ = cfg.arenaHalfZ ?? cfg.arenaRadius;
  return (
    Math.abs(x - center.x) <= halfX + 0.5 &&
    Math.abs(z - center.z) <= halfZ + 0.5
  );
}

/** 掉到该 y 以下视为掉出场地,需要拉回 */
export function fallY(cfg: NumberClashConfig): number {
  return cfg.floorY - 8;
}
