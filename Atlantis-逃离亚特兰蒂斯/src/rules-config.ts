// ============================================================
// 逃离亚特兰蒂斯:规则常量与默认配置
// 规则以需求方口述为准(见包 README「规则」章节),未明确处按经典桌游补全:
//   - 开局轮流放小人(≤4 人不可同格,>4 人可叠放),再按人数放船(人数+2,最多 6)
//   - 每回合:打任意张手牌 → 移动(3 点行动力,落水者每回合最多游 1 格) →
//     沉 1 块陆地(沙滩→森林→山地,不要求邻接海,翻背面效果) → 掷生物骰移动生物
//   - 海龙毁非空船(船上小人一起没);鲸鱼掀翻非空船(船没、人落水);鲨鱼只吃落水者
//   - 火山翻开即终局;只统计已上安全岛小人的底部分值,最高分胜
// ============================================================
import type { Vec3 } from "../../shared/minigame-core/types";
import { PREP_SPAWN } from "./config";

/** 小人底部分值(每人 10 个,随机分配给 10 个小人) */
export const TOKEN_VALUES = [1, 1, 1, 2, 2, 3, 3, 4, 5, 6] as const;

/** 每回合行动力 */
export const MOVE_POINTS = 3;
/** 每个落水小人每回合最多游动格数 */
export const SWIM_POINTS = 1;
/** 每条船最多载人 */
export const BOAT_CAPACITY = 3;

/** 回合限时(秒),超时自动沉一块并结束回合 */
export const TURN_SECONDS = 120;
/** 防御牌响应窗口(秒) */
export const DEFENSE_WINDOW_SECONDS = 20;

/** 开局生物:海龙(对应原版海蛇)数量;鲨鱼/鲸鱼登场后从备用池抽取 */
export const CREATURE_POOL = {
  dragon: 5,
  shark: 6,
  whale: 5,
} as const;

/** 地形数量:40 块陆地 = 16 沙滩 + 16 森林 + 8 山地 */
export const TERRAIN_COUNTS = {
  beach: 16,
  forest: 16,
  mountain: 8,
} as const;

/**
 * 陆地背面效果池(40 张里除去 1 张火山 = 39 张效果)。
 * 经典桌游分三类:立即生效 / 回合开始手牌 / 回合外防御。
 */
export const EFFECT_POOL: Record<string, number> = {
  // 立即生效(放回生物/船/漩涡,结算后移出游戏)
  shark: 5,
  whale: 5,
  boat: 5,
  whirlpool: 3,
  // 收进手牌(自己回合开始时可打出,可多张)
  dolphin: 4,
  wind: 4,
  moveDragon: 2,
  moveShark: 3,
  moveWhale: 3,
  // 回合外防御
  antiShark: 3,
  antiWhale: 2,
};

/** 手牌 / 防御牌对应的自定义物品 id(物品与图标由 tools/gen_item_icons.py 生成) */
export const TILE_ITEM: Partial<Record<string, string>> = {
  dolphin: "bearcade:atlantis_tile_dolphin",
  wind: "bearcade:atlantis_tile_wind",
  moveDragon: "bearcade:atlantis_tile_move_dragon",
  moveShark: "bearcade:atlantis_tile_move_shark",
  moveWhale: "bearcade:atlantis_tile_move_whale",
  antiShark: "bearcade:atlantis_tile_guard_shark",
  antiWhale: "bearcade:atlantis_tile_guard_whale",
};

/** 手牌效果的中文名与说明(用于 UI/日志) */
export const TILE_INFO: Record<string, { name: string; desc: string }> = {
  dolphin: {
    name: "海豚",
    desc: "让己方一名落水者移动至多 3 个海格(可少移动)",
  },
  wind: {
    name: "顺风",
    desc: "让己方控制的船移动至多 3 格(不消耗行动力)",
  },
  moveDragon: { name: "驱策海龙", desc: "把任意海龙移到任意空海格" },
  moveShark: { name: "驱策鲨鱼", desc: "把任意鲨鱼移到任意空海格" },
  moveWhale: { name: "驱策鲸鱼", desc: "把任意鲸鱼移到任意空海格" },
  antiShark: { name: "防鲨", desc: "别人鲨鱼吃掉你的落水者时,移除该鲨鱼" },
  antiWhale: { name: "防鲸", desc: "别人鲸鱼掀翻你控制的船时,移除该鲸鱼" },
  shark: { name: "鲨鱼", desc: "立即在该海格放出鲨鱼,格内落水者被吃掉" },
  whale: { name: "鲸鱼", desc: "立即在该海格放出鲸鱼" },
  boat: { name: "小船", desc: "立即在该海格放出一条空船,格内最多 3 名落水者上船" },
  whirlpool: { name: "漩涡", desc: "该格与相邻海格内所有小船/生物/落水者全部移除" },
  volcano: { name: "火山", desc: "亚特兰蒂斯彻底沉没,本局立即结束" },
};

/** 固定物品 id */
export const LOGBOOK_ITEM = "bearcade:atlantis_logbook";
/** 局内操作物品(望远镜:右键切换全局俯瞰视角,潜行+右键为上下文动作) */
export const ACTION_ITEM = "bearcade:atlantis_action";
/**
 * 「下一步 / 跳过」物品:右键跳过当前行动阶段(出牌→移动→沉没→生物→结束回合)。
 * 与望远镜并存:望远镜保留潜行+右键的上下文动作,但 HUD/提示优先引导用本物品。
 */
export const STEP_ITEM = "bearcade:atlantis_step";
/**
 * 准备阶段放船用的小船物品。
 * 注意与实体 id `bearcade:atlantis_boat` 区分:Bedrock 的物品/实体注册表虽然独立,
 * 但同 id 容易在脚本与内容日志里混淆,故物品统一用 `_item` 后缀。
 */
export const BOAT_ITEM = "bearcade:atlantis_boat_item";
/** 日志/望远镜/下一步固定快捷栏槽位(0 基;「第 8 格」= 7,「第 9 格」= 8) */
export const LOGBOOK_SLOT = 7;
export const ACTION_SLOT = 8;
/** 「下一步 / 跳过」固定快捷栏槽位(第 8 格,原航海日志槽位,对局中不发日志) */
export const STEP_SLOT = LOGBOOK_SLOT;

/**
 * 准备阶段"手持摆放小人"用的物品 id 前缀:bearcade:atlantis_token_<分值>。
 * 分值 1~6 各一件(共 6 件),display_name 直接写分值;
 * 6 件物品共用同一张中性灰小人剪影图标(不体现分值/颜色,分值只写在物品名里,
 * 只有持有者看自己的快捷栏可见)。
 */
export const TOKEN_ITEM_PREFIX = "bearcade:atlantis_token_";

/** 小人分值 → 放置用物品 id */
export function tokenItemId(value: number): string {
  return `${TOKEN_ITEM_PREFIX}${value}`;
}

/** 物品 id → 小人分值(不是分值小人物品时返回 undefined) */
export function tokenValueFromItemId(itemId: string | undefined): number | undefined {
  if (!itemId || !itemId.startsWith(TOKEN_ITEM_PREFIX)) return undefined;
  const value = Number(itemId.slice(TOKEN_ITEM_PREFIX.length));
  return Number.isInteger(value) && value >= 1 && value <= 6 ? value : undefined;
}

/** 座位(操作台)相对准备平台中心的布局:6 个座位一字排开 */
export const SEAT_OFFSETS: Vec3[] = [
  { x: -6, y: 0, z: 0 },
  { x: -4, y: 0, z: 0 },
  { x: -2, y: 0, z: 0 },
  { x: 0, y: 0, z: 0 },
  { x: 2, y: 0, z: 0 },
  { x: 4, y: 0, z: 0 },
];

/** 桌面相机:机位与观察点(由 board-config 的棋盘中心推导,建图后可用 /bearcade:config 调整) */
export const CAMERA = {
  /** 相机机位(绝对坐标) */
  location: { x: 0, y: 79, z: 26 },
  /** 看向的棋盘中心(绝对坐标;棋盘方块 x 范围 -12..11,中心 x=-0.5) */
  target: { x: -0.5, y: 63, z: 0 },
  /** 视野角度 */
  fov: 70,
};

/** 运行时配置(经 /bearcade:config atlantis 修改,持久化到动态属性) */
export interface AtlantisConfig {
  prepSpawn: Vec3;
  /** 回合限时(秒) */
  turnSeconds: number;
  /** 防御牌响应窗口(秒) */
  defenseSeconds: number;
  /** 火山板块数量(需求方后续可能调整为 2;当前默认 1) */
  volcanoCount: number;
  /** 六个座位在准备平台上的 z 坐标 */
  seatZ: number;
  /** 桌面相机机位/目标(可随模板场地调整) */
  cameraLocation: Vec3;
  cameraTarget: Vec3;
}

export const ATLANTIS_CONFIG_DEFAULTS: AtlantisConfig = {
  prepSpawn: { ...PREP_SPAWN },
  turnSeconds: TURN_SECONDS,
  defenseSeconds: DEFENSE_WINDOW_SECONDS,
  volcanoCount: 1,
  seatZ: 17,
  cameraLocation: { ...CAMERA.location },
  cameraTarget: { ...CAMERA.target },
};
