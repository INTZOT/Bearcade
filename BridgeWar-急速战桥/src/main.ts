import { system, world } from "@minecraft/server";
import { MinigameRuntime } from "../../shared/minigame-core/runtime";
import { initBridgeWar, makeGameHooks } from "./game";
import { getBridgeConfig, loadBridgeConfig } from "./bridge-config";
import { ensureLoadoutEntities } from "./loadout";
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
  TEMPLATE_DIMENSION_ID,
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
    prepSpawn: PREP_SPAWN,
    templateFrom: TEMPLATE_FROM,
    templateTo: TEMPLATE_TO,
    roomCopyOrigin: ROOM_COPY_ORIGIN,
    tickingFrom: TICKING_FROM,
    tickingTo: TICKING_TO,
    tileSize: 64,
    tileWindowed: true,
    structureId: STRUCTURE_ID,
    templateSpawn: TEMPLATE_SPAWN,
    lobbyDimensionId: LOBBY_DIMENSION_ID,
    ipcChannel: IPC_CHANNEL,
    startDelayTicks: 60 * 20,
    debugStartDelayTicks: 10 * 20,
  },
  makeGameHooks(getRuntime),
);

system.beforeEvents.startup.subscribe((event) => {
  runtime.initStartup(event);
});

const LOADOUT_AREA_ID = "bearcade:bridgewar_loadout";

/**
 * 装备仓库实体生成在模板维度 (0,-60,±1);开启 tileWindowed 后模板维度平时
 * 不常加载,spawnEntity 会抛 LocationInUnloadedChunkError。这里建一个 4 区块
 * 的小常加载区(房间 4×66=264,加 4 仍 ≤300),保证仓库实体能生成与读取。
 */
async function ensureLoadoutArea(): Promise<void> {
  try {
    const dim = world.getDimension(TEMPLATE_DIMENSION_ID);
    if (world.tickingAreaManager.hasTickingArea(LOADOUT_AREA_ID)) return;
    await world.tickingAreaManager.createTickingArea(LOADOUT_AREA_ID, {
      dimension: dim,
      from: { x: -2, y: -64, z: -2 },
      to: { x: 2, y: -56, z: 2 },
    });
  } catch (error) {
    console.warn("[Bearcade bridgewar] 装备仓库常加载区创建失败", error);
  }
}

world.afterEvents.worldLoad.subscribe(() => {
  loadBridgeConfig();
  runtime.config.prepSpawn = getBridgeConfig().prepSpawn;
  void ensureLoadoutArea().then(() => ensureLoadoutEntities());
  runtime.initWorld();
  runtime.initEvents();
  initBridgeWar(getRuntime);
});

