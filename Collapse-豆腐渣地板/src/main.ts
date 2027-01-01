import { system, world } from "@minecraft/server";

import { MinigameRuntime } from "../../shared/minigame-core/runtime";

import { initCollapse, makeCollapseHooks } from "./game";

import { getCollapseConfig, loadCollapseConfig } from "./collapse-config";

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

    partyAvailable: PARTY_AVAILABLE,

    prepSpawn: PREP_SPAWN,

    templateFrom: TEMPLATE_FROM,

    templateTo: TEMPLATE_TO,

    roomCopyOrigin: ROOM_COPY_ORIGIN,

    tickingFrom: TICKING_FROM,

    tickingTo: TICKING_TO,

    // 房间场地已在存档中预铺,加载时不做模板捕获/重置
    resetRoomsOnLoad: false,

    structureId: STRUCTURE_ID,

    templateSpawn: TEMPLATE_SPAWN,


    lobbyDimensionId: LOBBY_DIMENSION_ID,

    ipcChannel: IPC_CHANNEL,

    startDelayTicks: 60 * 20,

    debugStartDelayTicks: 10 * 20,

  },

  makeCollapseHooks(getRuntime),

);



system.beforeEvents.startup.subscribe((event) => {

  runtime.initStartup(event);

});



world.afterEvents.worldLoad.subscribe(() => {

  loadCollapseConfig();

  runtime.config.prepSpawn = getCollapseConfig().prepSpawn;

  runtime.initWorld();

  runtime.initEvents();

  initCollapse(getRuntime);

});

