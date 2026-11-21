// ============================================================
// 增益 ｜ 水属性 · 治疗 · 净化(内容设计 PDF 第 11-14 页)
// 面板 140/20/120;武器「梭型魔杖·水仙之梦」(自定义物品
// snd5:support_weapon):
// - 轻击:5 点近战(handleAttack 路由);
// - 重击:weapon_heavy 伪技能绑定武器自身(长按右键蓄力 0.8 秒,
//   潜行蓄力=晨露变体,见 skills/support.ts);
// - 技能物品为自定义物品(snd5:support_skill_1/2),释放走
//   ItemCustomComponent 组件回调(固有Ⅰ 即时 / 固有Ⅱ 前摇)。
// ============================================================
import { professionRegistry } from "./registry";
import { SUPPORT_SKILL_ITEMS, SUPPORT_WEAPON_ITEM } from "../skills/support";

const WEAPON_LIGHT_DAMAGE = 5;
/** 近战触达保险距离(格),与战士一致 */
const MELEE_MAX_DISTANCE_SQ = 25;

export const supportProfession = professionRegistry.register({
  id: "snd5:support",
  displayName: "增益",
  tagline: "水属性 · 治疗 · 净化",
  base: { hp: 140, armor: 20, mana: 120 },
  available: true,
  weapon: {
    itemTypeId: SUPPORT_WEAPON_ITEM,
    name: "§b梭型魔杖·水仙之梦§r",
    lore: [
      "§7轻击: 5 点近战伤害",
      "§7重击(长按右键蓄力): 视准心半径2格 12 点水伤 + 友方清流",
      "§7潜行蓄力 → 晨露对光的独白: 半径 5 格,正面层数加伤均摊,负面层数回魔",
    ],
  },
  skills: [
    { slot: "innate_1", skillId: "snd5:gain_refresh", itemTypeId: SUPPORT_SKILL_ITEMS.innate_1 },
    { slot: "innate_2", skillId: "snd5:gain_blessing", itemTypeId: SUPPORT_SKILL_ITEMS.innate_2 },
    // 重击绑定武器自身:game.ts 发放套装时不再重复发放物品
    { slot: "weapon_heavy", skillId: "snd5:gain_heavy_attack", itemTypeId: SUPPORT_WEAPON_ITEM },
  ],
  passiveIds: ["snd5:gain_narcissus_passive"],

  // 重击为 weapon_heavy 伪技能(武器右键蓄力),近战路由只处理轻击
  handleAttack(session, attackerId, victimId, _isSneaking) {
    const attacker = session.players.get(attackerId);
    const victim = session.players.get(victimId);
    if (!attacker?.alive || !victim?.alive) return;
    if (!attacker.player.isValid || !victim.player.isValid) return;
    const dx = attacker.player.location.x - victim.player.location.x;
    const dy = attacker.player.location.y - victim.player.location.y;
    const dz = attacker.player.location.z - victim.player.location.z;
    if (dx * dx + dy * dy + dz * dz > MELEE_MAX_DISTANCE_SQ) return;
    session.combat.dealDamage(attackerId, victimId, {
      hp: WEAPON_LIGHT_DAMAGE,
      element: "physical",
      tags: ["weapon", "melee"],
    });
  },
});
