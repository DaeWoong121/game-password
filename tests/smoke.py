# Browser smoke test for the free-for-all mode (M1), interference cards (M2) and team mode (M3:
# a 4th page joins at the end for a 2v2 round).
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
USERS = {'철수': 'pass11', '영희': 'pass22', '민수': 'pass33', '지수': 'pass44'}
tokens = {}
outside = []
me_down = [False]  # account_me unreachable (network error) for the stored-session check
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
        if me_down[0]: return route.abort('internetdisconnected')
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
    check(B(A, "b.room.snapshots[b.room.players.find((p) => p.nickname === '영희').id].feed.some((i) => i.type === 'pull')"),
          'the pull reached the others inside 영희\'s snapshot (feed carried in snapshots)')
    # scripted clicks on the action buttons are ignored (like hunting): only real input acts
    st0 = Bp.evaluate("() => { const P = window.__battle.P; return [P.stats.enhances, P.stats.pulls, P.tickets, P.autoLv].join(); }")
    Bp.evaluate("() => ['enhanceBtn', 'pull1', 'pull10', 'buy1', 'buy10', 'autoBtn'].forEach((id) => document.getElementById(id).click())")
    Bp.wait_for_timeout(100)
    st1 = Bp.evaluate("() => { const P = window.__battle.P; return [P.stats.enhances, P.stats.pulls, P.tickets, P.autoLv].join(); }")
    check(st0 == st1, f'untrusted button clicks do nothing ({st0} -> {st1})')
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

    # ---- interference cards (fake-mode giveCard hook puts a card in the hand)
    pidA, pidB, pidC2 = B(A, 'b.room.me.id'), B(Bp, 'b.room.me.id'), B(C, 'b.room.me.id')
    check(A.locator('#hand .hcard').count() == 3, 'hand shows 3 slots')
    Bp.evaluate('() => window.__battle.addGold(1e5)')
    A.evaluate("() => window.__battle.giveCard('thief')")
    A.locator('#hand .hcard[data-card="thief"]').click()
    check(A.evaluate("() => document.body.classList.contains('aiming')"), 'an attack card asks for a target')
    goldB0, goldA0 = B(Bp, 'b.P.gold'), B(A, 'b.P.gold')
    A.locator('.pcard[data-nick="영희"]').click()
    Bp.wait_for_function('() => window.__battle.cardLog.received === 1', timeout=5000)
    check(Bp.locator('#hitBig').is_visible() and '도둑' in Bp.locator('#hitBig').inner_text(), 'received attack shows big on the target screen')
    Bp.screenshot(path=os.path.join(DIST, 'shot-card-hit.png'))
    goldB1 = B(Bp, 'b.P.gold')
    stolen = goldB0 - goldB1
    check(stolen == int(goldB0 * 0.15), f'theft: 영희 paid 15% of her gold ({stolen} of {goldB0})')
    A.wait_for_function('() => window.__battle.cardLog.paid === 1', timeout=5000)
    check(B(A, 'b.P.gold') - goldA0 == stolen, f'theft round trip: 철수 got {B(A, "b.P.gold") - goldA0} = {stolen}')
    check(B(A, 'b.P.stats.attacks') == 1 and B(A, 'b.P.cards.hand.length') == 0, 'the played card left the hand and counts as an attack')
    C.wait_for_function("() => /철수 → 영희 도둑/.test(document.querySelector('#feed').textContent) && /영희에게서 [0-9,.만]+G 훔침/.test(document.querySelector('#feed').textContent)", timeout=5000)
    check(True, 'a third player sees who hit whom in the feed')
    # duplicates: the same card / the same pay again under new room event ids -> applied once
    cid = B(Bp, 'b.P.cards.seen[b.P.cards.seen.length - 1]')
    A.evaluate('([cid, t]) => window.__battle.room.sendEvent("card", { cid, card: "thief", target: t })', [cid, pidB])
    Bp.evaluate('([cid, a, by, amt]) => window.__battle.room.sendEvent("pay", { ref: cid, to: a, by, card: "thief", amount: amt })', [cid, pidA, pidB, stolen])
    A.wait_for_timeout(800)
    check(B(Bp, 'b.P.gold') == goldB1 and B(Bp, 'b.cardLog.received') == 1, 'a repeated theft card is applied once')
    check(B(A, 'b.P.gold') - goldA0 == stolen and B(A, 'b.cardLog.paid') == 1, 'a repeated pay is added once')
    # curse on 민수 shows in his odds
    xC0 = C.locator('#oX').inner_text()
    A.evaluate("() => window.__battle.giveCard('curse')")
    A.locator('#hand .hcard[data-card="curse"]').click()
    A.locator('.pcard[data-nick="민수"]').click()
    C.wait_for_function('() => window.__battle.P.cards.curse === 1', timeout=5000)
    C.wait_for_timeout(300)
    check(C.locator('#oX').inner_text() != xC0 and '저주' in C.locator('#cardFx').inner_text(), f'curse raises 민수 destroy odds ({xC0} -> {C.locator("#oX").inner_text()})')
    # shield blocks
    Bp.evaluate("() => window.__battle.giveCard('shield')")
    Bp.locator('#hand .hcard[data-card="shield"]').click()
    check(B(Bp, 'b.P.cards.shieldUntil > b.P.time'), 'shield is up for 30 s')
    A.wait_for_function("() => /방패/.test(document.querySelector('.pcard[data-nick=\"영희\"]').textContent)", timeout=5000)
    check(True, 'others see the shield on the player card')
    A.evaluate("() => { const b = window.__battle; b.giveCard('confuse'); b.giveCard('hammer'); b.giveCard('bless'); }")
    A.locator('#hand .hcard[data-card="confuse"]').click()
    A.locator('.pcard[data-nick="영희"]').click()
    Bp.wait_for_function('() => window.__battle.cardLog.blocked === 1', timeout=5000)
    check(not B(Bp, 'b.P.cards.confuseUntil > b.P.time') and B(Bp, 'b.cardLog.received') == 1, 'shield nullifies the confusion')
    A.wait_for_function("() => /막힘/.test(document.querySelector('#feed').textContent)", timeout=5000)
    check('막힘' in A.locator('#hitBig').inner_text(), 'the attacker sees 막힘')
    A.locator('#hand .hcard[data-card="hammer"]').click()  # aiming, for the screenshot
    check(fits(A)['ok'], f'round with cards fits 1280x800 {fits(A)}')
    bad = overlaps(A, ['#topbar', '#viewBox', '#cards', '#handBox', '#feedBox', '#pEnh', '#pGacha', '#pInv'])
    check(not bad, f'card panel does not overlap {bad}')
    A.screenshot(path=os.path.join(DIST, 'shot-cards.png'))
    A.keyboard.press('Escape')
    check(not A.evaluate("() => document.body.classList.contains('aiming')"), 'Esc cancels targeting')
    # refresh: the applied card ids survive, a replay after reload is still ignored
    Bp.wait_for_timeout(1200)
    Bp.reload()
    wait_screen(Bp, 'round', 25000)
    Bp.wait_for_function('() => window.__battle.started', timeout=5000)
    goldB2 = B(Bp, 'b.P.gold')
    A.evaluate('([cid, t]) => window.__battle.room.sendEvent("card", { cid, card: "thief", target: t })', [cid, pidB])
    A.wait_for_timeout(800)
    check(B(Bp, 'b.P.gold') >= goldB2 and B(Bp, 'b.cardLog.received') == 0, 'after a refresh the same card is still applied only once')
    check(B(Bp, 'b.P.cards.shieldUntil > b.P.time'), 'the shield survives a refresh')

    # ---- 1920x1080 layout
    A.set_viewport_size({'width': 1920, 'height': 1080})
    A.wait_for_timeout(300)
    check(fits(A)['ok'], f'round fits 1920x1080 {fits(A)}')
    bad = overlaps(A, ['#topbar', '#viewBox', '#cards', '#handBox', '#feedBox', '#pEnh', '#pGacha', '#pInv'])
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
    hi = A.locator('#resHigh').inner_text()
    check('최다 방해' in hi and '철수' in hi, f'최다 방해 highlight names 철수 ({hi!r})')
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

    # ==== team mode (2v2): a 4th player joins, teams are picked, 수호 / gift / attack targets
    D = ctx.new_page()
    D.on('pageerror', lambda e: errors.append(f'지수: {e}'))
    D.on('console', lambda m: errors.append(f'지수 console: {m.text}') if m.type == 'error' else None)
    pages['지수'] = D
    login(D, '지수')
    D.locator('#lbCode').fill(code)
    D.locator('#lbJoin').click()
    wait_screen(D, 'room')
    A.wait_for_function("() => document.querySelectorAll('#roomPlayers .rp').length === 4", timeout=10000)
    check(Bp.locator('.modeBtn[data-mode="team"]').is_disabled(), 'only the host picks the mode')
    A.locator('.modeBtn[data-mode="team"]').click()
    for pg in pages.values():
        pg.wait_for_function("() => document.querySelectorAll('#roomPlayers .tblk').length === 2", timeout=5000)
    check(True, '팀전: every page shows 2 team blocks')
    check(A.locator('.teamsBtn[data-teams="2"]').evaluate("(b) => b.classList.contains('on')"), '2 teams by default')
    check(A.locator('.teamsBtn[data-teams="3"]').is_disabled(), '3 teams need 6 players (팀당 2명)')
    team_sizes = lambda pg: pg.evaluate("() => [...document.querySelectorAll('#roomPlayers .tblk')].map((b) => b.querySelectorAll('.rp').length)")
    check(team_sizes(A) == [2, 2], f'switching to 팀전 balances the teams {team_sizes(A)}')
    # everyone on red -> start blocked
    for pg in (A, Bp, C, D):
        if pg.locator('.tblk[data-team="1"] .joinTeam').count(): pg.locator('.tblk[data-team="1"] .joinTeam').click()
    A.wait_for_function("() => document.querySelectorAll('.tblk[data-team=\"1\"] .rp').length === 4", timeout=5000)
    for pg in (Bp, C, D): pg.locator('#readyBtn').click()
    A.wait_for_function("() => /빈 팀/.test(document.querySelector('#startBtn').textContent)", timeout=5000)
    check(A.locator('#startBtn').is_disabled(), 'start is blocked while a team is empty')
    A.locator('#shuffleBtn').click()
    A.wait_for_function("() => [...document.querySelectorAll('#roomPlayers .tblk')].every((b) => b.querySelectorAll('.rp').length === 2)", timeout=5000)
    check(True, '자동 섞기 makes 2 + 2')
    # explicit picks: 철수 + 영희 = 레드(1), 민수 + 지수 = 블루(2)
    for pg, t in ((A, 1), (Bp, 1), (C, 2), (D, 2)):
        if pg.locator(f'.tblk[data-team="{t}"] .joinTeam').count(): pg.locator(f'.tblk[data-team="{t}"] .joinTeam').click()
    same_teams = ("() => { const t = (n) => [...document.querySelectorAll('.tblk[data-team=\"' + n + '\"] .rp')].map((r) => r.dataset.nick).sort().join();"
                  " return t(1) === ['영희', '철수'].sort().join() && t(2) === ['민수', '지수'].sort().join(); }")
    for pg in pages.values(): pg.wait_for_function(same_teams, timeout=5000)
    check(True, 'players pick their own team; every page agrees')
    A.wait_for_function("() => !document.querySelector('#startBtn').disabled", timeout=5000)
    check(fits(A)['ok'], f'team room fits 1280x800 {fits(A)}')
    A.screenshot(path=os.path.join(DIST, 'shot-team-lobby.png'))
    A.locator('#startBtn').click()
    for pg in pages.values(): wait_screen(pg, 'round')
    for pg in pages.values(): pg.wait_for_function('() => window.__battle.started', timeout=6000)
    check(all(B(pg, 'b.P.cards.mode') == 'team' for pg in pages.values()), 'team round: team deck on every page')
    pid = {n: B(pg, 'b.room.me.id') for n, pg in pages.items()}
    for pg in pages.values():
        pg.locator('#pull1').click(); pg.wait_for_timeout(150); close_gacha(pg)
    A.wait_for_timeout(600)
    check(A.locator('#teamBar .tb').count() == 2 and '팀 순위' in A.locator('#myRank').inner_text(), 'team bar + team rank in the top bar')
    # attack card: only the other team is a target; a forged attack from a teammate is ignored
    A.evaluate("() => window.__battle.giveCard('curse')")
    A.locator('#hand .hcard[data-card="curse"]').click()
    tg = A.evaluate("() => [...document.querySelectorAll('.pcard.tgt')].map((c) => c.dataset.nick).sort()")
    check(tg == sorted(['민수', '지수']), f'attack card targets only the other team {tg}')
    A.locator('.pcard[data-nick="영희"]').click()
    A.wait_for_timeout(400)
    check(B(Bp, 'b.P.cards.curse') == 0 and A.locator('#hand .hcard[data-card="curse"]').count() == 1, 'clicking a teammate with an attack card does nothing')
    A.evaluate('(t) => window.__battle.room.sendEvent("card", { cid: "forged.1", card: "curse", target: t })', pid['영희'])
    A.wait_for_timeout(600)
    check(B(Bp, 'b.P.cards.curse') == 0, 'an attack card event from a teammate is ignored')
    if not A.evaluate("() => document.body.classList.contains('aiming')"): A.locator('#hand .hcard[data-card="curse"]').click()
    A.locator('.pcard[data-nick="민수"]').click()
    C.wait_for_function('() => window.__battle.P.cards.curse === 1', timeout=5000)
    check(True, 'the attack card hits the other team')
    # 수호 on a teammate (applied by the teammate, even with her shield up)
    Bp.evaluate("() => window.__battle.giveCard('shield')")
    Bp.locator('#hand .hcard[data-card="shield"]').click()
    A.evaluate("() => window.__battle.giveCard('guard')")
    A.locator('#hand .hcard[data-card="guard"]').click()
    tg = A.evaluate("() => [...document.querySelectorAll('.pcard.tgt')].map((c) => c.dataset.nick)")
    check(tg == ['영희'], f'수호 targets only my teammate {tg}')
    check(A.evaluate("() => document.body.classList.contains('friendly')"), 'friendly targeting style')
    A.screenshot(path=os.path.join(DIST, 'shot-team-aim.png'))
    A.locator('.pcard[data-nick="영희"]').click()
    Bp.wait_for_function('() => window.__battle.cardLog.guards === 1 && window.__battle.P.cards.guard === 1', timeout=5000)
    check('수호' in Bp.locator('#hitBig').inner_text() and '수호' in Bp.locator('#cardFx').inner_text(), '영희 sees 수호 (not blocked by her shield)')
    Bp.screenshot(path=os.path.join(DIST, 'shot-team-guard.png'))
    # 수호 saves a destroy: +18 with stacked curses -> enhance until the guard is used up
    Bp.evaluate("() => { const b = window.__battle, P = b.P; b.addGold(1e12); P.inv.find((i) => i.uid === P.equip).lv = 18; P.cards.curse = 30; }")
    tries = 0
    while B(Bp, 'b.P.cards.guard') == 1 and tries < 25:
        Bp.locator('#enhanceBtn').click(); Bp.wait_for_timeout(60); tries += 1
    check(B(Bp, 'b.P.cards.guard') == 0 and B(Bp, 'b.P.stats.destroys') == 0, f'수호 used up by a destroy roll without destroying ({tries} tries)')
    check('수호' in Bp.locator('#feed').inner_text(), '영희 feed says 수호 saved the weapon')
    Bp.evaluate("() => { window.__battle.P.cards.curse = 0; }")
    # gift: one teammate online -> sent at once, applied once, 10 s cooldown
    A.evaluate('() => window.__battle.addGold(100000)')
    gA0, gB0 = B(A, 'b.P.gold'), B(Bp, 'b.P.gold')
    check(A.locator('#giftRow').is_visible() and not A.locator('.giftBtn[data-share="0.25"]').is_disabled(), 'gift buttons in team mode')
    A.locator('.giftBtn[data-share="0.25"]').click()
    amt = int(gA0 * 0.25)
    check(B(A, 'b.P.gold') == gA0 - amt, f'the sender pays first ({amt})')
    Bp.wait_for_function('() => window.__battle.cardLog.giftsGot === 1', timeout=5000)
    check(B(Bp, 'b.P.gold') - gB0 == amt, f'영희 got {B(Bp, "b.P.gold") - gB0} = {amt}')
    A.wait_for_timeout(200)
    check(A.locator('.giftBtn[data-share="0.1"]').is_disabled() and '초' in A.locator('#giftCd').inner_text(), 'gift cooldown shown')
    C.wait_for_function("() => /철수 → 영희 [0-9,.만]+G 송금/.test(document.querySelector('#feed').textContent)", timeout=5000)
    check(True, 'the other team sees the gift in the feed')
    # replay the same gift under a new room event id -> still once
    gid = B(Bp, "b.P.cards.seen.find((k) => k.startsWith('gift:')).slice(5)")  # the id 영희 applied
    A.evaluate('([t, amt, gid]) => window.__battle.room.sendEvent("gift", { gid, to: t, amount: amt })',
               [pid['영희'], amt, gid])
    A.wait_for_timeout(700)
    check(B(Bp, 'b.cardLog.giftsGot') == 1 and B(Bp, 'b.P.gold') - gB0 == amt, 'a repeated gift is added once')
    check(fits(A)['ok'], f'team round fits 1280x800 {fits(A)}')
    bad = overlaps(A, ['#topbar', '#viewBox', '#cards', '#handBox', '#feedBox', '#pEnh', '#pGacha', '#pInv'])
    check(not bad, f'team round panels do not overlap {bad}')
    A.screenshot(path=os.path.join(DIST, 'shot-team-round.png'))
    A.set_viewport_size({'width': 1920, 'height': 1080})
    A.wait_for_timeout(300)
    check(fits(A)['ok'], f'team round fits 1920x1080 {fits(A)}')
    A.set_viewport_size({'width': 1280, 'height': 800})
    # end: identical team results on all 4 pages
    A.evaluate('() => window.__battle.skip(window.__battle.round.endAt - window.__battle.hostNow() + 50)')
    for pg in pages.values(): wait_screen(pg, 'result', 15000)
    sig = ("() => [...document.querySelectorAll('#resList .trow, #resList .rrow')].map((r) => r.className.split(' ')[0] + ':' + (r.dataset.team || '')"
           " + ':' + (r.dataset.nick || '') + ':' + (r.dataset.rank || '') + ':' + r.dataset.score + ':' + (r.dataset.gifted || ''))")
    rows = [pg.evaluate(sig) for pg in pages.values()]
    check(len(rows[0]) == 6 and all(r == rows[0] for r in rows), f'team results match on all 4 pages {rows[0]}')
    res = B(A, 'b.results.results')
    check(bool(res) and res.get('mode') == 'team' and len(res['teams']) == 2, 'results are a team ranking')
    t_scores = {t['team']: t['score'] for t in res['teams']}
    for t in (1, 2):
        best = max(p['score'] for p in res['players'] if p['team'] == t)
        check(t_scores[t] == best, f'team {t} score = its best weapon ({t_scores[t]})')
    chul = [p for p in res['players'] if p['nickname'] == '철수'][0]
    check(chul['gifted'] == amt and chul['cardsPlayed'] >= 2, f"철수 contribution: gifted {chul['gifted']}, cards {chul['cardsPlayed']}")
    check('송금' in A.locator('#resList').inner_text() and '레드팀' in A.locator('#resList').inner_text(), 'result shows team names and contribution')
    check(fits(A)['ok'], f'team result fits 1280x800 {fits(A)}')
    A.screenshot(path=os.path.join(DIST, 'shot-team-result.png'))
    A.set_viewport_size({'width': 1920, 'height': 1080})
    check(fits(A)['ok'], f'team result fits 1920x1080 {fits(A)}')
    A.set_viewport_size({'width': 1280, 'height': 800})

    # ---- stored session: a token check that cannot reach the server keeps the session (game
    # starts); a BAD_TOKEN answer clears it and shows the form. Own context (clean localStorage).
    ctx2 = br.new_context(viewport={'width': 1280, 'height': 800})
    ctx2.route('**/*', other_route)
    L = ctx2.new_page()
    L.on('pageerror', lambda e: errors.append(f'session page: {e}'))
    L.goto(URL)
    L.wait_for_selector('.lg-input')
    L.evaluate("() => localStorage.setItem('game.session', JSON.stringify({ token: 'tok-offline', nickname: '철수' }))")
    me_down[0] = True
    L.reload()
    wait_screen(L, 'lobby')
    check(L.locator('.lg-wrap').count() == 0, 'token check unreachable: stored session kept, game starts')
    check(L.evaluate("() => !!localStorage.getItem('game.session')"), 'stored session not cleared on a network error')
    me_down[0] = False
    L.reload()  # the mock does not know tok-offline -> BAD_TOKEN
    L.wait_for_selector('.lg-input', timeout=10000)
    check(L.evaluate("() => !localStorage.getItem('game.session')"), 'BAD_TOKEN clears the stored session and shows the form')
    ctx2.close()

    check(not outside, f'no request left the machine {outside[:3]}')
    errs = [e for e in errors if 'favicon' not in e]
    check(not errs, f'no page errors {errs[:5]}')
    br.close()
srv.shutdown()

print(f'\n{len(fails)} failure(s)')
sys.exit(1 if fails else 0)
