// Round-session helpers shared by the screens (pure, node-testable): per-player seeds, time
// advance, snapshots, the host's results, highlights, feed lines, refresh saves, click gate.
// Top-level names are pl*/PL_* (bundling rule R3).
import { BARE_ATK, RARITIES, RARITY_RANK, weaponById } from './balance.js';
import { tickPlayer, snapshot, rankPlayers, rankTeams } from './battle.js';
import { CARDS, cdDeal, cdShielded, cdState } from './cards.js';
import { formatNum } from './format.js';

// Each player's rng seed comes from the room seed and the player's id (nobody can predict
// another player's pulls from their own).
// playerId is the room's id ('p1', 'p2', ...), hashed as a string (FNV-1a).
export function plPlayerSeed(roomSeed, playerId) {
  let f = 0x811C9DC5;
  for (const ch of String(playerId)) f = Math.imul(f ^ ch.codePointAt(0), 0x01000193);
  let h = (roomSeed >>> 0) ^ Math.imul(f >>> 0, 0x9E3779B1);
  h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B);
  h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35);
  return (h ^ (h >>> 16)) >>> 0;
}

// Advance P to `elapsed` ms of round time. tickPlayer credits at most 60 s of auto attacks
// for one gap; after a longer gap (a refresh, a sleeping tab) P.time still jumps to the truth.
export function plAdvance(P, rng, elapsed) {
  const dt = elapsed - P.time;
  if (!(dt > 0)) return [];
  const events = tickPlayer(P, dt, rng);
  if (P.time < elapsed) { P.time = elapsed; events.push(...cdDeal(P)); }
  return events;
}

// What the room sees of P: battle.snapshot plus the numbers the result highlights need.
export function plSnapshot(P) {
  cdState(P);
  return { ...snapshot(P), bestLv: P.bestLv, destroys: P.stats.destroys, enhances: P.stats.enhances,
    pulls: P.stats.pulls, kills: P.stats.kills, attacks: P.stats.attacks || 0, shield: cdShielded(P),
    cardsPlayed: P.cards.played || 0, gifts: P.cards.gifts || 0, gifted: P.cards.gifted || 0 };
}

// ---- teams (spec §5.1): team n (1-based) -> name / color, shown in the lobby, cards and results
export const PL_TEAMS = [
  { name: '레드팀', short: '레드', color: '#ff6a5a' },
  { name: '블루팀', short: '블루', color: '#5aa8ff' },
  { name: '그린팀', short: '그린', color: '#6ee07a' },
  { name: '옐로팀', short: '옐로', color: '#ffd23a' },
];
export function plTeam(n) { return PL_TEAMS[(n || 1) - 1] || PL_TEAMS[0]; }
// Team counts the host can pick for a headcount: 2 always, 3/4 once every team can have 2 players.
export function plTeamChoices(headcount) { return [2, 3, 4].filter((t) => t === 2 || headcount >= 2 * t); }

// Can `me` aim at `target`? kind: 'attack' (attack cards), 'ally' (수호) or 'gift' (gold).
// Only online players other than me; solo: attacks on anyone, no ally / gift; team: attacks only
// on the other teams, ally / gift only on my team.
export function plCanTarget(me, target, mode, kind) {
  if (!me || !target || target.id === me.id || !target.online) return false;
  if (mode !== 'team') return kind === 'attack';
  const same = target.team === me.team;
  return kind === 'attack' ? !same : same;
}
export function plTargetIds(players, myId, mode, kind) {
  const me = (players || []).find((p) => p.id === myId);
  return (players || []).filter((p) => plCanTarget(me, p, mode, kind)).map((p) => p.id);
}

const PL_NEVER = 1e15; // lvReachedAt of a player without a snapshot (JSON has no Infinity)
// The host's judgement at endAt: every round member (offline ones by their last snapshot),
// ranked by battle.rankPlayers. @returns {{id, nickname, team, rank, score, weapon, gold, bestLv, destroys, enhances, pulls,
// attacks, cardsPlayed, gifts, gifted}[]}
// Team mode (settings.mode 'team'): {mode:'team', teams:[{team, rank, score, bestId, members}], players}
// teams ranked by battle.rankTeams (the team's best weapon); players team by team (team rank
// order), best first inside a team, each with teamRank and their own overall rank.
export function plComputeResults(snapshots, players, settings) {
  const list = (players || []).map((p) => {
    const s = (snapshots && snapshots[p.id]) || null;
    return {
      id: p.id, nickname: p.nickname,
      score: s && Number.isFinite(s.score) ? s.score : BARE_ATK,
      weapon: s && s.weapon ? { id: s.weapon.id, lv: s.weapon.lv } : null,
      lvReachedAt: s && Number.isFinite(s.lvReachedAt) ? s.lvReachedAt : PL_NEVER,
      gold: s ? s.gold || 0 : 0, bestLv: s ? s.bestLv || 0 : 0, destroys: s ? s.destroys || 0 : 0,
      enhances: s ? s.enhances || 0 : 0, pulls: s ? s.pulls || 0 : 0, attacks: s ? s.attacks || 0 : 0,
      team: p.team ?? null, cardsPlayed: s ? s.cardsPlayed || 0 : 0, gifts: s ? s.gifts || 0 : 0, gifted: s ? s.gifted || 0 : 0,
    };
  });
  const byId = new Map(list.map((x) => [x.id, x]));
  const ranked = rankPlayers(list).map(({ id, rank }) => {
    const { lvReachedAt, ...rest } = byId.get(id);
    return { ...rest, rank };
  });
  if (!settings || settings.mode !== 'team') return ranked;
  const teamNos = [...new Set(list.map((x) => x.team))].filter((t) => t != null).sort((a, b) => a - b);
  const teams = rankTeams(teamNos.map((t) => ({ id: t, players: list.filter((x) => x.team === t) }))).map((t) => ({
    team: t.id, rank: t.rank, score: t.best ? t.best.score : BARE_ATK, bestId: t.best ? t.best.id : null,
    members: ranked.filter((r) => r.team === t.id).map((r) => r.id),
  }));
  const out = [];
  for (const t of teams) for (const r of ranked) if (r.team === t.team) out.push({ ...r, teamRank: t.rank });
  return { mode: 'team', teams, players: out };
}
// The player list of a results value (solo: the array itself, team: .players).
export function plResultPlayers(results) {
  if (Array.isArray(results)) return results;
  return results && Array.isArray(results.players) ? results.players : [];
}

// Result highlights (spec §5.4): 최고 강화 / 최다 파괴 / 최다 방해 (attack cards played).
export function plHighlights(results) {
  const best = (key) => {
    let top = null;
    for (const r of results || []) if (r[key] > 0 && (!top || r[key] > top[key])) top = r;
    return top;
  };
  const out = [];
  const lv = best('bestLv');
  if (lv) out.push({ label: '최고 강화', nickname: lv.nickname, value: `+${lv.bestLv}` });
  const ds = best('destroys');
  if (ds) out.push({ label: '최다 파괴', nickname: ds.nickname, value: `${ds.destroys}번` });
  const at = best('attacks');
  if (at) out.push({ label: '최다 방해', nickname: at.nickname, value: `${at.attacks}번` });
  return out;
}

// Name of a weapon with its rarity ("레어 은빛 검").
export function plWeaponName(id) {
  const w = weaponById(id);
  return w ? w.name : '맨손';
}
export function plRarityOf(id) {
  const w = weaponById(id);
  return RARITIES[w ? RARITY_RANK[w.rarity] : 0];
}

// Events worth telling the room (sent with room.sendEvent). One pull action is one event.
export const PL_SHARE_ENH_LV = 5; // successes from +5 up
export function plShareable(type, data) {
  if (type === 'enh') return data.lv >= PL_SHARE_ENH_LV;
  if (type === 'destroy') return true;
  if (type === 'pull') return RARITY_RANK[weaponById(data.id) ? weaponById(data.id).rarity : 'common'] >= RARITY_RANK.rare;
  return false;
}

// ---- feed carried in snapshots (no separate realtime messages; Supabase counts every delivery)
// A sender keeps a small log {items:[{seq, type, data}], pub}; snapshot.feed = its items. seq is
// the room time of the item (strictly increasing, also across a refresh), pub the highest seq that
// went out in a sent snapshot. Several enhance successes between two sent snapshots collapse into
// the highest +lv; destroys and rare pulls are always kept. Receivers show each seq once per sender.
export const PL_FEED_MAX = 5;
export function plFeedLog() { return { items: [], pub: -Infinity, last: -Infinity }; }
/** Add my shareable event (returns false if not shareable). roomNow = room.hostNow(). */
export function plFeedAdd(log, type, data, roomNow) {
  if (!plShareable(type, data)) return false;
  const seq = Math.max(Math.floor(roomNow), log.last + 1);
  log.last = seq;
  const tail = log.items[log.items.length - 1];
  if (type === 'enh' && tail && tail.type === 'enh' && tail.seq > log.pub) { // unsent: coalesce
    log.items[log.items.length - 1] = { seq, type, data: data.lv >= tail.data.lv ? { ...data } : { ...tail.data } };
    return true;
  }
  log.items.push({ seq, type, data: { ...data } });
  if (log.items.length > PL_FEED_MAX) log.items.splice(0, log.items.length - PL_FEED_MAX);
  return true;
}
/** A snapshot carrying `feed` went out: its items count as published. */
export function plFeedSent(log, feed) {
  for (const it of feed || []) if (it.seq > log.pub) log.pub = it.seq;
}
/** Receiver: items of `feed` newer than seen[from] (seen starts at `since`: my round start / rejoin
 * time, so an old log is not replayed), in seq order; updates seen. */
export function plFeedNew(seen, from, feed, since) {
  if (!Array.isArray(feed)) return [];
  const last = seen.has(from) ? seen.get(from) : since;
  const out = feed.filter((it) => it && Number.isFinite(it.seq) && it.seq > last).sort((x, y) => x.seq - y.seq);
  if (out.length) seen.set(from, out[out.length - 1].seq);
  else if (!seen.has(from)) seen.set(from, last);
  return out;
}

// Feed line for an event of player `nick`: {text, color} or null.
//   enh {lv}  destroy {id, lv}  pull {id, n}  autosell {items:[{id,lv,gold}]}
export function plFeedLine(nick, type, data) {
  if (type === 'enh') return { text: `${nick} +${data.lv} 성공!`, color: data.lv >= 15 ? '#ffe84a' : '#7cf08a' };
  if (type === 'destroy') return { text: `${nick} +${data.lv} ${plWeaponName(data.id)} 파괴…`, color: '#ff6a5a' };
  if (type === 'pull') {
    const r = plRarityOf(data.id);
    return { text: `${nick} ${r.name} ${plWeaponName(data.id)} 뽑음!`, color: r.color };
  }
  if (type === 'autosell') {
    const items = data.items || [];
    if (!items.length) return null;
    const gold = items.reduce((a, x) => a + x.gold, 0);
    const first = `${plWeaponName(items[0].id)}${items[0].lv ? ' +' + items[0].lv : ''}`;
    const more = items.length > 1 ? ` 외 ${items.length - 1}개` : '';
    return { text: `보관함이 가득 차서 ${first}${more} 자동 판매 (+${formatNum(gold)}G)`, color: '#c8b8a8' };
  }
  if (type === 'left') return { text: `${nick} 연결 끊김`, color: '#9c8d88' };
  if (type === 'back') return { text: `${nick} 다시 접속`, color: '#9c8d88' };
  return null;
}

// Feed line of a card event seen by anyone. who(id) -> nickname ('나' for me).
//   card {card, target}   pay {to, by, amount}   cardres {to, by, card, blocked}
export function plCardLine(type, data, fromId, who) {
  const d = data || {};
  if (type === 'card') {
    const c = CARDS[d.card];
    if (!c) return null;
    if (d.target == null) return { text: `${who(fromId)} ${c.name} 사용!`, color: c.color };
    return { text: `${who(fromId)} → ${who(d.target)} ${c.name}!`, color: c.color };
  }
  if (type === 'gift') return { text: `${who(fromId)} → ${who(d.to)} ${formatNum(d.amount || 0)}G 송금`, color: '#ffd23a' };
  if (type === 'pay') return { text: `${who(d.to)} 도둑: ${who(d.by)}에게서 ${formatNum(d.amount || 0)}G 훔침`, color: CARDS.thief.color };
  if (type === 'cardres' && d.blocked) {
    const c = CARDS[d.card];
    return { text: `${who(d.by)} 방패로 ${who(d.to)}의 ${c ? c.name : '카드'} 막음`, color: CARDS.shield.color };
  }
  return null;
}

// ---- refresh recovery: P and the rng state per room / nickname / round seed
export const PL_SAVE_PREFIX = 'battle.p:';
export const PL_SAVE_MAX_AGE = 2 * 3600 * 1000;
export function plSaveKey(code, nick, seed) { return `${PL_SAVE_PREFIX}${code}:${nick}:${seed >>> 0}`; }
export function plPack(P, rng, now) { return JSON.stringify({ v: 1, P, rng: rng.state >>> 0, at: now }); }
// @returns {{P, rng:number}|null}
export function plUnpack(raw) {
  try {
    const d = JSON.parse(raw);
    if (!d || d.v !== 1 || !d.P || !Array.isArray(d.P.inv) || !Number.isFinite(d.rng)) return null;
    return { P: d.P, rng: d.rng >>> 0, at: d.at || 0 };
  } catch { return null; }
}

// ---- anti-autoclicker (sword-forge's uiClickGate): at most PL_CLICK_MAX attacks (clicks and
// Space together) in any PL_CLICK_WINDOW_MS; refused clicks are not recorded.
export const PL_CLICK_MAX = 18, PL_CLICK_WINDOW_MS = 1000;
export function plClickGate(times, now, max = PL_CLICK_MAX, windowMs = PL_CLICK_WINDOW_MS) {
  if (!Number.isFinite(now)) return false;
  while (times.length && !(now - times[0] < windowMs)) times.shift();
  if (times.length >= max) return false;
  times.push(now);
  return true;
}

// "4:59" for ms left (rounded up to the second).
export function plClock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
