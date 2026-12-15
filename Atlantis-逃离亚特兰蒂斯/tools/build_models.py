"""《逃离亚特兰蒂斯》棋子建模:剪影/程序化体素 -> 预览图 + Bedrock 实体模型。

用法:
  python build_models.py            # 只出预览图(便于人眼确认)
  python build_models.py --emit     # 同时写入 Atlantis 包的 resource-pack / entities
"""
import json
import math
import os
import sys

from voxel_lib import (
    VoxelModel,
    extrude_silhouette,
    extrude_front_mask,
    extrude_image_front,
    center_model,
    greedy_boxes,
    load_silhouette,
    palette_slots,
    build_geometry_json,
    client_entity_json,
    behavior_entity_json,
    write_json,
    write_texture,
)
from preview_render import render_model, render_montage
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # Atlantis-逃离亚特兰蒂斯
SOURCES = os.path.join(ROOT, "tools", "sources")
PREVIEW = os.path.join(ROOT, "tools", "preview")


# ---------------------------------------------------------------- 小人(meeple)

MEEPLE_W, MEEPLE_H = 21, 26


def _mask_canvas(w, h):
    return [[False] * w for _ in range(h)]


def _fill_ellipse(mask, cx, cy, rx, ry):
    h, w = len(mask), len(mask[0])
    for y in range(h):
        for x in range(w):
            if ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1.0:
                mask[y][x] = True


def _fill_capsule(mask, x0, y0, x1, y1, r):
    h, w = len(mask), len(mask[0])
    for y in range(h):
        for x in range(w):
            px, py = x + 0.5, y + 0.5
            dx, dy = x1 - x0, y1 - y0
            L2 = dx * dx + dy * dy
            t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - x0) * dx + (py - y0) * dy) / L2))
            qx, qy = x0 + t * dx, y0 + t * dy
            if (px - qx) ** 2 + (py - qy) ** 2 <= r * r:
                mask[y][x] = True


def _fill_polygon(mask, points):
    h, w = len(mask), len(mask[0])
    n = len(points)
    for y in range(h):
        py = y + 0.5
        xs = []
        for i in range(n):
            x1, y1 = points[i]
            x2, y2 = points[(i + 1) % n]
            if (y1 <= py < y2) or (y2 <= py < y1):
                t = (py - y1) / (y2 - y1)
                xs.append(x1 + t * (x2 - x1))
        xs.sort()
        for i in range(0, len(xs) - 1, 2):
            for x in range(w):
                if xs[i] <= x + 0.5 <= xs[i + 1]:
                    mask[y][x] = True


def _print_mask(mask, title):
    print(f"--- {title} ({len(mask[0])}x{len(mask)}) ---")
    for row in reversed(mask):
        print("".join("#" if v else "." for v in row))


def build_meeple():
    """经典 meeple 正面剪影:圆头 + 平肩外伸手臂 + 收腰身体 + 分叉双腿。"""
    mask = _mask_canvas(MEEPLE_W, MEEPLE_H)
    # 双腿(中间留缝)
    _fill_capsule(mask, 7.6, 0.8, 7.9, 7.5, 1.8)
    _fill_capsule(mask, 13.4, 0.8, 13.1, 7.5, 1.8)
    # 胯部
    _fill_capsule(mask, 10.5, 8.4, 10.5, 8.4, 3.3)
    # 躯干(收腰)
    _fill_capsule(mask, 10.5, 10.0, 10.5, 16.4, 3.3)
    # 肩部
    _fill_ellipse(mask, 10.5, 17.4, 3.9, 1.6)
    # 手臂(肩部斜向下外伸)
    _fill_capsule(mask, 12.8, 15.2, 18.0, 12.4, 1.7)
    _fill_capsule(mask, 8.2, 15.2, 3.0, 12.4, 1.7)
    _fill_ellipse(mask, 18.2, 12.1, 1.7, 1.7)
    _fill_ellipse(mask, 2.8, 12.1, 1.7, 1.7)
    # 脖子
    _fill_capsule(mask, 10.5, 18.0, 10.5, 19.6, 1.9)
    # 头(圆)
    _fill_ellipse(mask, 10.5, 22.2, 3.6, 3.8)
    if os.environ.get("MEEPLE_DEBUG"):
        _print_mask(mask, "meeple mask")
    model = VoxelModel()
    extrude_front_mask(model, mask, max_thickness=5, color_key="body")
    center_model(model)
    return model


MEEPLE_COLORS = {
    "red": "#c0392b",
    "green": "#3f8f3a",
    "blue": "#2f6fb4",
    "yellow": "#e8c53a",
    "orange": "#e07b28",
    "white": "#e6e6e6",
}


# ---------------------------------------------------------------- 鲸鱼

WHALE_LEN, WHALE_H = 30, 15


def build_whale():
    mask, _colors = load_silhouette(
        os.path.join(SOURCES, "whale.png"),
        WHALE_LEN,
        WHALE_H,
        coverage=0.4,
    )

    def color_fn(y, col, w, h):
        if y < 4:
            return "belly"
        if col > w - 8:  # 尾鳍
            return "fin"
        return "body"

    model = VoxelModel()
    extrude_image_front(model, mask, max_thickness=10, color_fn=color_fn)
    # 眼睛:头部(剪影左端)正反两面各 2 格(立牌从任何朝向看都有眼睛)
    nose_x = min(p[0] for p in model.vox)
    for x in (nose_x + 2, nose_x + 3):
        zs = [p[2] for p in model.vox if p[0] == x and p[1] == 9]
        if zs:
            model.set(x, 9, max(zs), "eye")
            model.set(x, 9, min(zs), "eye")
    center_model(model)
    return model


WHALE_COLORS = {
    "body": "#5aa6d6",
    "belly": "#bfe3f2",
    "fin": "#4386b3",
    "eye": "#16242c",
}


# ---------------------------------------------------------------- 鲨鱼鳍

FIN_LEN, FIN_H = 17, 17


def build_shark_fin():
    mask, _c = load_silhouette(
        os.path.join(SOURCES, "shark_fin.png"),
        FIN_LEN,
        FIN_H,
        coverage=0.42,
    )

    def color_fn(y, col, w, h):
        return "base" if y < 3 else "body"

    model = VoxelModel()
    extrude_image_front(model, mask, max_thickness=4, color_fn=color_fn)
    center_model(model)
    return model


FIN_COLORS = {
    "body": "#3b3f42",
    "base": "#24282b",
}


# ---------------------------------------------------------------- 船只


def build_boat():
    model = VoxelModel()
    LEN, HALF = 30, 9
    for z in range(LEN):
        if z < 4:
            hw = 4.5 + 4.0 * (z / 4.0) ** 0.5
        elif z < 20:
            hw = 8.5
        elif z < 26:
            hw = 8.5 - 6.0 * ((z - 20) / 6.0) ** 1.4
        else:
            hw = 2.5 - 1.6 * ((z - 26) / 4.0)
        hw = max(1.0, hw)
        for x in range(-HALF, HALF + 1):
            ax = abs(x) + 0.5
            if ax > hw:
                continue
            # 龙骨 / 船底
            if ax <= hw - 2.0:
                model.set(x, 0, z, "hull_dark")
            if ax <= hw - 1.0:
                model.set(x, 1, z, "hull")
                model.set(x, 2, z, "interior")
            # 舷墙
            if ax > hw - 1.6:
                for y in (2, 3, 4):
                    model.set(x, y, z, "wall")
                model.set(x, 5, z, "rim")
            elif ax <= hw - 1.0:
                model.set(x, 3, z, "interior")
    # 三块坐板
    for bz in (8, 15, 22):
        for x in range(-HALF, HALF + 1):
            ax = abs(x) + 0.5
            if ax <= 7.0:
                model.set(x, 3, bz, "bench")
                model.set(x, 4, bz, "bench")
    center_model(model)
    return model


BOAT_COLORS = {
    "hull_dark": "#4a2a1a",
    "hull": "#7b4a2c",
    "interior": "#9a6640",
    "wall": "#6e4126",
    "rim": "#8f5a38",
    "bench": "#b07a4e",
}


# ---------------------------------------------------------------- 海龙

DRAGON_COLORS = {
    "body": "#7c2f5d",
    "belly": "#b05f8c",
    "spike": "#40122f",
    "fin": "#5a1c43",
    "eye": "#f2c14e",
    "tooth": "#e8dcc8",
}


def build_sea_dragon():
    model = VoxelModel()

    def sphere(cx, cy, cz, r, key):
        r = max(1.0, r)
        for x in range(int(math.floor(cx - r)), int(math.ceil(cx + r)) + 1):
            for y in range(max(0, int(math.floor(cy - r))), int(math.ceil(cy + r)) + 1):
                for z in range(int(math.floor(cz - r)), int(math.ceil(cz + r)) + 1):
                    if (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 + (z + 0.5 - cz) ** 2 <= r * r:
                        model.set(x, y, z, key)

    # 盘踞的底座(水面上的身体环)
    for i in range(240):
        a = math.radians(i * 1.5)
        cx = 7.0 * math.cos(a)
        cz = 7.0 * math.sin(a)
        cy = 2.8 + 1.1 * math.sin(a * 2.0)
        sphere(cx, cy, cz, 2.5, "body")
    # 主体曲线(从底座升起)
    points = []
    n = 90
    for i in range(n + 1):
        t = i / n
        y = 3.0 + 17.0 * t
        x = 6.2 * math.sin(2.0 * math.pi * 1.15 * t + 1.2) * (1.0 - 0.30 * t)
        z = 6.2 * math.cos(2.0 * math.pi * 1.15 * t + 1.2) * (1.0 - 0.42 * t) + 2.0 * t
        r = 3.3 - 2.2 * t
        points.append((x, y, z, r))
        sphere(x, y, z, r, "body")
    # 背脊尖刺
    for i in range(8, n - 4, 7):
        x, y, z, r = points[i]
        x2, y2, z2, _ = points[i + 1]
        nx, ny, nz = x - x2, y - y2, z - z2
        ln = math.sqrt(nx * nx + ny * ny + nz * nz) or 1
        sx = x + nx / ln * (r + 1.2)
        sy = y + ny / ln * (r + 1.2)
        sz = z + nz / ln * (r + 1.2)
        h = 2.6 if i < n * 0.75 else 1.8
        for k in range(int(h) + 1):
            sphere(sx, sy + k * 0.9, sz, max(0.8, 1.6 - k * 0.45), "spike")
    # 头
    hx, hy, hz, _r = points[-1]
    head_y, head_z = hy + 2.2, hz + 2.8
    sphere(hx, head_y, head_z, 3.6, "body")
    sphere(hx, head_y - 0.6, head_z + 2.6, 2.6, "body")  # 吻部
    # 下颌
    for x in range(int(hx - 2), int(hx + 3)):
        for z in range(int(head_z + 2), int(head_z + 5)):
            model.set(x, int(head_y - 2.4), z, "belly")
    # 牙齿
    for x in (int(hx - 2), int(hx + 1)):
        for z in (int(head_z + 3), int(head_z + 4)):
            model.set(x, int(head_y - 1.8), z, "tooth")
    # 眼睛(正反两面都放,立牌任何朝向都有眼睛)
    for ex in (int(hx - 3), int(hx + 3)):
        zs = [p[2] for p in model.vox if p[0] == ex and p[1] == int(head_y + 0.4)]
        if zs:
            model.set(ex, int(head_y + 0.4), max(zs), "eye")
            model.set(ex, int(head_y + 0.4), min(zs), "eye")
    # 龙角
    for dx in (-2, 2):
        for k in range(4):
            sphere(hx + dx + dx * 0.12 * k, head_y + 3.0 + k * 1.0, head_z - 1.0 - k * 0.25, max(0.6, 1.4 - k * 0.3), "spike")
    # 侧鳍(中段两侧)
    for frac, side in ((0.30, 1), (0.30, -1), (0.52, 1), (0.52, -1)):
        idx = int(frac * n)
        x, y, z, r = points[idx]
        for k in range(4):
            sphere(x + side * (r + 1.2 + k * 1.1), y - 0.6 - k * 0.5, z + 1.6 - k * 0.4, max(0.7, 1.5 - k * 0.35), "fin")
    # 尾鳍
    x, y, z, r = points[0]
    for side in (1, -1):
        for k in range(3):
            sphere(x + side * (1.0 + k * 1.4), y - 0.6, z - 1.0 - k * 1.2, max(0.8, 1.5 - k * 0.35), "fin")
    center_model(model)
    return model


# ---------------------------------------------------------------- 预览

def build_all():
    return {
        "meeple": (build_meeple(), {"body": MEEPLE_COLORS["red"]}, "meeple (red)"),
        "boat": (build_boat(), BOAT_COLORS, "boat"),
        "whale": (build_whale(), WHALE_COLORS, "whale"),
        "shark_fin": (build_shark_fin(), FIN_COLORS, "shark fin"),
        "sea_dragon": (build_sea_dragon(), DRAGON_COLORS, "sea dragon"),
    }


VIEWS = {
    "meeple": (-18, 16),
    "boat": (-30, 38),
    "whale": (-4, 8),
    "shark_fin": (-8, 6),
    "sea_dragon": (-24, 14),
}


def preview_all(models):
    items = []
    for name, (model, colors, label) in models.items():
        yaw, pitch = VIEWS.get(name, (-18, 20))
        b = model.bounds()
        render_model(
            model,
            colors,
            os.path.join(PREVIEW, f"{name}.png"),
            title=f"{label}  ({model.count()} voxels)",
            yaw_deg=yaw,
            pitch_deg=pitch,
            size=(620, 500),
        )
        items.append((model, colors, label, yaw, pitch))
        # 正交正视图:用来核对剪影是否与参考图一致
        render_model(
            model,
            colors,
            os.path.join(PREVIEW, f"front_{name}.png"),
            title=f"{label} - front",
            yaw_deg=0,
            pitch_deg=4,
            size=(620, 420),
        )
        print(
            f"[preview] {name}: voxels={model.count()} boxes={len(greedy_boxes(model.vox))} bounds={b}"
        )
    render_montage(items, os.path.join(PREVIEW, "montage.png"), cols=3, cell_size=(460, 400))

    # 全部棋子一览:6 色小人 + 船 + 鲨鱼鳍 + 鲸鱼 + 海龙
    meeple_model = models["meeple"][0]
    all_items = []
    for color, hex_color in MEEPLE_COLORS.items():
        all_items.append(
            (meeple_model, {"body": hex_color}, f"meeple {color}", -18, 16)
        )
    for name in ("boat", "shark_fin", "whale", "sea_dragon"):
        model, colors, label = models[name]
        yaw, pitch = VIEWS.get(name, (-18, 20))
        all_items.append((model, colors, label, yaw, pitch))
    render_montage(
        all_items,
        os.path.join(PREVIEW, "pieces_all.png"),
        cols=5,
        cell_size=(360, 320),
        title="Atlantis 全部棋子(体素 -> Minecraft 实体)",
    )


def emit_all(models):
    rp = os.path.join(ROOT, "resource-pack")
    bp = os.path.join(ROOT, "entities")
    emitted = []
    for name, (model, colors, _label) in models.items():
        color_keys = list(colors.keys())
        boxes = greedy_boxes(model.vox)
        geo_id = f"geometry.atlantis_{name}"
        slots = palette_slots(color_keys)
        write_json(
            os.path.join(rp, "models", "entity", f"atlantis_{name}.geo.json"),
            build_geometry_json(geo_id, boxes, slots, visible=(3, 2.5, (0, 1.2, 0))),
        )
        if name == "meeple":
            entities = []
            for color, hex_color in MEEPLE_COLORS.items():
                tex_rel = f"textures/entity/atlantis/meeple_{color}"
                write_texture(
                    os.path.join(rp, tex_rel + ".png"),
                    color_keys,
                    {"body": hex_color},
                )
                identifier = f"bearcade:atlantis_meeple_{color}"
                write_json(
                    os.path.join(rp, "entity", f"atlantis_meeple_{color}.entity.json"),
                    client_entity_json(identifier, tex_rel, geo_id),
                )
                write_json(
                    os.path.join(bp, f"atlantis_meeple_{color}.json"),
                    behavior_entity_json(identifier, width=0.05, height=0.05),
                )
                entities.append(identifier)
            emitted.append((name, entities, len(boxes)))
        else:
            tex_rel = f"textures/entity/atlantis/{name}"
            write_texture(os.path.join(rp, tex_rel + ".png"), color_keys, colors)
            identifier = f"bearcade:atlantis_{name}"
            write_json(
                os.path.join(rp, "entity", f"atlantis_{name}.entity.json"),
                client_entity_json(identifier, tex_rel, geo_id),
            )
            write_json(
                os.path.join(bp, f"atlantis_{name}.json"),
                behavior_entity_json(identifier, width=0.05, height=0.05),
            )
            emitted.append((name, [identifier], len(boxes)))
    for name, ids, box_count in emitted:
        print(f"[emit] {name}: {len(ids)} entity -> boxes={box_count}")


def main():
    os.makedirs(PREVIEW, exist_ok=True)
    models = build_all()
    preview_all(models)
    if "--emit" in sys.argv:
        emit_all(models)


if __name__ == "__main__":
    main()
