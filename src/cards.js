// Interference cards (spec §5.3): the card list, the per-player deck, dealing, playing a card
// and applying a received one. Pure functions over the battle player P (P.cards), node-testable.
// Trust model (spec §5.7): the attacker only sends {cid, card, target}; the TARGET applies the
// effect to its own P. 도둑: the target takes 15% of its own gold and sends it back as a `pay`
// event that the attacker adds once. Every application is idempotent by the card id (cid) kept
// in P.cards.seen, so a room replay or a refresh restore never applies a card twice.
// Top-level names are cd*/CD_* plus the public CARDS / playCard / applyCard / applyPay (R3).

export const CD_DEAL_MS = 45000; // one card per player every 45 s of round time
export const CD_HAND_MAX = 3; // a card dealt to a full hand is lost
export const CD_SHIELD_MS = 30000;
export const CD_CONFUSE_MS = 10000;
export const CD_CONFUSE_MULT = 0.5; // click damage while confused
export const CD_CURSE_ADD = 0.20; // destroy chance +20%p on the next attempt
export const CD_HAMMER_MIN = 0.10; // hammer: drop -> destroy, destroy x2 but at least +10%p
export const CD_THEFT = 0.15;
export const CD_BLESS_CAP_LV = 20; // from +20 a blessing only adds CD_BLESS_ADD
export const CD_BLESS_ADD = 0.30;
const CD_SEEN_MAX = 200;

// kind: 'attack' (played on someone else, the target applies it) or 'self' (applied at once).
// modes: which room modes deal it (Task 7 adds the team-only 수호 with modes ['team']).
// weight: share of the deck. short: hand-card text, desc: tooltip, hit: what the target is told.
export const CARDS = {
  curse: { id: 'curse', name: '저주', kind: 'attack', weight: 20, modes: ['solo', 'team'], color: '#c08aff',
    short: '다음 강화 파괴 +20%p', desc: '대상의 다음 강화 파괴 확률 +20%p', hit: '다음 강화 파괴 확률 +20%p' },
  thief: { id: 'thief', name: '도둑', kind: 'attack', weight: 18, modes: ['solo', 'team'], color: '#ffd23a',
    short: '골드 15% 훔치기', desc: '대상 골드의 15%를 훔쳐요', hit: '골드 15%를 빼앗겼어요' },
  confuse: { id: 'confuse', name: '혼란', kind: 'attack', weight: 16, modes: ['solo', 'team'], color: '#6ad8ff',
    short: '10초 클릭 피해 절반', desc: '대상의 클릭 피해 10초간 절반', hit: '10초간 클릭 피해 절반' },
  hammer: { id: 'hammer', name: '망치 고장', kind: 'attack', weight: 14, modes: ['solo', 'team'], color: '#ff8a3a',
    short: '다음 실패 시 파괴 (확률 2배)', desc: '대상의 다음 강화: 하락 대신 파괴 (파괴 확률 2배)', hit: '다음 강화 실패 시 하락 대신 파괴 위험 (파괴 확률 2배)' },
  shield: { id: 'shield', name: '방패', kind: 'self', weight: 16, modes: ['solo', 'team'], color: '#7cf08a',
    short: '30초 공격 카드 무효', desc: '30초간 내가 받는 공격 카드 무효' },
  bless: { id: 'bless', name: '축복', kind: 'self', weight: 16, modes: ['solo', 'team'], color: '#fff2a0',
    short: '다음 강화 확정 성공', desc: '내 다음 강화 확정 성공 (+20부터는 성공률 +30%p)' },
};

/** Card ids dealt in a room mode. @returns {string[]} */
export function cdCardsFor(mode = 'solo') {
  return Object.keys(CARDS).filter((id) => CARDS[id].modes.includes(mode));
}

/** Card state of P, created on first use (saves from before cards still load). */
export function cdState(P) {
  if (!P.cards) P.cards = cdNew();
  if (P.stats && P.stats.attacks == null) P.stats.attacks = 0;
  return P.cards;
}
export function cdNew(mode = 'solo') {
  return { mode, hand: [], dealt: 0, played: 0, seen: [], curse: 0, hammer: 0, bless: 0, shieldUntil: 0, confuseUntil: 0 };
}

// k-th card of the deck of a player seed (P.seed = room seed + player id): a hash, no rng state,
// so the hand is the same after a refresh and nobody's deck depends on their actions.
export function cdDeckCard(seed, k, mode = 'solo') {
  let h = Math.imul((seed >>> 0) ^ 0x5BD1E995, 0x9E3779B1) ^ Math.imul(k + 1, 0x85EBCA77);
  h = Math.imul(h ^ (h >>> 16), 0x7FEB352D);
  h = Math.imul(h ^ (h >>> 15), 0x846CA68B);
  const u = ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  const ids = cdCardsFor(mode);
  const total = ids.reduce((a, id) => a + CARDS[id].weight, 0);
  let x = u * total;
  for (const id of ids) { x -= CARDS[id].weight; if (x < 0) return id; }
  return ids[ids.length - 1];
}

/** Deal every card due by P.time. @returns {{type:'deal', card, lost:boolean}[]} */
export function cdDeal(P) {
  const c = cdState(P);
  const events = [];
  const due = Math.floor(P.time / CD_DEAL_MS);
  while (c.dealt < due) {
    const card = cdDeckCard(P.seed, c.dealt, c.mode);
    const lost = c.hand.length >= CD_HAND_MAX;
    if (!lost) c.hand.push({ k: c.dealt, card });
    c.dealt++;
    events.push({ type: 'deal', card, lost });
  }
  return events;
}
/** ms of round time until the next card. */
export function cdNextDealIn(P) { return (cdState(P).dealt + 1) * CD_DEAL_MS - P.time; }

export function cdShielded(P) { return cdState(P).shieldUntil > P.time; }
export function cdConfused(P) { return cdState(P).confuseUntil > P.time; }
export function cdClickMult(P) { return cdConfused(P) ? CD_CONFUSE_MULT : 1; }

/** Odds of the next enhance with pending curse / hammer / blessing.
 * - 저주: destroy +20%p, taken from the drop chance first, then from success.
 * - 망치 고장 (only on an attempt that can drop): min(drop, max(destroy, 10%p)) of the drop chance
 *   becomes destroy, i.e. destroy x2 (at least +10%p); otherwise it waits for such an attempt.
 * - 축복 (only on an attempt that is not already sure): below +20 a sure success (beats curse
 *   and hammer); from +20 success +30%p, taken from drop first, then destroy.
 * @returns {{odds:{success,down,destroy}, use:{curse,hammer,bless}}} use = what the attempt uses up */
export function cdOdds(P, o, lv = 0) {
  const c = cdState(P);
  let { success, down, destroy } = o;
  const use = { curse: false, hammer: false, bless: false };
  if (c.curse > 0) {
    const add = Math.min(CD_CURSE_ADD, 1 - destroy);
    const fromDown = Math.min(down, add);
    down -= fromDown; success -= add - fromDown; destroy += add;
    use.curse = true;
  }
  if (c.hammer > 0 && down > 0) {
    const extra = Math.min(down, Math.max(destroy, CD_HAMMER_MIN));
    down -= extra; destroy += extra;
    use.hammer = true;
  }
  if (c.bless > 0 && success < 1) {
    use.bless = true;
    if (lv < CD_BLESS_CAP_LV) { success = 1; down = 0; destroy = 0; }
    else {
      success = Math.min(1, success + CD_BLESS_ADD);
      let over = success + down + destroy - 1;
      const d = Math.min(down, Math.max(0, over)); down -= d; over -= d;
      if (over > 0) destroy -= over;
    }
  }
  return { odds: { success, down: Math.max(0, down), destroy: Math.max(0, destroy) }, use };
}
export function cdConsume(P, use) {
  const c = cdState(P);
  for (const k of ['curse', 'hammer', 'bless']) if (use[k] && c[k] > 0) c[k]--;
}

/** Play hand card `index`. Attack cards need a target id (another player); self cards apply now.
 * @returns {{ok:true, card, event:{type:'card', data:{cid, card, target}}} | {ok:false, reason:'card'|'target'}}
 * Send event with room.sendEvent(event.type, event.data). */
export function playCard(P, index, targetId) {
  const c = cdState(P);
  const h = c.hand[index];
  if (!h || !CARDS[h.card]) return { ok: false, reason: 'card' };
  const def = CARDS[h.card];
  if (def.kind === 'attack' && (targetId == null || targetId === '')) return { ok: false, reason: 'target' };
  c.hand.splice(index, 1);
  const cid = `${(P.seed >>> 0).toString(36)}.${c.played++}`;
  if (def.kind === 'attack') P.stats.attacks++;
  else if (h.card === 'shield') c.shieldUntil = Math.max(c.shieldUntil, P.time) + CD_SHIELD_MS;
  else if (h.card === 'bless') c.bless++;
  return { ok: true, card: h.card, event: { type: 'card', data: { cid, card: h.card, target: def.kind === 'attack' ? targetId : null } } };
}

function cdRemember(c, key) {
  if (c.seen.includes(key)) return false;
  c.seen.push(key);
  if (c.seen.length > CD_SEEN_MAX) c.seen.splice(0, c.seen.length - CD_SEEN_MAX);
  return true;
}

/** Apply a received room event {id, from, type:'card', data:{cid, card, target}} to my P.
 * @returns {{status:'applied'|'blocked'|'dup'|'ignored', card?, amount?, reply:{type,data}|null, payEvent?}}
 * reply (send it with room.sendEvent): 'pay' {ref, to, by, card, amount} for a theft,
 * 'cardres' {ref, to, by, card, blocked:true} when my shield blocked it. */
export function applyCard(P, ev, myId) {
  const d = (ev && ev.data) || {};
  const def = CARDS[d.card];
  if (!def || def.kind !== 'attack') return { status: 'ignored', reply: null };
  if (myId != null && d.target !== myId) return { status: 'ignored', reply: null };
  const c = cdState(P);
  const key = String(d.cid || ev.id);
  if (!cdRemember(c, key)) return { status: 'dup', card: d.card, reply: null };
  const base = { ref: key, to: ev.from, by: myId ?? d.target, card: d.card };
  if (cdShielded(P)) return { status: 'blocked', card: d.card, reply: { type: 'cardres', data: { ...base, blocked: true } } };
  if (d.card === 'curse') c.curse++;
  else if (d.card === 'hammer') c.hammer++;
  else if (d.card === 'confuse') c.confuseUntil = Math.max(c.confuseUntil, P.time) + CD_CONFUSE_MS;
  else if (d.card === 'thief') {
    const amount = Math.max(0, Math.floor(P.gold * CD_THEFT));
    P.gold -= amount;
    const reply = { type: 'pay', data: { ...base, amount } };
    return { status: 'applied', card: d.card, amount, reply, payEvent: reply };
  }
  return { status: 'applied', card: d.card, reply: null };
}

/** Attacker side of a theft: add a `pay` event {ref, to, amount} once. @returns {{status:'applied'|'dup'|'ignored', amount?}} */
export function applyPay(P, ev, myId) {
  const d = (ev && ev.data) || {};
  if (myId != null && d.to !== myId) return { status: 'ignored' };
  const amount = Number(d.amount);
  if (!(amount >= 0) || !Number.isFinite(amount)) return { status: 'ignored' };
  if (!cdRemember(cdState(P), 'pay:' + String(d.ref || ev.id))) return { status: 'dup' };
  P.gold += amount;
  return { status: 'applied', amount };
}
