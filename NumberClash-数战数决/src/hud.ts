// ============================================================
// 每玩家 HUD(JSON UI 记分板通道):准备区投票 / 数字炸弹 / 团队竞速 / 观战
// 与 shared/minigame-core/scoreboardHud 配合:把文本写进 title,资源包把 title 重排为右侧面板。
// ============================================================
import type { Player } from "@minecraft/server";
import {
  clearHudTitle,
  hudMessage,
  setHudTitle,
} from "../../shared/minigame-core/scoreboardHud";
import type { ModeId } from "./config";
import { MODE_IDS, MODE_NAMES } from "./config";

const HEADER = "§6数战数决";

function secondsText(seconds: number): string {
  return `§e${Math.max(0, Math.ceil(seconds))}§7 秒`;
}

function clockText(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function show(player: Player, header: string, lines: string[]): void {
  const parts = [{ text: header }];
  for (const line of lines) {
    parts.push({ text: "\n" }, { text: line });
  }
  setHudTitle(player, hudMessage(parts));
}

// ===================== 准备区 =====================

export function renderPrepHud(
  player: Player,
  votes: Record<ModeId, number>,
  playerCount: number,
): void {
  const lines = [
    `§7准备区 §f${playerCount}§7 人`,
    "§7模式投票(右键/长按模式投票物品):",
  ];
  for (const mode of MODE_IDS) {
    const voteCount = votes[mode] ?? 0;
    const bar = voteCount > 0 ? "§e" + "▮".repeat(Math.min(voteCount, 8)) : "§8—";
    lines.push(`§f${MODE_NAMES[mode]} §7· §e${voteCount} 票 ${bar}`);
  }
  lines.push("§8票数最多的模式开局");
  show(player, `${HEADER} §7· §f准备中`, lines);
}

// ===================== 数字炸弹 =====================

export interface BombHudData {
  round: number;
  /** 当前阶段剩余秒数 */
  secondsLeft: number;
  bombs: number[];
  myNumber: number | undefined;
  alive: number;
  total: number;
  phase: "countdown" | "play" | "intermission" | "ending";
}

export function renderBombHud(player: Player, data: BombHudData): void {
  const bombs =
    data.bombs.length > 0
      ? data.bombs.map((n) => `§c${n}`).join("§7、")
      : "§7—";
  const lines = [
    `§f第 §e${data.round} §f回合 §7| §f剩余 ${secondsText(data.secondsLeft)}`,
    `§f炸弹 §7: ${bombs}`,
    `§f我的数字 §7: §e${data.myNumber ?? "?"}`,
    `§7存活 §f${data.alive}§7/§f${data.total}`,
  ];
  if (data.phase === "countdown") {
    lines.unshift(`§e准备开始 §7· §f${secondsText(data.secondsLeft)}后解冻`);
  } else if (data.phase === "intermission") {
    lines.unshift(`§a本回合结束 §7· §f${secondsText(data.secondsLeft)}后进入下一回合`);
  } else if (data.phase === "ending") {
    lines.unshift("§6对局结束,正在结算…");
  }
  show(player, `${HEADER} §7· §e数字炸弹`, lines);
}

export function renderBombSpectatorHud(
  player: Player,
  opts: {
    rank: number | undefined;
    alive: number;
    total: number;
    targetName: string | undefined;
    secondsLeft: number;
  },
): void {
  const lines = [
    "§7你已被淘汰",
    opts.rank !== undefined
      ? `§7名次 §e第${opts.rank}名`
      : "§7名次 §8未上榜",
    `§7观战 §e${opts.targetName ?? "—"}§7(望远镜切换)`,
    `§7存活 §f${opts.alive}§7/§f${opts.total}`,
    `§7本回合剩余 ${secondsText(opts.secondsLeft)}`,
  ];
  show(player, `${HEADER} §7· §8观战中`, lines);
}

// ===================== 团队竞速 =====================

export interface RaceHudData {
  mode: ModeId;
  redScore: number;
  blueScore: number;
  target: number;
  /** 数字定值:当前 ± 容差(0 = 精确命中) */
  tolerance?: number;
  secondsLeft: number;
  myTeam: "red" | "blue" | undefined;
  /** 判定提示(例如"超出定值窗口") */
  hint?: string;
}

export function renderRaceHud(player: Player, data: RaceHudData): void {
  const teamText =
    data.myTeam === "red"
      ? "§c红队"
      : data.myTeam === "blue"
        ? "§9蓝队"
        : "§7观战";
  const targetText =
    data.tolerance !== undefined
      ? `§f目标 §e${data.target} §8(±${data.tolerance})`
      : `§f目标 §e${data.target}`;
  const lines = [
    `§c红队 §f${data.redScore} §7| §9蓝队 §f${data.blueScore}`,
    `${targetText} §7· §f剩余 §e${clockText(data.secondsLeft)}`,
    `§7你是 ${teamText}`,
  ];
  if (data.hint) lines.push(data.hint);
  show(player, `${HEADER} §7· §e${MODE_NAMES[data.mode]}`, lines);
}

// ===================== 通用 =====================

/** 用一组文本直接覆盖 HUD(结算排名、提示等) */
export function renderTextHud(player: Player, header: string, lines: string[]): void {
  show(player, header, lines);
}

export function clearHud(player: Player): void {
  clearHudTitle(player);
}

// ===================== Actionbar(常驻信息:自己的数字 / 回合状态 / 剩余时间) =====================
// HUD title 用 JSON UI 在右侧显示详细面板;actionbar 贴屏幕底部常驻显示最关键的即时信息,
// 因为部分客户端/界面下 title 面板可能被其它 UI 遮挡。

export function setActionBarText(player: Player, text: string): void {
  try {
    player.onScreenDisplay.setActionBar(text);
  } catch {
    // 忽略
  }
}

export function clearActionBar(player: Player): void {
  setActionBarText(player, "");
}

export interface BombActionBarData {
  phase: "countdown" | "play" | "intermission" | "ending";
  round: number;
  secondsLeft: number;
  bombs: number[];
  myNumber: number | undefined;
  alive: number;
}

export function renderBombActionBar(player: Player, data: BombActionBarData): void {
  const parts: string[] = [];
  parts.push(
    data.myNumber !== undefined
      ? `§e数字 §f${data.myNumber}`
      : "§8数字 ?",
  );
  if (data.bombs.length > 0) {
    parts.push(`§c炸弹 §f${data.bombs.join("§7·§f")}`);
  }
  if (data.phase === "countdown") {
    parts.push(`§e${Math.ceil(data.secondsLeft)} 秒后开始`);
  } else if (data.phase === "play") {
    const warn = data.secondsLeft <= 3 ? "§c§l⚠ " : "§f";
    parts.push(
      `${warn}第 §e${data.round} §f回合 §7剩 §e${Math.ceil(data.secondsLeft)} §f秒`,
    );
  } else if (data.phase === "intermission") {
    parts.push(`§a回合结束 §7· §e${Math.ceil(data.secondsLeft)} 秒后继续`);
  } else {
    parts.push("§6结算中…");
  }
  parts.push(`§f存活 §e${data.alive}`);
  setActionBarText(player, parts.join(" §8| "));
}

export function renderBombSpectatorActionBar(
  player: Player,
  opts: {
    rank: number | undefined;
    alive: number;
    targetName: string | undefined;
  },
): void {
  const rank =
    opts.rank !== undefined ? `§7第 ${opts.rank} 名` : "§8未上榜";
  setActionBarText(
    player,
    `§7已淘汰 §8| ${rank} §8| §f观战 §e${opts.targetName ?? "—"} §8| §f存活 §e${opts.alive}`,
  );
}

export interface RaceActionBarData {
  redScore: number;
  blueScore: number;
  target: number;
  /** 数字定值:当前 ± 容差 */
  tolerance?: number;
  secondsLeft: number;
  myTeam: "red" | "blue" | undefined;
  /** 开局 3 秒倒计时(若有,显示倒计时而不是剩余时间) */
  countdownSeconds?: number;
}

export function renderRaceActionBar(player: Player, data: RaceActionBarData): void {
  const targetText =
    data.tolerance !== undefined
      ? `§f目标 §e${data.target}§8(±${data.tolerance})`
      : `§f目标 §e${data.target}`;
  if (data.countdownSeconds !== undefined) {
    setActionBarText(
      player,
      `§f准备开始 §e${Math.max(0, Math.ceil(data.countdownSeconds))} 秒 §8| §c红 §f${data.redScore} §8| §9蓝 §f${data.blueScore} §8| ${targetText}`,
    );
    return;
  }
  const team =
    data.myTeam === "red" ? "§c红队" : data.myTeam === "blue" ? "§9蓝队" : "§7—";
  setActionBarText(
    player,
    `§c红 §f${data.redScore} §8| §9蓝 §f${data.blueScore} §8| ${targetText} §8| §f剩余 §e${clockText(data.secondsLeft)} §8| §7你是 ${team}`,
  );
}
