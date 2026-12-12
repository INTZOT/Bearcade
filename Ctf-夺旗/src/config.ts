// ============================================================
// 夺旗(Ctf)配置
// 玩法:红蓝两队夺旗对抗(旗帜掉落回城、经济与物品商店、TNT 与搭桥)。
// 房间管理复用 shared/minigame-core,玩法实现在 src/game.ts。
// 注意:下方"场地坐标"仍为模板占位值,需在模板维度建好场地后填写,
//      或用 /bearcade:tmp sz ctf 表单配置,再 /bearcade:tmp ap ctf 应用。
// ============================================================
export const GAME_ID = "ctf";
export const DISPLAY_NAME = "夺旗";
export const PACK_ID = "b7bf4418-3194-41a9-b4af-89219c8e247a";
export const IPC_CHANNEL = "bearcade:ipc";
export const LOBBY_DIMENSION_ID = "minecraft:overworld";
export const ROOM_COUNT = 2;
export const MAX_PLAYERS = 12;
export const MIN_PLAYERS = 2;
// 派对模式可用性:去除最大人数上限后仍可正常运行才设为 true
export const PARTY_AVAILABLE = false;

// ===== 以下坐标由开发者在模板维度建好场地后填写 =====
// 模板复制起始点/终点(引擎结构上限 64×384×64,纵向取满为 y -64~319)
export const TEMPLATE_FROM = { x: -64, y: 32, z: -80 };
export const TEMPLATE_TO = { x: 63, y: 127, z: 79 };
// 每个房间维度内放置场地的原点坐标(结构 from 角落在该位置)
export const ROOM_COPY_ORIGIN = { x: -64, y: 32, z: -80 };
// 准备房间坐标:与场地位于同一房间维度的不同位置,随 game.register 上报给 Core
// Core 带队入房时 y 再 +0.5;场地地面顶 y=64,写 64.5 落点正好 65
export const PREP_SPAWN = { x: 0, y: 64.5, z: 0 };
// 常加载区域:只需覆盖实际内容,不要整列 384 层(节省每包 chunk 上限)
export const TICKING_FROM = { x: -64, y: 32, z: -80 };
export const TICKING_TO = { x: 63, y: 127, z: 79 };
// 从模板捕获的结构标识
export const STRUCTURE_ID = "bearcade:ctf_room";
// 开发命令 /bearcade:tmp tp ctf 进入模板维度的落点
export const TEMPLATE_SPAWN = { x: 0, y: 100, z: 0 };
// 开局站位(与 MAX_PLAYERS 对应;南基地 z-52 / 北基地 z+52 各 6 个)
export const START_POSITIONS = [
  { x: 5, y: 65, z: -52 },
  { x: 3, y: 65, z: -52 },
  { x: 7, y: 65, z: -52 },
  { x: 5, y: 65, z: -50 },
  { x: 3, y: 65, z: -50 },
  { x: 7, y: 65, z: -50 },
  { x: -5, y: 65, z: 52 },
  { x: -3, y: 65, z: 52 },
  { x: -7, y: 65, z: 52 },
  { x: -5, y: 65, z: 50 },
  { x: -3, y: 65, z: 50 },
  { x: -7, y: 65, z: 50 },
];

/**
 * CTF-夺旗之战 配置文件
 */
export const config = {
  teams: [
    {
      id: 'blue',
      name: '蓝队',
      color: 'blue',
      hex: '#5555FF',
      spawnPoint: { x: 5, y: 65, z: -52 },
      flagHomePosition: { x: 5, y: 65, z: -54 }
    },
    {
      id: 'green',
      name: '绿队',
      color: 'green',
      hex: '#55FF55',
      spawnPoint: { x: -5, y: 65, z: 52 },
      flagHomePosition: { x: -5, y: 65, z: 54 }
    }
  ] as const,

  initialArmor: {
    leggings: 'minecraft:diamond_leggings',
    boots: 'minecraft:diamond_boots'
  } as const,

  initialInventory: [
    { item: 'minecraft:diamond_sword', count: 1 },
    { item: 'minecraft:bow', count: 1 },
    { item: 'minecraft:arrow', count: 16 }
  ],


  maxScore: 3,
  matchTime: 300,
  flagReturnTime: 15,
  respawnTime: 5,
  initialBlockCount: 32,
  arrowBreakRadius: 0.5,
  arrowBreakRadiusUpgraded: 1.5,
  killRestoration: 6,
  waterDamageTriggerDelay: 20,
  waterDamage: 4,

  regeneration: {
    /** 受伤后多少秒开始恢复 */
    delaySeconds: 15,
    /** 每秒恢复的生命值点数 */
    perSecond: 1,
  },

  flagCurse: {
    /** 队伍旗帜持续未处于 home 状态多少秒后诅咒夺旗者 */
    triggerSeconds: 180,
    /** 被诅咒的夺旗者生命上限（半颗心为单位，8=4颗心） */
    cursedMaxHealth: 6,
  },

  tnt: {
    /** 引信持续时间（游戏刻，20刻=1秒），默认4秒 */
    fuseTicks: 80,
    /** 爆炸半径（单位：格） */
    explosionRadius: 4,
    /** 对非队友玩家造成的伤害值（半颗心为单位，8=4颗心） */
    playerDamage: 8,
  },

  economy: {
    initial: 200,
    killReward: 15,
    flagReward: 150,
    winReward: 100,
    tickReward: 1
  },

  itemShop: [
    { x: -1, y: 65, z: 0 },
    { x: 1, y: 65, z: 0 }
  ],

  buffShop: [
    { x: -2, y: 65, z: 0 },
    { x: 2, y: 65, z: 0 }
  ],

  arena: {
    captureRadius: 1
  }
};

