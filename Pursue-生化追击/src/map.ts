import {
  EquipmentSlot,
  ItemStack,
  system,
  world,
  type Dimension,
  type Entity,
} from "@minecraft/server";
import {
  MAP_BASE,
  MAP_MAX,
  MAP_MIN,
  MAP_PIECES,
  MAP_SOURCE_BASE,
  type PursuePos,
} from "./config";
import {
  CLASS_JOBS,
  CLASS_SELECTORS,
  DOOR0_CLOSE,
  DOOR0_DESTINATION,
  DOOR0_OPEN,
  DOORS,
  TAG_DISPLAY,
} from "./rules";

const STRUCTURE_NAMESPACE = "bearcade_pursue";
const BUILD_AREA_ID = "bearcade:ta_pursue_build";
const APPLY_AREA_PREFIX = "bearcade:ta_pursue_apply";
const TAG_DISPLAY_VERSION = "bearcade_pursue_display_v2";
/**
 * 预备大厅展示物：盔甲架本体必须隐身，但手持枪械仍然可见。
 * 1 玩家实体恢复“隐藏手持物”attachable 后，普通枪械在展示架上也会被隐藏，
 * 因此展示统一使用保留展示几何的 `xxx` 变体（= reserveItem）。
 */
const DISPLAY_INVISIBILITY_TICKS = 999999;
let displayInvisibilityWarned = false;
const DOOR_OPEN_PARTICLE = "minecraft:huge_explosion_emitter";
/**
 * 旧版地图开门时由命令方块播放“huge 爆炸”粒子。该命令方块已随地图迁移清理
 * 丢失（已核对：当前包内结构、pursue-old-structures-20261106 备份、主世界、
 * Pursue 0.0.3 测试世界与原始完整存档均无 particle/explosion 相关命令方块），
 * 故使用原版 minecraft:huge_explosion_emitter。坐标取“开门/关门结构差异体积”
 * 的中心，即 destination + 门体中心偏移：
 * 0door dest(331,6,203)+(8.5,5.5,12)；1door (249,16,162)+(2,2.5,24.5)；
 * 2door (175,9,86)+(4.5,4.5,3)；3door (63,63,109)+(6,6.5,4.5)；
 * 4door (10,96,163)+(12.5,9.5,15.5)。
 */
const DOOR0_OPEN_PARTICLE: PursuePos = { x: 339.5, y: 11.5, z: 215 };
const DOOR_OPEN_PARTICLES: PursuePos[] = [
  { x: 251, y: 18.5, z: 186.5 },
  { x: 179.5, y: 13.5, z: 89 },
  { x: 69, y: 69.5, z: 113.5 },
  { x: 22.5, y: 105.5, z: 178.5 },
];
let knownPackStructures: Set<string> | undefined;

function add(a: PursuePos, b: PursuePos): PursuePos {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function subtract(a: PursuePos, b: PursuePos): PursuePos {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function structureId(name: string): string {
  return name.startsWith("bearcade_pursue:")
    ? name
    : `${STRUCTURE_NAMESPACE}:${name}`;
}

function mapDestination(origin: PursuePos): PursuePos {
  return add(MAP_BASE, subtract(origin, MAP_SOURCE_BASE));
}

function inMap(position: PursuePos): boolean {
  return (
    position.x >= MAP_MIN.x &&
    position.x <= MAP_MAX.x &&
    position.y >= MAP_MIN.y &&
    position.y <= MAP_MAX.y &&
    position.z >= MAP_MIN.z &&
    position.z <= MAP_MAX.z
  );
}

async function withBuildArea<T>(
  dimension: Dimension,
  from: PursuePos,
  to: PursuePos,
  action: () => T,
): Promise<T> {
  if (world.tickingAreaManager.hasTickingArea(BUILD_AREA_ID)) {
    world.tickingAreaManager.removeTickingArea(BUILD_AREA_ID);
  }
  await world.tickingAreaManager.createTickingArea(BUILD_AREA_ID, {
    dimension,
    from,
    to,
  });
  await system.waitTicks(4);
  try {
    return action();
  } finally {
    if (world.tickingAreaManager.hasTickingArea(BUILD_AREA_ID)) {
      world.tickingAreaManager.removeTickingArea(BUILD_AREA_ID);
    }
  }
}

function removeEntityIfNeeded(entity: {
  typeId: string;
  getTags?: () => string[];
  remove: () => void;
}): void {
  if (entity.typeId === "minecraft:painting") return;
  try {
    if (entity.getTags?.().includes(TAG_DISPLAY)) return;
  } catch {
    // Ignore entities that disappear while the area is being scanned.
  }
  try {
    entity.remove();
  } catch {
    // Ignore an entity that unloads between lookup and deletion.
  }
}

export function placeStructure(
  dimension: Dimension,
  id: string,
  location: PursuePos,
): boolean {
  try {
    const canonical = structureId(id);
    knownPackStructures ??= new Set(world.structureManager.getPackStructureIds());
    if (!knownPackStructures.has(canonical)) return false;
    world.structureManager.place(canonical, dimension, location);
    return true;
  } catch (error) {
    console.warn(`[Bearcade pursue] 放置结构失败 ${id}`, error);
    return false;
  }
}

export function placeClosedDoors(dimension: Dimension): void {
  placeStructure(dimension, DOOR0_CLOSE, DOOR0_DESTINATION);
  for (const door of DOORS) {
    placeStructure(dimension, door.structureClose, door.destination);
  }
}

export function ensureClassSelectorBlocks(dimension: Dimension): void {
  for (const selector of CLASS_SELECTORS) {
    try {
      const block = dimension.getBlock(selector.location);
      if (block?.typeId !== "minecraft:gold_block") {
        block?.setType("minecraft:gold_block");
      }
    } catch {
      // The room may not be loaded yet; this is retried before every round.
    }
  }
}

function spawnDoorOpenParticles(
  dimension: Dimension,
  position: PursuePos,
): void {
  try {
    dimension.spawnParticle(DOOR_OPEN_PARTICLE, position);
  } catch (error) {
    console.warn("[Bearcade pursue] 开门爆炸粒子播放失败", error);
  }
}

export function openDoor(
  dimension: Dimension,
  index: number,
): boolean {
  if (index < 0) {
    const opened = placeStructure(dimension, DOOR0_OPEN, DOOR0_DESTINATION);
    if (opened) spawnDoorOpenParticles(dimension, DOOR0_OPEN_PARTICLE);
    return opened;
  }
  const door = DOORS[index];
  if (!door) return false;
  const opened = placeStructure(dimension, door.structureOpen, door.destination);
  if (opened) spawnDoorOpenParticles(dimension, DOOR_OPEN_PARTICLES[index]);
  return opened;
}

export async function buildPursueTemplate(
  dimension: Dimension,
  report: (message: string) => void,
): Promise<void> {
  let placed = 0;
  for (const piece of MAP_PIECES) {
    const destination = mapDestination(piece.origin);
    const end = add(destination, {
      x: piece.size.x - 1,
      y: piece.size.y - 1,
      z: piece.size.z - 1,
    });
    const ok = await withBuildArea(
      dimension,
      destination,
      end,
      () => {
        const placedOk = placeStructure(
          dimension,
          `${STRUCTURE_NAMESPACE}:${piece.id}`,
          destination,
        );
        if (placedOk) {
          for (const entity of dimension.getEntities()) {
            const position = entity.location;
            if (
              position.x >= destination.x &&
              position.x <= end.x &&
              position.y >= destination.y &&
              position.y <= end.y &&
              position.z >= destination.z &&
              position.z <= end.z
            ) {
              removeEntityIfNeeded(entity);
            }
          }
        }
        return placedOk;
      },
    );
    if (ok) {
      placed++;
      if (placed % 4 === 0) {
        report(`地图拼装中：${placed}/${MAP_PIECES.length}`);
      }
    }
    await system.waitTicks(1);
  }
  placeClosedDoors(dimension);
  ensureClassSelectorBlocks(dimension);
  ensureGunDisplays(dimension);
  report(`地图拼装完成：${placed}/${MAP_PIECES.length} 个分片。`);
}

/**
 * 展示用盔甲架必须“看不见本体、打不到、交互不到”，但手里的枪要保持可见。
 * 隐身效果对 armor_stand 不保证被支持，失败时只记录，不影响展示生成；
 * 该函数在每次 ensureGunDisplays 调用时都会重刷，避免效果到期或实体重载后显形。
 */
function hideGunDisplay(entity: Entity): void {
  try {
    entity.addEffect("minecraft:invisibility", DISPLAY_INVISIBILITY_TICKS, {
      showParticles: false,
    });
  } catch (error) {
    if (!displayInvisibilityWarned) {
      displayInvisibilityWarned = true;
      console.warn("[Bearcade pursue] 盔甲架隐身效果应用失败", error);
    }
  }
}

function displayItemId(selector: (typeof CLASS_SELECTORS)[number]): string {
  // `xxx` 变体保留展示用 attachable/几何；普通枪械在玩家实体恢复后会被隐藏。
  return CLASS_JOBS[selector.job].reserveItem;
}

export function ensureGunDisplays(dimension: Dimension): void {
  ensureClassSelectorBlocks(dimension);
  const expectedNames = new Set(
    CLASS_SELECTORS.map((selector) => `bearcade_pursue_gun_${selector.job}`),
  );
  let found: Entity[] = [];
  try {
    found = dimension.getEntities({ tags: [TAG_DISPLAY] });
  } catch {
    // The lobby chunks may still be streaming in; retried on the next call.
  }
  const current: Entity[] = [];
  for (const entity of found) {
    try {
      if (!entity.getTags().includes(TAG_DISPLAY_VERSION)) {
        entity.remove();
        continue;
      }
    } catch {
      continue;
    }
    current.push(entity);
  }
  const names = new Set(current.map((entity) => entity.nameTag));
  if (
    current.length === expectedNames.size &&
    [...expectedNames].every((name) => names.has(name))
  ) {
    for (const entity of current) hideGunDisplay(entity);
    return;
  }
  try {
    for (const entity of current) entity.remove();
  } catch {
    // A display can be removed between lookup and cleanup.
  }

  for (const selector of CLASS_SELECTORS) {
    const displayId = `bearcade_pursue_gun_${selector.job}`;
    try {
      const entity = dimension.spawnEntity("minecraft:armor_stand", selector.display);
      entity.nameTag = displayId;
      entity.addTag(TAG_DISPLAY);
      entity.addTag(TAG_DISPLAY_VERSION);
      entity
        .getComponent("minecraft:equippable")
        ?.setEquipment(
          EquipmentSlot.Mainhand,
          new ItemStack(displayItemId(selector), 1),
        );
      hideGunDisplay(entity);
    } catch (error) {
      console.warn("[Bearcade pursue] 创建枪械展示失败", error);
    }
  }
}

async function withApplyArea<T>(
  dimension: Dimension,
  roomId: number,
  from: PursuePos,
  to: PursuePos,
  action: () => T,
): Promise<T> {
  const id = `${APPLY_AREA_PREFIX}_${roomId}`;
  if (world.tickingAreaManager.hasTickingArea(id)) {
    world.tickingAreaManager.removeTickingArea(id);
  }
  await world.tickingAreaManager.createTickingArea(id, {
    dimension,
    from,
    to,
  });
  await system.waitTicks(10);
  try {
    const result = action();
    // structureManager.place() is queued against loaded chunks. Keep the
    // window alive long enough for disk-backed room chunks to finish writing.
    await system.waitTicks(16);
    return result;
  } finally {
    if (world.tickingAreaManager.hasTickingArea(id)) {
      world.tickingAreaManager.removeTickingArea(id);
    }
    await system.waitTicks(2);
  }
}

/**
 * Safer replacement for applying the large template through the shared
 * windowed copier. Each 64×160×64 slice gets its own longer-lived ticking
 * area so no queued structure placement is discarded on immediate unload.
 */
export async function applyPursueTemplate(
  dimension: Dimension,
  roomId: number,
  report: (message: string) => void,
): Promise<boolean> {
  let placed = 0;
  for (let index = 0; index < MAP_PIECES.length; index++) {
    const piece = MAP_PIECES[index];
    const destination = mapDestination(piece.origin);
    const end = add(destination, {
      x: piece.size.x - 1,
      y: piece.size.y - 1,
      z: piece.size.z - 1,
    });
    const ok = await withApplyArea(
      dimension,
      roomId,
      destination,
      end,
      () => placeStructure(dimension, piece.id, destination),
    );
    if (ok) placed++;
    if ((index + 1) % 4 === 0 || index === MAP_PIECES.length - 1) {
      report(`房间 ${roomId}：${index + 1}/${MAP_PIECES.length}`);
    }
  }
  placeClosedDoors(dimension);
  ensureClassSelectorBlocks(dimension);
  ensureGunDisplays(dimension);
  const selectorsOk = CLASS_SELECTORS.every((selector) => {
    try {
      return dimension.getBlock(selector.location)?.typeId === "minecraft:gold_block";
    } catch {
      return false;
    }
  });
  report(
    `房间 ${roomId} 完成：${placed}/${MAP_PIECES.length}，选枪金块${selectorsOk ? "正常" : "缺失"}`,
  );
  return placed === MAP_PIECES.length && selectorsOk;
}

export function templatePositionIsValid(position: PursuePos): boolean {
  return inMap(position);
}
