import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRng } from '../src/rng.js';
import { newPlayer, enhance, clickPlayer, tickPlayer, battleOdds } from '../src/battle.js';
import { enhanceOdds } from '../src/balance.js';
import { effectiveOdds } from '../src/logic.js';
import { CARDS, CD_DEAL_MS, CD_HAND_MAX, CD_SHIELD_MS, CD_CONFUSE_MS, cdDeckCard, cdDeal, cdCardsFor, playCard,
  applyCard, applyPay, cdShielded, cdNextDealIn } from '../src/cards.js';
import { plSnapshot, plComputeResults, plHighlights } from '../src/play.js';

// A player holding one weapon at +lv (녹슨 검: no safe / luck trait).
function armed(lv, seed = 1) {
  const P = newPlayer(seed);
  P.inv.push({ uid: 1, id: 'rusty_sword', lv, at: 0 });
  P.equip = 1;
  P.nextUid = 2;
  P.gold = 1e12;
  return P;
}
function give(P, card) { P.cards.hand.push({ k: 900 + P.cards.hand.length, card }); return P.cards.hand.length - 1; }
// Room-shaped event of a played card (what the attacker's sendEvent delivers).
function deliver(play, from = 'p1', id = 'c1#1') { return { id, from, type: play.event.type, data: play.event.data }; }
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('card list: spec §5.3 six cards, attack / defense kinds, solo deck excludes team-only cards', () => {
  assert.deepEqual(Object.keys(CARDS).sort(), ['bless', 'confuse', 'curse', 'guard', 'hammer', 'shield', 'thief']);
  assert.deepEqual(['curse', 'thief', 'confuse', 'hammer'].map((c) => CARDS[c].kind), ['attack', 'attack', 'attack', 'attack']);
  assert.deepEqual(['shield', 'bless'].map((c) => CARDS[c].kind), ['self', 'self']);
  assert.deepEqual(['저주', '도둑', '혼란', '망치 고장', '방패', '축복'], ['curse', 'thief', 'confuse', 'hammer', 'shield', 'bless'].map((c) => CARDS[c].name));
  assert.deepEqual(cdCardsFor('solo').sort(), Object.keys(CARDS).filter((c) => c !== 'guard').sort());
  for (const c of Object.values(CARDS)) if (c.id !== 'guard') assert.ok(c.modes.includes('solo') && c.modes.includes('team'));
  assert.deepEqual(CARDS.guard.modes, ['team']); // 수호: team only (tests/team.test.mjs)
});

test('deck is deterministic per player seed and differs between players', () => {
  const a = Array.from({ length: 20 }, (_, k) => cdDeckCard(123, k));
  const b = Array.from({ length: 20 }, (_, k) => cdDeckCard(123, k));
  const c = Array.from({ length: 20 }, (_, k) => cdDeckCard(124, k));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  for (const x of a) assert.ok(CARDS[x]);
  // every card turns up over a long deck
  const seen = new Set(Array.from({ length: 400 }, (_, k) => cdDeckCard(7, k)));
  assert.equal(seen.size, 6);
});

test('a card every 45 s, at most 3 held (extra ones are lost), same hand after a refresh replay', () => {
  const P = newPlayer(55), rng = makeRng(1);
  assert.equal(CD_DEAL_MS, 45000);
  assert.equal(CD_HAND_MAX, 3);
  tickPlayer(P, 44999, rng);
  assert.equal(P.cards.hand.length, 0);
  const ev = tickPlayer(P, 1, rng);
  assert.equal(P.cards.hand.length, 1);
  assert.ok(ev.some((e) => e.type === 'deal' && e.card === P.cards.hand[0].card));
  assert.equal(P.cards.hand[0].card, cdDeckCard(55, 0));
  assert.equal(cdNextDealIn(P), 45000);
  for (let i = 0; i < 5; i++) tickPlayer(P, 45000, rng);
  assert.equal(P.cards.hand.length, 3);
  assert.equal(P.cards.dealt, 6);
  assert.deepEqual(P.cards.hand.map((h) => h.card), [0, 1, 2].map((k) => cdDeckCard(55, k)));
  // refresh: the saved P replays the same time without new cards
  const Q = JSON.parse(JSON.stringify(P));
  cdDeal(Q); cdDeal(Q);
  assert.deepEqual(Q.cards, P.cards);
  // a played card frees a slot; the next deal fills it
  playCard(P, 0, 'p2');
  tickPlayer(P, 45000, rng);
  assert.equal(P.cards.hand.length, 3);
  assert.equal(P.cards.hand[2].card, cdDeckCard(55, 6));
});

test('curse: the target\'s next enhance gets +20%p destroy, used up by one attempt', () => {
  const A = armed(10, 1), T = armed(10, 2);
  const base = effectiveOdds(T);
  const play = playCard(A, give(A, 'curse'), 'p2');
  assert.ok(play.ok);
  assert.equal(play.event.type, 'card');
  assert.equal(play.event.data.card, 'curse');
  assert.equal(play.event.data.target, 'p2');
  assert.equal(A.cards.hand.length, 0);
  assert.equal(A.stats.attacks, 1);
  const r = applyCard(T, deliver(play), 'p2');
  assert.equal(r.status, 'applied');
  assert.equal(r.reply, null);
  const o = battleOdds(T);
  near(o.destroy, base.destroy + 0.2);
  near(o.success + o.down + o.destroy, 1);
  near(o.success, base.success);
  enhance(T, () => 0.999); // any outcome uses it up
  assert.equal(T.cards.curse, 0);
});

test('curse at a safe level takes the 20%p from success', () => {
  const T = armed(1, 2);
  const A = armed(5);
  applyCard(T, deliver(playCard(A, give(A, 'curse'), 'p2')), 'p2');
  assert.equal(T.cards.curse, 1);
  const o = battleOdds(T);
  near(o.success, 0.8); near(o.destroy, 0.2);
  const r = enhance(T, () => 0.9);
  assert.equal(r.result, 'destroy');
});

test('hammer: next attempt that can fail moves the drop chance to destroy (destroy x2, at least +10%p)', () => {
  const T = armed(12, 2);
  const base = effectiveOdds(T);
  const A = armed(3);
  applyCard(T, deliver(playCard(A, give(A, 'hammer'), 'p2')), 'p2');
  const o = battleOdds(T);
  near(o.success, base.success);
  near(o.destroy, base.destroy + Math.min(base.down, Math.max(base.destroy, 0.1)));
  near(o.destroy, base.destroy * 2);
  // +6: destroy 6% -> 10%p of the drop chance becomes destroy (the minimum)
  const U = armed(6, 3);
  const b6 = effectiveOdds(U);
  applyCard(U, deliver(playCard(A, give(A, 'hammer'), 'p3'), 'p1', 'c1#2'), 'p3');
  near(battleOdds(U).destroy, b6.destroy + 0.1);
  near(battleOdds(U).down, b6.down - 0.1);
  // +3: no destroy chance and only 3.5% drop -> every drop becomes a destroy
  const W = armed(3, 5);
  const b3 = effectiveOdds(W);
  applyCard(W, deliver(playCard(A, give(A, 'hammer'), 'p5'), 'p1', 'c1#4'), 'p5');
  near(battleOdds(W).destroy, b3.down);
  near(battleOdds(W).down, 0);
  // +0 cannot fail: the hammer waits for an attempt that can
  const V = armed(0, 4);
  applyCard(V, deliver(playCard(A, give(A, 'hammer'), 'p4'), 'p1', 'c1#3'), 'p4');
  enhance(V, () => 0.5);
  assert.equal(V.cards.hammer, 1);
  V.inv[0].lv = 8;
  enhance(V, () => 0.0);
  assert.equal(V.cards.hammer, 0);
});

test('confusion halves click damage for 10 s', () => {
  const T = armed(5, 2), rng = makeRng(9);
  const A = armed(1);
  const normal = clickPlayer(armed(5, 2), () => 0.99).dmg;
  applyCard(T, deliver(playCard(A, give(A, 'confuse'), 'p2')), 'p2');
  assert.equal(T.cards.confuseUntil, T.time + CD_CONFUSE_MS);
  assert.equal(clickPlayer(T, () => 0.99).dmg, normal / 2);
  tickPlayer(T, CD_CONFUSE_MS, rng);
  assert.equal(clickPlayer(T, () => 0.99).dmg, normal);
});

test('thief: the target pays 15% of its gold back once; duplicates and replays apply once', () => {
  const A = armed(1, 1), T = armed(1, 2);
  A.gold = 100; T.gold = 1001;
  const play = playCard(A, give(A, 'thief'), 'p2');
  const ev = deliver(play);
  const r = applyCard(T, ev, 'p2');
  assert.equal(r.status, 'applied');
  assert.equal(T.gold, 1001 - 150);
  assert.equal(r.reply.type, 'pay');
  assert.deepEqual(r.payEvent, r.reply);
  assert.equal(r.reply.data.amount, 150);
  assert.equal(r.reply.data.to, 'p1');
  assert.equal(r.reply.data.ref, play.event.data.cid);
  // the same card again (room replay / refresh restore): nothing
  assert.equal(applyCard(T, ev, 'p2').status, 'dup');
  assert.equal(applyCard(T, { ...ev, id: 'other#9' }, 'p2').status, 'dup');
  const T2 = JSON.parse(JSON.stringify(T)); // refresh: P restored from storage
  assert.equal(applyCard(T2, ev, 'p2').status, 'dup');
  assert.equal(T2.gold, 851);
  // the attacker gets it once
  const pay = { id: 'c2#1', from: 'p2', type: 'pay', data: r.reply.data };
  assert.equal(applyPay(A, pay, 'p1').status, 'applied');
  assert.equal(A.gold, 250);
  assert.equal(applyPay(A, pay, 'p1').status, 'dup');
  assert.equal(applyPay(A, { ...pay, id: 'c2#2' }, 'p1').status, 'dup');
  assert.equal(A.gold, 250);
  assert.equal(applyPay(armed(1, 5), pay, 'p3').status, 'ignored'); // not mine
});

test('a card for someone else is ignored; seen ids stay bounded', () => {
  const A = armed(1), T = armed(1, 2);
  const play = playCard(A, give(A, 'curse'), 'p3');
  assert.equal(applyCard(T, deliver(play), 'p2').status, 'ignored');
  assert.equal(T.cards.curse, 0);
  for (let i = 0; i < 500; i++) applyCard(T, { id: 'x#' + i, from: 'p1', type: 'card', data: { cid: 'z' + i, card: 'confuse', target: 'p2' } }, 'p2');
  assert.ok(T.cards.seen.length <= 200);
});

test('shield: 30 s, attack cards received are blocked (attacker is told), then it wears off', () => {
  const A = armed(10, 1), T = armed(10, 2), rng = makeRng(3);
  T.gold = 1000;
  const s = playCard(T, give(T, 'shield'), null);
  assert.ok(s.ok);
  assert.equal(s.event.data.target, null);
  assert.ok(cdShielded(T));
  assert.equal(T.cards.shieldUntil, T.time + CD_SHIELD_MS);
  assert.equal(T.stats.attacks, 0); // a defense card is not an attack
  for (const card of ['curse', 'thief', 'confuse', 'hammer']) {
    const play = playCard(A, give(A, card), 'p2');
    const r = applyCard(T, deliver(play, 'p1', 'c1#' + card), 'p2');
    assert.equal(r.status, 'blocked', card);
    assert.equal(r.reply.type, 'cardres');
    assert.equal(r.reply.data.blocked, true);
    assert.equal(r.reply.data.to, 'p1');
    assert.equal(r.payEvent, undefined);
  }
  assert.equal(T.gold, 1000);
  assert.equal(T.cards.curse + T.cards.hammer, 0);
  assert.ok(!(T.cards.confuseUntil > T.time));
  tickPlayer(T, CD_SHIELD_MS, rng);
  assert.ok(!cdShielded(T));
  const r = applyCard(T, deliver(playCard(A, give(A, 'curse'), 'p2'), 'p1', 'c1#late'), 'p2');
  assert.equal(r.status, 'applied');
});

test('blessing: next enhance is a sure success below +20; from +20 only +30%p', () => {
  const P = armed(15, 1);
  playCard(P, give(P, 'bless'), null);
  assert.equal(P.cards.bless, 1);
  const o = battleOdds(P);
  assert.equal(o.success, 1); assert.equal(o.destroy, 0);
  const r = enhance(P, () => 0.9999);
  assert.equal(r.result, 'success');
  assert.equal(P.cards.bless, 0);
  const Q = armed(22, 2);
  const base = effectiveOdds(Q);
  playCard(Q, give(Q, 'bless'), null);
  const q = battleOdds(Q);
  near(q.success, Math.min(1, base.success + 0.3));
  near(q.success + q.down + q.destroy, 1);
  assert.ok(q.destroy > 0);
  assert.ok(q.success < 1);
  // a sure +0..+2 attempt does not waste it
  const R = armed(0, 3);
  playCard(R, give(R, 'bless'), null);
  enhance(R, () => 0.5);
  assert.equal(R.cards.bless, 1);
});

test('blessing beats a curse below +20 (both used up)', () => {
  const T = armed(12, 2), A = armed(1);
  applyCard(T, deliver(playCard(A, give(A, 'curse'), 'p2')), 'p2');
  playCard(T, give(T, 'bless'), null);
  const o = battleOdds(T);
  assert.equal(o.success, 1);
  assert.equal(enhance(T, () => 0.9999).result, 'success');
  assert.equal(T.cards.curse, 0); assert.equal(T.cards.bless, 0);
});

test('playCard validation: index, self-target, missing target', () => {
  const P = armed(1);
  assert.equal(playCard(P, 0, 'p2').ok, false);
  give(P, 'curse');
  assert.equal(playCard(P, 0, null).ok, false);
  assert.equal(P.cards.hand.length, 1);
  const s = playCard(P, 0, 'p2');
  assert.ok(s.ok);
  assert.match(s.event.data.cid, /\S/);
  const i = give(P, 'shield');
  assert.ok(playCard(P, i, 'p9').ok); // self card ignores the target
  assert.equal(P.cards.hand.length, 0);
});

test('card ids are unique per player and play', () => {
  const A = armed(1, 1), B = armed(1, 2);
  const ids = new Set();
  for (let i = 0; i < 5; i++) { ids.add(playCard(A, give(A, 'curse'), 'p2').event.data.cid); ids.add(playCard(B, give(B, 'curse'), 'p1').event.data.cid); }
  assert.equal(ids.size, 10);
});

test('snapshot carries attacks / shield; highlights show 최다 방해', () => {
  const A = armed(1, 1);
  playCard(A, give(A, 'curse'), 'p2');
  playCard(A, give(A, 'shield'), null);
  const s = plSnapshot(A);
  assert.equal(s.attacks, 1);
  assert.equal(s.shield, true);
  const res = plComputeResults({ p1: s, p2: plSnapshot(armed(1, 2)) }, [{ id: 'p1', nickname: '철수' }, { id: 'p2', nickname: '영희' }]);
  assert.equal(res.find((r) => r.id === 'p1').attacks, 1);
  const h = plHighlights(res);
  assert.ok(h.some((x) => x.label === '최다 방해' && x.nickname === '철수' && x.value === '1번'));
  assert.ok(!h.some((x) => x.label === '최다 뽑기'));
});

test('old saves without card state still work', () => {
  const P = armed(5);
  delete P.cards; delete P.stats.attacks;
  tickPlayer(P, 45000, makeRng(1));
  assert.equal(P.cards.hand.length, 1);
  assert.equal(enhance(P, () => 0).result, 'success');
  assert.equal(plSnapshot(P).attacks, 0);
});

test('enhance odds without cards are unchanged', () => {
  const P = armed(14);
  assert.deepEqual(battleOdds(P), effectiveOdds(P));
  assert.ok(enhanceOdds(14).destroy > 0);
});

test('crash rollback: replaying from an older save never reuses a card id', () => {
  const A = armed(1, 1);
  A.cards.hand.push({ k: 3, card: 'curse' }, { k: 4, card: 'hammer' });
  const save = JSON.parse(JSON.stringify(A)); // refresh save taken before the play
  const first = playCard(A, 0, 'p2').event.data.cid; // plays deal #3, then the tab crashes
  const R = save; // restored: `played` is rewound, the next play is a different dealt card
  R.cards.hand.splice(0, 1); // e.g. the player now plays deal #4 first
  const again = playCard(R, 0, 'p2').event.data.cid;
  assert.notEqual(again, first);
  const T = armed(1, 2);
  assert.equal(applyCard(T, deliver({ event: { type: 'card', data: { cid: first, card: 'curse', target: 'p2' } } }), 'p2').status, 'applied');
  assert.equal(applyCard(T, deliver({ event: { type: 'card', data: { cid: again, card: 'hammer', target: 'p2' } } }, 'p1', 'c1#9'), 'p2').status, 'applied');
});
