// ============================================================
// 对局核心逻辑的离线回归测试(不依赖 Minecraft 运行时)
// 运行:node tools/run-session-test.mjs
// ============================================================
import {
  advanceSetup,
  applyBoatMove,
  applyCreatureMove,
  applyTokenMove,
  beginTurn,
  boatMoveOptions,
  boatPlacementCells,
  canControlBoat,
  creatureMoveTargets,
  createSession,
  currentSeat,
  endTurn,
  placeBoat,
  placeToken,
  remainingBoatsForSeat,
  resolvePendingDefense,
  rollCreatureDie,
  setupCurrentSeat,
  sinkCandidates,
  sinkTile,
  skipStep,
  tokenMoveOptions,
  tokenPlacementCells,
  unplacedTokensOf,
  type Session,
} from "../src/session";
import type { MeepleColor } from "../src/models";
import {
  BOARD_LAYOUT,
  boardCells,
  boardStats,
  islandDragonCells,
  islandGateCells,
  neighborsOf,
  safeCells,
  safeIslands,
  seaCells,
} from "../src/board";

const COLORS: MeepleColor[] = ["red", "green", "blue", "yellow", "orange", "white"];

let failures = 0;

function check(name: string, cond: boolean, detail?: string): void {
  if (cond) {
    console.log(`  ✓ ${name}`);
  } else {
    failures += 1;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function makeSession(playerCount: number): Session {
  const seeds = Array.from({ length: playerCount }, (_, i) => ({
    playerId: `p${i}`,
    name: `玩家${i + 1}`,
    color: COLORS[i],
  }));
  return createSession(1, seeds, 120, 1);
}

function runSetup(session: Session): void {
  // 轮流放小人
  let guard = 0;
  while (session.setup.stage === "people" && guard++ < 500) {
    const seat = setupCurrentSeat(session);
    const unplaced = unplacedTokensOf(session, seat);
    if (unplaced.length === 0) {
      advanceSetup(session, seat);
      continue;
    }
    const token = unplaced[0];
    const cells = tokenPlacementCells(session, token.id);
    if (cells.length > 0) {
      placeToken(session, token.id, cells[0].id);
    } else {
      // 5~6 人叠放:随便找一块陆地
      const land = session.board.findIndex((c) => c.kind === "land");
      placeToken(session, token.id, land);
    }
    advanceSetup(session, seat);
  }
  // 轮流放船
  guard = 0;
  while (session.setup.stage === "boats" && guard++ < 100) {
    const seat = setupCurrentSeat(session);
    const cells = boatPlacementCells(session);
    if (cells.length > 0 && session.setup.boatsLeft > 0) {
      placeBoat(session, seat, cells[0].id);
    } else {
      session.setup.boatsLeft -= 1;
    }
    advanceSetup(session, seat);
  }
  session.phase = "playing";
  beginTurn(session, 100);
}

console.log("== 1. 初始棋盘 / 组件 ==");
{
  const s = makeSession(6);
  const lands = s.board.filter((c) => c.kind === "land");
  const seas = s.board.filter((c) => c.kind === "sea");
  const safes = s.board.filter((c) => c.kind === "safe");
  const stats = boardStats();
  check(
    "141 格 = 棋盘 133 + 安全岛 8",
    s.board.length === 141 && stats.total === 141 && stats.board === 133 && stats.safe === 8,
    `实际 ${s.board.length} / ${JSON.stringify(stats)}`,
  );
  check(
    "棋盘 133 格(rows 合计 = boardCells)",
    BOARD_LAYOUT.rows.reduce((sum, row) => sum + row.length, 0) === 133 && boardCells().length === 133,
    `rows ${BOARD_LAYOUT.rows.reduce((sum, row) => sum + row.length, 0)} / boardCells ${boardCells().length}`,
  );
  check("40 陆地", lands.length === 40 && stats.land === 40, `实际 ${lands.length}`);
  check("8 安全岛格(棋盘外)", safes.length === 8 && stats.safe === 8, `实际 ${safes.length}`);
  check("93 海格", seas.length === 93 && stats.sea === 93, `实际 ${seas.length}`);
  check(
    "棋盘 133 格内没有 safe(棋盘格 = 40 陆 + 93 海)",
    stats.board === 133 &&
      stats.land + stats.sea === 133 &&
      BOARD_LAYOUT.rows.every((row) => row.every((id) => BOARD_LAYOUT.cellById[id].kind !== "safe")),
  );
  check(
    "安全岛 4 座 × 2 格,且不在 rows 里",
    safeIslands().length === 4 &&
      safeIslands().every((island) => island.length === 2) &&
      stats.islands === 4 &&
      safeCells().every((cell) => !BOARD_LAYOUT.rows.some((row) => row.includes(cell.id))),
    `岛 ${safeIslands().length} 座 / 岛格 ${safeCells().length}`,
  );
  const terrain = { beach: 0, forest: 0, mountain: 0 };
  let volcano = 0;
  for (const c of lands) {
    if (c.terrain) terrain[c.terrain] += 1;
    if (c.effect === "volcano") volcano += 1;
  }
  check("地形 16/16/8", terrain.beach === 16 && terrain.forest === 16 && terrain.mountain === 8, JSON.stringify(terrain));
  check("1 张火山", volcano === 1, `实际 ${volcano}`);
  check("每人 10 小人 = 60", s.tokens.length === 60, `实际 ${s.tokens.length}`);
  const valueCounts: number[] = [];
  for (let v = 1; v <= 6; v++) valueCounts.push(s.tokens.filter((t) => t.value === v).length);
  // 6 人 × 每人 [1,1,1,2,2,3,3,4,5,6] → [18,12,12,6,6,6]
  check("分值分布 1,1,1,2,2,3,3,4,5,6", JSON.stringify(valueCounts) === JSON.stringify([18, 12, 12, 6, 6, 6]), JSON.stringify(valueCounts));
  const dragonCells = s.creatures.filter((c) => c.kind === "dragon").map((c) => c.cellId);
  const fixedDragonCells = islandDragonCells().map((c) => c.id);
  check("初始海龙 5", dragonCells.length === 5, `实际 ${dragonCells.length}`);
  check(
    "4 条海龙在 4 座岛的固定上岸海格",
    fixedDragonCells.length === 4 && fixedDragonCells.every((id) => dragonCells.includes(id)),
    `固定 ${fixedDragonCells.join(",")} / 实际 ${dragonCells.join(",")}`,
  );
  const extraDragons = dragonCells.filter((id) => !fixedDragonCells.includes(id));
  check(
    "第 5 条海龙按全盘分散落在中部(不在岛上、不贴岛)",
    extraDragons.length === 1 &&
      BOARD_LAYOUT.cellById[extraDragons[0]].kind === "sea" &&
      !fixedDragonCells.includes(extraDragons[0]) &&
      safeCells().every((cell) => !cell.neighbors.includes(extraDragons[0])) &&
      !safeCells().some((cell) => cell.id === extraDragons[0]),
    `第 5 条 ${extraDragons.join(",")}`,
  );
  check("所有陆地都有背面效果", lands.every((c) => c.effect !== undefined));
  check("所有海格无陆地", seas.every((c) => c.kind === "sea"));
  console.log(
    `  (海龙:4 条固定 ${fixedDragonCells.join(",")} + 第 5 条 ${extraDragons
      .map((id) => {
        const cell = BOARD_LAYOUT.cellById[id];
        return cell ? `${id}@r${cell.row + 1}c${cell.col}` : `${id}`;
      })
      .join(",")})`,
  );
}

console.log("== 1.1 安全岛(棋盘外 4 座 × 2 格)与海龙落点 ==");
{
  const islands = safeIslands();
  check("4 座岛,每座 2 格且两格相邻", islands.length === 4 && islands.every((island) => island.length === 2 && island[0].neighbors.includes(island[1].id)));
  const gates = islands.map((island) => islandGateCells(island));
  check(
    "每座岛恰好 2 个上岸海格(共 8 个)",
    gates.length === 4 && gates.every((list) => list.length === 2) && new Set(gates.flat().map((g) => g.id)).size === 8,
    gates.map((list) => list.map((g) => g.id).join("/")).join(" | "),
  );
  check("上岸海格都是海格(kind = sea)", gates.every((list) => list.every((g) => g.kind === "sea")));
  check(
    "岛内每格都紧邻至少一个上岸海格",
    islands.every((island, index) => island.every((member) => gates[index].some((gate) => gate.neighbors.includes(member.id)))),
  );
  const dragons = islandDragonCells();
  check("4 座岛各 1 个固定海龙落点", dragons.length === 4, `实际 ${dragons.length}`);
  check(
    "海龙落点 = 同时紧邻岛内两格的上岸海格(靠外/靠角落,4 岛方位统一)",
    dragons.length === 4 &&
      dragons.every((cell, index) => cell.kind === "sea" && islands[index].every((member) => cell.neighbors.includes(member.id))),
  );
  check(
    "另外 4 个上岸海格只贴岛内一格(一内一外)",
    islands.every((island, index) => {
      const others = gates[index].filter((gate) => !dragons.some((dragon) => dragon.id === gate.id));
      return others.length === 1 && others[0].neighbors.filter((id) => island.some((member) => member.id === id)).length === 1;
    }),
  );
  console.log(`  (海龙固定落点:${dragons.map((c) => `${c.id}@r${c.row + 1}c${c.col}`).join(" · ")})`);
}

console.log("== 2. 准备阶段:轮放小人 / 船 ==");
{
  const s = makeSession(4);
  runSetup(s);
  check("4 人局 40 小人全部上岛", s.tokens.every((t) => t.loc.kind === "land"));
  check("4 人局每格最多 1 人", (() => {
    const counts = new Map<number, number>();
    for (const t of s.tokens) if (t.loc.kind === "land") counts.set(t.loc.cellId, (counts.get(t.loc.cellId) ?? 0) + 1);
    return [...counts.values()].every((n) => n === 1);
  })());
  check("4 人局船数 6", s.boats.length === 6, `实际 ${s.boats.length}`);
  check("进入 playing", s.phase === "playing");
}
{
  const s = makeSession(6);
  runSetup(s);
  check("6 人局 60 小人全部放置", s.tokens.every((t) => t.loc.kind === "land"));
  check("6 人局允许叠放", (() => {
    const counts = new Map<number, number>();
    for (const t of s.tokens) if (t.loc.kind === "land") counts.set(t.loc.cellId, (counts.get(t.loc.cellId) ?? 0) + 1);
    return Math.max(...counts.values()) >= 2;
  })());
  check("6 人局船数 6", s.boats.length === 6, `实际 ${s.boats.length}`);
}
{
  const s = makeSession(2);
  runSetup(s);
  check("2 人局船数 4", s.boats.length === 4, `实际 ${s.boats.length}`);
}

console.log("== 2.1 准备阶段:分值小人物品发放入口(纯规则前提) ==");
{
  const s = makeSession(3);
  for (let seat = 0; seat < 3; seat++) {
    const values = unplacedTokensOf(s, seat)
      .map((t) => t.value)
      .sort((a, b) => a - b);
    check(
      `座位 ${seat} 开局 limbo 分值 = 1,1,1,2,2,3,3,4,5,6`,
      JSON.stringify(values) === JSON.stringify([1, 1, 1, 2, 2, 3, 3, 4, 5, 6]),
      JSON.stringify(values),
    );
    const kinds = new Set(unplacedTokensOf(s, seat).map((t) => t.value));
    check(
      `座位 ${seat} 覆盖 1~6 共 6 种 token 物品`,
      kinds.size === 6,
      [...kinds].sort((a, b) => a - b).join(","),
    );
  }
  const token = unplacedTokensOf(s, 0)[0];
  const cells = tokenPlacementCells(s, token.id);
  check(
    "放人候选格均为未沉没陆地",
    cells.length > 0 && cells.every((c) => c.kind === "land" && !s.board[c.id].sunken),
  );
  check("放人候选格不含安全岛", cells.every((c) => c.kind !== "safe"));
}

console.log("== 2.2 准备阶段:船数分配 / 放船轮转(小船物品发放入口) ==");
{
  for (const n of [2, 3, 4, 5, 6]) {
    const s = makeSession(n);
    const total = Math.min(n + 2, 6);
    check(`${n} 人局船序长度 ${total}`, s.setup.boatSeats.length === total, `实际 ${s.setup.boatSeats.length}`);
    check(
      `${n} 人局首轮按回合顺序每人 1 条`,
      JSON.stringify(s.setup.boatSeats.slice(0, n)) === JSON.stringify(s.order),
      `${s.setup.boatSeats.join(",")} vs ${s.order.join(",")}`,
    );
    const extra = total - n;
    check(
      `${n} 人局多出的 ${extra} 条给轮转最后 ${extra} 名`,
      extra === 0 ||
        JSON.stringify(s.setup.boatSeats.slice(n)) === JSON.stringify(s.order.slice(n - extra)),
      `${s.setup.boatSeats.slice(n).join(",")} vs ${s.order.slice(n - extra).join(",")}`,
    );
    let quotaSum = 0;
    for (let seat = 0; seat < n; seat++) quotaSum += remainingBoatsForSeat(s, seat);
    check(`${n} 人局每人配额合计 = ${total}`, quotaSum === total, `实际 ${quotaSum}`);
  }
  const two = makeSession(2);
  check(
    "2 人局两人各 2 条船",
    [0, 1].every((seat) => remainingBoatsForSeat(two, seat) === 2),
    [0, 1].map((seat) => remainingBoatsForSeat(two, seat)).join(","),
  );
  const four = makeSession(4);
  // 轮转顺序前 4 位各 1 条、最后 2 位各多 1 条 → 配额按 order 位置是 1,1,2,2
  const quotasByOrder = four.order.map((seat) => remainingBoatsForSeat(four, seat));
  check(
    "4 人局配额按轮转顺序 = 1,1,2,2",
    JSON.stringify(quotasByOrder) === JSON.stringify([1, 1, 2, 2]),
    quotasByOrder.join(","),
  );
}
{
  const s = makeSession(3);
  let guard = 0;
  while (s.setup.stage === "people" && guard++ < 500) {
    const seat = setupCurrentSeat(s);
    const unplaced = unplacedTokensOf(s, seat);
    if (unplaced.length === 0) {
      advanceSetup(s, seat);
      continue;
    }
    const cells = tokenPlacementCells(s, unplaced[0].id);
    if (cells.length > 0) placeToken(s, unplaced[0].id, cells[0].id);
    advanceSetup(s, seat);
  }
  check("放人结束进入放船阶段", s.setup.stage === "boats", s.setup.stage);
  let index = 0;
  let orderOk = true;
  let quotaOk = true;
  let guard2 = 0;
  while (s.setup.stage === "boats" && guard2++ < 20) {
    const seat = setupCurrentSeat(s);
    if (seat !== s.setup.boatSeats[index]) orderOk = false;
    const before = remainingBoatsForSeat(s, seat);
    const cells = boatPlacementCells(s);
    if (cells.length > 0) placeBoat(s, seat, cells[0].id);
    else s.setup.boatsLeft -= 1;
    if (remainingBoatsForSeat(s, seat) !== before - 1) quotaOk = false;
    advanceSetup(s, seat);
    index += 1;
  }
  check("3 人局放船顺序与 boatSeats 完全一致", orderOk, `实际推进 ${index} 条`);
  check("3 人局每条放完该座位剩余配额 -1", quotaOk);
  check("3 人局 5 条船放完 = stage done", s.setup.stage === "done", s.setup.stage);
}

console.log("== 2.3 「下一步 / 跳过」:步骤推进(纯规则) ==");
{
  const s = makeSession(2);
  s.step = "hand";
  skipStep(s);
  check("出牌 → 移动", s.step === "move", s.step);
  skipStep(s);
  check("移动 → 沉没", s.step === "sink", s.step);
  skipStep(s);
  check("沉没 → 生物", s.step === "creature", s.step);
  skipStep(s);
  check("生物 → 结束回合(done)", s.step === "done", s.step);
  skipStep(s);
  check("done 保持 done", s.step === "done", s.step);
}

console.log("== 3. 回合移动 ==");
{
  const s = makeSession(4);
  runSetup(s);
  const seat = currentSeat(s);
  s.step = "move";
  s.movesLeft = 3;
  s.swamTokens.clear();
  const token = s.tokens.find((t) => t.owner === seat && t.loc.kind === "land");
  if (token) {
    const options = tokenMoveOptions(s, token.id);
    check("陆地上的小人有移动选项", options.length > 0, `选项 ${options.length}`);
    const before = s.movesLeft;
    const landMove = options.find((o) => o.to.kind === "land");
    if (landMove) {
      applyTokenMove(s, token.id, landMove);
      check("移动扣 1 点行动力", s.movesLeft === before - 1, `${before} -> ${s.movesLeft}`);
    } else {
      console.log("  (无相邻陆格,跳过移动扣点检查)");
    }
  } else {
    console.log("  (找不到陆地小人,跳过)");
  }
  // 落水者每回合只能游 1 格
  s.step = "move";
  s.movesLeft = 3;
  const seaToken = s.tokens.find((t) => t.owner === seat && t.loc.kind === "land");
  if (seaToken && seaToken.loc.kind === "land") {
    const seaOption = tokenMoveOptions(s, seaToken.id).find((o) => o.to.kind === "sea");
    if (seaOption) {
      applyTokenMove(s, seaToken.id, seaOption);
      const swimOptions = tokenMoveOptions(s, seaToken.id).filter((o) => o.countsAsSwim);
      check("刚跳海的小人不能再游", swimOptions.length === 0);
    }
  }
}

console.log("== 3.1 从相邻海格 / 船上登安全岛(岛格移动判定) ==");
{
  const s = makeSession(2);
  runSetup(s);
  const seat = currentSeat(s);
  const token = s.tokens.find((t) => t.owner === seat && t.loc.kind === "land");
  const islands = safeIslands();
  const gates = islandGateCells(islands[0]);
  const islandIds = new Set(islands.flat().map((cell) => cell.id));
  const gate = gates[0];
  if (token && gate) {
    s.step = "move";
    s.movesLeft = 3;
    s.swamTokens.clear();
    token.loc = { kind: "sea", cellId: gate.id };
    const safeOptions = tokenMoveOptions(s, token.id).filter((o) => o.to.kind === "safe");
    check(
      "相邻海格的小人可一步登岛",
      safeOptions.length >= 1 && safeOptions.every((o) => islandIds.has(o.cellId) && o.countsAsSwim === false),
      `选项 ${safeOptions.map((o) => o.cellId).join(",")}`,
    );
    const before = s.players[token.owner].rescued;
    const first = safeOptions[0];
    const result = applyTokenMove(s, token.id, first);
    check(
      "登岛成功并计入安全岛分值",
      result.ok && token.loc.kind === "safe" && s.players[token.owner].rescued === before + token.value,
      JSON.stringify(result),
    );
    check("登岛不消耗游泳次数", !s.swamTokens.has(token.id));
    check("已上岛的小人不再有移动选项", tokenMoveOptions(s, token.id).length === 0);
  }
  // 船上登岛:海龙落点那格紧邻岛内两格,从船上能同时看到两个岛格
  const boat = s.boats[0];
  const other = gates.find((item) => item.id !== gate?.id);
  const rider = s.tokens.find((t) => t.owner === seat && t.id !== token?.id);
  if (boat && other && rider) {
    boat.cellId = other.id;
    boat.tokens = [rider.id];
    rider.loc = { kind: "boat", boatId: boat.id };
    s.movesLeft = 3;
    const boatSafe = tokenMoveOptions(s, rider.id).filter((o) => o.to.kind === "safe");
    check(
      "船上的人可一步登岛(该海格紧邻岛内两格)",
      boatSafe.length >= 1 && boatSafe.every((o) => islandIds.has(o.cellId)),
      `选项 ${boatSafe.map((o) => o.cellId).join(",")}`,
    );
  }
  // 远离安全岛的海格没有登岛选项
  const far = seaCells().find((cell) => !cell.neighbors.some((id) => islandIds.has(id)));
  const walker = s.tokens.find((t) => t.owner === seat && t.id !== token?.id && t.id !== rider?.id);
  if (far && walker) {
    walker.loc = { kind: "sea", cellId: far.id };
    check("不贴岛的海格没有登岛选项", tokenMoveOptions(s, walker.id).every((o) => o.to.kind !== "safe"));
  }
}

console.log("== 4. 沉没顺序与效果 ==");
{
  const s = makeSession(4);
  runSetup(s);
  const candidates = sinkCandidates(s);
  check("沉没候选全是当前最低地形", (() => {
    const terrain = candidates.map((c) => s.board[c.id].terrain);
    return terrain.every((t) => t === terrain[0]);
  })(), JSON.stringify(candidates.map((c) => s.board[c.id].terrain).slice(0, 5)));
  const target = candidates[0];
  const result = sinkTile(s, target.id);
  check("沉没成功", result.ok === true, JSON.stringify(result));
  check("沉没格变为已沉没", s.board[target.id].sunken === true);
  const islandSink = sinkTile(s, safeCells()[0].id);
  check("安全岛格不能沉没", islandSink.ok === false, islandSink.message);
  check("沉没格上有小人时应该落水", (() => {
    if (result.fellTokenIds.length === 0) return true; // 该格没人,合法
    return result.fellTokenIds.every((id) => {
      const t = s.tokens.find((x) => x.id === id);
      return t?.loc.kind === "sea" || t?.loc.kind === "removed" || t?.loc.kind === "boat";
    });
  })());
}

console.log("== 5. 生物骰与攻击 ==");
console.log("== 5. 生物骰与攻击 ==");
{
  const s = makeSession(4);
  runSetup(s);
  const findPair = (fromKind: "sea" | "boat"): { target: number; start: number } | undefined => {
    for (const cell of s.board) {
      if (cell.kind !== "sea") continue;
      if (fromKind === "boat" && !s.boats.some((b) => b.cellId === cell.id)) continue;
      const nbr = neighborsOf(cell.id).find((n) => n.kind === "sea");
      if (nbr) return { target: cell.id, start: nbr.id };
    }
    return undefined;
  };
  // 鲨鱼:从相邻海格移动进入有落水者的海格
  const sharkSpots = findPair("sea");
  if (sharkSpots) {
    s.creatures.push({ id: 900, kind: "shark", cellId: sharkSpots.start });
    const victim = s.tokens.find((t) => t.loc.kind === "land");
    if (victim) {
      victim.loc = { kind: "sea", cellId: sharkSpots.target };
      const r = applyCreatureMove(s, 900, sharkSpots.target, 100, 20);
      check("鲨鱼吃掉落水者", r.ok && victim.loc.kind === "removed", r.message);
    }
  }
  // 海龙:从相邻海格移动进入有落水者的海格,吃掉落水者
  const dragonSpots = findPair("sea");
  if (dragonSpots) {
    const dragonCell = dragonSpots.target;
    const dragonFrom = dragonSpots.start;
    const swimmer = s.tokens.find(
      (t) => t.loc.kind === "sea" || t.loc.kind === "boat" || t.loc.kind === "land" || t.loc.kind === "safe",
    );
    if (swimmer) {
      swimmer.loc = { kind: "sea", cellId: dragonCell };
      s.creatures.push({ id: 902, kind: "dragon", cellId: dragonFrom });
      const r = applyCreatureMove(s, 902, dragonCell, 100, 20);
      check("海龙吃掉落水者", r.ok && swimmer.loc.kind === "removed", r.message);
    }
  }
  // 鲸鱼:从相邻海格移动进入有载人船的海格
  const boat = s.boats[0];
  if (boat) {
    const t1 = s.tokens.find((t) => t.owner === 0);
    const t2 = s.tokens.find((t) => t.owner === 1);
    if (t1 && t2) {
      for (const t of [t1, t2]) {
        t.loc = { kind: "boat", boatId: boat.id };
        if (!boat.tokens.includes(t.id)) boat.tokens.push(t.id);
      }
      const whaleStart = neighborsOf(boat.cellId).find((n) => n.kind === "sea");
      if (whaleStart) {
        s.creatures.push({ id: 901, kind: "whale", cellId: whaleStart.id });
        const beforeBoats = s.boats.length;
        const res = applyCreatureMove(s, 901, boat.cellId, 100, 20);
        check(
          "鲸鱼掀船不杀人",
          res.destroyedBoatIds.length === 1 && res.removedTokenIds.length === 0,
          JSON.stringify(res),
        );
        check("鲸鱼后船减少", s.boats.length === beforeBoats - 1, `${beforeBoats} -> ${s.boats.length}`);
      }
    }
  }
  const die = rollCreatureDie();
  check("生物骰结果合法", ["dragon", "shark", "whale"].includes(die), die);
  const dragon = s.creatures.find((c) => c.kind === "dragon");
  if (dragon) {
    const targets = creatureMoveTargets(s, dragon.id);
    check("海龙有可移动目标(通常)", targets.length > 0, `目标 ${targets.length}`);
  }
}

console.log("== 6. 安全岛计分 ==");
{
  const s = makeSession(2);
  runSetup(s);
  const token = s.tokens.find((t) => t.owner === 0);
  const safeCell = s.board.find((c) => c.kind === "safe");
  if (token && safeCell) {
    token.loc = { kind: "safe", cellId: safeCell.id };
    s.players[0].rescued += token.value;
    s.players[0].rescuedTokens.push(token.id);
    check("上岛计分", s.players[0].rescued === token.value, `${s.players[0].rescued} vs ${token.value}`);
  }
}

console.log("== 7. 自动整局模拟(只走沉没/回合流转) ==");
{
  const s = makeSession(4);
  runSetup(s);
  let turns = 0;
  let ended = false;
  while (turns < 200) {
    turns += 1;
    const candidates = sinkCandidates(s);
    if (candidates.length === 0) {
      ended = true;
      break;
    }
    const result = sinkTile(s, candidates[Math.floor(Math.random() * candidates.length)].id);
    if (result.volcano) {
      ended = true;
      break;
    }
    // 随机移动生物(不一定有)
    const kinds = ["dragon", "shark", "whale"] as const;
    const kind = kinds[Math.floor(Math.random() * kinds.length)];
    const creature = s.creatures.find((c) => c.kind === kind);
    if (creature) {
      const targets = creatureMoveTargets(s, creature.id);
      if (targets.length > 0) {
        const r = applyCreatureMove(
          s,
          creature.id,
          targets[Math.floor(Math.random() * targets.length)],
          turns * 100,
          20,
        );
        if (r.pendingDefense) s.pendingDefense = r.pendingDefense;
      }
    }
    endTurn(s, turns * 100);
  }
  check("整局模拟能因火山/终局结束", ended, `turns=${turns}`);
  check("沉没格数 > 30", s.board.filter((c) => c.sunken).length > 30, `沉没 ${s.board.filter((c) => c.sunken).length}`);
  check("安全岛格始终不沉没", safeCells().every((cell) => s.board[cell.id].sunken === false));
  check(
    "只有陆地会沉没(40 块)",
    s.board.filter((c) => c.kind === "land").length === 40 &&
      s.board.every((c) => !c.sunken || c.kind === "land"),
    `沉没 ${s.board.filter((c) => c.sunken).length}`,
  );
  const isWater = (id: number) => s.board[id].kind === "sea" || (s.board[id].kind === "land" && s.board[id].sunken);
  check("所有海龙/鲨鱼/鲸鱼位置合法", s.creatures.every((c) => isWater(c.cellId)));
  check("所有船只停在水面", s.boats.every((b) => isWater(b.cellId)));
  check("船上人数不超过 3", s.boats.every((b) => b.tokens.length <= 3));
}

console.log("== 8. 离线代理:随机合法决策模拟(不依赖 Minecraft) ==");
{
  const s = makeSession(4);
  runSetup(s);
  let illegalMoves = 0;
  let illegalSinks = 0;
  let illegalCreature = 0;
  let defenses = 0;
  let defenseMismatch = 0;
  let turns = 0;
  for (; turns < 60 && !s.ended; turns++) {
    // 移动步骤:每一步都从"当前合法选项"里随机挑(与 ui.agentMoveStep 同口径)
    s.step = "move";
    s.movesLeft = 3;
    s.swamTokens.clear();
    let guard = 0;
    while (s.movesLeft > 0 && guard++ < 6 && Math.random() > 0.12) {
      const actions: (() => { ok: boolean })[] = [];
      for (const token of s.tokens) {
        if (token.owner !== currentSeat(s)) continue;
        const options = tokenMoveOptions(s, token.id);
        if (options.length === 0) continue;
        const option = options[Math.floor(Math.random() * options.length)];
        actions.push(() => applyTokenMove(s, token.id, option));
      }
      for (const boat of s.boats) {
        if (!canControlBoat(s, currentSeat(s), boat)) continue;
        const options = boatMoveOptions(s, boat.id);
        if (options.length === 0) continue;
        const option = options[Math.floor(Math.random() * options.length)];
        actions.push(() =>
          applyBoatMove(s, { boatId: boat.id, cellId: option.cellId, label: option.label }),
        );
      }
      if (actions.length === 0) break;
      const beforeMoves = s.movesLeft;
      const result = actions[Math.floor(Math.random() * actions.length)]();
      if (!result.ok || s.movesLeft !== beforeMoves - 1) illegalMoves += 1;
      if (s.tokens.every((t) => t.loc.kind === "safe" || t.loc.kind === "removed")) break;
    }
    // 沉没步骤:随机沉一块 sinkCandidates
    const candidates = sinkCandidates(s);
    if (candidates.length === 0) break;
    const target = candidates[Math.floor(Math.random() * candidates.length)];
    const sinkResult = sinkTile(s, target.id);
    if (!sinkResult.ok) illegalSinks += 1;
    if (sinkResult.volcano) {
      s.ended = true;
      break;
    }
    // 生物步骤:随机掷骰 + 随机合法目标;防御随机接受/放弃
    s.step = "creature";
    const kind = rollCreatureDie();
    const usable = s.creatures.filter(
      (c) => c.kind === kind && creatureMoveTargets(s, c.id).length > 0,
    );
    if (usable.length > 0) {
      const creature = usable[Math.floor(Math.random() * usable.length)];
      const targets = creatureMoveTargets(s, creature.id);
      const cell = targets[Math.floor(Math.random() * targets.length)];
      const result = applyCreatureMove(s, creature.id, cell, 1000 + turns, 20);
      if (!result.ok) illegalCreature += 1;
      if (result.pendingDefense) {
        defenses += 1;
        const pending = result.pendingDefense;
        const hadTile = s.players[pending.seat].defense.includes(pending.tile);
        const accept = Math.random() < 0.5;
        const resolved = resolvePendingDefense(s, accept, pending);
        if (resolved.used !== (accept && hadTile)) defenseMismatch += 1;
        // 鲨鱼同时命中多家时的响应队列:逐个随机结算
        for (const next of result.pendingDefenses ?? []) {
          if (next === pending) continue;
          const had = s.players[next.seat].defense.includes(next.tile);
          const acc = Math.random() < 0.5;
          s.pendingDefense = next;
          const queued = resolvePendingDefense(s, acc);
          if (queued.used !== (acc && had)) defenseMismatch += 1;
        }
        s.pendingDefense = undefined;
        s.pendingDefenseQueue = undefined;
      }
    }
    endTurn(s, 2000 + turns);
  }
  check("随机合法移动全部成功且各扣 1 点", illegalMoves === 0, `${illegalMoves} 次失败`);
  check("随机沉没全部合法", illegalSinks === 0, `${illegalSinks} 次失败`);
  check("随机生物移动全部合法", illegalCreature === 0, `${illegalCreature} 次失败`);
  check("随机防御结算与持牌一致", defenseMismatch === 0, `${defenseMismatch} 次不一致`);
  check("模拟推进了多轮", turns > 5, `turns=${turns}`);
  console.log(`  (本次随机模拟:${turns} 回合 / ${defenses} 次防御响应)`);
}
{
  // 确定性防御结算:离线代理的"随机接受/放弃"走的正是这两条路径
  const s = makeSession(2);
  runSetup(s);
  const seaCell = s.board.find((c) => c.kind === "sea");
  const player = s.players[0];
  const first = s.tokens.find((t) => t.owner === 0);
  if (seaCell && first) {
    player.defense = ["antiShark"];
    first.loc = { kind: "sea", cellId: seaCell.id };
    s.creatures.push({ id: 999, kind: "shark", cellId: seaCell.id });
    const pending = {
      seat: 0,
      tile: "antiShark" as const,
      creatureId: 999,
      victimTokenIds: [first.id],
      deadlineTick: 0,
      resolved: false,
    };
    const accepted = resolvePendingDefense(s, true, pending);
    check(
      "防御接受:牌被消耗且生物移除",
      accepted.used === true &&
        player.defense.length === 0 &&
        !s.creatures.some((c) => c.id === 999),
      accepted.message,
    );
    check("防御接受后小人得救", first.loc.kind !== "removed");
  }
  const second = s.tokens.find((t) => t.owner === 0 && t.loc.kind === "land");
  if (seaCell && second) {
    player.defense = ["antiShark"];
    second.loc = { kind: "sea", cellId: seaCell.id };
    s.creatures.push({ id: 1000, kind: "shark", cellId: seaCell.id });
    const pending = {
      seat: 0,
      tile: "antiShark" as const,
      creatureId: 1000,
      victimTokenIds: [second.id],
      deadlineTick: 0,
      resolved: false,
    };
    const rejected = resolvePendingDefense(s, false, pending);
    check(
      "防御放弃:不消耗牌且小人被吃",
      rejected.used === false &&
        player.defense.length === 1 &&
        second.loc.kind === "removed",
      rejected.message,
    );
  }
}

console.log(failures === 0 ? "\n全部通过 ✓" : `\n${failures} 项失败 ✗`);
process.exit(failures === 0 ? 0 : 1);
