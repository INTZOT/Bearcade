#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# ============================================================
# 逃离亚特兰蒂斯(Atlantis)棋盘布局生成器
# ------------------------------------------------------------
# 生成 src/data/board-layout.json,并做完整几何自检(不合格不写文件)。
#
# 棋盘几何(由需求方给定):
#   - 13 行(北 → 南),每行格子数 [7,10,11,10,11,12,11,12,11,10,11,10,7]
#   - 每个基础格 = 2×2 方块;第 r 行占 z ∈ [zBase+2r, zBase+2r+2),zBase = -13
#   - 行内水平居中:第 r 行 x ∈ [-w, +w),第 c 列 x ∈ [-w+2c, -w+2c+2)
#   - 相邻行宽度差为奇数(±1 或首尾 ±3),居中后错开 1 格;上方/下方
#     各按"x 区间是否重叠"判定邻接,内部格因此是 6 邻接
#   - 棋盘 133 格 = 40 陆(中部 7 行)+ 93 海;棋盘内**没有**安全岛
#
# 安全岛(需求方修正:岛在棋盘外):
#   - 4 座岛,每座 2 格,分别位于第 2/3 行与第 11/12 行(index 1,2 与 10,11)
#     的棋盘左/右外侧:每格 x0 = -(行宽+2)(左)或 行宽(右),z 与所在行相同
#   - 每座岛的两格分别紧邻这两行最左/最右的"上岸海格"(x0 = ∓行宽),
#     两格彼此相邻,组成一座独立的 2 格岛(与棋盘同高,同一套六邻接)
#   - 每座岛固定有一格上岸海格同时紧邻岛内两格(靠棋盘外沿/角落的那格),
#     海龙初始落点就在这一格(判定见 src/board.ts islandDragonCells)
#
# 汇总:133 棋盘格(40 陆 + 93 海)+ 8 岛格 = 141 格。
#
# 用法(任意工作目录均可):
#   <python> tools/gen_board_layout.py
# ============================================================
from __future__ import annotations

import json
import sys
from collections import Counter, deque
from pathlib import Path

# ---- 与 src/board-config.ts 严格一致的几何常量 ----
ROW_WIDTHS = [7, 10, 11, 10, 11, 12, 11, 12, 11, 10, 11, 10, 7]
LAND_COUNTS = [0, 0, 0, 4, 5, 8, 6, 8, 5, 4, 0, 0, 0]
ROW_COUNT = len(ROW_WIDTHS)
CELL_SIZE = 2
FLOOR_Y = 63
ROW_Z_BASE = -13
CENTER_ROW = 6
CENTER_COL = 5
# 安全岛所在的两对行:(上岛, 下岛);与 src/board-config.ts 的 SAFE_ISLAND_ROWS 一致
SAFE_ISLAND_ROW_PAIRS = ((1, 2), (10, 11))
# 准备/操作平台(棋盘南侧,13×7),与 src/board-config.ts 的 PREP_PLATFORM 一致
PREP_PLATFORM = {"x0": -6, "x1": 6, "z0": 16, "z1": 22}
# 灯柱(四角装饰)高度:灯柱顶 = FLOOR_Y + 3
LAMP_TOP_Y = FLOOR_Y + 3

EXPECTED_BOARD_CELLS = 133
EXPECTED_ISLANDS = 4
EXPECTED_ISLAND_CELLS = 8
EXPECTED_CELLS = EXPECTED_BOARD_CELLS + EXPECTED_ISLAND_CELLS
EXPECTED_LAND = 40
EXPECTED_SAFE = EXPECTED_ISLAND_CELLS
EXPECTED_SEA = EXPECTED_BOARD_CELLS - EXPECTED_LAND

# 全部地板(棋盘 + 安全岛)的方块范围:岛格 x0 = -(11+2) / 11 → 方块 x ∈ [-13, 12]
EXPECTED_X_RANGE = (-13, 12)
EXPECTED_Z_RANGE = (ROW_Z_BASE, ROW_Z_BASE + ROW_COUNT * CELL_SIZE - 1)

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "src" / "data" / "board-layout.json"


# ------------------------------------------------------------
# 布局构建
# ------------------------------------------------------------

def land_columns(row: int) -> list[int]:
    """第 row 行的陆地列号:整行居中,中轴线行特殊(中心格恒为海,3+3)。"""
    width = ROW_WIDTHS[row]
    count = LAND_COUNTS[row]
    if count == 0:
        return []
    if row == CENTER_ROW:
        # w=11、(w-L) 为奇数无法整除,按规格固定:左 2,3,4 + 右 6,7,8
        return [2, 3, 4, 6, 7, 8]
    start = (width - count) // 2
    if (width - count) % 2 != 0:
        raise ValueError(f"第 {row} 行 (w-L) 不是偶数,规格需要特殊处理")
    return list(range(start, start + count))


def build_board_cells() -> tuple[list[dict], list[list[int]]]:
    """构建棋盘 133 格(带 id / 行 / 列 / 类型 / 西北角方块坐标)。"""
    cells: list[dict] = []
    rows: list[list[int]] = []
    for row in range(ROW_COUNT):
        width = ROW_WIDTHS[row]
        lands = set(land_columns(row))
        row_ids: list[int] = []
        for col in range(width):
            cell = {
                "id": len(cells),
                "row": row,
                "col": col,
                "kind": "land" if col in lands else "sea",
                # 行内居中:x 的起点为 -w + 2c
                "x0": -width + CELL_SIZE * col,
                "z0": ROW_Z_BASE + CELL_SIZE * row,
                "neighbors": [],
                "isCenter": row == CENTER_ROW and col == CENTER_COL,
            }
            cells.append(cell)
            row_ids.append(cell["id"])
        rows.append(row_ids)
    return cells, rows


def island_specs() -> list[list[dict]]:
    """4 座安全岛 × 2 格的坐标规格(顺序:上左、上右、下左、下右)。

    每座岛的两格分别落在这一对行的窄行 / 宽行上,横向位置 = 该行最左/最右
    "上岸海格"(x0 = ∓行宽)再向外挪一格,即左 x0 = -(行宽+2)、右 x0 = 行宽。
    这样两格既各自紧邻对应的上岸海格,又彼此相邻(行差 1、x 差 1)。
    """
    islands: list[list[dict]] = []
    for pair in SAFE_ISLAND_ROW_PAIRS:
        for side in (-1, 1):
            group: list[dict] = []
            for row in sorted(pair):
                width = ROW_WIDTHS[row]
                x0 = -(width + CELL_SIZE) if side < 0 else width
                group.append(
                    {
                        "row": row,
                        "col": (x0 + width) // CELL_SIZE,  # 左 -1 / 右 行宽
                        "x0": x0,
                    }
                )
            islands.append(group)
    return islands


def build_cells() -> tuple[list[dict], list[list[int]], list[list[int]]]:
    """构建全部 141 格:棋盘 133 格 + 棋盘外 8 个安全岛格。"""
    cells, rows = build_board_cells()
    islands: list[list[int]] = []
    for island_index, group in enumerate(island_specs()):
        island_ids: list[int] = []
        for spec in group:
            cell = {
                "id": len(cells),
                "row": spec["row"],
                "col": spec["col"],
                "kind": "safe",
                "island": island_index,
                "x0": spec["x0"],
                "z0": ROW_Z_BASE + CELL_SIZE * spec["row"],
                "neighbors": [],
                "isCenter": False,
            }
            cells.append(cell)
            island_ids.append(cell["id"])
        islands.append(island_ids)
    return cells, rows, islands


def x_overlaps(a: dict, b: dict) -> bool:
    """两个格子的 x 区间是否重叠(重叠即上下行相邻)。"""
    return max(a["x0"], b["x0"]) < min(a["x0"] + CELL_SIZE, b["x0"] + CELL_SIZE)


def link_neighbors(cells: list[dict]) -> None:
    """建立六邻接,棋盘格与岛格用同一套几何规则:

    - 同一行:两格 x 区间刚好相接(x0 相差 2)→ 左右相邻;
    - 相邻行:两格 x 区间重叠 ≥ 1 格(错开 1 格)→ 上下相邻;
    - 结果按 id 升序。
    """
    by_row: dict[int, list[int]] = {}
    for cell in cells:
        by_row.setdefault(cell["row"], []).append(cell["id"])
    for row_ids in by_row.values():
        row_ids.sort(key=lambda cell_id: cells[cell_id]["x0"])

    for row_ids in by_row.values():
        for index, cell_id in enumerate(row_ids):
            cell = cells[cell_id]
            neighbors: set[int] = set()
            if index > 0:
                left = cells[row_ids[index - 1]]
                if left["x0"] + CELL_SIZE == cell["x0"]:
                    neighbors.add(left["id"])
            if index + 1 < len(row_ids):
                right = cells[row_ids[index + 1]]
                if cell["x0"] + CELL_SIZE == right["x0"]:
                    neighbors.add(right["id"])
            for near_row in (cell["row"] - 1, cell["row"] + 1):
                for other_id in by_row.get(near_row, []):
                    if x_overlaps(cell, cells[other_id]):
                        neighbors.add(other_id)
            cell["neighbors"] = sorted(neighbors)


# ------------------------------------------------------------
# 自检
# ------------------------------------------------------------

def bfs(start: int, cells: list[dict], allowed: set[int] | None = None) -> set[int]:
    """从 start 出发的连通分量(allowed 为空视为全图)。"""
    if allowed is not None and start not in allowed:
        return set()
    seen = {start}
    queue = deque([start])
    while queue:
        current = queue.popleft()
        for neighbor in cells[current]["neighbors"]:
            if neighbor in seen:
                continue
            if allowed is not None and neighbor not in allowed:
                continue
            seen.add(neighbor)
            queue.append(neighbor)
    return seen


def safe_islands(cells: list[dict]) -> list[list[int]]:
    """安全岛:安全格按邻接关系分组成岛(每座应恰好 2 格,共 4 座)。"""
    safe_ids = {cell["id"] for cell in cells if cell["kind"] == "safe"}
    groups: list[list[int]] = []
    seen: set[int] = set()
    for cell in cells:
        if cell["kind"] != "safe" or cell["id"] in seen:
            continue
        group = sorted(bfs(cell["id"], cells, safe_ids))
        seen.update(group)
        groups.append(group)
    groups.sort(key=lambda group: (cells[group[0]]["row"], cells[group[0]]["col"]))
    return groups


def gateways(cells: list[dict], island: list[int]) -> list[int]:
    """某座岛的上岸海格:与岛格相邻的全部海格(按行、列排序,应为 2 个)。"""
    ids: set[int] = set()
    for cell_id in island:
        for neighbor in cells[cell_id]["neighbors"]:
            if cells[neighbor]["kind"] == "sea":
                ids.add(neighbor)
    return sorted(ids, key=lambda cell_id: (cells[cell_id]["row"], cells[cell_id]["col"]))


def dragon_gateway(cells: list[dict], island: list[int]) -> int | None:
    """该岛固定刷海龙的那格上岸海格:同时紧邻岛内两格的那一格。

    每座岛的 2 格岛正好形成"一内一外":靠棋盘外沿/角落的上岸海格与岛内两格
    都相邻,另一格只与其中一格相邻。取"与两格都相邻"的那格,4 座岛方位统一。
    """
    both = [
        gate_id
        for gate_id in gateways(cells, island)
        if all(gate_id in cells[member]["neighbors"] for member in island)
    ]
    return both[0] if len(both) == 1 else None


def interior_ids(cells: list[dict], rows: list[list[int]]) -> list[int]:
    """内部格:同行左右都有邻格,且上下行都有邻格(外轮廓之外)。

    内部格必须是 6 邻接(上 2 + 下 2 + 左右 2)。
    """
    result: list[int] = []
    for row_index, row_ids in enumerate(rows):
        if row_index == 0 or row_index == ROW_COUNT - 1:
            continue
        for col_index, cell_id in enumerate(row_ids):
            if col_index == 0 or col_index + 1 == len(row_ids):
                continue
            above = [n for n in cells[cell_id]["neighbors"] if cells[n]["row"] == row_index - 1]
            below = [n for n in cells[cell_id]["neighbors"] if cells[n]["row"] == row_index + 1]
            if len(above) == 2 and len(below) == 2:
                result.append(cell_id)
    return result


def content_bounds(cells: list[dict]) -> dict:
    """地图实际内容的包围盒(全部地板 + 1 格屏障圈 + 平台 1 格栏杆 + 灯柱)。"""
    min_x = min(cell["x0"] for cell in cells) - 1
    max_x = max(cell["x0"] for cell in cells) + CELL_SIZE - 1 + 1
    min_z = min(cell["z0"] for cell in cells) - 1
    max_z = max(cell["z0"] for cell in cells) + CELL_SIZE - 1 + 1
    return {
        "x0": min(min_x, PREP_PLATFORM["x0"] - 1),
        "x1": max(max_x, PREP_PLATFORM["x1"] + 1),
        "y0": FLOOR_Y - 1,
        "y1": LAMP_TOP_Y,
        "z0": min(min_z, PREP_PLATFORM["z0"] - 1),
        "z1": max(max_z, PREP_PLATFORM["z1"] + 1),
    }


def template_bounds(bounds: dict) -> dict:
    """模板捕获范围 = 内容包围盒外扩 1 格边距(与 board-config.ts 同一算法)。"""
    return {
        "from": {"x": bounds["x0"] - 1, "y": bounds["y0"] - 1, "z": bounds["z0"] - 1},
        "to": {"x": bounds["x1"] + 1, "y": bounds["y1"] + 1, "z": bounds["z1"] + 1},
    }


def run_checks(
    cells: list[dict],
    rows: list[list[int]],
    islands: list[list[int]],
) -> list[dict]:
    checks: list[dict] = []

    def add(title: str, ok: bool, lines: list[str]) -> None:
        checks.append({"title": title, "ok": ok, "lines": lines})

    kind_counts = Counter(cell["kind"] for cell in cells)
    board_ids = [cell_id for row in rows for cell_id in row]
    board_set = set(board_ids)
    board_cells = [cells[cell_id] for cell_id in board_ids]
    island_ids = [cell_id for group in islands for cell_id in group]
    widths = [len(row) for row in rows]
    row_land = [sum(1 for cell_id in row if cells[cell_id]["kind"] == "land") for row in rows]
    degrees = Counter(len(cell["neighbors"]) for cell in cells)
    degree_total = sum(degrees.values())

    # 1) 行格数
    add(
        "行格数(北 → 南)",
        widths == ROW_WIDTHS,
        [
            " ".join(str(width) for width in widths),
            f"棋盘合计 {len(board_ids)} 格 · 规格 ROW_WIDTHS={ROW_WIDTHS}",
        ],
    )

    # 2) 类别统计
    add(
        "类别统计",
        len(cells) == EXPECTED_CELLS
        and len(board_ids) == EXPECTED_BOARD_CELLS
        and kind_counts["land"] == EXPECTED_LAND
        and kind_counts["safe"] == EXPECTED_SAFE
        and kind_counts["sea"] == EXPECTED_SEA,
        [
            f"棋盘 {len(board_ids)} 格(陆 {kind_counts['land']} / 海 {kind_counts['sea']})"
            f" + 安全岛 {kind_counts['safe']} 格 = 合计 {len(cells)} 格",
            f"期望 棋盘 {EXPECTED_BOARD_CELLS} + 岛 {EXPECTED_SAFE} = {EXPECTED_CELLS}"
            f",陆 {EXPECTED_LAND} / 海 {EXPECTED_SEA}",
        ],
    )

    # 3) 陆地块数与每行块数
    add(
        "陆地块",
        row_land == LAND_COUNTS and kind_counts["land"] == EXPECTED_LAND,
        [
            "每行:" + " ".join(str(count) for count in row_land) + f"(共 {kind_counts['land']})",
            "规格 LAND_COUNTS=" + " ".join(str(count) for count in LAND_COUNTS),
            "陆地行:" + "、".join(str(i + 1) for i, count in enumerate(row_land) if count > 0),
        ],
    )

    # 4) 邻接度数分布
    add(
        "邻接度数分布(度数 → 格数)",
        True,
        [
            " · ".join(f"{degree} → {degrees[degree]}" for degree in sorted(degrees))
            + f"(合计 {degree_total})",
        ],
    )

    # 5) 邻接对称 + id 连续性
    asymmetric: list[str] = []
    for cell in cells:
        for neighbor in cell["neighbors"]:
            if not (0 <= neighbor < len(cells)) or cell["id"] not in cells[neighbor]["neighbors"]:
                asymmetric.append(f"{cell['id']}→{neighbor}")
    ids_ok = [cell["id"] for cell in cells] == list(range(len(cells)))
    add(
        "邻接对称 / id 连续",
        not asymmetric and ids_ok,
        [
            "邻接关系双向一致" if not asymmetric else f"非对称 {len(asymmetric)} 处:{asymmetric[:8]}",
            f"id 为 0..{len(cells) - 1} 连续" if ids_ok else "id 不连续",
        ],
    )

    # 6) 全图连通
    component = bfs(0, cells)
    add(
        "连通性",
        len(component) == len(cells),
        [f"全图从 0 号格可达 {len(component)}/{len(cells)} 格(岛格经上岸海格与棋盘相连)"],
    )

    # 7) 陆地连通
    land_ids = {cell["id"] for cell in cells if cell["kind"] == "land"}
    land_component = bfs(min(land_ids), cells, land_ids)
    add(
        "陆地连通",
        len(land_component) == len(land_ids),
        [f"陆地可达 {len(land_component)}/{len(land_ids)} 块"],
    )

    # 8) 安全岛:棋盘内没有 safe,4 座岛各 2 格且都在棋盘外
    groups = safe_islands(cells)
    group_ids = sorted(cell_id for group in groups for cell_id in group)
    # JSON 的 islands 段必须与"按邻接分出来的岛"一致,且每格的 island 序号与所在岛一致
    json_islands_ok = sorted(
        sorted(group) for group in islands
    ) == sorted(sorted(group) for group in groups) and all(
        cells[cell_id]["island"] == island_index
        for island_index, group in enumerate(islands)
        for cell_id in group
    )
    island_lines: list[str] = []
    islands_ok = (
        len(groups) == EXPECTED_ISLANDS
        and len(group_ids) == EXPECTED_SAFE
        and group_ids == sorted(island_ids)
        and json_islands_ok
        and not any(cells[cell_id]["kind"] == "safe" for cell_id in board_set)
    )
    for index, group in enumerate(groups):
        members = [cells[cell_id] for cell_id in group]
        coords = " ".join(f"(r{m['row'] + 1},c{m['col']},x{m['x0']})" for m in members)
        outside_ok = all(
            member["col"] in (-1, ROW_WIDTHS[member["row"]])
            and member["x0"] in (-(ROW_WIDTHS[member["row"]] + CELL_SIZE), ROW_WIDTHS[member["row"]])
            and member["row"] in SAFE_ISLAND_ROW_PAIRS[0] + SAFE_ISLAND_ROW_PAIRS[1]
            for member in members
        )
        not_on_board = all(member["id"] not in board_set for member in members)
        pair_ok = len(group) == 2 and members[1]["id"] in members[0]["neighbors"]
        kinds_ok = all(
            cells[neighbor]["kind"] in ("sea", "safe")
            for member in members
            for neighbor in member["neighbors"]
        )
        gates = gateways(cells, group)
        gate_ok = len(gates) == 2 and all(cells[gate]["kind"] == "sea" for gate in gates)
        touch_ok = all(any(cells[gate]["id"] in member["neighbors"] for gate in gates) for member in members)
        island_ok = (
            len(group) == 2
            and outside_ok
            and not_on_board
            and pair_ok
            and kinds_ok
            and gate_ok
            and touch_ok
        )
        islands_ok = islands_ok and island_ok
        island_lines.append(
            f"岛 {index + 1}:{coords} · 棋盘外 {outside_ok} · 两格相邻 {pair_ok} "
            f"· 邻居均为海/岛 {kinds_ok} · 上岸海格 {gate_ok} · 各自紧邻上岸海格 {touch_ok} "
            f"→ {'OK' if island_ok else '异常'}"
        )
    island_lines.insert(
        0,
        f"共 {len(groups)} 座岛 · {len(group_ids)} 格 · 棋盘内 safe 格 "
        f"{sum(1 for cell_id in board_set if cells[cell_id]['kind'] == 'safe')} 个(应为 0)",
    )
    add("安全岛(棋盘外 4 座 × 2 格)", islands_ok, island_lines)

    # 9) 海龙落点:每座岛固定那格"与岛内两格都相邻"的上岸海格
    dragon_gates = [dragon_gateway(cells, group) for group in groups]
    dragon_lines: list[str] = []
    dragons_ok = len(dragon_gates) == EXPECTED_ISLANDS and all(
        gate is not None for gate in dragon_gates
    )
    for index, (group, gate) in enumerate(zip(groups, dragon_gates)):
        members_both = [
            cell_id
            for cell_id in (gateways(cells, group) if gate is None else [gate])
            if all(cell_id in cells[member]["neighbors"] for member in group)
        ]
        both_ok = gate is not None and len(members_both) == 1
        kind_ok = gate is not None and cells[gate]["kind"] == "sea"
        dragons_ok = dragons_ok and both_ok and kind_ok
        dragon_lines.append(
            f"岛 {index + 1}:海龙落点 "
            + (
                f"格 {gate}(r{cells[gate]['row'] + 1},c{cells[gate]['col']},x{cells[gate]['x0']})"
                if gate is not None
                else "无"
            )
            + f" · 唯一紧邻岛内两格 {both_ok} · 海格 {kind_ok}"
        )
    unique_ok = len([gate for gate in dragon_gates if gate is not None]) == len(
        {gate for gate in dragon_gates if gate is not None}
    )
    dragon_lines.append(f"4 个落点互不重复 {unique_ok}(第 5 条由 session.ts 按原全盘分散算法补齐)")
    add("海龙初始落点(每岛 1 条)", dragons_ok and unique_ok, dragon_lines)

    # 10) 中轴线中心格
    center = [cell for cell in cells if cell["isCenter"]]
    center_ok = (
        len(center) == 1
        and center[0]["row"] == CENTER_ROW
        and center[0]["col"] == CENTER_COL
        and center[0]["kind"] == "sea"
        and center[0]["id"] in board_set
    )
    add(
        "中轴线中心格",
        center_ok,
        [
            f"isCenter 共 {len(center)} 个:"
            + " ".join(f"(r{c['row'] + 1},c{c['col']}) {c['kind']}" for c in center)
            + f" · 期望第 {CENTER_ROW + 1} 行第 {CENTER_COL + 1} 列为海",
        ],
    )

    # 11) 内部格 6 邻接
    interiors = interior_ids(cells, rows)
    bad_interiors = [cell_id for cell_id in interiors if len(cells[cell_id]["neighbors"]) != 6]
    add(
        "内部格 6 邻接",
        not bad_interiors,
        [
            f"内部格 {len(interiors)} 个,全部 6 邻接" if not bad_interiors
            else f"异常内部格:{bad_interiors[:10]}",
        ],
    )

    # 12) 坐标范围 / 行内排布
    xs = [cell["x0"] for cell in cells]
    zs = [cell["z0"] for cell in cells]
    x_range = (min(xs), max(xs) + CELL_SIZE - 1)
    z_range = (min(zs), max(zs) + CELL_SIZE - 1)
    # 棋盘行内:第 c 列 x0 必须等于 -w + 2c;第 r 行 z0 必须等于 ROW_Z_BASE + 2r
    layout_ok = all(
        [cells[cell_id]["x0"] for cell_id in rows[row]]
        == [-ROW_WIDTHS[row] + CELL_SIZE * c for c in range(len(rows[row]))]
        and all(cells[cell_id]["z0"] == ROW_Z_BASE + CELL_SIZE * row for cell_id in rows[row])
        for row in range(ROW_COUNT)
    )
    # 岛格:z 与所在行对齐;x0 = -(行宽+2)(左)/ 行宽(右);列号为 -1 / 行宽
    island_layout_ok = all(
        cells[cell_id]["z0"] == ROW_Z_BASE + CELL_SIZE * cells[cell_id]["row"]
        and cells[cell_id]["x0"]
        in (-(ROW_WIDTHS[cells[cell_id]["row"]] + CELL_SIZE), ROW_WIDTHS[cells[cell_id]["row"]])
        and cells[cell_id]["col"]
        in (-1, ROW_WIDTHS[cells[cell_id]["row"]])
        for cell_id in island_ids
    )
    add(
        "坐标范围 / 行内排布",
        x_range == EXPECTED_X_RANGE
        and z_range == EXPECTED_Z_RANGE
        and layout_ok
        and island_layout_ok,
        [
            f"x ∈ [{x_range[0]}, {x_range[1]}](宽 {x_range[1] - x_range[0] + 1} 格,含安全岛)",
            f"z ∈ [{z_range[0]}, {z_range[1]}](深 {z_range[1] - z_range[0] + 1} 格)",
            "棋盘行内 x0 = -w + 2c、行 z0 = zBase + 2r" if layout_ok else "行内排布与居中规则不符",
            "岛格 z 对齐所在行、x0 = -(w+2)/w、col = -1/w" if island_layout_ok else "岛格坐标不符",
        ],
    )

    # 13) 模板/常加载范围
    bounds = content_bounds(cells)
    template = template_bounds(bounds)
    sizes = {
        "x": template["to"]["x"] - template["from"]["x"] + 1,
        "y": template["to"]["y"] - template["from"]["y"] + 1,
        "z": template["to"]["z"] - template["from"]["z"] + 1,
    }
    add(
        "模板 / 常加载范围",
        all(size <= 64 for size in sizes.values()),
        [
            f"内容包围盒 x[{bounds['x0']},{bounds['x1']}] y[{bounds['y0']},{bounds['y1']}] "
            f"z[{bounds['z0']},{bounds['z1']}]",
            f"模板 from ({template['from']['x']},{template['from']['y']},{template['from']['z']}) "
            f"→ to ({template['to']['x']},{template['to']['y']},{template['to']['z']})"
            f" = {sizes['x']}×{sizes['y']}×{sizes['z']}(上限 64×384×64)",
            "常加载区域直接取内容包围盒(不含边距),已覆盖安全岛与外围屏障",
        ],
    )

    # 14) 棋盘/岛格互相不重叠
    overlaps: list[str] = []
    for i, a in enumerate(cells):
        for b in cells[i + 1:]:
            if a["z0"] == b["z0"] and x_overlaps(a, b):
                overlaps.append(f"{a['id']}↔{b['id']}")
    add(
        "格子不重叠",
        not overlaps,
        [f"{len(cells)} 格两两不重叠(同 z 行的 x 区间互不重叠)"
         if not overlaps else f"重叠 {len(overlaps)} 处:{overlaps[:8]}"],
    )

    return checks


# ------------------------------------------------------------
# 输出 JSON
# ------------------------------------------------------------

def build_meta(cells: list[dict], rows: list[list[int]], islands: list[list[int]]) -> dict:
    """JSON 的 meta 段(统计 + 棋盘范围 + 模板范围)。"""
    kind_counts = Counter(cell["kind"] for cell in cells)
    template = template_bounds(content_bounds(cells))
    return {
        "rowCount": ROW_COUNT,
        "cellSize": CELL_SIZE,
        "floorY": FLOOR_Y,
        "boardCellCount": sum(len(row) for row in rows),
        "cellCount": len(cells),
        "landCount": kind_counts["land"],
        "seaCount": kind_counts["sea"],
        "safeCount": kind_counts["safe"],
        "islandCount": len(islands),
        "zBase": ROW_Z_BASE,
        "templateFrom": template["from"],
        "templateTo": template["to"],
    }


def dump_json(cells: list[dict], rows: list[list[int]], islands: list[list[int]]) -> str:
    """手写缩进,让每行/每格各占一行(便于 review 与 diff),随后再解析回来校验。"""
    meta = build_meta(cells, rows, islands)

    lines: list[str] = ["{"]
    lines.append('  "meta": {')
    meta_items = list(meta.items())
    for index, (key, value) in enumerate(meta_items):
        comma = "," if index + 1 < len(meta_items) else ""
        rendered = json.dumps(value, ensure_ascii=False)
        lines.append(f'    "{key}": {rendered}{comma}')
    lines.append("  },")

    lines.append('  "rows": [')
    for index, row in enumerate(rows):
        comma = "," if index + 1 < len(rows) else ""
        lines.append(f"    {json.dumps(row)}{comma}")
    lines.append("  ],")

    lines.append('  "islands": [')
    for index, group in enumerate(islands):
        comma = "," if index + 1 < len(islands) else ""
        lines.append(f"    {json.dumps(group)}{comma}")
    lines.append("  ],")

    lines.append('  "cells": [')
    for index, cell in enumerate(cells):
        comma = "," if index + 1 < len(cells) else ""
        lines.append(f"    {json.dumps(cell, ensure_ascii=False, separators=(', ', ': '))}{comma}")
    lines.append("  ]")
    lines.append("}")
    return "\n".join(lines) + "\n"


def write_output(cells: list[dict], rows: list[list[int]], islands: list[list[int]]) -> None:
    text = dump_json(cells, rows, islands)
    # 回读校验:必须与内存对象完全一致,防止手写缩进拼坏 JSON
    parsed = json.loads(text)
    expected = {
        "meta": build_meta(cells, rows, islands),
        "rows": rows,
        "islands": islands,
        "cells": cells,
    }
    if parsed != expected:
        raise RuntimeError("生成的 JSON 回读与内存数据不一致")
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(text, encoding="utf-8", newline="\n")


# ------------------------------------------------------------
# 主流程
# ------------------------------------------------------------

def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass

    cells, rows, islands = build_cells()
    link_neighbors(cells)
    checks = run_checks(cells, rows, islands)

    print("=" * 66)
    print("逃离亚特兰蒂斯(Atlantis)· 棋盘布局生成")
    print("=" * 66)
    for index, check in enumerate(checks, start=1):
        mark = "✓" if check["ok"] else "✗"
        print(f"\n[{index}] {check['title']}  {mark}")
        for line in check["lines"]:
            print(f"    {line}")

    failed = [check for check in checks if not check["ok"]]
    print("\n" + "-" * 66)
    if failed:
        print(f"自检未通过({len(failed)}/{len(checks)} 项),未写出 JSON:")
        for check in failed:
            print(f"  ✗ {check['title']}")
        return 1

    write_output(cells, rows, islands)
    print(f"自检全部通过({len(checks)}/{len(checks)} 项)")
    print(f"已写出:{OUT_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
