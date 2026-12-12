"""等距预览渲染重写版:自动取景 + 水面网格 + 阴影 + 标题。

render_model(model, colors, path, yaw_deg, pitch_deg, size, title, ...)
render_montage(items, path, ...)  # items: [(model, colors, label, yaw, pitch)]
"""
import math
import os
from PIL import Image, ImageDraw, ImageFont

from voxel_lib import greedy_boxes, hex2rgb, shade, load_font

FACE_DEFS = [
    ((0, 0, 1), [(0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)], 0.98),
    ((0, 0, -1), [(1, 0, 0), (0, 0, 0), (0, 1, 0), (1, 1, 0)], 0.86),
    ((1, 0, 0), [(1, 0, 1), (1, 0, 0), (1, 1, 0), (1, 1, 1)], 0.75),
    ((-1, 0, 0), [(0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0)], 0.82),
    ((0, 1, 0), [(0, 1, 1), (1, 1, 1), (1, 1, 0), (0, 1, 0)], 1.22),
    ((0, -1, 0), [(0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)], 0.5),
]


def _camera_basis(yaw_deg, pitch_deg):
    yaw = math.radians(yaw_deg)
    pitch = math.radians(pitch_deg)
    eye = (
        math.sin(yaw) * math.cos(pitch),
        math.sin(pitch),
        math.cos(yaw) * math.cos(pitch),
    )
    forward = (-eye[0], -eye[1], -eye[2])
    right = (math.cos(yaw), 0.0, -math.sin(yaw))
    # 相机上方向 = right × forward(右手系,保证世界 +y 在屏幕上朝上)
    up = (
        right[1] * forward[2] - right[2] * forward[1],
        right[2] * forward[0] - right[0] * forward[2],
        right[0] * forward[1] - right[1] * forward[0],
    )
    return right, up, forward


def render_model(
    model,
    colors,
    path,
    yaw_deg=-18,
    pitch_deg=20,
    size=(620, 480),
    title=None,
    water_grid=True,
    cell=32,
    grid_extent=None,
    margin=54,
):
    boxes = greedy_boxes(model.vox)
    right, up, forward = _camera_basis(yaw_deg, pitch_deg)
    W, H = size
    img = Image.new("RGB", (W, H), (18, 38, 58))
    draw = ImageDraw.Draw(img)

    def dir_x(p):
        return p[0] * right[0] + p[1] * right[1] + p[2] * right[2]

    def dir_y(p):
        return p[0] * up[0] + p[1] * up[1] + p[2] * up[2]

    def depth(p):
        return p[0] * forward[0] + p[1] * forward[1] + p[2] * forward[2]

    b = model.bounds() or (0, 0, 0, 1, 1, 1)
    label_space = 64 if title else 20

    # 自动取景:只按模型包围盒取景(水面网格画满全屏即可)
    pts = []
    for (x0, y0, z0, x1, y1, z1, _k) in boxes:
        for xx in (x0, x1):
            for yy in (y0, y1):
                for zz in (z0, z1):
                    pts.append((xx, yy, zz))
    xs = [dir_x(p) for p in pts]
    ys = [dir_y(p) for p in pts]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    pad = 6
    sx = (W - 2 * margin) / max(1e-6, maxx - minx + pad)
    sy = (H - 2 * margin - label_space) / max(1e-6, maxy - miny + pad)
    scale = min(sx, sy)
    offx = W / 2 - (minx + maxx) / 2 * scale
    offy = (H - label_space) / 2 + (miny + maxy) / 2 * scale

    def proj(p):
        return (offx + dir_x(p) * scale, offy - dir_y(p) * scale)

    # 水面网格:铺满整个画面
    if water_grid:
        if grid_extent is None:
            grid_extent = int(max(W, H) / (scale * cell)) + 2
        n = grid_extent
        for gxi in range(-n, n):
            for gzi in range(-n, n):
                corners = [
                    (gxi * cell, 0, gzi * cell),
                    ((gxi + 1) * cell, 0, gzi * cell),
                    ((gxi + 1) * cell, 0, (gzi + 1) * cell),
                    (gxi * cell, 0, (gzi + 1) * cell),
                ]
                poly = [proj(c) for c in corners]
                base = (33, 90, 128) if (gxi + gzi) % 2 == 0 else (29, 82, 118)
                draw.polygon(poly, fill=base, outline=(24, 64, 94))
        corners = [
            (-cell / 2, 0, -cell / 2),
            (cell / 2, 0, -cell / 2),
            (cell / 2, 0, cell / 2),
            (-cell / 2, 0, cell / 2),
        ]
        draw.polygon([proj(c) for c in corners], outline=(110, 200, 245))

    # 阴影
    mx = (b[0] + b[3] + 1) / 2
    mz = (b[2] + b[5] + 1) / 2
    r = max(b[3] - b[0], b[5] - b[2]) * 0.6
    sh = [
        (mx - r, 0, mz - r * 0.55),
        (mx + r, 0, mz - r * 0.55),
        (mx + r, 0, mz + r * 0.55),
        (mx - r, 0, mz + r * 0.55),
    ]
    draw.polygon([proj(p) for p in sh], fill=(12, 26, 40))

    # 面绘制
    faces = []
    for (x0, y0, z0, x1, y1, z1, key) in boxes:
        base = colors[key] if isinstance(colors[key], tuple) else hex2rgb(colors[key])
        for normal, corners, face_shade in FACE_DEFS:
            if normal[0] * forward[0] + normal[1] * forward[1] + normal[2] * forward[2] > -0.001:
                continue
            poly_world = []
            for (u, v, w) in corners:
                poly_world.append(
                    (
                        x0 + (x1 - x0) * u,
                        y0 + (y1 - y0) * v,
                        z0 + (z1 - z0) * w,
                    )
                )
            center = tuple(sum(p[i] for p in poly_world) / 4 for i in range(3))
            faces.append((depth(center), [proj(p) for p in poly_world], shade(base, face_shade)))
    faces.sort(key=lambda f: f[0], reverse=True)
    for _, poly, col in faces:
        draw.polygon(poly, fill=col)

    if title:
        font = load_font(26)
        tw = draw.textlength(title, font=font)
        draw.rectangle([(W - tw) / 2 - 14, 12, (W + tw) / 2 + 14, 52], fill=(10, 24, 38))
        draw.text(((W - tw) / 2, 17), title, font=font, fill=(230, 245, 255))

    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)
    return path


def render_montage(items, path, cols=3, cell_size=(460, 380), title="Atlantis pieces"):
    """items: [(model, colors, label, yaw_deg, pitch_deg)];复用单模型渲染再拼接。"""
    W = cell_size[0] * cols
    rows = (len(items) + cols - 1) // cols
    H = cell_size[1] * rows + 56
    img = Image.new("RGB", (W, H), (14, 30, 46))
    draw = ImageDraw.Draw(img)
    font = load_font(26)
    small = load_font(20)
    draw.text((18, 10), title, font=font, fill=(225, 240, 255))
    tmp_paths = []
    for i, (model, colors, label, yaw, pitch) in enumerate(items):
        tmp = os.path.join(os.path.dirname(path), f"__tmp_m{i}.png")
        render_model(
            model,
            colors,
            tmp,
            yaw_deg=yaw,
            pitch_deg=pitch,
            size=cell_size,
            title=label,
        )
        tmp_paths.append(tmp)
        sub = Image.open(tmp).convert("RGB")
        r, c = divmod(i, cols)
        ox, oy = c * cell_size[0], 56 + r * cell_size[1]
        img.paste(sub, (ox, oy))
        draw.rectangle(
            [ox, oy, ox + cell_size[0] - 1, oy + cell_size[1] - 1],
            outline=(40, 70, 100),
        )
    for p in tmp_paths:
        os.remove(p)
    img.save(path)
    return path
