// ============================================================
// 数战数决(NumberClash)入口
// - 接入 shared/minigame-core 房间运行时(2 房 / 3~16 人 / 支持派对)
// - 注册管理员命令 /bearcade:numclash_buildmap 在模板维度生成场地
// - 加载运行时配置(/bearcade:config numclash)
// ============================================================
import {
  system,
  world,
  CommandPermissionLevel,
  CustomCommandStatus,
  type Player,
} from "@minecraft/server";
import { MinigameRuntime } from "../../shared/minigame-core/runtime";
import { initNumClash, makeNumClashHooks } from "./game";
import { buildNumClashMap } from "./map";
import {
  getNumberClashConfig,
  loadNumberClashConfig,
} from "./numclash-config";
import {
  DISPLAY_NAME,
  GAME_ID,
  IPC_CHANNEL,
  LOBBY_DIMENSION_ID,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PACK_ID,
  PARTY_AVAILABLE,
  PREP_SPAWN,
  ROOM_COPY_ORIGIN,
  ROOM_COUNT,
  STRUCTURE_ID,
  TEMPLATE_FROM,
  TEMPLATE_SPAWN,
  TEMPLATE_TO,
  TICKING_FROM,
  TICKING_TO,
} from "./config";

let runtime: MinigameRuntime;
const getRuntime = () => runtime;
runtime = new MinigameRuntime(
  {
    gameId: GAME_ID,
    displayName: DISPLAY_NAME,
    packId: PACK_ID,
    roomCount: ROOM_COUNT,
    maxPlayers: MAX_PLAYERS,
    minPlayers: MIN_PLAYERS,
    // 对局内最低人数由玩法自行判定(数字炸弹剩 1 人即结算),不由共享运行时提前结束
    endGameWhenBelowMin: false,
    partyAvailable: PARTY_AVAILABLE,
    prepSpawn: PREP_SPAWN,
    templateFrom: TEMPLATE_FROM,
    templateTo: TEMPLATE_TO,
    roomCopyOrigin: ROOM_COPY_ORIGIN,
    tickingFrom: TICKING_FROM,
    tickingTo: TICKING_TO,
    // 房间场地已预铺,加载时不做模板捕获/重置
    resetRoomsOnLoad: false,
    structureId: STRUCTURE_ID,
    templateSpawn: TEMPLATE_SPAWN,
    lobbyDimensionId: LOBBY_DIMENSION_ID,
    ipcChannel: IPC_CHANNEL,
    startDelayTicks: 60 * 20,
    debugStartDelayTicks: 10 * 20,
    // 结算后给玩家 5 秒看排名再送回大厅
    endDelayTicks: 100,
  },
  makeNumClashHooks(getRuntime),
);

system.beforeEvents.startup.subscribe((event) => {
  runtime.initStartup(event);

  // 管理员地图构建指令:/bearcade:numclash_buildmap(在模板维度生成场地)
  try {
    event.customCommandRegistry.registerCommand(
      {
        name: "bearcade:numclash_buildmap",
        description: "在模板维度生成数战数决场地(矩形白区+屏障+准备台+观战台)",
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
        const player = entity as Player;
        if (!player.hasTag("op")) {
          return {
            status: CustomCommandStatus.Failure,
            message: "权限不足:需要 op tag(管理员)",
          };
        }
        system.run(() => {
          if (player.dimension.id !== runtime.templateDimensionId()) {
            player.sendMessage(
              "§c请先进入模板维度: /bearcade:tmp tp numclash",
            );
            return;
          }
          buildNumClashMap(player.dimension);
          player.sendMessage(
            "§a数战数决场地已生成!可执行 /bearcade:tmp ap numclash 应用到全部房间。",
          );
        });
        return { status: CustomCommandStatus.Success };
      },
    );
    console.warn(
      "[Bearcade numclash] 地图构建指令 /bearcade:numclash_buildmap 已注册",
    );
  } catch (error) {
    console.warn(
      "[Bearcade numclash] 注册 /bearcade:numclash_buildmap 失败",
      error,
    );
  }
});

world.afterEvents.worldLoad.subscribe(() => {
  loadNumberClashConfig();
  const config = getNumberClashConfig();
  runtime.config.prepSpawn = config.prepSpawn;
  runtime.initWorld();
  console.warn(
    `[Bearcade numclash] 比赛地板 Y=${config.floorY},玩家和道具 Y=${config.floorY + 1},模板 Y=${runtime.config.templateFrom.y}..${runtime.config.templateTo.y}`,
  );
  runtime.initEvents();
  initNumClash(getRuntime);
});
