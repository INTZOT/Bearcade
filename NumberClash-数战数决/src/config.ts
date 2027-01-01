// ============================================================
// 数战数决(NumberClash)配置
// 三个模式:
//  - 数字炸弹:FFA,头顶公开 0~19 数字,每回合公布炸弹数字,被炸中即淘汰,活到最后获胜;
//  - 数字拔河:红蓝两队各自累计数值,先「达到或超过」目标分的队伍获胜;
//  - 数字定值:红蓝两队各自累计数值,必须「精确等于」目标分才能获胜。
// 场地由 /bearcade:numclash_buildmap 在模板维度一键生成。
// ============================================================
import type { Vec3 } from "../../shared/minigame-core/types";

export const GAME_ID = "numclash";
export const DISPLAY_NAME = "数战数决";
export const PACK_ID = "cce93bfd-8c92-4af5-b403-70578c62c0f8";
export const IPC_CHANNEL = "bearcade:ipc";
export const LOBBY_DIMENSION_ID = "minecraft:overworld";

// ===== 规模 =====
export const ROOM_COUNT = 2;
// 最少 2 人即可开局(双人可快速验证流程;数字拔河/数字定值在 2 人时为 1v1)
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 16;
export const PARTY_AVAILABLE = true;

// ===== 算学书房地图场地坐标 =====
// 桌面顶层在 Y=80;玩家与刷新的物品都位于 Y=81。
export const TABLE_FLOOR_Y = 80;
export const TEMPLATE_FROM = { x: -23, y: 76, z: -18 };
export const TEMPLATE_TO = { x: 23, y: 85, z: 18 };
export const ROOM_COPY_ORIGIN = { ...TEMPLATE_FROM };
// 准备台(Core 入房传送点):白区北侧独立平台,站立高度 y=81
export const PREP_SPAWN = { x: 0, y: TABLE_FLOOR_Y + 1, z: 21 };
// 常加载区域:覆盖场地/准备台/观战台
export const TICKING_FROM = { x: -23, y: 76, z: -30 };
export const TICKING_TO = { x: 23, y: 98, z: 24 };
export const STRUCTURE_ID = "bearcade:numclash_room";
// /bearcade:tmp tp numclash 的落点(场地中心上方)
export const TEMPLATE_SPAWN = { x: 0, y: 86, z: 0 };

// ===== 模式 =====
export type ModeId = "bomb" | "tug" | "exact";
export const MODE_IDS: ModeId[] = ["bomb", "tug", "exact"];
export const MODE_NAMES: Record<ModeId, string> = {
  bomb: "数字炸弹",
  tug: "数字拔河",
  exact: "数字定值",
};
export const MODE_TAGLINES: Record<ModeId, string> = {
  bomb: "公开数字 · 炸弹点名 · 活到最后",
  tug: "双队累计 · 先到（人数×100）者胜",
  exact: "双队累计 · 进入随机定值窗口者胜",
};
export const MODE_RULES: Record<ModeId, string> = {
  bomb: "每回合开始公布炸弹数字,回合结束时数字被炸中的玩家淘汰。用道具改自己的数字躲开,或打别人把他推进炸弹。",
  tug: "红蓝两队各自累计一个数值。对自己用道具 = 加给自己队,击打他人 = 作用到对方所在队伍。目标分 = 本局人数 × 100,先达到目标分的队伍获胜。",
  exact: "红蓝两队各自累计一个数值,目标是 50~250 之间的随机整十数;分数落在目标 ±容差窗口内即获胜,容差会随时间从 0 逐渐放宽到 ±30。",
};

// ===== 运行时可配置项(供 /bearcade:config 修改,动态属性持久化优先于代码默认值) =====
export interface NumberClashConfig {
  /** 准备房间坐标(Core 入房传送点) */
  prepSpawn: Vec3;
  /** 场地中心(x/z 生效;y 使用 floorY) */
  arenaCenter: Vec3;
  /** 地板顶层方块 y(玩家站在 floorY+1) */
  floorY: number;
  /** 圆形地板半径(兼容旧存档;矩形场地使用半宽/半深) */
  arenaRadius: number;
  /** 矩形场地 X 方向半宽 */
  arenaHalfX: number;
  /** 矩形场地 Z 方向半深 */
  arenaHalfZ: number;
  /** 观战台位置(淘汰玩家本体传送至此) */
  spectateSpot: Vec3;
  /** 投票平票/无人投票时采用的模式 */
  defaultMode: ModeId;

  // ===== 数字炸弹 =====
  /** 首回合时长(秒) */
  bombStartSeconds: number;
  /** 每回合缩短量(0.1 秒/回合,5 = 每回合 -0.5 秒) */
  bombDecreaseTenths: number;
  /** 回合时长下限(秒) */
  bombMinSeconds: number;
  /** 首回合炸弹数量 */
  bombStartCount: number;
  /** 每多少回合炸弹数 +1 */
  bombIncreaseEveryRounds: number;
  /** 炸弹数量上限(默认 5) */
  bombMaxCount: number;
  /** 每隔多少回合出现一次「规则炸弹」(连号段/同尾数/同十位),0 = 关闭 */
  patternRoundEvery: number;
  /** 回合之间的间隔(秒) */
  roundIntermissionSeconds: number;

  // ===== 团队竞速(数字拔河 / 数字定值) =====
  /** 数字拔河:每名玩家对应的目标分(目标 = 本局人数 × 该值) */
  tugTargetPerPlayer: number;
  /** 数字定值:目标随机下限(整十) */
  exactTargetMin: number;
  /** 数字定值:目标随机上限(整十) */
  exactTargetMax: number;
  /** 数字定值:随时间放宽的最大容差(±) */
  exactToleranceMax: number;
  /** 竞速模式每人最多持有的运算卡张数 */
  raceCardLimit: number;
  /** 时限(秒),时间到按规则结算 */
  raceTimeLimitSeconds: number;

  // ===== 道具刷新(两种玩法共用) =====
  /** 场上道具补充间隔(秒) */
  itemSpawnIntervalSeconds: number;
  /** 场上道具基础数量 */
  itemBaseCount: number;
  /** 每 2 名玩家额外增加的道具数量 */
  itemPerPlayers: number;
}

export const NUMBERCLASH_CONFIG_DEFAULTS: NumberClashConfig = {
  prepSpawn: PREP_SPAWN,
  arenaCenter: { x: 0, y: TABLE_FLOOR_Y, z: 0 },
  floorY: TABLE_FLOOR_Y,
  arenaRadius: 19,
  arenaHalfX: 22,
  arenaHalfZ: 17,
  spectateSpot: { x: 0, y: 97, z: -30 },
  defaultMode: "bomb",

  bombStartSeconds: 12,
  bombDecreaseTenths: 5,
  bombMinSeconds: 6,
  bombStartCount: 1,
  bombIncreaseEveryRounds: 2,
  bombMaxCount: 5,
  patternRoundEvery: 3,
  roundIntermissionSeconds: 3,

  tugTargetPerPlayer: 100,
  exactTargetMin: 50,
  exactTargetMax: 250,
  exactToleranceMax: 30,
  raceCardLimit: 4,
  raceTimeLimitSeconds: 600,

  itemSpawnIntervalSeconds: 4,
  itemBaseCount: 3,
  itemPerPlayers: 1,
};
