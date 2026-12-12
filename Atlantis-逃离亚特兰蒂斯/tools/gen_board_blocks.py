"""《逃离亚特兰蒂斯》棋盘方块生成器。

生成(行为包 + 资源包):
  1) 海底棋盘方块 4 象限(2×2 拼成一块带边框的棋盘基座,一整格高)
     bearcade:atlantis_base_nw / _ne / _sw / _se
  2) 陆地薄片 3 种(厚度:沙滩 < 森林 < 高山)+ 安全岛薄片
     bearcade:atlantis_plate_beach / _forest / _mountain / _safe
  3) 对应的 block JSON、terrain_texture.json、blocks.json、薄片几何体与 16×16 贴图
  4) 设计预览图 tools/preview/board_blocks.png

用法(在包目录下):
  <仓库自带 python> tools/gen_board_blocks.py
"""
import json
import os
import random
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BP_BLOCKS = os.path.join(ROOT, "blocks")
RP = os.path.join(ROOT, "resource-pack")
RP_MODELS = os.path.join(RP, "models", "blocks")
RP_TEX_BLOCKS = os.path.join(RP, "textures", "blocks")
RP_TEX = os.path.join(RP, "textures")
PREVIEW = os.path.join(ROOT, "tools", "preview")

BLOCK_FORMAT = "1.21.60"
GEO_FORMAT = "1.16.0"
PX = 16  # 单块贴图 16×16

# 沙滩 < 森林 < 高山(单位:1/16 方块),安全岛取中间值
PLATE_PX = {"beach": 2, "forest": 4, "mountain": 6, "safe": 4}
PLATE_MAP_COLOR = {
    "beach": "#E8DCA8",
    "forest": "#4E7438",
    "mountain": "#8C929A",
    "safe": "#F2E6C8",
}
PLATE_SOUND = {"beach": "sand", "forest": "grass", "mountain": "stone", "safe": "stone"}
# 薄片边框:外圈暗、内圈亮(四象限拼成整块 2×2 薄片的一圈边框)
PLATE_BORDER = {
    "beach": ((176, 156, 100), (246, 238, 198)),
    "forest": ((36, 60, 24), (124, 166, 90)),
    "mountain": ((84, 90, 96), (184, 190, 196)),
    "safe": ((186, 138, 32), (252, 244, 210)),
}
PLATE_QUADRANTS = (("nw", {"n", "w"}), ("ne", {"n", "e"}), ("sw", {"s", "w"}), ("se", {"s", "e"}))

BASE_DEEP = (17, 52, 70)
BASE_WAVE = (26, 72, 90)
BASE_LIGHT = (36, 92, 112)
BORDER = (118, 214, 230)
BORDER_INNER = (56, 130, 150)
BORDER_PX = 2


def ensure_dir(path):
    os.makedirs(path, exist_ok=True)


def base_quadrant_pixels(edges):
    """生成一块 16×16 的海底棋盘象限贴图。edges: 含 'n','s','w','e' 的集合。"""
    img = Image.new("RGBA", (PX, PX), (0, 0, 0, 0))
    px = img.load()
    rng = random.Random(hash(frozenset(edges)) & 0xFFFF)
    for y in range(PX):
        for x in range(PX):
            # 基础水纹:斜向条纹 + 少量噪点
            v = (x * 3 + y * 5 + (x * y) % 7) % 11
            if v < 3:
                color = BASE_WAVE
            elif v < 5:
                color = BASE_LIGHT
            else:
                color = BASE_DEEP
            # 离整块 2×2 中心越远越暗(中心 (16,16);象限坐标需要换算)
            # 四个象限分别偏移
            if "n" in edges:
                gx, gy = x + 16, y + 16
            elif "s" in edges:
                gx, gy = x + 16, y
            else:
                gx, gy = x, y
            if "w" in edges and "n" in edges:
                gx, gy = x + 16, y + 16
            elif "e" in edges and "n" in edges:
                gx, gy = x, y + 16
            elif "w" in edges and "s" in edges:
                gx, gy = x + 16, y
            elif "e" in edges and "s" in edges:
                gx, gy = x, y
            dist = max(abs(gx - 16), abs(gy - 16))
            factor = 1.12 - 0.018 * dist
            color = tuple(min(255, int(c * factor)) for c in color)
            if rng.random() < 0.04:
                color = tuple(min(255, c + 10) for c in color)
            px[x, y] = (*color, 255)
    # 边框(整块 2×2 的外缘)
    for level in range(BORDER_PX):
        col = BORDER if level == 0 else BORDER_INNER
        if "n" in edges:
            for x in range(PX):
                px[x, level] = (*col, 255)
        if "s" in edges:
            for x in range(PX):
                px[x, PX - 1 - level] = (*col, 255)
        if "w" in edges:
            for y in range(PX):
                px[level, y] = (*col, 255)
        if "e" in edges:
            for y in range(PX):
                px[PX - 1 - level, y] = (*col, 255)
    # 内圈细线(边框内侧一格暗线,增加厚度感)
    if "n" in edges:
        for x in range(PX):
            px[x, BORDER_PX] = darken(px[x, BORDER_PX], 0.75)
    if "s" in edges:
        for x in range(PX):
            px[x, PX - 1 - BORDER_PX] = darken(px[x, PX - 1 - BORDER_PX], 0.75)
    if "w" in edges:
        for y in range(PX):
            px[BORDER_PX, y] = darken(px[BORDER_PX, y], 0.75)
    if "e" in edges:
        for y in range(PX):
            px[PX - 1 - BORDER_PX, y] = darken(px[PX - 1 - BORDER_PX, y], 0.75)
    return img


def darken(pixel, factor):
    r, g, b, a = pixel
    return (int(r * factor), int(g * factor), int(b * factor), a)


def plate_texture(kind):
    """陆地薄片顶面贴图(16×16,四块拼成 2×2 薄片)。"""
    img = Image.new("RGBA", (PX, PX), (0, 0, 0, 0))
    px = img.load()
    rng = random.Random(20261101 + sum(ord(ch) for ch in kind))
    if kind == "beach":
        base, alt, light, dark = (232, 220, 168), (216, 202, 146), (245, 238, 200), (198, 182, 130)
        for y in range(PX):
            for x in range(PX):
                n = rng.random()
                color = base if n > 0.3 else alt
                if rng.random() < 0.08:
                    color = light
                if rng.random() < 0.05:
                    color = dark
                px[x, y] = (*color, 255)
        # 少量贝壳/小石子
        for _ in range(3):
            x, y = rng.randrange(PX), rng.randrange(PX)
            px[x, y] = (250, 246, 232, 255)
    elif kind == "forest":
        base, alt, light, dark = (78, 116, 56), (64, 100, 46), (100, 144, 68), (52, 84, 38)
        for y in range(PX):
            for x in range(PX):
                n = rng.random()
                color = base if n > 0.35 else alt
                if rng.random() < 0.12:
                    color = light
                if rng.random() < 0.1:
                    color = dark
                px[x, y] = (*color, 255)
        # 草叶
        for _ in range(6):
            x, y = rng.randrange(1, PX - 1), rng.randrange(1, PX - 1)
            px[x, y] = (120, 168, 82, 255)
            px[x, y - 1] = (132, 180, 92, 255)
        # 偶发小花
        for _ in range(2):
            x, y = rng.randrange(2, PX - 2), rng.randrange(2, PX - 2)
            px[x, y] = (238, 218, 96, 255)
    elif kind == "mountain":
        base, alt, light, dark = (140, 146, 152), (122, 128, 134), (172, 178, 184), (96, 102, 108)
        for y in range(PX):
            for x in range(PX):
                n = rng.random()
                color = base if n > 0.35 else alt
                if rng.random() < 0.06:
                    color = light
                if rng.random() < 0.07:
                    color = dark
                px[x, y] = (*color, 255)
        # 裂纹
        for _ in range(3):
            x0, y0 = rng.randrange(PX), rng.randrange(PX)
            for step in range(rng.randrange(3, 7)):
                x = (x0 + step) % PX
                y = (y0 + step // 2) % PX
                px[x, y] = (88, 94, 100, 255)
    else:  # safe
        base, alt, gold, light = (244, 236, 208), (232, 222, 190), (226, 184, 72), (252, 248, 228)
        for y in range(PX):
            for x in range(PX):
                color = base if (x + y) % 9 != 0 else alt
                px[x, y] = (*color, 255)
        # 金色斜纹
        for i in range(PX):
            if i % 7 in (0, 1):
                x = i
                y = (i * 5) % PX
                for k in range(3):
                    if 0 <= x + k < PX:
                        px[x + k, y] = (*gold, 255)
        # 边角亮饰
        for (x, y) in ((1, 1), (PX - 2, 1), (1, PX - 2), (PX - 2, PX - 2)):
            px[x, y] = (252, 246, 220, 255)
        _ = light
    return img


def write_png(img, path):
    ensure_dir(os.path.dirname(path))
    img.save(path)


def plate_quadrant_image(kind, edges):
    """薄片象限贴图:在地形纹理外侧按象限画一圈边框(四块拼成完整 2×2 薄片)。"""
    img = plate_texture(kind)
    px = img.load()
    outer, inner = PLATE_BORDER[kind]
    # 第 0 圈:暗色外沿;第 1 圈:亮色内沿(做出薄片"有边"的立体感)
    for level, color in ((0, outer), (1, inner)):
        if "n" in edges:
            for x in range(PX):
                px[x, level] = (*color, 255)
        if "s" in edges:
            for x in range(PX):
                px[x, PX - 1 - level] = (*color, 255)
        if "w" in edges:
            for y in range(PX):
                px[level, y] = (*color, 255)
        if "e" in edges:
            for y in range(PX):
                px[PX - 1 - level, y] = (*color, 255)
    return img


def block_json_base(name, texture, map_color):
    return {
        "format_version": BLOCK_FORMAT,
        "minecraft:block": {
            "description": {
                "identifier": f"bearcade:{name}",
                "register_to_creative_inventory": False,
            },
            "components": {
                "minecraft:material_instances": {
                    "*": {"texture": texture, "render_method": "opaque"}
                },
                "minecraft:destructible_by_mining": {"seconds_to_destroy": 999},
                "minecraft:destructible_by_explosion": {"explosion_resistance": 100},
                "minecraft:map_color": map_color,
            },
        },
    }


def block_json_plate(kind, quad):
    geo = f"geometry.atlantis_plate_{kind}"
    texture = f"atlantis_plate_{kind}_{quad}"
    h = PLATE_PX[kind]
    return {
        "format_version": BLOCK_FORMAT,
        "minecraft:block": {
            "description": {
                "identifier": f"bearcade:atlantis_plate_{kind}_{quad}",
                "register_to_creative_inventory": False,
            },
            "components": {
                "minecraft:geometry": geo,
                "minecraft:material_instances": {
                    "*": {"texture": texture, "render_method": "opaque"}
                },
                "minecraft:collision_box": {
                    "origin": [-8, 0, -8],
                    "size": [16, h, 16],
                },
                "minecraft:selection_box": {
                    "origin": [-8, 0, -8],
                    "size": [16, h, 16],
                },
                "minecraft:destructible_by_mining": {"seconds_to_destroy": 999},
                "minecraft:destructible_by_explosion": {"explosion_resistance": 100},
                "minecraft:map_color": PLATE_MAP_COLOR[kind],
            },
        },
    }


def plate_geometry(kind):
    h = PLATE_PX[kind]
    cube = {
        "origin": [-8, 0, -8],
        "size": [16, h, 16],
        # 注意:自定义几何体的"up"面 UV 方向与原版完整方块(full block)相反,
        # 这里把 up 面 UV 旋转 180°(uv 起点放右下、尺寸取负),让薄片顶面纹理
        # 与基座(原版 full block)的朝向一致;否则 2×2 边框会拼成十字。
        "uv": {
            "up": {"uv": [16, 16], "uv_size": [-16, -16]},
            "down": {"uv": [0, 0], "uv_size": [16, 16]},
            "north": {"uv": [0, 16 - h], "uv_size": [16, h]},
            "south": {"uv": [0, 16 - h], "uv_size": [16, h]},
            "east": {"uv": [0, 16 - h], "uv_size": [16, h]},
            "west": {"uv": [0, 16 - h], "uv_size": [16, h]},
        },
    }
    return {
        "format_version": GEO_FORMAT,
        "minecraft:geometry": [
            {
                "description": {
                    "identifier": f"geometry.atlantis_plate_{kind}",
                    "texture_width": 16,
                    "texture_height": 16,
                    "visible_bounds_width": 16,
                    "visible_bounds_height": 16,
                    "visible_bounds_offset": [0, 8, 0],
                },
                "bones": [
                    {"name": "body", "pivot": [0, 0, 0], "cubes": [cube]}
                ],
            }
        ],
    }


def write_json(path, data):
    ensure_dir(os.path.dirname(path))
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")


def clean_old_assets():
    """重新生成前清掉旧版本生成的方块/贴图/模型,避免残留单象限旧文件。"""
    for folder, suffixes in (
        (BP_BLOCKS, (".json",)),
        (RP_TEX_BLOCKS, (".png",)),
        (RP_MODELS, (".geo.json",)),
    ):
        if not os.path.isdir(folder):
            continue
        for name in os.listdir(folder):
            if not name.startswith("atlantis_"):
                continue
            if any(name.endswith(s) for s in suffixes):
                os.remove(os.path.join(folder, name))


def build_assets():
    ensure_dir(BP_BLOCKS)
    ensure_dir(RP_MODELS)
    ensure_dir(RP_TEX_BLOCKS)
    clean_old_assets()

    terrain_texture = {
        "resource_pack_name": "bearcade_atlantis",
        "texture_name": "atlas.terrain",
        "padding": 8,
        "num_mip_levels": 4,
        "texture_data": {},
    }
    blocks_json = {"format_version": "1.19.0"}

    # 1) 海底棋盘基座四象限
    quadrants = [
        ("nw", {"n", "w"}),
        ("ne", {"n", "e"}),
        ("sw", {"s", "w"}),
        ("se", {"s", "e"}),
    ]
    for name, edges in quadrants:
        img = base_quadrant_pixels(edges)
        block_name = f"atlantis_base_{name}"
        write_png(img, os.path.join(RP_TEX_BLOCKS, f"{block_name}.png"))
        write_json(
            os.path.join(BP_BLOCKS, f"{block_name}.json"),
            block_json_base(block_name, block_name, "#1B4A63"),
        )
        terrain_texture["texture_data"][block_name] = {
            "textures": f"textures/blocks/{block_name}"
        }
        blocks_json[f"bearcade:{block_name}"] = {
            "textures": block_name,
            "sound": "stone",
        }

    # 2) 陆地薄片 + 安全岛薄片(每种 4 个象限块,拼成一块带边框的 2×2 薄片)
    for kind in ("beach", "forest", "mountain", "safe"):
        write_json(
            os.path.join(RP_MODELS, f"atlantis_plate_{kind}.geo.json"),
            plate_geometry(kind),
        )
        for quad, edges in PLATE_QUADRANTS:
            img = plate_quadrant_image(kind, edges)
            block_name = f"atlantis_plate_{kind}_{quad}"
            write_png(img, os.path.join(RP_TEX_BLOCKS, f"{block_name}.png"))
            write_json(
                os.path.join(BP_BLOCKS, f"{block_name}.json"),
                block_json_plate(kind, quad),
            )
            terrain_texture["texture_data"][block_name] = {
                "textures": f"textures/blocks/{block_name}"
            }
            blocks_json[f"bearcade:atlantis_plate_{kind}_{quad}"] = {
                "textures": block_name,
                "sound": PLATE_SOUND[kind],
            }

    write_json(os.path.join(RP_TEX, "terrain_texture.json"), terrain_texture)
    write_json(os.path.join(RP, "blocks.json"), blocks_json)

    # 3) 预览图
    make_preview()

    print("已生成:")
    print(f"  行为包方块定义 {len(os.listdir(BP_BLOCKS))} 个(基座 4 + 薄片 16) -> {BP_BLOCKS}")
    print(f"  薄片几何体 4 个 -> {RP_MODELS}")
    print(f"  方块贴图(基座 4 + 薄片 16)+ terrain_texture.json -> {RP_TEX_BLOCKS}")
    print(f"  resource-pack/blocks.json")
    print(f"  预览图 {os.path.join(PREVIEW, 'board_blocks.png')}")


def load_font(size):
    for path in (
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\simhei.ttf",
    ):
        if os.path.exists(path):
            try:
                from PIL import ImageFont

                return ImageFont.truetype(path, size)
            except Exception:
                continue
    from PIL import ImageFont

    return ImageFont.load_default()


def make_preview():
    ensure_dir(PREVIEW)
    scale = 10
    W, H = 1360, 900
    img = Image.new("RGB", (W, H), (16, 24, 34))
    draw = ImageDraw.Draw(img)
    title_font = load_font(30)
    label_font = load_font(22)
    mid_font = load_font(19)
    small_font = load_font(17)
    draw.text((28, 18), "逃离亚特兰蒂斯 · 棋盘方块设计预览", font=title_font, fill=(232, 244, 255))
    draw.text((28, 62), "全部为自定义方块:海底棋盘基座(2×2 带边框,整格高)+ 陆地/安全岛薄片(2×2,很薄)",
              font=mid_font, fill=(150, 185, 210))

    # ---- 左:海底棋盘 2×2 拼合 ----
    base_img = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    for dx, dz, name in ((0, 0, "nw"), (1, 0, "ne"), (0, 1, "sw"), (1, 1, "se")):
        q = Image.open(os.path.join(RP_TEX_BLOCKS, f"atlantis_base_{name}.png")).convert("RGBA")
        base_img.paste(q, (dx * 16, dz * 16))
    base_big = base_img.resize((32 * scale, 32 * scale), Image.NEAREST)
    base_x, base_y = 60, 140
    img.paste(base_big, (base_x, base_y))
    draw.rectangle([base_x - 3, base_y - 3, base_x + 32 * scale + 3, base_y + 32 * scale + 3],
                   outline=(70, 110, 130), width=2)
    draw.text((base_x, base_y + 32 * scale + 18),
              "海底棋盘基座", font=label_font, fill=(226, 242, 255))
    draw.text((base_x, base_y + 32 * scale + 50),
              "4 块象限贴图拼成一块 2×2 棋盘格", font=small_font, fill=(160, 190, 210))
    draw.text((base_x, base_y + 32 * scale + 74),
              "整格高 · 青蓝边框 · 海洋格/沉没格露出它", font=small_font, fill=(160, 190, 210))

    # ---- 右:薄片四类(顶面 + 厚度示意)----
    gx0 = base_x + 32 * scale + 80
    draw.text((gx0, 140), "陆地/安全岛薄片(4 象限拼 2×2,同样带边框)", font=label_font, fill=(226, 242, 255))
    names = {"beach": "沙滩", "forest": "森林", "mountain": "高山", "safe": "安全岛"}
    top_scale = 5
    for i, kind in enumerate(("beach", "forest", "mountain", "safe")):
        px = gx0 + i * 196
        py = 190
        draw.text((px, py), f"{names[kind]}薄片", font=mid_font, fill=(232, 244, 255))
        tile = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        for qi, (quad, _edges) in enumerate(PLATE_QUADRANTS):
            dx, dz = qi % 2, qi // 2
            qimg = Image.open(
                os.path.join(RP_TEX_BLOCKS, f"atlantis_plate_{kind}_{quad}.png")
            ).convert("RGBA")
            tile.paste(qimg, (dx * 16, dz * 16))
        top = tile.resize((32 * top_scale, 32 * top_scale), Image.NEAREST)
        img.paste(top, (px, py + 34))
        draw.rectangle([px - 2, py + 32, px + 32 * top_scale + 2, py + 34 + 32 * top_scale],
                       outline=(60, 82, 98), width=1)
        # 厚度示意(放大绘制,标注真实比例)
        h = PLATE_PX[kind]
        bar_y = py + 34 + 32 * top_scale + 22
        bar_h = h * 14
        draw.text((px, bar_y - 24), f"厚度 {h}/16 格", font=small_font, fill=(150, 200, 170))
        draw.rectangle([px, bar_y, px + 150, bar_y + bar_h],
                       fill=(120, 96, 66) if kind in ("beach", "forest", "safe") else (96, 100, 106))
        draw.line([px, bar_y, px + 150, bar_y], fill=(235, 240, 245), width=2)
        draw.text((px + 158, bar_y + max(0, bar_h // 2 - 9)),
                  f"{h}/16", font=small_font, fill=(190, 205, 220))

    # ---- 底:沉没前后侧视对比 ----
    draw.text((60, 566), "沉没前后(侧视示意,缩放已放大)", font=label_font, fill=(226, 242, 255))
    block_w, block_h = 300, 90
    # 沉没前:基座 + 薄片
    draw.text((60, 612), "沉没前:基座 + 薄片", font=mid_font, fill=(232, 244, 255))
    base_rect = [60, 690, 60 + block_w, 690 + block_h]
    draw.rectangle(base_rect, fill=(26, 72, 90), outline=(118, 214, 230), width=3)
    plate_h = 6 * 6
    draw.rectangle([60, 690 - plate_h, 60 + block_w, 690], fill=(78, 116, 56), outline=(120, 160, 96))
    draw.text((60, 690 + block_h + 12), "薄片(陆地块,厚度 2~6/16 格)", font=small_font, fill=(160, 190, 210))
    # 沉没后:只剩基座
    ox = 60 + block_w + 120
    draw.text((ox, 612), "沉没后:薄片移除,露出带边框基座", font=mid_font, fill=(232, 244, 255))
    draw.rectangle([ox, 690, ox + block_w, 690 + block_h], fill=(26, 72, 90), outline=(118, 214, 230), width=3)
    draw.text((ox, 690 + block_h + 12), "海面格 → 与普通海洋格外观一致", font=small_font, fill=(160, 190, 210))

    img.save(os.path.join(PREVIEW, "board_blocks.png"))

if __name__ == "__main__":
    random.seed(20261101)
    build_assets()
