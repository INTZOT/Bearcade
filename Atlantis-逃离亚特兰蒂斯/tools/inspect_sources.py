"""检查参考剪影图:尺寸、背景色、主体颜色、外接框。"""
from PIL import Image
from collections import Counter
import os

d = r"D:\Life\安慕希\筹划组\Bearcade曾用\Bearcade\Atlantis-逃离亚特兰蒂斯\tools\sources"
for fn in ["shark_fin.png", "whale.png", "boat.png", "sea_dragon.png", "meeple.png"]:
    img = Image.open(os.path.join(d, fn)).convert("RGBA")
    w, h = img.size
    px = img.load()
    cnt = Counter()
    for y in range(0, h, 2):
        for x in range(0, w, 2):
            r, g, b, a = px[x, y]
            if a < 128:
                cnt["transparent"] += 1
            else:
                cnt[(r // 24 * 24, g // 24 * 24, b // 24 * 24)] += 1
    print(f"== {fn} {w}x{h}")
    for c, n in cnt.most_common(10):
        print("   ", c, n)
    # 外接框:非背景色(取最常见的两个颜色作为背景)
    bg = set()
    for c, n in cnt.most_common(2):
        if c != "transparent":
            bg.add(c)
    minx, miny, maxx, maxy = w, h, -1, -1
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 128:
                continue
            c = (r // 24 * 24, g // 24 * 24, b // 24 * 24)
            if c in bg:
                continue
            if c[0] > 235 and c[1] > 235 and c[2] > 235:
                continue
            minx, miny = min(minx, x), min(miny, y)
            maxx, maxy = max(maxx, x), max(maxy, y)
    print(f"   bbox=({minx},{miny})-({maxx},{maxy}) size={maxx-minx+1}x{maxy-miny+1}")
