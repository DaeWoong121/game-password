# Browser smoke test for the free-for-all mode (M1).
#   npm run build && python3 tests/smoke.py
# Serves the repo root over a local http server and opens play.html?fake in three pages of ONE
# browser context (BroadcastChannel only reaches pages of the same profile; every page has its own
# sessionStorage, so its own tab id). The account RPCs are mocked with route(); nothing leaves the
# machine. Writes dist/shot-lobby.png (room), shot-round.png, shot-result.png (+ shot-lobby-start.png,
# shot-round-b.png, shot-round-1080.png).
import os, sys, json, time, threading, functools
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, 'dist')
PAGE = os.path.join(ROOT, 'play.html')

fails = []
def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond: fails.append(msg)

if not os.path.isfile(PAGE) or not os.path.isfile(os.path.join(DIST, 'index.html')):
    print('FAIL play.html / dist/index.html missing (run npm run build)')
    sys.exit(1)

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_address[1]}/play.html?fake'

# ---- shared accounts mock (public.account_* RPCs) ----
SUPA = 'https://ezzrzmfpdhyjqtrdpapo.supabase.co'
CORS = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'}
USERS = {'철수': 'pass11', '영희': 'pass22', '민수': 'pass33'}
tokens = {}
outside = []
def rpc_fail(route, err):
    return route.fulfill(status=400, headers=CORS, content_type='application/json', body=json.dumps({'code': 'P0001', 'message': err}))
def supa_route(route):
    req = route.request
    if req.method == 'OPTIONS': return route.fulfill(status=204, headers=CORS)
    fn = req.url.split('/rpc/')[1].split('?')[0] if '/rpc/' in req.url else ''
    b = req.post_data_json or {}
    if fn == 'account_login':
        if b.get('p_nickname') not in USERS: return rpc_fail(route, 'NO_ACCOUNT')
        if USERS[b['p_nickname']] != b.get('p_password'): return rpc_fail(route, 'WRONG_PASSWORD')
        tok = f"tok-{b['p_nickname']}-{len(tokens)}"
        tokens[tok] = b['p_nickname']
        return route.fulfill(status=200, headers=CORS, content_type='application/json', body=json.dumps(tok))
    if fn == 'account_me':
        if b.get('p_token') not in tokens: return rpc_fail(route, 'BAD_TOKEN')
        return route.fulfill(status=200, headers=CORS, content_type='application/json', body=json.dumps(tokens[b['p_token']]))
    if fn == 'account_logout':
        tokens.pop(b.get('p_token'), None)
        return route.fulfill(status=204, headers=CORS, body='')
    return route.fulfill(status=404, headers=CORS, content_type='application/json', body='{}')
def other_route(route):
    u = route.request.url
    if u.startswith(SUPA + '/'): return supa_route(route)
    if u.startswith('http://127.0.0.1') or u.startswith('data:') or u.startswith('blob:'): return route.continue_()
    outside.append(u)
    return route.abort()

def B(pg, expr):  # read from the test hook
    return pg.evaluate('() => { const b = window.__battle; return ' + expr + '; }')

def screen(pg):
    return B(pg, 'b.screen')

def wait_screen(pg, name, ms=15000):
    pg.wait_for_function('(n) => window.__battle && window.__battle.screen === n', arg=name, timeout=ms)

def fits(pg):
    return pg.evaluate('''() => ({ ok: document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight
        && document.body.scrollWidth <= innerWidth && document.body.scrollHeight <= innerHeight,
        sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, iw: innerWidth, ih: innerHeight })''')

def overlaps(pg, sels):
    # every pair of the given visible boxes must not intersect
    return pg.evaluate('''(sels) => { const r = sels.map((s) => [s, document.querySelector(s)]).filter(([, e]) => e && e.offsetParent)
        .map(([s, e]) => [s, e.getBoundingClientRect()]); const bad = [];
        for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const a = r[i][1], b = r[j][1];
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) bad.push(r[i][0] + ' x ' + r[j][0]); }
        return bad; }''', sels)

def monster_point(pg):
    b = pg.locator('canvas#view').bounding_box()
    return b['x'] + b['width'] * 360 / 480, b['y'] + b['height'] * 160 / 270

def close_gacha(pg):
    for _ in range(6):
        if not B(pg, 'b.gachaShown()'): return
        b = pg.locator('canvas#view').bounding_box()
        pg.mouse.click(b['x'] + b['width'] * 0.3, b['y'] + b['height'] * 0.5)
        pg.wait_for_timeout(150)

def hunt(pg, n, gap=75):
    x, y = monster_point(pg)
    for _ in range(n):
        pg.mouse.click(x, y)
        pg.wait_for_timeout(gap)

def login(pg, nick):
    pg.goto(URL)
    pg.wait_for_selector('.lg-input')
    inputs = pg.locator('.lg-input')
    inputs.nth(0).fill(nick)
    inputs.nth(1).fill(USERS[nick])
    pg.locator('.lg-check input').uncheck()  # sessionStorage only: the three pages share localStorage
    pg.locator('.lg-btn').click()
    wait_screen(pg, 'lobby')

errors = []
with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True)
    ctx = br.new_context(viewport={'width': 1280, 'height': 800})
    ctx.route('**/*', other_route)  # one handler: the account RPCs are answered, other hosts refused
    pages = {}
    for nick in ('철수', '영희', '민수'):
        pg = ctx.new_page()
        pg.on('pageerror', lambda e, n=nick: errors.append(f'{n}: {e}'))
        pg.on('console', lambda m, n=nick: errors.append(f'{n} console: {m.text}') if m.type == 'error' else None)
        pages[nick] = pg
    A, Bp, C = pages['철수'], pages['영희'], pages['민수']

    # ---- login -> lobby
    for nick, pg in pages.items(): login(pg, nick)
    check(A.locator('#lbWho').inner_text().find('철수') >= 0, 'lobby shows the account nickname')
    check(fits(A)['ok'], f'lobby fits 1280x800 {fits(A)}')
    A.screenshot(path=os.path.join(DIST, 'shot-lobby-start.png'))

    # ---- create / join
    A.locator('#lbCreate').click()
    wait_screen(A, 'room')
    code = A.locator('#roomCode').inner_text().strip()
    check(len(code) == 4 and code.isupper() and not any(ch in code for ch in '0O1I'), f'room code looks right ({code})')
    Bp.locator('#lbCode').fill('zzzz')
    Bp.locator('#lbJoin').click()
    Bp.wait_for_function("() => document.querySelector('#lbErr').textContent.length > 0", timeout=20000)
    check('찾을 수 없' in Bp.locator('#lbErr').inner_text(), 'unknown code is rejected in Korean')
    for pg in (Bp, C):
        pg.locator('#lbCode').fill(code.lower())
        pg.locator('#lbJoin').click()
        wait_screen(pg, 'room')
    A.wait_for_function("() => document.querySelectorAll('#roomPlayers .rp').length === 3", timeout=10000)
    check(A.locator('#roomPlayers .rp').count() == 3, 'host sees 3 players')
    check(A.locator('#startBtn').is_disabled(), 'start is disabled until everyone is ready')
    check(Bp.locator('#startBtn').count() == 0 or not Bp.locator('#startBtn').is_visible(), 'non-host has no start button')
    A.locator('.minBtn[data-min="3"]').click()
    Bp.wait_for_function("() => document.querySelector('.minBtn[data-min=\"3\"]').classList.contains('on')", timeout=5000)
    check(True, 'round length setting reaches the other players')
    Bp.locator('#readyBtn').click()
    C.locator('#readyBtn').click()
    A.wait_for_function("() => !document.querySelector('#startBtn').disabled", timeout=5000)
    check(fits(A)['ok'], f'room fits 1280x800 {fits(A)}')
    A.screenshot(path=os.path.join(DIST, 'shot-lobby.png'))

    # ---- start: countdown -> round
    A.locator('#startBtn').click()
    for pg in pages.values(): wait_screen(pg, 'round')
    check(C.locator('#countdown').is_visible(), 'countdown overlay shows')
    for pg in pages.values(): pg.wait_for_function('() => window.__battle.started', timeout=6000)
    seeds = [B(pg, 'b.P.seed') for pg in pages.values()]
    check(len(set(seeds)) == 3, 'each player has its own rng seed')
    check(all(B(pg, 'b.P.tickets') == 1 and B(pg, 'b.P.gold') == 0 for pg in pages.values()), 'same start: 1 ticket, 0 gold, bare hands')

    # ---- free pull, hunt, enhance on every page
    for pg in pages.values():
        pg.locator('#pull1').click()
        pg.wait_for_timeout(200)
        close_gacha(pg)
    check(all(B(pg, 'b.P.equip') is not None for pg in pages.values()), 'the free pull equips a weapon')
    for pg in pages.values(): hunt(pg, 14)
    for pg in pages.values():
        for _ in range(3):
            if not pg.locator('#enhanceBtn').is_disabled(): pg.locator('#enhanceBtn').click(); pg.wait_for_timeout(120)
    enh = [B(pg, 'b.P.stats.enhances') for pg in pages.values()]
    check(all(e >= 1 for e in enh), f'everyone enhanced ({enh})')
    lvA = B(A, 'b.P.inv.find((i) => i.uid === b.P.equip).lv')
    check(A.locator('#enhName').inner_text().find('+' + str(lvA)) >= 0, 'enhance panel shows the weapon level')

    # ---- click limit: 18 per second, trusted only, Space hold = one hit
    A.wait_for_timeout(1100)
    c0 = B(A, 'b.attackClicks')
    x, y = monster_point(A)
    t0 = time.time()
    for _ in range(40): A.mouse.click(x, y)
    dt = time.time() - t0
    c1 = B(A, 'b.attackClicks')
    import math
    check(0 < c1 - c0 <= 18 * max(1, math.ceil(dt)) and c1 - c0 < 40, f'click limit: {c1 - c0} of 40 rapid clicks counted in {dt:.2f}s')
    A.wait_for_timeout(1100)
    c0 = B(A, 'b.attackClicks')
    A.evaluate('''() => { const c = document.querySelector('canvas#view'), r = c.getBoundingClientRect();
        for (let i = 0; i < 10; i++) c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: r.left + r.width * 0.75, clientY: r.top + r.height * 0.6 }));
        for (let i = 0; i < 5; i++) document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true })); }''')
    check(B(A, 'b.attackClicks') == c0, 'script-made clicks / keys do not attack')
    A.keyboard.down('Space'); A.keyboard.down('Space'); A.keyboard.down('Space'); A.keyboard.up('Space')
    A.wait_for_timeout(100)
    check(B(A, 'b.attackClicks') == c0 + 1, f'held Space is one attack ({B(A, "b.attackClicks") - c0})')

    # ---- 11-pull with an overflowing 보관함 (fake-mode gold hook) -> feed + auto-sell notice
    Bp.evaluate('() => window.__battle.addGold(2e6)')
    Bp.locator('#buy10').click()
    Bp.wait_for_timeout(100)
    Bp.locator('#pull10').click()
    Bp.wait_for_timeout(300)
    close_gacha(Bp)
    check(B(Bp, 'b.P.inv.length') == 10, f'보관함 capped at 10 ({B(Bp, "b.P.inv.length")})')
    feedB = Bp.locator('#feed').inner_text()
    check('자동 판매' in feedB and '보관함이 가득' in feedB, 'own feed says weapons were auto-sold because the 보관함 was full')
    A.wait_for_function("() => /영희/.test(document.querySelector('#feed').textContent) && /뽑음/.test(document.querySelector('#feed').textContent)", timeout=5000)
    check(True, 'another player sees "영희 ... 뽑음" in the feed')
    A.wait_for_function("() => { const c = document.querySelector('.pcard[data-nick=\"영희\"]'); return c && c.querySelector('img') && /공격력/.test(c.textContent); }", timeout=5000)
    check(True, 'opponent card shows weapon picture and attack')
    # ---- background tab: no animation frames -> logic + snapshots still run; an action right
    # before hiding reaches the others (forced + trailing sends)
    pidC = B(C, 'b.room.me.id')
    C.evaluate('() => { window.__battle.addGold(5e5); window.__rafSaved = window.requestAnimationFrame; window.requestAnimationFrame = () => 0; }')
    C.wait_for_timeout(150)
    t_before = B(C, 'b.P.time')
    lvC = B(C, 'b.P.inv.find((i) => i.uid === b.P.equip).lv')
    C.locator('#enhanceBtn').click()
    f0 = B(C, 'b.snapForced')
    C.evaluate("""() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        document.dispatchEvent(new Event('visibilitychange')); }""")
    check(B(C, 'b.snapForced') == f0 + 1, 'hiding the page forces a snapshot send')
    scoreC = B(C, 'b.score()')
    check(B(C, 'b.P.inv.find((i) => i.uid === b.P.equip).lv') == lvC + 1, f'민수 enhanced to +{lvC + 1} with frames stopped')
    A.wait_for_function('([pid, sc]) => (window.__battle.room.snapshots[pid] || {}).score === sc', arg=[pidC, scoreC], timeout=3000)
    check(True, 'the new weapon reached the host without animation frames')
    C.wait_for_timeout(600)
    check(B(C, 'b.P.time') > t_before + 400, 'round logic keeps running without animation frames')
    C.evaluate("() => { delete document.visibilityState; window.requestAnimationFrame = window.__rafSaved; }")
    rankTxt = A.locator('#myRank').inner_text()
    check('/3' in rankTxt, f'top bar shows my rank ({rankTxt})')
    check(fits(A)['ok'], f'round fits 1280x800 {fits(A)}')
    bad = overlaps(A, ['#topbar', '#viewBox', '#cards', '#feedBox', '#pEnh', '#pGacha', '#pInv'])
    check(not bad, f'round panels do not overlap {bad}')
    # select + equip from the 보관함
    Bp.locator('#inv .cell').nth(0).click()
    check(Bp.locator('#invInfo').inner_text().strip() != '', 'selecting a 보관함 slot shows its traits')
    A.screenshot(path=os.path.join(DIST, 'shot-round.png'))
    Bp.screenshot(path=os.path.join(DIST, 'shot-round-b.png'))

    # ---- refresh recovery (B reloads mid-round)
    Bp.wait_for_timeout(1200)  # past one save tick
    before = Bp.evaluate('() => { const b = window.__battle; return { inv: b.P.inv.map((i) => i.uid + ":" + i.id + ":" + i.lv), gold: b.P.gold, rng: b.rngState(), time: b.P.time, pulls: b.P.stats.pulls }; }')
    Bp.reload()
    wait_screen(Bp, 'round', 25000)
    Bp.wait_for_function('() => window.__battle.started', timeout=5000)
    after = Bp.evaluate('() => { const b = window.__battle; return { inv: b.P.inv.map((i) => i.uid + ":" + i.id + ":" + i.lv), gold: b.P.gold, rng: b.rngState(), time: b.P.time, pulls: b.P.stats.pulls }; }')
    check(after['inv'] == before['inv'] and after['pulls'] == before['pulls'], 'refresh keeps the 보관함 and stats')
    check(after['gold'] >= before['gold'], f"refresh keeps the gold ({before['gold']} -> {after['gold']})")
    check(after['rng'] == before['rng'], 'refresh continues the rng (no replayed outcomes)')
    check(after['time'] > before['time'], 'refresh continues the round clock')
    A.wait_for_function("() => { const c = document.querySelector('.pcard[data-nick=\"영희\"]'); return c && !c.classList.contains('off'); }", timeout=10000)
    check(True, 'the reloaded player is online again for the others')

    # ---- 1920x1080 layout
    A.set_viewport_size({'width': 1920, 'height': 1080})
    A.wait_for_timeout(300)
    check(fits(A)['ok'], f'round fits 1920x1080 {fits(A)}')
    bad = overlaps(A, ['#topbar', '#viewBox', '#cards', '#feedBox', '#pEnh', '#pGacha', '#pInv'])
    check(not bad, f'1080 round panels do not overlap {bad}')
    A.screenshot(path=os.path.join(DIST, 'shot-round-1080.png'))
    A.set_viewport_size({'width': 1280, 'height': 800})

    # ---- last 30 s: red border, then the end -> same results everywhere
    A.evaluate('() => window.__battle.skip(window.__battle.round.endAt - window.__battle.hostNow() - 20000)')
    A.wait_for_function("() => document.body.classList.contains('final')", timeout=5000)
    check(C.evaluate("() => new Promise((r) => setTimeout(() => r(document.body.classList.contains('final')), 800))"), 'last 30 s: red border on every page')
    snaps_ok = A.evaluate('() => Object.keys(window.__battle.room.snapshots).length')
    check(snaps_ok == 3, f'host has snapshots from all 3 players ({snaps_ok})')
    expectB = B(Bp, 'b.score()')
    A.evaluate('() => window.__battle.skip(window.__battle.round.endAt - window.__battle.hostNow() + 50)')
    for pg in pages.values(): wait_screen(pg, 'result', 15000)
    rows = [pg.evaluate("() => [...document.querySelectorAll('#resList .rrow')].map((r) => r.dataset.nick + '#' + r.dataset.rank + '#' + r.dataset.score)") for pg in pages.values()]
    check(len(rows[0]) == 3 and rows[0] == rows[1] == rows[2], f'results match on every page {rows[0]}')
    scores = [int(r.split('#')[2]) for r in rows[0]]
    check(scores == sorted(scores, reverse=True), 'results are ordered by attack')
    rowB = [r for r in rows[0] if r.startswith('영희#')][0]
    check(int(rowB.split('#')[2]) == expectB, f'영희 judged with her final weapon ({rowB} vs {expectB})')
    check(A.locator('#resHigh').inner_text().find('최고 강화') >= 0, 'result highlights shown')
    check(fits(A)['ok'], f'result fits 1280x800 {fits(A)}')
    A.screenshot(path=os.path.join(DIST, 'shot-result.png'))
    A.set_viewport_size({'width': 1920, 'height': 1080})
    check(fits(A)['ok'], f'result fits 1920x1080 {fits(A)}')
    A.set_viewport_size({'width': 1280, 'height': 800})

    # ---- 한 판 더: back to the same room
    for pg in pages.values(): pg.locator('#againBtn').click()
    for pg in pages.values(): wait_screen(pg, 'room')
    check(A.locator('#roomCode').inner_text().strip() == code, '한 판 더 returns to the same room')
    check(A.locator('#roomPlayers .rp').count() == 3, 'everyone is still in the room')

    check(not outside, f'no request left the machine {outside[:3]}')
    errs = [e for e in errors if 'favicon' not in e]
    check(not errs, f'no page errors {errs[:5]}')
    br.close()
srv.shutdown()

print(f'\n{len(fails)} failure(s)')
sys.exit(1 if fails else 0)
