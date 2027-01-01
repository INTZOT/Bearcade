// ============================================================
// 烫手山芋(HotPotato)运行时配置(/bearcade:config hotpotato)
// ============================================================
import { system, type Player } from "@minecraft/server";
import type { MinigameRuntime } from "../../shared/minigame-core/runtime";
import {
  loadGameConfig,
  saveGameConfig,
} from "../../shared/minigame-core/configStore";
import {
  openConfigMenu,
  openIntEditor,
  openVec3Editor,
} from "../../shared/minigame-core/configUi";
import {
  GAME_ID,
  HOTPOTATO_CONFIG_DEFAULTS,
  type HotPotatoConfig,
} from "./config";

let cfg: HotPotatoConfig = { ...HOTPOTATO_CONFIG_DEFAULTS };

export function getHotPotatoConfig(): HotPotatoConfig {
  return cfg;
}

export function loadHotPotatoConfig(): void {
  cfg = loadGameConfig(GAME_ID, HOTPOTATO_CONFIG_DEFAULTS);
}

function persist(): void {
  saveGameConfig(GAME_ID, { ...cfg });
}

function backTo(player: Player, runtime: MinigameRuntime): () => void {
  return () => openHotPotatoConfig(player, runtime);
}

export function openHotPotatoConfig(
  player: Player,
  runtime: MinigameRuntime,
): void {
  if (runtime.hasActiveGame()) {
    player.sendMessage("§c当前有对局进行中,禁止修改配置");
    return;
  }
  openConfigMenu(player, "烫手山芋 · 配置", [
    {
      label: "准备房间坐标",
      open: () =>
        openVec3Editor(
          player,
          "准备房间坐标",
          cfg.prepSpawn,
          (value) => {
            cfg.prepSpawn = value;
            persist();
            runtime.config.prepSpawn = value;
            runtime.resendRegister();
          },
          backTo(player, runtime),
        ),
    },
    {
      label: "首轮引信(秒)",
      open: () =>
        openIntEditor(
          player,
          "首轮引信(秒)",
          cfg.fuseStartSeconds,
          (value) => {
            cfg.fuseStartSeconds = value;
            persist();
          },
          {
            min: 5,
            max: 60,
            hint: "第一轮爆炸倒计时的秒数",
            back: backTo(player, runtime),
          },
        ),
    },
    {
      label: "引信下限(秒)",
      open: () =>
        openIntEditor(
          player,
          "引信下限(秒)",
          cfg.fuseFloorSeconds,
          (value) => {
            cfg.fuseFloorSeconds = value;
            persist();
          },
          {
            min: 3,
            max: 60,
            hint: "引信随淘汰缩短,不会低于这个秒数",
            back: backTo(player, runtime),
          },
        ),
    },
    {
      label: "每淘汰递减(秒)",
      open: () =>
        openIntEditor(
          player,
          "每淘汰递减(秒)",
          cfg.fuseDecreaseSeconds,
          (value) => {
            cfg.fuseDecreaseSeconds = value;
            persist();
          },
          {
            min: 0,
            max: 10,
            hint: "每淘汰 1 人,引信减少的秒数",
            back: backTo(player, runtime),
          },
        ),
    },
    {
      label: "传递冷却(0.1秒)",
      open: () =>
        openIntEditor(
          player,
          "传递冷却(0.1秒)",
          Math.max(1, Math.round(cfg.passCooldownTicks / 2)),
          (value) => {
            cfg.passCooldownTicks = value * 2;
            persist();
          },
          {
            min: 1,
            max: 30,
            hint: "烫手山芋交接后的冷却时间,如 7 = 0.7 秒",
            back: backTo(player, runtime),
          },
        ),
    },
    {
      label: "传递距离(0.5格)",
      open: () =>
        openIntEditor(
          player,
          "传递距离(0.5格)",
          Math.max(1, Math.round(cfg.passRange * 2)),
          (value) => {
            cfg.passRange = value / 2;
            persist();
          },
          {
            min: 2,
            max: 20,
            hint: "持有者击打传递的最大距离,如 9 = 4.5 格",
            back: backTo(player, runtime),
          },
        ),
    },
    {
      label: "观战点坐标",
      open: () =>
        openVec3Editor(
          player,
          "观战点坐标(淘汰玩家传送点)",
          cfg.spectateSpot,
          (value) => {
            cfg.spectateSpot = value;
            persist();
          },
          backTo(player, runtime),
        ),
    },
    {
      label: "恢复默认",
      open: () =>
        openConfigMenu(player, "确认恢复默认", [
          {
            label: "确认",
            open: () => {
              cfg = { ...HOTPOTATO_CONFIG_DEFAULTS };
              persist();
              runtime.config.prepSpawn = cfg.prepSpawn;
              runtime.resendRegister();
              player.sendMessage("§a已恢复默认");
            },
          },
        ]),
    },
  ]);
}

// system 目前未直接使用,保留便于后续扩展表单时使用
void system;
