// Round screen: canvas (forge + hunting ground), enhance / gacha / 보관함 panels, top bar
// (timer, my rank, gold), live opponent cards and the notification feed.
// Top-level names are rd*/RD_* (bundling rule R3).
import { RARITIES, RARITY_RANK, TRAIT_LABELS, BARE_ATK, INV_MAX, MAX_LV, enhanceCost, autoCost, autoRate, sellPrice, weaponById } from './balance.js';
import { equippedItem, effectiveOdds, spawnMonster, itemPower } from './logic.js';
import { ticketCost } from './gacha.js';
import { clickPlayer, enhance, pull, buyTickets, sell, equip, buyAuto, weaponScore, rankPlayers } from './battle.js';
import { formatNum } from './format.js';
import { SPRITES } from './sprites.js';
import { createRenderer, gachaTimeline, MONSTER_POS, VIEW_W, VIEW_H } from './render.js';
import { plAdvance, plSnapshot, plShareable, plFeedLine, plClickGate, PL_CLICK_MAX, plClock, plWeaponName, plRarityOf } from './play.js';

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
  // My event: shown in my feed, shared with the room when it is worth it.
  function share(type, data) {
    if (type !== 'enh' || plShareable(type, data)) feed(plFeedLine('나', type, data), true);
    if (plShareable(type, data)) S.room.sendEvent(type, data);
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
  rd$('enhanceBtn').addEventListener('click', () => {
    if (!canAct() || gachaBusy()) return;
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
  rd$('pull1').addEventListener('click', () => doPull(1));
  rd$('pull10').addEventListener('click', () => doPull(10));
  function doBuy(n) {
    if (!canAct()) return;
    const cost = ticketCost(S.P, n);
    if (!buyTickets(S.P, n)) { note('gachaMsg', '골드가 부족해요', 'c-bad'); return; }
    audio.sfx('ticket');
    note('gachaMsg', `뽑기권 ${n}장 구매! (−${formatNum(cost)}G)`, 'c-gold');
    acted();
  }
  rd$('buy1').addEventListener('click', () => doBuy(1));
  rd$('buy10').addEventListener('click', () => doBuy(10));
  rd$('autoBtn').addEventListener('click', () => {
    if (!canAct()) return;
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
    const o = it && it.lv < MAX_LV ? effectiveOdds(P) : { success: 0, down: 0, destroy: 0 };
    rd$('barS').style.width = rdPct(o.success); rd$('barD').style.width = rdPct(o.down); rd$('barX').style.width = rdPct(o.destroy);
    rd$('oS').textContent = rdPct(o.success); rd$('oD').textContent = rdPct(o.down); rd$('oX').textContent = rdPct(o.destroy);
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
  function renderCards() {
    const rows = liveRanking();
    const mine = rows.find((r) => r.id === S.myId);
    rd$('myRank').querySelector('b').textContent = mine ? `${mine.rank}/${rows.length}` : '-';
    const key = JSON.stringify(rows.map((r) => [r.id, r.rank, r.p.online, r.p.nickname, r.s && r.s.weapon, r.s && r.s.score, r.s && Math.round(Math.log10(1 + r.s.gold) * 10), r.s && r.s.stage]));
    if (key === cardsKey) return;
    cardsKey = key;
    const box = rd$('cards');
    for (const c of [...box.querySelectorAll('.pcard')]) c.remove();
    for (const r of rows) {
      const c = rdEl('div', 'pcard' + (r.id === S.myId ? ' me' : '') + (r.p.online ? '' : ' off'));
      c.dataset.nick = r.p.nickname;
      const ic = rdEl('div', 'ic');
      const wid = r.s && r.s.weapon ? r.s.weapon.id : null;
      ic.appendChild(rdWeaponIcon(wid));
      c.appendChild(ic);
      c.appendChild(rdEl('div', 'nk', r.p.nickname + (r.id === S.myId ? ' (나)' : '') + (r.p.online ? '' : ' · 끊김')));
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
  // Snapshot to the room (net throttles to 2/s and trails the newest one); force = send now.
  function pushSnap(force) {
    if (!S) return;
    if (force) snapForced++;
    S.room.sendSnapshot(plSnapshot(S.P), !!force);
  }
  function tick() { step(); pushSnap(false); }
  // After an action: redraw the panels and send the new state at once.
  function acted() { refresh(true); pushSnap(true); }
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
    started = false; ended = false; lastFinal = false; selUid = null; lastKey = ''; cardsKey = '';
    clickTimes.length = 0;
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
    rd$('countdown').classList.remove('show');
    S = null;
  }
  // A room event from another player ({from, type, data}).
  function remoteEvent(e) {
    if (!S || e.from === S.myId) return;
    const p = S.room.players.find((x) => x.id === e.from);
    feed(plFeedLine(p ? p.nickname : '누군가', e.type, e.data || {}), false);
  }

  return {
    start, stop, remoteEvent, feed,
    get P() { return S ? S.P : null; },
    get rng() { return S ? S.rng : null; },
    get started() { return started; },
    get ended() { return ended; },
    get attackClicks() { return attackClicks; },
    get snapForced() { return snapForced; },
    gachaShown: () => fx.gachaShown(),
    refresh,
  };
}
