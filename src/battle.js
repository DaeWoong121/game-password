// Battle rules engine: one round's player state P and every action on it.
// P is a plain JSON-serializable object (saved to localStorage on refresh). Time is the round's
// elapsed ms: tickPlayer advances P.time by dt and the other actions stamp P.time (or the
// `now` they are given), never the wall clock, so a seeded rng gives the same round every time.
// Events ({ type, ... }) feed the UI's feed: hit, kill, stage, enhance, destroy, pull, sell.
import { INV_MAX, MAX_LV, BARE_ATK, START_GOLD, DESTROY_REFUND_PER_SHARD, RARITY_RANK,
  enhanceCost, enhanceSpent, autoCost, sellPrice, weaponById } from './balance.js';
import { equippedItem, itemPower, traitOf, strongestItem, effectiveOdds, hitDamage, autoSpeed,
  strike, fitStage } from './logic.js';
import { rollWeapons, ticketCost } from './gacha.js';
import { cdNew, cdState, cdDeal, cdOdds, cdConsume, cdClickMult } from './cards.js';

/** @returns {object} P: a fresh player (same for everyone: START_GOLD, bare hands, 1 ticket).
 * mode: the room mode ('solo' | 'team'), picks the card deck. */
export function newPlayer(seed, mode = 'solo') {
  return {
    seed: seed >>> 0, time: 0,
    gold: START_GOLD, tickets: 1, pity: 0, ticketsBought: 0,
    inv: [], equip: null, nextUid: 1, bareAt: 0,
    autoLv: 0, autoAcc: 0, stage: 1, maxStage: 1, kills: 0, monster: null,
    bestLv: 0, cards: cdNew(mode),
    stats: { kills: 0, enhances: 0, destroys: 0, pulls: 0, bestRarity: -1, attacks: 0 },
  };
}

const MAX_TICK_MS = 60000;
/** Auto attacks and card deals for dt ms of round time. @returns {object[]} events (hit / kill / stage / deal). */
export function tickPlayer(P, dt, rng) {
  dt = Number.isFinite(dt) ? Math.max(0, Math.min(dt, MAX_TICK_MS)) : 0;
  P.time += dt;
  const events = cdDeal(P);
  const speed = autoSpeed(P);
  if (speed <= 0) return events;
  P.autoAcc += speed * dt / 1000;
  while (P.autoAcc >= 1) {
    P.autoAcc -= 1;
    strike(P, hitDamage(P), rng, events);
  }
  return events;
}

/** One click / spacebar hit (halved while confused). @returns {{dmg:number, crit:boolean, killed:boolean, gold:number, events:object[]}} */
export function clickPlayer(P, rng) {
  const events = [];
  const r = strike(P, hitDamage(P) * cdClickMult(P), rng, events);
  r.events = events;
  return r;
}

// Equip the strongest remaining weapon (bare hands if none) after the equipped one is gone.
function reequipStrongest(P, now) {
  const best = strongestItem(P);
  P.equip = best ? best.uid : null;
  if (!best) P.bareAt = now;
  fitStage(P);
  return best;
}

/** Odds of the next enhance on the equipped weapon: traits, then pending cards (cards.js cdOdds). */
export function battleOdds(P) {
  const it = equippedItem(P);
  return cdOdds(P, effectiveOdds(P), it ? it.lv : 0).odds;
}

/** Enhance the equipped weapon (uses up pending curse / hammer / blessing, see cdOdds; a pending
 * 수호 turns a destroy roll into 'guard': weapon and level kept, the guard used up).
 * @returns {{ok:boolean, result:'success'|'down'|'destroy'|'guard'|'max'|'nogold'|'noweapon', lv:number, events:object[]}}
 * events: {type:'enhance', result:'success'|'down', id, from, lv} or
 *         {type:'destroy', id, lv, refund, equipped:{id,lv}|null} or {type:'guard', id, lv}. */
export function enhance(P, rng, now = P.time) {
  const item = equippedItem(P);
  if (!item) return { ok: false, result: 'noweapon', lv: 0, events: [] };
  if (item.lv >= MAX_LV) return { ok: false, result: 'max', lv: item.lv, events: [] };
  const cost = enhanceCost(item.lv);
  if (!(P.gold >= cost)) return { ok: false, result: 'nogold', lv: item.lv, events: [] };
  P.gold -= cost;
  P.stats.enhances++;
  const { odds: { success, destroy }, use } = cdOdds(P, effectiveOdds(P), item.lv);
  cdConsume(P, { ...use, guard: false });
  const r = rng(), from = item.lv;
  if (r < success || r < 1 - destroy) {
    const result = r < success ? 'success' : 'down';
    item.lv += result === 'success' ? 1 : -1;
    item.at = now;
    if (item.lv > P.bestLv) P.bestLv = item.lv;
    return { ok: true, result, lv: item.lv, events: [{ type: 'enhance', result, id: item.id, from, lv: item.lv }] };
  }
  if (use.guard) {
    cdConsume(P, { guard: true });
    return { ok: true, result: 'guard', lv: item.lv, events: [{ type: 'guard', id: item.id, lv: item.lv }] };
  }
  const refund = Math.round(enhanceSpent(item.lv) * traitOf(P, 'shard') * DESTROY_REFUND_PER_SHARD);
  P.gold += refund;
  P.stats.destroys++;
  P.inv.splice(P.inv.indexOf(item), 1);
  const next = reequipStrongest(P, now);
  const equipped = next ? { id: next.id, lv: next.lv } : null;
  return { ok: true, result: 'destroy', lv: next ? next.lv : 0,
    events: [{ type: 'destroy', id: item.id, lv: item.lv, refund, equipped }] };
}

// Sell the weakest unequipped weapons until the inventory fits INV_MAX (latest first on ties).
function trimInventory(P, events) {
  const sold = [];
  while (P.inv.length > INV_MAX) {
    let worst = null, wp = Infinity;
    for (const it of P.inv) {
      if (it.uid === P.equip) continue;
      const p = itemPower(it);
      if (p < wp || (p === wp && it.uid > worst.uid)) { wp = p; worst = it; }
    }
    const gold = sellPrice(worst.id, worst.lv);
    P.gold += gold;
    P.inv.splice(P.inv.indexOf(worst), 1);
    sold.push({ id: worst.id, lv: worst.lv, gold });
    events.push({ type: 'sell', id: worst.id, lv: worst.lv, gold, auto: true });
  }
  return sold;
}

/** Spend n tickets (10 -> 11 weapons). items lists every pulled weapon, auto-sold ones too. Bare-handed, the strongest new weapon is equipped.
 * Overflow past INV_MAX auto-sells the weakest unequipped weapons.
 * @returns {{ok:true, items:object[], sold:{id,lv,gold}[], events:object[]} | {ok:false, reason:'tickets'}}
 * events: {type:'pull', id, rarity} per weapon, {type:'sell', id, lv, gold, auto:true} per auto-sale. */
export function pull(P, n, rng, now = P.time) {
  n = Math.floor(n);
  if (!(n >= 1) || P.tickets < n) return { ok: false, reason: 'tickets' };
  P.tickets -= n;
  const events = [];
  const items = rollWeapons(P, n, rng).map((w) => {
    const it = { uid: P.nextUid++, id: w.id, lv: 0, at: now };
    P.inv.push(it);
    P.stats.pulls++;
    const rank = RARITY_RANK[w.rarity];
    if (rank > P.stats.bestRarity) P.stats.bestRarity = rank;
    events.push({ type: 'pull', id: w.id, rarity: w.rarity });
    return it;
  });
  if (!equippedItem(P)) {
    let best = items[0];
    for (const it of items) if (itemPower(it) > itemPower(best)) best = it;
    P.equip = best.uid;
  }
  const sold = trimInventory(P, events);
  return { ok: true, items, sold, events };
}

/** Buy n tickets with gold (each makes the next dearer). @returns {boolean} */
export function buyTickets(P, n) {
  n = Math.floor(n);
  if (!(n >= 1)) return false;
  const cost = ticketCost(P, n);
  if (!(P.gold >= cost)) return false;
  P.gold -= cost;
  P.tickets += n;
  P.ticketsBought += n;
  return true;
}

/** Sell an unequipped weapon. @returns {{ok:true, gold:number} | {ok:false, reason:'missing'|'equipped'}} */
export function sell(P, uid) {
  const item = P.inv.find((it) => it.uid === uid);
  if (!item) return { ok: false, reason: 'missing' };
  if (P.equip === uid) return { ok: false, reason: 'equipped' };
  const gold = sellPrice(item.id, item.lv);
  P.gold += gold;
  P.inv.splice(P.inv.indexOf(item), 1);
  return { ok: true, gold };
}

/** Equip an inventory weapon (the stage falls back if it is much weaker). @returns {boolean} */
export function equip(P, uid) {
  if (!P.inv.some((it) => it.uid === uid)) return false;
  P.equip = uid;
  fitStage(P);
  return true;
}

/** Buy one auto-attack level. @returns {boolean} */
export function buyAuto(P) {
  const cost = autoCost(P.autoLv);
  if (!(P.gold >= cost)) return false;
  P.gold -= cost;
  P.autoLv++;
  return true;
}

/** Winning attack of the equipped weapon (bare hands: BARE_ATK). @returns {number} */
export function weaponScore(P) {
  const it = equippedItem(P);
  return it ? Math.round(itemPower(it)) : BARE_ATK;
}

/** State shared with the room. @returns {{gold:number, stage:number, weapon:{id:string,lv:number}|null, score:number, lvReachedAt:number}} */
export function snapshot(P) {
  const it = equippedItem(P);
  return { gold: P.gold, stage: P.stage, weapon: it ? { id: it.id, lv: it.lv } : null,
    score: weaponScore(P), lvReachedAt: it ? it.at : P.bareAt };
}

// Rank entry of a snapshot-like object ({id, score, weapon, lvReachedAt}) or a raw P with an id.
function rankKey(x) {
  const s = x && Array.isArray(x.inv) ? snapshot(x) : x;
  return { id: x.id, score: s.score, lv: s.weapon ? s.weapon.lv : 0, at: s.lvReachedAt ?? Infinity };
}
// Higher score, then higher enhance level, then earlier lvReachedAt; 0 = tied.
const cmpNum = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
function cmpRankKey(a, b) { return cmpNum(b.score, a.score) || cmpNum(b.lv, a.lv) || cmpNum(a.at, b.at); }
function assignRanks(keys) {
  keys.sort(cmpRankKey);
  return keys.map((k, i) => {
    let j = i;
    while (j > 0 && cmpRankKey(keys[j - 1], k) === 0) j--;
    return { k, rank: j + 1 };
  });
}

/** players: snapshots with an id ({id, score, weapon, lvReachedAt}) or raw P objects with an id.
 * Ties: score -> enhance level -> earlier lvReachedAt -> shared rank (1,1,3).
 * @returns {{id:any, rank:number}[]} best first */
export function rankPlayers(players) {
  return assignRanks(players.map(rankKey)).map(({ k, rank }) => ({ id: k.id, rank }));
}

/** teams: [{id, players:[...]}] (or {teamId: players[]}); a team scores its best weapon,
 * compared with the same tie rules. An empty team is last.
 * @returns {{id:any, rank:number, best:{id, score, lv, at}|null}[]} best first */
export function rankTeams(teams) {
  const list = Array.isArray(teams) ? teams : Object.entries(teams).map(([id, players]) => ({ id, players }));
  const keys = list.map((t) => {
    const ranked = assignRanks((t.players || []).map(rankKey));
    const best = ranked.length ? ranked[0].k : null;
    return { id: t.id, best, score: best ? best.score : -Infinity, lv: best ? best.lv : -1, at: best ? best.at : Infinity };
  });
  return assignRanks(keys).map(({ k, rank }) => ({ id: k.id, rank, best: k.best }));
}

/** True if the weapon is worth a confirm before selling (+10 or epic+). @returns {boolean} */
export function sellNeedsConfirm(item) {
  return item.lv >= 10 || RARITY_RANK[weaponById(item.id).rarity] >= RARITY_RANK.epic;
}
