// Supabase Realtime transport (same interface as net-fake.js): channel `room:{CODE}`,
// presence keyed by connection id, broadcast with self:false. Not unit-tested (no network here).
// onStatus(fn): after the join, 'reconnecting' when the channel errors / times out / closes and
// 'connected' once it is SUBSCRIBED again (supabase-js rejoins by itself; we re-track presence).
// Top-level names are sb*/SB_* (bundling rule R3).
import { AUTH_URL, AUTH_KEY } from './auth.js';

const SB_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
const SB_NET_ERROR = '서버에 연결할 수 없어요';
const SB_JOIN_TIMEOUT_MS = 10000;
let sbClientPromise = null;

function sbClient() {
  if (!sbClientPromise) {
    sbClientPromise = (async () => {
      const mod = await import(SB_CDN);
      return mod.createClient(AUTH_URL, AUTH_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
        realtime: { params: { eventsPerSecond: 30 } },
      });
    })();
    sbClientPromise.catch(() => { sbClientPromise = null; }); // allow a retry later
  }
  return sbClientPromise;
}

export function createSupabaseTransport() {
  const msgFns = [];
  const presFns = [];
  const statusFns = [];
  let client = null;
  let ch = null;

  const emitPresence = () => {
    if (!ch) return;
    const state = ch.presenceState();
    const list = [];
    for (const key of Object.keys(state)) {
      const m = state[key] && state[key][0];
      if (m) list.push({ id: key, nickname: m.nickname, tabId: m.tabId, joinedAt: m.joinedAt });
    }
    presFns.forEach((f) => f(list));
  };

  return {
    async join(room, me) {
      try { client = await sbClient(); } catch { throw new Error(SB_NET_ERROR); }
      ch = client.channel('room:' + room, {
        config: { presence: { key: me.id }, broadcast: { self: false, ack: false } },
      });
      ch.on('broadcast', { event: 'm' }, (msg) => {
        const p = msg && msg.payload;
        if (p && typeof p.t === 'string') msgFns.forEach((f) => f(p.t, p.p));
      });
      ch.on('presence', { event: 'sync' }, emitPresence);
      const current = ch;
      const meta = { nickname: me.nickname, tabId: me.tabId, joinedAt: me.joinedAt };
      const status = (s) => statusFns.forEach((f) => { try { f(s); } catch { /* ignore */ } });
      let joined = false;
      await new Promise((res, rej) => {
        let settled = false;
        const finish = (err) => { if (settled) return; settled = true; clearTimeout(timer); if (err) rej(err); else res(); };
        const timer = setTimeout(() => finish(new Error(SB_NET_ERROR)), SB_JOIN_TIMEOUT_MS);
        current.subscribe(async (s) => {
          if (joined) { // after the join: report trouble / recovery (ignore our own leave)
            if (ch !== current) return;
            if (s === 'SUBSCRIBED') {
              status('connected');
              Promise.resolve().then(() => current.track(meta)).catch(() => { /* presence resyncs later */ });
            } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') status('reconnecting');
            return;
          }
          if (s === 'SUBSCRIBED') {
            try {
              await current.track(meta);
              joined = true;
              finish();
            } catch { finish(new Error(SB_NET_ERROR)); }
          } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') {
            finish(new Error(SB_NET_ERROR));
          }
        });
      }).catch((e) => {
        try { Promise.resolve(client.removeChannel(current)).catch(() => {}); } catch { /* ignore */ }
        if (ch === current) ch = null;
        throw e;
      });
    },
    leave() {
      if (!ch) return;
      const c = ch;
      ch = null;
      try { Promise.resolve(c.untrack()).catch(() => {}); } catch { /* ignore */ }
      try { Promise.resolve(client.removeChannel(c)).catch(() => {}); } catch { /* ignore */ }
    },
    send(type, payload) {
      if (!ch) return;
      const r = ch.send({ type: 'broadcast', event: 'm', payload: { t: type, p: payload } });
      if (r && typeof r.catch === 'function') r.catch(() => { /* dropped; snapshots resend, joins retry */ });
    },
    onMessage(fn) { msgFns.push(fn); },
    onPresence(fn) { presFns.push(fn); },
    onStatus(fn) { statusFns.push(fn); },
  };
}
