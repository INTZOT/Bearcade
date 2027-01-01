import { world, system } from "@minecraft/server";
import { GameRegistry } from "./registry";
import { initIpc, requestGameRegistration } from "./ipc";
import { initLobby, ensureClockForAll } from "./lobby";
import { refreshRoomViews, setUiRegistry } from "./ui";
import { initDevPanel, refreshDevViews } from "./devenv";
import { initCommands } from "./commands";
import { broadcastPartyMode, loadPartyMode } from "./party";
import { loadGameAccess } from "./access";
import { LOBBY_DIMENSION_ID } from "./types";
import { MAIN_CITY_DIMENSION_ID } from "../../shared/minigame-core/lobby";

const POLL_INTERVAL_TICKS = 40; // 2 秒

let registry: GameRegistry | undefined;
initCommands(() => registry);

if (LOBBY_DIMENSION_ID === MAIN_CITY_DIMENSION_ID) {
  system.beforeEvents.startup.subscribe(({ dimensionRegistry }) => {
    try {
      dimensionRegistry.registerCustomDimension(MAIN_CITY_DIMENSION_ID);
    } catch (error) {
      console.warn("[Bearcade Core] 主城维度注册失败", error);
    }
  });
}

world.afterEvents.worldLoad.subscribe(() => {
  // 工作室挖掘货架材料依赖原版方块掉落。
  try {
    world.gameRules.doTileDrops = true;
  } catch (error) {
    console.warn("[Bearcade Core] 无法启用方块掉落", error);
  }
  loadPartyMode();
  loadGameAccess();
  // 等游戏包加载后广播一次当前派对状态,并请求一次重注册
  // (兜底"游戏包 game.register 早于 Core 订阅而丢失"的极端情况)
  system.runTimeout(() => {
    broadcastPartyMode();
    requestGameRegistration();
  }, 40);
  const coreRegistry = new GameRegistry();
  registry = coreRegistry;
  setUiRegistry(coreRegistry);
  initIpc(coreRegistry);
  initLobby(coreRegistry);
  initDevPanel(coreRegistry);

  system.runInterval(() => {
    coreRegistry.tick(system.currentTick);
    refreshRoomViews();
    refreshDevViews();
  }, POLL_INTERVAL_TICKS);

  ensureClockForAll();
  console.warn(
    "[Bearcade Core] 已加载:大厅、DDUI 菜单、入房校验、开发者面板(右键命令方块矿车)就绪",
  );
});
