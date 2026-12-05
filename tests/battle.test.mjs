import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newPlayer, tickPlayer, clickPlayer, enhance, pull, buyTickets, sell, equip, buyAuto,
  weaponScore, rankPlayers, rankTeams, snapshot,
} from '../src/battle.js';
import {
  START_GOLD, BARE_ATK, INV_MAX, KILLS_PER_STAGE, RARITIES, swordAtk, weaponById, MAX_LV,
} from '../src/balance.js';
import { makeRng } from '../src/rng.js';

const seq = (...xs) => { let i = 0; return () => xs[Math.min(i++, xs.length - 1)]; };
const item = (uid, id, lv, at = 0) => ({ uid, id, lv, at });
function withInv(P, items, equipUid) {
  P.inv = items; P.equip = equipUid; P.nextUid = Math.max(0, ...items.map((x) => x.uid)) + 1;
  return P;
}

test('newPlayer: same start for everyone, bare hands, 1 ticket, JSON-safe', () => {
  const a = newPlayer(1), b = newPlayer(999);
  for (const P of [a, b]) {
    assert.equal(P.gold, START_GOLD);
    assert.equal(P.tickets, 1);
    assert.equal(P.inv.length, 0);
    assert.equal(P.equip, null);
    assert.equal(P.stage, 1);
    assert.equal(weaponScore(P), BARE_ATK);
    assert.deepEqual(JSON.parse(JSON.stringify(P)), P);
  }
  assert.equal(INV_MAX, 10);
});

test('snapshot shape', () => {
  const P = newPlayer(5);
  assert.deepEqual(Object.keys(snapshot(P)).sort(), ['gold', 'lvReachedAt', 'score', 'stage', 'weapon']);
  assert.equal(snapshot(P).weapon, null);
  withInv(P, [item(1, 'flame_sword', 7, 1234)], 1);
  assert.deepEqual(snapshot(P), { gold: P.gold, stage: 1, weapon: { id: 'flame_sword', lv: 7 }, score: weaponScore(P), lvReachedAt: 1234 });
});

test('weaponScore = rarity mult x enhance attack x power trait (rounded)', () => {
  const P = withInv(newPlayer(1), [item(1, 'flame_sword', 5)], 1); // rare 1.85, power +20%
  assert.equal(weaponScore(P), Math.round(1.85 * 1.2 * swordAtk(5)));
  const Q = withInv(newPlayer(1), [item(1, 'rusty_sword', 0)], 1); // common, gold trait
  assert.equal(weaponScore(Q), swordAtk(0));
  assert.equal(RARITIES.find((r) => r.id === weaponById('flame_sword').rarity).mult, 1.85);
});

test('deterministic with the same seed and actions', () => {
  function play(seed) {
    const rng = makeRng(seed), P = newPlayer(seed), ev = [];
    pull(P, 1, rng);
    for (let t = 0; t < 600; t++) {
      ev.push(...tickPlayer(P, 100, rng));
      for (let c = 0; c < 2; c++) ev.push(...clickPlayer(P, rng).events);
      if (t % 5 === 0) enhance(P, rng);
      if (t % 50 === 0) { buyTickets(P, 1); if (P.tickets) pull(P, 1, rng); buyAuto(P); }
    }
    return JSON.stringify([P, ev.filter((e) => e.type !== 'hit')]);
  }
  assert.equal(play(42), play(42));
  assert.notEqual(play(42), play(43));
});

test('rankPlayers: score, then enhance level, then earlier lvReachedAt, then shared rank', () => {
  const s = (id, score, lv, at) => ({ id, score, weapon: lv == null ? null : { id: 'rusty_sword', lv }, lvReachedAt: at });
  const r = rankPlayers([
    s('a', 100, 5, 900), s('b', 200, 3, 50), s('c', 100, 6, 999),
    s('d', 100, 5, 100), s('e', 100, 5, 100), s('f', 50, null, 0),
  ]);
  assert.deepEqual(r, [
    { id: 'b', rank: 1 }, { id: 'c', rank: 2 }, { id: 'd', rank: 3 }, { id: 'e', rank: 3 },
    { id: 'a', rank: 5 }, { id: 'f', rank: 6 },
  ]);
});

test('rankPlayers accepts raw players (with id) and ranks by their equipped weapon', () => {
  const p1 = withInv(newPlayer(1), [item(1, 'rusty_sword', 10, 5)], 1); p1.id = 'p1';
  const p2 = withInv(newPlayer(1), [item(1, 'rusty_sword', 10, 3)], 1); p2.id = 'p2';
  const p3 = newPlayer(1); p3.id = 'p3';
  assert.deepEqual(rankPlayers([p1, p2, p3]), [{ id: 'p2', rank: 1 }, { id: 'p1', rank: 2 }, { id: 'p3', rank: 3 }]);
});

test('rankTeams: a team scores its best weapon, same tie rules', () => {
  const s = (id, score, lv, at) => ({ id, score, weapon: { id: 'rusty_sword', lv }, lvReachedAt: at });
  const r = rankTeams([
    { id: 'red', players: [s('a', 10, 1, 0), s('b', 500, 9, 70)] },
    { id: 'blue', players: [s('c', 500, 9, 40), s('d', 1, 0, 0)] },
    { id: 'green', players: [s('e', 900, 2, 0)] },
    { id: 'gray', players: [s('f', 500, 9, 40)] },
    { id: 'empty', players: [] },
  ]);
  assert.deepEqual(r.map((x) => [x.id, x.rank]), [['green', 1], ['blue', 2], ['gray', 2], ['red', 4], ['empty', 5]]);
  assert.equal(r[1].best.id, 'c');
  assert.equal(r[4].best, null);
});

test('enhance: success sets lvReachedAt to the round time; nogold leaves state alone', () => {
  const P = withInv(newPlayer(1), [item(1, 'rusty_sword', 0)], 1);
  P.gold = 1e6; tickPlayer(P, 2500, seq(0.99));
  const r = enhance(P, seq(0));
  assert.equal(r.result, 'success');
  assert.equal(P.inv[0].lv, 1);
  assert.equal(snapshot(P).lvReachedAt, 2500);
  assert.equal(r.events[0].type, 'enhance');
  P.gold = 0;
  assert.equal(enhance(P, seq(0)).result, 'nogold');
  assert.equal(P.inv[0].lv, 1);
  const Q = newPlayer(1);
  assert.equal(enhance(Q, seq(0)).result, 'noweapon');
  const M = withInv(newPlayer(1), [item(1, 'rusty_sword', MAX_LV)], 1); M.gold = Infinity;
  assert.equal(enhance(M, seq(0)).result, 'max');
});

test('destroy removes the weapon and auto-equips the strongest remaining one', () => {
  const P = withInv(newPlayer(1), [
    item(1, 'rusty_sword', 20), item(2, 'flame_sword', 3, 77), item(3, 'iron_sword', 2), item(4, 'old_dagger', 2),
  ], 1);
  P.gold = Infinity; P.stage = 40; P.maxStage = 40;
  const r = enhance(P, seq(0.99999));
  assert.equal(r.result, 'destroy');
  assert.equal(P.inv.length, 3);
  assert.ok(!P.inv.some((x) => x.uid === 1));
  assert.equal(P.equip, 2); // flame_sword +3: 1.85 x 1.2 x atk(3) beats iron +2: 1.35 x atk(2)
  assert.ok(r.events.some((e) => e.type === 'destroy' && e.lv === 20 && e.equipped.id === 'flame_sword'));
  assert.ok(P.stage < 40, 'stage falls back to one the new weapon can farm');
  assert.equal(snapshot(P).lvReachedAt, 77);
});

test('destroy with an empty inventory leaves bare hands', () => {
  const P = withInv(newPlayer(1), [item(1, 'rusty_sword', 12)], 1);
  P.gold = Infinity; tickPlayer(P, 4000, seq(0.99));
  enhance(P, seq(0.99999));
  assert.equal(P.equip, null);
  assert.equal(weaponScore(P), BARE_ATK);
  assert.equal(snapshot(P).weapon, null);
  assert.equal(snapshot(P).lvReachedAt, 4000);
});

test('inventory never holds more than 10: overflow auto-sells the weakest unequipped weapons', () => {
  const rng = makeRng(7), P = newPlayer(7);
  P.tickets = 40;
  pull(P, 1, rng);
  const first = P.equip;
  assert.ok(first != null, 'first pull auto-equips');
  P.inv.find((x) => x.uid === first).lv = 15; // make it worth keeping
  for (let i = 0; i < 3; i++) {
    const r = pull(P, 10, rng);
    assert.equal(r.ok, true);
    assert.equal(r.items.length, 11);
    assert.ok(P.inv.length <= INV_MAX);
  }
  assert.equal(P.inv.length, INV_MAX);
  assert.equal(P.equip, first);
  assert.ok(P.inv.some((x) => x.uid === first));
  assert.ok(P.gold > 0, 'auto-sold weapons pay gold');
  P.tickets = 2;
  assert.deepEqual(pull(P, 5, rng), { ok: false, reason: 'tickets' });
});

test('tickets get dearer; sell refuses the equipped weapon; equip switches', () => {
  const P = newPlayer(3); P.gold = 1e9;
  const g0 = P.gold; assert.ok(buyTickets(P, 1)); const c1 = g0 - P.gold;
  const g1 = P.gold; assert.ok(buyTickets(P, 1)); const c2 = g1 - P.gold;
  assert.ok(c2 > c1);
  assert.equal(P.tickets, 3);
  P.gold = 0; assert.equal(buyTickets(P, 1), false);
  withInv(P, [item(1, 'rusty_sword', 3), item(2, 'iron_sword', 0)], 1);
  assert.equal(sell(P, 1).ok, false);
  assert.ok(equip(P, 2));
  const r = sell(P, 1);
  assert.equal(r.ok, true); assert.ok(r.gold > 0); assert.equal(P.inv.length, 1);
  assert.equal(equip(P, 99), false);
});

test('hunting: stage rises every 10 kills (no bosses), buyAuto adds auto attacks', () => {
  const P = withInv(newPlayer(1), [item(1, 'rusty_sword', 15)], 1);
  const ev = [];
  for (let i = 0; i < KILLS_PER_STAGE; i++) ev.push(...clickPlayer(P, seq(0.99)).events);
  assert.equal(ev.filter((e) => e.type === 'kill').length, KILLS_PER_STAGE);
  assert.equal(P.stage, 2);
  assert.ok(ev.some((e) => e.type === 'stage' && e.stage === 2));
  assert.ok(P.gold > 0);
  P.gold = 1e12;
  assert.equal(tickPlayer(P, 1000, seq(0.99)).filter((e) => e.type === 'hit').length, 0);
  assert.ok(buyAuto(P));
  assert.ok(tickPlayer(P, 1000, seq(0.99)).filter((e) => e.type === 'hit').length >= 1);
  assert.equal(P.time, 2000);
});
