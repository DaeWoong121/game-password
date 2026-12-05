// Supabase Realtime transport (same interface as net-fake.js): channel `room:{CODE}`,
// presence keyed by connection id, broadcast with self:false. Not unit-tested (no network here).
// Top-level names are sb*/SB_* (bundling rule R3).
import { AUTH_URL, AUTH_KEY } from './auth.js';

const SB_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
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
      await new Promise((res, rej) => {
        let settled = false;
        const finish = (err) => { if (settled) return; settled = true; clearTimeout(timer); if (err) rej(err); else res(); };
        const timer = setTimeout(() => finish(new Error(SB_NET_ERROR)), SB_JOIN_TIMEOUT_MS);
        current.subscribe(async (status) => {
          if (status === 'SUBSCRIBED') {
            try {
              await current.track({ nickname: me.nickname, tabId: me.tabId, joinedAt: me.joinedAt });
              finish();
            } catch { finish(new Error(SB_NET_ERROR)); }
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            finish(new Error(SB_NET_ERROR));
          }
        });
      }).catch((e) => {
        try { client.removeChannel(current); } catch { /* ignore */ }
        if (ch === current) ch = null;
        throw e;
      });
    },
    leave() {
      if (!ch) return;
      const c = ch;
      ch = null;
      try { c.untrack(); } catch { /* ignore */ }
      try { client.removeChannel(c); } catch { /* ignore */ }
    },
    send(type, payload) {
      if (!ch) return;
      const r = ch.send({ type: 'broadcast', event: 'm', payload: { t: type, p: payload } });
      if (r && typeof r.catch === 'function') r.catch(() => { /* dropped; snapshots resend, joins retry */ });
    },
    onMessage(fn) { msgFns.push(fn); },
    onPresence(fn) { presFns.push(fn); },
  };
}
