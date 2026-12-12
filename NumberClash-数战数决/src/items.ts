// ============================================================
// 数战数决道具:定义、取模运算、刷新、拾取与消耗
// - 数字炸弹模式:对 0~19 的数字做运算,结果对 20 取模;
// - 数字拔河 / 数字定值:对队伍累计分数做运算(取反/对调不投放);
// - U(自用)= 手持右键/长按;D(击打)= 手持后攻击其他玩家(不掉血)。
// ============================================================
import {
  EntityComponentTypes,
  ItemStack,
  type Dimension,
  type Entity,
  type EntityInventoryComponent,
  type EntityItemComponent,
  type ItemLockMode,
  type Player,
  type Vector3,
} from "@minecraft/server";

export type ItemId =
  | "plus1"
  | "plus2"
  | "plus3"
  | "plus5"
  | "minus1"
  | "minus2"
  | "minus3"
  | "minus5"
  | "mul2"
  | "mul3"
  | "mul5"
  | "div2"
  | "div3"
  | "div5"
  | "reflect10"
  | "reflect20"
  | "reflect50"
  | "reflect100"
  | "swap";

/** 数字炸弹模式投放的全部道具 */
export const ALL_ITEM_IDS: ItemId[] = [
  "plus1",
  "plus2",
  "plus3",
  "minus1",
  "minus2",
  "minus3",
  "mul2",
  "mul3",
  "div2",
  "div3",
  "reflect10",
  "reflect20",
  "swap",
];

export interface NumItemDef {
  id: ItemId;
  /** 中文名(与物品定义 display_name 一致) */
  name: string;
  /** 数字炸弹模式:对数字运算(结果保证 0~19) */
  bombNumber(n: number): number;
  /** 团队竞速模式:对队伍累积分运算;undefined = 该模式不投放 */
  raceScore?(score: number): number;
  /** 可以对自己使用(U) */
  selfUsable: boolean;
  /** 可以击打他人使用(D) */
  hitUsable: boolean;
  /** 对调:命中后交换双方数字/分数(自带语义,不走 bombNumber) */
  swap?: boolean;
  /** 物品说明(第一行) */
  desc: string;
}

/** 取模到 0~19(处理负数) */
export function mod20(n: number): number {
  return ((Math.floor(n) % 20) + 20) % 20;
}

function raceAdd(score: number, delta: number): number {
  return Math.max(0, score + delta);
}

export const ITEM_DEFS: Record<ItemId, NumItemDef> = {
  plus1: {
    id: "plus1",
    name: "+1",
    bombNumber: (n) => mod20(n + 1),
    raceScore: (s) => raceAdd(s, 1),
    selfUsable: true,
    hitUsable: true,
    desc: "数字 +1(mod 20) | 队伍分 +1",
  },
  plus2: {
    id: "plus2",
    name: "+2",
    bombNumber: (n) => mod20(n + 2),
    raceScore: (s) => raceAdd(s, 2),
    selfUsable: true,
    hitUsable: true,
    desc: "数字 +2(mod 20) | 队伍分 +2",
  },
  plus3: {
    id: "plus3",
    name: "+3",
    bombNumber: (n) => mod20(n + 3),
    raceScore: (s) => raceAdd(s, 3),
    selfUsable: true,
    hitUsable: true,
    desc: "数字 +3(mod 20) | 队伍分 +3",
  },
  // +5 / -5 / ×5 / ÷5 仅数字定值模式投放(数值步长更大,便于凑进定值窗口)
  plus5: {
    id: "plus5",
    name: "+5",
    bombNumber: (n) => mod20(n + 5),
    raceScore: (s) => raceAdd(s, 5),
    selfUsable: true,
    hitUsable: true,
    desc: "数字 +5(mod 20) | 队伍分 +5 | 仅数字定值投放",
  },
  minus1: {
    id: "minus1",
    name: "-1",
    bombNumber: (n) => mod20(n - 1),
    raceScore: (s) => raceAdd(s, -1),
    selfUsable: true,
    hitUsable: true,
    desc: "数字 -1(mod 20) | 队伍分 -1",
  },
  minus2: {
    id: "minus2",
    name: "-2",
    bombNumber: (n) => mod20(n - 2),
    raceScore: (s) => raceAdd(s, -2),
    selfUsable: true,
    hitUsable: true,
    desc: "数字 -2(mod 20) | 队伍分 -2",
  },
  minus3: {
    id: "minus3",
    name: "-3",
    bombNumber: (n) => mod20(n - 3),
    raceScore: (s) => raceAdd(s, -3),
    selfUsable: true,
    hitUsable: true,
    desc: "数字 -3(mod 20) | 队伍分 -3",
  },
  minus5: {
    id: "minus5",
    name: "-5",
    bombNumber: (n) => mod20(n - 5),
    raceScore: (s) => raceAdd(s, -5),
    selfUsable: true,
    hitUsable: true,
    desc: "数字 -5(mod 20) | 队伍分 -5 | 仅数字定值投放",
  },
  mul2: {
    id: "mul2",
    name: "×2",
    bombNumber: (n) => mod20(n * 2),
    raceScore: (s) => s * 2,
    selfUsable: true,
    hitUsable: true,
    desc: "数字 ×2(mod 20) | 队伍分 ×2",
  },
  mul3: {
    id: "mul3",
    name: "×3",
    bombNumber: (n) => mod20(n * 3),
    raceScore: (s) => s * 3,
    selfUsable: true,
    hitUsable: true,
    desc: "数字 ×3(mod 20) | 队伍分 ×3",
  },
  mul5: {
    id: "mul5",
    name: "×5",
    bombNumber: (n) => mod20(n * 5),
    raceScore: (s) => s * 5,
    selfUsable: true,
    hitUsable: true,
    desc: "数字 ×5(mod 20) | 队伍分 ×5 | 仅数字定值投放",
  },
  div2: {
    id: "div2",
    name: "÷2",
    bombNumber: (n) => mod20(Math.floor(n / 2)),
    raceScore: (s) => Math.floor(s / 2),
    selfUsable: true,
    hitUsable: true,
    desc: "数字 ÷2 向下取整 | 队伍分 ÷2(取整)",
  },
  div3: {
    id: "div3",
    name: "÷3",
    bombNumber: (n) => mod20(Math.floor(n / 3)),
    raceScore: (s) => Math.floor(s / 3),
    selfUsable: true,
    hitUsable: true,
    desc: "数字 ÷3 向下取整 | 队伍分 ÷3(取整)",
  },
  div5: {
    id: "div5",
    name: "÷5",
    bombNumber: (n) => mod20(Math.floor(n / 5)),
    raceScore: (s) => Math.floor(s / 5),
    selfUsable: true,
    hitUsable: true,
    desc: "数字 ÷5 向下取整 | 队伍分 ÷5(取整) | 仅数字定值投放",
  },
  reflect10: {
    id: "reflect10",
    name: "对10取反",
    bombNumber: (n) => mod20(10 - n),
    selfUsable: true,
    hitUsable: true,
    desc: "数字 → (10 − n) mod 20(3→7、17→13) | 竞速模式不投放",
  },
  reflect20: {
    id: "reflect20",
    name: "对20取反",
    bombNumber: (n) => mod20(20 - n),
    selfUsable: true,
    hitUsable: true,
    desc: "数字 → (20 − n) mod 20(3→17、0→0) | 竞速模式不投放",
  },
  // 对50/100取反:仅数字定值投放(队伍分 → max(0, X − 分))
  reflect50: {
    id: "reflect50",
    name: "对50取反",
    bombNumber: (n) => mod20(50 - n),
    raceScore: (s) => Math.max(0, 50 - s),
    selfUsable: true,
    hitUsable: true,
    desc: "队伍分 → max(0, 50 − 分) | 仅数字定值投放",
  },
  reflect100: {
    id: "reflect100",
    name: "对100取反",
    bombNumber: (n) => mod20(100 - n),
    raceScore: (s) => Math.max(0, 100 - s),
    selfUsable: true,
    hitUsable: true,
    desc: "队伍分 → max(0, 100 − 分) | 仅数字定值投放",
  },
  swap: {
    id: "swap",
    name: "对调",
    bombNumber: (n) => n,
    selfUsable: false,
    hitUsable: true,
    swap: true,
    desc: "与目标交换数字 | 竞速模式不投放",
  },
};

export function itemDefFromTypeId(typeId: string): NumItemDef | undefined {
  if (!typeId.startsWith("bearcade:numclash_")) return undefined;
  if (typeId === VOTE_ITEM_TYPE) return undefined;
  const id = typeId.slice("bearcade:numclash_".length) as ItemId;
  return ITEM_DEFS[id];
}

export function itemTypeId(id: ItemId): string {
  return `bearcade:numclash_${id}`;
}

export function isNumClashItemType(typeId: string): boolean {
  return itemDefFromTypeId(typeId) !== undefined;
}

// ===================== 刷新池 =====================

/** 数字炸弹模式刷新权重 */
export const BOMB_POOL: [ItemId, number][] = [
  ["plus1", 4],
  ["plus2", 3],
  ["plus3", 2],
  ["minus1", 4],
  ["minus2", 3],
  ["minus3", 2],
  ["mul2", 2],
  ["mul3", 1],
  ["div2", 2],
  ["div3", 1],
  ["reflect10", 2],
  ["reflect20", 1],
  ["swap", 1],
];

/** 团队竞速模式刷新权重(不含对调/取反) */
export const RACE_POOL: [ItemId, number][] = [
  ["plus1", 4],
  ["plus2", 4],
  ["plus3", 3],
  ["minus1", 4],
  ["minus2", 3],
  ["minus3", 2],
  ["mul2", 3],
  ["mul3", 2],
  ["div2", 3],
  ["div3", 2],
];

/** 数字定值模式刷新权重:在拔河池基础上加入 ±5 / ×5 / ÷5 与对50/对100取反 */
export const EXACT_POOL: [ItemId, number][] = [
  ...RACE_POOL,
  ["plus5", 3],
  ["minus5", 3],
  ["mul5", 2],
  ["div5", 2],
  ["reflect50", 2],
  ["reflect100", 2],
];

/**
 * 数字定值开局保底刷新池:保证开局场地一定能看到新道具
 * (第一组 = ±5/×5/÷5 中随机 1 张;第二组 = 对50/对100取反中随机 1 张)
 */
export const EXACT_GUARANTEE_POOLS: [ItemId, number][][] = [
  [
    ["plus5", 1],
    ["minus5", 1],
    ["mul5", 1],
    ["div5", 1],
  ],
  [
    ["reflect50", 1],
    ["reflect100", 1],
  ],
];

export function randomItemId(pool: [ItemId, number][]): ItemId {
  const total = pool.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = Math.random() * total;
  for (const [id, weight] of pool) {
    roll -= weight;
    if (roll <= 0) return id;
  }
  return pool[0][0];
}

// ===================== 物品栈 =====================

export function buildNumItemStack(id: ItemId, amount = 1): ItemStack {
  const def = ITEM_DEFS[id];
  const stack = new ItemStack(itemTypeId(id), amount);
  const lines = [`§f${def.desc}`];
  if (def.hitUsable) lines.push("§7击打玩家:对目标使用(不掉血)");
  if (def.selfUsable) lines.push("§7右键/长按:对自己使用");
  if (!def.selfUsable) lines.push("§8该道具只能击打他人使用");
  try {
    stack.setLore(lines);
  } catch {
    // 说明文字失败不影响道具本身
  }
  return stack;
}

/** 主手(快捷栏选中格)物品栈 */
export function heldItemStack(player: Player): ItemStack | undefined {
  try {
    const inventory = player.getComponent(
      EntityComponentTypes.Inventory,
    ) as EntityInventoryComponent | undefined;
    return inventory?.container?.getItem(player.selectedSlotIndex);
  } catch {
    return undefined;
  }
}

/** 主手拿的是哪种道具 */
export function heldNumItemDef(player: Player): NumItemDef | undefined {
  const stack = heldItemStack(player);
  return stack ? itemDefFromTypeId(stack.typeId) : undefined;
}

/** 消耗主手 1 个道具 */
export function consumeMainhandItem(player: Player): void {
  try {
    const inventory = player.getComponent(
      EntityComponentTypes.Inventory,
    ) as EntityInventoryComponent | undefined;
    const container = inventory?.container;
    if (!container) return;
    const slot = player.selectedSlotIndex;
    const stack = container.getItem(slot);
    if (!stack) return;
    if (stack.amount > 1) {
      stack.amount -= 1;
      container.setItem(slot, stack);
    } else {
      container.setItem(slot, undefined);
    }
  } catch (error) {
    console.warn("[Bearcade numclash] 消耗道具失败", error);
  }
}

/** 发道具(背包满则掉落脚下) */
export function giveOrDropItem(player: Player, stack: ItemStack): void {
  try {
    const inventory = player.getComponent(
      EntityComponentTypes.Inventory,
    ) as EntityInventoryComponent | undefined;
    const container = inventory?.container;
    const leftover = container?.addItem(stack);
    if (leftover) {
      player.dimension.spawnItem(leftover, player.location);
    }
  } catch (error) {
    console.warn("[Bearcade numclash] 发放道具失败", error);
  }
}

/** 把玩家背包里的数战数决道具全部掉落在原地(淘汰/重开时用) */
export function scatterNumItems(player: Player): void {
  try {
    const inventory = player.getComponent(
      EntityComponentTypes.Inventory,
    ) as EntityInventoryComponent | undefined;
    const container = inventory?.container;
    if (!container) return;
    const location = player.location;
    for (let slot = 0; slot < container.size; slot++) {
      const stack = container.getItem(slot);
      if (!stack || !itemDefFromTypeId(stack.typeId)) continue;
      try {
        player.dimension.spawnItem(stack, {
          x: location.x + Math.random() - 0.5,
          y: location.y + 1,
          z: location.z + Math.random() - 0.5,
        });
      } catch {
        // 单个掉落失败忽略
      }
      container.setItem(slot, undefined);
    }
  } catch {
    // 忽略
  }
}

// ===================== 场上的道具实体 =====================

/** 道具实体对应的道具定义(不是数战数决道具则 undefined) */
export function numItemFromEntity(entity: Entity): NumItemDef | undefined {
  try {
    if (entity.typeId !== "minecraft:item") return undefined;
    const component = entity.getComponent(
      EntityComponentTypes.Item,
    ) as EntityItemComponent | undefined;
    const stack = component?.itemStack;
    return stack ? itemDefFromTypeId(stack.typeId) : undefined;
  } catch {
    return undefined;
  }
}

export function spawnRandomItem(
  dim: Dimension,
  pad: Vector3,
  pool: [ItemId, number][],
  /** 生成失败(例如客户端还没加载新物品定义)时的兜底池 */
  fallbackPool?: [ItemId, number][],
): boolean {
  const location = { x: pad.x + 0.5, y: pad.y + 0.3, z: pad.z + 0.5 };
  try {
    dim.spawnItem(buildNumItemStack(randomItemId(pool)), location);
    return true;
  } catch (error) {
    console.warn("[Bearcade numclash] 刷新道具失败", error);
    if (!fallbackPool) return false;
    try {
      dim.spawnItem(buildNumItemStack(randomItemId(fallbackPool)), location);
      return true;
    } catch (fallbackError) {
      console.warn("[Bearcade numclash] 兜底刷新道具也失败", fallbackError);
      return false;
    }
  }
}

/** 某个道具台附近是否已有道具 */
export function padHasItem(dim: Dimension, pad: Vector3): boolean {
  try {
    const entities = dim.getEntities({
      type: "minecraft:item",
      location: { x: pad.x + 0.5, y: pad.y + 0.4, z: pad.z + 0.5 },
      maxDistance: 1.6,
    });
    return entities.some((entity) => numItemFromEntity(entity) !== undefined);
  } catch {
    return false;
  }
}

/** 场地内存活的数战数决道具实体数量 */
export function countFieldItems(
  dim: Dimension,
  center: Vector3,
  radius: number,
): number {
  try {
    const entities = dim.getEntities({
      type: "minecraft:item",
      location: center,
      maxDistance: Math.max(1, radius),
    });
    let count = 0;
    for (const entity of entities) {
      if (numItemFromEntity(entity)) count++;
    }
    return count;
  } catch {
    return 0;
  }
}

/** 清理场地内本包掉落的道具实体 */
export function clearFieldItems(
  dim: Dimension,
  center: Vector3,
  radius: number,
): void {
  try {
    const entities = dim.getEntities({
      type: "minecraft:item",
      location: center,
      maxDistance: Math.max(1, radius),
    });
    for (const entity of entities) {
      if (numItemFromEntity(entity)) {
        try {
          entity.remove();
        } catch {
          // 忽略单个实体移除失败
        }
      }
    }
  } catch {
    // 忽略
  }
}

// ===================== 准备区模式投票物品 =====================

export const VOTE_ITEM_TYPE = "bearcade:numclash_mode";

export function buildModeVoteItem(lockMode?: ItemLockMode): ItemStack {
  const stack = new ItemStack(VOTE_ITEM_TYPE, 1);
  try {
    stack.nameTag = "§e模式投票 §7(右键/长按)";
    stack.setLore([
      "§7点击选择本局模式",
      "§7数字炸弹 / 数字拔河 / 数字定值",
      "§8准备区投票,票数最多的模式开局",
    ]);
    if (lockMode) stack.lockMode = lockMode;
  } catch {
    // 忽略
  }
  return stack;
}

/** 移除玩家身上的模式投票物品(开局/离场用) */
export function clearVoteItems(player: Player): void {
  try {
    const inventory = player.getComponent(
      EntityComponentTypes.Inventory,
    ) as EntityInventoryComponent | undefined;
    const container = inventory?.container;
    if (!container) return;
    for (let slot = 0; slot < container.size; slot++) {
      if (container.getItem(slot)?.typeId === VOTE_ITEM_TYPE) {
        container.setItem(slot, undefined);
      }
    }
  } catch {
    // 忽略
  }
}

// ===================== 运算卡持有限制(竞速模式用) =====================

/** 统计玩家背包里的数战数决道具"张数"(按堆叠数量累加) */
export function countNumItems(player: Player): number {
  try {
    const inventory = player.getComponent(
      EntityComponentTypes.Inventory,
    ) as EntityInventoryComponent | undefined;
    const container = inventory?.container;
    if (!container) return 0;
    let total = 0;
    for (let slot = 0; slot < container.size; slot++) {
      const stack = container.getItem(slot);
      if (stack && itemDefFromTypeId(stack.typeId)) total += stack.amount;
    }
    return total;
  } catch {
    return 0;
  }
}

/**
 * 随机移除玩家背包里指定"张数"的数战数决道具(优先从非主手槽位开始)。
 * 返回实际移除的张数。
 */
export function removeRandomNumItems(player: Player, count: number): number {
  if (count <= 0) return 0;
  let removed = 0;
  try {
    const inventory = player.getComponent(
      EntityComponentTypes.Inventory,
    ) as EntityInventoryComponent | undefined;
    const container = inventory?.container;
    if (!container) return 0;
    // 收集所有持有运算卡的槽位
    const slots: number[] = [];
    for (let slot = 0; slot < container.size; slot++) {
      const stack = container.getItem(slot);
      if (stack && itemDefFromTypeId(stack.typeId)) slots.push(slot);
    }
    while (removed < count && slots.length > 0) {
      const pick = Math.floor(Math.random() * slots.length);
      const slot = slots[pick];
      const stack = container.getItem(slot);
      if (!stack || !itemDefFromTypeId(stack.typeId)) {
        slots.splice(pick, 1);
        continue;
      }
      if (stack.amount > 1) {
        stack.amount -= 1;
        container.setItem(slot, stack);
      } else {
        container.setItem(slot, undefined);
        slots.splice(pick, 1);
      }
      removed++;
    }
  } catch {
    // 忽略
  }
  return removed;
}

/**
 * 把玩家运算卡数量限制到 limit 以内;超出部分随机清理。
 * 返回被清理的张数(0 = 未超限)。
 */
export function enforceCardLimit(player: Player, limit: number): number {
  const total = countNumItems(player);
  if (total <= limit) return 0;
  return removeRandomNumItems(player, total - limit);
}
