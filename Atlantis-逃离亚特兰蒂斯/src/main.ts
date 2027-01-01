// ============================================================
// 逃离亚特兰蒂斯(Atlantis)入口
// - 接入 shared/minigame-core 房间运行时(2 房 / 每房 2~6 人)
// - 注册命令:/bearcade:atlantis_buildmap 建图、/bearcade:atlantis_models 模型预览、
//   /bearcade:atlantis_rejoin 中途退出回归(任何玩家)
// - worldLoad 后加载运行时配置并初始化玩法事件
// ============================================================
import {
  system,
  world,
  CommandPermissionLevel,
  CustomCommandStatus,
  type Player,
} from "@minecraft/server";
import { MinigameRuntime } from "../../shared/minigame-core/runtime";
import {
  getAtlantisConfig,
  initAtlantis,
  loadAtlantisConfig,
  makeAtlantisHooks,
  clickTest,
  printDiag,
  rejoinAtlantis,
} from "./game";
import { buildAtlantisMap } from "./map";
import { registerCommands as registerModelPreviewCommands } from "./models";
import {
  ATLANTIS_MINIGAME_CONFIG,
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
    partyAvailable: PARTY_AVAILABLE,
    // 中途退出/掉线不结束对局:由玩法内的随机代理接管,玩家可 /bearcade:atlantis_rejoin 回归
    ...ATLANTIS_MINIGAME_CONFIG,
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
  },
  makeAtlantisHooks(getRuntime),
);

system.beforeEvents.startup.subscribe((event) => {
  runtime.initStartup(event);
  registerModelPreviewCommands(event.customCommandRegistry);

  // 中途退出回归指令(任何玩家可用):把玩家送回自己仍在进行的对局
  // 注意:重连时 Core 的 initialSpawn 会先把玩家送回大厅并初始化数据,本命令在那之后执行
  try {
    event.customCommandRegistry.registerCommand(
      {
        name: "bearcade:atlantis_rejoin",
        description: "回归仍在进行的逃离亚特兰蒂斯对局(中途退出/掉线后使用)",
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
        system.run(() => rejoinAtlantis(player));
        return { status: CustomCommandStatus.Success };
      },
    );
    console.warn(
      "[Bearcade atlantis] 回归指令 /bearcade:atlantis_rejoin 已注册",
    );
  } catch (error) {
    console.warn(
      "[Bearcade atlantis] 注册 /bearcade:atlantis_rejoin 失败",
      error,
    );
  }

  // 管理员地图构建指令:/bearcade:atlantis_buildmap(在模板维度生成棋盘场地)
  try {
    event.customCommandRegistry.registerCommand(
      {
        name: "bearcade:atlantis_buildmap",
        description: "在模板维度生成逃离亚特兰蒂斯棋盘场地(棋盘 + 安全岛 + 准备平台)",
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
            player.sendMessage("§c请先进入模板维度: /bearcade:tmp tp atlantis");
            return;
          }
          buildAtlantisMap(player.dimension);
          player.sendMessage(
            "§a逃离亚特兰蒂斯棋盘已生成!可执行 /bearcade:tmp ap atlantis 应用到全部房间。",
          );
        });
        return { status: CustomCommandStatus.Success };
      },
    );
    console.warn(
      "[Bearcade atlantis] 地图构建指令 /bearcade:atlantis_buildmap 已注册",
    );
    // 调试自检命令(管理员):打印当前房间对局状态
    event.customCommandRegistry.registerCommand(
      {
        name: "bearcade:atlantis_diag",
        description: "打印当前逃离亚特兰蒂斯房间的对局状态(自检用,管理员)",
        permissionLevel: CommandPermissionLevel.Any,
        cheatsRequired: false,
      },
      (origin) => {
        const entity = origin.sourceEntity;
        if (!entity || entity.typeId !== "minecraft:player") {
          return { status: CustomCommandStatus.Failure, message: "该命令只能由玩家执行" };
        }
        const player = entity as Player;
        if (!player.hasTag("op")) {
          return { status: CustomCommandStatus.Failure, message: "权限不足:需要 op tag(管理员)" };
        }
        system.run(() => printDiag(player));
        return { status: CustomCommandStatus.Success };
      },
    );
    // 点击射线自检(管理员):两条射线各测一次,并开启本局点击调试
    event.customCommandRegistry.registerCommand(
      {
        name: "bearcade:atlantis_clicktest",
        description: "点击射线自检:测试 6 格内实体/棋盘格命中并开启本局点击调试(管理员)",
        permissionLevel: CommandPermissionLevel.Any,
        cheatsRequired: false,
      },
      (origin) => {
        const entity = origin.sourceEntity;
        if (!entity || entity.typeId !== "minecraft:player") {
          return { status: CustomCommandStatus.Failure, message: "该命令只能由玩家执行" };
        }
        const player = entity as Player;
        if (!player.hasTag("op")) {
          return { status: CustomCommandStatus.Failure, message: "权限不足:需要 op tag(管理员)" };
        }
        system.run(() => clickTest(player));
        return { status: CustomCommandStatus.Success };
      },
    );
  } catch (error) {
    console.warn(
      "[Bearcade atlantis] 注册 /bearcade:atlantis_buildmap 失败",
      error,
    );
  }
});

world.afterEvents.worldLoad.subscribe(() => {
  const cfg = loadAtlantisConfig();
  runtime.config.prepSpawn = cfg.prepSpawn;
  runtime.initWorld();
  runtime.initEvents();
  initAtlantis();
  void getAtlantisConfig;
});
