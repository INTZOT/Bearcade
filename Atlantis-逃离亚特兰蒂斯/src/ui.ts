// ============================================================
// 逃离亚特兰蒂斯:点击式交互层
// ------------------------------------------------------------
// 设计(需求方最终交互规格):
//   - 玩家在大厅房间内自由走动(跳跃已恢复),不坐席/不锁相机;操作靠"点击实体/方块"完成;
//   - 右键望远镜(bearcade:atlantis_action)= 切换全局俯瞰视角(锁移动,仅供观察);
//     潜行 + 右键望远镜 = 上下文动作(保留,作为"下一步"物品的备用入口);
//   - 右键「下一步 / 跳过」物品(bearcade:atlantis_step)= 跳过当前行动阶段
//     (出牌→移动→沉没→生物→结束回合),HUD/提示优先引导这个物品;
//   - 准备阶段放人:手持物品栏里对应分值的「小人」右键陆地格;
//     放船:手持物品栏里的「小船」右键合法海格;
//   - 出牌:右键手牌物品持牌,再按提示点目标单位 → 点目标格;
//   - 唯一的表单是"防御牌响应窗口"(openDefenseForm),其余流程不再用菜单。
// ============================================================
import { system, type Player } from "@minecraft/server";
import { ActionFormData, MessageFormData } from "@minecraft/server-ui";
import { cellById, landCells } from "./board";
import { hudMessage, setHudTitle } from "../../shared/minigame-core/scoreboardHud";
import {
  ACTION_ITEM_ID,
  HOTBAR_ACTION_SLOT,
  HOTBAR_STEP_SLOT,
  STEP_ITEM_ID,
  actionBar,
  applySaturation,
  applyTableCamera,
  clearPlayerCamera,
  clearSetupBoatItems,
  clearSetupTokenItems,
  consumeBoatItem,
  consumeTileItem,
  consumeTokenItem,
  findBoatIdByEntity,
  findCreatureIdByEntity,
  findTokenIdByEntity,
  getRoom,
  giveLockedItem,
  giveTileItem,
  heldBoatItem,
  heldTokenValue,
  paintSunkCell,
  roomAnnounce,
  roomDimension,
  setMovementLocked,
  spawnAbsolute,
  syncEntities,
  syncSetupBoatItems,
  syncSetupTokenItems,
  tokenCellId,
  type RoomSelection,
  type RuntimeRoom,
} from "./room";
import {
  advanceSetup,
  applyBoatMove,
  applyCreatureMove,
  applyTokenMove,
  beginTurn,
  boatById,
  boatMoveOptions,
  boatPlacementCells,
  boatTokensFrontToBack,
  canControlBoat,
  creatureMoveTargets,
  creatureName,
  creatureSpeed,
  currentSeat,
  dragonAt,
  emptySeaCellsForCreature,
  endTurn,
  placeBoat,
  placeToken,
  resolvePendingDefense,
  rollCreatureDie,
  roundNumber,
  seaCellsWithin,
  setupCurrentSeat,
  sharkAt,
  sinkCandidates,
  sinkTile,
  skipStep,
  stackingAllowed,
  tokenById,
  tokenMoveOptions,
  tokenPlacementCells,
  unplacedTokensOf,
  type BoatState,
  type CreatureKind,
  type HandTile,
  type Session,
  type TokenMoveOption,
  type TokenState,
} from "./session";
import {
  ATLANTIS_CONFIG_DEFAULTS,
  TILE_INFO,
  TILE_ITEM,
  type AtlantisConfig,
} from "./rules-config";

// ------------------------------------------------------------
// 外部回调(由 game.ts 注入,避免循环依赖)
// ------------------------------------------------------------

export interface UiCallbacks {
  getConfig(): AtlantisConfig;
  requestEndGame(roomId: number, reason: string, message: string): void;
}

let callbacks: UiCallbacks | undefined;

export function configureUi(cb: UiCallbacks): void {
  callbacks = cb;
}

function cfg(): AtlantisConfig {
  return callbacks?.getConfig() ?? ATLANTIS_CONFIG_DEFAULTS;
}

// ------------------------------------------------------------
// 手牌物品 → 手牌类型
// ------------------------------------------------------------

const HAND_ITEMS: Record<string, HandTile> = (() => {
  const map: Record<string, HandTile> = {};
  for (const [tile, item] of Object.entries(TILE_ITEM)) {
    if (!item) continue;
    if (tile === "dolphin" || tile === "wind" || tile.startsWith("move")) {
      map[item] = tile as HandTile;
    }
  }
  return map;
})();

export function handTileFromItemId(itemId: string): HandTile | undefined {
  return HAND_ITEMS[itemId];
}

// ------------------------------------------------------------
// 基础工具
// ------------------------------------------------------------

function findRoom(player: Player): RuntimeRoom | undefined {
  try {
    const match = /^bearcade:atlantis_(\d+)$/.exec(player.dimension.id);
    if (!match) return undefined;
    return getRoom(Number(match[1]));
  } catch {
    return undefined;
  }
}

function roomPlayers(room: RuntimeRoom): Player[] {
  try {
    return roomDimension(room.roomId).getPlayers();
  } catch {
    return [];
  }
}

function findPlayer(room: RuntimeRoom, playerId: string | undefined): Player | undefined {
  if (!playerId) return undefined;
  for (const p of roomPlayers(room)) {
    if (p.id === playerId) return p;
  }
  return undefined;
}

function seatOf(session: Session, player: Player): number | undefined {
  return session.players.find((p) => p.playerId === player.id)?.seat;
}

function send(player: Player, text: string): void {
  try {
    player.sendMessage(text);
  } catch {
    // 忽略
  }
}

function terrainName(session: Session, cellId: number): string {
  const state = session.board[cellId];
  switch (state.terrain) {
    case "beach":
      return "沙滩";
    case "forest":
      return "森林";
    case "mountain":
      return "山地";
    default:
      return state.sunken ? "已沉没" : "海面";
  }
}

function cellLabel(session: Session, cellId: number): string {
  const cell = cellById(cellId);
  const state = session.board[cellId];
  const kind =
    cell.kind === "sea" || state.sunken
      ? "海面"
      : cell.kind === "safe"
        ? "安全岛"
        : terrainName(session, cellId);
  return `第${cell.row + 1}行 第${cell.col + 1}列 · ${kind}`;
}

function countPlaced(session: Session): number {
  return session.tokens.filter((t) => t.loc.kind === "land").length;
}

/** 从数组里随机取一项(空数组返回 undefined;代理随机决策共用) */
function pickOne<T>(items: readonly T[]): T | undefined {
  if (items.length === 0) return undefined;
  return items[Math.floor(Math.random() * items.length)];
}

/** 按概率返回 true(代理的随机跳过/随机防御决策共用) */
function chance(probability: number): boolean {
  return Math.random() < probability;
}

// ------------------------------------------------------------
// HUD
// ------------------------------------------------------------

function stepLabel(session: Session): string {
  switch (session.step) {
    case "hand":
      return "出牌(右键手牌持牌→点单位→点格;右键「下一步」跳过)";
    case "move":
      return `移动(站立点按自己小人/船=选择,下蹲点按目标格=移动,剩 ${session.movesLeft} 点;右键「下一步」结束)`;
    case "sink":
      return "沉没(点合法陆地格;右键「下一步」= 随机沉一块并进入生物阶段)";
    case "creature":
      return "生物(右键「下一步」掷骰一次 → 点生物 → 每次点相邻海格移动一步;再按「下一步」=结束)";
    case "done":
      return "结束";
  }
}

function selectionSummary(
  room: RuntimeRoom,
  playerId: string,
  session: Session,
): string | undefined {
  const sel = room.selections.get(playerId);
  if (!sel) return undefined;
  switch (sel.kind) {
    case "heldTile": {
      const info = TILE_INFO[sel.tile];
      return `持牌:${info?.name ?? sel.tile}(${sel.stage === "unit" ? "点目标单位" : "点目标格"})`;
    }
    case "token": {
      const token = tokenById(session, sel.tokenId);
      return token
        ? `已选:小人 #${token.id + 1}(下蹲点按目标格=移动)`
        : "已选:小人";
    }
    case "boat":
      return `已选:小船 #${sel.boatId + 1}(下蹲点按相邻海格=移动)`;
    case "creaturePick":
      return `已掷出:${creatureName(sel.creatureKind)}(点击该生物)`;
    case "creature": {
      const creature = session.creatures.find((c) => c.id === sel.creatureId);
      return creature ? `已选:${creatureName(creature.kind)}(点目标海格)` : "已选:生物";
    }
  }
}

/** 刷新每位玩家的记分板 HUD(标题通道 -> 右侧竖排) */
export function refreshHud(room: RuntimeRoom): void {
  const session = room.session;
  const sunk = session.board.filter((cell) => cell.sunken).length;
  const setupSeat = session.phase === "setup" ? setupCurrentSeat(session) : undefined;
  const turnSeat = session.phase === "playing" && !session.ended ? currentSeat(session) : undefined;
  for (const player of roomPlayers(room)) {
    const seat = seatOf(session, player);
    if (seat === undefined) continue;
    const me = session.players[seat];
    const lines: { text: string }[] = [
      { text: "§b逃离亚特兰蒂斯 §8v1103" },
      { text: "\n" },
    ];
    if (setupSeat !== undefined) {
      lines.push({ text: `§e准备阶段 · 当前 ${session.players[setupSeat]?.name ?? "-"}` });
      lines.push({ text: "\n" });
      lines.push({
        text:
          session.setup.stage === "people"
            ? `§7放小人(已放 ${countPlaced(session)}/${session.tokens.length})·§e 手持小人右键陆地格`
            : `§7放小船(剩 ${session.setup.boatsLeft} 艘)·§e 手持「小船」右键合法海格`,
      });
    } else if (turnSeat !== undefined) {
      lines.push({
        text: `§e第 ${roundNumber(session)} 轮 · 当前 ${session.players[turnSeat]?.name ?? "-"}${
          turnSeat === seat ? " §a(你)" : ""
        }`,
      });
      lines.push({ text: "\n" });
      lines.push({ text: `§7步骤:${stepLabel(session)}` });
      lines.push({ text: "\n" });
      lines.push({
        text: `§7手牌 ${me.hand.length}+${me.defense.length} · 已救 ${me.rescuedTokens.length} 人 · 沉没 ${sunk}/40`,
      });
      lines.push({ text: `§7「下一步」物品(第 8 格)右键 = 跳过当前步骤` });
    } else {
      lines.push({ text: "§7本局已结束,等待返回大厅…" });
    }
    const sel = selectionSummary(room, player.id, session);
    if (sel && session.phase !== "ended") {
      lines.push({ text: "\n" });
      lines.push({ text: `§a${sel}` });
    }
    try {
      setHudTitle(player, hudMessage(lines), 60);
    } catch {
      // 忽略单玩家 HUD 失败
    }
  }
}

// ------------------------------------------------------------
// 玩家出生(自由走动)
// ------------------------------------------------------------

/** 开局:不再坐席/锁相机;把玩家放到准备平台南侧自由走动,发望远镜 */
export function positionPlayersForMatch(room: RuntimeRoom): void {
  const session = room.session;
  room.selections.clear();
  room.globalView.clear();
  room.creatureRoll = undefined;
  for (const player of roomPlayers(room)) {
    const seat = seatOf(session, player);
    if (seat === undefined) continue;
    const pos = spawnAbsolute(seat);
    try {
      player.teleport(pos, { checkForBlocks: false, rotation: { x: 0, y: 180 } });
    } catch (error) {
      console.warn("[Bearcade atlantis] 玩家传送到准备平台失败", error);
    }
    clearPlayerCamera(player);
    // 移动/跳跃都解锁(自由走动);掉出场地由 tickRooms 的虚空救援兜底
    setMovementLocked(player, false);
    // API 无 setFoodLevel:开局用 saturation 把饱食度补满(cleanup 时清除)
    applySaturation(player);
    try {
      // 「下一步」(第 8 格) + 望远镜(第 9 格),均为锁定物品
      giveLockedItem(player, STEP_ITEM_ID, HOTBAR_STEP_SLOT);
      giveLockedItem(player, ACTION_ITEM_ID, HOTBAR_ACTION_SLOT);
      player.selectedSlotIndex = 0;
    } catch {
      // 忽略
    }
    actionBar(
      player,
      "§a自由走动(跳跃已恢复):走近棋盘后右键棋子/陆地格;潜行+右键物品=只使用物品;右键「下一步」=推进/掷骰;望远镜=全局视角",
    );
  }
}

// ------------------------------------------------------------
// 防御牌响应窗口(唯一保留的表单)
// ------------------------------------------------------------

/** 是否有防御窗口尚未结算 */
function defenseBusy(room: RuntimeRoom): boolean {
  const pending = room.session.pendingDefense;
  return !!pending && !pending.resolved;
}

export function openDefenseForm(
  room: RuntimeRoom,
  pending: NonNullable<Session["pendingDefense"]>,
): void {
  const session = room.session;
  session.pendingDefense = pending;
  const info = TILE_INFO[pending.tile] ?? { name: "防御牌", desc: "" };
  const player = findPlayer(room, session.players[pending.seat].playerId);
  if (!player) {
    // 防守方离线:由随机代理决定用不用防御牌(50%),保证牌消耗与伤害结算走同一路径
    const accept = chance(0.5);
    roomAnnounce(
      room,
      `§7[代理] ${session.players[pending.seat].name} 离线,随机${accept ? "使用" : "放弃"}【${info.name}】`,
    );
    resolveDefense(room, accept);
    return;
  }
  const form = new MessageFormData()
    .title(`【${info.name}】响应窗口`)
    .body(
      `${session.players[currentSeat(session)]?.name ?? "对手"} 的生物行动会伤害你的小人/船。\n\n` +
        `${info.desc}\n\n是否使用【${info.name}】?(${cfg().defenseSeconds} 秒内不响应视为放弃)`,
    )
    .button1("使用防御牌")
    .button2("放弃");
  form
    .show(player)
    .then((res) => {
      resolveDefense(room, res.selection === 0);
    })
    .catch(() => resolveDefense(room, false));
}

function resolveDefense(room: RuntimeRoom, accept: boolean): void {
  const session = room.session;
  const pending = session.pendingDefense;
  // 已超时/已结算的迟到响应:直接忽略,避免重复结算与二次弹窗
  if (!pending || pending.resolved) return;
  const result = resolvePendingDefense(session, accept, pending);
  if (result.used) {
    const defender = findPlayer(room, session.players[pending.seat]?.playerId);
    if (defender) consumeTileItem(defender, pending.tile);
  }
  roomAnnounce(room, `§7${result.message}`);
  syncEntities(room);
  refreshHud(room);
  continueDefenseQueue(room);
}

function continueDefenseQueue(room: RuntimeRoom): void {
  const queue = room.session.pendingDefenseQueue;
  if (queue && queue.length > 0) {
    const next = queue.shift();
    if (next) {
      openDefenseForm(room, next);
      return;
    }
  }
  room.session.pendingDefenseQueue = undefined;
  continueAfterDefense(room);
}

/** 防御窗口超时(game.ts 定时器调用) */
export function handleDefenseTimeout(room: RuntimeRoom): void {
  const pending = room.session.pendingDefense;
  if (!pending || pending.resolved) return;
  const defender = findPlayer(room, room.session.players[pending.seat]?.playerId);
  if (!defender) {
    // 防守方在窗口期间掉线:随机接受/放弃,走与手动响应相同的结算路径
    const accept = chance(0.5);
    const name = room.session.players[pending.seat]?.name ?? "防守方";
    roomAnnounce(
      room,
      `§7[代理] ${name} 离线,随机${accept ? "使用防御牌" : "放弃防御牌"}`,
    );
    resolveDefense(room, accept);
    return;
  }
  roomAnnounce(room, "§7防御窗口超时,自动放弃");
  resolveDefense(room, false);
}

function startDefense(
  room: RuntimeRoom,
  pending: NonNullable<Session["pendingDefense"]>,
  queue: Session["pendingDefenseQueue"],
  after: "endTurn" | "hand",
): void {
  room.session.pendingDefenseQueue = queue;
  room.pendingAfterDefense = after;
  openDefenseForm(room, pending);
}

function continueAfterDefense(room: RuntimeRoom): void {
  const session = room.session;
  const after = room.pendingAfterDefense ?? "hand";
  room.pendingAfterDefense = undefined;
  if (session.ended) return;
  if (after === "endTurn") {
    endCurrentTurn(room);
    return;
  }
  refreshHud(room);
  const player = findPlayer(room, session.players[currentSeat(session)]?.playerId);
  if (player) {
    actionBar(player, "§a防御结算完毕,继续出牌阶段(可继续打牌,或右键「下一步」进入移动)");
  }
}

// ------------------------------------------------------------
// 全局视角 / 望远镜
// ------------------------------------------------------------

/** 右键望远镜:sneaking ? 上下文动作 : 切换全局视角 */
export function handleActionItemUse(player: Player, sneaking: boolean): void {
  const room = findRoom(player);
  if (!room) return;
  if (defenseBusy(room)) {
    actionBar(player, "§7正在等待防御牌响应,稍候…");
    return;
  }
  const session = room.session;
  if (session.phase === "ended" || session.ended) {
    send(player, "§7本局已结束,等待返回大厅…");
    return;
  }
  if (room.globalView.has(player.id)) {
    exitGlobalView(room, player, "§7已退出全局视角,可自由走动并点击交互");
    return;
  }
  if (sneaking) {
    contextAction(room, player);
    return;
  }
  enterGlobalView(room, player);
}

function enterGlobalView(room: RuntimeRoom, player: Player): void {
  applyTableCamera(player, cfg());
  setMovementLocked(player, true);
  room.globalView.add(player.id);
  refreshHud(room);
  actionBar(player, "§b全局视角仅供观察:退出视角并走到棋盘旁才能操作(再右键望远镜退出)");
}

function exitGlobalView(room: RuntimeRoom, player: Player, message: string): void {
  clearPlayerCamera(player);
  // 恢复移动 + 跳跃(进视角时两者一起锁,退出时一起解锁)
  setMovementLocked(player, false);
  room.globalView.delete(player.id);
  refreshHud(room);
  actionBar(player, message);
}

/** 取消当前选中/持牌;本来没有选中返回 false */
function cancelSelection(
  room: RuntimeRoom,
  player: Player,
  text = "§7已取消选中/持牌",
): boolean {
  if (!room.selections.has(player.id)) return false;
  room.selections.delete(player.id);
  refreshHud(room);
  actionBar(player, text);
  return true;
}

/**
 * 推进当前步骤(「下一步」物品与望远镜潜行+右键共用):
 * hand → move → sink → creature → 结束回合。
 * - 沉没阶段:先随机沉一块合法陆地(与手动沉没同一结算路径),没有候选才跳过;
 * - 生物阶段:未掷骰 = 掷骰(每回合只能掷一次),已掷骰 = 结束生物行动并结束回合;
 *   掷出生物后每点一次相邻海格走一步(一步一结算),可少走或直接跳过。
 */
function advanceStep(room: RuntimeRoom, player: Player, seat: number): void {
  const session = room.session;
  switch (session.step) {
    case "hand":
      skipStep(session);
      refreshHud(room);
      actionBar(
        player,
        "§a跳过出牌 → 移动阶段:站立点按自己的小人/船选择,再§e下蹲点按目标格移动",
      );
      break;
    case "move":
      skipStep(session);
      refreshHud(room);
      actionBar(
        player,
        "§a结束移动 → 沉没阶段:点击一块合法陆地格沉没(右键「下一步」= 随机沉一块)",
      );
      break;
    case "sink": {
      const cell = pickOne(sinkCandidates(session));
      if (cell && performSinkForSeat(room, seat, cell.id, "§7[下一步] ")) return;
      skipStep(session);
      room.creatureRoll = undefined;
      refreshHud(room);
      actionBar(player, "§7没有可沉没的陆地 → 生物阶段:右键「下一步」掷生物骰");
      break;
    }
    case "creature": {
      if (!room.creatureRoll || room.creatureRoll.seat !== seat) {
        // 「下一步」= 掷骰(生物骰每回合只能掷一次)
        rollCreature(room, player);
        return;
      }
      roomAnnounce(
        room,
        `§7${session.players[seat].name} 结束了生物行动(剩余步数作废)`,
      );
      room.creatureStepsLeft = 0;
      room.creatureActiveId = undefined;
      endCurrentTurn(room);
      break;
    }
    default:
      actionBar(player, "§7本回合已结束");
  }
}

/** 右键「下一步 / 跳过」物品:取消选中 → 推进到本回合下一步 */
export function handleStepItemUse(player: Player): void {
  const room = findRoom(player);
  if (!room) return;
  if (defenseBusy(room)) {
    actionBar(player, "§7正在等待防御牌响应,稍候…");
    return;
  }
  const session = room.session;
  const seat = seatOf(session, player);
  if (seat === undefined) return;
  // 生物阶段已选中生物时,一次「下一步」= 结束这只生物的剩余步数(不再需要先取消选中)
  if (
    session.phase === "playing" &&
    !session.ended &&
    seat === currentSeat(session) &&
    session.step === "creature" &&
    room.creatureRoll?.seat === seat &&
    room.selections.get(player.id)?.kind === "creature"
  ) {
    room.selections.delete(player.id);
    advanceStep(room, player, seat);
    return;
  }
  if (cancelSelection(room, player, "§7已取消选中/持牌,再按一次「下一步」继续")) return;
  if (session.phase === "ended" || session.ended) {
    send(player, "§7本局已结束,等待返回大厅…");
    return;
  }
  if (session.phase === "setup") {
    actionBar(
      player,
      session.setup.stage === "people"
        ? "§7准备阶段无需跳过:手持对应分值的小人,右键陆地格放置"
        : "§7准备阶段无需跳过:手持物品栏里的「小船」,右键合法海格放置",
    );
    return;
  }
  if (session.phase !== "playing") return;
  if (seat !== currentSeat(session)) {
    actionBar(player, "§7现在不是你的回合");
    return;
  }
  advanceStep(room, player, seat);
}

/** 潜行+右键望远镜的上下文动作(保留):取消选中 → 跳过步骤 → 掷骰/放弃生物移动 */
function contextAction(room: RuntimeRoom, player: Player): void {
  const session = room.session;
  const seat = seatOf(session, player);
  if (seat === undefined) return;
  if (cancelSelection(room, player)) return;
  if (session.phase === "setup") {
    actionBar(
      player,
      session.setup.stage === "people"
        ? "§7准备阶段无需跳过:手持对应分值的小人,右键陆地格放置"
        : "§7准备阶段无需跳过:手持「小船」右键合法海格放置",
    );
    return;
  }
  if (session.phase !== "playing" || session.ended) return;
  if (seat !== currentSeat(session)) {
    actionBar(player, "§7现在不是你的回合");
    return;
  }
  advanceStep(room, player, seat);
}

// ------------------------------------------------------------
// 准备阶段(物品栏手持小人放人 / 手持「小船」放船)
// ------------------------------------------------------------

export function beginSetupPhase(room: RuntimeRoom): void {
  const session = room.session;
  if (session.phase !== "setup") return;
  room.setupTick = system.currentTick;
  roomAnnounce(
    room,
    "§6§l逃离亚特兰蒂斯§r — §e先轮流放置自己的小人(物品栏手持摆放),再轮流放置小船(手持「小船」右键海格)§r",
  );
  // 按 session 里各自未放置小人的分值分布,把对应数量的「分值小人」发到物品栏
  for (const player of roomPlayers(room)) {
    const seat = seatOf(session, player);
    if (seat === undefined) continue;
    syncSetupTokenItems(player, session, seat);
  }
  setupProgress(room);
}

function announceSetup(room: RuntimeRoom, seat: number): void {
  const session = room.session;
  const name = session.players[seat]?.name ?? "?";
  const stageText = session.setup.stage === "people" ? "放置小人" : "放置小船";
  for (const player of roomPlayers(room)) {
    if (seatOf(session, player) === seat) {
      actionBar(
        player,
        session.setup.stage === "people"
          ? "§a轮到你:手持物品栏里的小人,右键棋盘陆地格放置(物品名上的分值 = 小人分值)"
          : "§a轮到你:手持物品栏里的「小船」,右键合法海格放置(邻接未沉没陆地且无船)",
      );
    } else {
      actionBar(player, `§7等待 §e${name}§7 ${stageText}…`);
    }
  }
}

/** 准备阶段推进:同步实体/HUD,离线玩家自动代放,准备完成则开局 */
export function setupProgress(room: RuntimeRoom): void {
  const session = room.session;
  // 放人阶段结束(进入放船/开局):清掉物品栏里可能残留的分值小人物品,
  // 避免玩家手持旧 token 点方块时被"只在放人环节使用"拦截放船/回合操作。
  if (session.phase === "setup" && session.setup.stage !== "people") {
    for (const player of roomPlayers(room)) clearSetupTokenItems(player);
  }
  for (let guard = 0; guard < 80; guard++) {
    if (session.phase !== "setup") return;
    room.setupTick = system.currentTick;
    syncEntities(room);
    refreshHud(room);
    if (session.setup.stage === "done") {
      startPlayingPhase(room);
      return;
    }
    // 放船阶段:先按"每个玩家还该放几条船"把「小船」物品发到物品栏(幂等,多退少补)
    if (session.setup.stage === "boats") {
      for (const p of roomPlayers(room)) {
        const pSeat = seatOf(session, p);
        if (pSeat === undefined) continue;
        syncSetupBoatItems(p, session, pSeat);
      }
    }
    const seat = setupCurrentSeat(session);
    const player = findPlayer(room, session.players[seat]?.playerId);
    if (!player) {
      autoSetupStepOnce(room);
      continue;
    }
    // 进入放人阶段 / 中途重连:按 session 补足该玩家的分值小人物品(幂等)
    if (session.setup.stage === "people") syncSetupTokenItems(player, session, seat);
    // 轮到自己放船时再核对一次(背包满时腾出空间后自动补发)
    if (session.setup.stage === "boats") syncSetupBoatItems(player, session, seat);
    announceSetup(room, seat);
    return;
  }
}

/** 离线/挂机自动代放一次,并继续推进 */
export function autoSetupStep(room: RuntimeRoom): void {
  if (room.session.phase !== "setup") return;
  autoSetupStepOnce(room);
  setupProgress(room);
}

function autoSetupStepOnce(room: RuntimeRoom): void {
  const session = room.session;
  const seat = setupCurrentSeat(session);
  if (session.setup.stage === "people") {
    const unplaced = unplacedTokensOf(session, seat);
    if (unplaced.length > 0) {
      // 随机选该玩家一个未放置小人,放到随机合法格
      const token = pickOne(unplaced) ?? unplaced[0];
      const cells = tokenPlacementCells(session, token.id);
      let targetId: number | undefined;
      if (cells.length > 0) {
        targetId = pickOne(cells)?.id;
      } else {
        const all = landCells().filter((c) => !session.board[c.id].sunken);
        targetId = pickOne(all)?.id;
      }
      if (targetId !== undefined) {
        placeToken(session, token.id, targetId);
        // 尽力扣掉对应分值物品;离线玩家没有实体物品,回归时按 session 补发
        const player = findPlayer(room, session.players[seat]?.playerId);
        if (player) consumeTokenItem(player, token.value);
      }
    }
  } else if (session.setup.stage === "boats" && session.setup.boatsLeft > 0) {
    const cell = pickOne(boatPlacementCells(session));
    const player = findPlayer(room, session.players[seat]?.playerId);
    if (cell) {
      placeBoat(session, seat, cell.id);
      // 代放也扣对应物品(离线玩家没有实体物品,回归时按 session 补发)
      if (player) consumeBoatItem(player);
    } else {
      session.setup.boatsLeft -= 1;
    }
  }
  advanceSetup(session, seat);
}

function handleSetupBlock(
  room: RuntimeRoom,
  player: Player,
  seat: number,
  cellId: number,
): void {
  const session = room.session;
  if (session.setup.stage === "people") {
    if (seat !== setupCurrentSeat(session)) {
      actionBar(player, "§7现在不是你的放置回合,等待其他玩家放小人…");
      return;
    }
    // 物品栏里的分值小人就是"选中态":手持哪个分值,就放哪个分值的小人
    const value = heldTokenValue(player);
    if (value === undefined) {
      actionBar(player, "§7放小人:先选中物品栏里对应分值的「小人」,再右键棋盘陆地格");
      return;
    }
    const token = unplacedTokensOf(session, seat).find((t) => t.value === value);
    if (!token) {
      actionBar(player, `§c你手上分值 ${value} 的小人已经放完了,换一个分值继续`);
      return;
    }
    const cell = cellById(cellId);
    const allowed = stackingAllowed(session)
      ? cell.kind === "land" && !session.board[cellId].sunken
      : tokenPlacementCells(session, token.id).some((c) => c.id === cellId);
    if (!allowed) {
      actionBar(
        player,
        cell.kind === "safe"
          ? "§c安全岛不能放置小人:请点一块未沉没的陆地格"
          : stackingAllowed(session)
            ? "§c该格不能放置小人:请点一块未沉没的陆地格"
            : "§c该格不能放置小人:该格已有小人(≤4 人不可同格)",
      );
      return;
    }
    placeToken(session, token.id, cellId);
    consumeTokenItem(player, value);
    advanceSetup(session, seat);
    // 分值只让本人看到(其他人只看到"放好了一个小人")。
    // actionbar 会被紧接着的 setupProgress 换成"等待下一位",所以同时发一条仅本人可见的聊天。
    actionBar(player, `§a放置了分值 ${value} 的小人`);
    send(player, `§a你放置了分值 ${value} 的小人(其他人看不到分值)`);
    roomAnnounce(room, `§7${session.players[seat]?.name ?? "?"} 放好了一个小人`);
    setupProgress(room);
    return;
  }
  if (session.setup.stage === "boats") {
    if (seat !== setupCurrentSeat(session)) {
      actionBar(player, "§7现在不是你的放船回合");
      return;
    }
    if (session.setup.boatsLeft <= 0) {
      // 船已放完(理论上应已开局):兜底置为 done 并推进,避免停在放船阶段
      session.setup.stage = "done";
      setupProgress(room);
      return;
    }
    // 放船的唯一入口:手持「小船」物品(准备阶段已按船数分配好)
    if (!heldBoatItem(player)) {
      actionBar(player, "§7放船:先选中物品栏里的「小船」(已按人数发到你手里),再右键合法海格");
      return;
    }
    if (!boatPlacementCells(session).some((c) => c.id === cellId)) {
      actionBar(player, "§c该海格不能放船(需邻接未沉没陆地且该格没有船)");
      return;
    }
    placeBoat(session, seat, cellId);
    consumeBoatItem(player);
    advanceSetup(session, seat);
    roomAnnounce(room, `§7${session.players[seat]?.name ?? "?"} 放好了一条小船`);
    setupProgress(room);
    return;
  }
  actionBar(player, "§7准备阶段已结束");
}

/** 准备阶段结束,进入正式回合 */
function startPlayingPhase(room: RuntimeRoom): void {
  const session = room.session;
  session.phase = "playing";
  session.setup.stage = "done";
  room.selections.clear();
  room.globalView.clear();
  room.creatureRoll = undefined;
  // 兜底:清掉物品栏里可能残留的分值小人 / 小船物品(全部放完后应无剩余)
  for (const player of roomPlayers(room)) {
    clearSetupTokenItems(player);
    clearSetupBoatItems(player);
  }
  roomAnnounce(room, "§6§l全部准备完毕,对局开始!§r");
  syncEntities(room);
  refreshHud(room);
  session.turnPos = 0;
  beginTurn(session, system.currentTick);
  beginTurnUi(room);
}

// ------------------------------------------------------------
// 正式回合:回合开始提示
// ------------------------------------------------------------

export function beginTurnUi(room: RuntimeRoom): void {
  const session = room.session;
  if (session.phase !== "playing" || session.ended) return;
  room.selections.clear();
  room.creatureRoll = undefined;
  room.creatureRerolls = 0;
  room.creatureStepsLeft = 0;
  room.creatureActiveId = undefined;
  syncEntities(room);
  // 手上没有手牌 → 出牌阶段自动跳过
  autoSkipEmptyHandStep(room);
  refreshHud(room);
  const seat = currentSeat(session);
  const name = session.players[seat]?.name ?? "?";
  const player = findPlayer(room, session.players[seat]?.playerId);
  for (const p of roomPlayers(room)) {
    if (player && p.id === player.id) {
      actionBar(
        p,
        session.step === "move"
          ? "§a你的回合:没有手牌,已自动跳过出牌 → 移动阶段(站立点按选择,下蹲点按目标格移动)"
          : "§a你的回合(出牌):右键手牌物品持牌 → 按提示点目标单位/格;右键「下一步」跳过出牌",
      );
    } else {
      actionBar(p, `§7等待 §e${name}§7 行动…`);
    }
  }
}

/** 出牌阶段但当前玩家没有手牌:自动跳到移动阶段(返回是否发生了自动跳过) */
export function autoSkipEmptyHandStep(room: RuntimeRoom): boolean {
  const session = room.session;
  if (session.phase !== "playing" || session.ended) return false;
  if (session.step !== "hand") return false;
  const seat = currentSeat(session);
  const me = session.players[seat];
  if (!me || me.hand.length > 0) return false;
  skipStep(session);
  room.selections.clear();
  room.creatureRoll = undefined;
  refreshHud(room);
  const player = findPlayer(room, me.playerId);
  for (const p of roomPlayers(room)) {
    if (player && p.id === player.id) {
      actionBar(p, "§7你没有手牌,自动跳过出牌阶段 → 移动阶段");
    } else {
      actionBar(p, `§7${me.name} 没有手牌,自动跳过出牌阶段 → 移动阶段`);
    }
  }
  return true;
}

// ------------------------------------------------------------
// 手牌
// ------------------------------------------------------------

function consumeHandTile(room: RuntimeRoom, player: Player, tile: HandTile): boolean {
  const session = room.session;
  const seat = seatOf(session, player);
  if (seat === undefined) return false;
  const me = session.players[seat];
  const index = me.hand.indexOf(tile);
  if (index < 0) {
    actionBar(player, "§c这张牌不在你的手牌里(状态不同步)");
    return false;
  }
  me.hand.splice(index, 1);
  consumeTileItem(player, tile);
  return true;
}

function tileUnitHint(tile: HandTile): string {
  switch (tile) {
    case "dolphin":
      return "点击自己的落水小人(至多移动 3 个海格)";
    case "wind":
      return "点击自己的船(至多移动 3 格,不消耗行动力)";
    case "moveDragon":
      return "点击一只海龙";
    case "moveShark":
      return "点击一只鲨鱼";
    case "moveWhale":
      return "点击一只鲸鱼";
  }
}

/** 右键空气使用手牌物品 = 持牌/取消持牌 */
export function handleTileItemUse(player: Player, itemId: string): void {
  const room = findRoom(player);
  if (!room) return;
  const tile = HAND_ITEMS[itemId];
  if (!tile) return;
  const session = room.session;
  const seat = seatOf(session, player);
  if (seat === undefined) return;
  if (room.globalView.has(player.id)) {
    actionBar(player, "§7先退出全局视角再出牌");
    return;
  }
  if (session.phase !== "playing" || session.ended) {
    actionBar(player, "§7现在不能出牌");
    return;
  }
  if (session.step !== "hand") {
    actionBar(player, "§7现在不是出牌阶段(右键「下一步」可跳过出牌)");
    return;
  }
  if (seat !== currentSeat(session)) {
    actionBar(player, "§7现在不是你的回合");
    return;
  }
  const me = session.players[seat];
  if (!me.hand.includes(tile)) {
    actionBar(player, "§c这张牌不在你的手牌里(状态不同步)");
    return;
  }
  const current = room.selections.get(player.id);
  if (current?.kind === "heldTile" && current.tile === tile) {
    room.selections.delete(player.id);
    refreshHud(room);
    actionBar(player, "§7已取消持牌(牌未消耗)");
    return;
  }
  room.selections.set(player.id, { kind: "heldTile", tile, stage: "unit" });
  refreshHud(room);
  actionBar(player, `§a已持牌:${TILE_INFO[tile]?.name ?? tile} — ${tileUnitHint(tile)}`);
}

function handleHandEntity(
  room: RuntimeRoom,
  player: Player,
  seat: number,
  tokenId: number | undefined,
  boatId: number | undefined,
  creatureId: number | undefined,
): void {
  const session = room.session;
  const selection = room.selections.get(player.id);
  if (selection?.kind !== "heldTile") {
    actionBar(player, "§7出牌阶段:先右键手牌物品选中/持牌");
    return;
  }
  if (selection.stage !== "unit") {
    actionBar(player, "§7已选好目标,请点击目标格");
    return;
  }
  const tile = selection.tile;
  if (tile === "dolphin") {
    if (tokenId === undefined) {
      actionBar(player, "§7海豚牌:请点击自己的落水小人");
      return;
    }
    const token = tokenById(session, tokenId);
    if (!token || token.owner !== seat || token.loc.kind !== "sea") {
      actionBar(player, "§c海豚牌只能选自己的落水小人");
      return;
    }
    const targets = seaCellsWithin(session, token.loc.cellId, 3);
    room.selections.set(player.id, {
      kind: "heldTile",
      tile,
      stage: "cell",
      unitId: tokenId,
      targets,
    });
    refreshHud(room);
    actionBar(
      player,
      "§a海豚:点击目标海格 — 让这名落水者移动至多 3 个海格(可少走,鲨鱼/海龙格会吃人)",
    );
    return;
  }
  if (tile === "wind") {
    if (boatId === undefined) {
      actionBar(player, "§7顺风牌:请点击自己的船(或空船)");
      return;
    }
    const boat = boatById(session, boatId);
    if (!boat) return;
    if (!canControlBoat(session, seat, boat)) {
      actionBar(player, "§c顺风牌只能选自己控制的船(或空船)");
      return;
    }
    const targets = seaCellsWithin(session, boat.cellId, 3).filter(
      (cellId) => !session.boats.some((b) => b.id !== boatId && b.cellId === cellId),
    );
    room.selections.set(player.id, {
      kind: "heldTile",
      tile,
      stage: "cell",
      unitId: boatId,
      targets,
    });
    refreshHud(room);
    actionBar(
      player,
      "§a顺风:点击目标海格 — 让这条船移动至多 3 格(不消耗行动力)",
    );
    return;
  }
  const want: CreatureKind =
    tile === "moveDragon" ? "dragon" : tile === "moveShark" ? "shark" : "whale";
  if (creatureId === undefined) {
    actionBar(player, `§7驱策牌:请点击一只${creatureName(want)}`);
    return;
  }
  const creature = session.creatures.find((c) => c.id === creatureId);
  if (!creature || creature.kind !== want) {
    actionBar(player, `§c请点击一只${creatureName(want)}`);
    return;
  }
  const targets = emptySeaCellsForCreature(session, want);
  room.selections.set(player.id, {
    kind: "heldTile",
    tile,
    stage: "cell",
    unitId: creatureId,
    targets,
  });
  refreshHud(room);
  actionBar(
    player,
    `§a${creatureName(want)}:点击任意空海格(可清场/开路${
      want === "whale" || want === "dragon" ? ";鲸鱼/海龙不能进入空船所在格" : ""
    })`,
  );
}

/** 持牌但还没选目标单位时,点格子 = 选中该格上的合适单位(实体点击的兜底) */
function handleHandUnitCell(
  room: RuntimeRoom,
  player: Player,
  seat: number,
  selection: Extract<RoomSelection, { kind: "heldTile" }>,
  cellId: number,
): void {
  const session = room.session;
  const tile = selection.tile;
  let tokenId: number | undefined;
  let boatId: number | undefined;
  let creatureId: number | undefined;
  if (tile === "dolphin") {
    tokenId = session.tokens.find(
      (t) => t.owner === seat && t.loc.kind === "sea" && t.loc.cellId === cellId,
    )?.id;
  } else if (tile === "wind") {
    boatId = session.boats.find(
      (b) => b.cellId === cellId && canControlBoat(session, seat, b),
    )?.id;
  } else {
    const want: CreatureKind =
      tile === "moveDragon" ? "dragon" : tile === "moveShark" ? "shark" : "whale";
    creatureId = session.creatures.find((c) => c.kind === want && c.cellId === cellId)?.id;
  }
  if (tokenId === undefined && boatId === undefined && creatureId === undefined) {
    actionBar(player, "§7该格没有这张牌可以选的单位");
    return;
  }
  handleHandEntity(room, player, seat, tokenId, boatId, creatureId);
}

function handleHeldTileCell(
  room: RuntimeRoom,
  player: Player,
  selection: Extract<RoomSelection, { kind: "heldTile" }>,
  cellId: number,
): void {
  if (selection.stage !== "cell" || selection.unitId === undefined || !selection.targets) {
    actionBar(player, "§7先按提示点目标单位,再点目标格");
    return;
  }
  const session = room.session;
  const seat = seatOf(session, player);
  if (seat === undefined || seat !== currentSeat(session) || session.step !== "hand") {
    actionBar(player, "§7现在不是你的出牌阶段");
    return;
  }
  if (!selection.targets.includes(cellId)) {
    actionBar(player, "§c该格不是这张牌的合法目标");
    return;
  }
  if (!consumeHandTile(room, player, selection.tile)) return;
  room.selections.delete(player.id);
  const tile = selection.tile;
  if (tile === "dolphin") {
    const token = tokenById(session, selection.unitId);
    if (token) {
      token.loc = { kind: "sea", cellId };
      if (sharkAt(session, cellId)) {
        token.loc = { kind: "removed" };
        roomAnnounce(room, "§c海豚把小人送进了鲨鱼嘴里!");
      } else if (dragonAt(session, cellId)) {
        token.loc = { kind: "removed" };
        roomAnnounce(room, "§c海豚把小人送进了海龙嘴里!");
      } else {
        roomAnnounce(room, "§7海豚带着小人前进!");
      }
    }
  } else if (tile === "wind") {
    const result = applyBoatMove(
      session,
      { boatId: selection.unitId, cellId, label: "" },
      { consumePoint: false, allowAnySea: true },
    );
    roomAnnounce(room, `${result.destroyed ? "§c" : "§7"}${result.message ?? "顺风:船前进了!"}`);
  } else {
    const result = applyCreatureMove(
      session,
      selection.unitId,
      cellId,
      system.currentTick,
      cfg().defenseSeconds,
      { allowAnySea: true },
    );
    syncEntities(room);
    refreshHud(room);
    if (!result.ok) {
      actionBar(player, `§c${result.message}`);
      return;
    }
    roomAnnounce(room, `§7${result.message}`);
    if (result.pendingDefense) {
      startDefense(room, result.pendingDefense, result.pendingDefenses, "hand");
      return;
    }
    syncEntities(room);
    refreshHud(room);
    actionBar(player, "§a手牌已生效;可继续打牌,或右键「下一步」进入移动阶段");
    return;
  }
  syncEntities(room);
  refreshHud(room);
  actionBar(player, "§a手牌已生效;可继续打牌,或潜行+右键望远镜 进入移动阶段");
}

// ------------------------------------------------------------
// 移动阶段
// ------------------------------------------------------------

function isCrouching(player: Player): boolean {
  try {
    return player.isSneaking;
  } catch {
    return false;
  }
}

interface MovePickOption {
  label: string;
  run: () => void;
}

function selectTokenForMove(
  room: RuntimeRoom,
  player: Player,
  token: TokenState,
  boatSeatIndex?: number,
): void {
  const session = room.session;
  if (tokenMoveOptions(session, token.id).length === 0) {
    actionBar(player, "§c这个小人现在无处可动");
    return;
  }
  room.selections.set(player.id, { kind: "token", tokenId: token.id });
  refreshHud(room);
  const seatText = boatSeatIndex !== undefined ? `(船上第 ${boatSeatIndex} 位)` : "";
  actionBar(
    player,
    `§a已选中小人${seatText} — §e下蹲(潜行)+点按目标格 = 移动§a(站起点按 = 重新选择;还剩 ${session.movesLeft} 点)`,
  );
}

function selectBoatForMove(
  room: RuntimeRoom,
  player: Player,
  boat: BoatState,
): void {
  const session = room.session;
  if (boatMoveOptions(session, boat.id).length === 0) {
    actionBar(player, "§c这条船现在无处可移动");
    return;
  }
  room.selections.set(player.id, { kind: "boat", boatId: boat.id });
  refreshHud(room);
  actionBar(
    player,
    `§a已选中小船 #${boat.id + 1} — §e下蹲(潜行)+点按相邻海格 = 移动§a(站起点按 = 重新选择;还剩 ${session.movesLeft} 点)`,
  );
}

/** 该格当前可被本人操作的移动单位(只列规则下确实可选的选项) */
function buildMovePickOptions(
  room: RuntimeRoom,
  player: Player,
  seat: number,
  cellId: number,
): MovePickOption[] {
  const session = room.session;
  const options: MovePickOption[] = [];
  const listed = new Set<number>();
  // 船+人同格:按"从前到后"列出船上第几位小人,再列整艘船
  for (const boat of session.boats.filter((b) => b.cellId === cellId)) {
    const ordered = boatTokensFrontToBack(session, boat);
    ordered.forEach((token, index) => {
      if (token.owner !== seat) return;
      if (tokenMoveOptions(session, token.id).length === 0) return;
      listed.add(token.id);
      options.push({
        label: `船上第 ${index + 1} 位小人(从前到后)`,
        run: () => selectTokenForMove(room, player, token, index + 1),
      });
    });
    if (
      canControlBoat(session, seat, boat) &&
      boatMoveOptions(session, boat.id).length > 0
    ) {
      options.push({
        label: `整艘小船 #${boat.id + 1}`,
        run: () => selectBoatForMove(room, player, boat),
      });
    }
  }
  // 同格其它自己的小人(陆地/海面/安全岛)
  const ownTokens = session.tokens
    .filter(
      (t) =>
        t.owner === seat &&
        t.loc.kind !== "boat" &&
        t.loc.kind !== "removed" &&
        t.loc.kind !== "limbo" &&
        !listed.has(t.id),
    )
    .sort((a, b) => a.id - b.id);
  for (const token of ownTokens) {
    if (tokenCellId(session, token) !== cellId) continue;
    if (tokenMoveOptions(session, token.id).length === 0) continue;
    options.push({
      label: `小人 #${token.id + 1}`,
      run: () => selectTokenForMove(room, player, token),
    });
  }
  return options;
}

/** 站立点按:选择该格可操作的单位;多个可选时弹表单防误点 */
function selectUnitAtCell(
  room: RuntimeRoom,
  player: Player,
  seat: number,
  cellId: number,
): boolean {
  const options = buildMovePickOptions(room, player, seat, cellId);
  if (options.length === 0) return false;
  if (options.length === 1) {
    options[0].run();
    return true;
  }
  const hasBoat = room.session.boats.some((b) => b.cellId === cellId);
  const form = new ActionFormData()
    .title("选择要移动的单位")
    .body(
      hasBoat
        ? "这一格同时有船和小人,请选择要操作的对象:\n§7只列出当前规则下可移动的选项"
        : "这一格有多个可选单位,请选择:\n§7只列出当前规则下可移动的选项",
    );
  for (const option of options) form.button(option.label);
  form.button("取消");
  form
    .show(player)
    .then((result) => {
      if (result.canceled || result.selection === undefined) return;
      const chosen = options[result.selection];
      if (chosen) system.run(() => chosen.run());
    })
    .catch(() => {
      // 玩家关闭表单/断线:忽略
    });
  return true;
}

function handleMoveEntity(
  room: RuntimeRoom,
  player: Player,
  seat: number,
  tokenId: number | undefined,
  boatId: number | undefined,
): void {
  const session = room.session;
  if (tokenId !== undefined) {
    const token = tokenById(session, tokenId);
    if (!token) return;
    if (token.owner !== seat) {
      actionBar(player, "§7只能移动自己的小人");
      return;
    }
    if (tokenMoveOptions(session, tokenId).length === 0) {
      actionBar(player, "§c这个小人现在无处可动");
      return;
    }
    room.selections.set(player.id, { kind: "token", tokenId });
    refreshHud(room);
    actionBar(
      player,
      `§a已选中小人 #${token.id + 1} — §e下蹲(潜行)+点按目标格 = 移动§a(还剩 ${session.movesLeft} 点)`,
    );
    return;
  }
  if (boatId !== undefined) {
    const boat = boatById(session, boatId);
    if (!boat) return;
    if (!canControlBoat(session, seat, boat)) {
      actionBar(player, "§7这条船不归你控制(载人时由人数最多者控制)");
      return;
    }
    if (boatMoveOptions(session, boat.id).length === 0) {
      actionBar(player, "§c这条船现在无处可移动");
      return;
    }
    room.selections.set(player.id, { kind: "boat", boatId });
    refreshHud(room);
    actionBar(
      player,
      `§a已选中小船 #${boat.id + 1} — §e下蹲(潜行)+点按相邻海格 = 移动§a(还剩 ${session.movesLeft} 点)`,
    );
    return;
  }
  actionBar(player, "§7移动阶段:站立点按自己的小人/小船 = 选择,下蹲点按目标格 = 移动");
}

function tokenOptionForCell(
  session: Session,
  tokenId: number,
  cellId: number,
): TokenMoveOption | undefined {
  const options = tokenMoveOptions(session, tokenId).filter((o) => o.cellId === cellId);
  if (options.length === 0) return undefined;
  // 同一格可能有多个目标(如跳海/上船):优先上船 > 安全岛 > 陆地 > 海面
  const rank = (o: TokenMoveOption): number =>
    o.to.kind === "boat" ? 0 : o.to.kind === "safe" ? 1 : o.to.kind === "land" ? 2 : 3;
  return [...options].sort((a, b) => rank(a) - rank(b))[0];
}

function handleMoveBlock(room: RuntimeRoom, player: Player, cellId: number): void {
  const session = room.session;
  const seat = seatOf(session, player);
  if (seat === undefined) return;
  const crouching = isCrouching(player);
  const selection = room.selections.get(player.id);
  // 没有选中单位(或选中的不是移动单位):站立点按 = 选择;
  // 船与人同格/多个可选单位时弹表单,避免点错。
  if (!selection || (selection.kind !== "token" && selection.kind !== "boat")) {
    if (selectUnitAtCell(room, player, seat, cellId)) return;
    actionBar(
      player,
      "§7移动阶段:站立点按自己的小人/小船 = 选择;§e下蹲(潜行)+点按目标格 = 移动",
    );
    return;
  }
  if (selection.kind === "token") {
    const token = tokenById(session, selection.tokenId);
    const option = tokenOptionForCell(session, selection.tokenId, cellId);
    if (!option) {
      // 点到另一处自己的单位:站立点按按"切换选择"处理,而不是报错
      if (selectUnitAtCell(room, player, seat, cellId)) return;
      actionBar(player, "§c该格不是合法目标(只能走到相邻格/同格上船)");
      return;
    }
    if (!crouching) {
      actionBar(
        player,
        `${token ? `§a已选中小人 #${token.id + 1}。` : ""}§e下蹲(潜行)+点按目标格 = 移动确认§7(站起点按只做选择,防误触)`,
      );
      return;
    }
    room.selections.delete(player.id);
    const result = applyTokenMove(session, selection.tokenId, option);
    syncEntities(room);
    refreshHud(room);
    if (!result.ok) {
      actionBar(player, `§c${result.message ?? "移动失败"}`);
      return;
    }
    if (result.message) roomAnnounce(room, `§7${result.message}`);
    afterMove(room, player);
    return;
  }
  // 已选中船
  const boat = boatById(session, selection.boatId);
  const option = boatMoveOptions(session, selection.boatId).find((o) => o.cellId === cellId);
  if (!option) {
    if (selectUnitAtCell(room, player, seat, cellId)) return;
    actionBar(player, "§c该格不是合法航线(只能到相邻空海格)");
    return;
  }
  if (!crouching) {
    actionBar(
      player,
      `${boat ? `§a已选中小船 #${boat.id + 1}。` : ""}§e下蹲(潜行)+点按相邻海格 = 移动确认§7(站起点按只做选择,防误触)`,
    );
    return;
  }
  room.selections.delete(player.id);
  const result = applyBoatMove(session, { boatId: selection.boatId, cellId, label: "" });
  syncEntities(room);
  refreshHud(room);
  if (!result.ok) {
    actionBar(player, `§c${result.message ?? "移动失败"}`);
    return;
  }
  if (result.message) roomAnnounce(room, `§7${result.message}`);
  afterMove(room, player);
}

function afterMove(room: RuntimeRoom, player: Player): void {
  const session = room.session;
  if (session.movesLeft <= 0) {
    session.step = "sink";
    refreshHud(room);
    actionBar(player, "§a行动力用完 → 沉没阶段:点击一块合法陆地格沉没");
    return;
  }
  actionBar(
    player,
    `§a还剩 ${session.movesLeft} 点行动力:站立点按单位=选择,§e下蹲点按目标格=移动§a;或右键「下一步」结束移动`,
  );
}

// ------------------------------------------------------------
// 沉没阶段
// ------------------------------------------------------------

/**
 * 沉没一块陆地并完成全部结算(手动点击与离线随机代理共用同一条路径):
 * 刷新沉没外观、给当前回合玩家发手牌物品、播报结果、火山终局、推进到生物阶段。
 * prefix 用于区分来源(如 "§7[代理] ");返回是否真的沉没成功。
 */
export function performSinkForSeat(
  room: RuntimeRoom,
  seat: number,
  cellId: number,
  prefix = "",
): boolean {
  const session = room.session;
  if (session.phase !== "playing" || session.ended) return false;
  if (seat !== currentSeat(session)) return false;
  if (!sinkCandidates(session).some((c) => c.id === cellId)) return false;
  const result = sinkTile(session, cellId);
  if (!result.ok) return false;
  const owner = session.players[seat];
  // 手牌/防御牌:实际发到玩家背包(离线玩家没有实体,回归时按 session 数组补发)
  if (result.effect && TILE_ITEM[result.effect]) {
    const player = findPlayer(room, owner?.playerId);
    if (player) giveTileItem(player, result.effect);
  }
  paintSunkCell(room, cellId);
  roomAnnounce(
    room,
    `${prefix}§e${owner?.name ?? "?"} 沉没了 ${cellLabel(session, cellId)}:§r${result.message}` +
      (result.removedTokenIds.length > 0 ? `(失去 ${result.removedTokenIds.length} 名小人)` : "") +
      (result.effect && TILE_INFO[result.effect] ? ` §7[${TILE_INFO[result.effect].name}]` : ""),
  );
  syncEntities(room);
  refreshHud(room);
  if (result.volcano) {
    requestGameEnd(room, "火山喷发", "§c火山喷发!亚特兰蒂斯彻底沉没,本局结束!");
    return true;
  }
  session.step = "creature";
  room.creatureRoll = undefined;
  refreshHud(room);
  const current = findPlayer(room, owner?.playerId);
  if (current) {
    actionBar(current, "§a沉没完成 → 生物阶段:右键「下一步」掷生物骰(潜行+右键望远镜 也可)");
    for (const other of roomPlayers(room)) {
      if (other.id === current.id) continue;
      actionBar(other, `§7等待 §e${owner?.name ?? "?"}§7 掷生物骰…`);
    }
  }
  return true;
}

/** 手动点击格子沉没(代理走 performSinkForSeat) */
function performSink(room: RuntimeRoom, player: Player, cellId: number): void {
  const session = room.session;
  const seat = seatOf(session, player);
  if (seat === undefined || seat !== currentSeat(session)) return;
  if (!performSinkForSeat(room, seat, cellId)) {
    actionBar(player, "§c该格现在不能沉没(只能沉当前最低地形的陆地)");
  }
}

// ------------------------------------------------------------
// 生物阶段
// ------------------------------------------------------------

function rollCreature(room: RuntimeRoom, player: Player): void {
  const session = room.session;
  const seat = seatOf(session, player);
  if (seat === undefined || seat !== currentSeat(session)) return;
  if (session.step !== "creature") {
    actionBar(player, "§7现在不是生物阶段");
    return;
  }
  if (room.creatureRoll) {
    actionBar(player, "§7本回合已经掷过生物骰了(生物骰只能掷一次)");
    return;
  }
  const kind = rollCreatureDie();
  room.creatureRoll = { seat, kind };
  room.creatureStepsLeft = 0;
  room.creatureActiveId = undefined;
  roomAnnounce(room, `§e🎲 ${session.players[seat].name} 掷出:§b${creatureName(kind)}§r`);
  const usable = session.creatures.filter(
    (c) => c.kind === kind && creatureMoveTargets(session, c.id).length > 0,
  );
  refreshHud(room);
  if (usable.length === 0) {
    // 生物骰只掷一次:没有可行动的对应生物就本回合不行动,不允许重掷
    room.selections.delete(player.id);
    roomAnnounce(
      room,
      `§7场上没有可行动的${creatureName(kind)};生物骰只能掷一次,本回合生物不行动(右键「下一步」结束回合)`,
    );
    return;
  }
  room.selections.set(player.id, { kind: "creaturePick", creatureKind: kind });
  refreshHud(room);
  actionBar(
    player,
    `§a请点击一只${creatureName(kind)} — 每点一次相邻海格移动一步(最多 ${creatureSpeed(
      kind,
    )} 步,可少走),或按「下一步」结束`,
  );
}

function handleCreatureEntity(
  room: RuntimeRoom,
  player: Player,
  creatureId: number | undefined,
): void {
  const session = room.session;
  const roll = room.creatureRoll;
  if (!roll) {
    // 未掷骰时点生物:直接掷骰(与「下一步」同一入口),
    // 避免"点生物只提示掷骰"的死路(视线点击会优先命中生物)。
    rollCreature(room, player);
    return;
  }
  if (creatureId === undefined) {
    actionBar(player, `§7请点击一只${creatureName(roll.kind)}`);
    return;
  }
  const creature = session.creatures.find((c) => c.id === creatureId);
  if (!creature) return;
  if (creature.kind !== roll.kind) {
    actionBar(
      player,
      `§7本回合掷出的是${creatureName(roll.kind)},请点击${creatureName(roll.kind)}`,
    );
    return;
  }
  // 生物骰只能行动一只生物;首次选中时初始化本回合步数
  if (
    room.creatureActiveId !== undefined &&
    room.creatureActiveId !== creatureId
  ) {
    actionBar(
      player,
      "§7本回合生物骰只能行动一只生物:请继续操作刚才那只,或按「下一步」结束回合",
    );
    return;
  }
  if (room.creatureActiveId === undefined) {
    room.creatureActiveId = creatureId;
    room.creatureStepsLeft = creatureSpeed(creature.kind);
  }
  if (room.creatureStepsLeft <= 0) {
    actionBar(player, "§7这只生物本回合的步数已用完,请按「下一步」结束回合");
    return;
  }
  const targets = creatureMoveTargets(session, creatureId);
  if (targets.length === 0) {
    actionBar(
      player,
      `§c这只${creatureName(creature.kind)}现在无处可动,按「下一步」结束回合`,
    );
    return;
  }
  room.selections.set(player.id, { kind: "creature", creatureId, targets });
  refreshHud(room);
  actionBar(
    player,
    `§a已选中${creatureName(creature.kind)} — 点击相邻海格移动一步(还剩 ${room.creatureStepsLeft} 步,可少走,按「下一步」结束)`,
  );
}

function handleCreatureMoveBlock(
  room: RuntimeRoom,
  player: Player,
  selection: Extract<RoomSelection, { kind: "creature" }>,
  cellId: number,
): void {
  if (!selection.targets.includes(cellId)) {
    actionBar(player, "§c这一步只能移动到相邻海格");
    return;
  }
  if (room.creatureStepsLeft <= 0) {
    actionBar(player, "§7这只生物本回合的步数已用完,请按「下一步」结束回合");
    return;
  }
  const session = room.session;
  const creature = session.creatures.find((c) => c.id === selection.creatureId);
  room.selections.delete(player.id);
  const result = applyCreatureMove(
    session,
    selection.creatureId,
    cellId,
    system.currentTick,
    cfg().defenseSeconds,
  );
  syncEntities(room);
  refreshHud(room);
  if (!result.ok) {
    actionBar(player, `§c${result.message}`);
    return;
  }
  // 每走一步立即结算一次(鲸鱼掀船/鲨鱼吃人/海龙摧毁)
  roomAnnounce(room, `§7${result.message}`);
  if (result.pendingDefense) {
    // 被防御=本次生物行动结束:结算后直接结束回合,不允许再调用生物
    room.creatureStepsLeft = 0;
    startDefense(room, result.pendingDefense, result.pendingDefenses, "endTurn");
    return;
  }
  room.creatureStepsLeft = Math.max(0, room.creatureStepsLeft - 1);
  if (room.creatureStepsLeft > 0) {
    const targets = creatureMoveTargets(session, selection.creatureId);
    if (targets.length > 0) {
      room.selections.set(player.id, {
        kind: "creature",
        creatureId: selection.creatureId,
        targets,
      });
      refreshHud(room);
      actionBar(
        player,
        `§a已结算;这只${creature ? creatureName(creature.kind) : "生物"}还可移动 ${room.creatureStepsLeft} 步:继续点击相邻海格,或按「下一步」结束`,
      );
      return;
    }
    actionBar(
      player,
      "§7已结算;这只生物前方没有可继续移动的海格,请按「下一步」结束回合",
    );
    return;
  }
  roomAnnounce(
    room,
    `§7${creature ? creatureName(creature.kind) : "生物"}的移动步数已用完`,
  );
  endCurrentTurn(room);
}

// ------------------------------------------------------------
// 点击入口(方块 / 实体)
// ------------------------------------------------------------

/**
 * 视线方块点击是否"当前状态下有意义"(供 game.ts 的 itemUse 万能兜底判断)。
 * 只有能选中单位/移动/沉没/放人放船的格子才吞掉物品动作;
 * 否则把这次右键让给「下一步/望远镜/手牌」等物品本身,避免按「下一步」时被棋盘格截走。
 */
export function isBlockClickRelevant(
  room: RuntimeRoom,
  player: Player,
  cellId: number,
): boolean {
  const session = room.session;
  const seat = seatOf(session, player);
  if (seat === undefined) return false;
  // 全局视角:保留"仅供观察"提示,不静默吞掉
  if (room.globalView.has(player.id)) return true;
  // 准备阶段:放人/放船都靠点格
  if (session.phase === "setup") return true;
  if (session.phase !== "playing" || session.ended) return false;
  if (seat !== currentSeat(session)) return false;
  const selection = room.selections.get(player.id);
  switch (session.step) {
    case "hand":
      // 未持牌时右键物品=持牌,不要被格子点击吞掉
      return selection?.kind === "heldTile";
    case "move": {
      if (selection) return true;
      // 没选中时,点自己单位所在格=选中该单位(实体点不中时的兜底)
      const tokenHere = session.tokens.some(
        (t) =>
          t.owner === seat &&
          t.loc.kind !== "removed" &&
          t.loc.kind !== "limbo" &&
          tokenCellId(session, t) === cellId,
      );
      if (tokenHere) return true;
      return session.boats.some(
        (b) => b.cellId === cellId && canControlBoat(session, seat, b),
      );
    }
    case "sink":
      // 只有合法沉没格才算点击;否则把右键让给「下一步」= 随机沉一块
      return sinkCandidates(session).some((c) => c.id === cellId);
    case "creature": {
      if (selection?.kind === "creature") return true;
      // 已掷骰、等待点生物时:点"生物所在的格"也能选中(实体点击不中时的兜底)
      if (selection?.kind === "creaturePick") {
        return session.creatures.some((c) => c.cellId === cellId);
      }
      return false;
    }
    default:
      return false;
  }
}

/**
 * 视线实体点击是否"当前状态下有意义"(避免点一下棋子却把「下一步」/持牌动作吞掉)。
 * itemUse 射线兜底与 after 实体事件都会用这个相关性过滤;
 * 左键/轻点备用通道仍全部交给 handleEntityClick(不经过这里)。
 */
export function isEntityClickRelevant(
  room: RuntimeRoom,
  player: Player,
  entityId: string,
): boolean {
  const session = room.session;
  const seat = seatOf(session, player);
  if (seat === undefined) return false;
  if (room.globalView.has(player.id)) return true;
  const tokenId = findTokenIdByEntity(room, entityId);
  const boatId = findBoatIdByEntity(room, entityId);
  const creatureId = findCreatureIdByEntity(room, entityId);
  if (tokenId === undefined && boatId === undefined && creatureId === undefined) return false;
  // 准备阶段:点实体=归到脚下格放人/放船
  if (session.phase === "setup") return true;
  if (session.phase !== "playing" || session.ended) return false;
  if (seat !== currentSeat(session)) return false;
  const selection = room.selections.get(player.id);
  switch (session.step) {
    case "hand":
      // 未持牌时右键物品=持牌;点了棋子若没持牌只会提示,不如让物品动作生效
      return selection?.kind === "heldTile";
    case "move":
      // 点到任何棋子都按"移动选中"处理(非自己的会提示,不静默结束移动)
      return true;
    case "sink":
      return true;
    case "creature":
      return creatureId !== undefined;
    default:
      return false;
  }
}

export function handleBlockClick(player: Player, cellId: number): void {
  const room = findRoom(player);
  if (!room) return;
  if (defenseBusy(room)) return;
  const session = room.session;
  const seat = seatOf(session, player);
  if (seat === undefined) return;
  if (room.globalView.has(player.id)) {
    actionBar(player, "§7全局视角仅供观察:退出视角并走到棋盘旁才能操作");
    return;
  }
  if (session.phase === "setup") {
    handleSetupBlock(room, player, seat, cellId);
    return;
  }
  if (session.phase !== "playing" || session.ended) return;
  if (seat !== currentSeat(session)) {
    actionBar(player, "§7现在不是你的回合");
    return;
  }
  const selection = room.selections.get(player.id);
  switch (session.step) {
    case "hand": {
      if (selection?.kind === "heldTile") {
        if (selection.stage === "unit") handleHandUnitCell(room, player, seat, selection, cellId);
        else handleHeldTileCell(room, player, selection, cellId);
        return;
      }
      actionBar(player, "§7出牌阶段:右键手牌物品持牌,再按提示点目标单位/目标格");
      return;
    }
    case "move": {
      handleMoveBlock(room, player, cellId);
      return;
    }
    case "sink": {
      const candidates = sinkCandidates(session);
      if (candidates.some((c) => c.id === cellId)) {
        performSink(room, player, cellId);
      } else {
        actionBar(player, "§c该格现在不能沉没(只能沉当前最低地形的陆地)");
      }
      return;
    }
    case "creature": {
      if (selection?.kind === "creature") {
        handleCreatureMoveBlock(room, player, selection, cellId);
        return;
      }
      if (selection?.kind === "creaturePick") {
        const creature = session.creatures.find((c) => c.cellId === cellId);
        if (creature && creature.kind === selection.creatureKind) {
          handleCreatureEntity(room, player, creature.id);
          return;
        }
        if (creature) {
          actionBar(
            player,
            `§7本回合掷出的是${creatureName(selection.creatureKind)},请点击${creatureName(
              selection.creatureKind,
            )}`,
          );
          return;
        }
        actionBar(
          player,
          `§7请点击一只${creatureName(selection.creatureKind)},再每次点相邻海格移动一步`,
        );
        return;
      }
      actionBar(
        player,
        "§7生物阶段:右键「下一步」掷骰(每回合一次),点击生物后每次点相邻海格移动一步;再按「下一步」结束回合",
      );
      return;
    }
    default:
      actionBar(player, "§7本回合已结束");
  }
}

/** 该选中态是否在"等点目标格"(此时点到的实体应当归到它脚下的格子处理) */
function selectionWantsCell(selection: RoomSelection | undefined): boolean {
  if (!selection) return false;
  if (selection.kind === "heldTile") return selection.stage === "cell";
  return selection.kind === "token" || selection.kind === "boat" || selection.kind === "creature";
}

/** 该格是否确实是当前选中态的目标格 */
function selectionCellValid(
  session: Session,
  selection: RoomSelection | undefined,
  cellId: number,
): boolean {
  if (!selection) return false;
  switch (selection.kind) {
    case "heldTile":
      return selection.stage === "cell" && !!selection.targets?.includes(cellId);
    case "token":
      return tokenOptionForCell(session, selection.tokenId, cellId) !== undefined;
    case "boat":
      return boatMoveOptions(session, selection.boatId).some((o) => o.cellId === cellId);
    case "creature":
      return selection.targets.includes(cellId);
    default:
      return false;
  }
}

/** 实体所在格(小人可能在船上) */
function entityCellId(
  session: Session,
  tokenId: number | undefined,
  boatId: number | undefined,
  creatureId: number | undefined,
): number | undefined {
  if (tokenId !== undefined) {
    const token = tokenById(session, tokenId);
    return token ? tokenCellId(session, token) : undefined;
  }
  if (boatId !== undefined) return boatById(session, boatId)?.cellId;
  if (creatureId !== undefined) {
    return session.creatures.find((c) => c.id === creatureId)?.cellId;
  }
  return undefined;
}

/** 返回是否"消费"了这次点击(消费后同 tick 的方块点击会被取消) */
export function handleEntityClick(player: Player, entityId: string): boolean {
  const room = findRoom(player);
  if (!room) return false;
  if (defenseBusy(room)) return true;
  const session = room.session;
  const seat = seatOf(session, player);
  if (seat === undefined) return false;
  if (room.globalView.has(player.id)) {
    actionBar(player, "§7全局视角仅供观察:退出视角并走到棋盘旁才能操作");
    return true;
  }
  const tokenId = findTokenIdByEntity(room, entityId);
  const boatId = findBoatIdByEntity(room, entityId);
  const creatureId = findCreatureIdByEntity(room, entityId);
  if (tokenId === undefined && boatId === undefined && creatureId === undefined) return false;

  // 正在等"目标格"时:若点到的实体正好在合法目标格上,归到该格处理
  // (否则会出现"目标格被棋子挡住点不到"的问题);不是合法目标则按选中单位处理。
  const selection = room.selections.get(player.id);
  const clickedCellId = entityCellId(session, tokenId, boatId, creatureId);
  if (
    selectionWantsCell(selection) &&
    clickedCellId !== undefined &&
    selectionCellValid(session, selection, clickedCellId)
  ) {
    // 移动选中态:只有下蹲点按才执行移动;站立点按留给"重新选择"逻辑。
    const isMoveSelection = selection?.kind === "token" || selection?.kind === "boat";
    if (!isMoveSelection || isCrouching(player)) {
      handleBlockClick(player, clickedCellId);
      return true;
    }
  }

  if (session.phase === "setup") {
    // 准备阶段:点击实体一律归到它脚下的格子
    // (放人 = 手持分值小人右键陆地格;放船 = 手持「小船」右键合法海格;避免棋子挡住目标格点不到)
    if (clickedCellId !== undefined) {
      handleBlockClick(player, clickedCellId);
      return true;
    }
    actionBar(
      player,
      session.setup.stage === "people"
        ? "§7手持物品栏里的小人,右键棋盘上的陆地格放置"
        : "§7放船阶段:手持物品栏里的「小船」,右键合法海格放置",
    );
    return true;
  }
  if (session.phase !== "playing" || session.ended) return false;
  if (seat !== currentSeat(session)) {
    actionBar(player, "§7现在不是你的回合");
    return true;
  }
  switch (session.step) {
    case "hand":
      handleHandEntity(room, player, seat, tokenId, boatId, creatureId);
      return true;
    case "move": {
      const crouching = isCrouching(player);
      // 下蹲点按实体 = 对实体脚下格子执行移动确认
      if (
        crouching &&
        selection &&
        (selection.kind === "token" || selection.kind === "boat") &&
        clickedCellId !== undefined &&
        selectionCellValid(session, selection, clickedCellId)
      ) {
        handleBlockClick(player, clickedCellId);
        return true;
      }
      // 站立点按:船上有人/同格多个可移动单位时弹选择表单
      if (
        !crouching &&
        clickedCellId !== undefined &&
        buildMovePickOptions(room, player, seat, clickedCellId).length >= 2
      ) {
        selectUnitAtCell(room, player, seat, clickedCellId);
        return true;
      }
      handleMoveEntity(room, player, seat, tokenId, boatId);
      return true;
    }
    case "creature":
      handleCreatureEntity(room, player, creatureId);
      return true;
    case "sink":
      // 沉没阶段没有"选实体"语义:点到的实体直接归到它脚下的格子(有棋子压住的陆地也能沉)
      if (clickedCellId !== undefined) {
        handleBlockClick(player, clickedCellId);
        return true;
      }
      return false;
    default:
      return false;
  }
}

// ------------------------------------------------------------
// 回合结束 / 终局 / 超时兜底
// ------------------------------------------------------------

export function endCurrentTurn(room: RuntimeRoom): void {
  const session = room.session;
  if (session.ended) return;
  if (sessionGotEnded(session)) {
    requestGameEnd(room, "所有小人离场", "§e所有小人都已上岛或消失,本局结束!");
    return;
  }
  room.selections.clear();
  room.creatureRoll = undefined;
  room.pendingAfterDefense = undefined;
  endTurn(session, system.currentTick);
  syncEntities(room);
  refreshHud(room);
  beginTurnUi(room);
}

function sessionGotEnded(session: Session): boolean {
  return session.tokens.every((t) => t.loc.kind === "safe" || t.loc.kind === "removed");
}

export function requestGameEnd(room: RuntimeRoom, reason: string, message: string): void {
  const session = room.session;
  if (session.ended) return;
  session.ended = true;
  session.phase = "ended";
  session.endReason = reason;
  const ranked = [...session.players].sort((a, b) => b.rescued - a.rescued);
  const lines = ranked.map((p, index) => {
    const count = p.rescuedTokens.length;
    return `${index + 1}. ${p.name}:§a${p.rescued} 分§r(${count} 人上岛)`;
  });
  roomAnnounce(room, "§6§l—— 逃离亚特兰蒂斯 · 本局结算 ——");
  roomAnnounce(room, message);
  roomAnnounce(room, lines.join("\n"));
  roomAnnounce(room, `§7胜者:§e${ranked[0]?.name ?? "无"}§7(${ranked[0]?.rescued ?? 0} 分)`);
  room.selections.clear();
  room.creatureRoll = undefined;
  refreshHud(room);
  callbacks?.requestEndGame(room.roomId, reason, message);
}

/** 超时/离线自动操作:沉一块陆地并结束回合(不用菜单) */
export function autoPlayTurn(room: RuntimeRoom): void {
  const session = room.session;
  if (session.phase !== "playing" || session.ended) return;
  const seat = currentSeat(session);
  if (session.step !== "creature" && session.step !== "done") {
    const candidates = sinkCandidates(session);
    if (candidates.length > 0) {
      const cell = candidates[Math.floor(Math.random() * candidates.length)];
      const result = sinkTile(session, cell.id);
      if (result.ok) {
        if (result.effect && TILE_ITEM[result.effect]) {
          const owner = findPlayer(room, session.players[seat]?.playerId);
          if (owner) giveTileItem(owner, result.effect);
        }
        paintSunkCell(room, cell.id);
        roomAnnounce(
          room,
          `§7[超时自动] ${session.players[seat]?.name ?? "?"} 沉没了 ${cellLabel(
            session,
            cell.id,
          )}:${result.message}`,
        );
        syncEntities(room);
        refreshHud(room);
        if (result.volcano) {
          requestGameEnd(room, "火山喷发", "§c火山喷发!本局结束");
          return;
        }
      }
    }
  }
  roomAnnounce(room, "§7[超时自动] 结束回合");
  endCurrentTurn(room);
}

// ------------------------------------------------------------
// 离线随机代理(中途退出/掉线的玩家由服务端代打,对局不中断)
// ------------------------------------------------------------

/** 当前回合座位是否在线(在房间维度里能找到玩家实体) */
function seatOnline(room: RuntimeRoom, seat: number): boolean {
  return findPlayer(room, room.session.players[seat]?.playerId) !== undefined;
}

/** 代理播报(统一前缀,方便和玩家自己的操作区分) */
function agentSpeak(room: RuntimeRoom, text: string): void {
  roomAnnounce(room, `§7[代理] ${text}`);
}

/**
 * 离线代理走一小步(随机但全部走 session 的合法规则 API)。
 * 每步都重新检查该座位是否仍离线:玩家一回来就立即停止接管。
 * 返回 true 表示本步推进了回合流程(游戏侧据此按 ~10 tick 的节奏继续调用)。
 */
export function agentPlayStep(room: RuntimeRoom): boolean {
  const session = room.session;
  if (session.phase !== "playing" || session.ended) return false;
  if (defenseBusy(room)) return false;
  const seat = currentSeat(session);
  if (!session.players[seat]) return false;
  if (seatOnline(room, seat)) return false;
  switch (session.step) {
    case "hand":
      return agentHandStep(room, seat);
    case "move":
      return agentMoveStep(room, seat);
    case "sink":
      return agentSinkStep(room, seat);
    case "creature":
      return agentCreatureStep(room, seat);
    case "done":
      endCurrentTurn(room);
      return true;
    default:
      return false;
  }
}

// ---- 出牌步骤 ----

interface AgentHandAction {
  tile: HandTile;
  /** 执行这张牌(调用前已从手牌数组移除) */
  run: () => void;
}

/** 回收一张手牌(离线玩家没有实体物品;回归时按 session 手牌数组补发) */
function takeHandTile(room: RuntimeRoom, seat: number, tile: HandTile): void {
  const session = room.session;
  const me = session.players[seat];
  const index = me.hand.indexOf(tile);
  if (index >= 0) me.hand.splice(index, 1);
  const player = findPlayer(room, me.playerId);
  if (player) consumeTileItem(player, tile);
}

function agentHandStep(room: RuntimeRoom, seat: number): boolean {
  const session = room.session;
  const me = session.players[seat];
  if (me.hand.length === 0) {
    agentSpeak(room, `${me.name} 没有手牌,进入移动阶段`);
    session.step = "move";
    refreshHud(room);
    return true;
  }
  // 随机跳过出牌(不必每回合都把牌打光)
  if (chance(0.3)) {
    agentSpeak(room, `${me.name} 选择不出牌,进入移动阶段`);
    session.step = "move";
    refreshHud(room);
    return true;
  }
  // 只挑"当前有合法目标"的牌,避免非法操作/空消耗
  const actions: AgentHandAction[] = [];
  for (const tile of new Set(me.hand)) {
    const action = agentHandAction(room, seat, tile);
    if (action) actions.push(action);
  }
  const picked = pickOne(actions);
  if (!picked) {
    agentSpeak(room, `${me.name} 没有可打出的手牌,进入移动阶段`);
    session.step = "move";
    refreshHud(room);
    return true;
  }
  takeHandTile(room, seat, picked.tile);
  picked.run();
  syncEntities(room);
  refreshHud(room);
  return true;
}

/** 为一张手牌找到随机合法单位/目标;没有合法目标返回 undefined */
function agentHandAction(
  room: RuntimeRoom,
  seat: number,
  tile: HandTile,
): AgentHandAction | undefined {
  const session = room.session;
  const info = TILE_INFO[tile]?.name ?? tile;
  const me = session.players[seat];
  if (tile === "dolphin") {
    // 海豚:己方落水者向 3 格内任意海格(可送进鲨鱼/海龙格 = 合法但危险)
    const candidates: { tokenId: number; cellId: number }[] = [];
    for (const token of session.tokens) {
      if (token.owner !== seat || token.loc.kind !== "sea") continue;
      const cellId = pickOne(seaCellsWithin(session, token.loc.cellId, 3));
      if (cellId !== undefined) candidates.push({ tokenId: token.id, cellId });
    }
    const picked = pickOne(candidates);
    if (!picked) return undefined;
    return {
      tile,
      run: () => {
        const token = tokenById(session, picked.tokenId);
        if (!token) return;
        token.loc = { kind: "sea", cellId: picked.cellId };
        if (sharkAt(session, picked.cellId)) {
          token.loc = { kind: "removed" };
          agentSpeak(room, `${me.name} 使用【${info}】,小人被鲨鱼吃掉!`);
        } else if (dragonAt(session, picked.cellId)) {
          token.loc = { kind: "removed" };
          agentSpeak(room, `${me.name} 使用【${info}】,小人被海龙吃掉!`);
        } else {
          agentSpeak(room, `${me.name} 使用【${info}】,带小人前进 3 格`);
        }
      },
    };
  }
  if (tile === "wind") {
    // 顺风:自己控制的船(或空船)移动 3 格,不消耗行动力
    const candidates: { boatId: number; cellId: number }[] = [];
    for (const boat of session.boats) {
      if (!canControlBoat(session, seat, boat)) continue;
      const targets = seaCellsWithin(session, boat.cellId, 3).filter(
        (cellId) => !session.boats.some((b) => b.id !== boat.id && b.cellId === cellId),
      );
      const cellId = pickOne(targets);
      if (cellId !== undefined) candidates.push({ boatId: boat.id, cellId });
    }
    const picked = pickOne(candidates);
    if (!picked) return undefined;
    return {
      tile,
      run: () => {
        const result = applyBoatMove(
          session,
          { boatId: picked.boatId, cellId: picked.cellId, label: "" },
          { consumePoint: false, allowAnySea: true },
        );
        agentSpeak(
          room,
          `${me.name} 使用【${info}】:${result.message ?? "小船前进了!"}`,
        );
      },
    };
  }
  // 驱策海龙/鲨鱼/鲸鱼:把对应生物移到任意空海格
  const want: CreatureKind =
    tile === "moveDragon" ? "dragon" : tile === "moveShark" ? "shark" : "whale";
  const target = pickOne(emptySeaCellsForCreature(session, want));
  const creature = pickOne(session.creatures.filter((c) => c.kind === want));
  if (!creature || target === undefined) return undefined;
  return {
    tile,
    run: () => {
      const result = applyCreatureMove(
        session,
        creature.id,
        target,
        system.currentTick,
        cfg().defenseSeconds,
        { allowAnySea: true },
      );
      if (!result.ok) {
        agentSpeak(room, `【${info}】未能生效:${result.message}`);
        return;
      }
      agentSpeak(room, `${me.name} 使用【${info}】:${result.message}`);
      if (result.pendingDefense) {
        startDefense(room, result.pendingDefense, result.pendingDefenses, "hand");
      }
    },
  };
}

// ---- 移动步骤 ----

interface AgentMoveAction {
  label: string;
  run: () => { ok: boolean; message?: string };
}

function agentMoveStep(room: RuntimeRoom, seat: number): boolean {
  const session = room.session;
  const me = session.players[seat];
  if (session.movesLeft <= 0) {
    agentSpeak(room, `${me.name} 行动力已用完,进入沉没阶段`);
    session.step = "sink";
    refreshHud(room);
    return true;
  }
  // 随机提前结束移动(和真人一样,不必每次走满 3 点)
  if (chance(0.12)) {
    agentSpeak(room, `${me.name} 结束移动,进入沉没阶段`);
    session.step = "sink";
    refreshHud(room);
    return true;
  }
  const actions: AgentMoveAction[] = [];
  for (const token of session.tokens) {
    if (token.owner !== seat) continue;
    const option = pickOne(tokenMoveOptions(session, token.id));
    if (!option) continue;
    actions.push({
      label: `小人 #${token.id + 1} ${option.label}`,
      run: () => {
        const result = applyTokenMove(session, token.id, option);
        return { ok: result.ok, message: result.message };
      },
    });
  }
  for (const boat of session.boats) {
    if (!canControlBoat(session, seat, boat)) continue;
    const option = pickOne(boatMoveOptions(session, boat.id));
    if (!option) continue;
    actions.push({
      label: `小船 #${boat.id + 1} ${option.label}`,
      run: () => {
        const result = applyBoatMove(session, {
          boatId: boat.id,
          cellId: option.cellId,
          label: option.label,
        });
        return { ok: result.ok, message: result.message };
      },
    });
  }
  const picked = pickOne(actions);
  if (!picked) {
    agentSpeak(room, `${me.name} 没有可移动的单位,进入沉没阶段`);
    session.step = "sink";
    refreshHud(room);
    return true;
  }
  const result = picked.run();
  syncEntities(room);
  refreshHud(room);
  if (!result.ok) {
    agentSpeak(room, `${me.name} 移动失败(${result.message ?? "目标已失效"})`);
    return true;
  }
  agentSpeak(
    room,
    `${me.name} 移动:${picked.label}${result.message ? ` — ${result.message}` : ""}${
      session.movesLeft <= 0 ? ",行动力用完 → 沉没阶段" : `(剩 ${session.movesLeft} 点)`
    }`,
  );
  if (session.movesLeft <= 0) {
    session.step = "sink";
    refreshHud(room);
  }
  return true;
}

// ---- 沉没步骤 ----

function agentSinkStep(room: RuntimeRoom, seat: number): boolean {
  const session = room.session;
  const me = session.players[seat];
  const cell = pickOne(sinkCandidates(session));
  if (!cell) {
    agentSpeak(room, `${me.name} 没有可沉没的陆地,进入生物阶段`);
    session.step = "creature";
    refreshHud(room);
    return true;
  }
  // 与手动沉没完全同一条路径(刷外观/发手牌/火山终局/推进阶段)
  if (!performSinkForSeat(room, seat, cell.id, "§7[代理] ")) {
    // 极端情况下候选已失效:直接推进,避免卡在沉没步骤
    session.step = "creature";
    refreshHud(room);
  }
  return true;
}

// ---- 生物步骤 ----

function agentCreatureStep(room: RuntimeRoom, seat: number): boolean {
  const session = room.session;
  const me = session.players[seat];
  const roll = room.creatureRoll;
  if (!roll || roll.seat !== seat) {
    // 先随机掷骰(每回合只能掷一次,不允许重掷)
    const kind = rollCreatureDie();
    const usable = session.creatures.filter(
      (c) => c.kind === kind && creatureMoveTargets(session, c.id).length > 0,
    );
    room.creatureRoll = { seat, kind };
    room.creatureStepsLeft = 0;
    room.creatureActiveId = undefined;
    agentSpeak(
      room,
      usable.length === 0
        ? `🎲 ${me.name} 掷出 ${creatureName(kind)},场上没有可行动的${creatureName(kind)},本回合生物不行动`
        : `🎲 ${me.name} 掷出:${creatureName(kind)}`,
    );
    refreshHud(room);
    if (usable.length === 0) endCurrentTurn(room);
    return true;
  }
  // 已掷骰:一回合只操作一只生物,每步分开移动并结算
  const usable = session.creatures.filter(
    (c) => c.kind === roll.kind && creatureMoveTargets(session, c.id).length > 0,
  );
  if (room.creatureActiveId === undefined) {
    const creature = pickOne(usable);
    if (!creature) {
      endCurrentTurn(room);
      return true;
    }
    room.creatureActiveId = creature.id;
    room.creatureStepsLeft = creatureSpeed(creature.kind);
  }
  const creature = session.creatures.find((c) => c.id === room.creatureActiveId);
  const target = creature ? pickOne(creatureMoveTargets(session, creature.id)) : undefined;
  if (!creature || target === undefined) {
    endCurrentTurn(room);
    return true;
  }
  const result = applyCreatureMove(
    session,
    creature.id,
    target,
    system.currentTick,
    cfg().defenseSeconds,
  );
  syncEntities(room);
  refreshHud(room);
  if (!result.ok) {
    agentSpeak(room, `${me.name} 的生物未能行动:${result.message}`);
    endCurrentTurn(room);
    return true;
  }
  agentSpeak(room, result.message);
  if (result.pendingDefense) {
    room.creatureStepsLeft = 0;
    startDefense(room, result.pendingDefense, result.pendingDefenses, "endTurn");
    return true;
  }
  room.creatureStepsLeft = Math.max(0, room.creatureStepsLeft - 1);
  if (room.creatureStepsLeft <= 0) {
    endCurrentTurn(room);
  }
  return true;
}

// ------------------------------------------------------------
// 供 game.ts 调试/清理使用
// ------------------------------------------------------------

export function refreshIfNeeded(room: RuntimeRoom): void {
  if (system.currentTick - room.lastHudTick >= 20) refreshHud(room);
}

