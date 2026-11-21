// ============================================================
// 剑与消亡V(SND5)小游戏配置
// 玩法细节待定,房间数/人数/坐标在玩法确认与场地建好后填写。
// ============================================================

export const GAME_ID = "snd5";
export const DISPLAY_NAME = "剑与消亡V";
export const PACK_ID = "64212de9-a02f-4723-ae4e-6ceeb933d681";
export const IPC_CHANNEL = "bearcade:ipc";
export const LOBBY_DIMENSION_ID = "minecraft:overworld";
export const ROOM_COUNT = 2;
export const MAX_PLAYERS = 32;
export const MIN_PLAYERS = 1;
// 派对模式可用性:去除最大人数上限后仍可正常运行才设为 true
export const PARTY_AVAILABLE = false;

// ===== 以下坐标由开发者在模板维度建好场地后填写 =====
// 模板复制起始点/终点(引擎结构上限 64×384×64,纵向取满为 y -64~319)
export const TEMPLATE_FROM = { x: -30, y: 60, z: -30 };
export const TEMPLATE_TO = { x: 30, y: 64, z: 30 };
// 每个房间维度内放置场地的原点坐标(结构 from 角落在该位置)
export const ROOM_COPY_ORIGIN = { x: -30, y: 60, z: -30 };
// 准备房间坐标:与场地位于同一房间维度的不同位置,随 game.register 上报给 Core
export const PREP_SPAWN = { x: 0, y: 65, z: 0 };
// 常加载区域:只需覆盖实际内容,不要整列 384 层(节省每包 chunk 上限)
export const TICKING_FROM = { x: -30, y: 60, z: -30 };
export const TICKING_TO = { x: 30, y: 65, z: 30 };
// 从模板捕获的结构标识
export const STRUCTURE_ID = "bearcade:snd5_room";
// 开发命令 /bearcade:tmp tp snd5 进入模板维度的落点
export const TEMPLATE_SPAWN = { x: 0, y: 100, z: 0 };
// 开局站位(与 MAX_PLAYERS 对应,可自行增删)
export const START_POSITIONS = [
  { x: 0, y: 65, z: -1 },
  { x: 0, y: 65, z: 1 },
];

// ===== 占点区域(5 点:西/北/中/南/东) =====
export const SND5_CAPTURE_POINTS = [
  { id: "snd5:point_west", displayName: "西", from: { x: -21, y: 64, z: -6 }, to: { x: -12, y: 68, z: 6 } },
  { id: "snd5:point_north", displayName: "北", from: { x: -6, y: 64, z: -21 }, to: { x: 6, y: 68, z: -12 } },
  { id: "snd5:point_center", displayName: "中", from: { x: -2, y: 64, z: -2 }, to: { x: 2, y: 68, z: 2 } },
  { id: "snd5:point_south", displayName: "南", from: { x: -6, y: 64, z: 12 }, to: { x: 6, y: 68, z: 21 } },
  { id: "snd5:point_east", displayName: "东", from: { x: 12, y: 64, z: -6 }, to: { x: 21, y: 68, z: 6 } },
];

// ===== 资源补给站(7 个:5 内圈各贴一个占点 + 2 个地图外围) =====
// 坐标为占位,场地建好后微调;载体为盔甲架占位实体,生成于 location,
// 需落在实体方块上防跌落;站点不耗库存,只有每人 20s 限频。
// 补给内容(消耗品 + 秘典充能条目)由 game.ts 从 content/consumables.ts
// 组装,不在本文件维护,避免与消耗品定义(物品/携带上限)漂移。
export const SND5_SUPPLY_STATION_POINTS = [
  { id: "snd5:supply_west", displayName: "补给站·西", location: { x: -15, y: 64, z: 0 } },
  { id: "snd5:supply_north", displayName: "补给站·北", location: { x: 0, y: 64, z: -15 } },
  { id: "snd5:supply_center", displayName: "补给站·中", location: { x: 0, y: 64, z: 0 } },
  { id: "snd5:supply_south", displayName: "补给站·南", location: { x: 0, y: 64, z: 15 } },
  { id: "snd5:supply_east", displayName: "补给站·东", location: { x: 15, y: 64, z: 0 } },
  { id: "snd5:supply_outpost_ne", displayName: "补给站·东北外围", location: { x: 21, y: 64, z: -21 } },
  { id: "snd5:supply_outpost_sw", displayName: "补给站·西南外围", location: { x: -21, y: 64, z: 21 } },
];
