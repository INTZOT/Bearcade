// ============================================================
// 棋子实体定义 + 模型预览命令
// 模型由 tools/build_models.py 从剪影图体素化生成,资源包:
//   resource-pack/models/entity/atlantis_*.geo.json
//   resource-pack/textures/entity/atlantis/*.png
//   resource-pack/entity/atlantis_*.entity.json
//   entities/atlantis_*.json
// 开发期用 /bearcade:atlantis_models 在面前生成一排模型做实机核对。
// ============================================================
import {
  system,
  CommandPermissionLevel,
  CustomCommandStatus,
  type CustomCommandRegistry,
  type Player,
  type VanillaEntityIdentifier,
} from "@minecraft/server";

/** 小人 6 色(与建模脚本 MEEPLE_COLORS 一致) */
export const MEEPLE_COLORS = ["red", "green", "blue", "yellow", "orange", "white"] as const;
export type MeepleColor = (typeof MEEPLE_COLORS)[number];

export const MEEPLE_ENTITY: Record<MeepleColor, string> = {
  red: "bearcade:atlantis_meeple_red",
  green: "bearcade:atlantis_meeple_green",
  blue: "bearcade:atlantis_meeple_blue",
  yellow: "bearcade:atlantis_meeple_yellow",
  orange: "bearcade:atlantis_meeple_orange",
  white: "bearcade:atlantis_meeple_white",
};

export const BOAT_ENTITY = "bearcade:atlantis_boat";
export const SHARK_ENTITY = "bearcade:atlantis_shark_fin";
export const WHALE_ENTITY = "bearcade:atlantis_whale";
export const DRAGON_ENTITY = "bearcade:atlantis_sea_dragon";

export const PREVIEW_TAG = "atlantis_model_preview";

interface PreviewDef {
  label: string;
  typeIds: string[];
}

const PREVIEW_GRID: PreviewDef[][] = [
  [
    { label: "小人·红", typeIds: [MEEPLE_ENTITY.red] },
    { label: "小人·绿", typeIds: [MEEPLE_ENTITY.green] },
    { label: "小人·蓝", typeIds: [MEEPLE_ENTITY.blue] },
    { label: "小人·黄", typeIds: [MEEPLE_ENTITY.yellow] },
    { label: "小人·橙", typeIds: [MEEPLE_ENTITY.orange] },
    { label: "小人·白", typeIds: [MEEPLE_ENTITY.white] },
  ],
  [
    { label: "船", typeIds: [BOAT_ENTITY] },
    { label: "鲨鱼鳍", typeIds: [SHARK_ENTITY] },
    { label: "鲸鱼", typeIds: [WHALE_ENTITY] },
    { label: "海龙", typeIds: [DRAGON_ENTITY] },
  ],
];

/** 计算实体朝向某点的 yaw(度):yaw 0 = +Z(南),90 = -X(西) */
function yawToward(
  from: { x: number; z: number },
  to: { x: number; z: number },
): number {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  return (Math.atan2(-dx, dz) * 180) / Math.PI;
}

function requireOp(player: Player): { status: CustomCommandStatus; message?: string } | undefined {
  if (!player.hasTag("op")) {
    return { status: CustomCommandStatus.Failure, message: "权限不足:需要 op tag(管理员)" };
  }
  return undefined;
}

/** 在 startup 事件中注册 /bearcade:atlantis_models 与 ..._clear */
export function registerCommands(customCommandRegistry: CustomCommandRegistry): void {
  try {
    customCommandRegistry.registerCommand(
      {
        name: "bearcade:atlantis_models",
        description: "在面前生成一排体素棋子模型(实机核对模型/贴图/朝向)",
        permissionLevel: CommandPermissionLevel.Any,
        cheatsRequired: false,
      },
      (origin) => {
        const entity = origin.sourceEntity;
        if (!entity || entity.typeId !== "minecraft:player") {
          return { status: CustomCommandStatus.Failure, message: "该命令只能由玩家执行" };
        }
        const player = entity as Player;
        const denied = requireOp(player);
        if (denied) return denied;
        system.run(() => {
          spawnPreviewGrid(player);
        });
        return { status: CustomCommandStatus.Success };
      },
    );
    customCommandRegistry.registerCommand(
      {
        name: "bearcade:atlantis_models_clear",
        description: "清除 /bearcade:atlantis_models 生成的预览实体",
        permissionLevel: CommandPermissionLevel.Any,
        cheatsRequired: false,
      },
      (origin) => {
        const entity = origin.sourceEntity;
        if (!entity || entity.typeId !== "minecraft:player") {
          return { status: CustomCommandStatus.Failure, message: "该命令只能由玩家执行" };
        }
        const player = entity as Player;
        const denied = requireOp(player);
        if (denied) return denied;
        system.run(() => {
          const dim = player.dimension;
          const list = dim.getEntities({ tags: [PREVIEW_TAG] });
          for (const e of list) {
            try {
              e.remove();
            } catch {
              // 忽略单个实体移除失败
            }
          }
          player.sendMessage(`§a已清除 ${list.length} 个模型预览实体`);
        });
        return { status: CustomCommandStatus.Success };
      },
    );
    console.warn("[Bearcade atlantis] 模型预览命令已注册");
  } catch (error) {
    console.warn("[Bearcade atlantis] 注册模型预览命令失败", error);
  }
}

function spawnPreviewGrid(player: Player): void {
  const dim = player.dimension;
  // 先清理旧预览
  for (const e of dim.getEntities({ tags: [PREVIEW_TAG] })) {
    try {
      e.remove();
    } catch {
      // 忽略
    }
  }

  const view = player.getViewDirection();
  let fx = view.x;
  let fz = view.z;
  const len = Math.hypot(fx, fz) || 1;
  fx /= len;
  fz /= len;
  const rx = -fz;
  const rz = fx;

  const baseX = player.location.x + fx * 4;
  const baseZ = player.location.z + fz * 4;
  const baseY = player.location.y;
  const spacing = 2.2;
  const rowGap = 2.6;

  let count = 0;
  PREVIEW_GRID.forEach((row, rowIndex) => {
    const centerOffset = (row.length - 1) / 2;
    row.forEach((def, colIndex) => {
      const offset = (colIndex - centerOffset) * spacing;
      const px = baseX + rx * offset + fx * rowIndex * rowGap;
      const pz = baseZ + rz * offset + fz * rowIndex * rowGap;
      const loc = { x: px, y: baseY, z: pz };
      for (const typeId of def.typeIds) {
        try {
          // spawnEntity 的形参类型是 VanillaEntityIdentifier(原版 id 联合类型),
          // 自定义实体 id 需要断言(仓库内既有做法,见 AllStars fighter.ts)。
          const e = dim.spawnEntity(typeId as VanillaEntityIdentifier, loc);
          e.nameTag = def.label;
          e.addTag(PREVIEW_TAG);
          e.teleport(loc, {
            rotation: { x: 0, y: yawToward(loc, player.location) },
          });
          count += 1;
        } catch (error) {
          player.sendMessage(`§c生成 ${def.label} 失败: ${error}`);
        }
      }
    });
  });
  player.sendMessage(
    `§a已生成 ${count} 个棋子模型(面朝你)。用 §f/bearcade:atlantis_models_clear§a 清除。`,
  );
}
