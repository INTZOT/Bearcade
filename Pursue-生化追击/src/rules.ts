import type { PursuePos } from "./config";

export type Team = "human" | "zombie" | "spectator";
export type JobId = 1 | 2 | 3 | 4 | 5;

export interface JobDefinition {
  id: JobId;
  name: string;
  gunItem: string;
  ammoItem: string;
  reserveItem: string;
  ammoObjective: string;
  reserveObjective: string;
  loadedAmmo: number;
  reserveAmmo: number;
  speedAmplifier: number;
  damage: number;
}

export const CLASS_JOBS: Record<JobId, JobDefinition> = {
  1: {
    id: 1,
    name: "双管霰弹枪",
    gunItem: "bearcade:pursue_cxs",
    ammoItem: "bearcade:pursue_cxsemp",
    reserveItem: "bearcade:pursue_cxsxxx",
    ammoObjective: "bearcade:pursue_cxs",
    reserveObjective: "bearcade:pursue_cxsxxx",
    loadedAmmo: 2,
    reserveAmmo: 20,
    speedAmplifier: 0,
    damage: 1,
  },
  2: {
    id: 2,
    name: "HK416 步枪",
    gunItem: "bearcade:pursue_hk416",
    ammoItem: "bearcade:pursue_hk416emp",
    reserveItem: "bearcade:pursue_hk416xxx",
    ammoObjective: "bearcade:pursue_hk416",
    reserveObjective: "bearcade:pursue_hk416xxx",
    loadedAmmo: 30,
    reserveAmmo: 90,
    speedAmplifier: 1,
    damage: 3,
  },
  3: {
    id: 3,
    name: "M249 班用机枪",
    gunItem: "bearcade:pursue_m249",
    ammoItem: "bearcade:pursue_m249emp",
    reserveItem: "bearcade:pursue_m249xxx",
    ammoObjective: "bearcade:pursue_m249",
    reserveObjective: "bearcade:pursue_m249xxx",
    loadedAmmo: 200,
    reserveAmmo: 400,
    speedAmplifier: 0,
    damage: 0,
  },
  4: {
    id: 4,
    name: "M590 霰弹枪",
    gunItem: "bearcade:pursue_m590",
    ammoItem: "bearcade:pursue_m590emp",
    reserveItem: "bearcade:pursue_m590xxx",
    ammoObjective: "bearcade:pursue_m590",
    reserveObjective: "bearcade:pursue_m590xxx",
    loadedAmmo: 8,
    reserveAmmo: 24,
    speedAmplifier: 0,
    damage: 1,
  },
  5: {
    id: 5,
    name: "MP5 冲锋枪",
    gunItem: "bearcade:pursue_mp5",
    ammoItem: "bearcade:pursue_mp5emp",
    reserveItem: "bearcade:pursue_mp5xxx",
    ammoObjective: "bearcade:pursue_mp5",
    reserveObjective: "bearcade:pursue_mp5xxx",
    loadedAmmo: 25,
    reserveAmmo: 75,
    speedAmplifier: 2,
    damage: 1,
  },
};

export const BULLET_DAMAGE: Record<string, number> = {
  "bearcade:pursue_bullet_cxs": 1,
  "bearcade:pursue_bullet_hk416": 3,
  "bearcade:pursue_bullet_m249": 0,
  "bearcade:pursue_bullet_m590": 1,
  "bearcade:pursue_bullet_mp5": 1,
};

export const BULLET_TO_JOB: Record<string, JobId> = {
  "bearcade:pursue_bullet_cxs": 1,
  "bearcade:pursue_bullet_hk416": 2,
  "bearcade:pursue_bullet_m249": 3,
  "bearcade:pursue_bullet_m590": 4,
  "bearcade:pursue_bullet_mp5": 5,
};

export const TAG_HUMAN = "bearcade_pursue_human";
export const TAG_ZOMBIE = "bearcade_pursue_zombie";
export const TAG_SPECTATOR = "bearcade_pursue_spectator";
export const TAG_DISPLAY = "bearcade_pursue_display";
export const TAG_GAME = "bearcade_pursue_active";

/**
 * 预备大厅 5 个选枪台。坐标来自地图结构本身：发光金块 + 上方告示牌/讲台。
 * 告示牌 NBT（世界 DIM1115 预备大厅）对应关系：
 *  - (165,40,155) “§lM249班用机枪 (正在维修 请勿选择）”，地面为 iron_block
 *    → 即“铁块维修处”，M249 选枪台在这里（job 3）；
 *  - (165,40,159) “§lHK416步枪” (job 2)；
 *  - (165,40,163) “Citoricxs / §l双管霰弹枪” (job 1)；
 *  - (169,40,159) “§lMP5冲锋枪” (job 5)；
 *  - (169,40,163) “§lM590霰弹枪” (job 4)；
 *  - (169,40,155) “§l尽情期待”（空位，不是枪）。
 * display 统一取 location 上方 2.2 格、xz +0.5。
 */
export const CLASS_SELECTORS: Array<{
  job: JobId;
  location: PursuePos;
  display: PursuePos;
}> = [
  { job: 1, location: { x: 165, y: 39, z: 163 }, display: { x: 165.5, y: 41.2, z: 163.5 } },
  { job: 2, location: { x: 165, y: 39, z: 159 }, display: { x: 165.5, y: 41.2, z: 159.5 } },
  { job: 3, location: { x: 165, y: 39, z: 155 }, display: { x: 165.5, y: 41.2, z: 155.5 } },
  { job: 4, location: { x: 169, y: 39, z: 163 }, display: { x: 169.5, y: 41.2, z: 163.5 } },
  { job: 5, location: { x: 169, y: 39, z: 159 }, display: { x: 169.5, y: 41.2, z: 159.5 } },
];

export const ZOMBIE_SPAWN: PursuePos = { x: 333, y: 7, z: 215 };
export const HUMAN_SPAWN: PursuePos = { x: 341, y: 7, z: 150 };

export const RESPAWN_POINTS: PursuePos[] = [
  { x: 333, y: 7, z: 215 },
  { x: 266, y: 9, z: 227 },
  { x: 221, y: -2, z: 88 },
  { x: 100, y: 51, z: 97 },
  { x: 78, y: 50, z: 108 },
  { x: 73, y: 50, z: 158 },
];

export interface DoorDefinition {
  name: string;
  trigger: PursuePos;
  radius: number;
  structureOpen: string;
  structureClose: string;
  destination: PursuePos;
  respawn: PursuePos;
}

export const DOORS: DoorDefinition[] = [
  {
    name: "第一扇门",
    trigger: { x: 255, y: 19, z: 197 },
    radius: 5,
    structureOpen: "bearcade_pursue:shzj_1door_open",
    structureClose: "bearcade_pursue:shzj_1door_close",
    destination: { x: 249, y: 16, z: 162 },
    respawn: RESPAWN_POINTS[1],
  },
  {
    name: "第二扇门",
    trigger: { x: 180, y: 11, z: 91 },
    radius: 10,
    structureOpen: "bearcade_pursue:shzj_2door_open",
    structureClose: "bearcade_pursue:shzj_2door_close",
    destination: { x: 175, y: 9, z: 86 },
    respawn: RESPAWN_POINTS[2],
  },
  {
    name: "第三扇门",
    trigger: { x: 65, y: 64, z: 108 },
    radius: 5,
    structureOpen: "bearcade_pursue:shzj_3door_open",
    structureClose: "bearcade_pursue:shzj_3door_close",
    destination: { x: 63, y: 63, z: 109 },
    respawn: RESPAWN_POINTS[3],
  },
  {
    name: "第四扇门",
    trigger: { x: 19, y: 94, z: 175 },
    radius: 4,
    structureOpen: "bearcade_pursue:shzj_4door_open",
    structureClose: "bearcade_pursue:shzj_4door_close",
    destination: { x: 10, y: 96, z: 163 },
    respawn: RESPAWN_POINTS[4],
  },
];

export const DOOR0_OPEN = "bearcade_pursue:shzj_0door_open";
export const DOOR0_CLOSE = "bearcade_pursue:shzj_0door_close";
export const DOOR0_DESTINATION: PursuePos = { x: 331, y: 6, z: 203 };
/**
 * 撤离点锚点：game.ts 的 EXIT_BLOCK = EXIT_CHECK.y + 1 才是被脚本切换材质的
 * 那块方块。地图实物在 (19,94,175)（Pursue 三套维度均为 iron_block，y=93 是空气），
 * 所以 EXIT_CHECK.y 必须为 93，让 EXIT_BLOCK 正好落在地图那块 y=94 的方块上；
 * 之前 y=94 会把金块放到 y=95 空中，玩家踩不到（“高了一格”）。
 * DOORS 第四项 trigger 仍为 y=94：game.ts 只用它的 x/z 距离与 ±12 格 y 容差，
 * 改 y 不影响判定，保持原值以免引入无意义变更。
 */
export const EXIT_CHECK: PursuePos = { x: 19, y: 93, z: 175 };

export function initialZombieCount(playerCount: number): number {
  return Math.max(1, Math.ceil(playerCount / 5));
}
