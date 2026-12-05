import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRoom, joinRoom, netMakeCode, netSnapMs, NET_CODE_ALPHABET, NET_SNAP_KEEPALIVE_MS } from '../src/net.js';
import { createMemoryBus, createBroadcastTransport } from '../src/net-fake.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 1500) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await sleep(5); }
  assert.fail('condition not met in time: ' + fn.toString());
}

let open = [];
afterEach(() => { for (const r of open) r.leave(); open = []; });
const keep = (r) => { open.push(r); return r; };

let shift = 0; // moves every test clock forward together
afterEach(() => { shift = 0; });
function mk(bus, tabId, extra = {}) {
  const skew = extra.skew || 0;
  return {
    transport: bus.transport(),
    opts: {
      tabId, now: () => Date.now() + shift + skew, joinTimeoutMs: 1500, helloRetryMs: 60,
      probeMs: 80, lobbyGraceMs: 2000, endGraceMs: 30, tickMs: 10,
      beatMs: 30, heardMs: 200, resyncMs: 30, ...extra.opts,
    },
  };
}
async function host(bus, nick = 'A', extra) {
  const c = mk(bus, 'tab' + nick, extra);
  return keep(await createRoom(c.transport, nick, c.opts));
}
async function guest(bus, code, nick, extra) {
  const c = mk(bus, (extra && extra.tabId) || 'tab' + nick, extra);
  return keep(await joinRoom(c.transport, code, nick, c.opts));
}

test('room code: 4 letters, no O/I/0/1', () => {
  assert.equal(NET_CODE_ALPHABET.length, 24);
  assert.ok(!/[OI01]/.test(NET_CODE_ALPHABET));
  for (let i = 0; i < 200; i++) assert.match(netMakeCode(), /^[A-HJ-NP-Z]{4}$/);
});

test('3 players join, ready, host starts with seed/startAt/endAt', async () => {
  const bus = createMemoryBus();
  const a = await host(bus, 'A');
  assert.match(a.code, /^[A-HJ-NP-Z]{4}$/);
  assert.equal(a.isHost, true);
  const b = await guest(bus, a.code, 'B');
  const c = await guest(bus, a.code, 'C');
  await until(() => a.players.length === 3 && b.players.length === 3 && c.players.length === 3);
  assert.deepEqual(c.players.map((p) => p.nickname), ['A', 'B', 'C']);
  assert.equal(b.hostId, a.me.id);
  assert.equal(b.isHost, false);
  assert.equal(c.players.filter((p) => p.isHost).length, 1);
  assert.notEqual(b.me.id, c.me.id);

  assert.equal(b.setSettings({ minutes: 3 }).ok, false); // host only
  assert.equal(a.setSettings({ minutes: 7 }).ok, true);
  await until(() => c.settings.minutes === 7);

  assert.equal(a.start().ok, false); // not everyone ready
  b.setReady(true); c.setReady(true);
  await until(() => a.players.every((p) => p.isHost || p.ready));

  const starts = [];
  b.on('start', (r) => starts.push(r));
  c.on('start', (r) => starts.push(r));
  const t0 = Date.now();
  assert.equal(a.start().ok, true);
  await until(() => starts.length === 2);
  const r = starts[0];
  assert.deepEqual(starts[1], r);
  assert.ok(Number.isInteger(r.seed));
  assert.ok(r.startAt - t0 >= 2900 && r.startAt - t0 <= 3100, 'starts after 3s countdown');
  assert.equal(r.endAt - r.startAt, 7 * 60000);
  assert.deepEqual(a.round, r);
});

test('snapshots are delivered and throttled to 2 per second (a throttled one trails)', async () => {
  const bus = createMemoryBus();
  let fake = 1000000;
  const now = () => fake;
  const a = await host(bus, 'A', { opts: { now } });
  const b = await guest(bus, a.code, 'B', { opts: { now } });
  const got = [];
  a.on('snapshot', (s) => got.push(s));
  assert.equal(b.sendSnapshot({ atk: 1 }), true);
  fake += 100; assert.equal(b.sendSnapshot({ atk: 2 }), false);
  fake += 300; assert.equal(b.sendSnapshot({ atk: 3 }), false);
  fake += 100; assert.equal(b.sendSnapshot({ atk: 4 }), true); // 500ms after the first
  fake += 499; assert.equal(b.sendSnapshot({ atk: 5 }), false);
  assert.equal(b.snapshots[b.me.id].atk, 5); // own latest is kept locally
  await until(() => got.length === 3); // atk 5 goes out as the trailing send when the window ends
  await sleep(30);
  assert.deepEqual(got.map((g) => g.data.atk), [1, 4, 5]);
  assert.equal(got[0].from, b.me.id);
  assert.equal(bus.log.filter((m) => m.type === 'snap').length, 3);
  assert.equal(a.snapshots[b.me.id].atk, 5);
});

test('throttled snapshot then nothing more: the newest one still arrives (trailing send)', async () => {
  const bus = createMemoryBus();
  const a = await host(bus, 'A');
  const b = await guest(bus, a.code, 'B');
  const got = [];
  a.on('snapshot', (s) => got.push(s.data.w));
  assert.equal(b.sendSnapshot({ w: 'old' }), true);
  assert.equal(b.sendSnapshot({ w: 'mid' }), false);
  assert.equal(b.sendSnapshot({ w: 'new' }), false); // e.g. an enhance right before the tab is hidden
  await sleep(150);
  assert.deepEqual(got, ['old']); // still inside the 500 ms window
  await until(() => got.length === 2, 1500);
  await sleep(600);
  assert.deepEqual(got, ['old', 'new']); // one trailing send with the newest value, no more
  assert.equal(a.snapshots[b.me.id].w, 'new');
});

test('force sends at once, inside the throttle window', async () => {
  const bus = createMemoryBus();
  const a = await host(bus, 'A');
  const b = await guest(bus, a.code, 'B');
  const got = [];
  a.on('snapshot', (s) => got.push(s.data.w));
  b.sendSnapshot({ w: 1 });
  assert.equal(b.sendSnapshot({ w: 2 }, true), true);
  await until(() => got.length === 2, 300);
  assert.deepEqual(got, [1, 2]);
  await sleep(600);
  assert.deepEqual(got, [1, 2]); // no trailing duplicate
});

test('snapshot period scales with room size (Supabase 100 msg/s budget)', async () => {
  assert.deepEqual([2, 4, 5, 6, 7, 8].map(netSnapMs), [500, 500, 800, 800, 1200, 1200]);
  const bus = createMemoryBus();
  let fake = 1000000;
  const now = () => fake;
  const a = await host(bus, 'A', { opts: { now } });
  const others = [];
  for (const n of ['B', 'C', 'D', 'E']) others.push(await guest(bus, a.code, n, { opts: { now } }));
  await until(() => a.players.length === 5 && others.every((o) => o.players.length === 5));
  const b = others[0];
  assert.equal(b.sendSnapshot({ atk: 1 }), true);
  fake += 600; assert.equal(b.sendSnapshot({ atk: 2 }), false); // 5 players: 800 ms
  fake += 200; assert.equal(b.sendSnapshot({ atk: 3 }), true);
  for (const n of ['F', 'G']) others.push(await guest(bus, a.code, n, { opts: { now } }));
  await until(() => b.players.length === 7);
  fake += 1000; assert.equal(b.sendSnapshot({ atk: 4 }), false); // 7 players: 1200 ms
  fake += 200; assert.equal(b.sendSnapshot({ atk: 5 }), true);
});

test('an unchanged snapshot is not resent (except as a keepalive)', async () => {
  const bus = createMemoryBus();
  let fake = 1000000;
  const now = () => fake;
  const a = await host(bus, 'A', { opts: { now } });
  const b = await guest(bus, a.code, 'B', { opts: { now } });
  const count = () => bus.log.filter((m) => m.type === 'snap').length;
  assert.equal(b.sendSnapshot({ atk: 1 }), true);
  fake += 600; assert.equal(b.sendSnapshot({ atk: 1 }), false);
  fake += 600; assert.equal(b.sendSnapshot({ atk: 1 }, true), false); // even forced
  assert.equal(count(), 1);
  fake += 100; assert.equal(b.sendSnapshot({ atk: 2 }), true); // changed: goes out
  fake += 100; assert.equal(b.sendSnapshot({ atk: 2 }), false); // throttled; the trailing send...
  await sleep(600);
  assert.equal(count(), 2); // ...is skipped: nothing changed
  fake += 600; assert.equal(b.sendSnapshot({ atk: 2 }), false);
  assert.equal(count(), 2);
  fake += NET_SNAP_KEEPALIVE_MS; assert.equal(b.sendSnapshot({ atk: 2 }), true); // keepalive
  assert.equal(count(), 3);
  await until(() => a.snapshots[b.me.id].atk === 2);
});

test('a new feed item makes the snapshot new; snapSent fires only for snapshots that went out', async () => {
  const bus = createMemoryBus();
  let fake = 1000000;
  const now = () => fake;
  const a = await host(bus, 'A', { opts: { now } });
  const b = await guest(bus, a.code, 'B', { opts: { now } });
  const sent = [];
  b.on('snapSent', (d) => sent.push(d.feed.length));
  assert.equal(b.sendSnapshot({ atk: 1, feed: [] }), true);
  fake += 600; assert.equal(b.sendSnapshot({ atk: 1, feed: [] }), false); // unchanged: skipped
  fake += 600; assert.equal(b.sendSnapshot({ atk: 1, feed: [{ seq: 1, type: 'destroy', data: { lv: 9 } }] }), true);
  assert.deepEqual(sent, [0, 1]);
  await until(() => ((a.snapshots[b.me.id] || {}).feed || []).length === 1);
});

test('host skips its beat while state messages are going out', async () => {
  const bus = createMemoryBus();
  const a = await host(bus, 'A');
  await guest(bus, a.code, 'B');
  await sleep(100);
  const beats = () => bus.log.filter((m) => m.type === 'beat').length;
  const b0 = beats();
  const end = Date.now() + 250;
  let v = false;
  while (Date.now() < end) { a.setReady((v = !v)); await sleep(8); } // a state every ~10 ms
  assert.ok(beats() - b0 <= 1, 'beats while states flow: ' + (beats() - b0));
  const b1 = beats();
  await sleep(200);
  assert.ok(beats() - b1 >= 3, 'beats resume when idle');
});

test('all clock pings time out: the ping set is retried once on the next host beat', async () => {
  const bus = createMemoryBus();
  const a = await host(bus, 'A');
  bus.intercept = (m) => (m.type === 'pong' ? [] : [0]);
  const b = await guest(bus, a.code, 'B', { skew: -5000, opts: { pingTimeoutMs: 40 } });
  assert.equal(b.clockOffset, 0); // no sample
  bus.intercept = null;
  await until(() => Math.abs(b.clockOffset - 5000) < 30);
  const pings = () => bus.log.filter((m) => m.type === 'ping').length;
  const p0 = pings();
  await sleep(200);
  assert.equal(pings(), p0, 'retried only once');
});

test('transport status: reconnecting / connected surface as a connection event', async () => {
  const bus = createMemoryBus();
  const a = await host(bus, 'A');
  const c = mk(bus, 'tabB');
  const b = keep(await joinRoom(c.transport, a.code, 'B', c.opts));
  const seen = [];
  b.on('connection', (e) => seen.push(e.reconnecting));
  assert.equal(b.reconnecting, false);
  c.transport.status('reconnecting');
  assert.equal(b.reconnecting, true);
  c.transport.status('reconnecting'); // repeated status: one event
  c.transport.status('connected');
  assert.equal(b.reconnecting, false);
  assert.deepEqual(seen, [true, false]);
});

test('host leaves mid-round: earliest remaining joiner takes over, endAt kept, end judged once', async () => {
  const bus = createMemoryBus();
  const compute = (snaps, players) => players.map((p) => ({ id: p.id, atk: (snaps[p.id] || {}).atk || 0 }))
    .sort((x, y) => y.atk - x.atk);
  const opts = { computeResults: compute };
  const a = await host(bus, 'A', { opts });
  const b = await guest(bus, a.code, 'B', { skew: -4000, opts });
  const c = await guest(bus, a.code, 'C', { skew: 7000, opts });
  b.setReady(true); c.setReady(true);
  await until(() => a.players.every((p) => p.isHost || p.ready));
  a.setSettings({ minutes: 3 });
  a.start();
  await until(() => b.round && c.round);
  const { endAt, seed } = a.round;

  // B and C both agree on the room clock despite skewed local clocks
  assert.ok(Math.abs(b.hostNow() - a.hostNow()) < 50);
  assert.ok(Math.abs(c.hostNow() - a.hostNow()) < 50);

  const resent = [];
  bus.onSend = (m) => { if (m.type === 'state') resent.push(m.payload.state.round); };
  a.leave();
  await until(() => b.isHost && c.hostId === b.me.id);
  assert.equal(c.isHost, false);
  await sleep(20);
  for (const r of resent) assert.equal(r.endAt, endAt); // new host never sends another endAt
  assert.equal(b.round.endAt, endAt);
  assert.equal(b.round.seed, seed);
  assert.ok(Math.abs(b.hostNow() - c.hostNow()) < 50, 'room clock continues on the new host');
  assert.equal(b.players.find((p) => p.nickname === 'A').online, false);

  const ends = [];
  b.on('end', (e) => ends.push(['b', e])); c.on('end', (e) => ends.push(['c', e]));
  c.sendSnapshot({ atk: 50 }); b.sendSnapshot({ atk: 20 });
  await until(() => b.snapshots[c.me.id]);
  assert.equal(ends.length, 0);
  shift += endAt - b.hostNow() + 5; // jump every clock past endAt
  await until(() => ends.length === 2);
  await sleep(50);
  assert.equal(ends.length, 2);
  assert.deepEqual(ends[0][1].results, ends[1][1].results);
  assert.equal(ends[0][1].results[0].id, c.me.id);
  await until(() => b.round === null && c.round === null);
});

async function trio(bus, opts, optsA = {}) {
  const ca = mk(bus, 'tabA', { opts: { ...opts, ...optsA } });
  const a = keep(await createRoom(ca.transport, 'A', ca.opts));
  const b = await guest(bus, a.code, 'B', { opts });
  const c = await guest(bus, a.code, 'C', { opts });
  a.setSettings({ minutes: 3 });
  b.setReady(true); c.setReady(true);
  await until(() => a.players.every((p) => p.isHost || p.ready));
  assert.equal(a.start().ok, true);
  await until(() => b.round && c.round);
  return { a, b, c, ca };
}
const byAtk = (snaps, players) => players.map((p) => ({ id: p.id, atk: (snaps[p.id] || {}).atk || 0 }))
  .sort((x, y) => y.atk - x.atk || (x.id < y.id ? -1 : 1));

test('host presence blip: interim host commits, returning host reconverges and the round still ends', async () => {
  const bus = createMemoryBus();
  const { a, b, c, ca } = await trio(bus, { computeResults: byAtk });
  const { endAt, seed } = a.round;
  const aConn = a.me.connId;
  ca.transport.mute(); // A hears nothing and is not heard...
  bus.setPresenceFilter((m) => m.id !== aConn); // ...and drops out of presence
  await until(() => b.isHost && c.hostId === b.me.id);
  assert.equal(a.isHost, true, 'A still believes it is host');
  c.setReady(false); c.setReady(true); c.setReady(false); // interim host commits: its rev passes A's
  await until(() => b.players.find((p) => p.nickname === 'C').ready === false);
  await sleep(30);
  ca.transport.mute(false); bus.setPresenceFilter(null); // A is back with the same connection
  await until(() => !b.isHost && b.hostId === a.me.id && c.hostId === a.me.id);
  assert.equal(b.round.endAt, endAt); assert.equal(c.round.seed, seed);
  const ends = { a: [], b: [], c: [] };
  a.on('end', (e) => ends.a.push(e)); b.on('end', (e) => ends.b.push(e)); c.on('end', (e) => ends.c.push(e));
  shift += endAt - a.hostNow() + 5; // past endAt for everyone
  await until(() => ends.a.length && ends.b.length && ends.c.length && !a.round && !b.round && !c.round);
  await sleep(100);
  const last = (x) => x[x.length - 1];
  assert.deepEqual(last(ends.b), last(ends.a));
  assert.deepEqual(last(ends.c), last(ends.a));
  assert.deepEqual(b.results, a.results);
  assert.equal(ends.b.length, 1); assert.equal(ends.c.length, 1);
  assert.equal(c.players.find((p) => p.nickname === 'C').ready, false); // interim change kept
});

async function splitBrain(optsA) {
  const bus = createMemoryBus();
  const { a, b, c } = await trio(bus, { computeResults: byAtk }, optsA);
  const { endAt } = a.round;
  const aConn = a.me.connId; const bConn = b.me.connId;
  bus.intercept = (m, target) => (m.from === aConn && target.me.id === bConn ? [] : [0]); // A -> B lost
  bus.setPresenceFilter((m, viewer) => !(m.id === aConn && viewer.id === bConn)); // B cannot see A
  await until(() => b.isHost);
  assert.equal(a.isHost, true); assert.equal(c.hostId, a.me.id);
  a.sendSnapshot({ atk: 100 }); c.sendSnapshot({ atk: 50 }); b.sendSnapshot({ atk: 10 });
  await until(() => b.snapshots[c.me.id] && a.snapshots[b.me.id] && a.snapshots[c.me.id]);
  const ends = { a: [], b: [], c: [] };
  a.on('end', (e) => ends.a.push(e)); b.on('end', (e) => ends.b.push(e)); c.on('end', (e) => ends.c.push(e));
  shift += endAt - a.hostNow() + 5;
  await until(() => ends.a.length && ends.b.length && ends.c.length);
  await sleep(50);
  assert.equal(ends.b[0].results[0].id, c.me.id, 'B judged without A\'s snapshot');
  assert.equal(ends.a[0].results[0].id, a.me.id);
  bus.intercept = null; bus.setPresenceFilter(null); // partition heals
  await until(() => ends.b.length === 2);
  await sleep(100);
  const last = (x) => x[x.length - 1];
  assert.deepEqual(last(ends.b), last(ends.a)); // 'end' re-emitted with the corrected results
  assert.deepEqual(last(ends.c), last(ends.a));
  assert.equal(last(ends.c).results[0].id, a.me.id);
  assert.equal(ends.a.length, 1);
  assert.ok(!b.isHost && b.hostId === a.me.id);
}
test('split brain: two hosts both end the round; everyone converges on the senior host\'s results', () => splitBrain({}));
test('split brain, junior host ends first: the senior host keeps its own judgement', () => splitBrain({ endGraceMs: 250 }));

test('duplicate nickname: live connection rejects newcomer; refresh replaces and inherits', async () => {
  const bus = createMemoryBus();
  const a = await host(bus, 'A');
  const c1 = mk(bus, 'tabB');
  const b = keep(await joinRoom(c1.transport, a.code, 'B', c1.opts));
  a.setSettings({ mode: 'team', teams: 2 });
  await until(() => b.me.team != null);
  b.setTeam(2); b.setReady(true);
  await until(() => a.players[1].ready && a.players[1].team === 2);
  const bId = b.me.id;

  // another device (different tab id), same nickname, while B is live -> rejected
  const other = mk(bus, 'tabOther');
  await assert.rejects(joinRoom(other.transport, a.code, 'B', other.opts), { message: '이미 이 방에 같은 닉네임이 있어요' });

  // duplicated browser tab (same tab id), B still live -> probe answered -> rejected
  const dupTab = mk(bus, 'tabB');
  await assert.rejects(joinRoom(dupTab.transport, a.code, 'B', dupTab.opts), { message: '이미 이 방에 같은 닉네임이 있어요' });
  assert.equal(a.players.length, 2);

  // refresh: old page unloads (presence gone), same tab id comes back
  c1.transport.leave();
  const fresh = mk(bus, 'tabB');
  const b2 = keep(await joinRoom(fresh.transport, a.code, 'B', fresh.opts));
  assert.equal(b2.me.id, bId);
  assert.equal(b2.me.team, 2);
  assert.equal(b2.me.ready, true);
  assert.equal(a.players.length, 2);
  assert.notEqual(b2.me.connId, b.me.connId);
});

test('stale ghost with same tab id (presence not yet gone) is replaced after probe timeout', async () => {
  const bus = createMemoryBus();
  const a = await host(bus, 'A');
  const c1 = mk(bus, 'tabB');
  const b = keep(await joinRoom(c1.transport, a.code, 'B', c1.opts));
  c1.transport.mute(); // dead socket still listed in presence
  const fresh = mk(bus, 'tabB');
  const b2 = keep(await joinRoom(fresh.transport, a.code, 'B', fresh.opts));
  assert.equal(b2.me.id, b.me.id);
});

test('events get unique ids; duplicates (also reordered / late) are delivered once', async () => {
  const bus = createMemoryBus();
  const a = await host(bus, 'A');
  const b = await guest(bus, a.code, 'B');
  const got = [];
  a.on('event', (e) => got.push(e));
  bus.intercept = (m) => (m.type === 'ev' ? (m.payload.data.n === 1 ? [40, 0, 120] : [10, 10]) : [0]);
  const id1 = b.sendEvent('gold', { n: 1 });
  const id2 = b.sendEvent('gold', { n: 2 });
  assert.notEqual(id1, id2);
  await sleep(180);
  bus.intercept = null;
  assert.deepEqual(got.map((e) => e.data.n).sort(), [1, 2]);
  assert.equal(got.find((e) => e.data.n === 1).id, id1);
  assert.equal(got[0].from, b.me.id);
  assert.equal(got[0].type, 'gold');
  bus.replay((m) => m.type === 'ev'); // much later duplicate of every event
  await sleep(30);
  assert.equal(got.length, 2);
});

test('clock offset = median of 3 host ping-pongs', async () => {
  const bus = createMemoryBus();
  const a = await host(bus, 'A');
  let pongs = 0;
  bus.intercept = (m) => (m.type === 'pong' && ++pongs === 2 ? [300] : [0]); // one slow sample
  const b = await guest(bus, a.code, 'B', { skew: -5000 });
  bus.intercept = null;
  assert.equal(pongs, 3);
  assert.ok(Math.abs(b.clockOffset - 5000) < 30, 'offset ' + b.clockOffset);
  assert.ok(Math.abs(b.hostNow() - a.hostNow()) < 30);
  assert.equal(a.clockOffset, 0);
});

test('9th player is rejected: room full', async () => {
  const bus = createMemoryBus();
  const a = await host(bus, 'P0');
  for (let i = 1; i < 8; i++) await guest(bus, a.code, 'P' + i);
  await until(() => a.players.length === 8);
  const c = mk(bus, 'tab9');
  await assert.rejects(joinRoom(c.transport, a.code, 'P8', c.opts), { message: '방이 가득 찼어요' });
});

test('joining a started room: new nickname rejected, rejoining nickname allowed', async () => {
  const bus = createMemoryBus();
  const a = await host(bus, 'A');
  const c1 = mk(bus, 'tabB');
  const b = keep(await joinRoom(c1.transport, a.code, 'B', c1.opts));
  b.setReady(true);
  await until(() => a.players[1].ready);
  a.start();
  await until(() => b.round);
  const c = mk(bus, 'tabC');
  await assert.rejects(joinRoom(c.transport, a.code, 'C', c.opts), { message: '이미 시작한 방이에요' });
  c1.transport.leave();
  const again = mk(bus, 'tabB');
  const b2 = keep(await joinRoom(again.transport, a.code, 'B', again.opts));
  assert.equal(b2.me.id, b.me.id);
  assert.deepEqual(b2.round, a.round);
});

test('unknown room code and bad input are rejected in Korean', async () => {
  const bus = createMemoryBus();
  const c = mk(bus, 'tabX', { opts: { joinTimeoutMs: 200 } });
  await assert.rejects(joinRoom(c.transport, 'ABCD', 'X', c.opts), { message: '방을 찾을 수 없어요' });
  const d = mk(bus, 'tabY');
  await assert.rejects(joinRoom(d.transport, 'AB1', 'Y', d.opts), /방 코드/);
  const e = mk(bus, 'tabZ');
  await assert.rejects(createRoom(e.transport, '   ', e.opts), { message: '닉네임은 1~12자예요' });
});

test('broken transport -> "서버에 연결할 수 없어요"', async () => {
  const t = { join: async () => { throw new Error('boom'); }, leave() {}, send() {}, onMessage() {}, onPresence() {} };
  await assert.rejects(createRoom(t, 'A', { tabId: 'x' }), { message: '서버에 연결할 수 없어요' });
});

test('BroadcastChannel fake transport: presence, messages, leave', async () => {
  const t1 = createBroadcastTransport({ heartbeatMs: 30, timeoutMs: 100 });
  const t2 = createBroadcastTransport({ heartbeatMs: 30, timeoutMs: 100 });
  let p1 = [];
  const m1 = [];
  t1.onPresence((l) => { p1 = l; });
  t1.onMessage((type, payload) => m1.push([type, payload]));
  await t1.join('QQQQ', { id: 'c1', nickname: 'A', tabId: 't1', joinedAt: 1 });
  await t2.join('QQQQ', { id: 'c2', nickname: 'B', tabId: 't2', joinedAt: 2 });
  try {
    await until(() => p1.length === 2);
    t2.send('hi', { x: 1 });
    await until(() => m1.length === 1);
    assert.deepEqual(m1[0], ['hi', { x: 1 }]);
    t2.leave();
    await until(() => p1.length === 1 && p1[0].id === 'c1');
  } finally { t1.leave(); t2.leave(); }
});
