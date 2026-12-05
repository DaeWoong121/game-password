# 강화 배틀 로얄

친구들과 한 방에 모여 5분 동안 사냥하고, 검을 강화하고, 뽑기를 돌리고, 방해 카드로 서로를 흔드는 2~8인 실시간 브라우저 게임이에요. 개인전과 팀전이 있고, 마지막에 장착한 무기의 공격력이 가장 센 사람(또는 팀)이 이겨요.

## 링크

- 소개 페이지: https://daewoong121.github.io/game-password/
- 게임: https://daewoong121.github.io/game-password/play.html
- 자매 게임 (같은 계정): https://daewoong121.github.io/sword-game/

GitHub Pages는 `main` 브랜치의 저장소 루트에서 배포돼요. `index.html`(소개)과 `play.html`(빌드 결과물)을 커밋해 두면 돼요. `dist/`는 임시 폴더라 git에 넣지 않아요.

## 빌드와 테스트

```sh
npm test                  # 단위 테스트 (node --test)
npm run build             # src/ -> play.html (+ dist/)
python3 tests/smoke.py    # 브라우저 스모크 테스트 (Playwright, 먼저 build)
node sim/bots.mjs         # 봇 시뮬레이션
```

로컬에서 여러 탭으로 멀티플레이를 시험하려면 `play.html?fake`로 열어요. Supabase 대신 BroadcastChannel을 써서, 같은 브라우저의 탭끼리만 연결돼요.

## Supabase 설정

1. Supabase 프로젝트의 SQL Editor에서 `sql/accounts.sql`을 한 번 실행해요. 검 강화 대장간의 랭킹 SQL을 먼저 실행한 뒤에 하세요.
2. 프로젝트에서 Realtime이 켜져 있어야 해요. 방 통신은 broadcast/presence를 쓰고 publishable key로 동작하므로, 따로 만들 테이블은 없어요.
