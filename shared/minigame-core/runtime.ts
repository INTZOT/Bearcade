import {
  system,
  world,
  Player,
  ScriptEventSource,
  type DimensionRegistry,
  type ScriptEventCommandMessageAfterEvent,
} from "@minecraft/server";
import { CustomForm, ObservableString } from "@minecraft/server-ui";
import { getLobbyDimension } from "./lobby";
import type { MinigameConfig, MinigameHooks } from "./types";
import { CORE_PACK_ID, type Vec3 } from "./types";

type Phase = "idle" | "pending" | "running" | "resetting";

interface RoomState {
  phase: Phase;
  pendingDeadlineTick?: number;
}

interface StartupContext {
  dimensionRegistry: DimensionRegistry;
}

/**
 * 小游戏房间运行时(构建期内联到每个小游戏包):
 * 维度注册、模板命令/强制中止命令、模板捕获与复制、常加载、
 * 房间状态机、Core 上报、结束回大厅与重置。
 */
/** 引擎结构上限:单块最大 64×384×64(横向超限由 templateTiles 自动分块解决) */
const MAX_STRUCTURE_SIZE = 64;
/** 结构纵向跨度上限 */
const MAX_STRUCTURE_HEIGHT = 384;
/** 常量加载区按区块(X/Z)生效,Y 不参与区块加载 */
const CHUNK_SIZE = 16;
/** 单个常加载区可覆盖的区块数上限(实测约 100,见 docs/lessons.md §2.3) */
const MAX_TICKING_CHUNKS = 100;
/** 模板分块数上限:防止坐标笔误产生成千上万块结构拖垮存档与主线程 */
const MAX_TEMPLATE_TILES = 1024;
/** 基岩版世界边界(±30,000,000),超出后结构捕获/放置必然失败 */
const WORLD_LIMIT = 30_000_000;

/** 常加载区需要覆盖的区块数(按 X/Z footprint 计算) */
function tickingChunkCount(width: number, depth: number): number {
  return Math.ceil(width / CHUNK_SIZE) * Math.ceil(depth / CHUNK_SIZE);
}

export class MinigameRuntime {
  readonly config: MinigameConfig;
  readonly hooks: MinigameHooks;
  private readonly states = new Map<number, RoomState>();
  private readonly ready = new Map<number, boolean>();
  private readonly roomPattern: RegExp;
  private started = false;
  private partyMode = false;
  private debugEnabled = false;
  /** 模板分块尺寸:钳制到引擎结构上限,避免单块超限 */
  private readonly tileSize: number;
  /** 包内声明的常加载区:超大模板时回退用它,不让整图 footprint 撑爆单个常加载区 */
  private readonly declaredTicking: { from: Vec3; to: Vec3 };
  /** 模板常加载区当前覆盖的坐标指纹(范围变更后需要重建) */
  private templateAreaKey: string | undefined;

  constructor(config: MinigameConfig, hooks: MinigameHooks = {}) {
    this.config = config;
    this.hooks = hooks;
    this.roomPattern = new RegExp(`^bearcade:${config.gameId}_(\\d+)$`);
    const rawTile = config.tileSize ?? MAX_STRUCTURE_SIZE;
    this.tileSize = Math.min(
      Math.max(Math.round(rawTile), 1),
      MAX_STRUCTURE_SIZE,
    );
    if (this.tileSize !== rawTile) {
      this.log(
        `tileSize=${rawTile} 超出引擎结构上限 ${MAX_STRUCTURE_SIZE},已按 ${this.tileSize} 处理`,
      );
    }
    this.declaredTicking = {
      from: { ...config.tickingFrom },
      to: { ...config.tickingTo },
    };
  }

  private log(message: string, error?: unknown): void {
    console.warn(`[Bearcade ${this.config.gameId}] ${message}`, error ?? "");
  }

  // ================= 维度与命令 =================

  initStartup(event: StartupContext): void {
    for (let roomId = 1; roomId <= this.config.roomCount; roomId++) {
      try {
        event.dimensionRegistry.registerCustomDimension(
          this.roomDimensionId(roomId),
        );
      } catch (error) {
        this.log(`房间维度 ${roomId} 注册失败(可能已注册)`, error);
      }
    }
    try {
      event.dimensionRegistry.registerCustomDimension(
        this.templateDimensionId(),
      );
    } catch (error) {
      this.log("模板维度注册失败(可能已注册)", error);
    }

    this.log(
      `已注册 ${this.config.roomCount} 个房间维度与模板维度`,
    );
  }

  // ================= Core 指令路由(经 IPC 下发) =================

  private handleIpc(event: ScriptEventCommandMessageAfterEvent): void {
    if (event.id !== (this.config.ipcChannel ?? "bearcade:ipc")) return;

    // 来源过滤:只响应 Core 脚本模块下发的指令。
    // 玩家 /scriptevent(Entity+player)、命令方块(Block)、NPC 对话(NPCDialogue)
    // 一律丢弃;信封 packId 必须等于 Core 的 header UUID,防止伪造指令
    // (如 game.tp 传送任意玩家、game.quit 强制中止、game.apply 重置全部房间)。
    if (
      event.sourceType === ScriptEventSource.Block ||
      event.sourceType === ScriptEventSource.NPCDialogue ||
      (event.sourceType === ScriptEventSource.Entity &&
        event.sourceEntity?.typeId === "minecraft:player")
    ) {
      return;
    }

    let envelope: { op?: unknown; packId?: unknown; payload?: unknown };
    try {
      envelope = JSON.parse(event.message) as {
        op?: unknown;
        packId?: unknown;
        payload?: unknown;
      };
    } catch {
      return;
    }
    if (!envelope || typeof envelope.op !== "string") return;
    if (envelope.packId !== CORE_PACK_ID) return;

    const payload = envelope.payload as
      | {
          game?: unknown;
          playerId?: unknown;
          dimensionId?: unknown;
          enabled?: unknown;
        }
      | undefined;
    if (!payload) return;

    if (envelope.op === "party.mode") {
      if (typeof payload.enabled === "boolean") {
        this.setPartyMode(payload.enabled);
      }
      return;
    }

    // Core 在 worldLoad 后主动请求一次重注册:兜底"game.register 早于 Core 订阅而丢失"
    // 的极端情况(此时游戏包不会出现在大厅菜单,直到世界重载)。
    if (envelope.op === "game.register_request") {
      this.sendGameRegister();
      return;
    }

    if (payload.game !== this.config.gameId) return;

    switch (envelope.op) {
      case "game.tp": {
        if (typeof payload.playerId !== "string") return;
        const player = world
          .getAllPlayers()
          .find((p) => p.id === payload.playerId);
        if (!player) return;
        const dimension = world.getDimension(this.templateDimensionId());
        // 坐标默认按方块中心:传送时 +0.5
        player.teleport(
          {
            x: this.config.templateSpawn.x + 0.5,
            y: this.config.templateSpawn.y + 0.5,
            z: this.config.templateSpawn.z + 0.5,
          },
          { dimension },
        );
        break;
      }
      case "game.apply":
        void this.applyTemplateToAllRooms(
          typeof payload.playerId === "string" ? payload.playerId : undefined,
        );
        break;
      case "game.quit":
        if (typeof payload.dimensionId !== "string") return;
        if (!this.forceStopInDimension(payload.dimensionId)) {
          this.log("quit:当前维度没有运行中的对局");
        }
        break;
      case "game.sz": {
        if (typeof payload.playerId !== "string") return;
        const player = world
          .getAllPlayers()
          .find((p) => p.id === payload.playerId);
        if (player) this.openTemplateBoundsForm(player);
        break;
      }
      case "game.config": {
        if (typeof payload.playerId !== "string") return;
        const player = world
          .getAllPlayers()
          .find((p) => p.id === payload.playerId);
        if (!player) return;
        if (this.hooks.openConfig) {
          this.hooks.openConfig(player);
        } else {
          player.sendMessage("§c该游戏未提供配置界面");
        }
        break;
      }
      case "game.debug": {
        if (typeof payload.enabled !== "boolean") return;
        this.setDebug(payload.enabled);
        if (typeof payload.playerId === "string") {
          const player = world
            .getAllPlayers()
            .find((p) => p.id === payload.playerId);
          player?.sendMessage(
            `调试日志已${payload.enabled ? "开启" : "关闭"}`,
          );
        }
        break;
      }
    }
  }

  isDebug(): boolean {
    return this.debugEnabled;
  }

  setDebug(enabled: boolean): void {
    this.debugEnabled = enabled;
    system.run(() => {
      try {
        world.setDynamicProperty(
          `bearcade:debug_${this.config.gameId}`,
          this.debugEnabled,
        );
      } catch (error) {
        this.log("调试状态持久化失败", error);
      }
    });
    const delay = this.effectiveStartDelay();
    for (const state of this.states.values()) {
      if (state.phase === "pending") {
        state.pendingDeadlineTick = system.currentTick + delay;
      }
    }
    this.log(
      `调试日志已${enabled ? "开启" : "关闭"},开局倒计时 ${Math.round(delay / 20)} 秒`,
    );
  }

  private loadDebugState(): void {
    try {
      this.debugEnabled =
        world.getDynamicProperty(`bearcade:debug_${this.config.gameId}`) ===
        true;
    } catch {
      this.debugEnabled = false;
    }
  }

  dbg(...args: unknown[]): void {
    if (this.debugEnabled) {
      console.warn(`[Bearcade ${this.config.gameId} Debug]`, ...args);
    }
  }

  private async applyTemplateToAllRooms(playerId?: string): Promise<void> {
    const roomIds = Array.from(
      { length: this.config.roomCount },
      (_, index) => index + 1,
    );
    // 倒计时、对局和结算期间禁止应用模板,防止打断自动退出。
    const active = roomIds.filter((roomId) => {
      return this.getState(roomId).phase !== "idle";
    });
    if (active.length > 0) {
      this.log(`应用模板被拒绝:房间 ${active.join(",")} 有进行中的对局`);
      const player = playerId
        ? world.getAllPlayers().find((p) => p.id === playerId)
        : undefined;
      player?.sendMessage(
        `§c应用模板被拒绝:房间 ${active.join("、")} 有进行中的对局,请先结束再重试`,
      );
      return;
    }
    try {
      // 入队后二次校验(TOCTOU):"检查"与"真正执行"之间房间可能转入对局,
      // 串行队列只能保证删除/重建/放置不互相踩,不能避免这段状态竞态
      const blocked = await this.enqueueReset(async () => {
        const nowActive = roomIds.filter((roomId) => {
          return this.getState(roomId).phase !== "idle";
        });
        if (nowActive.length === 0) {
          await this.resetRoomsCore(roomIds);
        }
        return nowActive;
      });
      if (blocked.length > 0) {
        this.log(`应用模板被拒绝(队列内二次校验):房间 ${blocked.join(",")} 有进行中的对局`);
        const player = playerId
          ? world.getAllPlayers().find((p) => p.id === playerId)
          : undefined;
        player?.sendMessage(
          `§c应用模板被拒绝:房间 ${blocked.join("、")} 有进行中的对局,请先结束再重试`,
        );
        this.sendRoomStatus();
        return;
      }
      // 应用模板后全部房间场地就绪(含此前初始化失败的房间,提供修复路径)。
      for (const roomId of roomIds) {
        this.ready.set(roomId, true);
        this.states.set(roomId, { phase: "idle" });
      }
      this.log("已应用模板到全部房间");
    } catch (error) {
      this.log("应用模板失败", error);
      const player = playerId
        ? world.getAllPlayers().find((p) => p.id === playerId)
        : undefined;
      player?.sendMessage("§c应用模板失败,详情见内容日志");
    }
    this.sendRoomStatus();
  }

  // ================= 模板范围表单配置 =================

  private loadPersistedTemplateBounds(): void {
    try {
      const raw = world.getDynamicProperty(
        `bearcade:template_bounds_${this.config.gameId}`,
      );
      if (typeof raw !== "string" || raw.length === 0) return;
      const data = JSON.parse(raw) as { from?: Vec3; to?: Vec3 };
      if (!data.from || !data.to) return;
      this.applyTemplateBounds(data.from, data.to);
      this.log("已加载游戏内配置的模板范围");
    } catch (error) {
      this.log("模板范围配置加载失败", error);
    }
  }

  private applyTemplateBounds(from: Vec3, to: Vec3): void {
    this.config.templateFrom = from;
    this.config.templateTo = to;
    this.config.roomCopyOrigin = from;
    const chunks = tickingChunkCount(to.x - from.x + 1, to.z - from.z + 1);
    if (chunks > MAX_TICKING_CHUNKS) {
      // 超大模板:整图 footprint 超过单个常加载区上限,回退到包内声明的常加载区
      // (通常只覆盖游玩区);整图捕获/放置交给 tileWindowed 逐块建拆常加载。
      this.config.tickingFrom = { ...this.declaredTicking.from };
      this.config.tickingTo = { ...this.declaredTicking.to };
      this.log(
        `模板占地约 ${chunks} 区块,超过单个常加载区上限 ${MAX_TICKING_CHUNKS};` +
          "已保留包内常加载区配置,整图操作需包内开启 tileWindowed",
      );
      return;
    }
    // 常加载区按区块(X/Z)生效,Y 不参与区块加载;这里取模板 Y 范围仅为数值合法
    this.config.tickingFrom = { x: from.x, y: from.y, z: from.z };
    this.config.tickingTo = { x: to.x, y: to.y, z: to.z };
  }

  /**
   * 保存模板范围(游戏内配置优先于包内 config.ts)。
   * 只校验真正会触发引擎限制的条件:
   * - 世界高度 -64~320;结构纵向跨度 ≤384;
   * - 横向不限:超过 tileSize 由 templateTiles 自动分块捕获/放置;
   * - 占地超过单个常加载区上限时,回退包内 TICKING 配置并给出提示。
   */
  saveTemplateBounds(
    from: Vec3,
    to: Vec3,
  ): { ok: true; notes: string[] } | { ok: false; reason: string } {
    const x1 = Math.min(from.x, to.x);
    const x2 = Math.max(from.x, to.x);
    const y1 = Math.min(from.y, to.y);
    const y2 = Math.max(from.y, to.y);
    const z1 = Math.min(from.z, to.z);
    const z2 = Math.max(from.z, to.z);
    if (y1 < -64 || y2 > 320) {
      return { ok: false, reason: "Y 范围必须落在世界高度 -64~320 内" };
    }
    const height = y2 - y1 + 1;
    if (height > MAX_STRUCTURE_HEIGHT) {
      return {
        ok: false,
        reason: `Y 跨度 ${height} 超过引擎结构上限 ${MAX_STRUCTURE_HEIGHT}`,
      };
    }
    if (
      Math.abs(x1) > WORLD_LIMIT ||
      Math.abs(x2) > WORLD_LIMIT ||
      Math.abs(z1) > WORLD_LIMIT ||
      Math.abs(z2) > WORLD_LIMIT
    ) {
      return {
        ok: false,
        reason: `X/Z 必须落在世界边界 ±${WORLD_LIMIT} 内`,
      };
    }
    const width = x2 - x1 + 1;
    const depth = z2 - z1 + 1;
    const tiles =
      Math.ceil(width / this.tileSize) * Math.ceil(depth / this.tileSize);
    if (tiles > MAX_TEMPLATE_TILES) {
      return {
        ok: false,
        reason: `该范围需要 ${tiles} 块(上限 ${MAX_TEMPLATE_TILES}),请检查坐标是否误填`,
      };
    }
    const chunks = tickingChunkCount(width, depth);
    const normalized = {
      from: { x: x1, y: y1, z: z1 } as Vec3,
      to: { x: x2, y: y2, z: z2 } as Vec3,
    };
    this.applyTemplateBounds(normalized.from, normalized.to);
    world.setDynamicProperty(
      `bearcade:template_bounds_${this.config.gameId}`,
      JSON.stringify(normalized),
    );
    const notes = [`模板 ${width}×${height}×${depth},分 ${tiles} 块捕获/放置`];
    if (chunks > MAX_TICKING_CHUNKS) {
      notes.push(
        `占地 ${chunks} 区块,超过单个常加载区上限 ${MAX_TICKING_CHUNKS}:已保留包内常加载区配置,整图捕获/放置需包内开启 tileWindowed`,
      );
    } else {
      notes.push(
        `常加载区覆盖模板占地 ${chunks} 区块(全部房间合计 ${chunks * this.config.roomCount} 区块)`,
      );
    }
    notes.push(`执行 /bearcade:tmp ap ${this.config.gameId} 应用到全部房间`);
    this.log(
      `模板范围已保存:(${x1},${y1},${z1}) ~ (${x2},${y2},${z2});${notes.join(";")}`,
    );
    return { ok: true, notes };
  }

  private openTemplateBoundsForm(player: Player): void {
    const { templateFrom, templateTo } = this.config;
    const fromX = new ObservableString(String(templateFrom.x), {
      clientWritable: true,
    });
    const fromY = new ObservableString(String(templateFrom.y), {
      clientWritable: true,
    });
    const fromZ = new ObservableString(String(templateFrom.z), {
      clientWritable: true,
    });
    const toX = new ObservableString(String(templateTo.x), {
      clientWritable: true,
    });
    const toY = new ObservableString(String(templateTo.y), {
      clientWritable: true,
    });
    const toZ = new ObservableString(String(templateTo.z), {
      clientWritable: true,
    });

    const form = new CustomForm(
      player,
      `${this.config.displayName} · 模板范围配置`,
    );
    form.label(
      "填写模板维度的起始点/终点坐标(含端点)。保存后执行 /bearcade:tmp ap 应用到全部房间。",
    );
    form.label(
      "§7横向不限(超过分块尺寸会自动多块捕获/放置);Y 跨度上限 384,且须落在 -64~320 内。",
    );
    form.label(
      "§7占地超过单个常加载区上限时,会自动回退到包内 TICKING 配置(整图操作需包内开启 tileWindowed)。",
    );
    form.spacer();
    form.textField("起始点 X", fromX);
    form.textField("起始点 Y", fromY);
    form.textField("起始点 Z", fromZ);
    form.textField("终点 X", toX);
    form.textField("终点 Y", toY);
    form.textField("终点 Z", toZ);
    form.button("保存", () => {
      form.close();
      const from = this.parseIntVec3(fromX, fromY, fromZ);
      const to = this.parseIntVec3(toX, toY, toZ);
      if (!from || !to) {
        player.sendMessage("§c坐标格式不正确,请输入整数");
        return;
      }
      const saved = this.saveTemplateBounds(from, to);
      if (!saved.ok) {
        player.sendMessage(`§c范围不合法:${saved.reason}`);
        return;
      }
      for (const note of saved.notes) {
        player.sendMessage(`§a${note}`);
      }
    });
    form.show().catch((error) => {
      this.log("模板范围表单显示失败", error);
    });
  }

  private parseIntVec3(
    x: ObservableString,
    y: ObservableString,
    z: ObservableString,
  ): Vec3 | undefined {
    const nx = Number(x.getData());
    const ny = Number(y.getData());
    const nz = Number(z.getData());
    if (
      !Number.isInteger(nx) ||
      !Number.isInteger(ny) ||
      !Number.isInteger(nz)
    ) {
      return undefined;
    }
    return { x: nx, y: ny, z: nz };
  }

  // ================= 维度与房间工具 =================

  roomDimensionId(roomId: number): string {
    return `bearcade:${this.config.gameId}_${roomId}`;
  }

  templateDimensionId(): string {
    return `bearcade:${this.config.gameId}_template`;
  }

  roomIdFromDimension(dimensionId: string): number | undefined {
    const match = this.roomPattern.exec(dimensionId);
    return match ? Number(match[1]) : undefined;
  }

  roomDim(roomId: number) {
    return world.getDimension(this.roomDimensionId(roomId));
  }

  roomPlayers(roomId: number): Player[] {
    return this.roomDim(roomId).getPlayers();
  }

  announce(roomId: number, message: string): void {
    for (const player of this.roomPlayers(roomId)) {
      try {
        player.sendMessage(message);
      } catch (error) {
        // 单玩家消息失败(如恰好断线)不影响其他玩家,更不能中断结算流程
        // (endGame 中 announce 抛错会导致 finishReset 永远不排定,房间卡死在 resetting)
        this.log(`房间 ${roomId} 消息发送失败`, error);
      }
    }
  }

  teleportPlayer(
    roomId: number,
    player: Player,
    location: Vec3,
  ): void {
    // 坐标默认按方块中心:传送时 +0.5
    player.teleport(
      {
        x: location.x + 0.5,
        y: location.y + 0.5,
        z: location.z + 0.5,
      },
      { dimension: this.roomDim(roomId) },
    );
  }

  getPhase(roomId: number): Phase {
    return this.getState(roomId).phase;
  }

  isRunning(roomId: number): boolean {
    return this.getState(roomId).phase === "running";
  }

  /** 是否存在进行中(运行/倒计时)的对局,供"对局中禁止修改配置"守卫使用 */
  hasActiveGame(): boolean {
    for (const state of this.states.values()) {
      if (state.phase === "running" || state.phase === "pending") return true;
    }
    return false;
  }

  // ================= 房间初始化与重置 =================

  private getState(roomId: number): RoomState {
    let state = this.states.get(roomId);
    if (!state) {
      state = { phase: "idle" };
      this.states.set(roomId, state);
    }
    return state;
  }

  private isRoomReady(roomId: number): boolean {
    return this.ready.get(roomId) === true;
  }

  private templateTiles(): { id: string; from: Vec3; to: Vec3 }[] {
    const { templateFrom, templateTo, structureId } = this.config;
    const size = this.tileSize;
    const width = templateTo.x - templateFrom.x + 1;
    const depth = templateTo.z - templateFrom.z + 1;
    const xCount = Math.ceil(width / size);
    const zCount = Math.ceil(depth / size);
    const tiles: { id: string; from: Vec3; to: Vec3 }[] = [];
    for (let tx = 0; tx < xCount; tx++) {
      for (let tz = 0; tz < zCount; tz++) {
        const from: Vec3 = {
          x: templateFrom.x + tx * size,
          y: templateFrom.y,
          z: templateFrom.z + tz * size,
        };
        const to: Vec3 = {
          x: Math.min(templateFrom.x + (tx + 1) * size - 1, templateTo.x),
          y: templateTo.y,
          z: Math.min(templateFrom.z + (tz + 1) * size - 1, templateTo.z),
        };
        const id =
          xCount === 1 && zCount === 1
            ? structureId
            : `${structureId}_x${tx}_z${tz}`;
        tiles.push({ id, from, to });
      }
    }
    return tiles;
  }

  private deleteTemplateTiles(): void {
    for (const tile of this.templateTiles()) {
      if (world.structureManager.get(tile.id)) {
        world.structureManager.delete(tile.id);
      }
    }
  }

  /**
   * 确保模板常加载区覆盖当前 tickingFrom/To。
   * 范围变更(如 /tmp sz 改动模板位置)时重建并等区块加载,
   * 否则仍然覆盖旧位置,createFromWorld 会把新位置捕获成空气。
   */
  private async ensureTemplateTickingArea(
    dimension: ReturnType<MinigameRuntime["roomDim"]>,
  ): Promise<void> {
    const areaId = this.tickingAreaId("template");
    const key = `${this.config.tickingFrom.x},${this.config.tickingFrom.z},${this.config.tickingTo.x},${this.config.tickingTo.z}`;
    if (
      this.templateAreaKey === key &&
      world.tickingAreaManager.hasTickingArea(areaId)
    ) {
      return;
    }
    const had = world.tickingAreaManager.hasTickingArea(areaId);
    if (had) {
      world.tickingAreaManager.removeTickingArea(areaId);
    }
    await world.tickingAreaManager.createTickingArea(areaId, {
      dimension,
      from: this.config.tickingFrom,
      to: this.config.tickingTo,
    });
    this.templateAreaKey = key;
    if (had) {
      // 范围变更:给区块加载留时间,避免捕获到空气
      await system.waitTicks(3);
    }
  }

  private async captureTemplateTiles(): Promise<
    { id: string; from: Vec3; to: Vec3 }[]
  > {
    const templateDim = world.getDimension(this.templateDimensionId());
    const tiles = this.templateTiles();
    this.deleteTemplateTiles();
    if (this.config.tileWindowed) {
      // 窗口化:逐单元"建常加载 → 捕获 → 卸载"(超大模板整图常加载超引擎上限)
      for (const tile of tiles) {
        await this.withWindowArea(templateDim, tile.from, tile.to, () => {
          world.structureManager.createFromWorld(
            tile.id,
            templateDim,
            tile.from,
            tile.to,
          );
        });
      }
    } else {
      // 模板维度必须常加载,否则 createFromWorld 会读到未加载区块(捕获成空气)
      await this.ensureTemplateTickingArea(templateDim);
      for (const tile of tiles) {
        world.structureManager.createFromWorld(
          tile.id,
          templateDim,
          tile.from,
          tile.to,
        );
      }
    }
    this.log(
      `已捕获模板结构 ${tiles.length} 块(${tiles[0]?.id ?? "无"})`,
    );
    return tiles;
  }

  /**
   * 窗口化临时常加载:建覆盖 from/to 的 ticking area → 等区块加载 → 执行操作 →
   * 卸载。操作抛错时延迟重试一次,再失败向上抛出。
   * 注意:窗口坐标为"操作目标坐标"(放置到房间时为房间坐标)。
   */
  private async withWindowArea(
    dimension: ReturnType<MinigameRuntime["roomDim"]>,
    from: Vec3,
    to: Vec3,
    fn: () => void,
  ): Promise<void> {
    const areaId = `bearcade:ta_${this.config.gameId}_window`;
    if (world.tickingAreaManager.hasTickingArea(areaId)) {
      world.tickingAreaManager.removeTickingArea(areaId);
    }
    await world.tickingAreaManager.createTickingArea(areaId, {
      dimension,
      from,
      to,
    });
    // 给区块加载留出时间(本地磁盘通常 1~2 tick)
    await system.waitTicks(3);
    try {
      fn();
    } catch (error) {
      await system.waitTicks(5);
      try {
        fn();
      } catch {
        world.tickingAreaManager.removeTickingArea(areaId);
        throw error;
      }
    }
    world.tickingAreaManager.removeTickingArea(areaId);
  }

  private tickingAreaId(roomId: number | "template"): string {
    return `bearcade:ta_${this.config.gameId}_${roomId}`;
  }

  private placeTiles(
    dimension: ReturnType<MinigameRuntime["roomDim"]>,
    tiles: { id: string; from: Vec3; to: Vec3 }[],
  ): void {
    for (const tile of tiles) {
      const dest: Vec3 = {
        x:
          this.config.roomCopyOrigin.x +
          (tile.from.x - this.config.templateFrom.x),
        y:
          this.config.roomCopyOrigin.y +
          (tile.from.y - this.config.templateFrom.y),
        z:
          this.config.roomCopyOrigin.z +
          (tile.from.z - this.config.templateFrom.z),
      };
      world.structureManager.place(tile.id, dimension, dest);
    }
  }

  /** 窗口化放置:逐单元"建常加载 → 放置 → 卸载"(窗口坐标 = 房间目标坐标) */
  private async placeTilesWindowed(
    dimension: ReturnType<MinigameRuntime["roomDim"]>,
    tiles: { id: string; from: Vec3; to: Vec3 }[],
  ): Promise<void> {
    for (const tile of tiles) {
      const dest: Vec3 = {
        x:
          this.config.roomCopyOrigin.x +
          (tile.from.x - this.config.templateFrom.x),
        y:
          this.config.roomCopyOrigin.y +
          (tile.from.y - this.config.templateFrom.y),
        z:
          this.config.roomCopyOrigin.z +
          (tile.from.z - this.config.templateFrom.z),
      };
      await this.withWindowArea(dimension, dest, {
        x: dest.x + (tile.to.x - tile.from.x),
        y: dest.y + (tile.to.y - tile.from.y),
        z: dest.z + (tile.to.z - tile.from.z),
      }, () => {
        world.structureManager.place(tile.id, dimension, dest);
      });
    }
  }

  private async initRoom(
    roomId: number,
    tiles: { id: string; from: Vec3; to: Vec3 }[],
  ): Promise<void> {
    const dim = this.roomDim(roomId);
    const areaId = this.tickingAreaId(roomId);
    if (world.tickingAreaManager.hasTickingArea(areaId)) {
      world.tickingAreaManager.removeTickingArea(areaId);
    }
    await world.tickingAreaManager.createTickingArea(areaId, {
      dimension: dim,
      from: this.config.tickingFrom,
      to: this.config.tickingTo,
    });
    if (this.config.tileWindowed) {
      await this.placeTilesWindowed(dim, tiles);
    } else {
      this.placeTiles(dim, tiles);
    }
    this.ready.set(roomId, true);
    this.log(`房间 ${roomId} 场地就绪`);
  }

  private async initRooms(): Promise<void> {
    await this.enqueueReset(async () => {
      if (this.config.resetRoomsOnLoad === false) {
        // 死场景模式:世界加载不重置房间(场地在存档中,避免每次重启重复
        // 窗口化捕获/放置的性能开销),仅确保房间常加载与就绪标记。
        // 首次部署需手动执行模板应用(/bearcade:tmp ap)。
        for (let roomId = 1; roomId <= this.config.roomCount; roomId++) {
          try {
            await this.ensureRoomTickingArea(roomId);
            this.ready.set(roomId, true);
            this.log(`房间 ${roomId} 场地就绪(存档,跳过重置)`);
          } catch (error) {
            this.ready.set(roomId, false);
            this.log(`房间 ${roomId} 常加载初始化失败`, error);
          }
        }
        return;
      }
      try {
        const tiles = await this.captureTemplateTiles();
        for (let roomId = 1; roomId <= this.config.roomCount; roomId++) {
          try {
            await this.initRoom(roomId, tiles);
          } catch (error) {
            this.ready.set(roomId, false);
            this.log(`房间 ${roomId} 初始化失败`, error);
          }
        }
      } catch (error) {
        this.log("模板结构捕获失败", error);
      }
    });
  }

  /**
   * 模板捕获/放置串行队列:所有"删除结构 → 重建结构 → 放置"流程排入同一队列,
   * 防止并发重置(多房间同时结束、apply 与重置并发)互相删除/重建同一组结构 ID。
   */
  private resetChain: Promise<void> = Promise.resolve();

  private enqueueReset<T>(task: () => Promise<T>): Promise<T> {
    const run = this.resetChain.then(task, task);
    this.resetChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** 房间常加载区:先删后建,保证 /tmp sz 改动范围后覆盖区同步更新 */
  private async recreateRoomTickingArea(roomId: number): Promise<void> {
    const dim = this.roomDim(roomId);
    const areaId = this.tickingAreaId(roomId);
    if (world.tickingAreaManager.hasTickingArea(areaId)) {
      world.tickingAreaManager.removeTickingArea(areaId);
    }
    await world.tickingAreaManager.createTickingArea(areaId, {
      dimension: dim,
      from: this.config.tickingFrom,
      to: this.config.tickingTo,
    });
  }

  /** 确保房间游玩区有常加载区域(死场景启动路径使用;已存在则不动) */
  private async ensureRoomTickingArea(roomId: number): Promise<void> {
    const dim = this.roomDim(roomId);
    const areaId = this.tickingAreaId(roomId);
    if (!world.tickingAreaManager.hasTickingArea(areaId)) {
      await world.tickingAreaManager.createTickingArea(areaId, {
        dimension: dim,
        from: this.config.tickingFrom,
        to: this.config.tickingTo,
      });
    }
  }

  private async resetRoomsFromTemplate(roomIds: number[]): Promise<void> {
    await this.enqueueReset(() => this.resetRoomsCore(roomIds));
  }

  /** 捕获模板并放置到全部指定房间(必须在串行队列内调用) */
  private async resetRoomsCore(roomIds: number[]): Promise<void> {
    const tiles = await this.captureTemplateTiles();
    for (const roomId of roomIds) {
      const dim = this.roomDim(roomId);
      // 重建而不是"缺失才建":/tmp sz 改动范围后旧覆盖区必须被替换
      await this.recreateRoomTickingArea(roomId);
      // 注意:模板范围变更(移动/改尺寸)导致的旧场地残留不再自动清理,
      // 由开发者在模板维度人工处理(重建房间场地后 ap 覆盖)。
      if (this.config.tileWindowed) {
        await this.placeTilesWindowed(dim, tiles);
      } else {
        this.placeTiles(dim, tiles);
      }
    }
  }

  // ================= 对局状态机 =================

  private startPending(roomId: number): void {
    const state = this.getState(roomId);
    if (state.phase !== "idle") return;
    state.phase = "pending";
    const delay = this.effectiveStartDelay();
    state.pendingDeadlineTick = system.currentTick + delay;
    this.announce(
      roomId,
      `§e${this.config.minPlayers ?? 2} 名玩家已就位,${Math.round(delay / 20)} 秒后开始…`,
    );
  }

  private startGame(roomId: number): void {
    const state = this.getState(roomId);
    if (state.phase !== "pending") return;
    const players = this.roomPlayers(roomId);
    if (players.length < (this.config.minPlayers ?? 2)) {
      state.phase = "idle";
      return;
    }
    state.phase = "running";
    state.pendingDeadlineTick = undefined;
    try {
      this.hooks.onGameStart?.(roomId, players);
    } catch (error) {
      this.log(`房间 ${roomId} 开局钩子异常`, error);
      this.endGame(roomId, "开局失败", "§c开局初始化失败,即将返回大厅…");
    }
    this.sendRoomStatus();
  }

  /**
   * 房主强制立即开始:跳过倒计时,直接进入 running 并触发 onGameStart。
   * 房间处于 idle 且人数足够时也会直接开始。
   */
  forceStartGame(roomId: number): boolean {
    const state = this.getState(roomId);
    if (state.phase === "running" || state.phase === "resetting") return false;
    const players = this.roomPlayers(roomId);
    if (players.length < (this.config.minPlayers ?? 2)) return false;
    if (state.phase !== "pending") {
      state.phase = "pending";
    }
    this.startGame(roomId);
    return true;
  }

  /** 结束对局并进入重置流程;message 为空时使用默认提示 */
  endGame(roomId: number, reason: string, message?: string): void {
    const state = this.getState(roomId);
    if (state.phase === "resetting") return;
    state.pendingDeadlineTick = undefined;
    state.phase = "resetting";
    // 先排定自动退出,避免公告或读取房间玩家异常时流程没有后续。
    system.runTimeout(() => {
      void this.finishReset(roomId);
    }, this.config.endDelayTicks ?? 60);
    // 立即上报:结束/重置期间房间不可加入(消除最长 5 秒"仍显示空闲可加入"的窗口)
    this.sendRoomStatus();
    try {
      this.announce(
        roomId,
        message ?? `§e对局结束(${reason}),即将返回大厅…`,
      );
    } catch (error) {
      this.log(`房间 ${roomId} 结束提示失败`, error);
    }
  }

  private returnRoomPlayers(roomId: number): boolean {
    try {
      const players = this.roomPlayers(roomId);
      if (players.length === 0) return true;
      const dimension = getLobbyDimension(this.config.lobbyDimensionId);
      const spawn = world.getDefaultSpawnLocation();
      let allReturned = true;
      for (const player of players) {
        try {
          player.teleport(spawn, { dimension });
        } catch (error) {
          allReturned = false;
          this.log(`房间 ${roomId} 玩家回大厅失败`, error);
        }
        try {
          player.onScreenDisplay.setActionBar("");
        } catch {
          // 玩家可能已经断线
        }
      }
      return allReturned;
    } catch (error) {
      this.log(`房间 ${roomId} 自动退出失败`, error);
      return false;
    }
  }

  private async finishReset(roomId: number): Promise<void> {
    let resetOk = false;
    let playersReturned = false;
    try {
      try {
        this.hooks.onBeforeReset?.(roomId);
      } catch (error) {
        this.log(`房间 ${roomId} 结算清理钩子异常(继续送玩家回大厅)`, error);
      }
      let returnAttempt = 0;
      while (!playersReturned) {
        playersReturned = this.returnRoomPlayers(roomId);
        if (playersReturned) break;
        returnAttempt += 1;
        if (returnAttempt === 1 || returnAttempt % 10 === 0) {
          this.log(
            `房间 ${roomId} 仍有玩家未返回大厅,继续自动退出重试(第 ${returnAttempt} 次)`,
          );
        }
        await system.waitTicks(20);
      }
      if (playersReturned && this.config.resetArenaOnGameEnd === false) {
        // 静态场地只在 /tmp ap 时重建。
        resetOk = true;
      } else {
        let resetAttempt = 0;
        while (!resetOk) {
          resetAttempt += 1;
          try {
            await this.resetRoomsFromTemplate([roomId]);
            resetOk = true;
          } catch (error) {
            if (resetAttempt === 1 || resetAttempt % 5 === 0) {
              this.log(`房间 ${roomId} 场地重置失败,继续重试(第 ${resetAttempt} 次)`, error);
            }
            await system.waitTicks(20);
          }
        }
      }
      if (resetOk) {
        try {
          this.hooks.onRoomReset?.(roomId);
        } catch (error) {
          this.log(`房间 ${roomId} 重置后钩子异常`, error);
        }
      }
    } catch (error) {
      this.log(`房间 ${roomId} 结算流程异常`, error);
    } finally {
      // 即使场地恢复失败也结束旧对局,允许管理员用 /tmp ap 恢复房间。
      this.ready.set(roomId, resetOk && playersReturned);
      this.states.set(roomId, { phase: "idle" });
      if (!playersReturned) {
        this.log(`房间 ${roomId} 等待玩家完成回城后可用 /bearcade:tmp ap 恢复就绪`);
      } else if (!resetOk) {
        this.log(
          `房间 ${roomId} 场地未就绪,请执行 /bearcade:tmp ap ${this.config.gameId} 修复`,
        );
      }
      this.sendRoomStatus();
    }
  }

  private tickGames(): void {
    for (let roomId = 1; roomId <= this.config.roomCount; roomId++) {
      try {
        if (!this.isRoomReady(roomId)) continue;
        const state = this.getState(roomId);
        const count = this.roomPlayers(roomId).length;
        const min = this.config.minPlayers ?? 2;
        if (state.phase === "idle" && count >= min) {
          this.startPending(roomId);
        } else if (state.phase === "pending" && count < min) {
          state.phase = "idle";
          state.pendingDeadlineTick = undefined;
          this.announce(roomId, "§7等待玩家就位…");
        } else if (state.phase === "pending") {
          const fullDelay = this.config.startFullShortenTicks ?? 100;
          if (
            !this.partyMode &&
            count >= this.config.maxPlayers &&
            (state.pendingDeadlineTick ?? system.currentTick) -
              system.currentTick >
              fullDelay
          ) {
            state.pendingDeadlineTick = system.currentTick + fullDelay;
            this.announce(
              roomId,
              `§e已满员,${Math.round(fullDelay / 20)} 秒后开始`,
            );
          }
          if (
            state.pendingDeadlineTick !== undefined &&
            system.currentTick >= state.pendingDeadlineTick
          ) {
            this.startGame(roomId);
          }
        } else if (
          state.phase === "running" &&
          count < min &&
          (this.config.endGameWhenBelowMin ?? true)
        ) {
          this.endGame(roomId, "玩家离开");
        }

        if (
          (state.phase === "idle" && count > 0) ||
          state.phase === "pending"
        ) {
          this.updatePendingActionbars(roomId, state, count);
        }
      } catch (error) {
        this.log(`房间 ${roomId} 状态机异常`, error);
      }
    }
  }

  private updatePendingActionbars(
    roomId: number,
    state: RoomState,
    count: number,
  ): void {
    const total = this.config.maxPlayers;
    for (const player of this.roomPlayers(roomId)) {
      if (state.phase === "pending" && state.pendingDeadlineTick !== undefined) {
        const remain = Math.max(
          0,
          Math.ceil(
            (state.pendingDeadlineTick - system.currentTick) / 20,
          ),
        );
        player.onScreenDisplay.setActionBar(
          `§e目前人数 ${count}/${total} | 开局倒计时 ${remain} 秒`,
        );
      } else {
        player.onScreenDisplay.setActionBar(
          `§e目前人数 ${count}/${total} | 等待更多玩家`,
        );
      }
    }
  }

  private effectiveStartDelay(): number {
    if (this.partyMode) {
      return this.config.partyStartDelayTicks ?? 60 * 20;
    }
    if (this.debugEnabled) {
      return this.config.debugStartDelayTicks ?? 10 * 20;
    }
    return this.config.startDelayTicks ?? 60 * 20;
  }

  setPartyMode(enabled: boolean): void {
    if (this.partyMode === enabled) return;
    this.partyMode = enabled;
    const delay = this.effectiveStartDelay();
    for (const state of this.states.values()) {
      if (state.phase === "pending") {
        state.pendingDeadlineTick = system.currentTick + delay;
      }
    }
    this.log(
      `派对模式${enabled ? "开启" : "关闭"},开局倒计时 ${Math.round(delay / 20)} 秒`,
    );
  }

  forceStopInDimension(dimensionId: string): boolean {
    const roomId = this.roomIdFromDimension(dimensionId);
    if (!roomId) return false;
    const state = this.getState(roomId);
    if (state.phase !== "running" && state.phase !== "pending") return false;
    system.run(() => this.endGame(roomId, "强制中断"));
    return true;
  }

  /** 配置变更后重新向 Core 注册(更新 prepSpawn 等运行时字段) */
  resendRegister(): void {
    this.sendGameRegister();
  }

  /** 从模板重新复制场地到指定房间(每回合重置用) */
  async resetRoom(roomId: number): Promise<void> {
    await this.resetRoomsFromTemplate([roomId]);
  }

  // ================= Core 上报 =================

  getReportStatus(
    roomId: number,
  ): "idle" | "running" | "initializing" {
    if (!this.isRoomReady(roomId)) return "initializing";
    const phase = this.getState(roomId).phase;
    // 准备倒计时(pending)仍视为空闲,允许其他玩家继续加入
    if (phase === "running") return "running";
    if (phase === "resetting") return "initializing";
    return "idle";
  }

  private sendGameRegister(): void {
    try {
      system.sendScriptEvent(
        this.config.ipcChannel ?? "bearcade:ipc",
        JSON.stringify({
          op: "game.register",
          packId: this.config.packId,
          payload: {
            game: this.config.gameId,
            displayName: this.config.displayName,
            roomCount: this.config.roomCount,
            maxPlayers: this.config.maxPlayers,
            minPlayers: this.config.minPlayers ?? 2,
            partyAvailable: this.config.partyAvailable ?? false,
            prepSpawn: this.config.prepSpawn,
          },
        }),
      );
      this.log("已向 Core 注册游戏信息");
    } catch (error) {
      this.log("注册消息发送失败", error);
    }
  }

  private sendRoomStatus(): void {
    try {
      const rooms: { id: number; players: number; status: string }[] = [];
      for (let roomId = 1; roomId <= this.config.roomCount; roomId++) {
        rooms.push({
          id: roomId,
          players: this.roomPlayers(roomId).length,
          status: this.getReportStatus(roomId),
        });
      }
      system.sendScriptEvent(
        this.config.ipcChannel ?? "bearcade:ipc",
        JSON.stringify({
          op: "room.status",
          packId: this.config.packId,
          payload: { game: this.config.gameId, rooms },
        }),
      );
    } catch (error) {
      this.log("状态上报失败", error);
    }
  }

  // ================= 生命周期入口 =================

  initWorld(): void {
    if (this.started) return;
    this.started = true;
    this.loadPersistedTemplateBounds();
    this.loadDebugState();
    this.sendGameRegister();
    void this.initRooms();
    system.runInterval(
      () => this.tickGames(),
      this.config.gameTickInterval ?? 10,
    );
    system.runInterval(
      () => this.sendRoomStatus(),
      this.config.heartbeatInterval ?? 100,
    );
  }

  initEvents(): void {
    // Core 指令路由(game.tp / game.apply / game.quit)
    system.afterEvents.scriptEventReceive.subscribe((event) => {
      this.handleIpc(event);
    });

    // 房间维度内禁止破坏方块
    world.beforeEvents.playerBreakBlock.subscribe((event) => {
      const roomId = this.roomIdFromDimension(event.block.dimension.id);
      if (roomId === undefined) return;
      if (this.hooks.canBreak?.(event, roomId) ?? false) return;
      event.cancel = true;
    });
    // 放置方块:由玩法钩子决定是否放行,默认全部取消
    world.beforeEvents.playerPlaceBlock.subscribe((event) => {
      const roomId = this.roomIdFromDimension(event.block.dimension.id);
      if (roomId === undefined) return;
      if (this.hooks.canPlace?.(event, roomId) ?? false) return;
      event.cancel = true;
    });
  }
}
