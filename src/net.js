// Room networking for the battle royale: lobby roster, settings, start/end, snapshots, events,
// host handover and clock sync. No game rules here (results come from opts.computeResults).
// Transport-agnostic (see net-fake.js / net-supabase.js). Top-level names are net*/NET_* or
// createRoom/joinRoom (bundling rule R3).
//
// Model: the host owns the room state `st` (roster, settings, round, results) and broadcasts it
// with an increasing `rev` and its author's admission order `by`; everyone keeps the latest copy, so
// whoever takes over as host continues from it. A state wins if it has a higher rev, or the same rev
// and a lower `by` (the senior host). Lineages that diverged during a presence blip / split brain
// reconverge: the host broadcasts a beat {rev, by}; a client whose copy differs asks the host for
// its state ('need') or sends its own back (resync). A connection counts as live if it is in
// presence or was heard from within heardMs (so a presence blip does not hand over the host).
// from it (same seed/startAt/endAt). Host = admitted player with the lowest `order` whose
// connection is in presence. Times in `round` are "room time": the creator's clock, which every
// client tracks as now() + clockOffset (the offset is kept on handover, so endAt never moves).
import { getTabId } from './auth.js';

export const NET_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // A-Z without I and O (no digits)
export const NET_MIN_PLAYERS = 2;
export const NET_MAX_PLAYERS = 8;
export const NET_SNAPSHOT_MS = 500; // 2 snapshots per second (rooms of up to 4)
export const NET_SNAP_KEEPALIVE_MS = 5000; // an unchanged snapshot is still resent this often
// Snapshot period by room size: Supabase's free plan allows 100 messages/s per project, counting
// every delivery (1 send to n players = n messages), so bigger rooms send less often.
export function netSnapMs(players) {
  if (players <= 4) return NET_SNAPSHOT_MS;
  if (players <= 6) return 800;
  return 1200;
}
export const NET_COUNTDOWN_MS = 3000;
export const NET_ROUND_MINUTES = [3, 5, 7];
const NET_SEEN_MAX = 5000;
const NET_CODE_RE = /^[A-HJ-NP-Z]{4}$/;

export const NET_MSG = {
  NET: '서버에 연결할 수 없어요',
  FULL: '방이 가득 찼어요',
  STARTED: '이미 시작한 방이에요',
  DUP: '이미 이 방에 같은 닉네임이 있어요',
  NOT_FOUND: '방을 찾을 수 없어요',
  BAD_CODE: '방 코드는 영문 대문자 4자리예요',
  BAD_NICK: '닉네임은 1~12자예요',
  NOT_HOST: '방장만 할 수 있어요',
  IN_ROUND: '라운드 중에는 할 수 없어요',
  NEED_PLAYERS: '2명 이상이어야 시작할 수 있어요',
  NOT_READY: '모두 준비해야 시작할 수 있어요',
  BAD_SETTINGS: '설정 값이 올바르지 않아요',
  NOT_TEAM: '팀전에서만 할 수 있어요',
  TEAM_EMPTY: '모든 팀에 1명 이상 있어야 시작할 수 있어요',
  REPLACED: '다른 곳에서 같은 닉네임으로 들어왔어요',
  REMOVED: '방에서 나가졌어요',
};

export function netMakeCode(random = Math.random) {
  let s = '';
  for (let i = 0; i < 4; i++) s += NET_CODE_ALPHABET[Math.floor(random() * NET_CODE_ALPHABET.length) % NET_CODE_ALPHABET.length];
  return s;
}

function netMedian(xs) {
  const a = [...xs].sort((x, y) => x - y);
  if (!a.length) return 0;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
const netClone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
const netFail = (error) => ({ ok: false, error });

function netNick(n) {
  const s = String(n == null ? '' : n).trim();
  const len = [...s].length;
  if (len < 1 || len > 12) throw new Error(NET_MSG.BAD_NICK);
  return s;
}

function netValidSettings(s) {
  return (s.mode === 'solo' || s.mode === 'team') && NET_ROUND_MINUTES.includes(s.minutes)
    && Number.isInteger(s.teams) && s.teams >= 2 && s.teams <= 4;
}

// Team with the fewest members (1-based).
function netPickTeam(players, teams, skipId) {
  const n = Array.from({ length: teams }, () => 0);
  for (const p of players) if (p.id !== skipId && p.team >= 1 && p.team <= teams) n[p.team - 1]++;
  return n.indexOf(Math.min(...n)) + 1;
}

function netRoom(transport, nickname, opts) {
  const now = opts.now || (() => Date.now());
  const random = opts.random || Math.random;
  const tabId = opts.tabId || getTabId();
  const connId = tabId + ':' + Math.floor(random() * 36 ** 6).toString(36);
  const T = {
    joinTimeout: opts.joinTimeoutMs ?? 8000, // no welcome from a host in this time -> not found
    emptyRoom: opts.emptyRoomMs ?? 2500, // presence shows nobody else this long -> not found
    helloRetry: opts.helloRetryMs ?? 1000,
    probe: opts.probeMs ?? 1500, // same tab id + live: wait this long for the old page to answer
    lobbyGrace: opts.lobbyGraceMs ?? 10000, // offline players leave the lobby roster after this
    endGrace: opts.endGraceMs ?? 800, // host waits for last snapshots after endAt
    tick: opts.tickMs ?? 250,
    beat: opts.beatMs ?? 1000, // host beat period
    heard: opts.heardMs ?? 3000, // a connection heard from this recently counts as live
    resync: opts.resyncMs ?? 1000, // min gap between lineage repair messages
    ping: opts.pingTimeoutMs ?? 2000,
  };

  let code = '';
  let st = { rev: 0, players: [], settings: { mode: 'solo', minutes: 5, teams: 2 }, round: null, roundNo: 0, results: null, nextId: 1, nextOrder: 0 };
  let myId = null;
  let live = new Map(); // connId -> presence meta
  let offset = 0;
  let wasHost = false;
  let closed = false;
  let tickTimer = null;
  let lastSnapAt = -Infinity;
  let snapTrail = null; // pending trailing snapshot send (timer)
  let lastSnapKey = ''; // JSON of the last snapshot sent (an unchanged one is skipped)
  let lastStateAt = -Infinity; // Date.now() of the last 'state' we sent (the host skips its beat)
  let clockRetry = null; // all clock pings timed out: retry once on the next host beat
  let evSeq = 0;
  let startedRound = 0; // last roundNo we emitted 'start' for
  let endedRound = 0; // last roundNo we emitted 'end' for
  let endKey = ''; // JSON of the last results emitted (an 'end' is re-emitted if they get corrected)
  let lastBeat = -Infinity;
  let lastResync = -Infinity;
  const heard = new Map(); // connId -> Date.now() of its last message
  let presenceWaiter = null;
  let joinWaiter = null;
  let snaps = {};
  const seen = new Set();
  const seenQ = [];
  const fns = new Map();
  const timers = new Set();
  const pending = new Map(); // waiter key -> resolve(value)
  const probing = new Set();
  const offlineSince = new Map(); // connId -> local time first seen offline (host only)

  const later = (fn, ms) => {
    const t = setTimeout(() => { timers.delete(t); if (!closed) fn(); }, ms);
    timers.add(t);
    return t;
  };
  const emit = (type, v) => {
    for (const f of [...(fns.get(type) || [])]) {
      try { f(v); } catch (e) { if (typeof console !== 'undefined') console.error(e); }
    }
  };
  const send = (type, payload) => {
    if (closed) return;
    if (type === 'state') lastStateAt = Date.now();
    transport.send(type, { ...payload, from: connId });
  };
  const hostNow = () => now() + offset;
  // Send my newest stored snapshot now (cancels a pending trailing send).
  function sendOwnSnap() {
    if (snapTrail) { clearTimeout(snapTrail); timers.delete(snapTrail); snapTrail = null; }
    if (myId == null || closed || !snaps[myId]) return false;
    const key = JSON.stringify(snaps[myId]);
    const t = now();
    if (key === lastSnapKey && t - lastSnapAt < NET_SNAP_KEEPALIVE_MS) return false; // nothing new
    lastSnapAt = t;
    lastSnapKey = key;
    send('snap', { pid: myId, data: snaps[myId] });
    emit('snapSent', netClone(snaps[myId])); // local only: the UI marks the carried feed as published
    return true;
  }
  const sorted = () => [...st.players].sort((a, b) => a.order - b.order);
  const isLive = (c) => c === connId || live.has(c) || Date.now() - (heard.get(c) ?? -Infinity) < T.heard;
  const hostPlayer = () => sorted().find((p) => isLive(p.connId)) || null;
  const BY_NONE = 1e9;
  const better = (a, b) => a.rev > b.rev || (a.rev === b.rev && (a.by ?? BY_NONE) < (b.by ?? BY_NONE));
  const amHost = () => { const h = hostPlayer(); return !!h && h.connId === connId; };
  const view = () => {
    const h = hostPlayer();
    return sorted().map((p) => ({
      id: p.id, nickname: p.nickname, ready: p.ready, team: p.team, connId: p.connId,
      joinedAt: p.joinedAt, isHost: !!h && h.id === p.id, online: isLive(p.connId),
    }));
  };
  const markSeen = (id) => {
    if (seen.has(id)) return false;
    seen.add(id); seenQ.push(id);
    if (seenQ.length > NET_SEEN_MAX) seen.delete(seenQ.shift());
    return true;
  };
  // Send something and wait for a reply registered under `key` (null on timeout).
  const waitFor = (key, ms, doSend) => new Promise((res) => {
    const t = later(() => { pending.delete(key); res(null); }, ms);
    pending.set(key, (v) => { clearTimeout(t); timers.delete(t); pending.delete(key); res(v); });
    doSend();
  });
  const settle = (key, v) => { const f = pending.get(key); if (f) f(v); };

  function shutdown() {
    if (closed) return;
    closed = true;
    for (const t of timers) clearTimeout(t);
    timers.clear();
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = null;
    try { transport.leave(); } catch { /* ignore */ }
  }

  // Liveness also expires with time (heardMs), so every client re-checks the host on a timer.
  let lastHostId = null;
  function refreshHost() {
    if (myId == null || closed) return;
    if (!tickTimer) tickTimer = setInterval(() => { if (closed) return; refreshHost(); if (wasHost) hostTick(); }, T.tick);
    const me = amHost();
    if (me && !wasHost) { wasHost = true; offlineSince.clear(); } else if (!me && wasHost) wasHost = false;
    const h = hostPlayer();
    const hid = h ? h.id : null;
    if (hid !== lastHostId) { lastHostId = hid; emit('players', view()); }
  }

  function applyState(next) {
    if (!next || !better(next, st)) return false;
    const prev = st;
    st = netClone(next);
    if (myId != null) {
      const mine = st.players.find((p) => p.id === myId);
      if (!mine || mine.connId !== connId) {
        emit('error', { message: mine ? NET_MSG.REPLACED : NET_MSG.REMOVED });
        shutdown();
        return true;
      }
    }
    if (JSON.stringify(prev.settings) !== JSON.stringify(st.settings)) emit('settings', { ...st.settings });
    if (prev.round && !st.round && !(st.results && st.results.roundNo === prev.roundNo)) {
      startedRound = Math.min(startedRound, st.roundNo); // our round was never accepted by the room
      emit('abort', { ...prev.round });
    }
    if (st.round && st.roundNo > startedRound) {
      startedRound = st.roundNo;
      if (snapTrail) { clearTimeout(snapTrail); timers.delete(snapTrail); snapTrail = null; }
      snaps = {};
      lastSnapAt = -Infinity;
      lastSnapKey = '';
      emit('start', { ...st.round });
    }
    const key = st.results ? JSON.stringify(st.results) : '';
    if (!st.round && st.results && st.results.roundNo >= endedRound && st.results.roundNo <= startedRound && key !== endKey) {
      endedRound = st.results.roundNo;
      endKey = key; // may fire again for the same round if a senior host's results replace ours
      emit('end', netClone(st.results));
    }
    refreshHost();
    emit('players', view());
    return true;
  }

  // Host: apply a new state locally and broadcast it.
  function commit(next) {
    next.rev = st.rev + 1;
    const mine = st.players.find((p) => p.connId === connId);
    next.by = mine ? mine.order : BY_NONE;
    applyState(next);
    send('state', { state: next });
  }

  function hostTick() {
    if (!amHost()) return;
    // a 'state' sent within the beat period already carries rev/by: skip the beat then
    if (Date.now() - lastBeat >= T.beat && Date.now() - lastStateAt >= T.beat) { lastBeat = Date.now(); send('beat', { rev: st.rev, by: st.by }); }
    // st.round is cleared when a round ends, so a round still present in the shared state is unjudged
    // (also after adopting another lineage that never saw our end)
    if (st.round && hostNow() >= st.round.endAt + T.endGrace) {
      const all = { ...snaps };
      let results = null;
      try { results = opts.computeResults ? opts.computeResults(netClone(all), view(), { ...st.settings }) : null; } catch (e) {
        if (typeof console !== 'undefined') console.error(e);
      }
      const next = netClone(st);
      next.round = null;
      next.results = { roundNo: st.roundNo, results: results ?? null };
      for (const p of next.players) p.ready = false;
      commit(next);
      return;
    }
    if (!st.round) { // drop players gone from the lobby for longer than the grace time
      const t = now();
      const gone = [];
      for (const p of st.players) {
        if (isLive(p.connId)) { offlineSince.delete(p.connId); continue; }
        if (!offlineSince.has(p.connId)) offlineSince.set(p.connId, t);
        else if (t - offlineSince.get(p.connId) >= T.lobbyGrace) gone.push(p.id);
      }
      if (gone.length) {
        const next = netClone(st);
        next.players = next.players.filter((p) => !gone.includes(p.id));
        commit(next);
      }
    }
  }

  function hostReject(to, message) { send('reject', { to, message }); }

  function hostAdmit(p, existing) {
    const next = netClone(st);
    let pid;
    if (existing) { // reconnect / refresh: same player id, team, ready
      const e = next.players.find((x) => x.id === existing.id);
      Object.assign(e, { connId: p.from, tabId: p.tabId, joinedAt: hostNow(), order: next.nextOrder++ });
      pid = e.id;
    } else {
      pid = 'p' + next.nextId++;
      next.players.push({
        id: pid, nickname: p.nickname, ready: false,
        team: next.settings.mode === 'team' ? netPickTeam(next.players, next.settings.teams) : null,
        connId: p.from, tabId: p.tabId, joinedAt: hostNow(), order: next.nextOrder++,
      });
    }
    commit(next);
    send('welcome', { to: p.from, playerId: pid, state: st });
  }

  function hostHello(p) {
    if (probing.has(p.from)) return;
    const already = st.players.find((x) => x.connId === p.from);
    if (already) { send('welcome', { to: p.from, playerId: already.id, state: st }); return; }
    const nick = String(p.nickname || '');
    const existing = st.players.find((x) => x.nickname === nick);
    if (existing) {
      if (!isLive(existing.connId)) { hostAdmit(p, existing); return; }
      // Same tab id while the old connection is still listed: a refresh whose presence has not
      // timed out yet, or a duplicated browser tab. Ask the old page; silence means it is gone.
      if (existing.tabId === p.tabId && existing.connId !== connId) {
        probing.add(p.from);
        const nonce = Math.floor(random() * 1e9).toString(36);
        waitFor('probe:' + nonce, T.probe, () => send('probe', { to: existing.connId, nonce })).then((ack) => {
          probing.delete(p.from);
          if (closed || !amHost()) return;
          const cur = st.players.find((x) => x.id === existing.id);
          if (ack || !cur || cur.connId !== existing.connId) hostReject(p.from, NET_MSG.DUP);
          else hostAdmit(p, cur);
        });
        return;
      }
      hostReject(p.from, NET_MSG.DUP);
      return;
    }
    if (st.round) { hostReject(p.from, NET_MSG.STARTED); return; }
    if (st.players.length >= NET_MAX_PLAYERS) { hostReject(p.from, NET_MSG.FULL); return; }
    hostAdmit(p, null);
  }

  function hostRequest(from, kind, value) {
    const next = netClone(st);
    const pl = next.players.find((x) => x.connId === from);
    if (!pl) return;
    if (kind === 'ready') pl.ready = !!value;
    else if (kind === 'team') {
      if (next.round || next.settings.mode !== 'team' || !Number.isInteger(value) || value < 1 || value > next.settings.teams) return;
      pl.team = value;
    } else return;
    commit(next);
  }

  // Optional transport hook: 'reconnecting' / 'connected' after the join (net-supabase.js).
  let reconnecting = false;
  if (typeof transport.onStatus === 'function') {
    transport.onStatus((status) => {
      if (closed) return;
      const r = status === 'reconnecting';
      if (r === reconnecting) return;
      reconnecting = r;
      emit('connection', { reconnecting: r });
    });
  }

  transport.onPresence((list) => {
    if (closed) return;
    live = new Map((list || []).map((m) => [m.id, m]));
    if (presenceWaiter && live.has(connId)) { const w = presenceWaiter; presenceWaiter = null; w(); }
    if (myId != null) { refreshHost(); emit('players', view()); }
  });

  transport.onMessage((type, p) => {
    if (closed || !p || typeof p !== 'object') return;
    if (typeof p.from === 'string') {
      if (type === 'bye') heard.delete(p.from); else heard.set(p.from, Date.now());
    }
    switch (type) {
      case 'hello': if (myId != null && amHost()) hostHello(p); break;
      case 'welcome':
        if (p.to === connId && joinWaiter && myId == null) {
          myId = p.playerId;
          applyState(p.state);
          refreshHost();
          joinWaiter.ok(p.from);
        }
        break;
      case 'reject': if (p.to === connId && joinWaiter && myId == null) joinWaiter.fail(p.message); break;
      case 'state':
        if (p.state && myId != null && amHost() && better(p.state, st) && juniorEnded(p.state)) {
          // a junior (split-brain) host ended the round we host: keep our judgement / let us judge
          applyState({ ...netClone(p.state), round: netClone(st.round), results: netClone(st.results) });
          if (!st.round) commit(netClone(st)); // already judged: rebroadcast ours above theirs
          break;
        }
        if (!applyState(p.state) && p.state && myId != null && !amHost()
          && p.from === (hostPlayer() || {}).connId && better(st, p.state)) resync();
        break;
      case 'beat': { // host lineage check
        if (myId == null || amHost() || p.from !== (hostPlayer() || {}).connId) break;
        if (clockRetry) { clockRetry = null; syncClock(p.from, true); }
        const theirs = { rev: p.rev, by: p.by };
        if (better(theirs, st)) { if (gate()) send('need', { to: p.from }); } else if (better(st, theirs)) resync();
        break;
      }
      case 'need': if (p.to === connId && amHost()) send('state', { state: st }); break;
      case 'req': if (myId != null && amHost()) hostRequest(p.from, p.kind, p.value); break;
      case 'ping': if (p.to === connId) send('pong', { to: p.from, nonce: p.nonce, t: hostNow() }); break;
      case 'pong': if (p.to === connId) settle('pong:' + p.nonce, p.t); break;
      case 'probe': if (p.to === connId) send('probeAck', { to: p.from, nonce: p.nonce }); break;
      case 'probeAck': if (p.to === connId) settle('probe:' + p.nonce, true); break;
      case 'snap':
        if (p.pid != null) { snaps[p.pid] = p.data; emit('snapshot', { from: p.pid, data: p.data }); }
        break;
      case 'ev':
        if (typeof p.id === 'string' && markSeen(p.id)) emit('event', { id: p.id, from: p.pid, type: p.type, data: p.data, t: p.t });
        break;
      default: break;
    }
  });

  // Join the transport channel and wait until our own presence shows up.
  async function connect(c) {
    code = c;
    live = new Map();
    const shown = new Promise((res) => { presenceWaiter = res; });
    try {
      await transport.join(code, { id: connId, nickname, tabId, joinedAt: now() });
    } catch { presenceWaiter = null; throw new Error(NET_MSG.NET); }
    const ok = await Promise.race([shown.then(() => true), new Promise((res) => later(() => res(false), T.joinTimeout))]);
    if (!ok) { presenceWaiter = null; throw new Error(NET_MSG.NET); }
  }

  async function create() {
    for (let tries = 0; ; tries++) {
      await connect(opts.code || netMakeCode(random));
      if ([...live.keys()].every((id) => id === connId)) break;
      try { transport.leave(); } catch { /* ignore */ }
      if (opts.code || tries >= 5) throw new Error(NET_MSG.NET);
    }
    myId = 'p1';
    applyState({
      ...st, rev: 1, by: 0, nextId: 2, nextOrder: 1,
      players: [{ id: 'p1', nickname, ready: false, team: null, connId, tabId, joinedAt: hostNow(), order: 0 }],
    });
  }

  async function join(c) {
    await connect(c);
    const started = Date.now();
    const hostConn = await new Promise((res, rej) => {
      const done = (fn) => (v) => { if (!joinWaiter) return; joinWaiter = null; fn(v); };
      joinWaiter = { ok: done(res), fail: done((m) => rej(new Error(m || NET_MSG.NOT_FOUND))) };
      const hello = () => {
        if (!joinWaiter) return;
        const others = [...live.keys()].some((id) => id !== connId);
        if (!others && Date.now() - started >= T.emptyRoom) { joinWaiter.fail(NET_MSG.NOT_FOUND); return; }
        send('hello', { tabId, nickname });
        later(hello, T.helloRetry);
      };
      later(() => { if (joinWaiter) joinWaiter.fail(NET_MSG.NOT_FOUND); }, T.joinTimeout);
      hello();
    });
    await syncClock(hostConn);
  }

  // Offset to room time: 3 ping-pongs with the host, median of th - (t0 + t1) / 2.
  // If all three time out, the set is retried once on the next host beat (retried=true then).
  async function syncClock(target, retried = false) {
    const samples = [];
    for (let i = 0; i < 3 && !closed; i++) {
      const to = target || (hostPlayer() || {}).connId;
      if (!to || to === connId) break;
      const nonce = connId + '/' + (retried ? 'r' : '') + i;
      const t0 = now();
      const th = await waitFor('pong:' + nonce, T.ping, () => send('ping', { to, nonce }));
      if (th == null) continue;
      samples.push(th - (t0 + now()) / 2);
    }
    if (samples.length) offset = netMedian(samples);
    else if (!retried && !closed && target) clockRetry = true;
  }

  // Incoming state written by a host junior to us that ends the round we are hosting.
  function juniorEnded(next) {
    const mine = st.players.find((p) => p.connId === connId);
    return !!mine && (next.by ?? BY_NONE) > mine.order && st.roundNo > 0 && next.roundNo === st.roundNo
      && !next.round && !!next.results && next.results.roundNo === st.roundNo;
  }

  // Lineage repair, rate limited: send our (newer) state so the host adopts it.
  function gate() { if (Date.now() - lastResync < T.resync) return false; lastResync = Date.now(); return true; }
  function resync() { if (gate()) send('state', { state: st }); }

  // Apply a change: host commits directly, others ask the host.
  function selfChange(kind, value) {
    if (amHost()) hostRequest(connId, kind, value);
    else send('req', { kind, value });
    return { ok: true };
  }

  const api = {
    get code() { return code; },
    get me() { return view().find((p) => p.id === myId) || null; },
    get players() { return view(); },
    get hostId() { const h = hostPlayer(); return h ? h.id : null; },
    get isHost() { return myId != null && amHost(); },
    get settings() { return { ...st.settings }; },
    get round() { return st.round ? { ...st.round } : null; },
    get results() { return netClone(st.results); },
    get clockOffset() { return offset; },
    get reconnecting() { return reconnecting; },
    get snapshots() { return netClone(snaps); },
    hostNow,
    on(type, fn) {
      if (!fns.has(type)) fns.set(type, new Set());
      fns.get(type).add(fn);
      return () => fns.get(type).delete(fn);
    },
    setSettings(patch) {
      if (!amHost()) return netFail(NET_MSG.NOT_HOST);
      if (st.round) return netFail(NET_MSG.IN_ROUND);
      const s = { ...st.settings, ...(patch || {}) };
      if (!netValidSettings(s)) return netFail(NET_MSG.BAD_SETTINGS);
      const next = netClone(st);
      next.settings = { mode: s.mode, minutes: s.minutes, teams: s.teams };
      for (const p of next.players) {
        if (s.mode !== 'team') p.team = null;
        else if (!(p.team >= 1 && p.team <= s.teams)) p.team = netPickTeam(next.players, s.teams, p.id);
      }
      commit(next);
      return { ok: true };
    },
    setReady(v) { return selfChange('ready', !!v); },
    setTeam(team) {
      if (st.settings.mode !== 'team') return netFail(NET_MSG.NOT_TEAM);
      if (st.round) return netFail(NET_MSG.IN_ROUND);
      if (!Number.isInteger(team) || team < 1 || team > st.settings.teams) return netFail(NET_MSG.BAD_SETTINGS);
      return selfChange('team', team);
    },
    shuffleTeams() {
      if (!amHost()) return netFail(NET_MSG.NOT_HOST);
      if (st.settings.mode !== 'team') return netFail(NET_MSG.NOT_TEAM);
      if (st.round) return netFail(NET_MSG.IN_ROUND);
      const next = netClone(st);
      const ps = [...next.players];
      for (let i = ps.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [ps[i], ps[j]] = [ps[j], ps[i]]; }
      ps.forEach((p, i) => { p.team = (i % next.settings.teams) + 1; });
      commit(next);
      return { ok: true };
    },
    start() {
      if (!amHost()) return netFail(NET_MSG.NOT_HOST);
      if (st.round) return netFail(NET_MSG.IN_ROUND);
      const online = st.players.filter((p) => isLive(p.connId));
      if (online.length < NET_MIN_PLAYERS) return netFail(NET_MSG.NEED_PLAYERS);
      if (online.some((p) => p.connId !== connId && !p.ready)) return netFail(NET_MSG.NOT_READY);
      if (st.settings.mode === 'team') {
        for (let t = 1; t <= st.settings.teams; t++) if (!online.some((p) => p.team === t)) return netFail(NET_MSG.TEAM_EMPTY);
      }
      const next = netClone(st);
      next.players = next.players.filter((p) => isLive(p.connId)); // offline lobby members are dropped
      const startAt = Math.round(hostNow()) + NET_COUNTDOWN_MS;
      next.round = { seed: Math.floor(random() * 2 ** 31), startAt, endAt: startAt + next.settings.minutes * 60000, mode: next.settings.mode };
      next.roundNo = st.roundNo + 1;
      next.results = null;
      commit(next);
      return { ok: true, round: { ...next.round } };
    },
    // At most one send per netSnapMs(room size); an unchanged snapshot is skipped (resent after
    // NET_SNAP_KEEPALIVE_MS). A throttled call is not lost: a trailing send of the
    // newest snapshot goes out when the window ends. force=true sends now (only when the page
    // is being hidden and timers may stall). Returns true if the call went out at once.
    sendSnapshot(s, force = false) {
      if (myId == null || closed) return false;
      snaps[myId] = netClone(s);
      const t = now();
      const gap = netSnapMs(st.players.length);
      if (!force && t - lastSnapAt < gap) {
        if (!snapTrail) {
          snapTrail = later(() => { snapTrail = null; sendOwnSnap(); }, Math.max(0, gap - (t - lastSnapAt)));
        }
        return false;
      }
      return sendOwnSnap();
    },
    sendEvent(type, data) {
      if (myId == null || closed) return null;
      const id = connId + '#' + ++evSeq;
      markSeen(id);
      send('ev', { id, pid: myId, type, data, t: hostNow() });
      return id;
    },
    leave() { if (!closed && myId != null) send('bye', {}); shutdown(); },
  };
  return { api, create, join, shutdown };
}

// Create a new room (random free code) and become its host.
// opts: { now, tabId, random, computeResults(snapshots, players, settings), code, ...timeouts }
export async function createRoom(transport, nickname, opts = {}) {
  const room = netRoom(transport, netNick(nickname), opts);
  try { await room.create(); } catch (e) { room.shutdown(); throw e; }
  return room.api;
}

// Join an existing room by code; resolves once admitted and the clock offset is measured.
export async function joinRoom(transport, code, nickname, opts = {}) {
  const c = String(code == null ? '' : code).trim().toUpperCase();
  if (!NET_CODE_RE.test(c)) throw new Error(NET_MSG.BAD_CODE);
  const room = netRoom(transport, netNick(nickname), opts);
  try { await room.join(c); } catch (e) { room.shutdown(); throw e; }
  return room.api;
}
