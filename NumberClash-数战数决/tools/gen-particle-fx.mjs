// 生成 NumberClash 的粒子资源:
// 1) 通用火花贴图 textures/particle/numclash_spark.png(白色径向渐变,靠 particle_appearance_tinting 染成各族颜色)
// 2) 粒子定义 particles/numclash_*.json(加 / 减 / 乘 / 除 / 取反 / 对调 / 爆炸)
import { PNG } from "pngjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const GAME_DIR = path.join(process.cwd(), "NumberClash-数战数决");
const RP = path.join(GAME_DIR, "resource-pack");
const TEX_DIR = path.join(RP, "textures", "particle");
const PARTICLE_DIR = path.join(RP, "particles");
const TEXTURE = "textures/particle/numclash_spark";

// ===== 1. 火花贴图(16×16,白色 + 径向 alpha) =====
function buildSpark() {
  const size = 16;
  const png = new PNG({ width: size, height: size });
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const maxR = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - cx) / maxR;
      const dy = (y - cy) / maxR;
      const r = Math.sqrt(dx * dx + dy * dy);
      // 中心亮核 + 柔和外圈
      const core = Math.max(0, 1 - r * 2.2);
      const halo = Math.max(0, 1 - r);
      const alpha = Math.min(255, Math.round((core * core * 220 + halo * halo * 90)));
      const i = (size * y + x) << 2;
      png.data[i] = 255;
      png.data[i + 1] = 255;
      png.data[i + 2] = 255;
      png.data[i + 3] = Math.min(255, alpha);
    }
  }
  return png;
}

// ===== 2. 粒子定义 =====
const FADE = "math.clamp((variable.particle_lifetime - variable.particle_age) / 0.18, 0, 1)";

/** 各族普通粒子(白色贴图 × 染色) */
const FAMILY_PARTICLES = [
  { key: "plus", color: [0.35, 1.0, 0.45], count: 14, speed: 1.1, size: 0.09, gravity: -1.2, life: 0.5 },
  { key: "minus", color: [1.0, 0.32, 0.28], count: 16, speed: 1.4, size: 0.1, gravity: -2.2, life: 0.45 },
  { key: "mul", color: [1.0, 0.85, 0.3], count: 22, speed: 1.8, size: 0.11, gravity: -1.0, life: 0.6 },
  { key: "div", color: [0.38, 0.68, 1.0], count: 16, speed: 1.5, size: 0.1, gravity: 0.6, life: 0.5 },
  { key: "reflect", color: [0.45, 0.95, 1.0], count: 20, speed: 1.6, size: 0.1, gravity: 0.0, life: 0.55 },
  { key: "swap", color: [0.95, 0.4, 1.0], count: 24, speed: 2.0, size: 0.11, gravity: 0.2, life: 0.55 },
];

const BOOM = {
  key: "boom",
  color: [1.0, 0.62, 0.2],
  count: 36,
  speed: 3.2,
  size: 0.22,
  gravity: -3.2,
  life: 0.85,
};

function particleJson(spec) {
  const [r, g, b] = spec.color;
  return {
    format_version: "1.10.0",
    particle_effect: {
      description: {
        identifier: `bearcade:numclash_${spec.key}`,
        basic_render_parameters: {
          material: "particles_alpha",
          texture: TEXTURE,
        },
      },
      components: {
        "minecraft:emitter_rate_instant": { num_particles: spec.count },
        "minecraft:emitter_lifetime_once": { active_time: 0.05 },
        "minecraft:emitter_shape_sphere": {
          offset: [0, 0, 0],
          radius: spec.key === "boom" ? 0.45 : 0.25,
          direction: "outwards",
        },
        "minecraft:particle_lifetime_expression": {
          max_lifetime: `${spec.life} + variable.particle_random_1 * 0.25`,
        },
        "minecraft:particle_initial_speed": `${spec.speed} + variable.particle_random_2 * ${spec.speed}`,
        "minecraft:particle_motion_dynamic": {
          linear_acceleration: [0, spec.gravity, 0],
          linear_drag_coefficient: 1.4,
        },
        "minecraft:particle_initial_spin": {
          rotation: "variable.particle_random_1 * 360",
          rotation_rate: "(variable.particle_random_2 - 0.5) * 360",
        },
        "minecraft:particle_appearance_billboard": {
          size: [
            `${spec.size} + variable.particle_random_3 * ${spec.size * 0.8}`,
            `${spec.size} + variable.particle_random_3 * ${spec.size * 0.8}`,
          ],
          facing_camera_mode: "rotate_xyz",
          uv: {
            texture_width: 16,
            texture_height: 16,
            uv: [0, 0],
            uv_size: [16, 16],
          },
        },
        "minecraft:particle_appearance_tinting": {
          color: [r, g, b, FADE],
        },
      },
    },
  };
}

await mkdir(TEX_DIR, { recursive: true });
await mkdir(PARTICLE_DIR, { recursive: true });

const spark = buildSpark();
await writeFile(path.join(TEX_DIR, "numclash_spark.png"), PNG.sync.write(spark));
console.log("已生成 textures/particle/numclash_spark.png");

for (const spec of [...FAMILY_PARTICLES, BOOM]) {
  const file = path.join(PARTICLE_DIR, `numclash_${spec.key}.json`);
  await writeFile(file, JSON.stringify(particleJson(spec), null, 2) + "\n", "utf8");
  console.log("已生成 particles/" + path.basename(file));
}
