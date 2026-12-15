"""体素建模 / Bedrock 几何导出 / 等距预览渲染 公共库。

坐标约定(1 单位 = 1/16 方块):
  x = 左右(右为 +x)
  y = 上下(脚底 y=0 为模型原点)
  z = 前后(+z 为模型正面朝向;Bedrock 实体模型默认朝 +z,与实机不一致时脚本侧旋转补偿)

流程:
  1. 用 VoxelModel 填体素(或 load_silhouette 从剪影图自动体素化)
  2. greedy_boxes() 合并成长方体(减少方块数量)
  3. emit_geometry() / emit_texture() / emit_client_entity() 输出 MC 资源包
  4. render_model() / render_montage() 输出等距预览图(人眼检查)
"""
import json
import math
import os
from PIL import Image, ImageDraw, ImageFont

UNIT = 1.0  # 1 voxel = 1/16 block

# 每个颜色 4 个受光面槽位:顶面/底面/侧面/侧2
SHADE_SLOTS = ("up", "down", "side", "side2")
SHADE_FACTORS = {"up": 1.22, "down": 0.52, "side": 1.0, "side2": 0.74}

FONT_PATH_CANDIDATES = [
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
]


def load_font(size):
    for p in FONT_PATH_CANDIDATES:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                continue
    return ImageFont.load_default()


def hex2rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))


def shade(rgb, factor):
    return tuple(max(0, min(255, int(round(c * factor)))) for c in rgb)


class VoxelModel:
    """稀疏体素集合:(x,y,z) -> 颜色 key。"""

    def __init__(self):
        self.vox = {}

    def set(self, x, y, z, key):
        self.vox[(int(x), int(y), int(z))] = key

    def fill(self, x0, x1, y0, y1, z0, z1, key):
        """闭区间填充。"""
        for x in range(int(x0), int(x1) + 1):
            for y in range(int(y0), int(y1) + 1):
                for z in range(int(z0), int(z1) + 1):
                    self.vox[(x, y, z)] = key

    def erase(self, x0, x1, y0, y1, z0, z1):
        for x in range(int(x0), int(x1) + 1):
            for y in range(int(y0), int(y1) + 1):
                for z in range(int(z0), int(z1) + 1):
                    self.vox.pop((x, y, z), None)

    def bounds(self):
        if not self.vox:
            return None
        xs = [p[0] for p in self.vox]
        ys = [p[1] for p in self.vox]
        zs = [p[2] for p in self.vox]
        return (min(xs), min(ys), min(zs), max(xs), max(ys), max(zs))

    def center_x(self):
        b = self.bounds()
        return (b[0] + b[3]) / 2 if b else 0

    def translate(self, dx, dy, dz):
        moved = {}
        for (x, y, z), k in self.vox.items():
            moved[(x + dx, y + dy, z + dz)] = k
        self.vox = moved

    def count(self):
        return len(self.vox)


def _greedy_boxes_order(vox, order):
    """按指定生长轴顺序贪心合并。order 为 ("x","y","z") 的排列。"""
    axis_index = {"x": 0, "y": 1, "z": 2}
    a0, a1, a2 = order
    i0, i1, i2 = axis_index[a0], axis_index[a1], axis_index[a2]
    # 把坐标重排成 (a0, a1, a2) 索引的字典
    t = {}
    for p, key in vox.items():
        t[(p[i0], p[i1], p[i2])] = key
    remaining = dict(t)
    boxes = []
    for (u, v, w) in sorted(t.keys()):
        if (u, v, w) not in remaining:
            continue
        key = remaining[(u, v, w)]
        u1 = u
        while remaining.get((u1 + 1, v, w)) == key:
            u1 += 1
        w1 = w
        while all(remaining.get((uu, v, w1 + 1)) == key for uu in range(u, u1 + 1)):
            w1 += 1
        v1 = v
        while all(
            remaining.get((uu, v1 + 1, ww)) == key
            for ww in range(w, w1 + 1)
            for uu in range(u, u1 + 1)
        ):
            v1 += 1
        for vv in range(v, v1 + 1):
            for ww in range(w, w1 + 1):
                for uu in range(u, u1 + 1):
                    remaining.pop((uu, vv, ww), None)
        # 还原成 (x,y,z) 半开区间
        low = [0, 0, 0]
        high = [0, 0, 0]
        low[i0], high[i0] = u, u1 + 1
        low[i1], high[i1] = v, v1 + 1
        low[i2], high[i2] = w, w1 + 1
        boxes.append((low[0], low[1], low[2], high[0], high[1], high[2], key))
    return boxes


def greedy_boxes(vox):
    """把体素贪心合并成长方体:返回 [(x0,y0,z0,x1,y1,z1,key)] 半开区间。
    尝试多种生长轴顺序,取块数最少的方案(减小几何文件与渲染开销)。"""
    if not vox:
        return []
    best = None
    for order in (
        ("x", "y", "z"),
        ("x", "z", "y"),
        ("y", "x", "z"),
        ("y", "z", "x"),
        ("z", "x", "y"),
        ("z", "y", "x"),
    ):
        boxes = _greedy_boxes_order(vox, order)
        if best is None or len(boxes) < len(best):
            best = boxes
    return best


# ---------------------------------------------------------------- 剪影体素化

def _mask_from_image(path, bg="white"):
    """读图返回 (mask: HxW bool list, color: HxW (r,g,b)) 以及 bbox。"""
    img = Image.open(path).convert("RGBA")
    w, h = img.size
    px = img.load()
    mask = [[False] * w for _ in range(h)]
    colors = [[(0, 0, 0)] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 120:
                continue
            if bg == "white":
                is_bg = r > 226 and g > 226 and b > 226 and (max(r, g, b) - min(r, g, b)) < 18
            elif bg == "none":
                is_bg = False
            else:
                is_bg = False
            if not is_bg:
                mask[y][x] = True
                colors[y][x] = (r, g, b)
    xs = [x for y in range(h) for x in range(w) if mask[y][x]]
    ys = [y for y in range(h) for x in range(w) if mask[y][x]]
    if not xs:
        raise ValueError(f"图中没有前景: {path}")
    return mask, colors, (min(xs), min(ys), max(xs), max(ys))


def load_silhouette(path, target_w, target_h, bg="white", coverage=0.42, flip_x=False):
    """把剪影图缩放成 target_w x target_h 的布尔网格(横向 -> z,纵向 -> y)。"""
    mask, colors, (bx0, by0, bx1, by1) = _mask_from_image(path, bg=bg)
    bw, bh = bx1 - bx0 + 1, by1 - by0 + 1
    out = [[False] * target_w for _ in range(target_h)]
    color_out = [[(128, 128, 128)] * target_w for _ in range(target_h)]
    for ty in range(target_h):
        for tx in range(target_w):
            px0 = bx0 + bw * tx / target_w
            px1 = bx0 + bw * (tx + 1) / target_w
            py0 = by0 + bh * ty / target_h
            py1 = by0 + bh * (ty + 1) / target_h
            hit = 0
            total = 0
            cr = cg = cb = n = 0
            for y in range(int(py0), max(int(py1), int(py0) + 1)):
                for x in range(int(px0), max(int(px1), int(px0) + 1)):
                    if 0 <= x < bw + bx0 and 0 <= y < bh + by0:
                        total += 1
                        if mask[y][x]:
                            hit += 1
                            r, g, b = colors[y][x]
                            cr += r
                            cg += g
                            cb += b
                            n += 1
            if total and hit / total >= coverage:
                out[ty][tx] = True
                if n:
                    color_out[ty][tx] = (cr // n, cg // n, cb // n)
    if flip_x:
        out = [row[::-1] for row in out]
        color_out = [row[::-1] for row in color_out]
    return out, color_out


def distance_transform(mask):
    """二值网格的内部距离变换(倒角近似),用于生成"中间厚、边缘薄"的挤出厚度。"""
    h = len(mask)
    w = len(mask[0])
    INF = 999
    # 前景 = INF(待求到背景的距离),背景 = 0
    d = [[INF if mask[y][x] else 0 for x in range(w)] for y in range(h)]
    for y in range(h):
        for x in range(w):
            if d[y][x] == 0:
                continue
            best = d[y][x]
            if y > 0:
                best = min(best, d[y - 1][x] + 1)
            if x > 0:
                best = min(best, d[y][x - 1] + 1)
            if x > 0 and y > 0:
                best = min(best, d[y - 1][x - 1] + 1)
            if x + 1 < w and y > 0:
                best = min(best, d[y - 1][x + 1] + 1)
            d[y][x] = best
    for y in range(h - 1, -1, -1):
        for x in range(w - 1, -1, -1):
            if d[y][x] == 0:
                continue
            best = d[y][x]
            if y + 1 < h:
                best = min(best, d[y + 1][x] + 1)
            if x + 1 < w:
                best = min(best, d[y][x + 1] + 1)
            if x + 1 < w and y + 1 < h:
                best = min(best, d[y + 1][x + 1] + 1)
            if x > 0 and y + 1 < h:
                best = min(best, d[y + 1][x - 1] + 1)
            d[y][x] = best
    return d


def extrude_silhouette(model, mask, max_thickness=4, color_fn=None, color_key="body", origin_x=0):
    """把 2D 剪影沿 x 方向挤出:剪影横轴 -> z,纵轴 -> y。
    color_fn(y, x, nx, nz) 可返回颜色 key,默认统一 color_key。
    """
    h = len(mask)
    w = len(mask[0])
    dist = distance_transform(mask)
    dmax = max(max(row) for row in dist) or 1
    for y in range(h):
        for z in range(w):
            if not mask[y][z]:
                continue
            depth = max(1, round(1 + (max_thickness - 1) * min(1.0, dist[y][z] / max(1.5, dmax * 0.6))))
            key = color_fn(y, z, w, h) if color_fn else color_key
            x0 = origin_x - depth // 2
            for dx in range(depth):
                model.set(x0 + dx, h - 1 - y, z, key)


def extrude_front_mask(model, mask, max_thickness=5, color_fn=None, color_key="body"):
    """把正面剪影沿 z 方向挤出(用于小人等正面造型)。mask[0] 为最底一行。"""
    h = len(mask)
    w = len(mask[0])
    dist = distance_transform(mask)
    dmax = max(max(row) for row in dist) or 1
    x_shift = -w // 2
    for y in range(h):
        for x in range(w):
            if not mask[y][x]:
                continue
            depth = max(
                1,
                round(1 + (max_thickness - 1) * min(1.0, dist[y][x] / max(1.5, dmax * 0.6))),
            )
            key = color_fn(y, x, w, h) if color_fn else color_key
            z0 = -depth // 2
            for dz in range(depth):
                model.set(x + x_shift, y, z0 + dz, key)


def extrude_image_front(model, mask_topdown, max_thickness=5, color_fn=None, color_key="body"):
    """把图片剪影(自上而下的行)沿 z 挤出成"立牌"造型:横向 -> x,纵向 -> y,+z 为正面。"""
    h = len(mask_topdown)
    w = len(mask_topdown[0])
    dist = distance_transform(mask_topdown)
    dmax = max(max(row) for row in dist) or 1
    x_shift = -w // 2
    for row in range(h):
        y = h - 1 - row
        for col in range(w):
            if not mask_topdown[row][col]:
                continue
            depth = max(
                1,
                round(1 + (max_thickness - 1) * min(1.0, dist[row][col] / max(1.5, dmax * 0.6))),
            )
            key = color_fn(y, col, w, h) if color_fn else color_key
            z0 = -depth // 2
            for dz in range(depth):
                model.set(col + x_shift, y, z0 + dz, key)


def center_model(model, cx=True, cz=True, ground=True):
    b = model.bounds()
    if not b:
        return
    dx = 0
    dz = 0
    dy = 0
    if cx:
        dx = -round((b[0] + b[3] + 1) / 2)
    if cz:
        dz = -round((b[2] + b[5] + 1) / 2)
    if ground:
        dy = -b[1]
    if dx or dy or dz:
        model.translate(dx, dy, dz)


# ---------------------------------------------------------------- MC 资源导出

def palette_slots(color_keys):
    """颜色 key -> 面槽位 -> 纹理像素坐标(16x16)。"""
    slots = {}
    for i, key in enumerate(color_keys):
        for j, slot in enumerate(SHADE_SLOTS):
            idx = i * 4 + j
            slots[(key, slot)] = (idx % 16, idx // 16)
    return slots


def _palette_uv(slots, key, face):
    slot = {
        "up": "up",
        "down": "down",
        "north": "side",
        "south": "side",
        "east": "side2",
        "west": "side2",
    }[face]
    return slots[(key, slot)]


def build_geometry_json(geo_id, boxes, slots, texture_size=(16, 16), visible=(3, 2.5, (0, 1.2, 0))):
    cubes = []
    for (x0, y0, z0, x1, y1, z1, key) in boxes:
        uv = {}
        for face in ("north", "south", "east", "west", "up", "down"):
            u, v = _palette_uv(slots, key, face)
            uv[face] = {"uv": [u, v], "uv_size": [1, 1]}
        cubes.append(
            {
                "origin": [x0, y0, z0],
                "size": [x1 - x0, y1 - y0, z1 - z0],
                "uv": uv,
            }
        )
    return {
        "format_version": "1.12.0",
        "minecraft:geometry": [
            {
                "description": {
                    "identifier": geo_id,
                    "texture_width": texture_size[0],
                    "texture_height": texture_size[1],
                    "visible_bounds_width": visible[0],
                    "visible_bounds_height": visible[1],
                    "visible_bounds_offset": list(visible[2]),
                },
                "bones": [{"name": "body", "pivot": [0, 0, 0], "cubes": cubes}],
            }
        ],
    }


def write_texture(path, color_keys, colors, texture_size=(16, 16)):
    img = Image.new("RGBA", texture_size, (0, 0, 0, 0))
    px = img.load()
    slots = palette_slots(color_keys)
    for key in color_keys:
        base = hex2rgb(colors[key]) if isinstance(colors[key], str) else colors[key]
        for slot in SHADE_SLOTS:
            u, v = slots[(key, slot)]
            px[u, v] = (*shade(base, SHADE_FACTORS[slot]), 255)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)


def write_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")


def client_entity_json(identifier, texture_path, geo_id):
    return {
        "format_version": "1.10.0",
        "minecraft:client_entity": {
            "description": {
                "identifier": identifier,
                "materials": {"default": "entity_alphatest"},
                "textures": {"default": texture_path},
                "geometry": {"default": geo_id},
                "render_controllers": ["controller.render.default"],
            }
        },
    }


def behavior_entity_json(identifier, family="atlantis_piece", width=0.05, height=0.05):
    return {
        "format_version": "1.21.90",
        "minecraft:entity": {
            "description": {
                "identifier": identifier,
                "is_spawnable": False,
                "is_summonable": True,
                "is_experimental": False,
            },
            "components": {
                "minecraft:type_family": {"family": ["bearcade", family]},
                "minecraft:health": {"value": 1024, "max": 1024},
                "minecraft:collision_box": {"width": width, "height": height},
                "minecraft:physics": {"has_gravity": False, "has_collision": False},
                "minecraft:pushable": {"is_pushable": False, "is_pushable_by_piston": False},
                "minecraft:persistent": {},
                "minecraft:damage_sensor": {"triggers": {"cause": "all", "deals_damage": "no"}},
            },
        },
    }


# ---------------------------------------------------------------- 预览渲染

FACE_DEFS = [
    # (法线, 4 个角(单位立方体内 0/1 坐标), 明暗)
    ((0, 0, 1), [(0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)], 0.98),
    ((0, 0, -1), [(1, 0, 0), (0, 0, 0), (0, 1, 0), (1, 1, 0)], 0.86),
    ((1, 0, 0), [(1, 0, 1), (1, 0, 0), (1, 1, 0), (1, 1, 1)], 0.75),
    ((-1, 0, 0), [(0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0)], 0.82),
    ((0, 1, 0), [(0, 1, 1), (1, 1, 1), (1, 1, 0), (0, 1, 0)], 1.2),
    ((0, -1, 0), [(0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)], 0.5),
]


def _camera_basis(yaw_deg, pitch_deg):
    yaw = math.radians(yaw_deg)
    pitch = math.radians(pitch_deg)
    # 相机位置方向(从原点看向相机)
    eye = (
        math.sin(yaw) * math.cos(pitch),
        math.sin(pitch),
        math.cos(yaw) * math.cos(pitch),
    )
    forward = (-eye[0], -eye[1], -eye[2])
    right = (math.cos(yaw), 0.0, -math.sin(yaw))
    up = (
        right[1] * forward[2] - right[2] * forward[1],
        right[2] * forward[0] - right[0] * forward[2],
        right[0] * forward[1] - right[1] * forward[0],
    )
    # up = forward x right (保证右手系)
    up = (
        forward[1] * right[2] - forward[2] * right[1],
        forward[2] * right[0] - forward[0] * right[2],
        forward[0] * right[1] - forward[1] * right[0],
    )
    return right, up, forward


def render_model(
    model,
    colors,
    path,
    scale=9,
    yaw_deg=-38,
    pitch_deg=26,
    size=(560, 460),
    title=None,
    water_grid=True,
    cell=32,
    grid_extent=3,
    center_override=None,
):
    boxes = greedy_boxes(model.vox)
    right, up, forward = _camera_basis(yaw_deg, pitch_deg)
    W, H = size
    img = Image.new("RGB", (W, H), (18, 38, 58))
    draw = ImageDraw.Draw(img)
    cx, cy = W / 2, H * 0.62

    def proj(p):
        return (
            cx + (p[0] * right[0] + p[1] * right[1] + p[2] * right[2]) * scale,
            cy - (p[0] * up[0] + p[1] * up[1] + p[2] * up[2]) * scale,
        )

    def depth(p):
        return p[0] * forward[0] + p[1] * forward[1] + p[2] * forward[2]

    # 水面网格
    if water_grid:
        n = grid_extent
        for gx in range(-n, n):
            for gz in range(-n, n):
                corners = [
                    (gx * cell, 0, gz * cell),
                    ((gx + 1) * cell, 0, gz * cell),
                    ((gx + 1) * cell, 0, (gz + 1) * cell),
                    (gx * cell, 0, (gz + 1) * cell),
                ]
                poly = [proj(c) for c in corners]
                base = (34, 92, 130) if (gx + gz) % 2 == 0 else (30, 84, 120)
                draw.polygon(poly, fill=base, outline=(24, 64, 94))
        # 中心格高亮
        corners = [
            (-cell / 2, 0, -cell / 2),
            (cell / 2, 0, -cell / 2),
            (cell / 2, 0, cell / 2),
            (-cell / 2, 0, cell / 2),
        ]
        draw.polygon([proj(c) for c in corners], outline=(120, 210, 255))

    # 阴影
    b = model.bounds()
    if b:
        mx = (b[0] + b[3] + 1) / 2
        mz = (b[2] + b[5] + 1) / 2
        r = max(b[3] - b[0], b[5] - b[2]) * 0.55
        sh = [(mx - r, 0, mz - r * 0.6), (mx + r, 0, mz - r * 0.6), (mx + r, 0, mz + r * 0.6), (mx - r, 0, mz + r * 0.6)]
        draw.polygon([proj(p) for p in sh], fill=(12, 26, 40))

    faces = []
    for (x0, y0, z0, x1, y1, z1, key) in boxes:
        base = colors[key] if isinstance(colors[key], tuple) else hex2rgb(colors[key])
        for normal, corners, face_shade in FACE_DEFS:
            if normal[0] * forward[0] + normal[1] * forward[1] + normal[2] * forward[2] > -0.001:
                continue  # 背面剔除
            poly_world = []
            for (u, v, w) in corners:
                poly_world.append(
                    (
                        x0 + (x1 - x0) * u,
                        y0 + (y1 - y0) * v,
                        z0 + (z1 - z0) * w,
                    )
                )
            center = (
                sum(p[0] for p in poly_world) / 4,
                sum(p[1] for p in poly_world) / 4,
                sum(p[2] for p in poly_world) / 4,
            )
            faces.append((depth(center), [proj(p) for p in poly_world], shade(base, face_shade)))
    faces.sort(key=lambda f: f[0], reverse=True)
    for _, poly, col in faces:
        draw.polygon(poly, fill=col)

    if title:
        font = load_font(30)
        tw = draw.textlength(title, font=font)
        draw.rectangle([(W - tw) / 2 - 14, 12, (W + tw) / 2 + 14, 58], fill=(10, 24, 38))
        draw.text(((W - tw) / 2, 18), title, font=font, fill=(230, 245, 255))

    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)
    return path


def render_montage(items, path, cols=3, cell_size=(420, 340), scale=7, title="Atlantis pieces"):
    """items: [(model, colors, label)]"""
    W = cell_size[0] * cols
    rows = (len(items) + cols - 1) // cols
    H = cell_size[1] * rows + 60
    img = Image.new("RGB", (W, H), (14, 30, 46))
    draw = ImageDraw.Draw(img)
    font = load_font(26)
    small = load_font(22)
    draw.text((20, 12), title, font=font, fill=(225, 240, 255))
    for i, (model, colors, label) in enumerate(items):
        r, c = divmod(i, cols)
        sub_path = os.path.join(os.path.dirname(path), f"__tmp_montage_{i}.png")
        render_model(model, colors, sub_path, scale=scale, size=cell_size)
        sub = Image.open(sub_path).convert("RGB")
        ox, oy = c * cell_size[0], 60 + r * cell_size[1]
        img.paste(sub, (ox, oy))
        draw.rectangle([ox, oy, ox + cell_size[0] - 1, oy + cell_size[1] - 1], outline=(40, 70, 100))
        tw = draw.textlength(label, font=small)
        draw.rectangle(
            [ox + 12, oy + cell_size[1] - 42, ox + 24 + tw, oy + cell_size[1] - 8],
            fill=(10, 24, 38),
        )
        draw.text((ox + 18, oy + cell_size[1] - 40), label, font=small, fill=(225, 240, 255))
        os.remove(sub_path)
    img.save(path)
    return path
