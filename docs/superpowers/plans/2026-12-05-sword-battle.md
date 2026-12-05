# 강화 배틀 로얄 + 공통 로그인 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 친구 2~8명이 방 코드로 모여 5분 동안 사냥·강화·뽑기·방해 카드로 겨루는 실시간 웹게임(개인전·팀전)을 만들고, 검 강화 대장간과 공통으로 쓰는 닉네임+비밀번호 로그인을 붙인다.

**Architecture:** 새 저장소 `/home/claude/game-password`(GitHub `DaeWoong121/game-password`)에 sword-forge와 같은 구조(src 모듈 → build.mjs → 단일 HTML, node:test, Playwright smoke)로 만든다. 게임 규칙은 sword-forge의 balance/logic/gacha/sprites/render/audio를 복사해 배틀용으로 줄인다. 네트워크는 `src/net.js`의 전송 계층 인터페이스 뒤에 숨기고, 실제는 Supabase Realtime(supabase-js를 jsDelivr에서 고정 버전 로드), 테스트는 BroadcastChannel/메모리 가짜 전송을 쓴다. 계정은 Supabase SQL 함수 + `src/auth.js`(두 저장소에 같은 파일).

**Tech Stack:** 바닐라 JS ES modules, canvas 2D, WebAudio, Supabase (REST RPC + Realtime broadcast/presence, supabase-js v2 고정 버전 CDN), Node 22 node:test, Python Playwright + /usr/bin/google-chrome.

**Spec:** `docs/superpowers/specs/2026-12-04-sword-battle-design.md` (§5.7 결정, §8 로그인 포함)

## Global Constraints

- Supabase URL `https://ezzrzmfpdhyjqtrdpapo.supabase.co`, 공개 키 `sb_publishable_rW82Db1Zht-zAQZ7i2nsNw_fukUWnO1` (기존 프로젝트 재사용). 이 작업 공간에서 Supabase 접속 불가 → 모든 네트워크 테스트는 가짜 전송/모킹
- 닉네임 1~12자(앞뒤 공백 제거), 비밀번호 4~32자, bcrypt 해시만 저장, 토큰은 30일·서버엔 해시만
- 방 2~8명, 방 코드 4자리 대문자(헷갈리는 0/O/1/I 제외), 라운드 3/5/7분(기본 5), 시작 3초 카운트다운
- 승리: 종료 순간 장착 무기 공격력(등급 배율 × 강화 공격력 × power 특성, 맨손은 맨손 공격력) → 동률은 강화 단계 → 도달 시각 → 공동. 팀전은 팀 최강 무기
- 클릭 상한 초당 18회(클릭+스페이스바 합산), 스크립트 클릭 무시, 스페이스바 꾹 누르기 무시
- 상태 스냅샷 초당 2회 + 이벤트(고유 id, 중복 무시). 클라이언트 신뢰(조작 방지 비목표)
- 보관함 10칸, 파괴 시 보관함 최강 자동 장착(대전 템포), 보스·도감·파편·골드 상점·환생·방지권 없음
- UI 한국어, 도트 그림(imageSmoothing 끔), 1280×800·1920×1080 스크롤 없음
- 모든 src 파일의 최상위 이름은 서로 달라야 함(빌드 검사)

## Review Focus

1. 같은 계정이 두 탭/두 기기로 같은 방에 들어옴 → 두 번째는 거절하거나 첫 번째를 대체(유령 참가자 없음) (Task 4)
2. 방장이 라운드 중 나감 → 다른 사람이 방장 승계, 종료 시각 그대로, 결과 정상 (Task 4)
3. 라운드 중 새로고침 → 같은 계정으로 이어서 진행, 무기·골드 유지 (Task 5)
4. 이벤트 순서 뒤바뀜/중복(도둑 카드 두 번 적용, 송금 두 번 가산) → 한 번만 적용 (Task 6, 7)
5. 로그인 토큰 만료/삭제된 계정 → 로그인 화면으로 돌아가고 게임은 오류 없이 대기 (Task 1)

---

### Task 1: 저장소 골격 + 계정 SQL + 로그인 모듈

**Files:** Create `package.json`, `build.mjs`(sword-forge 것 복사·수정), `src/auth.js`, `src/login-ui.js`, `sql/accounts.sql`, `tests/auth.test.mjs`, `.gitignore`

**Interfaces:**
- `sql/accounts.sql` (멱등, 사용자 실행용): `rank_owners`에 정보 컬럼 없음 유지 + 새 테이블 `account_tokens(token_hash text pk, nickname text references rank_owners, expires_at timestamptz)` RLS on·anon 권한 없음; 함수(SECURITY DEFINER, `search_path = public, extensions`, anon execute): `account_signup(p_nickname, p_password) returns text`(새 닉네임만, 토큰 반환; 이미 있으면 `NICK_TAKEN`), `account_login(p_nickname, p_password) returns text`(틀리면 `WRONG_PASSWORD`, 없으면 `NO_ACCOUNT`), `account_me(p_token) returns text`(닉네임 또는 `BAD_TOKEN`), `account_logout(p_token) returns void`; 기존 `submit_speedrun_rank`·`submit_rebirth_rank`에 토큰 버전 오버로드 `(p_token text, ...)` 추가(토큰→닉네임 확인 후 기존 로직)
- `src/auth.js`: `AUTH_URL`, `AUTH_KEY`; `authSignup(nick, pw) => Promise<{ok, token?, nickname?, error?}>`, `authLogin`, `authMe(token)`, `authLogout(token)`; `loadSession() => {token, nickname}|null`, `saveSession(s, remember:boolean)`, `clearSession()` (localStorage 키 `game.session`, remember 아니면 sessionStorage, try/catch); 오류 코드를 한국어로: NICK_TAKEN "이미 있는 닉네임이에요", WRONG_PASSWORD "비밀번호가 달라요", NO_ACCOUNT "없는 닉네임이에요 — 회원가입해 주세요", BAD_PASSWORD "비밀번호는 4~32자", 네트워크 "서버에 연결할 수 없어요"
- `src/login-ui.js`: `mountLogin(container, {title, onAuthed(session)})` — 로그인/회원가입 탭, 닉네임·비밀번호, "로그인 유지" 체크, 오류 표시; 이미 세션이 있으면 `authMe`로 확인 후 바로 `onAuthed`, `BAD_TOKEN`이면 세션 지우고 로그인 화면
- `src/auth.js`·`src/login-ui.js`는 sword-forge에도 같은 파일로 복사됨(Task 2) → 외부 의존 없이 작성

- [ ] **Step 1: 실패하는 테스트** (`fetch` 스텁): 가입 성공 시 토큰 저장, NICK_TAKEN/WRONG_PASSWORD/NO_ACCOUNT/BAD_PASSWORD 한국어 메시지, 네트워크 오류·타임아웃, remember false면 localStorage에 안 남음, `authMe` BAD_TOKEN → `clearSession` 호출 경로, 닉네임 공백 제거·길이 검사는 서버 전에 클라이언트에서도
- [ ] **Step 2:** FAIL 확인 → **Step 3:** 구현 + `sql/accounts.sql` 작성 → **Step 4:** `npm test` PASS
- [ ] **Step 5:** 커밋 `feat: shared accounts (SQL + auth module + login UI)`

### Task 2: 검 강화 대장간에 로그인 붙이기 (저장소 `/home/claude/sword-forge`)

**Files (sword-forge):** Add `src/auth.js`, `src/login-ui.js` (Task 1과 동일 파일), Modify `build.mjs` ORDER, `src/main.js`, `src/ranking.js`, `src/index.template.html`, `index.html`(소개 페이지 우상단 로그인 상태만 표시 — 선택), `tests/`, `tests/smoke.py`

**Interfaces:**
- 게임 첫 화면 전에 로그인 화면(`mountLogin`), 인증 후 기존 흐름(모드 선택 → 게임). 우상단 "닉네임 · 로그아웃"
- 랭킹 등록: 비밀번호 입력칸 제거, 토큰 버전 RPC 사용. 토큰 함수가 아직 없으면(PGRST202) 기존 비밀번호 방식으로 대체하지 말고 "서버 업데이트 필요" 안내
- 게임 저장은 지금처럼 브라우저(계정과 무관), 로그아웃해도 저장 유지
- smoke: 로그인 화면 → (모킹된 RPC) 로그인 → 기존 스모크 전체 통과, 로그아웃 → 로그인 화면

- [ ] Step 1 테스트 → Step 2 FAIL → Step 3 구현 → Step 4 `npm test`, `npm run build`, `python3 tests/smoke.py` PASS → Step 5 커밋 `feat: login gate and token-based ranking` (push는 컨트롤러가)

### Task 3: 배틀 규칙 엔진 + 봇 시뮬레이션

**Files:** Create `src/balance.js`, `src/format.js`, `src/rng.js`, `src/logic.js`, `src/gacha.js` (sword-forge에서 복사 후 축소), `src/battle.js`, `sim/bots.mjs`, `tests/battle.test.mjs`

**Interfaces:**
- `src/battle.js`: `newPlayer(seed:number) => P`(골드 같음, 맨손, 뽑기권 1, 보관함 10칸), `tickPlayer(P, dt, rng) => event[]`, `clickPlayer(P, rng)`, `enhance(P, rng)`, `pull(P, n, rng)`, `buyTickets`, `sell`, `equip`, `buyAuto` (sword-forge 함수 재사용, 보스 없이 10킬마다 스테이지 상승), `weaponScore(P) => number`(= 승리 공격력), `rankPlayers(players[]) => {id, rank}[]`(동률 규칙), `rankTeams(teams) => ...`, `snapshot(P) => {gold, stage, weapon:{id,lv}|null, score, lvReachedAt}`
- `sim/bots.mjs`: 봇 2종(잘함: 18cps·합리적 판단 / 대충: 4cps·무작위 판단), 4인 개인전 1000판 시드별
- 밸런스 목표(spec §5.7): 2분 시점 1위가 최종 1위 ≤ 55%, 잘하는 봇 1:1 승률 65~85%, 평균 최고 강화 +15~+22 (5분 라운드)

- [ ] Step 1 테스트(동률 규칙, 팀 순위, 스냅샷, 결정적 시드) → FAIL → 구현 → `npm test`, `node sim/bots.mjs` 목표 통과(수치 조정) → 커밋 `feat: battle rules engine and bot sim`

### Task 4: 네트워크 계층 (방·동기화·방장)

**Files:** Create `src/net.js`, `src/net-supabase.js`, `src/net-fake.js`, `tests/net.test.mjs`

**Interfaces:**
- 전송 인터페이스 `Transport { join(room, me:{id,nickname,tabId}) ; leave() ; send(type, payload) ; onMessage(fn) ; onPresence(fn(list)) }`
- `net-supabase.js`: supabase-js v2(jsDelivr 고정 버전, 동적 `import()`)로 채널 `room:{CODE}`, presence + broadcast(self:false). 연결 실패 시 한국어 오류
- `net-fake.js`: 같은 프로세스 메모리 버스 + 브라우저 BroadcastChannel 버스(`?fake` 일 때 smoke에서 탭 간 통신)
- `src/net.js`: `createRoom(transport, nickname) => Room`, `joinRoom(transport, code, nickname)`; Room: `players`, `hostId`, `isHost`, `setSettings({mode, minutes, teams})`(방장만), `setReady`, `start()`(방장: seed·startAt·endAt 브로드캐스트), `sendSnapshot(s)`(초당 2회 제한), `sendEvent(type, data)`(id 부여), `on(type, fn)`, `clockOffset`(방장 핑퐁 3회 중앙값), 방장 승계(presence에서 방장 사라지면 가장 먼저 들어온 사람; endAt 유지), 같은 닉네임 두 번째 입장 → 먼저 있던 tabId가 살아 있으면 새 쪽 거절 메시지, 아니면 대체
- 이벤트 중복 무시(id 집합), 늦게 온 이벤트도 1회만

- [ ] Step 1 테스트(가짜 전송으로 3명: 입장·준비·시작, 스냅샷 전달, 방장 이탈→승계·endAt 유지, 중복 닉네임, 이벤트 중복 무시, 시계 보정) → FAIL → 구현 → PASS → 커밋 `feat: room networking with host handover`

### Task 5: 개인전 화면 (M1: 친구들과 바로 할 수 있는 상태)

**Files:** Create `src/sprites.js`, `src/render.js`, `src/audio.js` (sword-forge 복사·조정), `src/ui-lobby.js`, `src/ui-round.js`, `src/main.js`, `src/index.template.html`, `tests/smoke.py`

**Interfaces / 화면:**
- 로그인 → 로비(방 만들기 / 코드 입장) → 방(참가자, 준비, 방장 설정: 라운드 길이) → 카운트다운 → 라운드(왼쪽 대장간·오른쪽 사냥터·아래 강화/뽑기/보관함 패널, 위 타이머·내 순위, 오른쪽 사이드 상대 카드 실시간, 알림 피드, 마지막 30초 붉은 테두리) → 결과(순위, 최종 무기, 하이라이트, 한 판 더)
- 라운드 중 새로고침: 로컬 저장으로 복구, 방 재입장
- smoke(`?fake`): 브라우저 컨텍스트 3개(BroadcastChannel)로 방 생성·입장·시작·강화·결과 일치, 클릭 상한, 새로고침 복구, 스크린샷 dist/shot-lobby.png, shot-round.png, shot-result.png 확인

- [ ] 스모크 먼저 → 구현 → `npm test`, `npm run build`, smoke PASS, 스크린샷 확인 → 커밋 `feat: free-for-all mode`

### Task 6: 방해 카드 (M2)

**Files:** Create `src/cards.js`, `tests/cards.test.mjs`; Modify `src/ui-round.js`, `src/battle.js`, `sim/bots.mjs`

**Interfaces:** `CARDS`(저주, 도둑, 혼란, 망치 고장, 방패, 축복 — spec §5.3), 45초마다 1장(최대 3장, 방 시드 덱), `playCard(P, card, targetId) => event`, `applyCard(P, event) => {payEvent?}`(받는 쪽 적용, 방패 무효, 도둑은 받는 쪽이 금액 계산해 `pay` 이벤트로 돌려줌), 화면: 손패, 대상 선택, 받은 공격 크게 표시. 봇도 카드 사용, 밸런스 목표 유지.

- [ ] 테스트(각 카드 효과, 방패, 도둑 왕복·중복 1회, 축복 상한) → 구현 → 시뮬·스모크 PASS → 커밋 `feat: interference cards`

### Task 7: 팀전 (M3)

**Files:** Modify `src/net.js`(팀 설정), `src/battle.js`(`rankTeams`), `src/cards.js`(수호), `src/ui-lobby.js`, `src/ui-round.js`, tests

**Interfaces:** 방장이 개인전/팀전·팀 수 설정, 각자 팀 선택·자동 섞기, 팀원 골드 보내기(쿨다운 10초, `gift` 이벤트, 1회 적용), 수호 카드(팀원 다음 강화 파괴 보호), 공격 카드는 상대 팀만, 결과는 팀 순위 + 개인 기여

- [ ] 테스트(팀 순위, 송금 중복 1회, 수호, 공격 대상 제한) → 구현 → 스모크(4명 2v2) PASS → 커밋 `feat: team mode`

### Task 8: 소개 페이지 + 최종 확인 + 배포

- [ ] `index.html` 소개 페이지(게임 소개, 플레이 방법, "로그인하고 시작" → play.html), README
- [ ] 전체 테스트·스모크·시뮬, 최종 검토
- [ ] 컨트롤러가 GitHub push, Pages 켜는 법과 `sql/accounts.sql` 실행 안내
