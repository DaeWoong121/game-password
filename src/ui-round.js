// Round screen: canvas (forge + hunting ground), enhance / gacha / 보관함 panels, top bar
// (timer, my rank, gold), live opponent cards and the notification feed.
// Top-level names are rd*/RD_* (bundling rule R3).
import { RARITIES, RARITY_RANK, TRAIT_LABELS, BARE_ATK, INV_MAX, MAX_LV, enhanceCost, autoCost, autoRate, sellPrice, weaponById } from './balance.js';
import { equippedItem, spawnMonster, itemPower } from './logic.js';
import { ticketCost } from './gacha.js';
import { clickPlayer, enhance, pull, buyTickets, sell, equip, buyAuto, weaponScore, rankPlayers, rankTeams, battleOdds } from './battle.js';
import { CARDS, CD_HAND_MAX, playCard, applyCard, applyPay, cdNextDealIn, cdState, sendGift, applyGift, cdGiftReadyIn } from './cards.js';
import { formatNum } from './format.js';
import { SPRITES } from './sprites.js';
import { createRenderer, gachaTimeline, MONSTER_POS, VIEW_W, VIEW_H } from './render.js';
import { plAdvance, plSnapshot, plShareable, plFeedLine, plFeedLog, plFeedAdd, plFeedSent, plFeedNew, plCardLine, plClickGate, PL_CLICK_MAX, plClock, plWeaponName, plRarityOf,
  plTeam, plCanTarget, plTargetIds } from './play.js';

const rd$ = (id) => document.getElementById(id);
const RD_FEED_MAX = 40;
const RD_FINAL_MS = 30000;
const RD_UI_MS = 150; // DOM refresh period
const RD_TICK_MS = 250; // game logic + snapshot period (a timer: keeps running in background tabs, ~1/s)

// Weapon sprite as a 1x PNG data URL (crisp with image-rendering: pixelated).
const RD_ICONS = new Map();
export function rdSpriteURL(spriteId) {
  let u = RD_ICONS.get(spriteId);
  if (u) return u;
  const s = SPRITES[spriteId] || SPRITES.fist;
  const c = document.createElement('canvas');
  c.width = s.w; c.height = s.h;
  const x = c.getContext('2d');
  s.rows.forEach((row, y) => { for (let i = 0; i < s.w; i++) { const ch = row[i]; if (ch !== '.') { x.fillStyle = s.pal[ch]; x.fillRect(i, y, 1, 1); } } });
  u = c.toDataURL();
  RD_ICONS.set(spriteId, u);
  return u;
}
export function rdWeaponIcon(id) {
  const w = id ? weaponById(id) : null;
  const img = document.createElement('img');
  img.src = rdSpriteURL(w ? w.spriteId : 'fist');
  img.alt = w ? w.name : '맨손';
  return img;
}
function rdEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const rdPct = (x) => `${Math.round(x * 1000) / 10}%`;
// Korean particle after a word: rdJosa('저주', '을', '를') -> '저주를'.
function rdJosa(w, withBatchim, without) {
  const c = String(w).charCodeAt(String(w).length - 1);
  const has = c >= 0xAC00 && c <= 0xD7A3 && (c - 0xAC00) % 28 !== 0;
  return w + (has ? withBatchim : without);
}

// Real-time sound schedule of a gacha opening (sword-forge uiRevealSchedule).
function rdRevealSchedule(results) {
  const tl = gachaTimeline(results);
  const real = (at) => at + tl.freezes.reduce((s, f, j) => s + (f <= at ? tl.freezeDur[j] : 0), 0);
  const freezes = tl.freezes.map((at, j) => ({ at: real(at) - tl.freezeDur[j], dur: tl.freezeDur[j], rank: tl.freezeRank[j] }));
  const reveals = tl.n > 1 ? tl.reveals.map((at, i) => ({ at: real(at), rank: tl.ranks[i], i })) : [{ at: real(tl.open), rank: tl.ranks[0], i: 0 }];
  return { land: 0.25, open: tl.n > 1 ? tl.open : real(tl.open), freezes, reveals };
}

// deps: { audio, onQuit() }
export function createRoundUI(deps) {
  const audio = deps.audio;
  const canvas = rd$('view');
  const renderer = createRenderer(canvas);
  const fx = renderer.fx;
  let S = null; // { room, round, P, rng, myId, nick }
  let raf = 0, tickTimer = 0, snapForced = 0, started = false, ended = false, lastUi = 0, selUid = null, lastFinal = false;
  let attackClicks = 0, clickHintAt = -Infinity;
  let feedLog = plFeedLog(), feedSeen = new Map(), feedSince = 0; // feed carried in snapshots
  let aim = null; // hand index of the attack / ally card waiting for a target
  let giftAim = null; // gift share waiting for a teammate (team mode, 2+ teammates online)
  const cardLog = { played: 0, received: 0, blocked: 0, paid: 0, sentReplies: 0, guards: 0, giftsSent: 0, giftsGot: 0, giftGold: 0 }; // test hook
  let hitTimer = 0;
  const clickTimes = [];
  const gachaTimers = [];
  const notes = {};

  // ---- layout: integer canvas scale that leaves room for the panels and the side column
  function layout() {
    const W = innerWidth, H = innerHeight;
    const k = Math.max(1, Math.floor(Math.min((W - 12 - 260 - 6) / VIEW_W, (H - 12 - 38 - 12 - 180) / VIEW_H)));
    renderer.resize(VIEW_W * k, VIEW_H * k);
    rd$('rleft').style.width = VIEW_W * k + 4 + 'px';
  }
  addEventListener('resize', () => { if (S) layout(); });

  // ---- feed
  function feed(line, mine) {
    if (!line) return;
    const box = rd$('feed');
    const d = rdEl('div', 'fd' + (mine ? ' mine' : ''), line.text);
    d.style.color = line.color || '';
    box.appendChild(d);
    while (box.children.length > RD_FEED_MAX) box.firstChild.remove();
  }
  function note(id, text, cls, ms = 2500) {
    const el = rd$(id);
    el.textContent = text; el.className = 'msg ' + (cls || '');
    clearTimeout(notes[id]);
    notes[id] = setTimeout(() => { el.textContent = ''; }, ms);
  }
  // My event: shown in my feed; shareable ones ride along in my next snapshot (no extra message).
  function share(type, data) {
    if (type !== 'enh' || plShareable(type, data)) feed(plFeedLine('나', type, data), true);
    plFeedAdd(feedLog, type, data, S.room.hostNow());
  }

  const canAct = () => !!S && started && !ended;
  const gachaBusy = () => fx.gachaActive();

  // ---- hunting input (trusted only; clicks + Space share the 18/s budget)
  function attackInput(e) {
    if (!e.isTrusted || !canAct()) return false;
    const now = performance.now();
    if (!plClickGate(clickTimes, now)) {
      if (now - clickHintAt > 4000) {
        clickHintAt = now;
        fx.floatText(MONSTER_POS.x, 250, `클릭이 너무 빨라요 (초당 ${PL_CLICK_MAX}회까지)`, { color: '#ffb0a0', size: 11, rise: 6, life: 1.4, slot: 'clickHint', z: 2 });
      }
      return false;
    }
    attackClicks++;
    const r = clickPlayer(S.P, S.rng);
    visual(r.events, 'click');
    return true;
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !S) return;
    if (fx.gachaShown()) { e.preventDefault(); skipGacha(); return; }
    if (!renderer.monsterHitTest(e.clientX, e.clientY)) return;
    e.preventDefault();
    attackInput(e);
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointermove', (e) => {
    canvas.style.cursor = fx.gachaShown() || renderer.monsterHitTest(e.clientX, e.clientY) ? 'pointer' : 'default';
  });
  const isSpace = (e) => e.code === 'Space' || e.key === ' ';
  const typing = (t) => !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  document.addEventListener('keydown', (e) => {
    if (!S || !rd$('scrRound').classList.contains('show')) return;
    if (!isSpace(e) || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault(); // no page scroll, no button activation
    if (e.repeat || !e.isTrusted) return;
    if (fx.gachaShown()) { skipGacha(); return; }
    attackInput(e);
  });
  document.addEventListener('keyup', (e) => { if (S && isSpace(e) && !typing(e.target)) e.preventDefault(); });

  // ---- engine events -> fx / sound
  function visual(events, src) {
    for (const ev of events) {
      if (ev.type === 'hit') { fx.damage(ev.dmg, ev.crit); fx.hitMonster(); audio.sfx('hit', ev.crit, src !== 'click'); }
      else if (ev.type === 'kill') { fx.kill(false, ev.gold); audio.sfx('kill', false); }
      else if (ev.type === 'stage') {
        audio.sfx('stage');
        fx.floatText(MONSTER_POS.x, 40, `스테이지 ${ev.stage}!`, { color: '#6ad8ff', size: 14, pop: true, rise: 8, life: 1.4, slot: 'stage', z: 3 });
      }
    }
  }

  // ---- actions
  rd$('enhanceBtn').addEventListener('click', (e) => {
    if (!e.isTrusted || !canAct() || gachaBusy()) return; // no scripted clicks (like hunting)
    if (fx.gachaShown()) fx.gachaSkip();
    const P = S.P, it = equippedItem(P);
    if (!it) { note('enhMsg', '맨손이에요 — 뽑기로 무기를 얻으세요', 'c-bad'); return; }
    const w = weaponById(it.id), oldLv = it.lv;
    const r = enhance(P, S.rng);
    if (r.result === 'max') { note('enhMsg', '이미 최대 강화예요', 'c-dim'); return; }
    if (r.result === 'nogold') { note('enhMsg', '골드가 부족해요 — 사냥하세요', 'c-bad'); return; }
    if (r.result === 'success') {
      fx.success(r.lv); audio.sfx('success', r.lv);
      note('enhMsg', `강화 성공! +${oldLv} → +${r.lv}`, 'c-ok');
      share('enh', { id: w.id, lv: r.lv });
    } else if (r.result === 'down') {
      fx.down(r.lv); audio.sfx('down');
      note('enhMsg', `강화 실패… +${oldLv} → +${r.lv}`, 'c-down');
    } else if (r.result === 'guard') {
      audio.sfx('equip');
      note('enhMsg', `수호가 파괴를 막았어요! +${oldLv} 유지`, 'c-cyan', 4000);
      bigHit('수호!', `+${oldLv} ${w.name} 파괴를 막았어요`, '', CARDS.guard.color, true);
      feed({ text: `수호 발동: +${oldLv} ${w.name} 파괴를 막음`, color: CARDS.guard.color }, true);
    } else {
      const ev = r.events[0];
      fx.shatter(w.spriteId); audio.sfx('destroy');
      const next = ev.equipped ? `${plWeaponName(ev.equipped.id)} +${ev.equipped.lv} 자동 장착` : '맨손이 됐어요';
      note('enhMsg', `+${oldLv} ${w.name} 파괴… ${next}`, 'c-bad', 4000);
      share('destroy', { id: w.id, lv: oldLv });
      if (ev.refund > 0) feed({ text: `파괴 환급 +${formatNum(ev.refund)}G (${w.name} 특성)`, color: '#c08aff' }, true);
      if (selUid != null && !P.inv.some((x) => x.uid === selUid)) selUid = null;
    }
    acted();
  });

  function clearGachaSounds() { for (const t of gachaTimers.splice(0)) clearTimeout(t); }
  function skipGacha() {
    if (!fx.gachaShown()) return;
    if (fx.gachaActive()) clearGachaSounds();
    fx.gachaSkip();
  }
  function doPull(n) {
    if (!canAct() || fx.gachaShown()) { if (fx.gachaShown()) skipGacha(); return; }
    const P = S.P, wasBare = !equippedItem(P);
    const r = pull(P, n, S.rng);
    if (!r.ok) { note('gachaMsg', '뽑기권이 부족해요 — 골드로 구매하세요', 'c-bad'); return; }
    const results = r.items.map((it) => ({ id: it.id, rarity: weaponById(it.id).rarity }));
    fx.gacha(results);
    clearGachaSounds();
    const sc = rdRevealSchedule(results), at = (s, f) => gachaTimers.push(setTimeout(f, s * 1000));
    at(sc.land, () => audio.sfx('chestLand'));
    at(sc.open, () => audio.sfx('chestOpen'));
    for (const f of sc.freezes) at(f.at, () => audio.sfx('riser', f.dur, f.rank >= RARITIES.length - 1));
    for (const x of sc.reveals) at(x.at, () => audio.sfx('reveal', x.rank, x.i));
    const best = r.items.reduce((b, it) => (RARITY_RANK[weaponById(it.id).rarity] > RARITY_RANK[weaponById(b.id).rarity] ? it : b), r.items[0]);
    const R = plRarityOf(best.id);
    const eq = equippedItem(P);
    const ep = eq ? itemPower(eq) : 0;
    const stronger = r.items.some((x) => x !== eq && P.inv.includes(x) && itemPower(x) > ep);
    const auto = (wasBare && eq ? ` · ${plWeaponName(eq.id)} 장착` : '') + (stronger ? ' · 더 센 무기! 보관함에서 장착 ▶' : '');
    note('gachaMsg', (r.items.length > 1 ? `${r.items.length}개! 최고 ${R.name} ${plWeaponName(best.id)}` : `${R.name} ${plWeaponName(best.id)}`) + auto, '', 5000);
    rd$('gachaMsg').style.color = R.color;
    share('pull', { id: best.id, n: r.items.length });
    if (r.sold.length) share('autosell', { items: r.sold });
    acted();
  }
  rd$('pull1').addEventListener('click', (e) => { if (e.isTrusted) doPull(1); });
  rd$('pull10').addEventListener('click', (e) => { if (e.isTrusted) doPull(10); });
  function doBuy(n) {
    if (!canAct()) return;
    const cost = ticketCost(S.P, n);
    if (!buyTickets(S.P, n)) { note('gachaMsg', '골드가 부족해요', 'c-bad'); return; }
    audio.sfx('ticket');
    note('gachaMsg', `뽑기권 ${n}장 구매! (−${formatNum(cost)}G)`, 'c-gold');
    acted();
  }
  rd$('buy1').addEventListener('click', (e) => { if (e.isTrusted) doBuy(1); });
  rd$('buy10').addEventListener('click', (e) => { if (e.isTrusted) doBuy(10); });
  rd$('autoBtn').addEventListener('click', (e) => {
    if (!e.isTrusted || !canAct()) return;
    if (buyAuto(S.P)) { audio.sfx('buy'); note('gachaMsg', `자동 공격 Lv ${S.P.autoLv}!`, 'c-cyan'); acted(); }
    else note('gachaMsg', '골드가 부족해요', 'c-bad');
  });
  rd$('inv').addEventListener('click', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell || !cell.dataset.uid || !S) return;
    selUid = Number(cell.dataset.uid);
    refresh(true);
  });
  rd$('equipBtn').addEventListener('click', () => {
    if (!canAct() || selUid == null || gachaBusy()) return;
    if (equip(S.P, selUid)) { audio.sfx('equip'); acted(); }
  });
  rd$('sellBtn').addEventListener('click', () => {
    if (!canAct() || selUid == null || gachaBusy()) return;
    const it = S.P.inv.find((x) => x.uid === selUid);
    const r = sell(S.P, selUid);
    if (r.ok) {
      audio.sfx('sell');
      note('enhMsg', `${plWeaponName(it.id)} +${it.lv} 판매 · +${formatNum(r.gold)}G`, 'c-gold');
      selUid = null; acted();
    }
  });
  rd$('soundBtn').addEventListener('click', () => {
    const on = audio.toggle();
    rd$('soundBtn').textContent = on ? '소리 켬' : '소리 끔';
    rd$('soundBtn').classList.toggle('on', on);
  });
  rd$('quitBtn').addEventListener('click', () => {
    if (S && started && !ended && !confirm('라운드 중이에요. 나가도 같은 코드로 다시 들어오면 이어서 할 수 있어요. 나갈까요?')) return;
    deps.onQuit();
  });

  // ---- DOM refresh
  let lastKey = '';
  function refresh(force) {
    if (!S) return;
    const P = S.P, it = equippedItem(P), act = canAct();
    rd$('goldTop').querySelector('b').textContent = formatNum(P.gold);
    // enhance panel
    const w = it ? weaponById(it.id) : null, R = it ? plRarityOf(it.id) : null;
    const nameEl = rd$('enhName');
    nameEl.textContent = '';
    if (it) { nameEl.appendChild(rdEl('span', 'plus', `+${it.lv}`)); nameEl.appendChild(document.createTextNode(w.name)); nameEl.style.color = R.color; }
    else { nameEl.textContent = '맨손'; nameEl.style.color = ''; }
    rd$('enhAtk').textContent = `공격력 ${formatNum(weaponScore(P))}`;
    const sub = rd$('enhSub');
    sub.textContent = '';
    if (it) {
      sub.appendChild(rdEl('span', null, R.name));
      for (const t of w.traits) sub.appendChild(rdEl('span', null, TRAIT_LABELS[t.type](t.value)));
    } else sub.appendChild(rdEl('span', null, '뽑기로 무기를 얻으세요'));
    const o = it && it.lv < MAX_LV ? battleOdds(P) : { success: 0, down: 0, destroy: 0 };
    rd$('barS').style.width = rdPct(o.success); rd$('barD').style.width = rdPct(o.down); rd$('barX').style.width = rdPct(o.destroy);
    rd$('oS').textContent = rdPct(o.success); rd$('oD').textContent = rdPct(o.down);
    rd$('oX').textContent = rdPct(o.destroy) + (cdState(P).guard > 0 && o.destroy > 0 ? ' 수호' : '');
    const cost = it && it.lv < MAX_LV ? enhanceCost(it.lv) : 0;
    rd$('enhCost').textContent = it ? (it.lv >= MAX_LV ? '최대' : `${formatNum(cost)}G`) : '-';
    rd$('enhanceBtn').disabled = !act || !it || it.lv >= MAX_LV || P.gold < cost;
    // gacha panel
    rd$('tickets').textContent = P.tickets;
    rd$('pull1').disabled = !act || P.tickets < 1;
    rd$('pull10').disabled = !act || P.tickets < 10;
    const c1 = ticketCost(P, 1), c10 = ticketCost(P, 10);
    rd$('buy1c').textContent = `${formatNum(c1)}G`; rd$('buy10c').textContent = `${formatNum(c10)}G`;
    rd$('buy1').disabled = !act || P.gold < c1; rd$('buy10').disabled = !act || P.gold < c10;
    const ac = autoCost(P.autoLv);
    rd$('autoBtn').textContent = `자동 공격 Lv ${P.autoLv} → ${P.autoLv + 1} (초당 ${Math.round(autoRate(P.autoLv + 1) * 10) / 10}회) · ${formatNum(ac)}G`;
    rd$('autoBtn').disabled = !act || P.gold < ac;
    // inventory (rebuilt only when it changed)
    const key = P.inv.map((x) => `${x.uid}:${x.lv}`).join(',') + '|' + P.equip + '|' + selUid;
    if (force || key !== lastKey) {
      lastKey = key;
      const box = rd$('inv');
      box.textContent = '';
      for (let i = 0; i < INV_MAX; i++) {
        const x = P.inv[i];
        if (!x) { box.appendChild(rdEl('div', 'cell empty')); continue; }
        const c = rdEl('div', 'cell' + (x.uid === P.equip ? ' eq' : '') + (x.uid === selUid ? ' sel' : ''));
        c.dataset.uid = x.uid;
        c.style.setProperty('--rc', plRarityOf(x.id).color);
        c.title = `${plWeaponName(x.id)} +${x.lv}`;
        c.appendChild(rdWeaponIcon(x.id));
        if (x.lv) c.appendChild(rdEl('span', 'lv', `+${x.lv}`));
        box.appendChild(c);
      }
      rd$('invCount').textContent = `${P.inv.length}/${INV_MAX}`;
      const sel = P.inv.find((x) => x.uid === selUid);
      const info = rd$('invInfo');
      info.textContent = '';
      if (sel) {
        const sw = weaponById(sel.id), sr = plRarityOf(sel.id);
        const b = rdEl('b', null, `+${sel.lv} ${sw.name}`); b.style.color = sr.color;
        info.appendChild(b);
        info.appendChild(rdEl('div', null, `${sr.name} · 공격력 ${formatNum(Math.round(itemPower(sel)))}`));
        info.appendChild(rdEl('div', null, sw.traits.map((t) => TRAIT_LABELS[t.type](t.value)).join(' · ')));
        rd$('sellBtn').textContent = `판매 ${formatNum(sellPrice(sel.id, sel.lv))}G`;
      } else {
        info.textContent = P.inv.length ? '무기를 눌러 특성 보기' : '보관함이 비었어요';
        rd$('sellBtn').textContent = '판매';
      }
    }
    const sel = P.inv.find((x) => x.uid === selUid);
    rd$('equipBtn').disabled = !act || !sel || sel.uid === P.equip;
    rd$('sellBtn').disabled = !act || !sel || sel.uid === P.equip;
    renderCards();
    renderHand();
  }

  // ---- interference cards: hand, targeting, received attacks
  const nickOf = (id) => {
    if (S && id === S.myId) return '나';
    const p = S ? S.room.players.find((x) => x.id === id) : null;
    return p ? p.nickname : '누군가';
  };
  const teamOf = (id) => { const p = S ? S.room.players.find((x) => x.id === id) : null; return p ? p.team : null; };
  const mode = () => (S ? S.mode : 'solo');
  // What I am aiming: 'attack' | 'ally' (a hand card) | 'gift' | null.
  function aimKind() {
    if (aim != null) { const h = S && cdState(S.P).hand[aim]; return h ? CARDS[h.card].kind : null; }
    return giftAim != null ? 'gift' : null;
  }
  function setAim(i, share = null) {
    aim = i; giftAim = share;
    const k = aimKind();
    document.body.classList.toggle('aiming', k != null);
    document.body.classList.toggle('friendly', k === 'ally' || k === 'gift');
    handKey = '';
    refresh(true);
  }
  const clearAim = () => { aim = null; giftAim = null; document.body.classList.remove('aiming', 'friendly'); };
  let handKey = '';
  function renderHand() {
    const P = S.P, c = cdState(P), act = canAct();
    if (aim != null && (!act || !c.hand[aim] || CARDS[c.hand[aim].card].kind === 'self')) clearAim();
    if (giftAim != null && (!act || cdGiftReadyIn(P) > 0)) clearAim();
    const ak = aimKind();
    rd$('handNext').textContent = ak === 'gift' ? '보낼 팀원을 고르세요 · Esc 취소' : ak === 'ally' ? '팀원을 고르세요 · Esc 취소' : ak ? '대상을 고르세요 · Esc 취소'
      : !started || ended ? '' : `다음 카드 ${Math.ceil(Math.max(0, cdNextDealIn(P)) / 1000)}초`;
    rd$('handNext').style.color = ak === 'attack' ? '#ff8a7a' : ak ? '#8ab8ff' : '';
    renderGift();
    const key = c.hand.map((h) => h.card).join(',') + '|' + aim + '|' + act;
    if (key !== handKey) {
      handKey = key;
      const box = rd$('hand');
      box.textContent = '';
      for (let i = 0; i < CD_HAND_MAX; i++) {
        const h = c.hand[i];
        if (!h) { const e = rdEl('div', 'hcard empty'); e.appendChild(rdEl('span', null, '빈 칸')); box.appendChild(e); continue; }
        const d = CARDS[h.card];
        const b = rdEl('button', 'hcard ' + (d.kind === 'attack' ? 'atk' : d.kind === 'ally' ? 'ally' : 'def') + (aim === i ? ' aim' : ''));
        b.type = 'button'; b.dataset.i = i; b.dataset.card = h.card; b.disabled = !act;
        b.style.setProperty('--cc', d.color);
        b.title = `${d.kind === 'attack' ? '공격 카드 — 대상을 골라요' : d.kind === 'ally' ? '팀 카드 — 팀원을 골라요' : '방어 카드 — 바로 사용'}: ${d.desc}`;
        b.appendChild(rdEl('b', null, d.name));
        b.appendChild(rdEl('span', null, d.short));
        box.appendChild(b);
      }
    }
    // my active effects
    const fx = [];
    const left = (t) => Math.ceil((t - P.time) / 1000);
    if (c.shieldUntil > P.time) fx.push(['방패 ' + left(c.shieldUntil) + '초', CARDS.shield.color]);
    if (c.bless) fx.push(['축복' + (c.bless > 1 ? ' ×' + c.bless : ''), CARDS.bless.color]);
    if (c.curse) fx.push(['저주' + (c.curse > 1 ? ' ×' + c.curse : ''), CARDS.curse.color]);
    if (c.hammer) fx.push(['망치 고장' + (c.hammer > 1 ? ' ×' + c.hammer : ''), CARDS.hammer.color]);
    if (c.guard) fx.push(['수호' + (c.guard > 1 ? ' ×' + c.guard : ''), CARDS.guard.color]);
    if (c.confuseUntil > P.time) fx.push(['혼란 ' + left(c.confuseUntil) + '초', CARDS.confuse.color]);
    const fk = fx.map((x) => x[0]).join(',');
    const fb = rd$('cardFx');
    if (fb.dataset.k !== fk) {
      fb.dataset.k = fk;
      fb.textContent = '';
      if (!fx.length) fb.appendChild(rdEl('span', 'c-dim', '45초마다 카드 1장 (최대 3장)')).style.fontSize = '11px';
      for (const [t, col] of fx) { const e = rdEl('em', null, t); e.style.color = col; fb.appendChild(e); }
    }
  }
  rd$('hand').addEventListener('click', (e) => {
    const b = e.target.closest('.hcard');
    if (!b || b.disabled || !b.dataset.card || !canAct()) return;
    const i = Number(b.dataset.i);
    if (CARDS[b.dataset.card].kind !== 'self') { setAim(aim === i ? null : i); return; }
    doCard(i, null);
  });
  rd$('cards').addEventListener('click', (e) => {
    const k = aimKind();
    if (!k) return;
    const c = e.target.closest('.pcard.tgt');
    if (!c) return;
    if (k === 'gift') doGift(giftAim, c.dataset.id);
    else doCard(aim, c.dataset.id);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && aimKind()) setAim(null); });
  // can I aim `kind` at player id? (online, team rules: attacks only on the other teams)
  function canTarget(id, kind) {
    const ps = S.room.players;
    return plCanTarget(ps.find((p) => p.id === S.myId), ps.find((p) => p.id === id), mode(), kind);
  }
  function doCard(i, target) {
    if (!canAct()) return;
    const h = cdState(S.P).hand[i];
    const kind = h && CARDS[h.card] ? CARDS[h.card].kind : null;
    if (kind && kind !== 'self' && !canTarget(target, kind)) { clearAim(); refresh(true); return; }
    const r = playCard(S.P, i, target);
    clearAim();
    if (!r.ok) return;
    cardLog.played++;
    S.room.sendEvent(r.event.type, r.event.data);
    feed(plCardLine('card', r.event.data, S.myId, nickOf), true);
    const d = CARDS[r.card];
    audio.sfx(d.kind === 'attack' ? 'buy' : 'equip');
    if (d.kind === 'ally') bigHit(d.name + '!', `${nickOf(target)}의 다음 파괴를 막아줘요`, '', d.color, true);
    if (d.kind === 'self') bigHit(d.name + '!', r.card === 'shield' ? '30초간 공격 카드 무효' : d.desc.replace(/^내 /, ''), '', d.color, true);
    acted();
  }
  // ---- team gold gift (10 s cooldown): one online teammate -> sent at once, more -> pick one
  rd$('giftRow').addEventListener('click', (e) => {
    const b = e.target.closest('.giftBtn');
    if (!b || b.disabled || !canAct()) return;
    const share = Number(b.dataset.share);
    const mates = plTargetIds(S.room.players, S.myId, mode(), 'gift');
    if (mates.length === 1) { doGift(share, mates[0]); return; }
    setAim(null, giftAim === share ? null : share);
  });
  function doGift(share, to) {
    if (!canAct() || !canTarget(to, 'gift')) { clearAim(); refresh(true); return; }
    const r = sendGift(S.P, to, share);
    clearAim();
    if (!r.ok) {
      if (r.reason === 'gold') note('enhMsg', '보낼 골드가 없어요', 'c-bad');
      refresh(true);
      return;
    }
    cardLog.giftsSent++;
    S.room.sendEvent(r.event.type, r.event.data);
    feed({ text: `${nickOf(to)}에게 ${formatNum(r.amount)}G 송금`, color: '#ffd23a' }, true);
    audio.sfx('sell');
    acted();
  }
  let giftKey = '';
  function renderGift() {
    const row = rd$('giftRow');
    const on = mode() === 'team';
    row.hidden = !on;
    if (!on) return;
    const wait = cdGiftReadyIn(S.P);
    const mates = plTargetIds(S.room.players, S.myId, mode(), 'gift').length;
    const key = [canAct(), wait > 0, mates, giftAim, S.P.gold > 0].join('|');
    rd$('giftCd').textContent = wait > 0 ? `${Math.ceil(wait / 1000)}초 후` : mates ? '' : '팀원 없음';
    if (key === giftKey) return;
    giftKey = key;
    for (const b of row.querySelectorAll('.giftBtn')) {
      b.disabled = !canAct() || wait > 0 || !mates || !(S.P.gold > 0);
      b.classList.toggle('aim', giftAim === Number(b.dataset.share));
    }
  }
  function bigHit(title, sub, top, color, mini) {
    const el = rd$('hitBig');
    el.querySelector('small').textContent = top || '';
    el.querySelector('b').textContent = title;
    el.querySelector('span').textContent = sub || '';
    el.style.setProperty('--hc', color);
    el.className = 'show' + (mini ? ' mini' : '');
    void el.offsetWidth; // restart the pop animation
    clearTimeout(hitTimer);
    hitTimer = setTimeout(() => { el.className = ''; }, mini ? 1600 : 2600);
  }
  // A card-related room event: 'card' (maybe aimed at me), 'pay' / 'cardres' (maybe for me).
  function cardEvent(e) {
    const d = e.data || {};
    if (e.type === 'card') {
      if (d.target !== S.myId) { feed(plCardLine('card', d, e.from, nickOf), false); return; }
      const r = applyCard(S.P, e, S.myId, (from) => mode() === 'team' && teamOf(from) === teamOf(S.myId));
      if (r.status === 'dup' || r.status === 'ignored') return;
      if (d.card === 'guard') {
        cardLog.guards++;
        const from = nickOf(e.from);
        bigHit('수호!', '다음 강화가 파괴되면 막아줘요', `${from}의 도움`, CARDS.guard.color, true);
        feed({ text: `${from} → 나 수호! 다음 파괴를 막아줘요`, color: CARDS.guard.color }, true);
        audio.sfx('equip');
        acted();
        return;
      }
      if (r.reply) { S.room.sendEvent(r.reply.type, r.reply.data); cardLog.sentReplies++; }
      const c = CARDS[d.card], from = nickOf(e.from);
      if (r.status === 'blocked') {
        cardLog.blocked++;
        bigHit('막았다!', `방패가 ${from}의 ${rdJosa(c.name, '을', '를')} 막았어요`, '', CARDS.shield.color, true);
        feed({ text: `방패로 ${from}의 ${c.name} 막음`, color: CARDS.shield.color }, true);
        audio.sfx('equip');
      } else {
        cardLog.received++;
        const sub = d.card === 'thief' ? `${formatNum(r.amount)}G를 빼앗겼어요` : c.hit;
        bigHit(c.name + '!', sub, `${from}의 공격`, c.color);
        feed({ text: `${from} → 나 ${c.name}! ${sub}`, color: c.color }, true);
        audio.sfx('down');
      }
      acted();
      return;
    }
    if (d.to === S.myId) {
      if (e.type === 'gift') {
        const r = applyGift(S.P, e, S.myId);
        if (r.status !== 'applied') return;
        cardLog.giftsGot++; cardLog.giftGold += r.amount;
        bigHit(`+${formatNum(r.amount)}G`, `${nickOf(e.from)}의 송금`, '팀원 지원', '#ffd23a', true);
        feed({ text: `${nickOf(e.from)} → 나 ${formatNum(r.amount)}G 송금`, color: '#ffd23a' }, true);
        audio.sfx('sell');
        acted();
      } else if (e.type === 'pay') {
        const r = applyPay(S.P, e, S.myId);
        if (r.status !== 'applied') return;
        cardLog.paid++;
        bigHit(`+${formatNum(r.amount)}G`, `${nickOf(d.by)}에게서 훔쳤어요`, '도둑 성공', CARDS.thief.color, true);
        feed({ text: `도둑 성공: ${nickOf(d.by)}에게서 +${formatNum(r.amount)}G`, color: CARDS.thief.color }, true);
        audio.sfx('sell');
        acted();
      } else if (e.type === 'cardres' && d.blocked) {
        const c = CARDS[d.card];
        bigHit('막힘', `${nickOf(d.by)}의 방패에 ${rdJosa(c ? c.name : '카드', '이', '가')} 막혔어요`, '', '#9c8d88', true);
        feed({ text: `${nickOf(d.by)}의 방패에 막힘 (${c ? c.name : '카드'})`, color: '#9c8d88' }, true);
      }
      return;
    }
    feed(plCardLine(e.type, d, e.from, nickOf), false);
  }

  // live ranking cards: everyone's last snapshot (mine is live)
  let cardsKey = '';
  function liveRanking() {
    const snaps = S.room.snapshots;
    snaps[S.myId] = plSnapshot(S.P);
    const players = S.room.players;
    const list = players.map((p) => ({ id: p.id, p, s: snaps[p.id] || null }));
    const ranked = rankPlayers(list.map((x) => (x.s ? { id: x.id, ...x.s } : { id: x.id, score: BARE_ATK, weapon: null, lvReachedAt: 1e15 } /* bare-handed, as the host judges it */)));
    const byId = new Map(list.map((x) => [x.id, x]));
    return ranked.map((r) => ({ ...byId.get(r.id), rank: r.rank }));
  }
  // team mode: live team ranking by each team's best weapon (battle.rankTeams)
  function liveTeams(rows) {
    const nos = [...new Set(rows.map((r) => r.p.team))].filter((t) => t != null).sort((a, b) => a - b);
    const key = (r) => (r.s ? { id: r.id, ...r.s } : { id: r.id, score: BARE_ATK, weapon: null, lvReachedAt: 1e15 });
    return rankTeams(nos.map((t) => ({ id: t, players: rows.filter((r) => r.p.team === t).map(key) })));
  }
  function renderCards() {
    let rows = liveRanking();
    const team = mode() === 'team';
    const mine = rows.find((r) => r.id === S.myId);
    const teams = team ? liveTeams(rows) : [];
    const myTeam = mine ? mine.p.team : null;
    if (team) {
      const tr = teams.find((t) => t.id === myTeam);
      rd$('myRank').firstChild.textContent = '팀 순위 ';
      rd$('myRank').querySelector('b').textContent = tr ? `${tr.rank}/${teams.length}` : '-';
      const order = new Map(teams.map((t, i) => [t.id, i]));
      rows = [...rows].sort((a, b) => (order.get(a.p.team) ?? 9) - (order.get(b.p.team) ?? 9) || a.rank - b.rank);
    } else {
      rd$('myRank').firstChild.textContent = '내 순위 ';
      rd$('myRank').querySelector('b').textContent = mine ? `${mine.rank}/${rows.length}` : '-';
    }
    const ak = aimKind();
    const key = JSON.stringify([ak, teams.map((t) => [t.id, t.rank, t.best && t.best.score]), rows.map((r) => [r.id, r.rank, r.p.online, r.p.team, r.p.nickname, r.s && r.s.weapon, r.s && r.s.score, r.s && Math.round(Math.log10(1 + r.s.gold) * 10), r.s && r.s.stage, r.s && r.s.shield])]);
    if (key === cardsKey) return;
    cardsKey = key;
    rd$('cardsTitle').textContent = team ? '팀 순위' : '실시간 순위';
    rd$('cardsSub').textContent = team ? '팀 최강 무기 기준' : '공격력 기준';
    const bar = rd$('teamBar');
    bar.textContent = '';
    for (const t of teams) {
      const T = plTeam(t.id);
      const d = rdEl('div', 'tb' + (t.id === myTeam ? ' mine' : ''));
      d.style.setProperty('--tc', T.color);
      d.dataset.team = t.id;
      d.appendChild(document.createTextNode(`${t.rank}위 `));
      d.appendChild(rdEl('b', null, T.short));
      d.appendChild(document.createTextNode(' '));
      d.appendChild(rdEl('i', null, t.best ? formatNum(t.best.score) : '-'));
      bar.appendChild(d);
    }
    const box = rd$('cards');
    for (const c of [...box.querySelectorAll('.pcard')]) c.remove();
    for (const r of rows) {
      const tgt = r.id !== S.myId && r.p.online && canTarget(r.id, ak || 'attack');
      const c = rdEl('div', 'pcard' + (r.id === S.myId ? ' me' : '') + (tgt ? ' tgt' : '') + (r.p.online ? '' : ' off') + (team ? ' tm' : ''));
      c.dataset.nick = r.p.nickname;
      c.dataset.id = r.id;
      if (team) { c.dataset.team = r.p.team; c.style.setProperty('--tc', plTeam(r.p.team).color); }
      const ic = rdEl('div', 'ic');
      const wid = r.s && r.s.weapon ? r.s.weapon.id : null;
      ic.appendChild(rdWeaponIcon(wid));
      c.appendChild(ic);
      const nk = rdEl('div', 'nk');
      if (team) nk.appendChild(rdEl('span', 'tt', plTeam(r.p.team).short));
      nk.appendChild(document.createTextNode(r.p.nickname + (r.id === S.myId ? ' (나)' : '') + (r.p.online ? '' : ' · 끊김')));
      if (r.s && r.s.shield) nk.appendChild(rdEl('span', 'shd', ' · 방패'));
      c.appendChild(nk);
      c.appendChild(rdEl('div', 'rk', `#${r.rank}`));
      const wp = rdEl('div', 'wp');
      const wb = rdEl('b', null, wid ? `+${r.s.weapon.lv} ${plWeaponName(wid)}` : '맨손');
      if (wid) wb.style.color = plRarityOf(wid).color;
      wp.appendChild(wb);
      const st = rdEl('div', 'st');
      st.appendChild(document.createTextNode('공격력 '));
      st.appendChild(rdEl('b', null, r.s ? formatNum(r.s.score) : '-'));
      st.appendChild(document.createTextNode(r.s ? ` · 골드 ${formatNum(r.s.gold)}` : ''));
      c.appendChild(wp);
      c.appendChild(st);
      box.appendChild(c);
    }
  }

  // ---- game logic: round time from the host clock, auto attacks, end. Runs from a timer
  // (rAF stops in hidden tabs) and from every frame (smooth fx while visible).
  function step() {
    if (!S) return;
    const { room, round, P } = S;
    const hn = room.hostNow();
    if (hn >= round.startAt) {
      if (!started) { started = true; rd$('countdown').classList.remove('show'); audio.sfx('stage'); refresh(true); }
      const evs = plAdvance(P, S.rng, Math.min(hn - round.startAt, round.endAt - round.startAt));
      for (const ev of evs) {
        if (ev.type !== 'deal') continue;
        const d = CARDS[ev.card];
        feed(ev.lost ? { text: `손패가 가득 차서 ${d.name} 카드를 놓쳤어요`, color: '#9c8d88' } : { text: `카드 획득: ${d.name}`, color: d.color }, true);
        if (!ev.lost) audio.sfx('ticket');
      }
      if (evs.length && raf) visual(evs.filter((e) => e.type !== 'hit' || Math.random() < 0.5), 'auto');
      if (hn >= round.endAt && !ended) {
        ended = true;
        skipGacha(); skipGacha();
        rd$('judging').classList.add('show');
        audio.sfx('ending');
        refresh(true);
      }
    }
    if (!P.monster) spawnMonster(P);
    const left = Math.max(0, round.endAt - Math.max(hn, round.startAt));
    rd$('timer').textContent = plClock(hn < round.startAt ? round.endAt - round.startAt : left);
    const fin = started && !ended && left <= RD_FINAL_MS;
    if (fin !== lastFinal) { lastFinal = fin; document.body.classList.toggle('final', fin); }
  }
  // Snapshot to the room (net throttles by room size and trails the newest one); force = send now
  // (only when the page is being hidden: timers may stall in a background tab).
  function pushSnap(force) {
    if (!S) return;
    if (force) snapForced++;
    S.room.sendSnapshot({ ...plSnapshot(S.P), feed: feedLog.items }, !!force);
  }
  function tick() { step(); pushSnap(false); }
  // After an action: redraw the panels; the throttled send delivers the new state within the window
  // (a forced send per click would blow the realtime message budget when buttons are spammed).
  function acted() { refresh(true); pushSnap(false); }
  document.addEventListener('visibilitychange', () => { if (S && document.visibilityState === 'hidden') { step(); pushSnap(true); } });
  addEventListener('pagehide', () => { if (S) { step(); pushSnap(true); } });

  // ---- frame loop: countdown, timer, panels, draw
  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (!S) return;
    step();
    const { room, round, P } = S;
    const hn = room.hostNow();
    if (hn < round.startAt) {
      const left = Math.ceil((round.startAt - hn) / 1000);
      rd$('countdown').classList.add('show');
      rd$('countdown').querySelector('b').textContent = String(Math.max(1, left));
    }
    if (t - lastUi > RD_UI_MS) { lastUi = t; refresh(false); }
    renderer.draw(P, t / 1000);
  }

  // ctx: { room, round, P, rng, myId, nick, resumed }
  function start(ctx) {
    stop();
    S = ctx;
    S.mode = ctx.round.mode || ctx.room.settings.mode || 'solo';
    started = false; ended = false; lastFinal = false; selUid = null; lastKey = ''; cardsKey = ''; handKey = ''; giftKey = '';
    clearAim();
    rd$('hitBig').className = '';
    clickTimes.length = 0;
    feedLog = plFeedLog(); feedSeen = new Map(); feedSince = ctx.room.hostNow(); // older items: not replayed
    rd$('feed').textContent = '';
    rd$('judging').classList.remove('show');
    rd$('tbCode').textContent = ctx.room.code;
    for (const id of ['enhMsg', 'gachaMsg']) rd$(id).textContent = '';
    layout();
    if (ctx.resumed) feed({ text: '다시 접속했어요 — 이어서 진행해요', color: '#6ad8ff' }, true);
    refresh(true);
    tickTimer = setInterval(tick, RD_TICK_MS);
    tick();
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    clearInterval(tickTimer); tickTimer = 0;
    clearGachaSounds();
    while (fx.gachaShown()) fx.gachaSkip();
    document.body.classList.remove('final');
    clearAim();
    rd$('countdown').classList.remove('show');
    S = null;
  }
  // Another player's snapshot ({from, data}): show its feed items I have not shown yet.
  function remoteSnap(e) {
    if (!S || !e || e.from === S.myId) return;
    const items = plFeedNew(feedSeen, e.from, e.data && e.data.feed, feedSince);
    if (!items.length) return;
    const p = S.room.players.find((x) => x.id === e.from);
    for (const it of items) feed(plFeedLine(p ? p.nickname : '누군가', it.type, it.data || {}), false);
  }
  // My snapshot went out: its feed items are published (no more enhance coalescing into them).
  function snapSent(data) { if (S && data) plFeedSent(feedLog, data.feed); }
  // A room event from another player ({from, type, data}).
  function remoteEvent(e) {
    if (!S || e.from === S.myId) return;
    if (e.type === 'card' || e.type === 'pay' || e.type === 'cardres' || e.type === 'gift') { cardEvent(e); return; }
    const p = S.room.players.find((x) => x.id === e.from);
    feed(plFeedLine(p ? p.nickname : '누군가', e.type, e.data || {}), false);
  }

  return {
    start, stop, remoteEvent, remoteSnap, snapSent, feed,
    get P() { return S ? S.P : null; },
    get rng() { return S ? S.rng : null; },
    get started() { return started; },
    get ended() { return ended; },
    get attackClicks() { return attackClicks; },
    get snapForced() { return snapForced; },
    get cardLog() { return { ...cardLog }; },
    gachaShown: () => fx.gachaShown(),
    refresh,
  };
}
