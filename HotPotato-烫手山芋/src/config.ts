// ============================================================
// 烫手山芋(HotPotato)小游戏配置
// 2 房间 / 2~12 人 / 先拿土豆并炸掉持有者,最后存活获胜
// ============================================================
export const GAME_ID = "hotpotato";
export const DISPLAY_NAME = "烫手山芋";
export const PACK_ID = "0a76e7ce-7dd9-498c-9b0b-5f717766b55a";
export const IPC_CHANNEL = "bearcade:ipc";
export const ROOM_COUNT = 2;
export const MAX_PLAYERS = 12;
export const MIN_PLAYERS = 2;
// 玩法天然支持任意人数(派对时所有在线玩家一起进)
export const PARTY_AVAILABLE = true;

// ===== 地图/模板坐标(春森驿站 · 烫手山芋副本) =====
// 整张世界 321×321,y0~97;场地边界由 y50 的 border_block 围成:
// x -60~60、z -50~50(121×101,border 上下无限高阻挡)
export const TEMPLATE_FROM = { x: -60, y: 50, z: -50 };
export const TEMPLATE_TO = { x: 60, y: 97, z: 50 };
export const ROOM_COPY_ORIGIN = { x: -60, y: 50, z: -50 };
// 准备点:地图出生点 (0,61,18) 所在小径,脚底实际 y=60
export const PREP_SPAWN = { x: 0, y: 60, z: 18 };
export const TICKING_FROM = { x: -60, y: 50, z: -50 };
export const TICKING_TO = { x: 60, y: 97, z: 50 };
export const STRUCTURE_ID = "bearcade:hotpotato_room";
// /bearcade:tmp tp hotpotato 落点(地图中央上方)
export const TEMPLATE_SPAWN = { x: 0, y: 70, z: 18 };

/**
 * 开局站位(中央广场周边,已逐点核对可站立;y=脚底)。
 * 按角度绕中心排列;开局按人数从池中均匀取点。
 */
export const START_POSITIONS = [
  { x: 10, y: 60, z: 0 },
  { x: 9, y: 60, z: 5 },
  { x: 6, y: 60, z: 6 },
  { x: 2, y: 60, z: 8 },
  { x: 0, y: 60, z: 9 },
  { x: -2, y: 60, z: 9 },
  { x: -5, y: 60, z: 9 },
  { x: -9, y: 61, z: 5 },
  { x: -10, y: 60, z: 0 },
  { x: -10, y: 60, z: -3 },
  { x: -8, y: 60, z: -5 },
  { x: -5, y: 60, z: -8 },
  { x: 0, y: 60, z: -9 },
  { x: 2, y: 60, z: -9 },
  { x: 4, y: 60, z: -7 },
  { x: 6, y: 60, z: -6 },
  { x: 9, y: 60, z: -2 },
];

// ===== 玩法常量 =====
export const POTATO_ITEM = "minecraft:potato";
/** 持有者快捷栏前 9 格全部放满(锁定)马铃薯 */
export const POTATO_HOTBAR_SLOTS = 9;

// ===== 运行时配置 =====
export interface HotPotatoConfig {
  prepSpawn: { x: number; y: number; z: number };
  /** 首轮引信秒数 */
  fuseStartSeconds: number;
  /** 引信下限秒数 */
  fuseFloorSeconds: number;
  /** 每淘汰 1 人引信减少秒数 */
  fuseDecreaseSeconds: number;
  /** 传递冷却(tick) */
  passCooldownTicks: number;
  /** 传递距离(格,3D 距离) */
  passRange: number;
  /** 淘汰观战传送点 */
  spectateSpot: { x: number; y: number; z: number };
}

export const HOTPOTATO_CONFIG_DEFAULTS: HotPotatoConfig = {
  prepSpawn: PREP_SPAWN,
  fuseStartSeconds: 22,
  fuseFloorSeconds: 10,
  fuseDecreaseSeconds: 1,
  passCooldownTicks: 14,
  passRange: 4.5,
  spectateSpot: { x: 0, y: 65, z: 18 },
};
