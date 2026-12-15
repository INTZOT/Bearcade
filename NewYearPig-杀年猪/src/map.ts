// ============================================================
// 杀年猪 · 地图信息指令
// /bearcade:newyearpig_buildmap —— 输出当前地图/游戏区范围。
// 地图为导入的 nianzhu.mcstructure(整体 52×52,橡木栅栏内 40×40 游戏区),
// 不再由指令生成方块;保留指令便于管理员核对坐标。
// ============================================================
import {
  CommandPermissionLevel,
  CustomCommandStatus,
  system,
  type Player,
} from "@minecraft/server";
import type { MinigameRuntime } from "../../shared/minigame-core/runtime";
import { getNewYearPigConfig } from "./newyearpig-config";

export const BUILD_MAP_COMMAND = "bearcade:newyearpig_buildmap";

export function registerNewYearPigBuildCommand(
  getRuntime: () => MinigameRuntime,
): void {
  system.beforeEvents.startup.subscribe((event) => {
    try {
      event.customCommandRegistry.registerCommand(
        {
          name: BUILD_MAP_COMMAND,
          description: "查看杀年猪地图与游戏区范围(管理员)",
          permissionLevel: CommandPermissionLevel.Any,
          cheatsRequired: false,
        },
        (origin) => {
          const entity = origin.sourceEntity;
          if (!entity || entity.typeId !== "minecraft:player") {
            return {
              status: CustomCommandStatus.Failure,
              message: "该命令只能由玩家执行",
            };
          }
          if (!entity.hasTag("op")) {
            return {
              status: CustomCommandStatus.Failure,
              message: "权限不足:需要 op tag(管理员)",
            };
          }
          const player = entity as Player;
          const runtime = getRuntime();
          if (player.dimension.id !== runtime.templateDimensionId()) {
            return {
              status: CustomCommandStatus.Failure,
              message: "该命令只能在模板维度执行(/bearcade:tmp tp newyearpig)",
            };
          }
          system.run(() => {
            try {
              const cfg = getNewYearPigConfig();
              const from = cfg.mapOrigin;
              const to = {
                x: from.x + cfg.mapSize - 1,
                y: from.y,
                z: from.z + cfg.mapSize - 1,
              };
              player.sendMessage(
                `§a杀年猪地图为导入结构(整体 52×52);游戏区 ${cfg.mapSize}×${cfg.mapSize}:x ${from.x}~${to.x}, y ${from.y}, z ${from.z}~${to.z}`,
              );
              console.warn(
                `[Bearcade newyearpig] 地图信息:游戏区 ${cfg.mapSize}×${cfg.mapSize} @ (${from.x},${from.y},${from.z})`,
              );
            } catch (error) {
              player.sendMessage("§c读取地图信息失败,详情见内容日志");
              console.warn("[Bearcade newyearpig] 读取地图信息失败", error);
            }
          });
          return { status: CustomCommandStatus.Success };
        },
      );
    } catch (error) {
      console.warn("[Bearcade newyearpig] 注册地图指令失败", error);
    }
  });
}

/** 地图为预置结构,无需运行时生成;保留接口以兼容旧调用。 */
export function generateNewYearPigMap(): boolean {
  return true;
}
