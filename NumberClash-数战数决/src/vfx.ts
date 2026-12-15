// ============================================================
// 数战数决表现层:道具作用于玩家 / 淘汰 / 获胜 的粒子与音效
// - 粒子定义在 resource-pack/particles/numclash_*.json(共用 numclash_spark 贴图,
//   用 particle_appearance_tinting 染成各族颜色);
// - 音频用原版sound事件,不同运算族使用不同音色 + 按阶数微调音高;
// - 所有表现调用全部 try/catch:粒子/音效失败不影响对局逻辑。
// ============================================================
import {
  MolangVariableMap,
  type Dimension,
  type Vector3,
  type WorldSoundOptions,
} from "@minecraft/server";
import type { ItemId } from "./items";

export type VfxFamily = "plus" | "minus" | "mul" | "div" | "reflect" | "swap";

interface FamilyVfx {
  particle: string;
  sound: string;
  pitch: number;
  volume: number;
}

/** 各运算族的粒子/音效配置 */
const FAMILY_VFX: Record<VfxFamily, FamilyVfx> = {
  plus: {
    particle: "bearcade:numclash_plus",
    sound: "random.orb",
    pitch: 1.5,
    volume: 0.9,
  },
  minus: {
    particle: "bearcade:numclash_minus",
    sound: "random.fizz",
    pitch: 1.1,
    volume: 0.9,
  },
  mul: {
    particle: "bearcade:numclash_mul",
    sound: "random.levelup",
    pitch: 1.5,
    volume: 0.55,
  },
  div: {
    particle: "bearcade:numclash_div",
    sound: "random.glass",
    pitch: 1.4,
    volume: 0.8,
  },
  reflect: {
    particle: "bearcade:numclash_reflect",
    sound: "block.amethyst_block.chime",
    pitch: 1.3,
    volume: 1,
  },
  swap: {
    particle: "bearcade:numclash_swap",
    sound: "mob.endermen.portal",
    pitch: 1.4,
    volume: 0.8,
  },
};

/** 道具 → 表现族 / 阶数(阶数用于叠加粒子与微调音高) */
const ITEM_VFX: Record<ItemId, { family: VfxFamily; tier: number }> = {
  plus1: { family: "plus", tier: 1 },
  plus2: { family: "plus", tier: 2 },
  plus3: { family: "plus", tier: 3 },
  plus5: { family: "plus", tier: 5 },
  minus1: { family: "minus", tier: 1 },
  minus2: { family: "minus", tier: 2 },
  minus3: { family: "minus", tier: 3 },
  minus5: { family: "minus", tier: 5 },
  mul2: { family: "mul", tier: 2 },
  mul3: { family: "mul", tier: 3 },
  mul5: { family: "mul", tier: 5 },
  div2: { family: "div", tier: 2 },
  div3: { family: "div", tier: 3 },
  div5: { family: "div", tier: 5 },
  reflect10: { family: "reflect", tier: 1 },
  reflect20: { family: "reflect", tier: 2 },
  reflect50: { family: "reflect", tier: 3 },
  reflect100: { family: "reflect", tier: 4 },
  swap: { family: "swap", tier: 2 },
};

function safeSpawn(
  dimension: Dimension,
  particle: string,
  location: Vector3,
  variables?: MolangVariableMap,
): void {
  try {
    if (variables) {
      dimension.spawnParticle(particle, location, variables);
    } else {
      dimension.spawnParticle(particle, location);
    }
  } catch {
    // 纯表现:失败静默(内容日志里可查 identifier/贴图问题)
  }
}

function safePlaySound(
  dimension: Dimension,
  sound: string,
  location: Vector3,
  options: WorldSoundOptions,
): void {
  try {
    dimension.playSound(sound, location, options);
  } catch {
    // 纯表现:失败静默
  }
}

/** 道具作用于某个玩家时的粒子 + 音效(自用与击打共用) */
export function playItemFx(
  itemId: ItemId,
  dimension: Dimension,
  location: Vector3,
): void {
  const conf = ITEM_VFX[itemId];
  if (!conf) return;
  const vfx = FAMILY_VFX[conf.family];
  const at = { x: location.x, y: location.y + 1.1, z: location.z };
  // 阶数越高叠层越多:1 层 / 2 层 / 3 层(5 阶道具最"重")
  const layers = conf.tier >= 5 ? 3 : conf.tier >= 2 ? 2 : 1;
  for (let i = 0; i < layers; i++) {
    safeSpawn(dimension, vfx.particle, {
      x: at.x,
      y: at.y + i * 0.4,
      z: at.z,
    });
  }
  safePlaySound(dimension, vfx.sound, at, {
    volume: vfx.volume,
    pitch: vfx.pitch + Math.min(0.6, (conf.tier - 1) * 0.08),
  });
}

/** 玩家被淘汰:爆炸粒子 + 爆炸音效 */
export function playEliminationFx(
  dimension: Dimension,
  location: Vector3,
): void {
  const at = { x: location.x, y: location.y + 1, z: location.z };
  safeSpawn(dimension, "bearcade:numclash_boom", at);
  safeSpawn(dimension, "minecraft:explosion_particle", at);
  safeSpawn(dimension, "minecraft:huge_explosion_emitter", at);
  safeSpawn(dimension, "minecraft:critical_hit_emitter", at);
  safePlaySound(dimension, "random.explode", at, { volume: 1.6, pitch: 0.9 });
  safePlaySound(dimension, "mob.wither.hurt", at, { volume: 0.9, pitch: 0.7 });
}

/** 对局结算庆祝:彩色爆炸 + 升级音效 */
export function playWinFx(dimension: Dimension, location: Vector3): void {
  const at = { x: location.x, y: location.y + 1.2, z: location.z };
  safeSpawn(dimension, "bearcade:numclash_boom", at);
  safeSpawn(dimension, "minecraft:explosion_particle", at);
  safePlaySound(dimension, "random.levelup", at, { volume: 1.2, pitch: 1 });
  safePlaySound(dimension, "ui.toast.challenge_complete", at, {
    volume: 0.8,
    pitch: 1,
  });
}

/** 调试/扩展用:查询道具对应的表现族 */
export function itemVfxFamily(itemId: ItemId): VfxFamily | undefined {
  return ITEM_VFX[itemId]?.family;
}
