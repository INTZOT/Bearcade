import {
  CommandPermissionLevel,
  CustomCommandStatus,
  system,
  world,
  type Player,
} from "@minecraft/server";
import { MinigameRuntime } from "../../shared/minigame-core/runtime";
import {
  applyPursueTemplate,
  buildPursueTemplate,
  ensureGunDisplays,
  placeClosedDoors,
} from "./map";
import {
  getPursueConfig,
  initPursue,
  loadPursueConfig,
  makePursueHooks,
  printPursueDiag,
} from "./game";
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
  PURSUE_CONFIG_DEFAULTS,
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
    endGameWhenBelowMin: false,
    prepSpawn: PREP_SPAWN,
    templateFrom: TEMPLATE_FROM,
    templateTo: TEMPLATE_TO,
    roomCopyOrigin: ROOM_COPY_ORIGIN,
    tickingFrom: TICKING_FROM,
    tickingTo: TICKING_TO,
    structureId: STRUCTURE_ID,
    templateSpawn: TEMPLATE_SPAWN,
    lobbyDimensionId: LOBBY_DIMENSION_ID,
    ipcChannel: IPC_CHANNEL,
    startDelayTicks: PURSUE_CONFIG_DEFAULTS.prepSeconds * 20,
    debugStartDelayTicks: 10 * 20,
    endDelayTicks: 100,
    tileSize: 64,
    tileWindowed: true,
    // 地图约 448×378，整图常加载超过单包区块上限。正式世界保留静态房间，
    // 首次部署由 /bearcade:pursue_buildmap + /bearcade:tmp ap pursue 建立。
    resetRoomsOnLoad: false,
    resetArenaOnGameEnd: false,
  },
  makePursueHooks(getRuntime),
);

system.beforeEvents.startup.subscribe((event) => {
  runtime.initStartup(event);
  try {
    event.customCommandRegistry.registerCommand(
      {
        name: "bearcade:pursue_buildmap",
        description: "在生化追击模板维度拼装完整地图",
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
            message: "权限不足：需要 op tag",
          };
        }
        system.run(() => {
          if (player.dimension.id !== runtime.templateDimensionId()) {
            player.sendMessage("§c请先执行 /bearcade:tmp tp pursue");
            return;
          }
          player.sendMessage("§e开始拼装生化追击地图，请勿离开模板维度。");
          void buildPursueTemplate(player.dimension, (message) => {
            player.sendMessage(`§7${message}`);
          })
            .then(() => {
              player.sendMessage(
                "§a地图拼装完成。请执行 /bearcade:pursue_apply 以安全方式应用到两个房间。",
              );
            })
            .catch((error: unknown) => {
              console.warn("[Bearcade pursue] 地图拼装失败", error);
              player.sendMessage("§c地图拼装失败，请查看内容日志。");
            });
        });
        return { status: CustomCommandStatus.Success };
      },
    );
  } catch (error) {
    console.warn("[Bearcade pursue] 注册地图命令失败", error);
  }
  try {
    event.customCommandRegistry.registerCommand(
      {
        name: "bearcade:pursue_apply",
        description: "逐块、延迟卸载地应用生化追击模板到两个房间",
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
            message: "权限不足：需要 op tag",
          };
        }
        system.run(() => {
          player.sendMessage(
            "§e开始安全应用地图。每块都会等待房间区块加载和写盘；两房合计约需 2 分钟。",
          );
          void (async () => {
            let ok = true;
            for (let roomId = 1; roomId <= ROOM_COUNT; roomId++) {
              ok = await applyPursueTemplate(
                runtime.roomDim(roomId),
                roomId,
                (message) => player.sendMessage(`§7${message}`),
              ) && ok;
            }
            player.sendMessage(
              ok
                ? "§a两个房间的地图、门和选枪区均已应用完成。"
                : "§c应用完成但检测到缺失，请查看上方日志并重试一次。",
            );
          })().catch((error: unknown) => {
            console.warn("[Bearcade pursue] 应用模板失败", error);
            player.sendMessage("§c应用失败，请查看内容日志。");
          });
        });
        return { status: CustomCommandStatus.Success };
      },
    );
  } catch (error) {
    console.warn("[Bearcade pursue] 注册安全应用命令失败", error);
  }
  try {
    event.customCommandRegistry.registerCommand(
      {
        name: "bearcade:pursue_diag",
        description: "输出当前生化追击房间状态",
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
            message: "权限不足：需要 op tag",
          };
        }
        system.run(() => printPursueDiag(player));
        return { status: CustomCommandStatus.Success };
      },
    );
  } catch (error) {
    console.warn("[Bearcade pursue] 注册状态命令失败", error);
  }
});

world.afterEvents.worldLoad.subscribe(() => {
  loadPursueConfig();
  const cfg = getPursueConfig();
  runtime.config.startDelayTicks = cfg.prepSeconds * 20;
  runtime.config.prepSpawn = cfg.prepSpawn;
  runtime.initWorld();
  runtime.initEvents();
  initPursue(getRuntime);

  for (let roomId = 1; roomId <= ROOM_COUNT; roomId++) {
    try {
      const dim = runtime.roomDim(roomId);
      placeClosedDoors(dim);
      ensureGunDisplays(dim);
    } catch (error) {
      console.warn(`[Bearcade pursue] 房间 ${roomId} 初始化补充失败`, error);
    }
  }
});
