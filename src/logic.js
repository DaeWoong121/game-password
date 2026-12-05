// Weapon power, enhance odds and hunting over a battle player P (see battle.js newPlayer).
// Cut down from sword-forge's logic.js: no codex, shards, shops, rebirth or bosses.
import { BARE_ATK, CRIT_CHANCE, CRIT_MULT, KILLS_PER_STAGE, FIT_HITS, DROP_HITS,
  enhanceOdds, swordAtk, monsterHp, monsterGold, autoRate, rarityOf, weaponTrait } from './balance.js';

// The equipped inventory item { uid, id, lv, at } or null (bare hands).
export function equippedItem(P) {
  if (P.equip == null) return null;
  return P.inv.find((it) => it.uid === P.equip) || null;
}
// Attack of one item: rarity mult x enhance attack x (1 + power trait).
export function itemPower(item) {
  return rarityOf(item.id).mult * (1 + weaponTrait(item.id, 'power')) * swordAtk(item.lv);
}
// Trait total of the equipped weapon (0 bare-handed).
export function traitOf(P, type) {
  const it = equippedItem(P);
  return it ? weaponTrait(it.id, type) : 0;
}
// Strongest inventory item (first one on a tie), or null.
export function strongestItem(P, except = null) {
  let best = null, bp = -Infinity;
  for (const it of P.inv) {
    if (it === except) continue;
    const p = itemPower(it);
    if (p > bp) { bp = p; best = it; }
  }
  return best;
}

// Odds of the next attempt on the equipped weapon (safe / luck traits applied).
export function effectiveOdds(P) {
  const it = equippedItem(P);
  const o = enhanceOdds(it ? it.lv : 0);
  const destroy = Math.max(o.destroy * 0.5, o.destroy - traitOf(P, 'safe'));
  const success = Math.min(1 - destroy, o.success + traitOf(P, 'luck'));
  return { success, down: Math.max(0, 1 - success - destroy), destroy };
}

// ---- Hunting ----
// Damage of one hit (click or auto) before crits: weapon attack, or bare hands, x the boss trait.
export function hitDamage(P) {
  const it = equippedItem(P);
  return (it ? itemPower(it) : BARE_ATK) * (1 + traitOf(P, 'boss'));
}
export function autoSpeed(P) { return autoRate(P.autoLv) * (1 + traitOf(P, 'rapid')); }
export function critChance(P) { return Math.min(1, CRIT_CHANCE + traitOf(P, 'crit')); }
export function goldMult(P) { return 1 + traitOf(P, 'gold'); }

export function spawnMonster(P) {
  const hp = monsterHp(P.stage);
  P.monster = { hp, maxHp: hp };
  return P.monster;
}

// One hit on the current monster; pushes 'hit', 'kill' and 'stage' events.
export function strike(P, base, rng, events) {
  if (!P.monster) spawnMonster(P);
  const crit = rng() < critChance(P);
  const dmg = base * (crit ? CRIT_MULT : 1);
  P.monster.hp -= dmg;
  events.push({ type: 'hit', dmg, crit });
  if (P.monster.hp > 0) return { dmg, crit, killed: false, gold: 0 };
  const gold = Math.round(monsterGold(P.stage) * goldMult(P));
  P.gold += gold;
  P.stats.kills++;
  P.monster = null;
  P.kills++;
  events.push({ type: 'kill', gold, stage: P.stage });
  if (P.kills >= KILLS_PER_STAGE) {
    P.stage++; P.kills = 0;
    if (P.stage > P.maxStage) P.maxStage = P.stage;
    events.push({ type: 'stage', stage: P.stage });
  }
  return { dmg, crit, killed: true, gold };
}

// Clicks (no crit) a monster of `stage` takes with the equipped weapon.
export function hitsToKill(P, stage) { return monsterHp(stage) / hitDamage(P); }
// After the weapon got weaker: if the current monster takes more than DROP_HITS clicks, fall
// back to the highest stage (<= maxStage) it kills in FIT_HITS clicks. Returns true if moved.
export function fitStage(P) {
  if (hitsToKill(P, P.stage) <= DROP_HITS) return false;
  let st = P.stage;
  while (st > 1 && hitsToKill(P, st) > FIT_HITS) st--;
  P.stage = st; P.kills = 0;
  spawnMonster(P);
  return true;
}
