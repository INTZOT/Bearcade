// ============================================================
// HudBridge —— 表现层落地(Bearcade 适配版,架构设计 §3.7 修订)
// 原文档「JSON UI + actionbar 兜底 / HTML Overlay」两路线讨论作废:
// 共享 hud/ 资源包已把 title 通道重排版为右侧面板(hud_screen.json),
// 本类只负责组装内容:
// - 比分行 / 三资源行 / 技能冷却行 / 占点行 / 状态效果行 → setHudTitle 周期渲染;
// - 同一套行格式复用到头顶浮空字:TextPrimitive 绑定玩家实体,
//   展示三资源 / 技能冷却 / 状态效果,且只对其他玩家可见(自己不可见);
// - 战斗瞬时反馈(施法失败/补给冷却/击杀提示)→ actionbar toast;
// - 约束:check-packs 禁止游戏包自带 ui/hud_screen.json,状态效果
//   图标第一版文字化;真要图标需改共享主包(另行走评审)。
// ============================================================
import { TextPrimitive, world, type Player, type RawMessage } from "@minecraft/server";
import { hudMessage, setHudTitle } from "../../../shared/minigame-core/scoreboardHud";
import type { MatchSession } from "./session";
import type { StatusKind } from "./status/types";

const HUD_REFRESH_INTERVAL_TICKS = 10;
const HUD_STAY_TICKS = 80;

/** 头顶浮空字:相对玩家原点的位置(名牌上方)、缩放与半透明底板 */
const OVERHEAD_OFFSET = { x: 0, y: 2.8, z: 0 };
const OVERHEAD_SCALE = 0.7;
const OVERHEAD_BACKGROUND = { red: 0, green: 0, blue: 0, alpha: 0.3 };

/** 状态行排序:正面 → 中性 → 负面 */
const STATUS_KIND_ORDER: Record<StatusKind, number> = { buff: 0, neutral: 1, debuff: 2 };

/** 头顶浮空字实例(每个玩家一个,attachedTo 绑定玩家实体) */
interface OverheadEntry {
  shape: TextPrimitive;
  lastText: string;
}

export class HudBridge {
  private lastRenderTick = 0;
  /** 头顶浮空字:playerId → 形状 */
  private readonly overheads = new Map<string, OverheadEntry>();
  /** 形状创建失败(maxShapes 上限等)后停用,避免每轮抛错 */
  private overheadDisabled = false;

  constructor(private readonly session: MatchSession) {}

  tick(nowTick: number): void {
    if (nowTick - this.lastRenderTick < HUD_REFRESH_INTERVAL_TICKS) return;
    this.lastRenderTick = nowTick;
    this.renderAll();
    this.renderOverhead();
  }

  renderAll(): void {
    for (const state of this.session.players.values()) {
      if (!state.player.isValid) continue;
      setHudTitle(state.player, this.compose(state.player), HUD_STAY_TICKS);
    }
  }

  /** 战斗瞬时反馈(actionbar) */
  toast(player: Player, message: string): void {
    try {
      player.onScreenDisplay.setActionBar(message);
    } catch {
      // 忽略
    }
  }

  // ── 头顶浮空字 ───────────────────────────────────────────────

  /** 会话开始:创建并首绘头顶浮空字 */
  startOverhead(): void {
    this.renderOverhead();
  }

  /** 玩家离场:移除其头顶浮空字 */
  removeOverhead(playerId: string): void {
    const entry = this.overheads.get(playerId);
    if (!entry) return;
    this.overheads.delete(playerId);
    try {
      world.primitiveShapesManager.removeText(entry.shape);
    } catch {
      // 实体/维度已回收
    }
  }

  /** 对局结束/会话销毁:移除全部头顶浮空字 */
  clearOverhead(): void {
    for (const entry of this.overheads.values()) {
      try {
        world.primitiveShapesManager.removeText(entry.shape);
      } catch {
        // 忽略
      }
    }
    this.overheads.clear();
  }

  dispose(): void {
    // 标题清理由 Core 回大厅契约 + onBeforeReset 双保险,这里无需处理
    this.clearOverhead();
  }

  // ── 内部 ─────────────────────────────────────────────────────

  /** 组装单玩家 HUD:比分 / 三资源 / 技能冷却 / 占点 / 状态效果 */
  private compose(player: Player): RawMessage {
    const lines = [this.composeScoreLine(player.id)];
    const resource = this.composeResourceLine(player.id);
    if (resource) lines.push(resource);
    const cooldown = this.composeCooldownLine(player.id);
    if (cooldown) lines.push(cooldown);
    const capture = this.composeCaptureLine();
    if (capture) lines.push(capture);
    const status = this.composeStatusLine(player.id);
    if (status) lines.push(status);
    return hudMessage([{ text: lines.join("\n") }]);
  }

  /** 比分行(含每秒产分,体现占点数→产分的翻倍曲线) */
  private composeScoreLine(playerId: string): string {
    const myTeam = this.session.teams.getTeam(playerId);
    const scoreParts: string[] = [];
    for (const teamId of this.session.teams.teamIds) {
      const score = this.session.score.getTeamScore(teamId);
      const selfMark = teamId === myTeam ? "§7(你)§r" : "";
      const income = this.session.score.getIncomeRate(teamId);
      const incomeText = income > 0 ? `§a+${income}/s` : "";
      scoreParts.push(
        `${this.session.teams.teamDisplayName(teamId)}${selfMark} §f${score}${incomeText}`,
      );
    }
    return `§6${scoreParts.join(" §7:§f ")}§7 / 目标 ${this.session.config.scoreTarget}§r`;
  }

  /** 三资源行(职业名前缀;临时护甲以 (+N) 追加),HUD 与头顶浮空字共用 */
  private composeResourceLine(playerId: string): string | undefined {
    const state = this.session.attributes.get(playerId);
    if (!state) return undefined;
    const tempArmor = this.session.attributes.getTempArmor(playerId);
    const tempText = tempArmor > 0 ? `§d(+${tempArmor})` : "";
    const hp = Math.max(0, Math.floor(state.current.hp));
    const armor = Math.max(0, Math.floor(state.current.armor));
    const mana = Math.floor(state.current.mana);
    const profName = this.session.injects.professionNameOf?.(
      this.session.players.get(playerId)?.professionId ?? "",
    );
    const profText = profName ? `§6[${profName}]§r ` : "";
    return `${profText}§c❤ ${hp}/${state.base.hp}§r §9甲 ${armor}/${state.base.armor}${tempText}§r §b魔 ${mana}/${state.base.mana}§r`;
  }

  /** 技能冷却行(无条目时返回 undefined),HUD 与头顶浮空字共用 */
  private composeCooldownLine(playerId: string): string | undefined {
    const lines = this.session.skills.getCooldownSummary(playerId);
    return lines.length > 0 ? lines.join("§7 | ") : undefined;
  }

  /** 占点行(无点位时返回 undefined) */
  private composeCaptureLine(): string | undefined {
    const captureStates = this.session.capture.states();
    if (captureStates.length === 0) return undefined;
    const pointParts = captureStates.map((point) => {
      const ownerColor = point.owner
        ? this.session.teams.teamDisplayName(point.owner)
        : "§7中立";
      const capturing = point.capturingTeam
        ? `§e(${Math.ceil(point.progressTicks / 20)}s)`
        : "";
      return `§f${point.def.displayName} ${ownerColor}${capturing}`;
    });
    return pointParts.join("§7 | ");
  }

  /**
   * 状态效果行,形如:§a电流涌动§7[5s] §7| §c零火§7[8s]
   * - 颜色按状态定义 kind:正面 §a / 负面 §c / 中性 §7;
   * - 剩余时间按 tick 换算为向上取整的秒数(状态每 5 tick 结算一次);
   * - 叠层状态(浊露 32 层等)在名字后追加 ×N,避免只显示层数而看不到名称。
   */
  private composeStatusLine(playerId: string): string | undefined {
    const entries = this.session.status.getAll(playerId);
    if (entries.length === 0) return undefined;

    return entries
      .map((instance) => ({
        instance,
        def: this.session.content.statuses.get(instance.id),
      }))
      .sort((a, b) => {
        const kindA = STATUS_KIND_ORDER[a.def?.kind ?? "neutral"];
        const kindB = STATUS_KIND_ORDER[b.def?.kind ?? "neutral"];
        if (kindA !== kindB) return kindA - kindB;
        return b.instance.remainingTicks - a.instance.remainingTicks;
      })
      .map(({ instance, def }) => {
        const color =
          def?.kind === "buff" ? "§a" : def?.kind === "debuff" ? "§c" : "§7";
        const name = def?.displayName ?? instance.id;
        const stackText = instance.stacks > 1 ? `×${instance.stacks}` : "";
        const timeText =
          def && def.durationTicks < 0
            ? "永久"
            : `${Math.ceil(Math.max(0, instance.remainingTicks) / 20)}s`;
        return `${color}${name}${stackText}§7[${timeText}]`;
      })
      .join("§7 | ");
  }

  // ── 头顶浮空字渲染 ───────────────────────────────────────────

  /**
   * 头顶信息:三资源 / 技能冷却 / 状态效果,行格式与 HUD 相同;
   * TextPrimitive.attachedTo 绑定玩家实体,刷新时只改文本与可见玩家。
   * 「自己不可见」:visibleTo 只填其他玩家;无观察者时用 scale 0 隐藏
   * (visibleTo 为空语义是「对所有人可见」,不能用来隐藏自己)。
   */
  private renderOverhead(): void {
    if (this.overheadDisabled) return;
    // 实体已失效(离场)的玩家:回收形状,避免残留/失效引用
    for (const [playerId, state] of this.session.players) {
      if (!state.player.isValid) this.removeOverhead(playerId);
    }
    const states = [...this.session.players.values()].filter((state) => state.player.isValid);
    const observers = states.map((state) => state.player);
    for (const state of states) {
      try {
        const entry = this.ensureOverhead(state.id, state.player);
        if (!entry) return; // 创建失败已整体停用
        const viewers = observers.filter((player) => player.id !== state.id);
        const visible = state.alive && viewers.length > 0;
        entry.shape.visibleTo = viewers;
        entry.shape.scale = visible ? OVERHEAD_SCALE : 0;
        const text = visible ? this.composeOverhead(state.id) : "";
        if (text === entry.lastText) continue;
        entry.lastText = text;
        entry.shape.setText(text);
      } catch (error) {
        // 单个玩家的形状异常不影响其他玩家/其他系统
        console.warn(`[SND5] 头顶浮空字更新失败 player=${state.id}`, error);
      }
    }
  }

  /** 懒创建玩家头顶浮空字(attachedTo 绑定玩家,位置为相对玩家原点的偏移) */
  private ensureOverhead(playerId: string, player: Player): OverheadEntry | undefined {
    const existing = this.overheads.get(playerId);
    if (existing) return existing;
    try {
      const shape = new TextPrimitive(OVERHEAD_OFFSET, " ");
      shape.attachedTo = player;
      shape.depthTest = false;
      shape.scale = 0;
      shape.backgroundColorOverride = OVERHEAD_BACKGROUND;
      world.primitiveShapesManager.addText(shape, this.session.dimension);
      const entry: OverheadEntry = { shape, lastText: "" };
      this.overheads.set(playerId, entry);
      return entry;
    } catch (error) {
      this.overheadDisabled = true;
      console.warn("[SND5] 头顶浮空字创建失败,已停用", error);
      return undefined;
    }
  }

  /** 头顶文字:三资源 / 技能冷却 / 状态效果(与 HUD 行格式一致) */
  private composeOverhead(playerId: string): string {
    const lines: string[] = [];
    const resource = this.composeResourceLine(playerId);
    if (resource) lines.push(resource);
    const cooldown = this.composeCooldownLine(playerId);
    if (cooldown) lines.push(cooldown);
    const status = this.composeStatusLine(playerId);
    if (status) lines.push(status);
    return lines.join("\n");
  }
}
