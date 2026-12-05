import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTH_URL, AUTH_KEY, authSignup, authLogin, authMe, authLogout,
  loadSession, saveSession, clearSession, getTabId,
} from '../src/auth.js';

function memStore() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    _m: m,
  };
}
let calls;
function stubFetch(handler) {
  calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init, body: init && init.body ? JSON.parse(init.body) : null });
    return handler(url, init);
  };
}
const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const rpcErr = (code) => jsonRes(400, { code: 'P0001', message: code, details: null, hint: null });

beforeEach(() => {
  globalThis.localStorage = memStore();
  globalThis.sessionStorage = memStore();
});

test('signup success calls the rpc with headers and returns token + trimmed nickname', async () => {
  stubFetch(() => jsonRes(200, 'tok123'));
  const r = await authSignup('  철수  ', 'abcd');
  assert.deepEqual(r, { ok: true, token: 'tok123', nickname: '철수' });
  assert.equal(calls[0].url, `${AUTH_URL}/rest/v1/rpc/account_signup`);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.apikey, AUTH_KEY);
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${AUTH_KEY}`);
  assert.deepEqual(calls[0].body, { p_nickname: '철수', p_password: 'abcd' });
});

test('login success returns the token', async () => {
  stubFetch(() => jsonRes(200, 'tokL'));
  const r = await authLogin('철수', 'abcd');
  assert.deepEqual(r, { ok: true, token: 'tokL', nickname: '철수' });
  assert.match(calls[0].url, /account_login$/);
});

test('server error codes become Korean messages', async () => {
  for (const [code, msg] of [
    ['NICK_TAKEN', '이미 있는 닉네임이에요'],
    ['WRONG_PASSWORD', '비밀번호가 달라요'],
    ['NO_ACCOUNT', '없는 닉네임이에요 — 회원가입해 주세요'],
    ['BAD_PASSWORD', '비밀번호는 4~32자'],
  ]) {
    stubFetch(() => rpcErr(code));
    const r = await authLogin('철수', 'abcd');
    assert.equal(r.ok, false);
    assert.equal(r.error, msg, code);
    assert.equal(r.code, code);
  }
});

test('client-side validation happens before any request', async () => {
  stubFetch(() => jsonRes(200, 'x'));
  assert.equal((await authSignup('   ', 'abcd')).ok, false);
  assert.equal((await authSignup('a'.repeat(13), 'abcd')).ok, false);
  const shortPw = await authSignup('철수', 'abc');
  assert.equal(shortPw.error, '비밀번호는 4~32자');
  assert.equal((await authLogin('철수', 'x'.repeat(33))).error, '비밀번호는 4~32자');
  assert.equal(calls.length, 0);
  // 12 chars incl. trimmed spaces is fine
  assert.equal((await authSignup(' ' + 'a'.repeat(12) + ' ', 'abcd')).ok, true);
});

test('network error and timeout', async () => {
  stubFetch(() => { throw new TypeError('fetch failed'); });
  assert.deepEqual(await authLogin('철수', 'abcd'), { ok: false, error: '서버에 연결할 수 없어요', code: 'NETWORK' });

  calls = [];
  globalThis.fetch = (url, init) => new Promise((_, rej) => {
    init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  const r = await authLogin('철수', 'abcd', { timeoutMs: 20 });
  assert.equal(r.ok, false);
  assert.equal(r.error, '서버에 연결할 수 없어요');
});

test('saveSession remember=true uses localStorage, false only sessionStorage', () => {
  saveSession({ token: 't', nickname: 'n' }, true);
  assert.ok(localStorage.getItem('game.session'));
  assert.equal(sessionStorage.getItem('game.session'), null);
  assert.deepEqual(loadSession(), { token: 't', nickname: 'n' });

  saveSession({ token: 't2', nickname: 'n2' }, false);
  assert.equal(localStorage.getItem('game.session'), null);
  assert.ok(sessionStorage.getItem('game.session'));
  assert.deepEqual(loadSession(), { token: 't2', nickname: 'n2' });

  clearSession();
  assert.equal(loadSession(), null);
  assert.equal(sessionStorage.getItem('game.session'), null);
});

test('storage failures and corrupt data are tolerated', () => {
  localStorage.setItem('game.session', '{nope');
  assert.equal(loadSession(), null);
  const boom = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  globalThis.localStorage = boom; globalThis.sessionStorage = boom;
  assert.equal(loadSession(), null);
  saveSession({ token: 't', nickname: 'n' }, true);
  clearSession();
});

test('authMe returns the nickname; BAD_TOKEN clears the stored session', async () => {
  saveSession({ token: 'good', nickname: 'old' }, true);
  stubFetch(() => jsonRes(200, '철수'));
  assert.deepEqual(await authMe('good'), { ok: true, nickname: '철수', token: 'good' });
  assert.deepEqual(calls[0].body, { p_token: 'good' });

  stubFetch(() => rpcErr('BAD_TOKEN'));
  const r = await authMe('good');
  assert.equal(r.ok, false);
  assert.equal(r.code, 'BAD_TOKEN');
  assert.equal(loadSession(), null);
});

test('authMe BAD_TOKEN leaves a different stored session alone; network error keeps session', async () => {
  saveSession({ token: 'other', nickname: 'n' }, true);
  stubFetch(() => rpcErr('BAD_TOKEN'));
  await authMe('stale');
  assert.deepEqual(loadSession(), { token: 'other', nickname: 'n' });
  stubFetch(() => { throw new Error('down'); });
  const r = await authMe('other');
  assert.equal(r.code, 'NETWORK');
  assert.deepEqual(loadSession(), { token: 'other', nickname: 'n' });
});

test('authLogout clears the session even if the server call fails', async () => {
  saveSession({ token: 'tk', nickname: 'n' }, true);
  stubFetch(() => { throw new Error('down'); });
  await authLogout('tk');
  assert.equal(loadSession(), null);
  assert.match(calls[0].url, /account_logout$/);
  assert.deepEqual(calls[0].body, { p_token: 'tk' });
});

test('getTabId is stable per tab, stored in sessionStorage; falls back to memory', () => {
  const a = getTabId();
  assert.match(a, /^[A-Za-z0-9_-]{8,}$/);
  assert.equal(getTabId(), a);
  assert.equal(sessionStorage.getItem('game.tabId'), a);
  sessionStorage.removeItem('game.tabId');
  assert.equal(getTabId(), a); // memoized in memory too
});
