import {
  world,
  system,
  EquipmentSlot,
  ItemStack,
  type Container,
  type Entity,
  type Player,
  type VanillaEntityIdentifier,
} from "@minecraft/server";
import { clearAllPlayerItems } from "../../shared/minigame-core/playerItems";
import { TEMPLATE_DIMENSION_ID } from "./config";

const DUMMY_TYPE = "bearcade:bridgewar_loadout_dummy";
const INVENTORY_SLOTS = 36;
const SLOT_HELMET = 36;
const SLOT_CHEST = 37;
const SLOT_LEGGINGS = 38;
const SLOT_BOOTS = 39;
const SLOT_OFFHAND = 40;

type Team = "red" | "blue";

function teamTag(team: Team): string {
  return team === "red" ? "bearcade:bw_red_loadout" : "bearcade:bw_blue_loadout";
}

/** 找不到仓库实体时当场重建(兜底);失败返回 undefined(不在此打日志,由调用方处理) */
function ensureTeamEntity(team: Team): Entity | undefined {
  try {
    const dimension = world.getDimension(TEMPLATE_DIMENSION_ID);
    const tag = teamTag(team);
    const existing = dimension
      .getEntities({ type: DUMMY_TYPE })
      .find((entity) => entity.nameTag === tag);
    if (existing) return existing;
    const entity = dimension.spawnEntity(
      DUMMY_TYPE as VanillaEntityIdentifier,
      {
        x: 0,
        y: -60,
        z: team === "red" ? -1 : 1,
      },
    );
    entity.nameTag = tag;
    return entity;
  } catch {
    // 模板维度区块可能尚未加载(LocationInUnloadedChunkError),返回 undefined 交由上层重试
    return undefined;
  }
}

export function ensureLoadoutEntities(): void {
  // 模板维度区块在 worldLoad 初期可能尚未加载,spawnEntity 抛
  // LocationInUnloadedChunkError(被 ensureTeamEntity 吞掉转 undefined),
  // 因此按返回值统计失败并延迟重试,全部成功即结束;30 次(约 60 秒)后仍失败才告警
  let remaining = 30;
  const trySpawn = (): void => {
    let failed = false;
    for (const team of ["red", "blue"] as const) {
      if (!ensureTeamEntity(team)) failed = true;
    }
    if (failed && remaining > 0) {
      remaining--;
      system.runTimeout(trySpawn, 40);
    } else if (failed) {
      console.warn(
        "[Bearcade bridgewar] 装备仓库实体生成失败(重试 30 次后仍未成功)",
      );
    }
  };
  trySpawn();
}

export function saveLoadout(team: Team, player: Player): boolean {
  const entity = ensureTeamEntity(team);
  if (!entity) return false;
  const container = entity.getComponent("minecraft:inventory") as
    | import("@minecraft/server").EntityInventoryComponent
    | undefined;
  const playerInventory = player.getComponent("minecraft:inventory") as
    | import("@minecraft/server").EntityInventoryComponent
    | undefined;
  const equippable = player.getComponent("minecraft:equippable") as
    | import("@minecraft/server").EntityEquippableComponent
    | undefined;
  if (!container?.container || !playerInventory?.container) return false;

  for (let slot = 0; slot < INVENTORY_SLOTS; slot++) {
    container.container.setItem(slot, playerInventory.container.getItem(slot));
  }
  container.container.setItem(SLOT_HELMET, equippable?.getEquipment(EquipmentSlot.Head));
  container.container.setItem(SLOT_CHEST, equippable?.getEquipment(EquipmentSlot.Chest));
  container.container.setItem(SLOT_LEGGINGS, equippable?.getEquipment(EquipmentSlot.Legs));
  container.container.setItem(SLOT_BOOTS, equippable?.getEquipment(EquipmentSlot.Feet));
  container.container.setItem(SLOT_OFFHAND, equippable?.getEquipment(EquipmentSlot.Offhand));
  return true;
}

export function clearLoadout(team: Team): boolean {
  const entity = ensureTeamEntity(team);
  if (!entity) return false;
  const container = entity.getComponent("minecraft:inventory") as
    | import("@minecraft/server").EntityInventoryComponent
    | undefined;
  if (!container?.container) return false;
  for (let slot = 0; slot <= SLOT_OFFHAND; slot++) {
    container.container.setItem(slot, undefined);
  }
  return true;
}

/** 补足一组本队羊毛,保留预设中已有的所有物品。 */
function ensureTeamWool(team: Team, player: Player, inventory: Container): void {
  const wool = team === "red" ? "minecraft:red_wool" : "minecraft:blue_wool";
  const partialStacks: { slot: number; item: ItemStack }[] = [];
  let missing = 64;
  for (let slot = 0; slot < inventory.size; slot++) {
    const item = inventory.getItem(slot);
    if (item?.typeId !== wool) continue;
    missing -= item.amount;
    if (missing <= 0) return;
    if (item.amount < item.maxAmount) partialStacks.push({ slot, item });
  }

  for (const { slot, item } of partialStacks) {
    const amount = Math.min(missing, item.maxAmount - item.amount);
    item.amount += amount;
    inventory.setItem(slot, item);
    missing -= amount;
    if (missing === 0) return;
  }

  if (inventory.addItem(new ItemStack(wool, missing))) {
    player.sendMessage("§c预设背包已满,无法补足本队羊毛;请联系管理员调整装备预设");
  }
}

export function applyLoadout(team: Team, player: Player): void {
  const playerInventory = player.getComponent("minecraft:inventory") as
    | import("@minecraft/server").EntityInventoryComponent
    | undefined;
  const inventory = playerInventory?.container;
  if (!inventory) return;
  const equippable = player.getComponent("minecraft:equippable") as
    | import("@minecraft/server").EntityEquippableComponent
    | undefined;
  const storage = ensureTeamEntity(team)?.getComponent("minecraft:inventory")
    ?.container;
  if (!storage) {
    console.warn(`[Bearcade bridgewar] 装备仓库不可用(team=${team}),使用默认装备`);
  }
  const preset = Array.from({ length: SLOT_OFFHAND + 1 }, (_, slot) =>
    storage?.getItem(slot),
  );

  for (let slot = 0; slot < INVENTORY_SLOTS; slot++) {
    inventory.setItem(slot, preset[slot]);
  }
  equippable?.setEquipment(EquipmentSlot.Head, preset[SLOT_HELMET]);
  equippable?.setEquipment(EquipmentSlot.Chest, preset[SLOT_CHEST]);
  equippable?.setEquipment(EquipmentSlot.Legs, preset[SLOT_LEGGINGS]);
  equippable?.setEquipment(EquipmentSlot.Feet, preset[SLOT_BOOTS]);
  equippable?.setEquipment(EquipmentSlot.Offhand, preset[SLOT_OFFHAND]);

  if (!preset.some(Boolean)) {
    inventory.setItem(0, new ItemStack("minecraft:stone_sword"));
    inventory.setItem(1, new ItemStack("minecraft:shears"));
  }
  ensureTeamWool(team, player, inventory);
}

/** 清空玩家全套物品(背包/盔甲/副手),统一走共享实现 */
export function clearPlayerInventory(player: Player): void {
  clearAllPlayerItems(player);
}
