// ============================================================
// 战士 ｜ 电属性 · 连锁伤害 · 吸血(内容设计 PDF 第 7-8 页)
// 面板 100/50/100;武器长剑「弧光」(自定义物品 snd5:warrior_weapon):
// - 轻击:7 点近战(handleAttack 路由);
// - 重击:weapon_heavy 伪技能(长按右键蓄力 0.7 秒,半径 3 格半圆
//   12 点 + 重伤,见 skills/warrior.ts);
// - 技能物品为自定义物品(snd5:warrior_skill_1/2),释放走
//   ItemCustomComponent 组件回调;球状闪电为原版风弹占位实体。
// ============================================================
import { professionRegistry } from "./registry";
import type { MatchSession } from "../../framework";
import {
  STATUS_CURRENT_BURST,
  STATUS_CURRENT_SURGE,
  STATUS_ZERO_FIRE,
} from "../statuses/warrior";
import { WARRIOR_SKILL_ITEMS, WARRIOR_WEAPON_ITEM } from "../skills/warrior";

const WEAPON_LIGHT_DAMAGE = 7;
/** 近战触达保险距离(格) */
const MELEE_MAX_DISTANCE_SQ = 25;

/** 轻击:7 点近战;电流涌动/迸发期间轻击获得电元素附魔 */
function lightAttack(session: MatchSession, attackerId: string, victimId: string): void {
  const surging =
    session.status.has(attackerId, STATUS_CURRENT_SURGE) ||
    session.status.has(attackerId, STATUS_CURRENT_BURST);
  const result = session.combat.dealDamage(attackerId, victimId, {
    hp: WEAPON_LIGHT_DAMAGE,
    element: surging ? "electric" : "physical",
    tags: ["weapon", "melee"],
  });
  if (!result) return;
  // 电流迸发:轻击附加零火,命中回复 3 点
  if (session.status.has(attackerId, STATUS_CURRENT_BURST)) {
    session.status.apply(victimId, STATUS_ZERO_FIRE, attackerId);
    session.combat.heal(attackerId, attackerId, { amount: 3 });
  }
}

export const warriorProfession = professionRegistry.register({
  id: "snd5:warrior",
  displayName: "战士",
  tagline: "电属性 · 连锁伤害 · 吸血",
  base: { hp: 100, armor: 50, mana: 100 },
  available: true,
  weapon: {
    itemTypeId: WARRIOR_WEAPON_ITEM,
    name: "§b长剑·弧光§r",
    lore: [
      "§7轻击: 7 点近战伤害",
      "§7重击(长按右键蓄力 0.7 秒): 半径3格半圆 12 点 + 重伤",
    ],
  },
  skills: [
    { slot: "innate_1", skillId: "snd5:warrior_leap_slash", itemTypeId: WARRIOR_SKILL_ITEMS.innate_1 },
    { slot: "innate_2", skillId: "snd5:warrior_ball_lightning", itemTypeId: WARRIOR_SKILL_ITEMS.innate_2 },
    // 重击绑定武器自身:game.ts 发放套装时不再重复发放物品
    { slot: "weapon_heavy", skillId: "snd5:warrior_heavy", itemTypeId: WARRIOR_WEAPON_ITEM },
  ],
  passiveIds: ["snd5:warrior_storm_passive"],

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
    lightAttack(session, attackerId, victimId);
  },
});
