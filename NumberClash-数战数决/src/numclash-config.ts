// ============================================================
// 数战数决运行时配置(/bearcade:config numclash)
// 所有数值均可在游戏内调整并持久化(动态属性),对局进行中禁止修改。
// ============================================================
import { world, type Player } from "@minecraft/server";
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
  MODE_IDS,
  MODE_NAMES,
  NUMBERCLASH_CONFIG_DEFAULTS,
  type ModeId,
  type NumberClashConfig,
} from "./config";
import {
  isLegacyNumberClashTemplateBounds,
  migrateLegacyNumberClashConfig,
} from "./numclash-migration";

let cfg: NumberClashConfig = { ...NUMBERCLASH_CONFIG_DEFAULTS };

export function getNumberClashConfig(): NumberClashConfig {
  return cfg;
}

export function loadNumberClashConfig(): void {
  const migration = migrateLegacyNumberClashConfig(
    loadGameConfig(GAME_ID, NUMBERCLASH_CONFIG_DEFAULTS),
  );
  cfg = migration.config;
  if (migration.changed) persist();

  // 已保存的旧默认模板范围会覆盖运行时的新版默认值。
  const boundsKey = `bearcade:template_bounds_${GAME_ID}`;
  try {
    const raw = world.getDynamicProperty(boundsKey);
    if (typeof raw !== "string") return;
    if (isLegacyNumberClashTemplateBounds(raw)) {
      world.setDynamicProperty(boundsKey, undefined);
      console.warn("[Bearcade numclash] 已将旧桌底模板范围迁移到桌面");
    }
  } catch (error) {
    console.warn("[Bearcade numclash] 检查旧模板范围失败", error);
  }
}

function persist(): void {
  saveGameConfig(GAME_ID, { ...cfg });
}

function activeGuard(player: Player, runtime: MinigameRuntime): boolean {
  if (runtime.hasActiveGame()) {
    player.sendMessage("§c当前有对局进行中,禁止修改配置");
    return false;
  }
  return true;
}

function mainMenu(player: Player, runtime: MinigameRuntime): void {
  if (!activeGuard(player, runtime)) return;
  openConfigMenu(player, "数战数决 · 配置", [
    { label: "场地设置", open: () => arenaMenu(player, runtime) },
    { label: "数字炸弹 · 节奏", open: () => bombMenu(player, runtime) },
    { label: "团队竞速 · 目标与时限", open: () => raceMenu(player, runtime) },
    { label: "道具刷新", open: () => itemMenu(player, runtime) },
    { label: "准备区默认模式", open: () => modeMenu(player, runtime) },
    {
      label: "恢复默认",
      open: () =>
        openConfigMenu(player, "确认恢复默认", [
          {
            label: "确认恢复",
            open: () => {
              cfg = { ...NUMBERCLASH_CONFIG_DEFAULTS, prepSpawn: cfg.prepSpawn };
              persist();
              player.sendMessage("§a已恢复默认(保留准备房间坐标)");
              mainMenu(player, runtime);
            },
          },
          { label: "取消", open: () => mainMenu(player, runtime) },
        ]),
    },
  ]);
}

function arenaMenu(player: Player, runtime: MinigameRuntime): void {
  if (!activeGuard(player, runtime)) return;
  const back = () => mainMenu(player, runtime);
  openConfigMenu(player, "数战数决 · 场地设置", [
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
          back,
        ),
    },
    {
      label: "场地中心(x/z)",
      open: () =>
        openVec3Editor(
          player,
          "场地中心(x/z 生效,y 由 floorY 决定)",
          cfg.arenaCenter,
          (value) => {
            cfg.arenaCenter = value;
            persist();
          },
          back,
        ),
    },
    {
      label: "地板顶层 Y",
      open: () =>
        openIntEditor(
          player,
          "地板顶层 Y",
          cfg.floorY,
          (value) => {
            cfg.floorY = value;
            persist();
          },
          {
            min: -60,
            max: 200,
            hint: "圆形地板顶层方块的 y,玩家站在 y+1",
            back,
          },
        ),
    },
    {
      label: "圆形地板半径",
      open: () =>
        openIntEditor(
          player,
          "圆形地板半径",
          cfg.arenaRadius,
          (value) => {
            cfg.arenaRadius = value;
            persist();
          },
          {
            min: 8,
            max: 63,
            hint: "建图时使用,改动后需重新 /bearcade:numclash_buildmap",
            back,
          },
        ),
    },
    {
      label: "场地矩形半宽 X",
      open: () =>
        openIntEditor(
          player,
          "场地矩形半宽 X(格)",
          cfg.arenaHalfX,
          (value) => {
            cfg.arenaHalfX = value;
            persist();
          },
          {
            min: 4,
            max: 63,
            hint: "场地矩形白区的 x 方向半宽",
            back,
          },
        ),
    },
    {
      label: "场地矩形半深 Z",
      open: () =>
        openIntEditor(
          player,
          "场地矩形半深 Z(格)",
          cfg.arenaHalfZ,
          (value) => {
            cfg.arenaHalfZ = value;
            persist();
          },
          {
            min: 4,
            max: 63,
            hint: "场地矩形白区的 z 方向半深",
            back,
          },
        ),
    },
    {
      label: "观战台坐标",
      open: () =>
        openVec3Editor(
          player,
          "观战台坐标(淘汰玩家传送点)",
          cfg.spectateSpot,
          (value) => {
            cfg.spectateSpot = value;
            persist();
          },
          back,
        ),
    },
  ]);
}

function bombMenu(player: Player, runtime: MinigameRuntime): void {
  if (!activeGuard(player, runtime)) return;
  const back = () => mainMenu(player, runtime);
  openConfigMenu(player, "数战数决 · 数字炸弹节奏", [
    {
      label: "首回合时长(秒)",
      open: () =>
        openIntEditor(
          player,
          "首回合时长(秒)",
          cfg.bombStartSeconds,
          (value) => {
            cfg.bombStartSeconds = value;
            persist();
          },
          { min: 3, max: 120, back },
        ),
    },
    {
      label: "每回合缩短(0.1 秒)",
      open: () =>
        openIntEditor(
          player,
          "每回合缩短量",
          cfg.bombDecreaseTenths,
          (value) => {
            cfg.bombDecreaseTenths = value;
            persist();
          },
          {
            min: 0,
            max: 100,
            hint: "单位 0.1 秒:5 = 每回合 -0.5 秒",
            back,
          },
        ),
    },
    {
      label: "回合时长下限(秒)",
      open: () =>
        openIntEditor(
          player,
          "回合时长下限(秒)",
          cfg.bombMinSeconds,
          (value) => {
            cfg.bombMinSeconds = value;
            persist();
          },
          { min: 2, max: 60, back },
        ),
    },
    {
      label: "首回合炸弹数",
      open: () =>
        openIntEditor(
          player,
          "首回合炸弹数",
          cfg.bombStartCount,
          (value) => {
            cfg.bombStartCount = value;
            persist();
          },
          { min: 1, max: 20, back },
        ),
    },
    {
      label: "每几回合 +1 炸弹",
      open: () =>
        openIntEditor(
          player,
          "每几回合 +1 炸弹",
          cfg.bombIncreaseEveryRounds,
          (value) => {
            cfg.bombIncreaseEveryRounds = value;
            persist();
          },
          { min: 1, max: 20, back },
        ),
    },
    {
      label: "炸弹数上限",
      open: () =>
        openIntEditor(
          player,
          "炸弹数上限",
          cfg.bombMaxCount,
          (value) => {
            cfg.bombMaxCount = value;
            persist();
          },
          { min: 1, max: 20, back },
        ),
    },
    {
      label: "规则炸弹间隔(回合)",
      open: () =>
        openIntEditor(
          player,
          "每隔多少回合出一次规则炸弹",
          cfg.patternRoundEvery,
          (value) => {
            cfg.patternRoundEvery = value;
            persist();
          },
          {
            min: 0,
            max: 30,
            hint: "0 = 关闭规则炸弹;规则炸弹为连号带/同尾数/同十位/同奇偶",
            back,
          },
        ),
    },
    {
      label: "回合间隔(秒)",
      open: () =>
        openIntEditor(
          player,
          "回合间隔(秒)",
          cfg.roundIntermissionSeconds,
          (value) => {
            cfg.roundIntermissionSeconds = value;
            persist();
          },
          { min: 1, max: 30, back },
        ),
    },
  ]);
}

function raceMenu(player: Player, runtime: MinigameRuntime): void {
  if (!activeGuard(player, runtime)) return;
  const back = () => mainMenu(player, runtime);
  openConfigMenu(player, "数战数决 · 团队竞速", [
    {
      label: "拔河:每人目标分",
      open: () =>
        openIntEditor(
          player,
          "数字拔河目标分(每人)",
          cfg.tugTargetPerPlayer,
          (value) => {
            cfg.tugTargetPerPlayer = value;
            persist();
          },
          {
            min: 10,
            max: 10000,
            hint: "数字拔河目标 = 本局人数 × 该值,默认 100",
            back,
          },
        ),
    },
    {
      label: "定值:目标下限",
      open: () =>
        openIntEditor(
          player,
          "数字定值目标下限(整十)",
          cfg.exactTargetMin,
          (value) => {
            cfg.exactTargetMin = Math.max(10, Math.round(value / 10) * 10);
            persist();
          },
          {
            min: 10,
            max: 10000,
            hint: "开局在此范围随机一个整十数作为目标;保存时自动取整十",
            back,
          },
        ),
    },
    {
      label: "定值:目标上限",
      open: () =>
        openIntEditor(
          player,
          "数字定值目标上限(整十)",
          cfg.exactTargetMax,
          (value) => {
            cfg.exactTargetMax = Math.max(
              cfg.exactTargetMin,
              Math.round(value / 10) * 10,
            );
            persist();
          },
          {
            min: 10,
            max: 10000,
            hint: "上限低于下限时自动抬到下限;保存时自动取整十",
            back,
          },
        ),
    },
    {
      label: "定值:容差上限(±)",
      open: () =>
        openIntEditor(
          player,
          "数字定值容差上限",
          cfg.exactToleranceMax,
          (value) => {
            cfg.exactToleranceMax = value;
            persist();
          },
          {
            min: 0,
            max: 300,
            hint: "容差随时间从 0 线性放宽到该值,默认 30",
            back,
          },
        ),
    },
    {
      label: "运算卡持有限制",
      open: () =>
        openIntEditor(
          player,
          "每人最多持有的运算卡张数",
          cfg.raceCardLimit,
          (value) => {
            cfg.raceCardLimit = value;
            persist();
          },
          {
            min: 1,
            max: 64,
            hint: "仅数字拔河 / 数字定值生效;超出会随机清理多余卡",
            back,
          },
        ),
    },
    {
      label: "时限(秒)",
      open: () =>
        openIntEditor(
          player,
          "时限(秒)",
          cfg.raceTimeLimitSeconds,
          (value) => {
            cfg.raceTimeLimitSeconds = value;
            persist();
          },
          { min: 60, max: 3600, back },
        ),
    },
  ]);
}

function itemMenu(player: Player, runtime: MinigameRuntime): void {
  if (!activeGuard(player, runtime)) return;
  const back = () => mainMenu(player, runtime);
  openConfigMenu(player, "数战数决 · 道具刷新", [
    {
      label: "补充间隔(秒)",
      open: () =>
        openIntEditor(
          player,
          "道具补充间隔(秒)",
          cfg.itemSpawnIntervalSeconds,
          (value) => {
            cfg.itemSpawnIntervalSeconds = value;
            persist();
          },
          { min: 1, max: 60, back },
        ),
    },
    {
      label: "场上基础数量",
      open: () =>
        openIntEditor(
          player,
          "场上基础道具数量",
          cfg.itemBaseCount,
          (value) => {
            cfg.itemBaseCount = value;
            persist();
          },
          { min: 0, max: 13, back },
        ),
    },
    {
      label: "每 2 人额外数量",
      open: () =>
        openIntEditor(
          player,
          "每 2 名玩家额外增加的道具数",
          cfg.itemPerPlayers,
          (value) => {
            cfg.itemPerPlayers = value;
            persist();
          },
          { min: 0, max: 5, back },
        ),
    },
  ]);
}

function modeMenu(player: Player, runtime: MinigameRuntime): void {
  if (!activeGuard(player, runtime)) return;
  const entries = MODE_IDS.map((mode: ModeId) => ({
    // DDUI 按钮文本不解析 § 颜色码,这里只用纯文本
    label: `${MODE_NAMES[mode]}${cfg.defaultMode === mode ? " (当前)" : ""}`,
    open: () => {
      cfg.defaultMode = mode;
      persist();
      player.sendMessage(`§a默认模式已设为 §e${MODE_NAMES[mode]}`);
      mainMenu(player, runtime);
    },
  }));
  openConfigMenu(player, "准备区默认模式(平票时采用)", entries);
}

export function openNumberClashConfig(
  player: Player,
  runtime: MinigameRuntime,
): void {
  if (!activeGuard(player, runtime)) return;
  mainMenu(player, runtime);
}
