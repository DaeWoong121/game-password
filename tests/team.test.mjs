// Team mode (spec §5.1 / §5.3 / §5.4): team ranking + contribution, gold gifts (cooldown, applied
// once), the team-only 수호 card, and attack / ally target rules.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeRng } from '../src/rng.js';
import { newPlayer, enhance, tickPlayer, battleOdds } from '../src/battle.js';
import { CARDS, cdCardsFor, cdDeckCard, playCard, applyCard, sendGift, applyGift, cdGiftReadyIn,
  CD_GIFT_COOLDOWN_MS, CD_GIFT_SHARES } from '../src/cards.js';
import { plSnapshot, plComputeResults, plCanTarget, plTargetIds, plCardLine, PL_TEAMS } from '../src/play.js';
import { createRoom, joinRoom } from '../src/net.js';
import { createMemoryBus } from '../src/net-fake.js';

function armed(lv, seed = 1, mode = 'team') {
  const P = newPlayer(seed, mode);
  P.inv.push({ uid: 1, id: 'rusty_sword', lv, at: 0 });
  P.equip = 1;
  P.nextUid = 2;
  P.gold = 1e12;
  return P;
}
function give(P, card) { P.cards.hand.push({ k: 900 + P.cards.hand.length, card }); return P.cards.hand.length - 1; }
function deliver(play, from = 'p1', id = 'c1#1') { return { id, from, type: play.event.type, data: play.event.data }; }
const snap = (score, lv, at, extra = {}) => ({ score, weapon: { id: 'rusty_sword', lv }, lvReachedAt: at, gold: 0, ...extra });

// ---- ranking
test('team results: teams ranked by their best weapon (same tie rules), each player keeps their contribution', () => {
  const players = [
    { id: 'p1', nickname: '철수', team: 1 }, { id: 'p2', nickname: '영희', team: 1 },
    { id: 'p3', nickname: '민수', team: 2 }, { id: 'p4', nickname: '지수', team: 2 },
  ];
  const snaps = {
    p1: snap(1000, 1, 0, { gifted: 500, gifts: 2, cardsPlayed: 3 }),
    p2: snap(5000, 9, 70),
    p3: snap(5000, 9, 40, { cardsPlayed: 1 }),
    // p4: no snapshot -> bare hands
  };
  const res = plComputeResults(snaps, players, { mode: 'team', teams: 2 });
  assert.equal(res.mode, 'team');
  assert.deepEqual(res.teams.map((t) => [t.team, t.rank, t.score, t.bestId]), [[2, 1, 5000, 'p3'], [1, 2, 5000, 'p2']]);
  assert.deepEqual(res.teams.map((t) => t.members), [['p3', 'p4'], ['p2', 'p1']]);
  // players listed team by team (team rank order), best first inside a team
  assert.deepEqual(res.players.map((p) => p.id), ['p3', 'p4', 'p2', 'p1']);
  const p1 = res.players.find((p) => p.id === 'p1');
  assert.equal(p1.team, 1);
  assert.equal(p1.teamRank, 2);
  assert.equal(p1.gifted, 500);
  assert.equal(p1.gifts, 2);
  assert.equal(p1.cardsPlayed, 3);
  assert.equal(res.players.find((p) => p.id === 'p4').weapon, null);
  // solo mode stays the plain ranked list
  const solo = plComputeResults(snaps, players, { mode: 'solo', teams: 2 });
  assert.ok(Array.isArray(solo));
  assert.deepEqual(solo.map((r) => r.rank), [1, 2, 3, 4]);
  // tied teams share the rank
  const tie = plComputeResults({ p1: snap(9000, 1, 5), p3: snap(9000, 1, 5) }, players, { mode: 'team', teams: 2 });
  assert.deepEqual(tie.teams.map((t) => t.rank), [1, 1]);
  assert.equal(PL_TEAMS.length, 4);
});

test('snapshot carries gifts and cards played', () => {
  const P = armed(3), Q = armed(3, 2);
  P.gold = 1000;
  sendGift(P, 'p2', 0.5);
  playCard(P, give(P, 'shield'), null);
  const s = plSnapshot(P);
  assert.equal(s.gifted, 500);
  assert.equal(s.gifts, 1);
  assert.equal(s.cardsPlayed, 1);
  assert.equal(plSnapshot(Q).gifted, 0);
});

// ---- gifts
test('gift: the sender pays first, 10 s cooldown, the receiver adds it exactly once (dupes, replays, refresh)', () => {
  assert.equal(CD_GIFT_COOLDOWN_MS, 10000);
  assert.deepEqual(CD_GIFT_SHARES, [0.1, 0.25, 0.5]);
  const A = armed(1, 1), B = armed(1, 2);
  A.gold = 1000; B.gold = 10;
  const g = sendGift(A, 'p2', 0.25);
  assert.ok(g.ok);
  assert.equal(g.amount, 250);
  assert.equal(A.gold, 750);
  assert.equal(g.event.type, 'gift');
  assert.equal(g.event.data.to, 'p2');
  // cooldown
  assert.deepEqual(sendGift(A, 'p2', 0.25), { ok: false, reason: 'cooldown' });
  assert.equal(A.gold, 750);
  assert.equal(cdGiftReadyIn(A), 10000);
  tickPlayer(A, 9999, makeRng(1));
  assert.equal(sendGift(A, 'p2', 0.1).reason, 'cooldown');
  tickPlayer(A, 1, makeRng(1));
  assert.equal(cdGiftReadyIn(A), 0);
  // receiver
  const ev = { id: 'c1#5', from: 'p1', type: 'gift', data: g.event.data };
  assert.deepEqual(applyGift(B, ev, 'p2'), { status: 'applied', amount: 250 });
  assert.equal(B.gold, 260);
  assert.equal(applyGift(B, ev, 'p2').status, 'dup');
  assert.equal(applyGift(B, { ...ev, id: 'other#9' }, 'p2').status, 'dup'); // same gift id, different room id
  const restored = JSON.parse(JSON.stringify(B));
  assert.equal(applyGift(restored, ev, 'p2').status, 'dup');
  assert.equal(restored.gold, 260);
  assert.equal(B.gold, 260);
  // a gift for someone else / a bad amount is ignored
  assert.equal(applyGift(B, { ...ev, data: { ...ev.data, gid: 'x', to: 'p3' } }, 'p2').status, 'ignored');
  assert.equal(applyGift(B, { ...ev, data: { ...ev.data, gid: 'y', amount: -5 } }, 'p2').status, 'ignored');
  assert.equal(B.gold, 260);
});

test('gift validation: share, target, nothing to send, solo mode', () => {
  const A = armed(1, 1);
  A.gold = 5;
  assert.equal(sendGift(A, 'p2', 0.3).reason, 'share');
  assert.equal(sendGift(A, null, 0.5).reason, 'target');
  assert.equal(sendGift(A, 'p2', 0.1).reason, 'gold'); // floor(0.5) = 0
  assert.equal(A.gold, 5);
  const S = armed(1, 1, 'solo');
  assert.equal(sendGift(S, 'p2', 0.5).reason, 'mode');
  // ids are unique per sender
  const B = armed(1, 2), C = armed(1, 3);
  const ids = new Set();
  for (let i = 0; i < 4; i++) {
    ids.add(sendGift(B, 'p3', 0.1).event.data.gid); tickPlayer(B, 10000, makeRng(1));
    ids.add(sendGift(C, 'p2', 0.1).event.data.gid); tickPlayer(C, 10000, makeRng(1));
  }
  assert.equal(ids.size, 8);
});

test('gift ids mix in the round time: a rolled-back gift counter does not reuse an id', () => {
  const B = armed(1, 2);
  B.gold = 1000;
  const save = JSON.parse(JSON.stringify(B));
  const first = sendGift(B, 'p3', 0.1).event.data.gid;
  const R = save; // restored from an older save, a bit later in the round
  tickPlayer(R, 1500, makeRng(1));
  const again = sendGift(R, 'p3', 0.1).event.data.gid;
  assert.notEqual(again, first);
});

// ---- 수호
test('수호 is team-only: dealt only in team decks, kind ally', () => {
  assert.equal(CARDS.guard.name, '수호');
  assert.equal(CARDS.guard.kind, 'ally');
  assert.deepEqual(CARDS.guard.modes, ['team']);
  assert.ok(!cdCardsFor('solo').includes('guard'));
  assert.ok(cdCardsFor('team').includes('guard'));
  const solo = new Set(Array.from({ length: 500 }, (_, k) => cdDeckCard(7, k, 'solo')));
  const team = new Set(Array.from({ length: 500 }, (_, k) => cdDeckCard(7, k, 'team')));
  assert.ok(!solo.has('guard'));
  assert.ok(team.has('guard'));
  assert.equal(newPlayer(1, 'team').cards.mode, 'team');
  assert.equal(newPlayer(1).cards.mode, 'solo');
});

test('수호: keeps its teammate target, the teammate applies it (even shielded), and it saves one destroy', () => {
  const A = armed(1, 1), T = armed(16, 2);
  assert.equal(playCard(A, give(A, 'guard'), null).ok, false); // needs a target
  const play = playCard(A, give(A, 'guard'), 'p2');
  assert.ok(play.ok);
  assert.equal(play.event.data.target, 'p2');
  assert.equal(A.stats.attacks, 0); // not an attack
  playCard(T, give(T, 'shield'), null);
  const ev = deliver(play, 'p1', 'c1#g');
  const r = applyCard(T, ev, 'p2');
  assert.equal(r.status, 'applied');
  assert.equal(r.reply, null);
  assert.equal(T.cards.guard, 1);
  assert.equal(applyCard(T, ev, 'p2').status, 'dup');
  assert.equal(T.cards.guard, 1);
  // a destroy roll keeps the weapon at its level and uses the guard up
  assert.ok(battleOdds(T).destroy > 0);
  const e = enhance(T, () => 0.99999);
  assert.equal(e.result, 'guard');
  assert.equal(T.inv.length, 1);
  assert.equal(T.inv[0].lv, 16);
  assert.equal(T.stats.destroys, 0);
  assert.equal(T.cards.guard, 0);
  assert.equal(e.events[0].type, 'guard');
  // without a guard the same roll destroys
  assert.equal(enhance(T, () => 0.99999).result, 'destroy');
});

test('수호 waits for an attempt that can destroy; success / down rolls keep it', () => {
  const P = armed(0, 2);
  P.cards.guard = 1;
  enhance(P, () => 0.5); // +0: no destroy chance
  assert.equal(P.cards.guard, 1);
  P.inv[0].lv = 16;
  enhance(P, () => 0); // success roll: guard not needed, kept
  assert.equal(P.cards.guard, 1);
  assert.equal(enhance(P, () => 0.99999).result, 'guard');
  assert.equal(P.cards.guard, 0);
});

// ---- targets
test('attack cards target only the other team; 수호 and gifts only teammates; solo: anyone else', () => {
  const players = [
    { id: 'p1', team: 1, online: true }, { id: 'p2', team: 1, online: true },
    { id: 'p3', team: 2, online: true }, { id: 'p4', team: 2, online: false },
  ];
  const me = players[0];
  assert.deepEqual(plTargetIds(players, 'p1', 'team', 'attack'), ['p3']);
  assert.deepEqual(plTargetIds(players, 'p1', 'team', 'ally'), ['p2']);
  assert.deepEqual(plTargetIds(players, 'p1', 'team', 'gift'), ['p2']);
  assert.deepEqual(plTargetIds(players, 'p1', 'solo', 'attack'), ['p2', 'p3']);
  assert.deepEqual(plTargetIds(players, 'p1', 'solo', 'ally'), []);
  assert.equal(plCanTarget(me, players[1], 'team', 'attack'), false);
  assert.equal(plCanTarget(me, players[2], 'team', 'attack'), true);
  assert.equal(plCanTarget(me, me, 'team', 'ally'), false);
});

test('an attack card from a teammate is ignored by the receiver', () => {
  const A = armed(1, 1), T = armed(10, 2);
  const play = playCard(A, give(A, 'curse'), 'p2');
  const r = applyCard(T, deliver(play), 'p2', () => true /* sender is my teammate */);
  assert.equal(r.status, 'ignored');
  assert.equal(T.cards.curse, 0);
  assert.equal(applyCard(T, deliver(play), 'p2', () => false).status, 'applied');
});

test('feed line for a gift', () => {
  const who = (id) => ({ p1: '철수', p2: '영희' })[id];
  const l = plCardLine('gift', { to: 'p2', amount: 1500 }, 'p1', who);
  assert.match(l.text, /철수 → 영희 .*1,?500G/);
});

// ---- room: team start rules and settings reach computeResults
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 1500) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await sleep(5); }
  assert.fail('condition not met in time: ' + fn.toString());
}
let open = [];
afterEach(() => { for (const r of open) r.leave(); open = []; });
let shift = 0;
afterEach(() => { shift = 0; });
const opts = (tabId, extra = {}) => ({ tabId, now: () => Date.now() + shift, joinTimeoutMs: 1500, helloRetryMs: 60, probeMs: 80, lobbyGraceMs: 2000,
  endGraceMs: 30, tickMs: 10, beatMs: 30, heardMs: 200, resyncMs: 30, ...extra });

test('room: team start needs every team filled; computeResults gets the settings; no team change mid-round', async () => {
  const bus = createMemoryBus();
  let seen = null;
  const computeResults = (snaps, players, settings) => { seen = settings; return { mode: settings.mode, n: players.length }; };
  const a = await createRoom(bus.transport(), 'A', opts('tA', { computeResults })); open.push(a);
  const b = await joinRoom(bus.transport(), a.code, 'B', opts('tB', { computeResults })); open.push(b);
  const c = await joinRoom(bus.transport(), a.code, 'C', opts('tC', { computeResults })); open.push(c);
  await until(() => a.players.length === 3);
  assert.equal(a.setSettings({ mode: 'team' }).ok, true);
  await until(() => c.settings.mode === 'team' && c.players.every((p) => p.team >= 1));
  b.setReady(true); c.setReady(true);
  a.setTeam(1); b.setTeam(1); c.setTeam(1);
  await until(() => a.players.every((p) => p.team === 1 && (p.isHost || p.ready)));
  const r = a.start();
  assert.equal(r.ok, false);
  assert.match(r.error, /팀/);
  c.setTeam(2);
  await until(() => a.players.find((p) => p.nickname === 'C').team === 2);
  assert.equal(a.start().ok, true);
  await until(() => b.round && c.round);
  assert.deepEqual(a.round.mode, 'team');
  c.setTeam(1); // ignored during a round
  await sleep(60);
  assert.equal(a.players.find((p) => p.nickname === 'C').team, 2);
  assert.equal(c.setTeam(1).ok, false);
  const ends = [];
  c.on('end', (e) => ends.push(e));
  shift = 8 * 60000; // past endAt
  await until(() => ends.length > 0);
  assert.deepEqual(seen, { mode: 'team', minutes: 5, teams: 2 });
  assert.deepEqual(ends[0].results, { mode: 'team', n: 3 });
});
