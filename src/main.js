// App wiring: login -> lobby -> room -> round -> result, transports, refresh recovery.
// `?fake` uses the BroadcastChannel transport (tabs of one browser) instead of Supabase.
// Top-level names are mn*/MN_* (bundling rule R3).
import { authLogout } from './auth.js';
import { mountLogin } from './login-ui.js';
import { makeRng } from './rng.js';
import { newPlayer, weaponScore } from './battle.js';
import { createBroadcastTransport } from './net-fake.js';
import { createSupabaseTransport } from './net-supabase.js';
import { createRoom, joinRoom } from './net.js';
import { createAudio } from './audio.js';
import { plPlayerSeed, plComputeResults, plSaveKey, plPack, plUnpack, plFeedLine, PL_SAVE_PREFIX, PL_SAVE_MAX_AGE } from './play.js';
import { createLobbyUI, lbScreen, lbCurrentScreen } from './ui-lobby.js';
import { createRoundUI } from './ui-round.js';
import { createResultUI } from './ui-result.js';

const MN_QS = new URLSearchParams(location.search);
const MN_FAKE = MN_QS.has('fake');
const MN_ROOM_KEY = 'battle.room'; // sessionStorage: the room this tab is in (auto rejoin on refresh)
const MN_REJOIN_MS = 10000; // keep retrying "방을 찾을 수 없어요" this long (a host refresh)
const MN_SAVE_MS = 1000;
const MN_NOT_FOUND = '방을 찾을 수 없어요';

// fake mode only: a shared clock skew so the smoke test can jump to the end of a round
let mnSkew = 0;
function mnStore(name) { try { return globalThis[name] || null; } catch { return null; } }
function mnGet(name, key) { try { const s = mnStore(name); return s ? s.getItem(key) : null; } catch { return null; } }
function mnSet(name, key, v) { try { const s = mnStore(name); if (s) { if (v == null) s.removeItem(key); else s.setItem(key, v); } } catch { /* full / blocked */ } }
if (MN_FAKE) {
  mnSkew = Number(mnGet('localStorage', 'fake.skew')) || 0;
  addEventListener('storage', (e) => { if (e.key === 'fake.skew') mnSkew = Number(e.newValue) || 0; });
}

function mnTransport() { return MN_FAKE ? createBroadcastTransport() : createSupabaseTransport(); }
function mnRoomOpts() {
  const o = { computeResults: plComputeResults };
  if (MN_FAKE) o.now = () => Date.now() + mnSkew;
  return o;
}
const mnSleep = (ms) => new Promise((r) => setTimeout(r, ms));
// "재연결 중…" badge while the realtime channel is down after the join.
function mnNetBadge(on) { const el = document.getElementById('netBadge'); if (el) el.classList.toggle('show', !!on); }

// Drop refresh saves older than PL_SAVE_MAX_AGE.
function mnPruneSaves() {
  try {
    const ls = mnStore('localStorage');
    if (!ls) return;
    const old = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (!k || !k.startsWith(PL_SAVE_PREFIX)) continue;
      const d = plUnpack(ls.getItem(k));
      if (!d || Date.now() - d.at > PL_SAVE_MAX_AGE) old.push(k);
    }
    old.forEach((k) => ls.removeItem(k));
  } catch { /* ignore */ }
}

function mnBoot() {
  const audio = createAudio();
  let session = null;
  let room = null;
  let unsubs = [];
  let saveKey = null, saveTimer = 0;
  let lastResults = null;
  let online = new Map();

  const lobby = createLobbyUI({
    onCreate: () => enter(() => createRoom(mnTransport(), session.nickname, mnRoomOpts())),
    onJoin: (code) => enter(() => joinRoom(mnTransport(), code, session.nickname, mnRoomOpts())),
    onLogout: async () => { leaveRoom(); await authLogout(session.token); location.reload(); },
    onReady: (v) => { if (room) room.setReady(v); },
    onStart: () => {
      if (!room) return;
      const r = room.start();
      lobby.setRoomError(r.ok ? '' : r.error);
    },
    onMinutes: (m) => setting({ minutes: m }),
    onMode: (mode) => setting({ mode }),
    onTeams: (teams) => setting({ teams }),
    onTeam: (t) => { if (room) { const r = room.setTeam(t); lobby.setRoomError(r.ok ? '' : r.error); } },
    onShuffle: () => { if (room) { const r = room.shuffleTeams(); lobby.setRoomError(r.ok ? '' : r.error); } },
    onLeave: () => { leaveRoom(); lobby.showLobby(session.nickname); },
  });
  function setting(patch) {
    if (!room) return;
    const r = room.setSettings(patch);
    lobby.setRoomError(r.ok ? '' : r.error);
  }
  const roundUI = createRoundUI({ audio, onQuit: () => { leaveRoom(); lobby.showLobby(session.nickname); } });
  const resultUI = createResultUI({ onAgain: () => { if (room) lobby.showRoom(room); else lobby.showLobby(session.nickname); } });

  // ---- refresh saves
  function saveNow() {
    const P = roundUI.P, rng = roundUI.rng;
    if (saveKey && P && rng) mnSet('localStorage', saveKey, plPack(P, rng, Date.now()));
  }
  function stopSaving(drop) {
    clearInterval(saveTimer); saveTimer = 0;
    if (drop && saveKey) mnSet('localStorage', saveKey, null);
    saveKey = null;
  }
  addEventListener('pagehide', saveNow);

  // ---- rooms
  async function enter(make, opts = {}) {
    lobby.setError(''); lobby.setBusy(true);
    lobby.setStatus(opts.status || '연결 중…');
    const t0 = Date.now();
    for (;;) {
      try {
        const r = await make();
        attach(r);
        return;
      } catch (e) {
        const msg = (e && e.message) || '서버에 연결할 수 없어요';
        if (opts.retry && msg === MN_NOT_FOUND && Date.now() - t0 < MN_REJOIN_MS) { await mnSleep(700); continue; }
        lobby.setBusy(false); lobby.setStatus('');
        lobby.setError(msg);
        if (opts.retry) mnSet('sessionStorage', MN_ROOM_KEY, null);
        return;
      }
    }
  }

  function attach(r) {
    room = r;
    lastResults = null;
    online = new Map(r.players.map((p) => [p.id, p.online]));
    mnSet('sessionStorage', MN_ROOM_KEY, r.code);
    unsubs = [
      r.on('players', onPlayers),
      r.on('settings', () => lobby.renderRoom()),
      r.on('start', (round) => beginRound(round)),
      r.on('end', onEnd),
      r.on('abort', () => {
        endRound(true);
        if (room) lobby.showRoom(room, { error: '라운드가 취소됐어요 (연결이 엇갈렸어요) — 다시 시작해 주세요' });
      }),
      r.on('event', (e) => roundUI.remoteEvent(e)),
      r.on('snapshot', (e) => roundUI.remoteSnap(e)),
      r.on('snapSent', (d) => roundUI.snapSent(d)),
      r.on('connection', (c) => mnNetBadge(c.reconnecting)),
      r.on('error', (e) => {
        const nick = session.nickname;
        leaveRoom();
        lobby.showLobby(nick, { error: e.message });
      }),
    ];
    if (r.round) beginRound(r.round); // joined (back) into a running round: 'start' already fired
    else lobby.showRoom(r);
  }

  function onPlayers(list) {
    if (lbCurrentScreen() === 'room') lobby.renderRoom();
    if (lbCurrentScreen() === 'round' && room) {
      for (const p of list) {
        const was = online.get(p.id);
        if (p.id !== room.me?.id && was !== undefined && was !== p.online) roundUI.feed(plFeedLine(p.nickname, p.online ? 'back' : 'left', {}), false);
      }
    }
    online = new Map(list.map((p) => [p.id, p.online]));
  }

  function leaveRoom() {
    endRound(false);
    for (const u of unsubs) u();
    unsubs = [];
    if (room) room.leave();
    room = null;
    mnNetBadge(false);
    mnSet('sessionStorage', MN_ROOM_KEY, null);
  }

  // ---- rounds
  function beginRound(round) {
    if (!room) return;
    const me = room.me;
    stopSaving(false);
    saveKey = plSaveKey(room.code, session.nickname, round.seed);
    const saved = plUnpack(mnGet('localStorage', saveKey));
    let P, rng;
    if (saved) {
      P = saved.P;
      rng = makeRng(0);
      rng.state = saved.rng; // continue the sequence: a reload must not replay outcomes
    } else {
      P = newPlayer(plPlayerSeed(round.seed, me.id), round.mode || room.settings.mode);
      rng = makeRng(P.seed);
    }
    lbScreen('round');
    roundUI.start({ room, round, P, rng, myId: me.id, nick: session.nickname, resumed: !!saved });
    saveTimer = setInterval(saveNow, MN_SAVE_MS);
  }
  function endRound(drop) {
    if (saveKey) { if (!drop) saveNow(); }
    stopSaving(drop);
    roundUI.stop();
  }
  function onEnd(payload) {
    const scr = lbCurrentScreen();
    lastResults = payload;
    if (scr === 'round' || scr === 'result') {
      endRound(true);
      resultUI.show(payload, room && room.me ? room.me.id : null);
    }
  }

  // ---- test hook (fake / test mode only)
  if (MN_FAKE || MN_QS.has('test')) {
    globalThis.__battle = {
      get screen() { return lbCurrentScreen(); },
      get P() { return roundUI.P; },
      get room() { return room; },
      get round() { return room ? room.round : null; },
      get started() { return roundUI.started; },
      get attackClicks() { return roundUI.attackClicks; },
      get snapForced() { return roundUI.snapForced; },
      get results() { return lastResults; },
      hostNow: () => (room ? room.hostNow() : Date.now()),
      rngState: () => (roundUI.rng ? roundUI.rng.state : null),
      gachaShown: () => roundUI.gachaShown(),
      score: () => (roundUI.P ? weaponScore(roundUI.P) : null),
      skip(ms) { if (!MN_FAKE) return; mnSkew += Math.round(ms); mnSet('localStorage', 'fake.skew', String(mnSkew)); },
      get cardLog() { return roundUI.cardLog; },
      giveCard(card) { if (MN_FAKE && roundUI.P && roundUI.P.cards) { roundUI.P.cards.hand.push({ k: -1, card }); roundUI.refresh(true); } },
      addGold(n) { if (MN_FAKE && roundUI.P) { roundUI.P.gold += n; roundUI.refresh(true); } },
    };
  }

  // ---- start
  mnPruneSaves();
  mountLogin(document.body, {
    title: '강화 배틀 로얄',
    onAuthed: (s) => {
      session = s;
      lobby.showLobby(s.nickname);
      const code = mnGet('sessionStorage', MN_ROOM_KEY);
      if (code) {
        enter(() => joinRoom(mnTransport(), code, s.nickname, mnRoomOpts()),
          { retry: true, status: `방 ${code}에 다시 들어가는 중…` });
      }
    },
  });
}

mnBoot();
