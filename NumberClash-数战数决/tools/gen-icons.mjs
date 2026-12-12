// 生成 NumberClash 道具图标(32×32 像素风,与用户提供贴图同一套视觉语言):
// 深色描边 + 同族色噪点底 + 白字黑边字形;输出到包的 resource-pack/textures/items/。
import { PNG } from "pngjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const OUT_DIR = path.join(
  process.cwd(),
  "NumberClash-数战数决",
  "resource-pack",
  "textures",
  "items",
);
const SIZE = 32;
const BORDER = 2;

// ===== 调色板:每个族一条色阶 =====
const FAMILIES = {
  plus: ["#3f9b2d", "#2f7a22", "#56bd3f", "#7fdd66"],
  minus: ["#b5372e", "#8e2822", "#d24c40", "#e06a5a"],
  mul: ["#b98a1e", "#8f6912", "#d9a72c", "#eac14a"],
  div: ["#2f6fb5", "#235488", "#4289d4", "#62a4e8"],
  // 取反:青色系(与除法蓝、对调紫区分开)
  reflect: ["#1f7f96", "#145c70", "#35a8c2", "#5cc9de"],
  // 对调:参照用户原稿的紫色循环箭头配色
  swap: ["#7c44c4", "#5a2f96", "#9c66dd", "#bb8cef"],
  mode: ["#2f9b8f", "#237a70", "#42bcae", "#62d3c5"],
};

const OUTLINE = [12, 12, 12, 255];
const WHITE = [246, 246, 242, 255];
const BLACK = [10, 10, 10, 255];

function hexToRgba(hex, alpha = 255) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha];
}

/** mulberry32 确定性伪随机 */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function put(png, x, y, rgba) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  const i = (SIZE * y + x) << 2;
  png.data[i] = rgba[0];
  png.data[i + 1] = rgba[1];
  png.data[i + 2] = rgba[2];
  png.data[i + 3] = rgba[3] ?? 255;
}

function rect(png, x, y, w, h, rgba) {
  for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) put(png, x + dx, y + dy, rgba);
}

// ===== 3×5 像素字形 =====
const FONT = {
  0: ["###", "#.#", "#.#", "#.#", "###"],
  1: [".#.", "##.", ".#.", ".#.", "###"],
  2: ["###", "..#", "###", "#..", "###"],
  3: ["###", "..#", "###", "..#", "###"],
  4: ["#.#", "#.#", "###", "..#", "..#"],
  5: ["###", "#..", "###", "..#", "###"],
  6: ["###", "#..", "###", "#.#", "###"],
  7: ["###", "..#", "..#", "..#", "..#"],
  8: ["###", "#.#", "###", "#.#", "###"],
  9: ["###", "#.#", "###", "..#", "###"],
  "+": ["...", ".#.", "###", ".#.", "..."],
  "-": ["...", "...", "###", "...", "..."],
  x: ["...", "#.#", ".#.", "#.#", "..."],
  "/": ["..#", "..#", ".#.", "#..", "#.."],
  "÷": [".#.", "...", "###", "...", ".#."],
  "?": ["###", "..#", ".##", "...", ".#."],
};

/** 画字形:outline 扩 1 像素,fill 填白 */
function drawBitmap(png, char, scale, ox, oy, fill = WHITE) {
  const bm = FONT[char];
  if (!bm) throw new Error(`unknown glyph ${char}`);
  const w = bm[0].length;
  for (let cy = 0; cy < bm.length; cy++) {
    for (let cx = 0; cx < w; cx++) {
      if (bm[cy][cx] !== "#") continue;
      rect(png, ox + cx * scale - 1, oy + cy * scale - 1, scale + 2, scale + 2, BLACK);
    }
  }
  for (let cy = 0; cy < bm.length; cy++) {
    for (let cx = 0; cx < w; cx++) {
      if (bm[cy][cx] !== "#") continue;
      rect(png, ox + cx * scale, oy + cy * scale, scale, scale, fill);
    }
  }
}

function textWidth(text, scale, gap) {
  return text.length * 3 * scale + (text.length - 1) * gap;
}

/** 居中画一行字形(白字黑边) */
function drawText(png, text, scale, gap = 3, y) {
  const w = textWidth(text, scale, gap);
  let x = Math.floor((SIZE - w) / 2);
  const yy = y ?? Math.floor((SIZE - 5 * scale) / 2);
  for (const ch of text) {
    drawBitmap(png, ch, scale, x, yy);
    x += 3 * scale + gap;
  }
}

/** 双头水平箭头(⇄):取反用 */
function drawTwoHeadArrow(png, cy, x1, x2) {
  const shaft = cy - 1;
  rect(png, x1, shaft - 1, x2 - x1, 4, BLACK);
  rect(png, x1, shaft, x2 - x1, 2, WHITE);
  // 左箭头
  for (let i = 0; i <= 4; i++) {
    rect(png, x1 - 4 + i, cy - i, 2, 2 * i + 1, BLACK_PLACEHOLDER);
  }
  // 右箭头
  for (let i = 0; i <= 4; i++) {
    rect(png, x2 + 2 - i, cy - i, 2, 2 * i + 1, BLACK_PLACEHOLDER);
  }
  // 重新描白内部
  for (let i = 1; i <= 3; i++) {
    rect(png, x1 - 3 + i, cy - i + 1, 1, 2 * i - 1, WHITE);
    rect(png, x2 + 1 - i, cy - i + 1, 1, 2 * i - 1, WHITE);
  }
}
const BLACK_PLACEHOLDER = BLACK;

/** 水平单向箭头:dir=1 向右,-1 向左;y 为箭杆中线(备用字形) */
function drawHorizArrow(png, y, tailX, tipX, dir) {
  const len = Math.abs(tipX - tailX);
  // 黑色外扩 → 白色内芯(箭杆)
  rect(png, Math.min(tailX, tipX), y - 2, len + 1, 5, BLACK);
  rect(png, Math.min(tailX, tipX), y - 1, len + 1, 3, WHITE);
  // 箭头三角
  for (let i = 0; i <= 5; i++) {
    const half = 6 - i;
    const x = tipX - dir * i;
    rect(png, x, y - half, 1, half * 2 + 1, BLACK);
    rect(png, x - dir, y - half + 2, 1, half * 2 - 3, WHITE);
  }
}

// ===== 对调:参照用户原稿的「循环双箭头」造型 =====
// 两段圆弧 + 沿切线方向伸出的箭头,形成首尾相接的交换循环。
const SWAP_CX = 15.5;
const SWAP_CY = 15.5;
const SWAP_RADIUS = 10;

/** 实心圆(用于圆弧采样描粗) */
function fillDisc(png, cx, cy, radius, color) {
  const r2 = radius * radius;
  for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) {
    for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r2) put(png, x, y, color);
    }
  }
}

/** 按角度区间画一段圆弧:逐角度采样实心圆,形成粗细均匀的弧带 */
function drawArcBand(png, cx, cy, radius, a1, a2, thickness, color) {
  const span = Math.abs(a2 - a1);
  const steps = Math.max(2, Math.ceil(span * 2));
  for (let i = 0; i <= steps; i++) {
    const deg = a1 + ((a2 - a1) * i) / steps;
    const rad = (deg * Math.PI) / 180;
    fillDisc(
      png,
      cx + radius * Math.cos(rad),
      cy + radius * Math.sin(rad),
      thickness,
      color,
    );
  }
}

/** 三角形填充(重心坐标判定) */
function fillTriangle(png, p1, p2, p3, color) {
  const minX = Math.floor(Math.min(p1[0], p2[0], p3[0]));
  const maxX = Math.ceil(Math.max(p1[0], p2[0], p3[0]));
  const minY = Math.floor(Math.min(p1[1], p2[1], p3[1]));
  const maxY = Math.ceil(Math.max(p1[1], p2[1], p3[1]));
  const edge = (x1, y1, x2, y2, x3, y3) =>
    (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
  const area = edge(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
  if (area === 0) return;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const w1 = edge(px, py, p2[0], p2[1], p3[0], p3[1]) / area;
      const w2 = edge(p1[0], p1[1], px, py, p3[0], p3[1]) / area;
      const w3 = 1 - w1 - w2;
      if (w1 >= 0 && w2 >= 0 && w3 >= 0) put(png, x, y, color);
    }
  }
}

/** 沿切线方向画三角箭头:base 从弧端点沿切线偏移 gap 后再起笔,形成明显"倒钩" */
function drawArrowHead(png, ex, ey, tx, ty, gap, length, halfWidth, color) {
  const baseX = ex + tx * gap;
  const baseY = ey + ty * gap;
  const tipX = baseX + tx * length;
  const tipY = baseY + ty * length;
  const perpX = -ty;
  const perpY = tx;
  fillTriangle(
    png,
    [tipX, tipY],
    [baseX + perpX * halfWidth, baseY + perpY * halfWidth],
    [baseX - perpX * halfWidth, baseY - perpY * halfWidth],
    color,
  );
}

/** 对调图标:两段圆弧 + 两个宽三角箭头,循环交换造型(贴近原稿) */
function drawSwapCycle(png) {
  // 上弧:左 → 右上;下弧:右下 → 左;两端接宽箭头,箭头指向下一段弧的起点
  const arcs = [
    { a1: 210, a2: 320 },
    { a1: 30, a2: 140 },
  ];
  const heads = [];
  for (const arc of arcs) {
    const rad = (arc.a2 * Math.PI) / 180;
    const ex = SWAP_CX + SWAP_RADIUS * Math.cos(rad);
    const ey = SWAP_CY + SWAP_RADIUS * Math.sin(rad);
    // 切线方向(沿角度增大方向)
    heads.push({ ex, ey, tx: -Math.sin(rad), ty: Math.cos(rad) });
  }
  // 先黑后白:黑色外轮廓 + 白色内芯;箭杆略细、箭头明显加宽形成倒钩
  for (const arc of arcs) {
    drawArcBand(png, SWAP_CX, SWAP_CY, SWAP_RADIUS, arc.a1, arc.a2, 2.6, BLACK);
  }
  for (const head of heads) {
    drawArrowHead(png, head.ex, head.ey, head.tx, head.ty, 0.5, 6.5, 5.5, BLACK);
  }
  for (const arc of arcs) {
    drawArcBand(png, SWAP_CX, SWAP_CY, SWAP_RADIUS, arc.a1, arc.a2, 1.5, WHITE);
  }
  for (const head of heads) {
    drawArrowHead(png, head.ex, head.ey, head.tx, head.ty, 0.5, 4.2, 3.4, WHITE);
  }
}

/** 三横条(模式选择用) */
function drawModeBars(png) {
  const colors = [
    hexToRgba(FAMILIES.plus[2]),
    hexToRgba(FAMILIES.mul[2]),
    hexToRgba(FAMILIES.div[2]),
  ];
  for (let i = 0; i < 3; i++) {
    const y = 8 + i * 6;
    rect(png, 7, y - 1, 20, 6, BLACK);
    rect(png, 8, y, 18, 4, colors[i]);
  }
}

/** 底图:外描边 + 噪点色块 + 内阴影 */
function makeBase(png, familyKey, seed) {
  const [base, dark, light, hi] = FAMILIES[familyKey].map((h) => hexToRgba(h));
  const rand = rng(seed);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const r = rand();
      let color;
      if (r < 0.52) color = base;
      else if (r < 0.74) color = dark;
      else if (r < 0.93) color = light;
      else color = hi;
      // 斜向高光带
      if ((x + y) % 11 === 0) color = light;
      put(png, x, y, color);
    }
  }
  // 外描边(2px)
  for (let i = 0; i < SIZE; i++) {
    for (let b = 0; b < BORDER; b++) {
      put(png, i, b, OUTLINE);
      put(png, i, SIZE - 1 - b, OUTLINE);
      put(png, b, i, OUTLINE);
      put(png, SIZE - 1 - b, i, OUTLINE);
    }
  }
  // 四角倒角
  for (const [cx, cy] of [
    [0, 0],
    [SIZE - 1, 0],
    [0, SIZE - 1],
    [SIZE - 1, SIZE - 1],
  ]) {
    const sx = cx === 0 ? 1 : -1;
    const sy = cy === 0 ? 1 : -1;
    put(png, cx, cy, [0, 0, 0, 0]);
    put(png, cx + sx, cy, [0, 0, 0, 0]);
    put(png, cx, cy + sy, [0, 0, 0, 0]);
  }
  // 内阴影:顶部亮、底部暗
  for (let x = BORDER + 1; x < SIZE - BORDER - 1; x++) {
    put(png, x, BORDER + 1, light);
    put(png, x, SIZE - BORDER - 2, dark);
  }
  for (let y = BORDER + 1; y < SIZE - BORDER - 1; y++) {
    put(png, BORDER + 1, y, light);
    put(png, SIZE - BORDER - 2, y, dark);
  }
}

function newPng() {
  const png = new PNG({ width: SIZE, height: SIZE });
  png.data.fill(0);
  return png;
}

// ===== 图标定义 =====
const ICONS = [
  { file: "plus1", family: "plus", glyph: "+1", seed: 11 },
  { file: "plus2", family: "plus", glyph: "+2", seed: 12 },
  { file: "plus3", family: "plus", glyph: "+3", seed: 13 },
  { file: "plus5", family: "plus", glyph: "+5", seed: 14 },
  { file: "minus1", family: "minus", glyph: "-1", seed: 21 },
  { file: "minus2", family: "minus", glyph: "-2", seed: 22 },
  { file: "minus3", family: "minus", glyph: "-3", seed: 23 },
  { file: "minus5", family: "minus", glyph: "-5", seed: 24 },
  { file: "mul2", family: "mul", glyph: "x2", seed: 31 },
  { file: "mul3", family: "mul", glyph: "x3", seed: 32 },
  { file: "mul5", family: "mul", glyph: "x5", seed: 33 },
  { file: "div2", family: "div", glyph: "÷2", seed: 41 },
  { file: "div3", family: "div", glyph: "÷3", seed: 42 },
  { file: "div5", family: "div", glyph: "÷5", seed: 43 },
  { file: "reflect10", family: "reflect", glyph: "10", seed: 51, reflect: true },
  { file: "reflect20", family: "reflect", glyph: "20", seed: 52, reflect: true },
  { file: "reflect50", family: "reflect", glyph: "50", seed: 53, reflect: true },
  { file: "reflect100", family: "reflect", glyph: "100", seed: 54, reflect: true },
  { file: "swap", family: "swap", seed: 61, swap: true },
  { file: "mode", family: "mode", seed: 71, mode: true },
];

await mkdir(OUT_DIR, { recursive: true });

for (const icon of ICONS) {
  const png = newPng();
  makeBase(png, icon.family, icon.seed);
  if (icon.reflect) {
    drawText(png, icon.glyph, 2, 2, 4);
    drawTwoHeadArrow(png, 22, 9, 21);
  } else if (icon.swap) {
    drawSwapCycle(png);
  } else if (icon.mode) {
    drawModeBars(png);
  } else {
    drawText(png, icon.glyph, 3, 3);
  }
  await writeFile(path.join(OUT_DIR, `${icon.file}.png`), PNG.sync.write(png));
  console.log("已生成", `${icon.file}.png`);
}

// ===== item_texture.json =====
const atlas = {
  resource_pack_name: "bearcade_numclash",
  texture_name: "atlas.items",
  texture_data: Object.fromEntries(
    ICONS.map((icon) => [
      `bearcade_numclash_${icon.file}`,
      { textures: `textures/items/${icon.file}` },
    ]),
  ),
};
await writeFile(
  path.join(process.cwd(), "NumberClash-数战数决", "resource-pack", "textures", "item_texture.json"),
  JSON.stringify(atlas, null, 2) + "\n",
);
console.log("已生成 item_texture.json");
