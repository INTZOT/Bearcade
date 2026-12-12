import {
  MAP_BASE,
  PREP_SPAWN,
  MAP_MAX,
  MAP_MIN,
  MAP_PIECES,
  MAP_SOURCE_BASE,
  PURSUE_CONFIG_DEFAULTS,
} from "../src/config";
import {
  CLASS_JOBS,
  CLASS_SELECTORS,
  DOORS,
  HUMAN_SPAWN,
  ZOMBIE_SPAWN,
  initialZombieCount,
} from "../src/rules";

let failures = 0;

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    console.log(`  ✓ ${name}`);
  } else {
    failures++;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("== 初始阵营比例 ==");
{
  const expected = new Map([
    [2, 1],
    [5, 1],
    [6, 2],
    [10, 2],
    [11, 3],
    [31, 7],
    [32, 7],
  ]);
  for (const [players, zombies] of expected) {
    check(
      `${players} 人 → ${zombies} 名初始僵尸`,
      initialZombieCount(players) === zombies,
      `实际 ${initialZombieCount(players)}`,
    );
  }
  check(
    "任意有效人数至少 1 名僵尸",
    Array.from({ length: 31 }, (_, index) => initialZombieCount(index + 2)).every(
      (count) => count >= 1,
    ),
  );
}

console.log("== 地图分片 ==");
{
  const ids = new Set(MAP_PIECES.map((piece) => piece.id));
  check("42 个地图分片", MAP_PIECES.length === 42, `实际 ${MAP_PIECES.length}`);
  check("分片 ID 不重复", ids.size === MAP_PIECES.length);
  const boundsOk = MAP_PIECES.every((piece) => {
    const x = piece.origin.x - MAP_SOURCE_BASE.x;
    const y = MAP_BASE.y + piece.origin.y - MAP_SOURCE_BASE.y;
    const z = piece.origin.z - MAP_SOURCE_BASE.z;
    return (
      x >= MAP_MIN.x &&
      x + piece.size.x - 1 <= MAP_MAX.x &&
      y >= MAP_MIN.y &&
      y + piece.size.y - 1 <= MAP_MAX.y &&
      z >= MAP_MIN.z &&
      z + piece.size.z - 1 <= MAP_MAX.z
    );
  });
  check("所有分片都落在模板范围内", boundsOk);
  check(
    "地图来源覆盖原存档 7000..7447 / 7000..7383",
    MAP_PIECES[0]?.origin.x === 7000 &&
      MAP_PIECES[0]?.origin.z === 7000 &&
      MAP_MAX.x === 447 &&
      MAP_MAX.z === 383,
  );
}

console.log("== 职业与阶段 ==");
{
  check("五个职业完整", Object.keys(CLASS_JOBS).length === 5);
  check(
    "M249 为零伤害职业",
    CLASS_JOBS[3].damage === 0,
  );
  check("三道触发门 + 一道终局门", DOORS.length === 4);
  check(
    "默认时间与原始规则一致",
    PURSUE_CONFIG_DEFAULTS.prepSeconds === 60 &&
      PURSUE_CONFIG_DEFAULTS.doorSeconds === 35 &&
      PURSUE_CONFIG_DEFAULTS.planeWaitSeconds === 60 &&
      PURSUE_CONFIG_DEFAULTS.escapeSeconds === 40,
  );
  check(
    "出生点与原命令方块一致",
    HUMAN_SPAWN.x === 341 &&
      HUMAN_SPAWN.y === 7 &&
      HUMAN_SPAWN.z === 150 &&
      ZOMBIE_SPAWN.x === 333 &&
      ZOMBIE_SPAWN.y === 7 &&
      ZOMBIE_SPAWN.z === 215 &&
      PREP_SPAWN.y === 41,
  );
  check(
    "五个选枪点都在金块顶面",
    CLASS_SELECTORS.every((selector) => selector.location.y === 39) &&
      new Set(CLASS_SELECTORS.map((selector) => `${selector.location.x},${selector.location.z}`)).size === 5,
  );
  check(
    "第一门触发高度按原始坐标",
    DOORS[0].trigger.y === 19 && DOORS[0].destination.y === 16,
  );
}

if (failures > 0) {
  console.error(`\n${failures} 项失败`);
  process.exitCode = 1;
} else {
  console.log("\n全部通过 ✓");
}
