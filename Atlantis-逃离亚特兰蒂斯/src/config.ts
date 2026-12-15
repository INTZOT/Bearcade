// ============================================================
// 逃离亚特兰蒂斯(Atlantis)配置
// 基础设置(已与需求方确认):
//   - 2 个房间 / 每房 2~6 人 / 最少 2 人开局 / 不支持派对模式
//   - 需要每玩家独立记分板 HUD(配对资源包)
//   - 提供一键建图命令 /bearcade:atlantis_buildmap
// 棋盘几何/模板范围见 board-config.ts(由 tools/gen_board_layout.py 产出数据)。
// ============================================================
import type { MinigameConfig } from "../../shared/minigame-core/types";

export const GAME_ID = "atlantis";
export const DISPLAY_NAME = "逃离亚特兰蒂斯";
export const PACK_ID = "1b84495c-db61-40f3-a052-72c20992771b";
export const IPC_CHANNEL = "bearcade:ipc";
export const LOBBY_DIMENSION_ID = "minecraft:overworld";

// ===== 规模 =====
export const ROOM_COUNT = 2;
export const MAX_PLAYERS = 6;
export const MIN_PLAYERS = 2;
/** 派对模式:本作按平面棋盘局设计,暂不支持派对带队(上限即玩法约束) */
export const PARTY_AVAILABLE = false;

/**
 * Atlantis 的 MinigameConfig 退出策略片段(由 main.ts 展开到运行时配置):
 * 运行中人数低于 minPlayers 时**不结束对局** —— 中途退出/掉线视为"由随机代理接管",
 * 对局继续,玩家可用 /bearcade:atlantis_rejoin 回到自己的座位(见 ui.ts 的 agentPlayStep)。
 */
export const ATLANTIS_MINIGAME_CONFIG: Pick<
  MinigameConfig,
  "endGameWhenBelowMin"
> = {
  endGameWhenBelowMin: false,
};

// ===== 模板与房间坐标(全部来自棋盘几何配置)=====
export {
  TEMPLATE_FROM,
  TEMPLATE_TO,
  PREP_SPAWN,
  TICKING_FROM,
  TICKING_TO,
  TEMPLATE_SPAWN,
} from "./board-config";

export { FLOOR_Y } from "./board-config";

/** 每个房间维度内放置场地的原点坐标(结构 from 角落落在该位置,即与原坐标一致) */
export { TEMPLATE_FROM as ROOM_COPY_ORIGIN } from "./board-config";

/** 从模板捕获的结构标识(全服唯一) */
export const STRUCTURE_ID = "bearcade:atlantis_room";
