# 玩家模型 / 枪械动画恢复交付说明（2026-11-08）

> 任务：Pursue-生化追击 资源包恢复旧版 `minecraft:player` 客户端实体 + 枪械模型/动画（含手部动作）+ 虚拟准星，
> 吸收 0.0.2 闪退教训。本文件记录改动、风险规避、验证方法。
> **只改资源包与 docs；未改 src/*.ts；未部署世界。**

## 0. 结论摘要

- 已恢复 `resource-pack/entity/player.entity.json`（客户端玩家实体覆盖），以**当前引擎 vanilla 1.26.40 的
  player.entity.json 为骨架** + 旧版 0.0.2 的枪械 viewmodel 挂接，避免旧文件里 1.21.130 时代的
  spear pre_animation / 变量缺失问题。
- 第一/第三人称枪模、fake 手臂、换弹/瞄准/射击动画全部重新挂回客户端动画控制器；**动画 JSON 本身未改**
  （0.0.2 与 0.0.4 的资源包动画文件逐字节相同，可原样复用）。
- 崩溃日志三条对应的根因均已处理（见 §3），并额外做了一次全包机械校验（§7）。
- 虚拟准星的渲染条件改为 `query.is_item_name_any('slot.hotbar', 8, 'bearcade:pursue_sight') && variable.is_first_person`
  （`query.scoreboard` 不能在 render controller 使用，官方文档：server-side only）。
- 依赖 Lead 侧配合的 **2 处非资源包改动**见 §8（map.ts 展示物品改 xxx、README/check 工具更新），否则大厅金块枪械展示会隐身。

## 1. 本机 / 版本事实（影响参考文件选择）

| 项 | 结论 | 证据 |
| --- | --- | --- |
| 目标游戏版本 | **1.26.4x**（不是 1.21.130） | 仓库 `config/packs.json`、各包 manifest `min_engine_version = [1,26,40]`；`docs/server/package.json = 2.10.0-beta.1.26.43-stable`；README "MC 1.26.42+" |
| 任务里给的 `C:\XboxGames\...\vanilla_1.21.130` | **不可读**（文件可 stat/open，但 ReadData 被系统拒绝），且只是旧兼容包 | 本机实测：`Get-Content` → Access denied；`File.Open` 成功但 `Read` 拒绝；appxmanifest Version=1.21.13101.0（旧装） |
| 实际采用 | `Mojang/bedrock-samples` 官方同版本资源：`v1.26.40.05`（另抓 `v1.21.130.3` 对比） | 见 `docs/vanilla-reference-1.26.40/`、`docs/vanilla-reference-1.21.130/` |
| 两版 vanilla 控制器差异 | **完全一致**：`controller.animation.player.root` 引用同一组 16 个 `variable.*`（含 `variable.melee_spear_equipped`） | 两份 `animation_controllers/player.animation_controllers.json` 抽取比对 |
| vanilla player.entity.json 差异 | 1.21.130 与 1.26.40 均为 148 行 / 8397B，`scripts.variables` 只声明 6 个；**pre_animation 不含 spear 计算** | 抓取文件对比 |

> 旧版 25KB 的 player.entity.json 的 40 行 spear pre_animation 来自旧 vanilla 快照；当前引擎已把该逻辑移出 JSON。
> 保留它会在每帧跑 `query.kinetic_weapon_*` 等旧查询，是额外风险，因此**未保留**。

## 2. 新增 / 修改 / 移出（资源包）

### 2.1 新增
| 文件 | 说明 |
| --- | --- |
| `resource-pack/entity/player.entity.json` | 客户端玩家实体覆盖（14.9KB）。由 `docs/_analysis/merge_player_entity.py` 生成，可复现：vanilla 1.26.40 骨架 + 枪械挂接 |
| `resource-pack/models/entity/hide.geo.json` | `geometry.pursue_hide`：一个 0.001³ 的极小方块（合法几何），供隐藏 attachable 使用 |
| `resource-pack/render_controllers/hide.json` | `controller.render.pursue_hide`：配合上面的隐藏几何 |
| `resource-pack/attachables/pursue_{cxs,hk416,m249,m590,mp5}{,emp}.json`（10 个） | **新的隐藏 attachable**：玩家手持正常/换弹（emp）变体时不再渲染原版 2D 物品图标，只由玩家实体的 viewmodel 显示枪 |

新 attachable 与旧 `docs/legacy-player-override/hide/*.json` 的区别：旧文件用 `"geometry": " "`（导致
`geometry not found` 刷屏，即崩溃日志第 3 条），新文件引用**真实存在**的 `geometry.pursue_hide`。

### 2.2 移出加载路径（进 docs，不参与打包）
| 原路径 | 去向 | 原因 |
| --- | --- | --- |
| `resource-pack/attachables/pursue_{cxs,hk416,m249,m590,mp5}{,emp}.json`（10 个静态枪模） | `docs/legacy-attachable-0.0.4/attachables/` | 0.0.4 的静态 attachable 会与恢复后的 viewmodel 双重渲染 |
| `resource-pack/models/entity/cxs.geo.json` | `docs/legacy-player-override/removed-from-load-path/models/entity/` | **重复几何标识 `geometry.cxs`**（与 `models/entity/guns/cxs.geo.json` 并存）；两份 locator 定义不同，是 locator 冲突隐患。保留 guns/cxs 版本（带 `cxs_shoot_particle` locator，粒子挂点需要） |
| `resource-pack/models/entity/guns/guns.json` | 同上 | `geometry.guns`（1045 cubes 的合并模型）**没有任何 render controller / 实体引用**；崩溃日志第 2 条正是 `guns(geometry.guns)` 的 locator 重复，直接移出加载路径 |

### 2.3 保留（按 Lead 方案 A）
| 文件 | 说明 |
| --- | --- |
| `resource-pack/attachables/pursue_*xxx.json`（5 个） | 大厅盔甲架展示用（保持 0.0.4 静态枪模可见） |
| `resource-pack/models/entity/attachable/*.geo.json`（5 个）+ `render_controllers/attachable_gun.json` | 供上面 5 个展示 attachable 使用 |
| 其余 76 个动画 / 5 个枪械动画控制器 / 23 个 render controller / 粒子 / 音效 / 贴图 | 未改动 |

> `attachables/pursue_p.json` 不需要隐藏 attachable：恢复后的玩家实体不再渲染 p（p 原由行为侧 `variant==6` 驱动），
> 手持 p 物品时按普通物品图标显示（与 0.0.4 一致）。

## 3. 崩溃风险点如何规避（对应 ContentLog 三条）

| 0.0.2 日志 | 根因 | 本次处理 |
| --- | --- | --- |
| ① `controller.animation.player.root ... unknown variable 'variable.melee_spear_equipped'` | 客户端实体覆盖后，`scripts.variables` 没有声明 vanilla 控制器需要的变量；旧文件还带有当前引擎不存在的 spear pre_animation 计算 | `scripts.variables` 声明 **20 个**变量 = vanilla 6 个 + vanilla root 控制器引用的其余 14 个（含 `melee_spear_equipped`）；并删掉旧 spear pre_animation 段（改用当前 vanilla 1.26.40 的 11 行 pre_animation） |
| ② `Geometry: Locator: model already has a locator cxs_shoot_particle ... in guns(geometry.guns)` | 资源包内 `geometry.cxs` 有**两份文件**重复定义；`geometry.guns` 是无人引用、自带全部枪械 locator 的合并模型 | 两份问题文件移出加载路径（§2.2）；保留的每个几何内部 locator 名称唯一（机械校验 0 重复）；**未删除任何 locator**，粒子挂点完整保留 |
| ③ hide attachable `geometry not found` | 旧 hide attachable 引用 `"geometry": " "` / `"textures": " "` | 新 hide attachable 引用真实几何 `geometry.pursue_hide` + 真实贴图 `textures/entity/guns`，校验通过 |
| ④（额外）行为实体覆盖 `player.json` | 旧版行为侧也覆盖 `minecraft:player`，丢组件/硬塞旧组件是"进存档闪退"的高危来源 | **按任务要求不恢复行为实体覆盖**；`docs/legacy-player-override/player.json` 仅留档，不进入行为包 |
| ⑤（额外）旧版 `player.entity.json` 里 `"xxx": "xxx"` 等无效动画引用 | 客户端实体是"整条描述"校验，一处非法整条丢弃 | 生成时未包含该条目；新增校验脚本确认 animations 映射全部可解析 |

## 4. player.entity.json 引用了什么

- `scripts.animate`：`root`（vanilla `controller.animation.player.root`） + **5 个枪械 viewmodel 控制器**：
  `controller.animation.cxs / hk416 / m249 / m590 / mp5`（均在 `resource-pack/animation_controllers/`）。
- `animations` 表：130 条 = vanilla 84 条（原样保留，含 1.26 新增的 `first_person_breathing_bob`、
  `first_person_attack_rotation_item` 等）+ **46 条枪械动画**（`animation.mp5*`、`animation.hk416*`、
  `animation.m249*`、`animation.m590*`、`animation.cxs*`，全部存在于 `resource-pack/animations/`）。
- `render_controllers`：12 条 = vanilla 玩家 5 条 + 枪械 5 条（**按主手物品名互斥**，同一时刻只渲染一把枪的几何）
  + `controller.render.fakearm`（假手臂，持枪时显示）+ `controller.render.sight`（虚拟准星，见 §5）。
- 几何引用的 7 个自定义几何：`geometry.mp5 / hk416 / m249 / m590 / cxs / fakearm / sight`；
  未再引用 `geometry.guns`、`geometry.b*`、`geometry.d`、`geometry.p`、`geometry.loading`。
- 材质：vanilla 4 + `emmisive_alpha → entity_emissive_alpha`（sight 发光准星 + 部分枪械发光件用）。

### 4.1 旧版动画的可移植性对比（任务第 4 条）
| 类别 | 0.0.4 attachable 版状态 | 旧版（0.0.2） | 本次结论 |
| --- | --- | --- | --- |
| 枪械 viewmodel 动画 JSON（`animations/*.json`，76 条） | 文件在资源包里但**无人引用**（attachable 静态，无 animations 字段） | 由客户端控制器播放 | **原样移植**：文件从 0.0.2 到 0.0.4 未变，直接重新挂接即可 |
| 客户端动画控制器（`animation_controllers/*.json`，5 个） | 同上，无人引用 | `scripts.animate` 驱动 | **原样移植**；其条件只用了 `query.is_item_name_any`（2 参数）、`query.is_using_item`、`query.is_sneaking`、`query.all_animations_finished`、`variable.attack_time`，均为客户端可用 |
| 瞄准/换弹/射击状态切换 | 无（脚本只做数值与粒子） | 主手物品 + `emp/xxx` 变体 + `query.is_using_item` + 潜行 | **原样移植**，不依赖行为包 |
| `query.is_item_name_any` 旧三参数写法 | — | 曾用于旧版 | **校验：全包 236 处，0 处旧式；仅 m590 控制器 2 处是合法的 `('slot.hotbar', 8, 'bearcade:pursue_fast')`（容器槽必须带索引，官方文档）** |
| 背后枪械（`b_*`，skin_id 11~17 驱动） | 无 | 行为实体事件改 `minecraft:skin_id` | **不恢复**：依赖行为实体覆盖，风险高；相关 render controller/几何不再引用 |
| `sight` 虚拟准星渲染 | 无 | 行为事件改 `skin_id=20` | **替换实现**：改为 hotbar 第 9 格物品判断 + 第一人称（§5） |
| `p` / `d` / `loading` 模型 | 无 | 行为侧 `variant`/事件驱动 | **不恢复**（且 loading 的 render controller 在旧文件里是无条件渲染，直接搬会导致所有玩家头上出现加载模型） |

## 5. 虚拟准星（单独说明）

**旧版触发链（回答 Lead 三问）**
1. 靠什么触发：**行为实体覆盖** `player.json` 的 `component_groups["bearcade:pursue_sight"] = { "minecraft:skin_id": { "value": 20 } }`，
   客户端 RC 条件 `query.skin_id == 20` 显示 `geometry.sight`；行为动画 `animation.sight`（timeline）执行
   `/tag add bearcade:pursue_sight`、`/replaceitem mainhand bearcade:pursue_sight`、**`/hud @s hide crosshair`**。
2. 是否会自动 hide crosshair：**会**，但是由上面那段**行为动画 timeline 命令**触发的；本次不恢复行为实体覆盖，
   这段行为动画不会被任何实体播放，因此**不会**无差别隐藏原版准星，也不会与脚本开关冲突。
3. 脚本侧还需要做什么：**不需要新增**。你的 `setVirtualCrosshair()` 已经把第 9 格（container index 8）切成
   `bearcade:pursue_sight` / `bearcade:pursue_nosight`，这正好就是客户端唯一的可见状态位。

**新的渲染条件**（`player.entity.json` 的 render_controllers 最后一条）：
```json
{ "controller.render.sight": "query.is_item_name_any('slot.hotbar', 8, 'bearcade:pursue_sight') && variable.is_first_person" }
```
- `query.scoreboard` **不可用**：官方 Molang 文档 `query_scoreboard` 注明 "Available only with behavior packs /
  Limited to server-side queries only"，写进 render controller 会永远为 0（并刷内容日志错误）。
- `slot.hotbar` 客户端可查（官方 `query_is_item_name_any` 文档只把 `slot.enderchest/saddle/armor/chest` 列为行为包专用），
  本包 m590 控制器已在用同款 hotbar 查询。
- `variable.is_first_person` 是引擎在 player 客户端实体里提供的变量（vanilla 自己的 render controller 就在用），
  用于避免第三人称看到面部十字。
- 几何体位置：`geometry.sight` 挂在 head 骨前方 z=-3.85，只在第一人称显示，不影响第三人称观感。
- 原版准星显隐完全由你的 `hud @s hide/reset crosshair` 控制，和渲染条件由同一个第 9 格物品驱动，天然同步。

**验证（进游戏）**：准备大厅按第 9 格开关 → 开启后第一人称应看到屏幕中央准星、原版准星消失；再按一次 →
准星消失、原版准星恢复；第三人称（F5 两次）不应看到面部十字；死亡/转僵尸/退出后应恢复原版准星。

## 6. 进游戏需要验证的现象清单

1. **第一人称**：手持 5 把枪任意一把 → 屏幕右下有带手（fake 手臂）的枪模；空手/持非枪物品不显示枪模。
2. **第三人称/他人视角**：其他玩家持枪时枪模是否可见、位置是否可接受（旧版渲染控制器不做第一/第三人称区分，
   这是旧版行为；若观感差，可再给 5 条枪械 RC 加 `variable.is_first_person`，但那样他人视角将看不到枪）。
3. **换弹动画**：主手切到 `*emp` 变体（脚本换弹时）应播放下弹匣/上弹匣动作，结束后回持枪。
4. **射击/瞄准**：`query.is_using_item` 触发后坐；潜行进入瞄准，`all_animations_finished` 后进入瞄准保持。
5. **手部动作**：持枪时假手臂应随枪模动作（不再出现 0.0.4 的"只有静态枪、无手臂"）。
6. **虚拟准星**：见 §5。
7. **大厅金块枪械展示**：需 Lead 先完成 §8 的 map.ts 一行改动；若未改，盔甲架上的枪会隐身（隐藏 attachable 生效）。
8. **内容日志**（`%APPDATA%\Minecraft Bedrock\logs\ContentLog*.txt`）重点 grep：
   - `minecraft:player` / `player.entity.json`：应为 0 条 error（整条客户端实体校验失败会退回原版玩家模型）
   - `Locator` / `geometry.cxs` / `geometry.guns`：应无重复 locator 警告
   - `unhandled request for unknown variable`：应为 0
   - `geometry not found` / `attachable`：应为 0
   - `[Animation]` 关于 animation.cxs_* 等：应为 0

## 7. 文件级机械校验（已跑通）

脚本：`docs/_analysis/validate_restore.py`（输出 `docs/_analysis/validation-report.txt`）

```
strict JSON parse: 88 files scanned, 88 ok（唯一非严格 JSON 是 ui/hud_screen.json，UI 允许注释，引擎合法且未改）
query.is_item_name_any occurrences checked: 236 —— 设备槽 2 参数 / 容器槽 3 参数（带索引），无旧式写法
attachable definitions in load path: 15（10 隐藏 + 5 xxx 展示）
No hard errors.
declared variables: 20
pack animations: 76 | pack animation controllers: 5 | render controllers: 23 | geometries: 23
```

另：`docs/_analysis/check_bones.py` —— 实体实际会用的 62 个动画骨骼通道**全部**能重建后几何里找到
（无"引用不存在的 bone"）；`docs/_analysis/geo_locators.py` —— 保留几何内 locator 无重名。

生成脚本（可重跑）：`docs/_analysis/merge_player_entity.py`、`prepare_attachable_layer.py`、
`analyze_rp.py`、`inspect_*.py`。

## 8. 需要 Lead 配合的 2 处（非资源包）

1. **map.ts 大厅展示**（方案 A 的必要条件）：`ensureGunDisplays` 里把展示物品改为 xxx 展示变体
   （正常/emp 变体现在有隐藏 attachable，玩家手持必须不显示 2D 图标；盔甲架若仍持正常变体会一起隐身；
   xxx 变体保留 0.0.4 的可见静态枪模）。
   **状态：Lead 已确认并在 `src/map.ts` 中实现**（`displayItemId()` 返回 `CLASS_JOBS[job].reserveItem`，
   即 `pursue_*xxx`），本项无需再动。
2. **README / 工具**：
   - `Pursue-生化追击/README.md` 的 "玩家实体兼容" 段落（"不再覆盖 minecraft:player…"）已过时，需要更新。
   - `Pursue-生化追击/tools/check-player-safety.mjs` 会把本恢复判定为失败（它把 `resource-pack/entity/player.entity.json`
     列为禁止文件）。需改成：允许客户端玩家实体覆盖、只禁止**行为侧** `entities/player.json`，并保留旧式
     `is_item_name_any` 正则检查。
3. 行为包根目录的 `animations/`、`animation_controllers/`（sight/join/sneak 及 mp5 等行为动画）现处于**无人引用**状态：
   行为实体覆盖不恢复，它们不会播放也不会报错。是否从行为包移除/保留由打包侧决定；**不要**把它们复制进资源包
   （里面的 timeline 命令 `/hud`、`/replaceitem`、`/event` 只在行为包服务器侧执行，客户端 JSON 里执行不了）。

## 9. 回滚

```
备份：dist\backups\pursue-visual-20261108-194036\resource-pack-before
回滚：robocopy <备份>\resource-pack-before Pursue-生化追击\resource-pack /MIR
```
（`docs/legacy-attachable-0.0.4`、`docs/legacy-player-override/removed-from-load-path` 里的文件是本次移出的原件，
恢复时按原路径放回即可。）

## 10. 证据 / 参考

- 崩溃日志现场（任务提供）：ContentLog 2026-11-07_17-19-58 / 17-21-52 / 17-22-40
- 官方 Molang 文档（抓取留档于分析脚本注释）：
  - `query.scoreboard`：server-side only（https://learn.microsoft.com/minecraft/creator/.../query_scoreboard）
  - `query.is_item_name_any`：参数 = 槽位名 +（容器槽的索引）+ 物品名；`slot.hotbar` 客户端可用
  - `query.property`：AllStars 同仓库客户端动画已在用（1.26.x 客户端支持）
- vanilla 参考：`docs/vanilla-reference-1.26.40/`（Mojang/bedrock-samples v1.26.40.05）、
  `docs/vanilla-reference-1.21.130/`（v1.21.130.3，对比用）
- 旧版原件：`docs/legacy-player-override/player.entity.json`、`player.json`、`hide/*.json`（未删除）
