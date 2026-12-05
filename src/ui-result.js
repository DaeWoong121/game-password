// Result screen: ranks, final weapons, highlights, [한 판 더]. Top-level names are rs*/RS_*.
import { formatNum } from './format.js';
import { plHighlights, plWeaponName, plRarityOf } from './play.js';
import { rdWeaponIcon } from './ui-round.js';
import { lbScreen } from './ui-lobby.js';

const rs$ = (id) => document.getElementById(id);
function rsEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// handlers: onAgain()
export function createResultUI(handlers) {
  rs$('againBtn').addEventListener('click', () => handlers.onAgain());

  // payload: room 'end' value {roundNo, results}; myId: my player id
  function show(payload, myId) {
    const results = (payload && Array.isArray(payload.results)) ? payload.results : [];
    const list = rs$('resList');
    list.textContent = '';
    const mine = results.find((r) => r.id === myId);
    rs$('resTitle').textContent = !mine ? '결과' : mine.rank === 1 ? '우승!' : `${mine.rank}위`;
    for (const r of results) {
      const row = rsEl('div', 'rrow' + (r.id === myId ? ' me' : '') + (r.rank === 1 ? ' first' : ''));
      row.dataset.nick = r.nickname;
      row.dataset.rank = r.rank;
      row.dataset.score = r.score;
      row.appendChild(rsEl('div', 'rk', `${r.rank}`));
      const ic = rsEl('div', 'ic');
      ic.appendChild(rdWeaponIcon(r.weapon ? r.weapon.id : null));
      row.appendChild(ic);
      const mid = rsEl('div');
      mid.appendChild(rsEl('div', 'nk', r.nickname + (r.id === myId ? ' (나)' : '')));
      const wp = rsEl('div', 'wp');
      const wb = rsEl('b', null, r.weapon ? `+${r.weapon.lv} ${plWeaponName(r.weapon.id)}` : '맨손');
      if (r.weapon) wb.style.color = plRarityOf(r.weapon.id).color;
      wp.appendChild(wb);
      wp.appendChild(document.createTextNode(` · 최고 +${r.bestLv || 0} · 파괴 ${r.destroys || 0} · 뽑기 ${r.pulls || 0}`));
      mid.appendChild(wp);
      row.appendChild(mid);
      const sc = rsEl('div', 'sc', formatNum(r.score));
      sc.appendChild(rsEl('small', null, '공격력'));
      row.appendChild(sc);
      list.appendChild(row);
    }
    const hi = rs$('resHigh');
    hi.textContent = '';
    for (const h of plHighlights(results)) {
      const d = rsEl('div', 'hl', h.label);
      d.appendChild(rsEl('b', null, h.nickname));
      d.appendChild(rsEl('i', null, h.value));
      hi.appendChild(d);
    }
    rs$('resNote').textContent = results.length ? '동률이면 강화 단계 → 먼저 도달한 사람 순이에요' : '결과를 받지 못했어요';
    lbScreen('result');
  }
  return { show };
}
