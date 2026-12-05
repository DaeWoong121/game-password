// Lobby (create / join by code) and room screens (players, ready, host settings, start).
// Plain DOM over the markup in index.template.html. Top-level names are lb*/LB_* (bundling).
import { NET_MAX_PLAYERS, NET_MIN_PLAYERS } from './net.js';
import { plTeam, plTeamChoices } from './play.js';

const lb$ = (id) => document.getElementById(id);
let lbScreenName = '';

// Show one screen: 'lobby' | 'room' | 'round' | 'result'.
export function lbScreen(name) {
  lbScreenName = name;
  for (const [n, id] of [['lobby', 'scrLobby'], ['room', 'scrRoom'], ['round', 'scrRound'], ['result', 'scrResult']]) {
    lb$(id).classList.toggle('show', n === name);
  }
  if (name !== 'round') document.body.classList.remove('final');
}
export function lbCurrentScreen() { return lbScreenName; }

function lbEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// handlers: onCreate(), onJoin(code), onLogout(), onReady(bool), onStart(), onMinutes(n), onLeave(),
//   onMode('solo'|'team'), onTeams(n), onTeam(n) (my team), onShuffle()
export function createLobbyUI(handlers) {
  let busy = false;
  let room = null;

  const setBusy = (b) => {
    busy = b;
    lb$('lbCreate').disabled = b;
    lb$('lbJoin').disabled = b;
  };
  const join = () => { if (!busy) handlers.onJoin(lb$('lbCode').value); };
  lb$('lbCreate').addEventListener('click', () => { if (!busy) handlers.onCreate(); });
  lb$('lbJoin').addEventListener('click', join);
  lb$('lbCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
  lb$('lbCode').addEventListener('input', (e) => {
    const v = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    if (v !== e.target.value) e.target.value = v;
  });
  lb$('lbLogout').addEventListener('click', () => handlers.onLogout());
  lb$('leaveRoom').addEventListener('click', () => handlers.onLeave());
  lb$('readyBtn').addEventListener('click', () => { const me = room && room.me; if (me) handlers.onReady(!me.ready); });
  lb$('startBtn').addEventListener('click', () => handlers.onStart());
  for (const b of document.querySelectorAll('.minBtn')) {
    b.addEventListener('click', () => handlers.onMinutes(Number(b.dataset.min)));
  }
  for (const b of document.querySelectorAll('.modeBtn')) b.addEventListener('click', () => handlers.onMode(b.dataset.mode));
  for (const b of document.querySelectorAll('.teamsBtn')) b.addEventListener('click', () => handlers.onTeams(Number(b.dataset.teams)));
  lb$('shuffleBtn').addEventListener('click', () => handlers.onShuffle());
  lb$('roomPlayers').addEventListener('click', (e) => {
    const b = e.target.closest('.joinTeam');
    if (b) handlers.onTeam(Number(b.dataset.team));
  });
  lb$('copyCode').addEventListener('click', () => {
    const code = room ? room.code : '';
    try { navigator.clipboard.writeText(code).then(() => { lb$('copyCode').textContent = '복사됨!'; }, () => {}); } catch { /* ignore */ }
    setTimeout(() => { lb$('copyCode').textContent = '코드 복사'; }, 1500);
  });

  function showLobby(nick, opts = {}) {
    room = null;
    lb$('lbNick').textContent = nick;
    lb$('lbErr').textContent = opts.error || '';
    lb$('lbStatus').textContent = '';
    setBusy(false);
    lbScreen('lobby');
  }
  function setStatus(text) { lb$('lbStatus').textContent = text || ''; }
  function setError(text) { lb$('lbErr').textContent = text || ''; }

  function showRoom(r, opts = {}) {
    room = r;
    lb$('roomErr').textContent = opts.error || '';
    lbScreen('room');
    renderRoom();
  }

  function renderRoom() {
    if (!room || lbScreenName !== 'room') return;
    lb$('roomCode').textContent = room.code;
    const players = room.players, me = room.me, isHost = room.isHost;
    const s = room.settings, team = s.mode === 'team';
    const list = lb$('roomPlayers');
    list.textContent = '';
    list.classList.toggle('teams', team);
    const row = (p) => {
      const li = lbEl('li', 'rp' + (me && p.id === me.id ? ' me' : '') + (p.online ? '' : ' off'));
      li.dataset.nick = p.nickname;
      if (team) li.dataset.team = p.team;
      li.appendChild(lbEl('span', 'nk', p.nickname));
      if (!p.online) li.appendChild(lbEl('span', 'tag wait', '연결 끊김'));
      else if (p.isHost) li.appendChild(lbEl('span', 'tag host', '방장'));
      else li.appendChild(lbEl('span', 'tag ' + (p.ready ? 'ready' : 'wait'), p.ready ? '준비 완료' : '대기 중'));
      return li;
    };
    if (team) {
      // one block per team (team color), with a [여기로] button to move myself there
      list.style.setProperty('--cols', s.teams === 3 ? 3 : 2);
      for (let t = 1; t <= s.teams; t++) {
        const T = plTeam(t), members = players.filter((p) => p.team === t);
        const blk = lbEl('li', 'tblk');
        blk.dataset.team = t;
        blk.style.setProperty('--tc', T.color);
        const th = lbEl('div', 'th', T.name);
        th.appendChild(lbEl('span', 'n', `${members.length}명`));
        if (me && me.team !== t) {
          const b = lbEl('button', 'btn ghost joinTeam', '여기로');
          b.type = 'button'; b.dataset.team = t;
          th.appendChild(b);
        }
        blk.appendChild(th);
        const ul = lbEl('ul', null);
        ul.style.cssText = 'list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px';
        for (const p of members) ul.appendChild(row(p));
        if (!members.length) ul.appendChild(lbEl('li', 'none', '비어 있음'));
        blk.appendChild(ul);
        list.appendChild(blk);
      }
    } else {
      for (const p of players) list.appendChild(row(p));
      const slots = Math.min(NET_MAX_PLAYERS, Math.max(4, players.length + (players.length % 2)));
      for (let i = players.length; i < slots; i++) {
        list.appendChild(lbEl('li', 'rpEmpty', '빈 자리'));
      }
    }
    lb$('roomCount').textContent = `${players.length}/${NET_MAX_PLAYERS}명`;
    for (const b of document.querySelectorAll('.modeBtn')) {
      b.classList.toggle('on', b.dataset.mode === s.mode);
      b.disabled = !isHost;
    }
    lb$('teamRow').hidden = !team;
    const choices = plTeamChoices(players.length);
    for (const b of document.querySelectorAll('.teamsBtn')) {
      const n = Number(b.dataset.teams);
      b.classList.toggle('on', n === s.teams);
      b.disabled = !isHost || (!choices.includes(n) && n !== s.teams);
      b.title = choices.includes(n) ? '' : `${n * 2}명부터 (팀당 2명)`;
    }
    lb$('shuffleBtn').hidden = !isHost;
    lb$('teamNote').textContent = isHost ? '' : '각자 팀을 골라요';
    for (const b of document.querySelectorAll('.minBtn')) {
      b.classList.toggle('on', Number(b.dataset.min) === s.minutes);
      b.disabled = !isHost;
    }
    lb$('roomHostNote').textContent = isHost ? '' : '방장이 정해요';
    const online = players.filter((p) => p.online);
    const waiting = online.filter((p) => !p.isHost && !p.ready).length;
    const emptyTeam = team && Array.from({ length: s.teams }, (_, i) => i + 1).some((t) => !online.some((p) => p.team === t));
    lb$('readyBtn').hidden = isHost;
    lb$('startBtn').hidden = !isHost;
    if (isHost) {
      lb$('startBtn').disabled = online.length < NET_MIN_PLAYERS || waiting > 0 || emptyTeam;
      lb$('startBtn').textContent = online.length < NET_MIN_PLAYERS ? `${NET_MIN_PLAYERS}명부터 시작`
        : waiting ? `준비 대기 (${waiting}명)` : emptyTeam ? '빈 팀이 있어요' : '시작!';
    } else {
      const ready = !!(me && me.ready);
      lb$('readyBtn').textContent = ready ? '준비 취소' : '준비';
      lb$('readyBtn').classList.toggle('ghost', ready);
    }
  }
  function setRoomError(text) { lb$('roomErr').textContent = text || ''; }

  return { showLobby, setStatus, setError, setBusy, showRoom, renderRoom, setRoomError };
}
