#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""《逃离亚特兰蒂斯》自定义物品生成器:图标贴图 + 行为包物品定义 + 图标 atlas。

用法(在本包目录 Atlantis-逃离亚特兰蒂斯/ 下运行):
    python tools/gen_item_icons.py

产物(全部由本脚本生成,不依赖任何外部素材):
    items/<短名>.item.json                       # 17 个行为包物品定义
                                                 # (7 手牌/防御牌 + 航海日志 + 望远镜
                                                 #  + 小船 + 下一步 + 6 个分值小人)
    resource-pack/textures/items/<短名>.png      # 12 张 32×32 RGBA 图标(透明背景)
    resource-pack/textures/item_texture.json     # 图标 atlas(12 个 key)
    tools/preview/items_all.png                  # 带名称标签的总览图(仅供人眼检查)

视觉规范:32×32 像素风、统一 #1a1a1a 深色描边(由 alpha 膨胀自动生成,四邻域 1px)、
透明背景、每种物品一族主色,便于在物品栏里一眼区分。

准备阶段放置小人用的 6 个「分值小人」物品(bearcade:atlantis_token_1..6):
**6 件物品共用同一张中性灰小人剪影图标**(不体现分值/颜色,避免别人从手持图标看出分值);
分值只保留在 display_name 里(如 "§e小人 · 分值 3"),只有持有者看自己快捷栏可见。
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

# ---------------------------------------------------------------- 路径与常量

ROOT = Path(__file__).resolve().parent.parent  # Atlantis-逃离亚特兰蒂斯/
ITEMS_DIR = ROOT / "items"
RP_TEXTURES = ROOT / "resource-pack" / "textures"
ICON_DIR = RP_TEXTURES / "items"
ATLAS_PATH = RP_TEXTURES / "item_texture.json"
PREVIEW_DIR = ROOT / "tools" / "preview"
PREVIEW_PATH = PREVIEW_DIR / "items_all.png"

SIZE = 32  # 图标边长(像素)
OUTLINE = (26, 26, 26, 255)  # #1a1a1a 统一描边色
SWING_EVENT = "bearcade:atlantis_swing"  # 统一的 on_use 事件名(脚本侧靠 itemUse 识别)


def rgba(hex_str: str, alpha: int = 255) -> tuple[int, int, int, int]:
    """#rrggbb -> RGBA 元组。"""
    h = hex_str.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), alpha)


# ---------------------------------------------------------------- 调色板

TEAL = rgba("#2fb5a6")  # 海豚主色(蓝绿)
TEAL_DARK = rgba("#1d7d78")
TEAL_LIGHT = rgba("#7ce3d4")
CREAM = rgba("#dcf6f0")

WIND_WHITE = rgba("#f2f7fb")  # 顺风:白
WIND_COOL = rgba("#b9d2e6")  # 顺风:冷灰蓝阴影

PURPLE = rgba("#8a4fd0")  # 驱策海龙:紫
PURPLE_DARK = rgba("#5c2f96")
PURPLE_LIGHT = rgba("#b98cf2")
EYE_WHITE = rgba("#f4f8ff")
TOOTH = rgba("#efe6cf")

SHARK = rgba("#7b8894")  # 鲨鱼:灰
SHARK_DARK = rgba("#454f59")
SHARK_LIGHT = rgba("#b6c2cd")

WHALE = rgba("#63b8e8")  # 鲸鱼:浅蓝
WHALE_DARK = rgba("#3a86b8")
WHALE_BELLY = rgba("#e6f6ff")

SILVER = rgba("#c8d3dd")  # 盾牌:银
SILVER_DARK = rgba("#93a1ae")
SILVER_LIGHT = rgba("#eef4f9")
RED = rgba("#d7413a")  # 防:斜杠红
RED_DARK = rgba("#8d211c")

BROWN = rgba("#6b4520")  # 航海日志:深棕
BROWN_DARK = rgba("#42290f")
BROWN_LIGHT = rgba("#8d6033")
PAGE = rgba("#efe2c4")
PAGE_LINE = rgba("#c9b489")
GOLD = rgba("#e9c34f")  # 金饰 / 铃铛
GOLD_DARK = rgba("#a8801c")
GOLD_LIGHT = rgba("#fbe791")

ARROW = rgba("#eef4fb")  # 驱策类物品的白色箭头

# 望远镜(局内操作物品):黄铜镜筒 + 蓝色镜片
BRASS = rgba("#d9a83f")
BRASS_DARK = rgba("#8a5f18")
BRASS_LIGHT = rgba("#f7dc95")
LENS = rgba("#63c8f2")
LENS_DARK = rgba("#2b6f9e")
LENS_GLINT = rgba("#e9f9ff")

# 分值小人:6 件共用一张中性灰剪影(不体现分值/颜色)
TOKEN_GRAY = rgba("#9aa3ab")
TOKEN_GRAY_DARK = rgba("#6f787f")
TOKEN_GRAY_LIGHT = rgba("#c3cad0")

# 放船物品:木色船身 + 海水
HULL = rgba("#b5793a")
HULL_DARK = rgba("#7a4a1c")
HULL_LIGHT = rgba("#e0a765")
WATER = rgba("#57b9e0")
WATER_LIGHT = rgba("#bfeaff")

# 「下一步 / 跳过」:金色箭头 + 起跳竖条
STEP_GOLD = rgba("#f2c94c")
STEP_GOLD_DARK = rgba("#a8801c")
STEP_GOLD_LIGHT = rgba("#fbe791")


# ---------------------------------------------------------------- 像素画布


class Canvas:
    """32×32 像素画布:所有笔刷按像素中心判定,无抗锯齿,保证硬边像素风。"""

    def __init__(self, size: int = SIZE):
        self.size = size
        self.img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        self.px = self.img.load()

    # ---- 基础笔刷 ----

    def put(self, x: int, y: int, color) -> None:
        if 0 <= x < self.size and 0 <= y < self.size:
            self.px[x, y] = color

    def rect(self, x0: float, y0: float, x1: float, y1: float, color) -> None:
        """实心矩形,坐标按像素下标、闭区间。"""
        for y in range(int(round(y0)), int(round(y1)) + 1):
            for x in range(int(round(x0)), int(round(x1)) + 1):
                self.put(x, y, color)

    def disc(self, cx: float, cy: float, r: float, color) -> None:
        """实心圆;cx/cy 为像素中心坐标系(像素 x 的中心 = x + 0.5)。"""
        if r <= 0:
            return
        lo_x = int(math.floor(cx - r))
        hi_x = int(math.ceil(cx + r))
        lo_y = int(math.floor(cy - r))
        hi_y = int(math.ceil(cy + r))
        for y in range(lo_y, hi_y + 1):
            for x in range(lo_x, hi_x + 1):
                dx = x + 0.5 - cx
                dy = y + 0.5 - cy
                if dx * dx + dy * dy <= r * r:
                    self.put(x, y, color)

    def poly(self, pts, color) -> None:
        """实心多边形(奇偶规则),pts 为像素中心坐标。"""
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        for y in range(int(math.floor(min(ys))), int(math.ceil(max(ys))) + 1):
            for x in range(int(math.floor(min(xs))), int(math.ceil(max(xs))) + 1):
                if _point_in_poly(x + 0.5, y + 0.5, pts):
                    self.put(x, y, color)

    def ellipse(self, cx: float, cy: float, rx: float, ry: float, color) -> None:
        """实心椭圆(轴对齐)。"""
        for y in range(int(math.floor(cy - ry)), int(math.ceil(cy + ry)) + 1):
            for x in range(int(math.floor(cx - rx)), int(math.ceil(cx + rx)) + 1):
                dx = (x + 0.5 - cx) / rx
                dy = (y + 0.5 - cy) / ry
                if dx * dx + dy * dy <= 1.0:
                    self.put(x, y, color)

    def band(self, pts, radius: float, color, radius_end: float | None = None) -> None:
        """沿折线铺一条粗细可渐变的笔画(逐点盖圆盘,端点自然圆头)。"""
        pts = [(float(p[0]), float(p[1])) for p in pts]
        if radius_end is None:
            radius_end = radius
        seg = [math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1)]
        total = sum(seg) or 1.0
        steps = max(2, int(total / 0.35) + 1)
        for s in range(steps + 1):
            t = s / steps
            target = t * total
            acc = 0.0
            for i, length in enumerate(seg):
                if target <= acc + length or i == len(seg) - 1:
                    u = 0.0 if length == 0 else (target - acc) / length
                    x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * u
                    y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u
                    self.disc(x, y, radius + (radius_end - radius) * t, color)
                    break
                acc += length

    def arc(
        self,
        cx: float,
        cy: float,
        radius: float,
        a1: float,
        a2: float,
        thickness: float,
        color,
    ) -> None:
        """圆弧带:a1/a2 为角度(度,0°=+x,顺时针为正),thickness 为半宽。"""
        steps = max(3, int(abs(a2 - a1) * 1.2))
        for i in range(steps + 1):
            rad = math.radians(a1 + (a2 - a1) * i / steps)
            self.disc(cx + radius * math.cos(rad), cy + radius * math.sin(rad), thickness, color)


def _point_in_poly(x: float, y: float, pts) -> bool:
    """奇偶规则判断点是否在多边形内。"""
    inside = False
    n = len(pts)
    j = n - 1
    for i in range(n):
        xi, yi = pts[i]
        xj, yj = pts[j]
        if (yi > y) != (yj > y):
            if x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                inside = not inside
        j = i
    return inside


def with_outline(layer: Image.Image, radius: int = 1, color=OUTLINE) -> Image.Image:
    """在图层不透明区域外扩一圈深色描边(alpha 膨胀),返回合成后的新图。"""
    grown = layer.getchannel("A").filter(ImageFilter.MaxFilter(radius * 2 + 1))
    outline = Image.new("RGBA", layer.size, color)
    outline.putalpha(grown)
    out = Image.new("RGBA", layer.size, (0, 0, 0, 0))
    out.alpha_composite(outline)
    out.alpha_composite(layer)
    return out


# ---------------------------------------------------------------- 手牌:海豚


def draw_dolphin() -> Image.Image:
    """海豚:蓝绿海豚剪影(跃起姿态,尾鳍在左下、吻部指向右上)。"""
    c = Canvas()
    spine = [
        (6.4, 16.4),
        (8.6, 13.8),
        (11.8, 11.4),
        (15.6, 9.8),
        (19.4, 9.0),
        (22.4, 9.0),
        (24.2, 9.6),
    ]

    # 尾鳍(先画,根部被躯干压住)
    c.poly([(7.8, 15.0), (2.2, 11.8), (4.4, 14.8), (2.8, 18.4), (7.6, 16.8)], TEAL_DARK)
    # 躯干:沿脊线三段渐变笔画,形成头尾细、中段饱满的流线型
    c.band(spine[0:3], 1.5, TEAL, radius_end=3.2)
    c.band(spine[2:5], 3.2, TEAL, radius_end=3.0)
    c.band(spine[4:7], 3.0, TEAL, radius_end=1.7)
    # 背鳍(后掠三角)
    c.poly([(13.4, 10.6), (11.4, 4.4), (13.6, 5.0), (17.8, 10.2)], TEAL_DARK)
    # 胸鳍
    c.poly([(14.8, 12.2), (11.6, 17.0), (16.4, 13.6)], TEAL_DARK)
    # 吻部(细长喙)
    c.poly([(22.8, 8.0), (29.4, 9.7), (22.8, 11.2)], TEAL)
    # 背脊高光 + 腹部亮面(都落在躯干内部,只做明暗不改轮廓)
    c.band([(x, y - 1.2) for x, y in spine[1:6]], 0.65, TEAL_LIGHT)
    c.band([(x, y + 1.5) for x, y in spine[1:6]], 0.95, CREAM)
    # 眼睛
    c.disc(21.8, 8.2, 0.85, OUTLINE)
    # 两滴水花,点出"落水者游动"的语境
    c.disc(26.8, 13.6, 0.6, TEAL_LIGHT)
    c.disc(28.6, 16.6, 0.5, TEAL_LIGHT)
    return with_outline(c.img)


# ---------------------------------------------------------------- 手牌:顺风


def draw_wind() -> Image.Image:
    """顺风:三道白色风息(自左下往右上的弧形流线,中段最粗、两端收细)+ 冷蓝阴影。

    不做闭合卷钩:32px 下卷钩会被 1px 描边糊死,流线反而更像"一阵风"。
    """
    strokes = [
        ([(3.4, 13.2), (9.6, 8.6), (15.6, 6.6), (21.4, 6.8)], 0.5, 1.55, 0.85),
        ([(6.0, 19.6), (12.4, 15.0), (18.4, 13.0), (24.6, 13.4)], 0.45, 1.45, 0.8),
        ([(8.6, 26.0), (14.6, 22.6), (20.4, 21.2)], 0.4, 1.15, 0.65),
    ]

    def swoosh(color, dx, dy, shrink):
        for pts, r0, r1, r2 in strokes:
            q = [(x + dx, y + dy) for x, y in pts]
            mid = len(q) // 2
            c.band(q[: mid + 1], max(0.1, r0 - shrink), color, radius_end=max(0.1, r1 - shrink))
            c.band(q[mid:], max(0.1, r1 - shrink), color, radius_end=max(0.1, r2 - shrink))

    c = Canvas()
    # 阴影层右下偏移,再盖回白层 ⇒ 笔画下缘留一道冷蓝,增强立体感
    swoosh(WIND_COOL, 0.75, 0.8, 0.05)
    swoosh(WIND_WHITE, -0.15, -0.15, 0.2)
    return with_outline(c.img)


# ---------------------------------------------------------------- 驱策类公共箭头


def draw_move_arrow(c: Canvas) -> None:
    """驱策类物品共用的白色"向右移动"箭头(落在画面底部的独立区域)。"""
    y = 26.2
    c.band([(12.0, y), (23.8, y)], 1.35, ARROW)
    c.poly([(29.4, y), (23.6, y - 3.3), (23.6, y + 3.3)], ARROW)


# ---------------------------------------------------------------- 手牌:驱策海龙


def draw_move_dragon() -> Image.Image:
    """驱策海龙:紫色龙头侧面剪影(长吻、张开的嘴、两支粗根后掠角)+ 底部白色箭头。

    整颗头用同一个紫色成一块"剪影",靠张开的上下颌 + 利齿 + 眼睛认出是龙;
    头角与头部同色、根部加宽压进头骨,避免看起来像两根飘着的细棍。
    """
    c = Canvas()
    # 脖子 + 头骨 + 上颌(一条连续轮廓,底边即上唇)
    c.poly(
        [
            (6.4, 19.2),
            (6.9, 13.6),
            (8.7, 9.8),
            (10.8, 7.0),
            (14.2, 5.0),
            (18.6, 4.6),
            (22.2, 5.8),
            (25.4, 7.6),
            (28.0, 9.6),
            (28.9, 11.6),
            (26.4, 12.4),
            (22.0, 12.2),
            (18.0, 11.6),
            (14.0, 11.2),
            (10.4, 12.2),
            (8.2, 14.4),
        ],
        PURPLE,
    )
    # 下颌:向下张开,与上颌之间形成前宽后窄的嘴缝(描边后即嘴线)
    c.poly(
        [
            (10.8, 14.4),
            (16.6, 15.2),
            (21.6, 16.6),
            (26.0, 18.0),
            (24.6, 19.6),
            (19.2, 20.0),
            (14.4, 19.2),
            (10.4, 17.4),
        ],
        PURPLE_DARK,
    )
    # 两支后掠头角:细长、彼此留缝,不糊成一顶"帽子"
    c.poly([(10.6, 7.2), (4.6, 1.2), (6.8, 0.8), (12.6, 5.4)], PURPLE)
    c.poly([(8.9, 10.4), (2.8, 4.6), (4.8, 3.8), (10.8, 8.2)], PURPLE)
    # 颊下小倒刺(贴在下颌后方,不单独成条)
    c.poly([(10.6, 17.6), (5.4, 17.0), (9.8, 19.4)], PURPLE_DARK)
    # 眉脊高光 + 眼睛 + 竖瞳
    c.band([(13.4, 6.8), (17.4, 5.8), (21.2, 6.8)], 0.55, PURPLE_LIGHT)
    c.poly([(18.2, 8.4), (21.2, 9.0), (21.0, 10.4), (18.0, 9.8)], EYE_WHITE)
    c.rect(19.4, 9.0, 20.2, 10.0, OUTLINE)
    # 利齿:上颌四颗朝下(越靠前越长),下颌两颗朝上
    for x, y, h in ((15.4, 12.0, 2.4), (18.4, 12.6, 2.8), (21.4, 13.4, 3.0), (24.2, 14.4, 2.8)):
        c.poly([(x - 0.7, y), (x + 0.7, y), (x, y + h)], TOOTH)
    for x, y, h in ((17.2, 15.4, 1.8), (20.4, 16.4, 2.0)):
        c.poly([(x - 0.7, y), (x + 0.7, y), (x, y - h)], TOOTH)
    # 鼻孔
    c.disc(26.4, 10.8, 0.55, OUTLINE)
    draw_move_arrow(c)
    return with_outline(c.img)


# ---------------------------------------------------------------- 手牌:驱策鲨鱼


def draw_move_shark() -> Image.Image:
    """驱策鲨鱼:灰黑鲨鱼背鳍破水 + 底部白色箭头。"""
    c = Canvas()
    # 鲨鱼背破水:扁椭圆 + 顶边亮线,让背鳍有"从水里长出来"的落点
    c.ellipse(14.2, 21.8, 8.8, 2.1, SHARK_DARK)
    c.band([(6.4, 19.9), (14.2, 19.4), (21.8, 19.9)], 0.42, SHARK)
    # 背鳍:前缘陡、后缘内凹、顶端尖锐
    c.poly([(9.6, 20.0), (12.0, 11.4), (15.6, 3.8), (17.6, 8.2), (18.8, 13.4), (20.2, 20.0)], SHARK)
    # 前缘高光 + 后缘暗部
    c.band([(10.6, 19.2), (12.6, 11.6), (15.6, 4.8)], 0.8, SHARK_LIGHT, radius_end=0.5)
    c.band([(17.0, 8.8), (18.2, 13.8), (19.4, 19.4)], 0.65, SHARK_DARK, radius_end=0.85)
    # 两处水花
    c.disc(7.4, 18.6, 0.65, SHARK_LIGHT)
    c.disc(22.0, 19.2, 0.5, SHARK_LIGHT)
    draw_move_arrow(c)
    return with_outline(c.img)


# ---------------------------------------------------------------- 手牌:驱策鲸鱼


def draw_move_whale() -> Image.Image:
    """驱策鲸鱼:浅蓝鲸鱼(圆头、尾鳍在左)+ 底部白色箭头。"""
    c = Canvas()
    # 尾鳍
    c.poly([(9.8, 12.2), (2.8, 7.2), (5.8, 13.0), (2.8, 18.8), (9.8, 15.6)], WHALE_DARK)
    # 身体
    c.poly(
        [
            (9.0, 12.0),
            (13.0, 8.6),
            (18.0, 7.0),
            (23.0, 7.6),
            (27.0, 9.8),
            (28.4, 12.4),
            (27.4, 15.0),
            (23.4, 16.6),
            (17.4, 17.4),
            (12.4, 16.4),
            (9.2, 14.4),
        ],
        WHALE,
    )
    # 腹部亮面 + 背部暗线
    c.poly([(12.6, 15.2), (17.4, 16.4), (23.4, 15.4), (26.2, 13.8), (24.2, 16.2), (17.8, 17.0), (13.0, 16.0)], WHALE_BELLY)
    c.band([(10.4, 10.6), (16.0, 8.0), (22.0, 8.2), (26.4, 10.0)], 0.6, WHALE_DARK, radius_end=0.4)
    # 胸鳍
    c.poly([(15.6, 15.0), (13.2, 19.2), (18.2, 16.6)], WHALE_DARK)
    # 眼睛 + 嘴线
    c.disc(26.2, 11.4, 0.7, OUTLINE)
    c.band([(28.0, 12.8), (23.8, 13.6)], 0.35, WHALE_DARK)
    draw_move_arrow(c)
    return with_outline(c.img)


# ---------------------------------------------------------------- 防御牌:盾牌


def _draw_shield(c: Canvas) -> None:
    """银色盾牌底(三层缩进做出倒角),徽记区域约 x 9..23 / y 8..24。"""
    c.poly(
        [
            (16.0, 2.6),
            (27.2, 5.6),
            (27.2, 12.6),
            (23.6, 20.2),
            (16.0, 28.4),
            (8.4, 20.2),
            (4.8, 12.6),
            (4.8, 5.6),
        ],
        SILVER,
    )
    c.poly(
        [
            (16.0, 4.6),
            (25.2, 7.2),
            (25.0, 12.6),
            (22.0, 19.0),
            (16.0, 26.0),
            (10.0, 19.0),
            (7.0, 12.6),
            (7.2, 7.2),
        ],
        SILVER_DARK,
    )
    c.poly(
        [
            (16.0, 6.2),
            (23.8, 8.6),
            (23.6, 12.6),
            (21.0, 18.4),
            (16.0, 24.4),
            (11.0, 18.4),
            (8.4, 12.6),
            (8.6, 8.6),
        ],
        SILVER_LIGHT,
    )


def _draw_guard_slash(c: Canvas) -> None:
    """盾面上的红色斜杠(先深红后亮红,自带一圈暗边)。"""
    c.band([(9.6, 9.4), (22.4, 22.2)], 1.7, RED_DARK)
    c.band([(9.8, 9.6), (22.2, 22.0)], 1.0, RED, radius_end=0.9)


def draw_guard_shark() -> Image.Image:
    """防鲨:银色盾 + 红斜杠 + 深灰鲨鱼鳍(徽记压在斜杠上,保证轮廓完整)。"""
    c = Canvas()
    _draw_shield(c)
    _draw_guard_slash(c)
    # 徽记最后画(单独一层 + 1px 暗描边):斜杠从两侧露出、表示"挡住",又不切断鳍的轮廓
    em = Canvas()
    em.poly([(11.4, 22.2), (13.6, 13.4), (17.0, 8.0), (18.4, 13.2), (19.8, 22.2)], SHARK_DARK)
    em.band([(12.4, 21.4), (14.0, 13.4), (17.0, 9.0)], 0.55, SHARK_LIGHT, radius_end=0.4)
    c.img.alpha_composite(with_outline(em.img))
    return with_outline(c.img)


def draw_guard_whale() -> Image.Image:
    """防鲸:银色盾 + 红斜杠 + 深蓝鲸尾(徽记压在斜杠上,保证轮廓完整)。"""
    c = Canvas()
    _draw_shield(c)
    _draw_guard_slash(c)
    em = Canvas()
    em.poly(
        [
            (16.0, 22.0),
            (14.4, 16.6),
            (11.6, 11.6),
            (14.6, 12.6),
            (16.0, 15.0),
            (17.4, 12.6),
            (20.4, 11.6),
            (17.6, 16.6),
        ],
        WHALE_DARK,
    )
    em.band([(16.0, 21.2), (16.2, 16.6)], 0.45, WHALE)
    c.img.alpha_composite(with_outline(em.img))
    return with_outline(c.img)


# ---------------------------------------------------------------- 锁定物品:航海日志


def draw_logbook() -> Image.Image:
    """航海日志:深棕皮书 + 右侧米色书页 + 书脊压条 + 四角金色角饰。"""
    c = Canvas()
    # 书页(右侧露出一叠,带页缝;右缘做 1px 参差,像纸页不是木板)
    c.rect(22.6, 5.8, 27.2, 26.2, PAGE)
    for y in (8, 10, 12, 15, 17, 19, 22, 24):
        c.rect(23.2, y, 26.4, y, PAGE_LINE)
    for y in (12, 21):
        c.rect(27.2, y, 27.2, y + 1, PAGE_LINE)
    # 封面
    c.rect(5.0, 4.2, 23.0, 27.8, BROWN)
    c.rect(5.0, 4.2, 23.0, 5.2, BROWN_LIGHT)  # 顶边受光
    # 书脊(左侧暗条 + 三道竹节)
    c.rect(5.0, 4.2, 8.2, 27.8, BROWN_DARK)
    for y in (9, 16, 23):
        c.rect(5.4, y, 8.0, y + 1, BROWN)
    # 封面内框(压一道暗边,避免大片死板棕色)
    c.rect(9.8, 5.8, 21.8, 5.8, BROWN_DARK)
    c.rect(9.8, 26.2, 21.8, 26.2, BROWN_DARK)
    c.rect(21.8, 5.8, 21.8, 26.2, BROWN_DARK)
    # 四角金色角饰(L 形,朝内)
    for cx, cy, dx, dy in (
        (9.4, 4.6, 1, 1),
        (22.4, 4.6, -1, 1),
        (9.4, 27.4, 1, -1),
        (22.4, 27.4, -1, -1),
    ):
        c.rect(cx, cy, cx + dx * 4, cy, GOLD)
        c.rect(cx, cy, cx, cy + dy * 4, GOLD)
    return with_outline(c.img)


# ---------------------------------------------------------------- 锁定物品:望远镜


def draw_spyglass() -> Image.Image:
    """望远镜:黄铜镜筒斜置(左下目镜 → 右上物镜)+ 两道镜筒箍 + 蓝色镜片高光。"""
    c = Canvas()
    start = (7.4, 24.6)
    end = (24.4, 7.6)

    # 镜筒阴影层(右下偏移,做出圆柱体的暗面)
    c.band(
        [(start[0] + 0.9, start[1] + 0.9), (end[0] + 0.9, end[1] + 0.9)],
        2.7,
        BRASS_DARK,
        radius_end=2.0,
    )
    # 镜筒主体(靠近目镜一侧更粗,物镜端收细)
    c.band([start, end], 3.0, BRASS, radius_end=2.2)
    # 上缘高光
    c.band(
        [(start[0] - 0.6, start[1] - 1.5), (end[0] - 0.6, end[1] - 1.5)],
        0.65,
        BRASS_LIGHT,
        radius_end=0.45,
    )

    # 两道镜筒箍(与筒身垂直)
    for t in (0.4, 0.7):
        px = start[0] + (end[0] - start[0]) * t
        py = start[1] + (end[1] - start[1]) * t
        c.band([(px - 1.7, py - 1.7), (px + 1.7, py + 1.7)], 1.0, BRASS_DARK)

    # 目镜(左下):外圈 + 目镜孔
    c.disc(start[0], start[1], 3.1, BRASS_DARK)
    c.disc(start[0], start[1], 2.3, BRASS)
    c.disc(start[0] + 0.4, start[1] + 0.4, 1.35, OUTLINE)

    # 物镜(右上):外圈 + 蓝色镜片 + 高光
    c.disc(end[0], end[1], 3.2, BRASS_DARK)
    c.disc(end[0], end[1], 2.6, BRASS_LIGHT)
    c.disc(end[0], end[1], 2.0, LENS_DARK)
    c.disc(end[0] - 0.35, end[1] - 0.35, 1.45, LENS)
    c.disc(end[0] - 0.9, end[1] - 0.9, 0.5, LENS_GLINT)

    # 星芒(点出"看远处")
    c.disc(27.8, 4.2, 0.65, LENS_GLINT)
    c.disc(29.0, 6.4, 0.45, LENS_GLINT)
    return with_outline(c.img)


# ---------------------------------------------------------------- 准备阶段:小船物品


def draw_boat_item() -> Image.Image:
    """小船物品:木色小划艇(船身/船沿/坐板)+ 右侧斜桨 + 两道水花。

    与实体船模型区分:这是物品栏图标,用侧视木船剪影,一眼能认出"小船"。
    """
    c = Canvas()
    # 水面(船底两侧)
    c.ellipse(16.0, 25.2, 11.0, 1.7, WATER)
    c.disc(4.6, 23.4, 0.8, WATER_LIGHT)
    c.disc(27.6, 23.9, 0.7, WATER_LIGHT)

    # 船身:上宽下窄的梯形 + 圆弧船底
    c.poly(
        [
            (4.2, 15.6),
            (27.8, 15.6),
            (25.2, 22.6),
            (20.4, 24.8),
            (11.6, 24.8),
            (6.8, 22.6),
        ],
        HULL,
    )
    # 船沿(上缘亮木色,像一圈护舷)
    c.rect(3.6, 14.4, 28.4, 16.4, HULL_LIGHT)
    # 船舱内部(暗木色)
    c.poly([(7.4, 16.8), (24.6, 16.8), (22.8, 21.4), (9.2, 21.4)], HULL_DARK)
    # 坐板(横跨船舱的亮木条)
    c.rect(13.6, 17.2, 18.4, 18.6, HULL_LIGHT)
    # 船底高光(一条短亮线,避免整块死板)
    c.rect(10.4, 22.9, 21.6, 23.7, HULL_LIGHT)

    # 斜桨:桨杆从船尾上方伸到右前方,末端是桨叶
    c.band([(5.2, 11.8), (18.6, 8.6)], 1.0, HULL_DARK)
    c.band([(5.4, 11.4), (18.4, 8.2)], 0.6, HULL_LIGHT, radius_end=0.45)
    c.poly([(18.2, 5.6), (26.6, 8.0), (24.6, 12.6), (17.8, 10.6)], HULL_LIGHT)
    c.band([(19.2, 7.2), (24.8, 8.8)], 0.5, HULL_DARK, radius_end=0.4)

    return with_outline(c.img)


# ---------------------------------------------------------------- 局内:「下一步 / 跳过」


def draw_step() -> Image.Image:
    """下一步 / 跳过:金色「跳到下一步」图标 —— 起跳竖条 + 右向粗箭头。

    竖条 + 箭头是播放器里通用的 "next / skip" 造型,语义比单纯箭头更明确;
    整组用金色,和绿色手牌、蓝色望远镜明显区分。
    """
    c = Canvas()

    def glyph(color, dx: float, dy: float) -> None:
        # 起跳竖条(圆头)
        c.band([(7.2 + dx, 9.8 + dy), (7.2 + dx, 22.2 + dy)], 1.9, color)
        # 箭杆
        c.band([(11.0 + dx, 16.0 + dy), (19.4 + dx, 16.0 + dy)], 2.6, color)
        # 箭头
        c.poly(
            [
                (18.2 + dx, 8.6 + dy),
                (28.4 + dx, 16.0 + dy),
                (18.2 + dx, 23.4 + dy),
            ],
            color,
        )

    # 阴影层(右下偏移)让金色箭头从深色描边里"立"起来
    glyph(STEP_GOLD_DARK, 0.8, 0.8)
    glyph(STEP_GOLD, 0.0, 0.0)
    # 上缘高光:竖条与箭杆各一道,箭头上加一小条亮边
    c.band([(7.0, 10.4), (7.0, 14.6)], 0.5, STEP_GOLD_LIGHT)
    c.band([(11.6, 14.9), (18.6, 14.9)], 0.45, STEP_GOLD_LIGHT)
    c.band([(20.0, 11.4), (25.6, 15.0)], 0.5, STEP_GOLD_LIGHT, radius_end=0.4)

    return with_outline(c.img)


# ---------------------------------------------------------------- 准备阶段:分值小人


def draw_token() -> Image.Image:
    """分值小人(6 件共用):中性灰棋子剪影(头/肩臂/身体/双腿),不画分值点、不换色。

    分值只写在物品 display_name 里;图标完全中性,别人看你手持的物品看不出分值。
    """
    c = Canvas()
    # 头
    c.disc(16.0, 8.4, 4.3, TOKEN_GRAY)
    # 肩/手臂(左右上扬)与躯干:肩带用深一档灰做出轮廓层次
    c.band([(8.8, 14.0), (16.0, 12.4), (23.2, 14.0)], 2.1, TOKEN_GRAY_DARK)
    c.band([(10.8, 12.0), (7.8, 16.2)], 1.45, TOKEN_GRAY)
    c.band([(21.2, 12.0), (24.2, 16.2)], 1.45, TOKEN_GRAY)
    c.poly([(12.9, 12.8), (19.1, 12.8), (21.0, 21.2), (11.0, 21.2)], TOKEN_GRAY)
    # 双腿
    c.band([(13.6, 20.8), (11.9, 24.8)], 1.85, TOKEN_GRAY)
    c.band([(18.4, 20.8), (20.1, 24.8)], 1.85, TOKEN_GRAY)
    # 头侧极淡高光(仍是灰色,只用于保证像素层次)
    c.disc(14.8, 7.2, 1.1, TOKEN_GRAY_LIGHT)
    return with_outline(c.img)


# ---------------------------------------------------------------- 物品总表

ITEMS = [
    {
        "id": "atlantis_tile_dolphin",
        "texture": "tile_dolphin",
        "icon": "bearcade_atlantis_tile_dolphin",
        "name": "海豚",
        "use": "己方落水者游 3 格",
        "stack": 16,
        "draw": draw_dolphin,
    },
    {
        "id": "atlantis_tile_wind",
        "texture": "tile_wind",
        "icon": "bearcade_atlantis_tile_wind",
        "name": "顺风",
        "use": "自己控制的船移动 3 格",
        "stack": 16,
        "draw": draw_wind,
    },
    {
        "id": "atlantis_tile_move_dragon",
        "texture": "tile_move_dragon",
        "icon": "bearcade_atlantis_tile_move_dragon",
        "name": "驱策海龙",
        "use": "把任意海龙移到任意空海格",
        "stack": 16,
        "draw": draw_move_dragon,
    },
    {
        "id": "atlantis_tile_move_shark",
        "texture": "tile_move_shark",
        "icon": "bearcade_atlantis_tile_move_shark",
        "name": "驱策鲨鱼",
        "use": "把任意鲨鱼移到任意空海格",
        "stack": 16,
        "draw": draw_move_shark,
    },
    {
        "id": "atlantis_tile_move_whale",
        "texture": "tile_move_whale",
        "icon": "bearcade_atlantis_tile_move_whale",
        "name": "驱策鲸鱼",
        "use": "把任意鲸鱼移到任意空海格",
        "stack": 16,
        "draw": draw_move_whale,
    },
    {
        "id": "atlantis_tile_guard_shark",
        "texture": "tile_guard_shark",
        "icon": "bearcade_atlantis_tile_guard_shark",
        "name": "防鲨",
        "use": "移除进入你落水者所在格的鲨鱼",
        "stack": 16,
        "draw": draw_guard_shark,
    },
    {
        "id": "atlantis_tile_guard_whale",
        "texture": "tile_guard_whale",
        "icon": "bearcade_atlantis_tile_guard_whale",
        "name": "防鲸",
        "use": "移除进入你控制的船所在格的鲸鱼",
        "stack": 16,
        "draw": draw_guard_whale,
    },
    {
        "id": "atlantis_logbook",
        "texture": "logbook",
        "icon": "bearcade_atlantis_logbook",
        "name": "航海日志",
        "use": "查看自己 10 个小人的分值(锁定物品,不可丢弃)",
        "stack": 1,
        "draw": draw_logbook,
    },
    {
        "id": "atlantis_action",
        "texture": "action",
        "icon": "bearcade_atlantis_action",
        "name": "§b望远镜 · 全局视角",
        "label": "望远镜 · 全局视角",
        "use": "右键切换全局俯瞰视角;潜行+右键为取消/跳过/掷骰",
        "stack": 1,
        "draw": draw_spyglass,
    },
    {
        # 注意:行为包物品 id 用 _item 后缀,与实体 bearcade:atlantis_boat 区分
        "id": "atlantis_boat_item",
        "texture": "boat_item",
        "icon": "bearcade_atlantis_boat_item",
        "name": "§b小船",
        "label": "小船",
        "use": "准备阶段手持后右键合法海格,放下一艘小船",
        "stack": 1,
        "draw": draw_boat_item,
    },
    {
        "id": "atlantis_step",
        "texture": "step",
        "icon": "bearcade_atlantis_step",
        "name": "§e下一步 / 跳过",
        "label": "下一步 / 跳过",
        "use": "右键跳过当前行动阶段(出牌→移动→沉没→生物→结束回合)",
        "stack": 1,
        "draw": draw_step,
    },
]

# 准备阶段放置用的 6 个「分值小人」物品:
# 6 件物品共用同一张中性灰小人剪影(token.png / bearcade_atlantis_token),
# 只有 display_name 不同 —— 分值不再体现在图标上。
for _value in range(1, 7):
    ITEMS.append(
        {
            "id": f"atlantis_token_{_value}",
            "texture": "token",
            "icon": "bearcade_atlantis_token",
            "name": f"§e小人 · 分值 {_value}",
            "label": f"小人 · 分值 {_value}",
            "use": "准备阶段手持后右键陆地格,放下一个该分值的小人",
            "stack": 64,
            "draw": draw_token,
        }
    )


# ---------------------------------------------------------------- 物品 JSON / atlas


def item_json(item: dict) -> dict:
    """行为包物品定义(格式对齐 NumberClash:format_version 1.20.30 + icon.texture)。"""
    return {
        "format_version": "1.20.30",
        "minecraft:item": {
            "description": {
                "identifier": f"bearcade:{item['id']}",
                "menu_category": {"category": "items"},
            },
            "components": {
                "minecraft:max_stack_size": item["stack"],
                "minecraft:icon": {"texture": item["icon"]},
                "minecraft:display_name": {"value": item["name"]},
                # 每件物品独立的冷却分类:防止连点重复触发 itemUse,又不互相打断
                "minecraft:cooldown": {
                    "duration": 0.1,
                    "category": f"bearcade_atlantis_{item['texture']}",
                },
                "minecraft:on_use": {
                    "on_use": {
                        "event": SWING_EVENT,
                    }
                },
            },
            "events": {
                SWING_EVENT: {"swing": {}},
            },
        },
    }


def atlas_json() -> dict:
    """资源包图标 atlas:每个 key 与物品的 minecraft:icon.texture 一一对应。"""
    return {
        "resource_pack_name": "bearcade_atlantis",
        "texture_name": "atlas.items",
        "texture_data": {
            item["icon"]: {"textures": f"textures/items/{item['texture']}"} for item in ITEMS
        },
    }


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


# ---------------------------------------------------------------- 总览图


FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
]
MONO_CANDIDATES = [
    r"C:\Windows\Fonts\consola.ttf",
    r"C:\Windows\Fonts\msyh.ttc",
]


def load_font(candidates, size: int):
    for p in candidates:
        if Path(p).exists():
            try:
                return ImageFont.truetype(p, size)
            except OSError:
                continue
    return ImageFont.load_default()


def build_preview(images: dict[str, Image.Image]) -> Path:
    """把全部图标拼成网格总览图,带中文名与图标 key,便于人工检查。"""
    cell_w, cell_h = 236, 282
    gap = 12
    pad = 18
    header = 62
    zoom = 6
    cols = 4
    rows = max(1, math.ceil(len(ITEMS) / cols))
    width = pad * 2 + cols * cell_w + (cols - 1) * gap
    height = header + pad + rows * cell_h + (rows - 1) * gap + pad

    sheet = Image.new("RGBA", (width, height), (18, 24, 30, 255))
    d = ImageDraw.Draw(sheet)
    title_font = load_font(FONT_CANDIDATES, 24)
    sub_font = load_font(FONT_CANDIDATES, 13)
    name_font = load_font(FONT_CANDIDATES, 20)
    key_font = load_font(MONO_CANDIDATES, 11)

    d.text((pad, 14), "逃离亚特兰蒂斯 · 物品图标总览", font=title_font, fill=(240, 244, 248, 255))
    d.text(
        (pad, 42),
        f"共 {len(ITEMS)} 件物品 · {len(images)} 张唯一图标 · 32×32 RGBA · 透明背景 · 统一描边 #1a1a1a · 物品 ID 前缀 bearcade:atlantis_",
        font=sub_font,
        fill=(150, 168, 184, 255),
    )

    for idx, item in enumerate(ITEMS):
        col = idx % cols
        row = idx // cols
        x0 = pad + col * (cell_w + gap)
        y0 = header + pad + row * (cell_h + gap)
        # 卡片底
        d.rounded_rectangle([x0, y0, x0 + cell_w, y0 + cell_h], radius=10, fill=(30, 40, 49, 255), outline=(52, 68, 82, 255))
        # 棋盘格背景:检查透明通道是否正确
        ix0, iy0 = x0 + (cell_w - SIZE * zoom) // 2, y0 + 16
        for by in range(0, SIZE * zoom, 16):
            for bx in range(0, SIZE * zoom, 16):
                shade = (36, 47, 57, 255) if ((bx // 16 + by // 16) % 2 == 0) else (30, 40, 49, 255)
                d.rectangle([ix0 + bx, iy0 + by, ix0 + bx + 15, iy0 + by + 15], fill=shade)
        icon = images[item["texture"]].resize((SIZE * zoom, SIZE * zoom), Image.NEAREST)
        sheet.alpha_composite(icon, (ix0, iy0))
        d.rectangle([ix0 - 1, iy0 - 1, ix0 + SIZE * zoom, iy0 + SIZE * zoom], outline=(70, 88, 104, 255))
        # 名称 + 图标 key(名称去掉 § 颜色码,避免预览图露出控制符)
        name = re.sub(r"§.", "", item.get("label", item["name"]))
        tw = d.textlength(name, font=name_font)
        d.text((x0 + (cell_w - tw) / 2, iy0 + SIZE * zoom + 14), name, font=name_font, fill=(238, 243, 248, 255))
        key = item["icon"]
        kw = d.textlength(key, font=key_font)
        d.text((x0 + (cell_w - kw) / 2, iy0 + SIZE * zoom + 44), key, font=key_font, fill=(126, 148, 166, 255))

    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(PREVIEW_PATH)
    return PREVIEW_PATH


# ---------------------------------------------------------------- 主流程


def main() -> int:
    ICON_DIR.mkdir(parents=True, exist_ok=True)
    ITEMS_DIR.mkdir(parents=True, exist_ok=True)

    # 旧版 6 个分值小人图标(token_1..6.png,按分值换色 + 分值点)已废弃:
    # 现在 6 件物品共用 token.png,先清掉旧文件避免资源包里残留两套图标。
    for stale in ICON_DIR.glob("token_*.png"):
        stale.unlink()
        print(f"清理  {stale.relative_to(ROOT)}")

    images: dict[str, Image.Image] = {}
    for item in ITEMS:
        # 多件物品可共用同一张贴图(6 个分值小人),只画/写一次
        if item["texture"] in images:
            continue
        img = item["draw"]()
        assert img.size == (SIZE, SIZE), f"{item['texture']} 尺寸异常: {img.size}"
        path = ICON_DIR / f"{item['texture']}.png"
        img.save(path)
        images[item["texture"]] = img
        print(f"图标  {path.relative_to(ROOT)}")

    for item in ITEMS:
        path = ITEMS_DIR / f"{item['id']}.item.json"
        write_json(path, item_json(item))
        print(f"物品  {path.relative_to(ROOT)}")

    write_json(ATLAS_PATH, atlas_json())
    print(f"图集  {ATLAS_PATH.relative_to(ROOT)}")

    preview = build_preview(images)
    print(f"总览  {preview.relative_to(ROOT)}  ({preview.stat().st_size} 字节)")

    # 生成后立即回读自检,避免"写成功但内容不对"
    atlas = json.loads(ATLAS_PATH.read_text(encoding="utf-8"))
    keys = set(atlas["texture_data"])
    for item in ITEMS:
        data = json.loads((ITEMS_DIR / f"{item['id']}.item.json").read_text(encoding="utf-8"))
        icon = data["minecraft:item"]["components"]["minecraft:icon"]["texture"]
        tex = atlas["texture_data"][icon]["textures"]  # 形如 textures/items/xxx
        png = ROOT / "resource-pack" / f"{tex}.png"
        assert png.exists(), f"缺少贴图 {png}"
        with Image.open(png) as im:
            assert im.size == (SIZE, SIZE) and im.mode == "RGBA", f"{png.name} 不是 32×32 RGBA"
    assert len(keys) == len(images), f"atlas key 数量 {len(keys)} != 唯一图标数 {len(images)}"
    assert set(images) == {item["texture"] for item in ITEMS}, "存在未生成图标的贴图名"
    print(
        f"自检通过:{len(ITEMS)} 件物品 / {len(keys)} 个 atlas key / "
        f"{len(images)} 张 32×32 RGBA 图标(6 个分值小人共用 1 张)"
    )
    print(f"总览图绝对路径:{preview}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
