#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# ============================================================
# 逃离亚特兰蒂斯(Atlantis)棋盘布局俯视预览图
# ------------------------------------------------------------
# 读取 src/data/board-layout.json,按 16px/方块 放大绘制每个 2×2 基础格:
#   - 海:浅蓝两色按 (x+z) 奇偶交替(与 map.ts 的铺法一致)
#   - 陆地:随机示例地形(沙滩 / 森林 / 山地,固定随机种子)
#   - 安全岛:白底 + 金块标记 + 金色描边
#   - 中心海格:深蓝双环标记
# 另画行号、每格 id、准备平台位置与图例。
#
# 输出:tools/preview/board.png(控制台打印绝对路径)
# 用法:<python> tools/board_preview.py
# ============================================================
from __future__ import annotations

import json
import random
import sys
from collections import Counter
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
LAYOUT_PATH = ROOT / "src" / "data" / "board-layout.json"
OUT_PATH = Path(__file__).resolve().parent / "preview" / "board.png"

# ---- 与 src/board-config.ts 一致的场地常量(仅本图使用)----
PREP_PLATFORM = {"x0": -6, "x1": 6, "z0": 16, "z1": 22}
FLOOR_Y = 63
PREP_SPAWN = (0, FLOOR_Y + 1, 19)

# ---- 画布参数 ----
P = 16  # 每个方块 16px(一格 2×2 = 32px)
PAD_L = 78  # 左侧行号区
PAD_T = 74  # 顶部标题区
PAD_R = 36
PAD_B = 168  # 底部图例区
TERRAIN_SEED = 20261101

# ---- 配色(与自定义方块贴图保持一致)----
BG = (250, 249, 246)
SEA_A = (17, 52, 70)
SEA_B = (26, 72, 90)
SEA_BORDER = (118, 214, 230)
SAFE = (244, 236, 208)
SAFE_GOLD = (226, 184, 72)
GRID = (78, 96, 112)
TEXT = (32, 42, 52)
MUTED = (108, 120, 132)
CENTER_MARK = (22, 48, 86)
PLATFORM_BG = (233, 230, 222)
PLATFORM_FLOOR = (214, 209, 198)
PLATFORM_EDGE = (150, 144, 132)

TERRAIN_COLORS = {
    "beach": (232, 220, 168),
    "forest": (78, 116, 56),
    "mountain": (140, 146, 152),
}
TERRAIN_NAMES = {"beach": "沙滩", "forest": "森林", "mountain": "山地"}
TERRAIN_NAMES_EN = {"beach": "beach", "forest": "forest", "mountain": "mountain"}

FONT_REG = "C:/Windows/Fonts/msyh.ttc"
FONT_BOLD = "C:/Windows/Fonts/msyhbd.ttc"
FONT_FALLBACK = "C:/Windows/Fonts/simhei.ttf"


def clamp(value: float) -> int:
    return max(0, min(255, int(round(value))))


def shade(color: tuple[int, int, int], delta: int) -> tuple[int, int, int]:
    return (clamp(color[0] + delta), clamp(color[1] + delta), clamp(color[2] + delta))


def luminance(color: tuple[int, int, int]) -> float:
    return 0.299 * color[0] + 0.587 * color[1] + 0.114 * color[2]


CJK_OK = any(Path(path).exists() for path in (FONT_REG, FONT_FALLBACK))


def t(zh: str, en: str) -> str:
    """没有中文字体时退回英文标签。"""
    return zh if CJK_OK else en


_FONT_CACHE: dict[tuple[int, bool], ImageFont.FreeTypeFont | ImageFont.ImageFont] = {}


def font(size: int, bold: bool = False):
    key = (size, bold)
    cached = _FONT_CACHE.get(key)
    if cached is not None:
        return cached
    candidates = (FONT_BOLD, FONT_REG) if bold else (FONT_REG, FONT_FALLBACK)
    loaded = None
    for path in candidates:
        if not Path(path).exists():
            continue
        try:
            loaded = ImageFont.truetype(path, size)
            break
        except OSError:
            continue
    if loaded is None:
        loaded = ImageFont.load_default(size=size)
    _FONT_CACHE[key] = loaded
    return loaded


def draw_text(draw, x, y, text, text_font, fill, align="center") -> None:
    """按 bbox 精确定位的文字绘制(bitmap 字体也安全)。"""
    box = draw.textbbox((0, 0), text, font=text_font)
    width = box[2] - box[0]
    height = box[3] - box[1]
    if align == "center":
        x -= width / 2
    elif align == "right":
        x -= width
    y -= height / 2
    draw.text((x - box[0], y - box[1]), text, font=text_font, fill=fill)


def load_layout() -> dict:
    if not LAYOUT_PATH.exists():
        raise SystemExit(
            f"找不到布局文件:{LAYOUT_PATH}\n请先运行 tools/gen_board_layout.py"
        )
    with LAYOUT_PATH.open(encoding="utf-8") as handle:
        return json.load(handle)


def assign_terrain(cells: list[dict]) -> dict[int, str]:
    """给陆地块分配示例地形(固定随机种子,便于对照)。"""
    rng = random.Random(TERRAIN_SEED)
    terrain: dict[int, str] = {}
    for cell in cells:
        if cell["kind"] != "land":
            continue
        roll = rng.random()
        if roll < 0.34:
            terrain[cell["id"]] = "beach"
        elif roll < 0.72:
            terrain[cell["id"]] = "forest"
        else:
            terrain[cell["id"]] = "mountain"
    return terrain


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass

    layout = load_layout()
    cells: list[dict] = layout["cells"]
    rows: list[list[int]] = layout["rows"]
    terrain = assign_terrain(cells)

    kind_counts = Counter(cell["kind"] for cell in cells)
    terrain_counts = Counter(terrain.values())

    # ---- 棋盘方块范围 ----
    x_min = min(cell["x0"] for cell in cells)
    x_max = max(cell["x0"] for cell in cells) + 1
    z_min = min(cell["z0"] for cell in cells)
    z_max = max(cell["z0"] for cell in cells) + 1
    z_draw_max = PREP_PLATFORM["z1"] + 1  # 画到平台栏杆底边

    board_w = (x_max - x_min + 1) * P
    board_h = (z_max - z_min + 1) * P
    full_h = (z_draw_max - z_min + 1) * P

    width = PAD_L + board_w + PAD_R
    height = PAD_T + full_h + PAD_B

    image = Image.new("RGB", (width, height), BG)
    draw = ImageDraw.Draw(image)

    def px_x(block_x: int) -> int:
        return PAD_L + (block_x - x_min) * P

    def px_z(block_z: int) -> int:
        return PAD_T + (block_z - z_min) * P

    # ---- 标题 ----
    draw_text(
        draw, PAD_L, 26, t("逃离亚特兰蒂斯 · 棋盘布局预览", "Atlantis - board layout preview"),
        font(20, bold=True), TEXT, align="left",
    )
    draw_text(
        draw,
        PAD_L,
        50,
        t(
            f"{len(rows)} 行 · {len(cells)} 格(陆 {kind_counts['land']} / 海 {kind_counts['sea']}"
            f" / 岛 {kind_counts['safe']})· 每格 2×2 方块 · 16px/方块",
            f"{len(rows)} rows x {len(cells)} cells (land {kind_counts['land']}, sea "
            f"{kind_counts['sea']}, safe {kind_counts['safe']}) - 16px per block",
        ),
        font(11),
        MUTED,
        align="left",
    )
    draw_text(
        draw, PAD_L + board_w, 66,
        t("↑ 北 north", "^ north"), font(10, bold=True), MUTED, align="right",
    )

    # ---- 准备平台(棋盘南侧)----
    rail_l = px_x(PREP_PLATFORM["x0"] - 1)
    rail_t = px_z(PREP_PLATFORM["z0"] - 1)
    rail_r = px_x(PREP_PLATFORM["x1"] + 1) + P - 1
    rail_b = px_z(PREP_PLATFORM["z1"] + 1) + P - 1
    draw.rectangle([rail_l, rail_t, rail_r, rail_b], fill=PLATFORM_BG, outline=PLATFORM_EDGE)

    floor_l = px_x(PREP_PLATFORM["x0"])
    floor_t = px_z(PREP_PLATFORM["z0"])
    floor_r = px_x(PREP_PLATFORM["x1"]) + P - 1
    floor_b = px_z(PREP_PLATFORM["z1"]) + P - 1
    draw.rectangle(
        [floor_l, floor_t, floor_r, floor_b], fill=PLATFORM_FLOOR, outline=PLATFORM_EDGE
    )

    platform_cx = (floor_l + floor_r) / 2
    platform_cy = (floor_t + floor_b) / 2
    draw_text(
        draw, platform_cx, platform_cy - 16,
        t("准备 / 操作平台 13×7", "prep platform 13x7"), font(11, bold=True), TEXT,
    )
    draw_text(
        draw, platform_cx, platform_cy + 2,
        f"PREP_SPAWN ({PREP_SPAWN[0]}, {PREP_SPAWN[1]}, {PREP_SPAWN[2]})",
        font(10), TEXT,
    )
    draw_text(
        draw, platform_cx, platform_cy + 18,
        t("地板 y=63 · 玩家脚底 y=64", "floor y=63, feet y=64"), font(9), MUTED,
    )

    # ---- 棋盘与平台之间的间隙标注 ----
    gap_cy = (px_z(z_max - 1) + P + px_z(PREP_PLATFORM["z0"] - 1)) / 2
    draw_text(
        draw, PAD_L + board_w / 2, gap_cy,
        t(
            "棋盘与平台之间隔 3 格(靠传送 / 实体落位)",
            "3-block gap between board and platform",
        ),
        font(9),
        MUTED,
    )

    # ---- 逐格绘制 ----
    id_font = font(10)
    for cell in cells:
        x0 = cell["x0"]
        z0 = cell["z0"]
        kind = cell["kind"]
        accent = (1 if x0 < 0 else 0, 1 if z0 < 0 else 0)
        base_color = (
            SEA_A
            if kind == "sea"
            else SAFE
            if kind == "safe"
            else TERRAIN_COLORS[terrain[cell["id"]]]
        )
        for dx in (0, 1):
            for dz in (0, 1):
                block_x = x0 + dx
                block_z = z0 + dz
                left = px_x(block_x)
                top = px_z(block_z)
                if kind == "sea":
                    fill = SEA_A if (block_x + block_z) % 2 == 0 else SEA_B
                elif kind == "land":
                    fill = shade(TERRAIN_COLORS[terrain[cell["id"]]], 8 if (dx + dz) % 2 == 0 else -8)
                else:
                    fill = SAFE_GOLD if (dx, dz) == accent else SAFE
                draw.rectangle([left, top, left + P - 1, top + P - 1], fill=fill)
                # 2×2 子块的分隔高光(俯视像一块块拼起来的方块)
                draw.line([left, top, left + P - 1, top], fill=shade(fill, 24))
                draw.line([left, top, left, top + P - 1], fill=shade(fill, 24))
                draw.line(
                    [left, top + P - 1, left + P - 1, top + P - 1], fill=shade(fill, -18)
                )
                draw.line([left + P - 1, top, left + P - 1, top + P - 1], fill=shade(fill, -18))

        cell_l = px_x(x0)
        cell_t = px_z(z0)
        cell_r = cell_l + 2 * P - 1
        cell_b = cell_t + 2 * P - 1
        if kind == "sea":
            # 海底棋盘方块:2×2 拼成一块带青蓝边框的棋盘格
            draw.rectangle(
                [cell_l + 1, cell_t + 1, cell_r - 1, cell_b - 1],
                outline=SEA_BORDER,
                width=2,
            )
        draw.rectangle([cell_l, cell_t, cell_r, cell_b], outline=GRID)
        if kind == "safe":
            draw.rectangle(
                [cell_l + 1, cell_t + 1, cell_r - 1, cell_b - 1],
                outline=SAFE_GOLD,
                width=2,
            )

        cx = cell_l + P
        cy = cell_t + P
        if cell["isCenter"]:
            draw.ellipse([cx - 15, cy - 15, cx + 15, cy + 15], outline=CENTER_MARK, width=1)
            draw.ellipse([cx - 12, cy - 12, cx + 12, cy + 12], outline=CENTER_MARK, width=2)
        text_fill = TEXT if luminance(base_color) > 132 else (255, 255, 255)
        draw_text(draw, cx, cy, str(cell["id"]), id_font, text_fill)

    # ---- 行号 ----
    for row, ids in enumerate(rows):
        z0 = cells[ids[0]]["z0"]
        row_cy = px_z(z0) + P
        draw_text(
            draw, PAD_L - 12, row_cy - 7, f"r{row}", font(11, bold=True), TEXT, align="right"
        )
        draw_text(
            draw, PAD_L - 12, row_cy + 6,
            t(f"第{row + 1}行", f"row {row + 1}"), font(8), MUTED, align="right",
        )

    # ---- 图例 ----
    legend_top = PAD_T + full_h + 14
    draw_text(
        draw, 24, legend_top, t("图例", "Legend"), font(12, bold=True), TEXT, align="left"
    )
    draw_text(
        draw, 58, legend_top,
        t(
            f"格内数字 = board-layout.json 的 cell id · 陆地示例地形种子 {TERRAIN_SEED}",
            f"cell number = cell id · terrain seed {TERRAIN_SEED}",
        ),
        font(9),
        MUTED,
        align="left",
    )
    legend_items: list[tuple[str, tuple[int, int, int], str]] = [
        (t("海面(海底棋盘方块,2×2 带边框)", "sea (two blues by x+z)"), SEA_A, "sea"),
        (
            t(f"陆地·沙滩薄片(示例 ×{terrain_counts['beach']})", f"land beach x{terrain_counts['beach']}"),
            TERRAIN_COLORS["beach"],
            "flat",
        ),
        (
            t(f"陆地·森林薄片(示例 ×{terrain_counts['forest']})", f"land forest x{terrain_counts['forest']}"),
            TERRAIN_COLORS["forest"],
            "flat",
        ),
        (
            t(f"陆地·山地薄片(示例 ×{terrain_counts['mountain']})", f"land mountain x{terrain_counts['mountain']}"),
            TERRAIN_COLORS["mountain"],
            "flat",
        ),
        (t("安全岛(白底 + 金块标记)", "safe island (white + gold)"), SAFE, "safe"),
        (t("中轴线中心海格 isCenter", "center sea cell"), SEA_A, "center"),
        (t("准备平台(南侧操作席)", "prep platform"), PLATFORM_FLOOR, "flat"),
    ]
    row_height = 26
    for index, (label, color, kind) in enumerate(legend_items):
        column = index // 4
        line = index % 4
        left = 24 + column * 232
        top = legend_top + 22 + line * row_height
        swatch = [left, top - 8, left + 16, top + 8]
        if kind == "center":
            draw.rectangle(swatch, fill=SEA_A, outline=GRID)
            draw.ellipse([left + 2, top - 6, left + 14, top + 6], outline=CENTER_MARK, width=2)
        else:
            draw.rectangle(swatch, fill=color, outline=GRID)
            if kind == "safe":
                draw.rectangle(swatch, outline=SAFE_GOLD, width=2)
        draw_text(draw, left + 24, top, label, font(10), TEXT, align="left")

    # ---- 页脚 ----
    footer = t(
        f"棋盘方块 x ∈ [{x_min}, {x_max - 1}] · z ∈ [{z_min}, {z_max - 1}]"
        f" · 地板 y={FLOOR_Y} · 棋子脚底 y={FLOOR_Y + 1} · 行号 r0..r12 自北向南",
        f"board x [{x_min}, {x_max - 1}] z [{z_min}, {z_max - 1}] - floor y={FLOOR_Y} "
        f"- rows r0..r12 north to south",
    )
    draw_text(draw, 24, height - 22, footer, font(9), MUTED, align="left")

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    image.save(OUT_PATH)

    print("=" * 62)
    print("逃离亚特兰蒂斯 · 棋盘预览图")
    print("=" * 62)
    print(f"数据来源:{LAYOUT_PATH}")
    print(f"行数 {len(rows)} · 格数 {len(cells)}")
    print(
        f"类别:land {kind_counts['land']} · safe {kind_counts['safe']} · sea {kind_counts['sea']}"
    )
    print(
        "陆地示例地形:"
        + " · ".join(f"{TERRAIN_NAMES[k]} {terrain_counts[k]}" for k in ("beach", "forest", "mountain"))
    )
    print(f"每行格数:{' '.join(str(len(row)) for row in rows)}")
    print(f"图片尺寸:{width}×{height}px(16px/方块)")
    print(f"已生成:{OUT_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
