import { system, world } from "@minecraft/server";
import { MinigameRuntime } from "../../shared/minigame-core/runtime";
import { initHotPotato, makeHotPotatoHooks } from "./game";
import {
  getHotPotatoConfig,
  loadHotPotatoConfig,
} from "./hotpotato-config";
import {
  DISPLAY_NAME,
  GAME_ID,
  IPC_CHANNEL,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PARTY_AVAILABLE,
  PACK_ID,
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
    prepSpawn: PREP_SPAWN,
    templateFrom: TEMPLATE_FROM,
    templateTo: TEMPLATE_TO,
    roomCopyOrigin: ROOM_COPY_ORIGIN,
    tickingFrom: TICKING_FROM,
    tickingTo: TICKING_TO,
    structureId: STRUCTURE_ID,
    templateSpawn: TEMPLATE_SPAWN,
    ipcChannel: IPC_CHANNEL,
    startDelayTicks: 60 * 20,
    debugStartDelayTicks: 10 * 20,
    // 结算后留 5 秒给玩家看胜者再回大厅
    endDelayTicks: 100,
    // 房间/模板场地已随地图整张预铺,加载时不再从模板重建
    resetRoomsOnLoad: false,
    // 对局不改动方块,结束时只清理玩家和标记,跳过场地复制
    resetArenaOnGameEnd: false,
  },
  makeHotPotatoHooks(getRuntime),
);

system.beforeEvents.startup.subscribe((event) => {
  runtime.initStartup(event);
});

world.afterEvents.worldLoad.subscribe(() => {
  loadHotPotatoConfig();
  runtime.config.prepSpawn = getHotPotatoConfig().prepSpawn;
  runtime.initWorld();
  runtime.initEvents();
  initHotPotato(getRuntime);
});
