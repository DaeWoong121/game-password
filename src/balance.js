// Balance tables for 강화 배틀 로얄, cut down from sword-forge's balance.js.
// The weapons, rarity multipliers, trait values, enhance odds (+30 max), enhance costs and
// sword attack curve are sword-forge's. The economy around them (start gold, monsters,
// tickets, auto attack) is re-scaled for 3/5/7-minute rounds and tuned by sim/bots.mjs.
export const MAX_LV = 30;

// ---- Weapons ----
// rate: gacha chance (sums to 1); mult: attack multiplier; sellBase: sell price at +0.
export const RARITIES = [
  { id: 'common',   name: '커먼',   mult: 1,    rate: 0.62065, color: '#b8b8b8', sellBase: 4 },
  { id: 'uncommon', name: '언커먼', mult: 1.35, rate: 0.250, color: '#5fd35f', sellBase: 6 },
  { id: 'rare',     name: '레어',   mult: 1.85, rate: 0.086, color: '#4fa3ff', sellBase: 10 },
  { id: 'epic',     name: '에픽',   mult: 2.5,  rate: 0.030, color: '#c070ff', sellBase: 40 },
  { id: 'unique',   name: '유니크', mult: 3.4,  rate: 0.010, color: '#ffd84a', sellBase: 100 },
  { id: 'legend',   name: '레전드', mult: 4.6,  rate: 0.003, color: '#ff8a1c', sellBase: 200 },
  { id: 'mythic',   name: '미스틱', mult: 6.3,  rate: 0.00035, color: '#ff3cc8', sellBase: 400 },
];
export const RARITY_RANK = { common: 0, uncommon: 1, rare: 2, epic: 3, unique: 4, legend: 5, mythic: 6 };

// Every weapon has traits {type, value}[]: one per weapon, two on mythic weapons.
//  power: attack x (1 + v) (counts for the win)   crit: + v crit chance (hunting)
//  gold:  gold gain + v                            rapid: auto attack speed x (1 + v)
//  safe:  destroy chance - v                       luck: success chance + v
//  boss:  hunting damage x (1 + v) (no bosses in the battle: it hits every monster)
//  shard: on destroy, v x DESTROY_REFUND_PER_SHARD of the gold spent enhancing it comes back
//         (no shards in the battle)
// safe never takes destroy below half the base; success <= 1 - destroy.
export const TRAIT_TYPES = ['power', 'crit', 'gold', 'rapid', 'safe', 'boss', 'luck', 'shard'];
export const DESTROY_REFUND_PER_SHARD = 0.1; // shard 0.3 .. 2 -> 3% .. 20% back
const pctOf = (v) => Math.round(v * 1000) / 10;
export const TRAIT_LABELS = {
  power: (v) => `공격력 +${pctOf(v)}%`,
  crit: (v) => `치명타 확률 +${pctOf(v)}%`,
  gold: (v) => `골드 획득 +${pctOf(v)}%`,
  rapid: (v) => `자동 공격 속도 +${pctOf(v)}%`,
  safe: (v) => `파괴 확률 −${pctOf(v)}%p`,
  boss: (v) => `사냥 피해 +${pctOf(v)}%`,
  luck: (v) => `강화 성공 확률 +${pctOf(v)}%p`,
  shard: (v) => `파괴 시 강화 골드 ${pctOf(v * DESTROY_REFUND_PER_SHARD)}% 환급`,
};
// Trait value by type and rarity rank (common .. mythic).
export const TRAIT_SCALE = {
  power: [0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5],
  crit:  [0.04, 0.05, 0.06, 0.08, 0.1, 0.12, 0.15],
  gold:  [0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8],
  rapid: [0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6],
  safe:  [0.01, 0.015, 0.02, 0.025, 0.03, 0.035, 0.04],
  boss:  [0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1],
  luck:  [0.02, 0.025, 0.03, 0.04, 0.05, 0.06, 0.08],
  shard: [0.3, 0.5, 0.7, 1, 1.3, 1.6, 2],
};
const wpn = (id, name, rarity, types, spriteId) =>
  ({ id, name, rarity, traits: types.map((type) => ({ type, value: TRAIT_SCALE[type][RARITY_RANK[rarity]] })), spriteId });
export const WEAPONS = [
  wpn('rusty_sword',        '녹슨 검',         'common',   ['gold'],  'sword0'),
  wpn('old_dagger',         '낡은 단검',       'common',   ['crit'],  'wpn_dagger'),
  wpn('wood_club',          '나무 몽둥이',     'common',   ['power'], 'wpn_club'),
  wpn('copper_pick',        '구리 곡괭이',     'common',   ['shard'], 'wpn_pickaxe'),
  wpn('iron_sword',         '철검',            'uncommon', ['safe'],  'sword1'),
  wpn('steel_sword',        '강철 검',         'uncommon', ['luck'],  'sword2'),
  wpn('hunter_axe',         '사냥꾼의 도끼',   'uncommon', ['boss'],  'wpn_axe'),
  wpn('wind_knife',         '바람 단도',       'uncommon', ['rapid'], 'wpn_windknife'),
  wpn('silver_sword',       '은빛 검',         'rare',     ['safe'],  'sword3'),
  wpn('knight_spear',       '기사의 창',       'rare',     ['boss'],  'wpn_spear'),
  wpn('flame_sword',        '불꽃의 검',       'rare',     ['power'], 'sword4'),
  wpn('needle_rapier',      '바늘 레이피어',   'rare',     ['crit'],  'wpn_rapier'),
  wpn('frost_sword',        '서리의 검',       'epic',     ['crit'],  'sword5'),
  wpn('thunder_sword',      '번개의 검',       'epic',     ['rapid'], 'sword6'),
  wpn('gold_hammer',        '황금 망치',       'epic',     ['gold'],  'wpn_hammer'),
  wpn('dice_blade',         '주사위 칼날',     'epic',     ['luck'],  'wpn_diceblade'),
  wpn('dragon_slayer',      '용살검',          'unique',   ['boss'],  'sword7'),
  wpn('fortune_staff',      '행운의 지팡이',   'unique',   ['luck'],  'wpn_staff'),
  wpn('crusher_greatsword', '파쇄의 대검',     'unique',   ['power'], 'wpn_greatsword'),
  wpn('crystal_scythe',     '수정 낫',         'unique',   ['shard'], 'wpn_scythe'),
  wpn('sky_blade',          '천공의 검',       'legend',   ['rapid'], 'sword8'),
  wpn('dawn_holy',          '여명의 성검',     'legend',   ['safe'],  'sword9'),
  wpn('midas_blade',        '미다스의 검',     'legend',   ['gold'],  'wpn_midas'),
  wpn('shadow_fang',        '그림자 송곳니',   'legend',   ['crit'],  'wpn_shadowfang'),
  wpn('starfall_blade',     '별똥별 대검',     'mythic',   ['power', 'boss'], 'myth_starfall'),
  wpn('void_reaper',        '공허의 낫',       'mythic',   ['rapid', 'shard'], 'myth_void'),
  wpn('eternity_lance',     '영겁의 성창',     'mythic',   ['safe', 'luck'], 'myth_lance'),
  wpn('golddragon_fang',    '황금룡의 이빨',   'mythic',   ['gold', 'shard'], 'myth_dragonfang'),
  wpn('kitchen_knife',      '부엌칼',          'common',   ['rapid'], 'wpn_kitchenknife'),
  wpn('stone_hammer',       '돌망치',          'common',   ['boss'],  'wpn_stonehammer'),
  wpn('bronze_mace',        '청동 철퇴',       'uncommon', ['power'], 'wpn_mace'),
  wpn('thorn_whip',         '가시 채찍',       'uncommon', ['crit'],  'wpn_whip'),
  wpn('twin_daggers',       '쌍둥이 단검',     'rare',     ['rapid'], 'wpn_twindagger'),
  wpn('clover_saber',       '네잎 세이버',     'rare',     ['luck'],  'wpn_saber'),
  wpn('aegis_blade',        '수호자의 검',     'epic',     ['safe'],  'wpn_aegis'),
  wpn('jewel_axe',          '보석 도끼',       'epic',     ['shard'], 'wpn_jewelaxe'),
  wpn('blood_katana',       '핏빛 카타나',     'unique',   ['crit'],  'wpn_katana'),
  wpn('bastion_blade',      '철벽의 검',       'unique',   ['safe'],  'wpn_bastion'),
  wpn('titan_maul',         '거인의 철퇴',     'legend',   ['power'], 'wpn_titanmaul'),
  wpn('demon_bane',         '마왕 토벌창',     'legend',   ['boss'],  'wpn_demonbane'),
  wpn('genesis_blade',      '창세의 검',       'mythic',   ['power', 'crit'], 'myth_genesis'),
  wpn('chrono_needle',      '시간의 바늘',     'mythic',   ['rapid', 'luck'], 'myth_chrono'),
];
const WEAPON_INDEX = new Map(WEAPONS.map((w) => [w.id, w]));
export function weaponById(id) { return WEAPON_INDEX.get(id); }
export function rarityOf(id) { const w = weaponById(id); return w ? RARITIES[RARITY_RANK[w.rarity]] : null; }
// Sum of the trait values of `type` on weapon id (0 if none or unknown).
export function weaponTrait(id, type) {
  const w = weaponById(id);
  return w ? w.traits.reduce((a, t) => a + (t.type === type ? t.value : 0), 0) : 0;
}

// Bare-hands attack (also its weaponScore): a stage-1 monster dies in about 5 clicks.
export const BARE_ATK = 600;
export const INV_MAX = 10;
export const PITY = 50;

// ---- Enhance (sword-forge's ladder, unchanged) ----
// lvPow(lv) = lv - LV_C x max(0, lv - LV_K)^2: x2.2 attack per level up to +10, a bit less above.
export const LV_K = 10, LV_C = 0.014;
export function lvPow(lv) { const x = Math.max(0, lv - LV_K); return lv - LV_C * x * x; }
// 0~2 safe, 3~4 may drop, +5 and up may be destroyed (5% at +5 .. 30% at +30).
export const DESTROY_FROM = 5, DESTROY_LO = 0.05, DESTROY_HI = 0.30;
export const DRIFT_MIN = 0.12, DRIFT_STEP = 0.07;
export function enhanceOdds(lv) {
  if (lv <= 2) return { success: 1, down: 0, destroy: 0 };
  const destroy = lv < DESTROY_FROM ? 0 : DESTROY_LO + (DESTROY_HI - DESTROY_LO) * (lv - DESTROY_FROM) / (MAX_LV - DESTROY_FROM);
  const drift = Math.min(1 - destroy, Math.max(DRIFT_MIN, 1 - DRIFT_STEP * (lv - 2)));
  const success = (1 - destroy + drift) / 2;
  return { success, down: 1 - success - destroy, destroy };
}
export const COST_EASE = 0.06;
export function enhanceCost(lv) {
  if (lv === 0) return 50;
  const p = lvPow(lv);
  return Math.round(100 * Math.pow(p + 1, 2) * Math.pow(2, p) / (1 + COST_EASE * Math.max(0, lv - 7)));
}
export function swordAtk(lv) { return Math.round(1000 * Math.pow(2.2, lvPow(lv))); }
const SPENT = [0];
for (let l = 0; l < MAX_LV; l++) SPENT.push(SPENT[l] + enhanceCost(l));
// Gold it costs to enhance a weapon from +0 to +lv (one attempt per level).
export function enhanceSpent(lv) { return SPENT[Math.max(0, Math.min(MAX_LV, lv | 0))]; }

// ---- Round economy (tuned by sim/bots.mjs, see the task-3 report) ----
export const START_GOLD = 0;
export const KILLS_PER_STAGE = 10;
export const CRIT_CHANCE = 0.15;
export const CRIT_MULT = 3;
// Monster hp grows HP_GROWTH per stage; a kill pays GOLD_PER_HP x its hp, so the gold per
// damage is the same on every stage and auto-rising stages never cost income.
export const HP_BASE = 3000, HP_GROWTH = 1.4, GOLD_PER_HP = 0.12;
export function monsterHp(stage) { return Math.round(HP_BASE * Math.pow(HP_GROWTH, stage - 1)); }
export function monsterGold(stage) { return Math.max(1, Math.round(monsterHp(stage) * GOLD_PER_HP)); }
// After a destroy or a switch to a weaker weapon the stage falls back to the highest stage
// whose monster dies in at most FIT_HITS clicks, if the current one takes more than DROP_HITS.
export const FIT_HITS = 5, DROP_HITS = 12;
// Auto attack: AUTO_BASE x AUTO_GROWTH^lv gold; attacks per second 1 + AUTO_STEP x (lv - 1).
export const AUTO_BASE = 3000, AUTO_GROWTH = 1.5, AUTO_STEP = 0.21;
export function autoCost(autoLv) { return Math.round(AUTO_BASE * Math.pow(AUTO_GROWTH, autoLv)); }
export function autoRate(autoLv) { return autoLv <= 0 ? 0 : 1 + AUTO_STEP * (autoLv - 1); }

// ---- Gacha economy ----
// Every bought ticket makes the next dearer: TICKET_BASE x TICKET_GROWTH^bought.
export const TICKET_BASE = 6500, TICKET_GROWTH = 1.25;
export function ticketPrice(bought = 0) {
  const n = Number.isFinite(bought) && bought > 0 ? Math.floor(bought) : 0;
  return Math.round(TICKET_BASE * Math.pow(TICKET_GROWTH, n));
}
// A 10-pack (11 weapons) is 10% off the sum of its unit prices.
export const PACK_DISCOUNT = 0.1;
// With no weapon and no ticket, one ticket costs at most this (the way out of bare hands).
export const BARE_TICKET_PRICE = 40;
// Selling: sellBase + SELL_REFUND of the gold its levels cost.
export const SELL_REFUND = 0.8;
export function sellPrice(id, lv) {
  const r = rarityOf(id);
  return Math.max(1, Math.round((r ? r.sellBase : 1) + SELL_REFUND * enhanceSpent(lv)));
}
