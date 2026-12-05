// Result screen: ranks, final weapons, highlights, [한 판 더]. Team mode: team ranking (each
// team's best weapon) with every member's contribution (weapon, gold sent, cards played).
// Top-level names are rs*/RS_*.
import { formatNum } from './format.js';
import { plHighlights, plWeaponName, plRarityOf, plResultPlayers, plTeam } from './play.js';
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
    const raw = payload ? payload.results : null;
    const results = plResultPlayers(raw);
    const list = rs$('resList');
    list.textContent = '';
    const mine = results.find((r) => r.id === myId);
    list.dataset.mode = raw && raw.mode === 'team' ? 'team' : 'solo';
    if (raw && raw.mode === 'team') showTeams(raw, mine, myId);
    else showSolo(results, mine, myId);
    const hi = rs$('resHigh');
    hi.textContent = '';
    for (const h of plHighlights(results)) {
      const d = rsEl('div', 'hl', h.label);
      d.appendChild(rsEl('b', null, h.nickname));
      d.appendChild(rsEl('i', null, h.value));
      hi.appendChild(d);
    }
    rs$('resNote').textContent = !results.length ? '결과를 받지 못했어요'
      : raw && raw.mode === 'team' ? '팀 순위는 팀에서 가장 센 무기로 정해요 · 동률이면 강화 단계 → 먼저 도달한 순'
        : '동률이면 강화 단계 → 먼저 도달한 사람 순이에요';
    lbScreen('result');
  }

  function weaponLine(r, extra) {
    const wp = rsEl('div', 'wp');
    const wb = rsEl('b', null, r.weapon ? `+${r.weapon.lv} ${plWeaponName(r.weapon.id)}` : '맨손');
    if (r.weapon) wb.style.color = plRarityOf(r.weapon.id).color;
    wp.appendChild(wb);
    wp.appendChild(document.createTextNode(extra));
    return wp;
  }

  function showTeams(raw, mine, myId) {
    const list = rs$('resList');
    const myTeam = mine ? mine.team : null;
    const mt = raw.teams.find((t) => t.team === myTeam);
    rs$('resTitle').textContent = !mt ? '결과' : mt.rank === 1 ? `${plTeam(myTeam).name} 우승!` : `${plTeam(myTeam).name} ${mt.rank}위`;
    for (const t of raw.teams) {
      const T = plTeam(t.team);
      const best = raw.players.find((p) => p.id === t.bestId);
      const row = rsEl('div', 'trow' + (t.rank === 1 ? ' first' : ''));
      row.style.setProperty('--tc', T.color);
      row.dataset.team = t.team; row.dataset.rank = t.rank; row.dataset.score = t.score;
      row.appendChild(rsEl('div', 'rk', `${t.rank}`));
      const tn = rsEl('div', 'tn', T.name);
      tn.appendChild(rsEl('small', null, best ? `최강 ${best.nickname} · ${best.weapon ? `+${best.weapon.lv} ${plWeaponName(best.weapon.id)}` : '맨손'}` : ''));
      row.appendChild(tn);
      const sc = rsEl('div', 'sc', formatNum(t.score));
      sc.appendChild(rsEl('small', null, '팀 공격력'));
      row.appendChild(sc);
      list.appendChild(row);
      for (const r of raw.players.filter((p) => p.team === t.team)) {
        const pr = rsEl('div', 'rrow sm' + (r.id === myId ? ' me' : ''));
        pr.style.setProperty('--tc', T.color);
        pr.dataset.nick = r.nickname; pr.dataset.team = r.team; pr.dataset.score = r.score;
        pr.dataset.gifted = r.gifted || 0; pr.dataset.cards = r.cardsPlayed || 0;
        pr.appendChild(rsEl('div', 'rk', r.id === t.bestId ? '★' : ''));
        const ic = rsEl('div', 'ic');
        ic.appendChild(rdWeaponIcon(r.weapon ? r.weapon.id : null));
        pr.appendChild(ic);
        const mid = rsEl('div');
        mid.appendChild(rsEl('div', 'nk', r.nickname + (r.id === myId ? ' (나)' : '')));
        mid.appendChild(weaponLine(r, ` · 송금 ${formatNum(r.gifted || 0)}G · 카드 ${r.cardsPlayed || 0}장 · 방해 ${r.attacks || 0}`));
        pr.appendChild(mid);
        pr.appendChild(rsEl('div', 'sc', formatNum(r.score)));
        list.appendChild(pr);
      }
    }
  }

  function showSolo(results, mine, myId) {
    const list = rs$('resList');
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
      mid.appendChild(weaponLine(r, ` · 최고 +${r.bestLv || 0} · 파괴 ${r.destroys || 0} · 뽑기 ${r.pulls || 0}`));
      row.appendChild(mid);
      const sc = rsEl('div', 'sc', formatNum(r.score));
      sc.appendChild(rsEl('small', null, '공격력'));
      row.appendChild(sc);
      list.appendChild(row);
    }
  }
  return { show };
}
