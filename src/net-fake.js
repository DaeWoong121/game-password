// Fake transports implementing the Transport interface used by net.js:
//   join(room, me:{id, nickname, tabId, joinedAt}) -> Promise   (me.id = connection id, presence key)
//   leave(); send(type, payload); onMessage(fn(type, payload)); onPresence(fn(list of me-objects))
// Broadcasts never reach the sender (like Supabase broadcast self:false); presence lists include self.
// Top-level names are fake*/FAKE_* (bundling rule R3).

const fakeSleepTimer = (fn, ms) => setTimeout(fn, ms);

// In-process bus for node tests. Delivery control:
//   bus.intercept = (msg, target) => [delaysMs]   ([] drops, [0, 50] duplicates, different delays reorder)
//   bus.onSend = (msg) => {}   bus.log = every message sent   bus.replay(filter) re-sends logged messages
//   bus.setPresenceFilter((member, viewer) => bool)  hide members from some viewers (presence blip)
// msg = { type, payload, from(connId), room }.
export function createMemoryBus() {
  const rooms = new Map(); // room code -> Map(connId -> transport state)
  const bus = { intercept: null, onSend: null, presenceFilter: null, log: [], transport: fakeMemTransport, replay, rooms, setPresenceFilter };

  function setPresenceFilter(fn) {
    bus.presenceFilter = fn || null;
    for (const code of rooms.keys()) presence(code);
  }

  function presence(code) {
    const m = rooms.get(code);
    if (!m) return;
    const list = [...m.values()].map((t) => ({ ...t.me }));
    for (const t of m.values()) {
      fakeSleepTimer(() => {
        if (!t.alive) return;
        const seenBy = bus.presenceFilter ? list.filter((o) => bus.presenceFilter(o, t.me)) : list;
        t.presFns.forEach((f) => f(seenBy.map((o) => ({ ...o }))));
      }, 0);
    }
  }
  function deliver(msg) {
    const m = rooms.get(msg.room);
    if (!m) return;
    for (const t of m.values()) {
      if (t.me.id === msg.from) continue;
      const delays = bus.intercept ? bus.intercept(msg, t) : [0];
      for (const ms of delays) {
        fakeSleepTimer(() => {
          if (t.alive && !t.muted) t.msgFns.forEach((f) => f(msg.type, JSON.parse(JSON.stringify(msg.payload))));
        }, ms);
      }
    }
  }
  function replay(filter) {
    for (const msg of bus.log.filter(filter || (() => true))) deliver(msg);
  }
  function fakeMemTransport() {
    const t = { alive: false, muted: false, room: null, me: null, msgFns: [], presFns: [], statusFns: [] };
    return {
      async join(room, me) {
        t.room = room; t.me = { ...me }; t.alive = true;
        if (!rooms.has(room)) rooms.set(room, new Map());
        rooms.get(room).set(me.id, t);
        presence(room);
      },
      leave() { // also what a page unload looks like to the others
        if (!t.alive) return;
        t.alive = false;
        const m = rooms.get(t.room);
        if (m) { m.delete(t.me.id); if (!m.size) rooms.delete(t.room); }
        presence(t.room);
      },
      mute(on = true) { t.muted = !!on; }, // dead socket that presence still lists (test hook)
      status(s) { t.statusFns.forEach((f) => f(s)); }, // 'reconnecting' | 'connected' (test hook)
      onStatus(fn) { t.statusFns.push(fn); },
      send(type, payload) {
        if (!t.alive) return;
        const msg = { type, payload, from: t.me.id, room: t.room };
        bus.log.push(msg);
        if (bus.onSend) bus.onSend(msg);
        if (!t.muted) deliver(msg);
      },
      onMessage(fn) { t.msgFns.push(fn); },
      onPresence(fn) { t.presFns.push(fn); },
    };
  }
  return bus;
}

// Browser multi-tab fake (`?fake`): BroadcastChannel per room. Presence = heartbeats; a member
// whose heartbeat is older than timeoutMs counts as gone (covers closed tabs), "bye" on leave/pagehide.
export function createBroadcastTransport(opts = {}) {
  const hbMs = opts.heartbeatMs || 1000;
  const timeoutMs = opts.timeoutMs || 3000;
  const msgFns = [];
  const presFns = [];
  const seen = new Map(); // connId -> { me, at }
  let ch = null;
  let me = null;
  let timer = null;
  let lastKey = '';
  let onHide = null;

  const emit = (force) => {
    const now = Date.now();
    for (const [id, v] of seen) if (id !== me.id && now - v.at > timeoutMs) seen.delete(id);
    const list = [...seen.values()].map((v) => ({ ...v.me }));
    const key = list.map((x) => x.id).sort().join(',');
    if (!force && key === lastKey) return;
    lastKey = key;
    presFns.forEach((f) => f(list));
  };
  const beat = () => { if (ch) ch.postMessage({ k: 'hb', me }); };

  return {
    async join(room, who) {
      if (typeof BroadcastChannel !== 'function') throw new Error('BroadcastChannel unavailable');
      me = { ...who };
      ch = new BroadcastChannel('fake-room:' + room);
      seen.set(me.id, { me, at: Date.now() });
      ch.onmessage = (e) => {
        const d = e.data || {};
        if (d.k === 'hb' || d.k === 'hello') {
          const isNew = !seen.has(d.me.id);
          seen.set(d.me.id, { me: d.me, at: Date.now() });
          if (d.k === 'hello') beat();
          if (isNew) emit();
        } else if (d.k === 'bye') {
          if (seen.delete(d.id)) emit();
        } else if (d.k === 'msg') {
          msgFns.forEach((f) => f(d.type, d.payload));
        }
      };
      ch.postMessage({ k: 'hello', me });
      timer = setInterval(() => { beat(); emit(); }, hbMs);
      if (typeof addEventListener === 'function') {
        onHide = () => { if (ch) ch.postMessage({ k: 'bye', id: me.id }); };
        addEventListener('pagehide', onHide);
      }
      emit(true);
    },
    leave() {
      if (!ch) return;
      ch.postMessage({ k: 'bye', id: me.id });
      clearInterval(timer);
      if (onHide && typeof removeEventListener === 'function') removeEventListener('pagehide', onHide);
      ch.close();
      ch = null;
    },
    send(type, payload) { if (ch) ch.postMessage({ k: 'msg', type, payload }); },
    onMessage(fn) { msgFns.push(fn); },
    onPresence(fn) { presFns.push(fn); },
  };
}
