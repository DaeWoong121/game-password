// Bot simulation: the balance instrument for the battle economy (src/balance.js).
//   node sim/bots.mjs            -> prints the three spec §5.7 metrics, exit 1 if any target misses
//   node sim/bots.mjs --games N  -> N seeds per scenario (default 1000)
// Bots: 잘함 (skilled: 18 clicks/s, rational choices every 0.25 s) and
//       대충 (casual: ~4 clicks/s, random choices every 1-2.5 s).
// Scenarios (5-minute rounds): 4-player FFA (2 skilled + 2 casual) and 1v1 skilled vs casual.
// Cards (src/cards.js): every bot gets the same 45 s deal. 잘함 plays them sensibly (shield while
// leading, blessing right before a risky enhance, curse / hammer / confusion on the leader,
// theft on the richest unshielded player); 대충 plays a random card on a random player now and then.
// Card events are delivered at once through the same applyCard / applyPay as the game.
import { newPlayer, tickPlayer, clickPlayer, enhance, pull, buyTickets, sell, equip, buyAuto,
  weaponScore, rankPlayers } from '../src/battle.js';
import { CARDS, playCard, applyCard, applyPay, cdShielded } from '../src/cards.js';
import { enhanceCost, autoCost, enhanceOdds, MAX_LV } from '../src/balance.js';
import { ticketCost } from '../src/gacha.js';
import { itemPower, equippedItem, strongestItem } from '../src/logic.js';
import { makeRng } from '../src/rng.js';

export const TARGETS = {
  leaderAt2: { max: 0.55 },     // 2-minute leader ends 1st
  skilledWin: { min: 0.65, max: 0.85 }, // skilled beats casual 1v1
  avgBest: { min: 15, max: 22 }, // average best enhance level in a 5-minute round
};
const STEP = 100; // ms

function mixSeed(seed, i, salt) {
  let h = (seed * 0x9E3779B1 + i * 0x85EBCA77 + salt * 0xC2B2AE3D) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7FEB352D) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

function makeBot(kind, seed, i) {
  const skilled = kind === 'skilled';
  return {
    kind, id: i, P: newPlayer(mixSeed(seed, i, 1)), rng: makeRng(mixSeed(seed, i, 2)), brain: makeRng(mixSeed(seed, i, 3)),
    cps: skilled ? 18 : 4, clickAcc: 0, nextAct: 0,
  };
}

function sellJunk(P, keep) {
  // keep the equipped weapon and the `keep` strongest spares
  const spares = P.inv.filter((it) => it.uid !== P.equip).sort((a, b) => itemPower(b) - itemPower(a));
  for (const it of spares.slice(keep)) sell(P, it.uid);
}

// Card play. One card per decision at most; returns nothing. CARD_STATS counts what happened.
const CARD_STATS = { played: 0, blocked: 0, stolen: 0 };
let evSeq = 0;
function send(b, play, bots) {
  CARD_STATS.played++;
  const d = play.event.data;
  if (d.target == null) return;
  const T = bots[d.target];
  const r = applyCard(T.P, { id: 'e' + evSeq++, from: b.id, type: 'card', data: d }, T.id);
  if (r.status === 'blocked') CARD_STATS.blocked++;
  if (r.reply && r.reply.type === 'pay') {
    CARD_STATS.stolen += r.reply.data.amount;
    applyPay(b.P, { id: 'e' + evSeq++, from: T.id, type: 'pay', data: r.reply.data }, b.id);
  }
}
function cardsSkilled(b, bots) {
  const P = b.P, hand = P.cards.hand;
  if (!hand.length) return;
  const others = bots.filter((o) => o !== b);
  const open = others.filter((o) => !cdShielded(o.P));
  const leader = (list) => list.reduce((a, o) => (!a || weaponScore(o.P) > weaponScore(a.P) ? o : a), null);
  const me = weaponScore(P), leading = others.every((o) => weaponScore(o.P) < me);
  const it = equippedItem(P);
  for (let i = 0; i < hand.length; i++) {
    const c = hand[i].card;
    let target = null;
    if (c === 'shield') { if (!leading || cdShielded(P)) continue; }
    else if (c === 'bless') { if (!it || it.lv < 8 || P.cards.bless > 0 || P.gold < enhanceCost(it.lv)) continue; }
    else if (c === 'thief') {
      const rich = open.reduce((a, o) => (!a || o.P.gold > a.P.gold ? o : a), null);
      if (!rich || rich.P.gold < 2000) continue;
      target = rich.id;
    } else {
      const l = leader(open);
      if (!l || weaponScore(l.P) < me * 0.5) continue; // not worth it on someone far behind
      target = l.id;
    }
    const play = playCard(P, i, target);
    if (play.ok) send(b, play, bots);
    return;
  }
}
function cardsCasual(b, bots) {
  const P = b.P, hand = P.cards.hand;
  if (!hand.length || b.brain() > 0.35) return;
  const i = Math.floor(b.brain() * hand.length);
  const others = bots.filter((o) => o !== b);
  const t = CARDS[hand[i].card].kind === 'attack' ? others[Math.floor(b.brain() * others.length)].id : null;
  const play = playCard(P, i, t);
  if (play.ok) send(b, play, bots);
}

function actSkilled(b, ctx) {
  const P = b.P;
  cardsSkilled(b, ctx.others);
  if (P.tickets > 0) pull(P, P.tickets >= 10 ? 10 : 1, b.rng);
  const best = strongestItem(P);
  if (best && best.uid !== P.equip) equip(P, best.uid);
  if (P.inv.length >= 6) sellJunk(P, 3);
  const it = equippedItem(P);
  const lv = it ? it.lv : 0;
  const ec = enhanceCost(lv);
  // last seconds: the leader stops risking a destroy
  const leading = ctx.others.every((o) => o.P !== P ? weaponScore(o.P) < weaponScore(P) : true);
  const safeOnly = ctx.remaining < 15000 && leading;
  if (!it || ticketCost(P, 1) < 0.35 * ec) buyTickets(P, 1);
  if (autoCost(P.autoLv) < 0.25 * ec) buyAuto(P);
  if (it && lv < MAX_LV && (!safeOnly || enhanceOdds(lv).destroy === 0)) {
    enhance(P, b.rng); // one attempt per decision: at most 4 a second
  }
}

function actCasual(b, bots) {
  const P = b.P;
  cardsCasual(b, bots);
  const r = b.brain();
  if (P.tickets > 0 && b.brain() < 0.7) pull(P, 1, b.rng);
  if (r < 0.6) enhance(P, b.rng);
  else if (r < 0.72) buyTickets(P, 1);
  else if (r < 0.82) buyAuto(P);
  else if (r < 0.9) { const best = strongestItem(P); if (best) equip(P, best.uid); }
  else if (r < 0.93 && P.inv.length) equip(P, P.inv[Math.floor(b.brain() * P.inv.length)].uid);
}

// One round. Returns per bot { kind, score, rank, rankAt2, bestLv }.
export function runRound(kinds, seed, durMs = 300000, probeMs = 120000) {
  const bots = kinds.map((k, i) => makeBot(k, seed, i));
  let at2 = null;
  for (let t = 0; t < durMs; t += STEP) {
    for (const b of bots) {
      const P = b.P;
      b.clickAcc += b.cps * STEP / 1000 * (b.kind === 'casual' ? 0.5 + b.brain() : 1);
      while (b.clickAcc >= 1) { b.clickAcc -= 1; clickPlayer(P, b.rng); }
      tickPlayer(P, STEP, b.rng);
      if (P.time >= b.nextAct) {
        if (b.kind === 'skilled') { actSkilled(b, { remaining: durMs - P.time, others: bots }); b.nextAct += 250; }
        else { actCasual(b, bots); b.nextAct += 1000 + 1500 * b.brain(); }
      }
    }
    if (at2 === null && t + STEP >= probeMs) at2 = rankPlayers(bots.map((b) => ({ id: b.id, ...snap(b.P) })));
  }
  const fin = rankPlayers(bots.map((b) => ({ id: b.id, ...snap(b.P) })));
  return bots.map((b) => ({
    kind: b.kind, score: weaponScore(b.P), bestLv: b.P.bestLv,
    rank: fin.find((x) => x.id === b.id).rank, rankAt2: at2.find((x) => x.id === b.id).rank,
    enhances: b.P.stats.enhances, destroys: b.P.stats.destroys, pulls: b.P.stats.pulls, stage: b.P.stage, autoLv: b.P.autoLv,
    finalLv: equippedItem(b.P) ? equippedItem(b.P).lv : 0,
  }));
}
function snap(P) {
  const it = equippedItem(P);
  return { score: weaponScore(P), weapon: it ? { id: it.id, lv: it.lv } : null, lvReachedAt: it ? it.at : P.bareAt };
}

export function measure(games = 1000) {
  let leaderGames = 0, leaderWins = 0, bestSum = 0, bestN = 0;
  const byKind = { skilled: [0, 0], casual: [0, 0] }, extra = { enhances: 0, destroys: 0, pulls: 0, stage: 0, autoLv: 0, finalLv: 0 };
  for (let s = 1; s <= games; s++) {
    const res = runRound(['skilled', 'casual', 'skilled', 'casual'], s);
    const leaders = res.filter((r) => r.rankAt2 === 1);
    if (leaders.length === 1) { leaderGames++; if (leaders[0].rank === 1) leaderWins++; }
    else { leaderGames++; leaderWins += leaders.filter((r) => r.rank === 1).length / leaders.length; }
    for (const r of res) {
      bestSum += r.bestLv; bestN++; byKind[r.kind][0] += r.bestLv; byKind[r.kind][1]++;
      for (const k in extra) extra[k] += r[k];
    }
  }
  let win = 0;
  for (let s = 1; s <= games; s++) {
    const [a, c] = runRound(['skilled', 'casual'], 100000 + s);
    win += a.rank < c.rank ? 1 : a.rank === c.rank ? 0.5 : 0;
  }
  for (const k in extra) extra[k] /= bestN;
  extra.cards = { ...CARD_STATS };
  return {
    leaderAt2: leaderWins / leaderGames, skilledWin: win / games, avgBest: bestSum / bestN,
    bestSkilled: byKind.skilled[0] / byKind.skilled[1], bestCasual: byKind.casual[0] / byKind.casual[1], extra,
  };
}

function inRange(v, t) { return (t.min == null || v >= t.min) && (t.max == null || v <= t.max); }

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const gi = process.argv.indexOf('--games');
  const games = gi > 0 ? Number(process.argv[gi + 1]) : 1000;
  const t0 = Date.now();
  const m = measure(games);
  const rows = [
    ['2분 1위가 최종 1위 (4인, ≤55%)', m.leaderAt2, TARGETS.leaderAt2, (v) => (v * 100).toFixed(1) + '%'],
    ['잘함 vs 대충 1:1 승률 (65~85%)', m.skilledWin, TARGETS.skilledWin, (v) => (v * 100).toFixed(1) + '%'],
    ['평균 최고 강화 (5분, +15~+22)', m.avgBest, TARGETS.avgBest, (v) => '+' + v.toFixed(2)],
  ];
  let fail = false;
  for (const [name, v, t, f] of rows) { const ok = inRange(v, t); fail ||= !ok; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${f(v)}`); }
  console.log(`      (최고 강화: 잘함 +${m.bestSkilled.toFixed(2)}, 대충 +${m.bestCasual.toFixed(2)}; 1인 평균 강화 시도 ${m.extra.enhances.toFixed(0)}, 파괴 ${m.extra.destroys.toFixed(1)}, 뽑기 ${m.extra.pulls.toFixed(1)}, 스테이지 ${m.extra.stage.toFixed(1)}, 자동 Lv ${m.extra.autoLv.toFixed(1)}, 종료 시 강화 +${m.extra.finalLv.toFixed(1)})`);
  const cs = m.extra.cards;
  console.log(`      (카드: 사용 ${cs.played}장, 방패에 막힘 ${cs.blocked}장, 도둑 총 ${cs.stolen}G — 두 시나리오 합계)`);
  console.log(`      ${games} seeds per scenario, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  process.exit(fail ? 1 : 0);
}
