// Shared accounts (Supabase RPC): nickname + password -> 30-day token.
// No imports: this file is copied to sword-forge and bundled by build.mjs, so every
// top-level name is unique (auth*/AUTH*). The publishable key is public by design.
export const AUTH_URL = 'https://ezzrzmfpdhyjqtrdpapo.supabase.co';
export const AUTH_KEY = 'sb_publishable_rW82Db1Zht-zAQZ7i2nsNw_fukUWnO1';
export const AUTH_TIMEOUT_MS = 8000;
export const AUTH_NICK_MAX = 12;
export const AUTH_PW_MIN = 4;
export const AUTH_PW_MAX = 32;
const AUTH_SESSION_KEY = 'game.session';
const AUTH_TAB_KEY = 'game.tabId';

const AUTH_MESSAGES = {
  NICK_TAKEN: '이미 있는 닉네임이에요',
  WRONG_PASSWORD: '비밀번호가 달라요',
  NO_ACCOUNT: '없는 닉네임이에요 — 회원가입해 주세요',
  BAD_PASSWORD: '비밀번호는 4~32자',
  BAD_NICKNAME: '닉네임은 1~12자예요',
  BAD_TOKEN: '로그인이 만료됐어요 — 다시 로그인해 주세요',
  NETWORK: '서버에 연결할 수 없어요',
};

function authFail(code, fallback) {
  return { ok: false, error: AUTH_MESSAGES[code] || fallback || '알 수 없는 오류예요', code };
}

// Trim and check a nickname / password on the client (the server checks again).
function authCheckInput(nick, pw) {
  const nickname = String(nick == null ? '' : nick).trim();
  const len = [...nickname].length;
  if (len < 1 || len > AUTH_NICK_MAX) return authFail('BAD_NICKNAME');
  const pl = [...String(pw == null ? '' : pw)].length;
  if (pl < AUTH_PW_MIN || pl > AUTH_PW_MAX) return authFail('BAD_PASSWORD');
  return { ok: true, nickname };
}

// POST an rpc. Never throws: { ok: true, data } or { ok: false, error, code }.
async function authRpc(fn, params, timeoutMs) {
  const f = globalThis.fetch;
  if (typeof f !== 'function') return authFail('NETWORK');
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => { if (ctl) ctl.abort(); }, timeoutMs || AUTH_TIMEOUT_MS);
  try {
    const res = await f(`${AUTH_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: AUTH_KEY, Authorization: `Bearer ${AUTH_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      ...(ctl ? { signal: ctl.signal } : {}),
    });
    let body = null;
    try { body = await res.json(); } catch { /* empty / not JSON (void rpc) */ }
    if (res.ok) return { ok: true, data: body };
    const text = body && typeof body.message === 'string' ? body.message : '';
    const code = Object.keys(AUTH_MESSAGES).find((c) => c !== 'NETWORK' && text.includes(c));
    if (code) return authFail(code);
    return authFail('', `서버 오류 (${res.status}) — 잠시 후 다시 시도하세요`);
  } catch {
    return authFail('NETWORK');
  } finally { clearTimeout(timer); }
}

async function authCredentials(fn, nick, pw, opts) {
  const chk = authCheckInput(nick, pw);
  if (!chk.ok) return chk;
  const r = await authRpc(fn, { p_nickname: chk.nickname, p_password: pw }, opts && opts.timeoutMs);
  if (!r.ok) return r;
  if (typeof r.data !== 'string' || !r.data) return authFail('', '서버 응답이 올바르지 않아요');
  return { ok: true, token: r.data, nickname: chk.nickname };
}

export const authSignup = (nick, pw, opts) => authCredentials('account_signup', nick, pw, opts);
export const authLogin = (nick, pw, opts) => authCredentials('account_login', nick, pw, opts);

// Check a stored token. BAD_TOKEN also drops that token's stored session.
export async function authMe(token, opts) {
  const r = await authRpc('account_me', { p_token: String(token || '') }, opts && opts.timeoutMs);
  if (!r.ok) {
    if (r.code === 'BAD_TOKEN') {
      const s = loadSession();
      if (s && s.token === token) clearSession();
    }
    return r;
  }
  if (typeof r.data !== 'string' || !r.data) return authFail('', '서버 응답이 올바르지 않아요');
  return { ok: true, nickname: r.data, token };
}

// Always clears the local session, even when the server cannot be reached.
export async function authLogout(token, opts) {
  const r = await authRpc('account_logout', { p_token: String(token || '') }, opts && opts.timeoutMs);
  clearSession();
  return r.ok ? { ok: true } : r;
}

function authStore(name) {
  try { return globalThis[name] || null; } catch { return null; }
}

export function loadSession() {
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      const raw = authStore(name) && authStore(name).getItem(AUTH_SESSION_KEY);
      if (!raw) continue;
      const s = JSON.parse(raw);
      if (s && typeof s.token === 'string' && s.token && typeof s.nickname === 'string') {
        return { token: s.token, nickname: s.nickname };
      }
    } catch { /* corrupt or blocked storage: treat as no session */ }
  }
  return null;
}

// remember=true -> localStorage (survives restarts); otherwise sessionStorage only.
export function saveSession(session, remember) {
  const value = JSON.stringify({ token: session.token, nickname: session.nickname });
  const keep = authStore(remember ? 'localStorage' : 'sessionStorage');
  const drop = authStore(remember ? 'sessionStorage' : 'localStorage');
  try { if (drop) drop.removeItem(AUTH_SESSION_KEY); } catch { /* ignore */ }
  try { if (keep) keep.setItem(AUTH_SESSION_KEY, value); } catch { /* ignore */ }
}

export function clearSession() {
  for (const name of ['localStorage', 'sessionStorage']) {
    try { const st = authStore(name); if (st) st.removeItem(AUTH_SESSION_KEY); } catch { /* ignore */ }
  }
}

// Random id per browser tab (sessionStorage survives refresh, is not shared between tabs).
let authTabIdMemo = '';
export function getTabId() {
  if (authTabIdMemo) return authTabIdMemo;
  try {
    const st = authStore('sessionStorage');
    const old = st && st.getItem(AUTH_TAB_KEY);
    if (old) { authTabIdMemo = old; return old; }
  } catch { /* ignore */ }
  let id = '';
  try {
    const c = globalThis.crypto;
    if (c && typeof c.getRandomValues === 'function') {
      id = [...c.getRandomValues(new Uint8Array(9))].map((b) => b.toString(36).padStart(2, '0')).join('');
    }
  } catch { /* ignore */ }
  if (!id) id = Math.random().toString(36).slice(2) + Date.now().toString(36);
  authTabIdMemo = id;
  try { const st = authStore('sessionStorage'); if (st) st.setItem(AUTH_TAB_KEY, id); } catch { /* ignore */ }
  return id;
}
