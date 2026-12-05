// Login / signup screen (plain DOM, Korean). No imports: uses the globals of auth.js
// (authLogin, authSignup, authMe, loadSession, saveSession, clearSession) after bundling.
// Top-level names are prefixed lg / LG because the build concatenates every module.
const LG_CSS = `
.lg-wrap{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#14121f;z-index:9999;font-family:"Press Start 2P","DungGeunMo",monospace,sans-serif;color:#e8e4ff}
.lg-box{width:min(360px,92vw);padding:24px;background:#22203a;border:4px solid #6c5ce7;box-shadow:6px 6px 0 #0a0914;image-rendering:pixelated}
.lg-title{margin:0 0 16px;font-size:20px;text-align:center;color:#ffd166}
.lg-tabs{display:flex;gap:6px;margin-bottom:14px}
.lg-tab{flex:1;padding:8px;background:#2d2a4d;color:#a9a3d6;border:3px solid #3b3768;cursor:pointer;font:inherit;font-size:14px}
.lg-tab.lg-on{background:#6c5ce7;color:#fff;border-color:#a29bfe}
.lg-field{display:block;margin:0 0 10px;font-size:13px}
.lg-input{display:block;box-sizing:border-box;width:100%;margin-top:4px;padding:8px;background:#14121f;color:#fff;border:3px solid #3b3768;font:inherit;font-size:15px}
.lg-input:focus{outline:none;border-color:#ffd166}
.lg-check{display:flex;align-items:center;gap:6px;margin:4px 0 12px;font-size:13px;cursor:pointer}
.lg-btn{width:100%;padding:10px;background:#ffd166;color:#2a2200;border:3px solid #b8892a;cursor:pointer;font:inherit;font-size:16px;font-weight:bold}
.lg-btn:disabled{opacity:.5;cursor:default}
.lg-err{min-height:18px;margin:10px 0 0;font-size:13px;color:#ff7675;text-align:center}
`;

function lgInjectStyle() {
  if (document.querySelector('style.lg-style')) return;
  const st = document.createElement('style');
  st.className = 'lg-style';
  st.textContent = LG_CSS;
  document.head.appendChild(st);
}

function lgEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// mountLogin(container, { title, onAuthed(session) }): shows the form (or goes straight to
// onAuthed when a stored token is still valid, or cannot be checked for lack of a server).
// Returns { destroy() }.
export function mountLogin(container, opts) {
  lgInjectStyle();
  const { title = '로그인', onAuthed } = opts || {};
  const wrap = lgEl('div', 'lg-wrap');
  container.appendChild(wrap);
  let dead = false;
  const destroy = () => { dead = true; wrap.remove(); };

  function finish(session) {
    if (dead) return;
    destroy();
    if (typeof onAuthed === 'function') onAuthed(session);
  }

  function showForm() {
    wrap.textContent = '';
    const box = lgEl('form', 'lg-box');
    box.noValidate = true;
    box.appendChild(lgEl('h1', 'lg-title', title));
    let mode = 'login';
    const tabs = lgEl('div', 'lg-tabs');
    const tabLogin = lgEl('button', 'lg-tab lg-on', '로그인');
    const tabSignup = lgEl('button', 'lg-tab', '회원가입');
    tabLogin.type = tabSignup.type = 'button';
    tabs.append(tabLogin, tabSignup);
    box.appendChild(tabs);

    const nickLabel = lgEl('label', 'lg-field', '닉네임');
    const nick = lgEl('input', 'lg-input');
    nick.maxLength = 24; nick.autocomplete = 'username';
    nickLabel.appendChild(nick);
    const pwLabel = lgEl('label', 'lg-field', '비밀번호');
    const pw = lgEl('input', 'lg-input');
    pw.type = 'password'; pw.maxLength = 64; pw.autocomplete = 'current-password';
    pwLabel.appendChild(pw);
    const remLabel = lgEl('label', 'lg-check');
    const rem = lgEl('input');
    rem.type = 'checkbox'; rem.checked = true;
    remLabel.append(rem, document.createTextNode('로그인 유지'));
    const btn = lgEl('button', 'lg-btn', '로그인');
    btn.type = 'submit';
    const err = lgEl('p', 'lg-err');
    box.append(nickLabel, pwLabel, remLabel, btn, err);
    wrap.appendChild(box);

    function setMode(m) {
      mode = m;
      tabLogin.classList.toggle('lg-on', m === 'login');
      tabSignup.classList.toggle('lg-on', m === 'signup');
      btn.textContent = m === 'login' ? '로그인' : '회원가입';
      pw.autocomplete = m === 'login' ? 'current-password' : 'new-password';
      err.textContent = '';
    }
    tabLogin.addEventListener('click', () => setMode('login'));
    tabSignup.addEventListener('click', () => setMode('signup'));

    box.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (btn.disabled) return;
      btn.disabled = true; err.textContent = '';
      const r = await (mode === 'login' ? authLogin : authSignup)(nick.value, pw.value);
      if (dead) return;
      btn.disabled = false;
      if (!r.ok) { err.textContent = r.error; return; }
      const session = { token: r.token, nickname: r.nickname };
      saveSession(session, rem.checked);
      finish(session);
    });
    nick.focus();
  }

  const saved = loadSession();
  if (saved) {
    wrap.appendChild(lgEl('div', 'lg-box', '확인 중…'));
    authMe(saved.token).then((r) => {
      if (dead) return;
      if (r.ok) { finish({ token: saved.token, nickname: r.nickname }); return; }
      if (r.code === 'BAD_TOKEN') { clearSession(); showForm(); return; }
      // network / timeout / server trouble: the token may still be fine, so keep the stored
      // session and go on with it (a real BAD_TOKEN shows up on the next server call)
      finish(saved);
    });
  } else {
    showForm();
  }
  return { destroy };
}
