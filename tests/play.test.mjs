import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRng } from '../src/rng.js';
import { newPlayer, pull, enhance, clickPlayer, rankPlayers } from '../src/battle.js';
import { BARE_ATK } from '../src/balance.js';
import { plPlayerSeed, plAdvance, plSnapshot, plComputeResults, plHighlights, plShareable, plFeedLine,
  plSaveKey, plPack, plUnpack, plClickGate, PL_CLICK_MAX, plClock } from '../src/play.js';

test('rng state resumes the same sequence', () => {
  const a = makeRng(42);
  for (let i = 0; i < 17; i++) a();
  const b = makeRng(0);
  b.state = a.state;
  const xs = Array.from({ length: 20 }, () => a());
  const ys = Array.from({ length: 20 }, () => b());
  assert.deepEqual(ys, xs);
  assert.equal(makeRng(5)(), makeRng(5)()); // plain use unchanged
});

test('player seeds differ per player and are stable', () => {
  const s = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((id) => plPlayerSeed(123456, 'p' + id)));
  assert.equal(s.size, 8);
  assert.notEqual(plPlayerSeed(1, 'p1'), plPlayerSeed(1, 'p2'));
  assert.equal(plPlayerSeed(9, 3), plPlayerSeed(9, 3));
  assert.notEqual(plPlayerSeed(9, 3), plPlayerSeed(10, 3));
});

test('plAdvance jumps to the true elapsed time after a long gap', () => {
  const P = newPlayer(1), rng = makeRng(1);
  plAdvance(P, rng, 5000);
  assert.equal(P.time, 5000);
  plAdvance(P, rng, 200000); // > 60 s cap
  assert.equal(P.time, 200000);
  assert.deepEqual(plAdvance(P, rng, 100), []); // never back
  assert.equal(P.time, 200000);
});

test('results rank snapshots; a player without a snapshot is bare-handed and last on ties', () => {
  const rng = makeRng(3);
  const P1 = newPlayer(3);
  pull(P1, 1, rng);
  for (let i = 0; i < 40; i++) clickPlayer(P1, rng);
  enhance(P1, rng);
  const s1 = plSnapshot(P1);
  const res = plComputeResults({ 1: s1 }, [{ id: 1, nickname: 'a' }, { id: 2, nickname: 'b' }]);
  assert.equal(res.length, 2);
  assert.equal(res[0].nickname, 'a');
  assert.equal(res[0].rank, 1);
  assert.equal(res[1].score, BARE_ATK);
  assert.equal(res[0].enhances, 1);
  assert.ok(JSON.stringify(res).length > 0 && !JSON.stringify(res).includes('null,"lv'));
  // same order as rankPlayers on the snapshots
  const r2 = rankPlayers([{ id: 1, ...s1 }]);
  assert.equal(r2[0].id, 1);
});

test('highlights pick the best player per stat', () => {
  const h = plHighlights([
    { nickname: 'a', bestLv: 7, destroys: 0, pulls: 3, attacks: 4 },
    { nickname: 'b', bestLv: 9, destroys: 2, pulls: 1, attacks: 1 },
  ]);
  assert.deepEqual(h.map((x) => [x.label, x.nickname]), [['최고 강화', 'b'], ['최다 파괴', 'b'], ['최다 방해', 'a']]);
});

test('feed lines and what is shared', () => {
  assert.equal(plShareable('enh', { lv: 4 }), false);
  assert.equal(plShareable('enh', { lv: 5 }), true);
  assert.equal(plShareable('pull', { id: 'rusty_sword' }), false);
  assert.equal(plShareable('pull', { id: 'silver_sword' }), true);
  assert.match(plFeedLine('철수', 'enh', { lv: 18 }).text, /철수 \+18 성공!/);
  assert.match(plFeedLine('영희', 'pull', { id: 'sky_blade' }).text, /영희 레전드 천공의 검 뽑음!/);
  assert.match(plFeedLine('민수', 'destroy', { id: 'iron_sword', lv: 7 }).text, /민수 \+7 철검 파괴/);
  const s = plFeedLine('', 'autosell', { items: [{ id: 'rusty_sword', lv: 0, gold: 4 }, { id: 'old_dagger', lv: 0, gold: 4 }] }).text;
  assert.match(s, /보관함이 가득 차서 녹슨 검 외 1개 자동 판매/);
});

test('save pack / unpack keeps P and the rng state', () => {
  const rng = makeRng(77), P = newPlayer(77);
  pull(P, 1, rng);
  const back = plUnpack(plPack(P, rng, 5));
  assert.deepEqual(back.P, JSON.parse(JSON.stringify(P)));
  assert.equal(back.rng, rng.state);
  assert.equal(plUnpack('nope'), null);
  assert.equal(plSaveKey('ABCD', '철수', -1), 'battle.p:ABCD:철수:4294967295');
});

test('click gate allows 18 per second', () => {
  const t = [];
  let ok = 0;
  for (let i = 0; i < 40; i++) if (plClickGate(t, 1000 + i * 10)) ok++;
  assert.equal(ok, PL_CLICK_MAX);
  assert.equal(plClickGate(t, 2000), true); // the window slid past the first click
  assert.equal(plClock(61000), '1:01');
  assert.equal(plClock(0), '0:00');
  assert.equal(plClock(500), '0:01');
});
