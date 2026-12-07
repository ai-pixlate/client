# pix/ate — Frontend

AI 상세페이지 로컬라이제이션 서비스의 프론트엔드입니다.

- **MVP 마일스톤** 2026-09-30 (중간발표)
- **최종 마일스톤** 2026-12-11 (최종발표)
- **기준 문서** [docs/reference/requirements.xlsx](docs/reference/requirements.xlsx) — 버전은 계속 바뀌므로 여기서 고정하지 않습니다. 현재 버전은 requirements.xlsx 내부 문서정보(00_문서정보 시트)를 기준으로 확인합니다.

## Requirements

| 항목 | 값 |
|---|---|
| Node | 20.9 이상 (Next.js 16 요구사항, `package.json`의 `engines` 참고) |
| 패키지 매니저 | npm — `package-lock.json` 하나만 사용합니다. 다른 lock file을 추가하지 마세요. |

## 기술 스택

| 영역 | 선택 |
|---|---|
| 프레임워크 | Next.js 16 (App Router) |
| 언어 | TypeScript (strict) |
| 스타일 | Tailwind CSS v4 — **스타일 시스템은 이것 하나만 사용** |
| 서버 데이터 | TanStack Query |
| 클라이언트 상태 | 기본은 `useState` / `useReducer`. 복잡한 에디터 상태만 Zustand |
| 폼 | React Hook Form + Zod |

같은 역할의 라이브러리를 중복해서 설치하지 않습니다.

## 시작하기

```bash
npm install
npm run dev
```

http://localhost:3000 에서 확인합니다.

## 환경 변수

```bash
cp .env.example .env.local
```

후 필요에 따라 값을 조정합니다.

| 변수 | 값 | 설명 |
|---|---|---|
| `NEXT_PUBLIC_API_MOCKING` | `enabled` / 미설정(또는 그 외 값) | `enabled`면 MSW(Mock Service Worker)를 사용합니다. 미설정 또는 그 외 값이면 실제 backend를 사용합니다(`NODE_ENV`와는 무관합니다). |
| `NEXT_PUBLIC_DEV_SELLER_EMAIL` | 이메일 문자열 | 실백엔드 개발 세션 로그인용 이메일입니다. 미설정 시 코드 기본값을 사용합니다. |
| `NEXT_PUBLIC_AUTH_MODE` | `session` / 미설정 | 실백엔드 세션 인증 opt-in 스위치입니다. `session`이면 Mock을 끈 실백엔드에서도 세션 인증·소셜 로그인·로그아웃 재시도를 켭니다. `next dev`와 production build 모두 적용됩니다. 미설정(또는 `session`이 아닌 값)이면 실백엔드는 기존 개발용 간이 로그인(dev-login)을 씁니다. client 번들에 들어가는 build 시점 값이라 production에서는 runtime env만 바꿔서 전환할 수 없고 다시 빌드해야 합니다. |
| `NEXT_PUBLIC_PIXLATE_FE_REVISION` | 전체 40자 commit SHA | 빌드 대상 commit(소문자 전체 40자, 짧은 SHA·태그 불가 — Docker 빌드에서 형식이 다르면 실패). 내부 렌더 경로가 `<html data-fe-revision>`으로 노출하고 BE가 `bundleId`(`fe-<SHA>`)와 대조합니다. build 시점 값입니다. |
| `PIXLATE_INTERNAL_RENDER_TOKEN` | 비밀 문자열 | **서버 runtime env 전용 secret.** 내부 렌더 경로(`/internal/typeset-render`)의 `x-pixlate-internal-render` 헤더와 비교합니다. 비어 있으면 경로가 항상 404입니다. `NEXT_PUBLIC_` 접두어·Docker build arg·`.env` 커밋 금지 — 컨테이너 실행 때만 주입합니다. |

인증 모드(`lib/auth/capability.ts`):

| 조합 | 인증 방식 | 소셜 로그인 | 로그아웃 재시도 | M1 정식 `로그아웃` 버튼 | M1 임시 로그아웃 시험 버튼 |
|---|---|---|---|---|---|
| Mock(`NEXT_PUBLIC_API_MOCKING=enabled`) | session | 켜짐 | 켜짐 | 보임 | 숨김 |
| 실백엔드 + `NEXT_PUBLIC_AUTH_MODE` 미설정(기본) | dev-login | 꺼짐(버튼 비활성, 요청 없음) | 꺼짐 | 숨김 | 숨김 |
| 실백엔드 + `NEXT_PUBLIC_AUTH_MODE=session` + `next dev` | session | 켜짐 | 켜짐 | 숨김 | **보임**(`isLocalAuthTestMode()`) |
| 실백엔드 + `NEXT_PUBLIC_AUTH_MODE=session` + production build | session | 켜짐 | 켜짐 | **보임** | 숨김 |

정식 `로그아웃` 버튼(`isAccountLogoutEnabled()` = session 모드이고 로컬 인증 시험 모드가 아님)은 M0·M1·M2·H 공통 헤더(`app/_components/app-header/app-header.tsx`, Figma header 1809:42006)와 N1~N6 작업용 헤더 우측에 있으며 기존 `lib/auth/logout.ts` `logout()`만 부릅니다. 로컬 인증 시험 모드의 임시 시험 버튼도 같은 헤더의 로그아웃 자리에 보입니다(헤더가 우측 상단 absolute 버튼을 덮어 누를 수 없었던 문제를 고침). 정식·임시 버튼은 동시에 보이지 않습니다.

로그인 후 홈은 H0(`/home`, 요구사항 v3.6.4 F-ACC-09)입니다. 같은 `/home` 이 로그인 전에는 공개 랜딩을 보입니다 — 새로고침 직후에는 보호 API 대신 세션만 확인하고(`lib/auth/runtime.ts` `probeSessionForPublicEntry`), 세션이 없으면 랜딩, 있으면 H0, 서버·네트워크 오류면 「확인 실패」 안내를 보입니다(로그아웃으로 보지 않음). 확인이 끝난 뒤의 세션 종료·다른 탭 로그아웃은 기존대로 G1(`/login`)으로 갑니다. 전체 보관함(M1)은 계속 `/` 이고 작업 나가기 목적지입니다.

Mock에서는 소셜 로그인(G1 → `/login/callback/{provider}` → H0 `/home`)과 세션 복구(401 → refresh → `/auth/me` → 원 요청 1회 재시도)를 MSW로 확인할 수 있습니다. 실백엔드 기본값은 위 개발용 간이 로그인이며 소셜 버튼은 요청을 보내지 않습니다. 실백엔드에서 session/social 인증을 쓰려면 `NEXT_PUBLIC_AUTH_MODE=session`을 명시해 실행·빌드합니다. BE와 실제 브라우저로 소셜 로그인을 시험할 때는 `BACKEND_ORIGIN=http://127.0.0.1:8000 NEXT_PUBLIC_API_MOCKING=disabled NEXT_PUBLIC_AUTH_MODE=session npx next dev -p 3000`으로 실행하고 `http://localhost:3000`으로 접속합니다(BE의 Origin·callback·쿠키가 `localhost:3000` 기준). 이 로컬 실서버 인증 시험 모드(`next dev` + `NEXT_PUBLIC_AUTH_MODE=session` + Mock 꺼짐, `isLocalAuthTestMode()`)에서만 M·H 공통 헤더의 로그아웃 자리에 **임시 로그아웃 진입점**(`로그아웃(인증 시험)`)이 보입니다. BE 로그아웃 계약 시험용이며 정식 로그아웃 UX 위치는 별도 디자인 확정 대상입니다. 일반 Mock 개발 환경과 production build에서는 보이지 않습니다 — production build에서 `NEXT_PUBLIC_AUTH_MODE=session`으로 session을 켜도 임시 시험 버튼은 숨겨집니다. 어느 쪽이든 access token은 메모리에만 두고 브라우저 저장소에 쓰지 않습니다. Mock 인증 시험 시나리오는 `lib/mock-api/auth-fixtures.ts`의 `pixlate:mock-auth-scenario`(sessionStorage) 설명을 참고합니다.

Mock(`NEXT_PUBLIC_API_MOCKING=enabled`)에서만 동작하는 확인용 주소입니다. Mock이 꺼져 있으면 무시됩니다.

| 주소 | 용도 |
| --- | --- |
| `/jobs/1?qaTypeset=1` | N5 Mock 조판 미리보기. 렌더 이미지 대신 글자 없는 면 위에 조판 규칙으로 번역문을 그려 줄바꿈·Auto Height·글자 크기를 눈으로 확인합니다. |
| `/jobs/1?scenario=n2-error` · `/jobs/1?scenario=n4-error` | N2·N4 전체 오류 화면 고정 |

Secret(JWT, access token, password 등)은 절대 Git에 커밋하지 않습니다 (`.env`, `.env.local`은 `.gitignore` 처리됨).

## 명령어

| 명령어 | 하는 일 |
|---|---|
| `npm run dev` | 개발 서버 실행 |
| `npm run build` | 프로덕션 빌드 |
| `npm run lint` | 코드 검사 |
| `npm run typecheck` | 타입 검사 (`tsc --noEmit`) |
| `npm run verify:coords` | **좌표 변환 자동 검증** (브라우저 불필요) |
| `npm run verify:n5-adapter` | N5 Adapter(OpenAPI DTO → ViewModel) 자동 검증 (브라우저 불필요) |
| `npm run verify:n5-preview-state` | N5 `/preview` 입력 상태·렌더 상태(시도·결과·최신)·지문 A/B·표시 규칙·서버 style 8키 변환 자동 검증 (브라우저 불필요) |
| `npm run verify:n5-confirm-barrier` | N5 [저장하러 가기] 저장·미리보기 장벽 판정(영향받은 섹션의 `/preview` 현재 상태 + 저장한 block 의 PATCH 응답 revision 이 `/blocks`·`renderInput` 에 그대로인지 — 대체된 과거 task 를 보지 않음, 이전/더 큰 revision·빈 번역·진행 중·실패·제외·계약 밖, 섹션 입력 지문 A(`/blocks` `sectionInputFingerprint`)=B(`/preview` `inputFingerprint`) — 다름·null 은 완료 아님) 자동 검증 (브라우저 불필요) |
| `npm run verify:n5-layout-adjust` | N5 블록 배치 저장(layoutAdjust — 계약 확정·서버 구현 대기) 요청 조립(바꾼 필드만·소수 유지·빈 객체 금지)·서버값 읽기(키 없음 ≠ null)·편집 기준·렌더 대상·쓰기 허용(Mock 만)·Mock 서버 정규화 자동 검증 (브라우저 불필요) |
| `npx playwright test e2e/n5-layout-adjust.spec.ts --project=chromium` | N5 배치 저장 흐름(손 놓을 때·[+][−] 1회 저장, revision·409·500, rerenderTaskId, Undo/Redo 재저장, 혼합 이력, 초안 보호, 실서버 쓰기 차단, Mock 계약) 검증 — MSW Mock 기준이며 실서버 검증이 아니다 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/n5-display-stability.spec.ts --project=chromium` | N5 표시 안정화 검증 — [확인] 저장·재렌더·완료·번역 전/후 전환 동안 local-typeset·새 문장 유지, `?mockPresign=rotate`(조회마다 presigned URL 변경)에서 같은 asset 을 다시 받지 않음, 전환 시 `/blocks`·`/preview` 재조회 0, 박스 폭 유지, 읽기 전용 block 조정 UI·배치 PATCH 없음, 확인 항목은 PATCH 직후 표시·[확인하고 저장] 뒤 미리보기 장벽 완료 전 confirm 0 — MSW Mock 기준이며 실서버 검증이 아니다 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/n5-stale-snapshot-race.spec.ts --project=chromium` | N5 stale snapshot race 검증 — PATCH 성공 전에 시작한 `/blocks`·`/preview` snapshot 이 늦게 도착해도 새 번역문·revision·local-typeset 유지, PATCH 뒤 시작한 snapshot 은 반영, PATCH 실패 시 초안 유지·confirm 0 — MSW Mock 기준이며 실서버 검증이 아니다 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/n5-rerender-display-hold.spec.ts --project=chromium` | N5 재렌더 중 편집 화면 유지 검증 — 수정 → PATCH → 재렌더 중 focus/visibility 재조회(`isCurrent=false`)·[저장하러 가기] 연속 저장·박스 폭 변경 뒤에도 편집한 섹션이 이전 서버 이미지(`previous-rendered-image`)로 돌아가지 않고 local-typeset 유지 — MSW Mock 기준 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/n5-task-retry.spec.ts --project=chromium` | N5 실패 작업 [다시 시도] 검증 — 번역 실패·미리보기 갱신 실패·섹션 렌더 실패가 서버 taskId 로 `POST /jobs/{jobId}/tasks/{taskId}/retry`(API-JOB-06)를 부르고, 새 시도를 추적해 끝나면 실패 표시 해제·최신 데이터 반영, 거절(409)이면 실패 유지 — MSW Mock 기준 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/n5-check-state.spec.ts --project=chromium` | N5 규칙 검사 상태(`TextBlock.check.state`) 검증 — `in_progress` 「검사 중…」·[저장하러 가기] 비활성·끝나면 재조회로 해제, `missing`·`outdated` 「검사 준비 중」(버튼 활성), `settled` 표시 없음, 확정 409 `check_not_settled` 시 N5 유지·안내·재조회 — MSW Mock 응답 가공 기준 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/n5-status-messages.spec.ts --project=chromium` | N5 상태 문구 trigger 검증 — 번역 실패(`translation_failed`), 검사 실패(블록 `check.state=failed`), 미리보기 실패(이 칸 저장의 재렌더 task failed), 일반 넘침 미노출, 받은 `autoAdjust` 표시를 Mock 으로 직접 만들어 확인 — MSW Mock 기준 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/n5-excluded-blocks.spec.ts --project=chromium` | N5 번역 제외 블록 검증(GS-02_002) — `/blocks` 15개 중 `isExcluded=true` 11개(제품 라벨·브랜드 로고)는 패널 행·캔버스 번호·overlay·클릭 영역(번역 전/후)·선택에 없고 1·2·8·15 4개만 보임, 선택된 블록이 재조회 뒤 제외되면 선택 해제 — MSW Mock 응답 가공 기준 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/n5-selection-bbox.spec.ts --project=chromium` | N5 선택 박스 검증 — 한 줄 제목·여러 줄 제목·긴 본문에서 선택 테두리·클릭 영역이 서버 박스(「번역 전」 bbox, 「번역 후」 renderInput 적용 box) × preview scale 한 번과 같고, 번역문 길이(Auto Height)로 바뀌지 않으며, 테두리는 화면 12px 여백만 더함 — MSW Mock 기준 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/n5-overflow-server-source.spec.ts --project=chromium` | N5 일반 넘침 안내 미노출 검증 — 서버 `render.result.overflow`·`width_overflow` 가 true 여도 「글자가 넘칩니다」·「영역 초과」가 보이지 않고, 번역문 수정 → 재렌더 → 재조회 흐름과 서버 넘침 값은 그대로이며 금지 표현·필수 문구 누락 신호는 계속 보임 — MSW Mock 기준 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/n6-export-download.spec.ts --project=chromium` | N6 [선택 항목 내보내기] 검증 — 폴더 선택(showDirectoryPicker) 없이 `POST /export` → artifactId → `GET /exports/{artifactId}/download` → 브라우저 기본 다운로드, 생성 실패·다운로드 주소 조회 실패 구분과 재시도 — MSW Mock 기준 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/n6-save-exit.spec.ts --project=chromium` | N6 [보관함에 저장] 검증 — 서버 저장 성공 뒤에만 보관함('/')으로 이동, 저장 실패 시 N6 유지·오류·다시 시도, 초록 「보관함에 저장됨」 없음, ✕ 는 저장 전후 모두 보이고 기존 작업 취소 확인창을 엶 — MSW Mock 기준 (Chromium, dev 서버 필요) |
| `npm run verify:n5-layout-edit` | N5 배치 영역 편집 순수 계산(이동·크기 조절·[+][-]·가운데선 snap, 섹션 경계) 자동 검증 (브라우저 불필요) |
| `npm run verify:n5-auto-height` | N5 자동 높이 공통 계산(`lib/n5/auto-height.ts`) — 줄 상자 높이와 ink 구분, `min(textHeightPx, 섹션 높이 − y)`, 하단 넘침 허용 오차 0, 0.5px 화면 안정화와 판정 분리, 저장 높이 보존, 판정 박스 겹침. 원본 규격 내부 렌더(`/internal/typeset-render`)의 `measure.overflow.bottom` 운영 연결(`applyAutoHeightOverflow`)과 A+ 경로 분리도 확인 (브라우저 불필요) |
| `npm run verify:n5-fit-judgement` | N5 자리 맞춤 판정(`lib/n5/fit-judgement.ts` · 운영 N5 패널 `use-n5-fit-judgement.ts`) — /preview `attempt.status`·`isCurrent` 진행 신호, 넘침(서버)·겹침(자동 높이 판정 박스)·이미지 경계 이탈(실제 ink — 섹션 촬영 영역 잘림 또는 최종 합성 이미지 이탈, BE–AI 계약 §6.6) 섹션 판정, 잴 수 없음(unknown) 구분, 이전 완료 판정 유지·판정 중 로딩·실패 시 이전 결과 유지·늦은 결과 무시 (브라우저 불필요) |
| `npm run verify:n5-history` | N5 실행 취소·다시 실행 이력 엔진(저장 성공 뒤 commit, 실패 시 불변) 자동 검증 (브라우저 불필요) |
| `npm run verify:save-idempotency` | 블록·섹션 PATCH 멱등 저장(요청 기록 보존·새 조작 새 키·키 생성 불가 시 미전송·layoutAdjust 형식·재생 헤더·409/5xx/503 분류·no-op 구분)과 응답 유실 복구(같은 키·같은 본문 재전송·결과 불명 동안 잠금 유지·보관 기한·계정 전환·이력 중복 방지) 자동 검증 — 서버는 Mock 멱등 기록 (브라우저 불필요) |
| `npm run verify:aplus-typeset-input` | A+ 조판 자동 조정(BE 개발용 v1)에 FE 가 줄 측정 입력(`lib/aplus/typeset-input.ts`) — 스타일 8키·사진/장식/1B 글 상자 구역·1A·3A 쌓는 칸 위치·상자 안 세로 가운데 (브라우저 불필요) |
| `npm run verify:aplus-vcenter` | A+ 4A·7A vcenter 묶음 세로 가운데(`lib/aplus/vcenter.ts` · `typeset-measure.ts`, 개발 경로 전용 — 운영·내부 렌더 비활성) — 묶음 ink 위·아래끝, 가운데 150, 상하 여백 24, 252 초과 too_tall, 인증 마크는 묶음에서 제외(데이터가 있으면 규격 자리에 그대로 — 활성 시 정책 미결), 측정 실패 시 이동값 없음, default·mirror 유지 (가짜 측정기, 브라우저 불필요) |
| `npm run verify:aplus-slot-save` | A+ 텍스트 슬롯 저장 전 검증(`lib/aplus/slot-save.ts`, 개발 화면 · 운영 PATCH 미연결) — 970×300 캔버스 경계(꼭 맞음 통과)·수/크기 오류, 부분 조정 합성·해제(자동값→기본값), 변경 없으면 요청 생략, fontScale 1.0≠해제 (브라우저 불필요) |
| `npm run verify:aplus-overlap` | A+ 모듈 글 박스 겹침 판정(`lib/aplus/overlap.ts`, PM 12-02) — 같은 모듈 글끼리만 비교(다른 모듈·제외 모듈 제외), 확정 확인창 「다른 요소와 겹침」 항목(막지 않음), regions 밖이어도 970×300 안이면 이동 허용·캔버스 경계 제한, 모듈 경계 이탈과 구분 (개발 화면 전용 · 브라우저 불필요) |
| `npm run verify:aplus-live` | A+ 1.2.0 실사용 연결 규칙(`lib/aplus/channel.ts` · `lib/aplus/live-review.ts` · `lib/aplus/live-release.ts`) — 채널은 code `amazon_us_aplus`·활성·`site` 일 때만, 작업 판정은 채널 code 로(site 만으로 A+ 아님), N1 사이즈 변경 → `site` + `channelSpecId`(Basic A+ 만), N5 확정 정책(원본 규격과 같음 — 막는 것: 저장 중 · 전체 제외 · 필수 칸 공란(서버 저장값) · 판정 중 · 경계 이탈 · 못 그림 · 측정 전 / 확인창 항목: 미저장 번역문 · 겹침), 경계 이탈 > 겹침, 확인창 항목 · 「모듈 N -m」, 셀러 배치(layoutAdjust) 저장값 읽기 · 바뀐 키만 보내기 · 캔버스 밖 차단, 캐시 교체, 빈 필수 칸 모듈도 그린다(실사용 화면만) (브라우저 불필요) |
| `npm run verify:aplus-typeset-apply` | A+ 자동 조판 적용 · 조판 측정 계약(`lib/aplus/applied-layout.ts` · `lib/aplus/measure-contract.ts`) — 줄바꿈 렌더 문구가 AI `collapse_breaks` 와 같은지 python3 로 대조(NBSP 유지 · 원문 불변), 셀러 → 자동 → 템플릿 항목별 적용(배율은 대체: 30px · 자동 0.9 · 셀러 1.1 → 33px), C-1 저장 의미(1.0 ≠ null), 측정 요청 검증 · 시험값 적용 · 칸별 상태(measured · failed · excluded — 판정 상자 없음과 측정 실패 구분) (브라우저 불필요) |
| `npm run verify:n6-interim-preview` | N6 최종 렌더 진행·실패 중 `/preview` 미리보기 변환(포함 섹션만·근거 없는 이미지 미사용·이전 미리보기 표시·null 빈 상태) 자동 검증 (브라우저 불필요) |
| `npm run verify:processing-abort` | N2·N4 [중단](POST `/abort`) 결과 판단(복귀 여부는 재조회 `currentStep` 으로만 · 409·응답 유실·재조회 실패 구분)과 기존 작업 N1 복원 초기값(서버 값만 · 선택지 밖 값 비움) 자동 검증 (브라우저 불필요) |
| `npm run verify:n6-recovery` | N5 확정 200 응답(세 필드 · 전체 Job 호환 · 모르는 값 null)과 N6 최종 렌더 실패 [중단] → N5 복귀 판단(재조회 `currentStep` 으로만 · 실제 API 모드 비활성) 자동 검증 (브라우저 불필요) |
| `npm run verify:n6-render-error` | N6 최종 렌더 실패 화면 분기(`lib/n6/render-error.ts`) — `IMAGE_BOUNDARY_EXCEEDED`(BE 확정 · 서버 배포 대기 · FE 플래그 true)일 때만 경계 이탈 모달, `retryable:false` 만으로는 일반 실패, [다시 시도]는 일반 실패 · `retryable === true` 만 (브라우저 불필요) |
| `npm run verify:n6-first-download` | N6 첫 다운로드(완료 기록 POST) 실패 분류·artifactId 재사용·재조회·안내 문구·실제 API 모드 비활성과 취소 사유(cancelReason) 안내 자동 검증 (브라우저 불필요) |
| `npm run verify:n4-resume` | N4 오류 작업 단위 재시도(POST `/resume` · JOB-05 `jobRetry`) 판단(`jobRetry.available` 만 기준 · 모르는 차단 값 미표시 · 섹션은 순서로 표시 · 결과는 재조회로만 · 실제 API 모드 비활성) 자동 검증 (브라우저 불필요) |
| `npm run verify:n5-failed-drafts` | N5 번역문 미저장 초안(편집·저장 성공/실패 전이, 실패 칸 집계) 자동 검증 (브라우저 불필요) |
| `npm run verify:n5-review-issues` | N5 저장 전 확인 항목 집계(F-CFM-09)·겹침 진단 계산 자동 검증 (브라우저 불필요) |
| `npm run verify:n5-signal-locations` | 규제 신호 문제 표현 위치(`lib/n5/signal-locations.ts` — BE 12-01 제안 계약 준비 · 운영 미연결) — 정상 · null · 잘못된 좌표 구분, UTF-16 범위와 실제 글자 일치, 좌표 없는 표현 검색 강조 없음, 미저장 초안 · 최신 아닌 검사 결과에 강조 없음, 응답 안 목록 키 (blockId, code, itemKey) (브라우저 불필요) |
| `npm run verify:n5-final-render-boundary` | N6 최종 렌더 경계 실패 기록 → N5 현재 문제 블록 판정(`lib/n5/final-render-boundary.ts` — BE 제안 · 운영 미연결) — 필드 없음·null·형식 오류, 섹션 입력 지문 일치만 현재 문제, 제외 섹션·지문 모름 제외, 블록 중복 방지, FE 자체 판정과 출처 분리 (브라우저 불필요) |
| `npm run verify:n5-typeset` | N5 HTML/CSS 조판 확정 규칙(역할별 기준 style·원본 폭 배율·사용자 글자 배율·박스 선택·ink overflow 경계와 방향·최종 이미지 경계 이탈 감지·CSS 계약) 순수 함수 자동 검증 (브라우저 불필요) |
| `npm run verify:n5-final-output` | 조판 최종 출력 좌표(include 섹션만 `sectionOrder` 순서로 누적)·최종 이미지 경계 평가·블록 넘침과의 분리·렌더 모델 변환 순수 함수 자동 검증 (브라우저 불필요) |
| `npx playwright test e2e/n5-typeset-measurement.spec.ts --project=chromium` | N5 조판 브라우저 측정 엔진(`lib/n5/typeset-measurement.ts`) 검증 — dev 전용 harness `/spike/typeset-measure`에서 실제 줄바꿈·DOM baseline·Canvas ink·Pretendard 로딩을 확인하고 픽셀·clean 문서와 대조 (Chromium, dev 서버·Pretendard CDN 필요) |
| `npx playwright test e2e/n5-typeset-qa-harness.spec.ts --project=chromium` | 조판 QA 화면(`/spike/typeset-measure`, dev 전용) 검증 — `TypesetBlock` 표시와 측정의 일치, 섹션 제외에 따른 `finalOutputOffset` 변화, 블록 넘침·이미지 이탈, 폰트 미준비·글리프 대체 실패 (Chromium, dev 서버 필요) |
| `npm run verify:aplus` | A+ 렌더러·디자인·내부 렌더·공개 응답 adapter 순수 검증(`lib/aplus`, 브라우저 불필요) — 규격 사본(aplus-spec@2026-11-24.3)·디자인 JSON(aplus-design@2026-11-30.2) 해시와 생성 파일 바이트 일치, AI 7칸 구성 fixture adapter와 FE 개발용 fixture 분리, 970×300 배치·mirror·규격 거절, 글자 수와 시각 넘침·모듈 경계·겹침, 내부 렌더 입력·판 대조, 공개 조회 응답 Mock(서버 ID·`/blocks` 연결·`appliedFit`·검사 상태·렌더 최신성·판 호환). 자세한 범위는 아래 「A+ 렌더러(개발 단계)」 |
| `node scripts/generate-aplus-design-files.mjs` | A+ 디자인 JSON(`lib/aplus/design/aplus-design-*.json`)의 원래 텍스트를 `lib/aplus/design/design-files.generated.ts`로 옮긴다 — 디자인 JSON을 바꾸거나 판을 추가한 뒤 실행(생성 파일은 직접 고치지 않는다). `npm run verify:aplus`가 생성 파일과 원본의 바이트·sha256 일치를 확인한다 |
| `npx playwright test e2e/aplus-render-spike.spec.ts --project=chromium` | A+ 렌더러 개발용 검증 화면(`/spike/aplus-render`, dev 전용 · 사용자 A+ 작업 진입은 비활성) — 실제 GS 모듈 17개·개발용 fixture 렌더, mirror, 화면 배율과 렌더 좌표 분리, 실제 측정 진단(DOM 측정 — 원본 규격의 잉크 측정과 다름), 규격 허용 변형 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/aplus-review-spike.spec.ts e2e/aplus-review-api-mock.spec.ts --project=chromium` | N5 A+ 모듈 검수 개발 화면(`/spike/aplus-render?view=review&fixture=GS-01`, dev 전용) — 편집용 번호 배지와 템플릿 장식 분리, 텍스트 슬롯 배치 영역 조정(끌기·손잡이·[+][−], 970×300 · 배율 무관), 오류 칩·원문·근거 표시(FE 개발용 데이터 — AI 판정 아님), 로컬 편집·대조용 원본 보기. `fixture=API-MOCK-1~3`은 공개 조회 응답 **Mock**(BE 제안 구조 — 실제 서버 아님)으로 서버 ID 칸·다중 출처 `/blocks` 연결·`appliedFit`·검사 상태·`render.isCurrent`·판 불일치·결과 없음을 본다. **저장·규제 재검사·실제 `/aplus` 요청 미연결 — 로컬 상태만** (Chromium, dev 서버 필요) |
| `npx playwright test e2e/aplus-live.spec.ts --project=chromium` | A+ 실사용 연결 **Mock** — sessionStorage `pixlate:test:aplus-live`(`enabled` · `inactive` · `missing` · `disabled`)로 켠다. N1 A+ 선택 → PATCH `specType: site` + `channelSpecId`, 비활성·없음·꺼짐이면 지금처럼 막힘, 400(`channelSpecId`) 안내, N5 A+ 모듈 검수(`GET /jobs/{id}/aplus` · 슬롯 PATCH · 모듈 제외/되돌리기 · 필수 칸 공란 · 전체 제외 · 확정 409 재조회 · 배치 조정 저장 · 미저장 번역문 · 겹침 확인창), 확정 뒤 N6 A+ 결과 화면(원본 N6 렌더 · 산출물 · 내보내기 흐름 그대로 · 포함 모듈당 970×300 PNG · csv/images 만). 운영 상수 `APLUS_LIVE_SERVER_RELEASED=false` — 실서버 동작을 보증하지 않는다. 자동 조판값(`pixlate:test:aplus-auto=on`)과 C-1 저장 의미(`pixlate:test:aplus-c1=on`)도 Mock 스위치로만 켠다(`APLUS_AUTO_ADJUST_RELEASED` · `APLUS_SLOT_C1_RELEASED` = false). 보조 스위치: `pixlate:test:aplus-live-confirm`(`invalid-state` · `required-empty:<textSlotId>` = A7 확정 거절 409 `aplus_required_slots_empty`), `pixlate:test:aplus-live-save`(`drop-1` = 첫 PATCH 응답 유실 → 같은 키 재전송 확인 · `drop-2` = 재전송까지 유실 → 저장 실패, `pixlate:test:aplus-render=running`(A11 render 측정 중 → 끝남 · 2초 재조회 멈춤 확인), `pixlate:test:aplus-5a=on`(5A 모듈 · items 색), `pixlate:test:aplus-missing-slot=on`(1A `state=error` 모듈 · 필수 headline 슬롯 행 없음 — 미리보기를 못 그려도 헤더 · 누락 사유 · 제외/되돌리기 유지 · 포함이면 확정 요청 없이 차단), `pixlate:test:aplus-check`(`missing` = 첫 확정 409 `check_not_settled` → 진행 중 → 끝남 · `empty` = 409 의 `blocks`·`registeredBlockIds` 빈 배열 · `failed` = 검사 실패 통과), `pixlate:test:aplus-signed`(`rotate` = 첫 서명 URL 만 만료 403 · `expired` = 계속 만료)) (Chromium, dev 서버 필요) |
| `npx playwright test e2e/aplus-toolbar-clip.spec.ts --project=chromium` | A+ 「글자크기」 툴바가 스크롤 영역 위에서 잘리지 않는지 — 개발 검수 화면(fixture 5종 · 둘째 모듈을 스크롤 영역 위 끝에 붙인 경우)과 A+ N5(Mock). `PIXLATE_TOOLBAR_CAPTURE=<폴더>` 를 주면 캡처를 남긴다 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/aplus-dev-screens.spec.ts --project=chromium` | dev 전용 화면 선별 검증 — `/spike/aplus-design`(활성 판·B안 후보 비교, 판마다 iframe), `/spike/aplus-typeset-measure`(A+ 글 칸 측정 — 렌더 DOM 과 위치·높이 대조), `/spike/n5-fit-judgement`(N5 자리 맞춤 판정 표시 시나리오) (Chromium, dev 서버 필요) |
| `PIXLATE_INTERNAL_RENDER_TOKEN=<임의 값> NEXT_PUBLIC_PIXLATE_FE_REVISION=$(git rev-parse HEAD) npx playwright test e2e/internal-aplus-render.spec.ts --project=chromium` | A+ 내부 렌더 경로(`/internal/aplus-render` · `/internal/aplus-design/{designVersion}.json`) 검증 — 토큰 없음·틀림·ALB 경유 404, 디자인 JSON 바이트·sha256, 지난 판 보존·없는 판 404, 970×300 렌더·글꼴 400·600·700 준비·이미지 decode·크기, 판 불일치·이미지 실패 거절 (Chromium, 같은 토큰으로 띄운 dev 서버 필요) |
| `PIXLATE_INTERNAL_RENDER_TOKEN=<임의 값> PIXLATE_APLUS_MEASURE_OUT=<결과 폴더> npx playwright test e2e/internal-aplus-render-contract.spec.ts --project=chromium` | A+ 내부 렌더 응답 확장(FE 제안 — BE 확인 전) 검증 — 글 칸별 ink·적용 상자·판정 상자·기본/적용 글자 크기(`baseFontSizePx`·`appliedFontSizePx`), 이미지 drawn/omitted, 판 6개, 실패 칸 `fieldPath`, 셀러 `layoutAdjust` 적용·거절, busy/ready, 7B 12조합·글자 크기 실측. 결과 폴더를 주면 실측 JSON·캡처를 남긴다(빼면 검증만). 이미지는 저장소 파일의 실제 sha256을 쓴다 (Chromium, 같은 토큰으로 띄운 서버 필요) |
| `PIXLATE_INTERNAL_RENDER_TOKEN=<임의 값> PIXLATE_APLUS_M6_OUT=<결과 폴더> npx playwright test e2e/internal-aplus-measure.spec.ts --project=chromium` | A+ 조판 측정 함수(`window.__pixlateAplusMeasure.measure` — 12/1 FE 측정 계약안 §3.3 · §3.4) 검증과 M6 경계 사례 **FE 실측**(1B text_area · 6A 항목 · 자동 상자 이동/폭 · 자동 배율 · 줄바꿈 정리 · 셀러가 자동을 대체 · 셀러 상자 + 자동 배율 · 6자리 배율 · 캔버스 경계). 결과 폴더를 주면 사례별 입력 · 출력 JSON 을 남긴다 — 서버 Chromium 대조 전이라 공동 검증 완료가 아니다. `PIXLATE_APLUS_PNG_OUT` 은 측정 호출 전후 렌더 PNG 불변 확인용 (Chromium, 같은 토큰으로 띄운 서버 필요) |
| `npx playwright test e2e/s0-rail.spec.ts --project=chromium` | S0 전역 프로세스 바(N1~N6) 검증 — 위치, 단계 상태, 단계 이동 안내 툴팁, ✕ 나가기·작업 취소 확인창과 실패 처리 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/processing-error.spec.ts --project=chromium` | N2·N4 전체 실패 화면 검증 — 표시 조건, 부분 실패 구분, 진행률 정지, 미연결 [다시 시도]·[중단], S0 취소 (Chromium, dev 서버 필요) |
| `npm run verify:library-adapter` | M1 보관함 Adapter(LibraryCard → 카드 ViewModel) 자동 검증 (브라우저 불필요) |
| `npm run verify:library-view` | M1 보관함 화면 로직(검색·국가 필터·최신순·선택·날짜 포맷) 자동 검증 (브라우저 불필요) |
| `npm run verify:library-download` | M1 보관함 다운로드 판단(`lib/library/download.ts`) — 작업 하나만(여러 작업 묶음 계약 없음), 서버 활성 구성요소만 · HTML·PSD 정책 비활성, 만료 링크 거부, 실패 분류(서버 retryable 따름)·안내 (브라우저 불필요) |
| `npm run verify:library-delete` | M1 결과물 카드 삭제 판단(`lib/library/delete.ts`) — 운영 플래그 false(서버 계약·구현 없음), 성공한 카드만 선택에서 빼고 실패는 남김, 확인창 제목 (브라우저 불필요) |
| `npm run verify:m0-view` | M0 브랜드 관리·H 브랜드 목록 화면 로직(검색·최신순(updatedAt)·대표 로고·워드마크) 자동 검증. M0 선택/전체선택·국가 필터는 PM 12-02 로 뺐다. 새 브랜드 등록 뒤 이동(브랜드별 보관함 켜짐 → M1 · 꺼짐 → M2 · next=n1 → N1) 검증. 서버 정렬 계약 준비(PM 12-02 — H0·M0 최근 작업 변경 순 · `lastJobChangedAt` · 운영 플래그 false): 새 형식이면 응답 순서 그대로, 구형·일부·형식 밖 응답은 기존 정렬 (브라우저 불필요) |
| `npm run verify:home-view` | H 홈 사용자 상태별 뷰 판정(랜딩·로그인 후·신규)과 최근 작업 행(GET /library 최신 변경순 4건·「YYYY.MM.DD  HH:mm」) 자동 검증 (브라우저 불필요) |
| `npm run verify:m2-form` | M2 브랜드 정보 화면 로직(dirty 판정·필수값·변경 항목 열거·로고 파일 형식)과 Brand API Adapter(DTO→ViewModel·바뀐 항목만 PATCH·로고 추가/삭제 계획·저장 뒤 정합·brandId 결정) 자동 검증 (브라우저 불필요) |
| `npm run verify:m2-errors` | M2 브랜드 이름 검증(빈 값·공백·기호/이모지만 거절)과 서버 오류 해석(새 409 DUPLICATE 필드별 충돌 · 400/422 `details.fields[].loc` · 기존 409 CONFLICT) 자동 검증 (브라우저 불필요) |
| `npx playwright test e2e/m2-brand.spec.ts --project=chromium` | M2 브랜드 정보 화면(`/brand`) 화면·항상 편집 상태·dirty·이탈 확인(헤더 이동·로그아웃·뒤로가기) 검증 (MSW Mock, Chromium, dev 서버 필요) |
| `npx playwright test e2e/m0-brand-select.spec.ts e2e/home.spec.ts e2e/app-header.spec.ts --project=chromium` | M0 브랜드 선택(`/brand/select`)·H 홈(`/home` 랜딩·로그인 후·신규 사용자)·M/H 공통 헤더 Figma 좌표·데이터·대체 표시·반응형 검증 (MSW Mock, Chromium, dev 서버 필요) |
| `npx playwright test e2e/brand-archive-navigation.spec.ts --project=chromium` | M0 카드 본문 → 그 브랜드 M1(카드 전체로 넓힌 링크 · [정보 수정]은 M2) · 새 브랜드 등록 완료 → 그 브랜드 M1 (운영 플래그 기본 상태) (MSW Mock, Chromium) |
| `npx playwright test e2e/m2-brand-api.spec.ts --project=chromium` | M2 Brand API 연결(조회·바뀐 항목만 PATCH·로고 POST/DELETE·저장 실패 시 입력 유지·중복 저장 방지·404/없음/여러 브랜드) 검증 — MSW Mock이 실제 계약 모양으로 응답하며 실서버 검증이 아니다 (Chromium, dev 서버 필요) |
| `npm run verify:msw-flag` | `isApiMockingEnabled()`(MSW on/off SSOT)가 `NEXT_PUBLIC_API_MOCKING` 값 조합에서 `NODE_ENV`와 무관하게 정확히 동작하는지 자동 검증 (브라우저 불필요) |
| `npm run verify:displayed-progress` | N2·N4 처리 화면 표시 %(관측 단계는 상한만 염·점프·감소 없음·처리 중 100 없음·실패 시 멈춤·완료 응답 뒤 100 표시) 순수 계산 자동 검증 (브라우저 불필요) |
| `npm run verify:n1-category` | N1 카테고리 트리(GET /master/categories → 트리, 하위 없는 항목만 leaf)와 [다음] 진행 조건 순수 함수 자동 검증 (브라우저 불필요) |
| `npm run verify:n1-otc-monograph` | N1 OTC 종류 저장(BE 78fc3d8 · dev 배포 2026-12-04 · 응답에 필드가 없는 서버에는 보내지 않음) — 미국 OTC·복합만 선택, 미선택≠M020, `otcMonograph` 속성 없음≠null, PATCH 값·null·생략, 저장값 복원, `details.fields[].loc` 오류 판별 (브라우저 불필요) |
| `npx playwright test e2e/n1-otc-monograph.spec.ts --project=chromium` | 위 계약의 화면 흐름(Mock 스위치) — 저장 → N2 중단 뒤 복원, 국가·분류 변경 초기화, 400 입력 오류 표시 |
| `npm run verify:n1-sales-site` | N1 판매 사이트 저장 계약 준비(BE 제안 · OpenAPI 미확정 · 운영 전송 없음) — 목록 조회 실패≠빈 목록·서버 미지원, `salesSite` 속성 없음≠null, 생성 생략·수정 생략(유지)/null(해제), N2 중단 뒤 복원·목록에 없는 값, `details.fields[].loc` 오류 판별 (브라우저 불필요) |
| `npm run verify:api-field-errors` | 공통 필드 오류 파서(`lib/api/field-errors.ts`) — status·`error.code` 로만 유효성 오류 판별, `details.fields[].loc` 위치 접두어(body 등) 분리·접두어 없음 구분, 형식이 틀린 응답·항목 구분 (브라우저 불필요) |
| `npm run verify:login-form` | G1 로그인 보조 문구 GIF 대비 판별(주황 판별·글자 전환 기준·cover 좌표), 개발용 자동 로그인 제외 경로 순수 함수 자동 검증 (브라우저 불필요) |
| `npm run verify:auth-session` | 인증 세션 FE 로직 자동 검증 — refresh single-flight·`/auth/me` 계정 확인·`refresh_rotated` 복구 상한·503과 세션 종료 구분·탭 사이 알림(토큰 미포함)·소셜 시작/콜백 중복 방어·로그아웃 전용 처리와 logout pending (브라우저 불필요) |
| `npm run verify:auth-n5-switch` | N5 섹션 제외/복원 저장 중 계정 전환 검증 — 이전 계정의 늦은 응답·rollback·invalidate 가 새 계정 캐시에 반영되지 않음, 401 뒤 계정이 바뀌면 원 요청을 새 토큰으로 다시 보내지 않음, 같은 계정으로 다시 들어오면 서버 정본을 조회 (실제 QueryClient·인증 실행부, 서버는 fetch 대역, 브라우저 불필요) |
| `node --experimental-strip-types scripts/verify-internal-render-access.mjs` | 내부 렌더 경로 접근 판정(토큰 일치·없음·틀림·env 없음·`X-Amzn-Trace-Id` 차단) 순수 함수 자동 검증 (브라우저 불필요) |
| `NEXT_PUBLIC_PIXLATE_FE_REVISION=$(git rev-parse HEAD) npm run build && NEXT_PUBLIC_PIXLATE_FE_REVISION=$(git rev-parse HEAD) node scripts/verify-internal-render-route.mjs` | 내부 렌더 경로 production 검증 — `next start`를 runtime 토큰 있음/없음으로 띄워 200·404 확인, `.next/static`에 토큰 env 이름 0건·검증 토큰 값 0건, client 번들에 FE revision 포함 (무작위 토큰 사용, 출력하지 않음) |
| `PIXLATE_INTERNAL_RENDER_TOKEN=<임의 값> NEXT_PUBLIC_PIXLATE_FE_REVISION=$(git rev-parse HEAD) npx playwright test e2e/internal-typeset-render.spec.ts --project=chromium` | 내부 렌더러 검증 — 접근 200/404, `data-internal-render`·`data-fe-revision`, `render()` 성공·실패 이유(`invalid-input`·`style-invalid`·`font-not-ready`·`background-failed`·`measurer-failed`·`busy`), N5 측정 경로와 줄 수·줄 글자·fontPx·overflow·글 높이 동일(영어 200/320/480px·CJK 공백 없음). 같은 env 로 띄운 dev 서버 필요(조판 동일성은 dev harness 사용). 토큰 env 가 없으면 건너뜀 |
| `npx playwright test e2e/g1-login.spec.ts --project=chromium` | G1 로그인 화면(`/login`) 검증 — Figma 835:6511 위치, GIF 로드, 동의 고지, 키보드, 화면 진입 시 인증 요청 0건 (Chromium, dev 서버 필요) |
| `npx playwright test e2e/g1-social-auth.spec.ts --project=chromium` | Mock 소셜 로그인·세션 흐름 검증 — start→콜백→H0, 콜백 완료 1회(Strict Mode·새로고침), 시작/완료 오류, 401→refresh→`/auth/me`, 여러 탭 logout·계정 전환, logoutPending 앱 진입(refresh·보호 API 0회)·G1 미완료 안내와 [다시 시도], 임시 로그아웃 진입점 미노출 (Chromium, Mock dev 서버 필요) |
| `npx playwright test e2e/g1-account-not-allowed.spec.ts --project=chromium` | 허용 목록 밖 계정 검증 — `POST /auth/social`·`POST /auth/refresh` 의 401 `account_not_allowed` 에서 세션 없이 G1 유지·「허용되지 않은 계정입니다」, refresh 반복 없음, 새 로그인 시작 시 안내 해제, `provider_auth_failed`·`refresh_invalid` 기존 처리 유지 — Mock 인증 시나리오 기준 (Chromium, Mock dev 서버 필요) |
| `E2E_LOCAL_AUTH_LOGOUT=visible npx playwright test e2e/auth-local-test-logout.spec.ts --project=chromium` | 로컬 실서버 인증 시험 모드 dev 서버(`NEXT_PUBLIC_API_MOCKING=disabled NEXT_PUBLIC_AUTH_MODE=session npx next dev -p 3000`)에서 임시 로그아웃 진입점 노출과 로그아웃 계약(204·`invalid_token` 쿠키만 1회·`refresh_invalid`·503 pending·중복 클릭·여러 탭) 검증. 백엔드는 route 로 대신한다. `E2E_LOCAL_AUTH_LOGOUT=hidden` + 같은 env 의 production build(`next build && next start`)에서는 미노출 검증 |
| `E2E_PROD_AUTH=session npx playwright test e2e/auth-production-logout.spec.ts --project=chromium` | `NEXT_PUBLIC_AUTH_MODE=session` production 서버에서 M1 정식 `로그아웃` 버튼 노출(임시 버튼 미노출)과 로그아웃 계약(204·`invalid_token` 쿠키만 1회·`refresh_invalid`·503 pending과 [다시 시도]·진행 중 잠금·여러 탭) 검증. `E2E_PROD_AUTH=unset` + 기본 production build에서는 정식·임시 버튼 모두 미노출 검증. 백엔드는 route 로 대신한다 |
| `E2E_PROD_AUTH=unset npx playwright test e2e/auth-production-mode.spec.ts --project=chromium` | 기본 production build(`NEXT_PUBLIC_API_MOCKING=disabled npx next build && npx next start -p 3000`)에서 dev-login 유지·소셜 버튼 비활성(요청 없음)·임시 로그아웃 버튼 미노출 검증. `E2E_PROD_AUTH=session` + `NEXT_PUBLIC_AUTH_MODE=session`으로 빌드한 production 서버에서는 소셜 버튼 활성·`POST /auth/social/{provider}/start` 요청 발생·임시 로그아웃 버튼 미노출 검증. 백엔드는 route 로 대신하며 실제 OAuth 완료는 검증하지 않는다 |
| `E2E_REAL_BACKEND_MODE=1 npx playwright test e2e/g1-login-backend-mode.spec.ts --project=chromium` | Mock을 끈 dev 서버(`NEXT_PUBLIC_API_MOCKING=disabled npm run dev`)에서 `/login`은 인증 요청 0건, 다른 화면은 개발용 자동 로그인 유지·access 메모리 보관(브라우저 저장소 미사용)인지 검증 |
| `npm run generate:openapi-types` | 최신 OpenAPI 계약(`ai-pixlate.github.io/server/openapi.yaml`)에서 타입 재생성 → `lib/api/generated/openapi.d.ts` (직접 수정 금지, 재실행으로만 갱신) |
| `npm run make:ruler` | 스파이크용 눈금 테스트 이미지 재생성 |
| `npm run make:n5-section-fixtures` | N5 실제 계약(v3.4.2, 섹션별 원문/렌더 이미지) mock fixture 이미지 재생성 |


## A+ 렌더러(개발 단계)

A+ 모듈(970×300) 렌더러와 N5 A+ 검수 화면은 **개발용 구현**이다. 운영 화면·실제 서버와는 아직 연결하지 않았다.

| 항목 | 현재 값·상태 |
|---|---|
| 규격 | `aplus-spec@2026-11-24.3` — server `pipeline/data/aplus/spec.json` 고정 사본(`lib/aplus/spec-source.ts`, sha256 대조). 개발용 v1이며 운영 API 계약이 아니다 |
| 디자인 | `aplus-design@2026-11-30.2` — `status: release-prototype`(PM 승인 11-30: 이번 릴리스는 시제품 디자인). 렌더러가 쓰던 실제 값을 옮긴 것이며 `undecided` 표시 값(누끼 안쪽 여백·다운로드 여백 등)은 확정값이 아니다. `.1`은 판 보존용으로 남아 있고 파일로는 받을 수 있지만 렌더하지 않는다 |
| 렌더러 | `aplus-renderer@fe-2026-12-05.1`(`lib/aplus/design-source.ts` — 12-05 4B 전후 라벨 · 5A 항목 지원 확대로 BE 요청에 따라 `fe-2026-11-30.1`에서 올림. 디자인 · 규격 판은 그대로). 서버 결과의 `bundleId`는 `fe-<FE 전체 SHA 40자>` |
| 디자인 JSON 생성 | 운영 이미지에는 `lib/`가 없어 `node scripts/generate-aplus-design-files.mjs`로 원래 텍스트를 생성 파일에 넣는다(재직렬화 없음 — sha256 동일) |
| 내부 렌더 경로 | `/internal/aplus-render`(`window.__pixlateAplusRender.render(req)`) · `/internal/aplus-design/{designVersion}.json`. typeset 내부 경로와 같은 토큰·ALB 차단 판정을 쓴다. 함수 이름·입력·결과 형식은 **FE 제안**(BE 통합 계약 4-3 제안 필드 기준)이며 BE 확인 전이다. 이미지는 decode·크기만 확인하고 sha256 내용 대조는 하지 않는다(검증 주체 BE 확인 필요) |
| 조판 측정 함수 | 같은 페이지 `window.__pixlateAplusMeasure.measure(req)` — 렌더와 입력 · 응답 · 그림을 섞지 않고 같은 번들 · 글꼴 · 측정기를 쓴다(busy 공유). 기본 배치(셀러 · 자동값 없음) + 칸별 `trial{box?, style?(8키 — fontScale 만 바뀜), renderText?}`. 판정 상자: box · vcenter = 적용 상자, pill = 고정 슬롯 상자, flow(1A · 3A) = 없음(`excluded no-judge-box` — 넘침 없음으로 채우지 않음). flow · pill 의 상자 · 배율 시험은 `trial-unsupported`. `images[{fieldPath}]` 는 사진 장애물용 **FE 추가 제안**. 형식은 FE 제안이며 BE 확인 전 |
| 공개 조회 응답 | `GET /v1/jobs/{jobId}/aplus` **BE 제안 구조** adapter(`lib/aplus/public-response.ts` · `public-review.ts`). 실제 요청은 보내지 않는다 — 개발 화면은 Mock(`lib/aplus/fixtures/mock/api-mock-*.json`, `_mock` 표시)만 읽는다. 렌더는 `appliedFit`만 쓰고(`aiFit` 대체 없음), 칸 신호는 `check.state=settled`일 때만 최신으로 본다. 판(규격·디자인·렌더러)이 FE와 다르면 그리지 않고 서버 `render.isCurrent`는 그대로 보인다 |
| 개발 화면 | `/spike/aplus-render`(템플릿 렌더) · `?view=review&fixture=…`(N5 A+ 검수 — GS-01~03 AI fixture · DEV-1~4 FE 개발용 · API-MOCK-1~3 공개 응답 Mock) · `?view=compress`(2차 번역 압축 전후 렌더 비교 — 측정 전용) · `/spike/aplus-design`(디자인 판 비교 — B안 후보는 iframe 안 메모리에만 주입, 개발 전용·비활성) · `/spike/aplus-typeset-measure?fixture=…`(조판 측정). 모두 dev 전용이다 — production 에서는 `proxy.ts` 가 렌더 전에 `/spike` · `/spike/*` 와 성능 검증 harness `/perf` · `/perf/*`(`/perf/long-page`)를 HTTP 404 로 막는다(GET · HEAD · RSC 요청, 쿼리·끝 슬래시 포함). 페이지 안 `notFound()` 는 스트리밍 뒤라 상태 코드를 바꾸지 못해 200 이 나갔었다(Next 문서 loading.md 「Status Codes」, 12-01 확인) |
| 글꼴 | Pretendard v1.3.9 400·600·700. BE 서버 고정본에 700(`Pretendard-Bold.woff2` · 791156 bytes · sha256 `4609c335…d43d362`)이 있다(server `app/html_render.py` `FONT_FILES`, BE 12-05 확인). FE가 읽는 jsDelivr 파일도 12-05 받아 본 값이 같다. 디자인 JSON `.2`의 700 `sha256`은 판 파일 바이트를 바꾸지 않으려고 `null` 그대로 둔다 — 채우려면 새 디자인 판이 필요하다. FE는 700을 600으로 낮추지 않는다 |
| 개발 측정 한계 | `/spike/aplus-typeset-measure`: 4B 전후 라벨 알약은 안쪽 여백을 뺀 글 자리로 재고 넘침은 고정 슬롯 상자(376×28) 기준(알약 자동 조정 허용 정책 미정) · 4A·7A vcenter 는 개발 경로 전용(`devVariants` — B안 후보 판 비교·측정 화면만, 운영·내부 렌더 경로 비활성, 묶음 높이 252 초과는 too_tall 로 기록) · 서버 고정 글꼴 미확보(개발용 Pretendard로 잼) · AI 조판 측정 호출 계약 · autoAdjust 저장 계약 미확정. 렌더 DOM 좌표 대조만 2/64px(Chromium 1/64px 반올림 2회)를 허용하고, ink 넘침 판정의 허용 오차 0은 그대로다. N5 자동 높이(`lib/n5/auto-height.ts`)는 원본 규격 내부 렌더의 아래 넘침과 N5 겹침 진단에만 쓰고(공통 측정기 · A+ 는 저장/슬롯 상자 네 방향 그대로), 자리 맞춤 판정 표시(`lib/n5/fit-judgement.ts`)는 실제 API·운영 N5 화면에 연결하지 않았다 |
| 실사용 연결(스위치 꺼짐) | `APLUS_LIVE_SERVER_RELEASED=false`. 켜면 N5 A+ 화면(`aplus-live-review.tsx`)이 `/aplus` 조회 · 슬롯 PATCH(문구 · 셀러 `layoutAdjust`) · 모듈 제외/복원을 쓰고, 확정은 원본 규격 정책 · 확인창을 그대로 쓴다. 배치 조정은 내부 렌더가 적용하는 칸만(1A·3A 쌓는 글 칸 · 4B 전후 라벨 · 규격 기본 문구는 도구 없음). N6 는 A+ 작업이면 `aplus-live-result.tsx`(포함 모듈 읽기 전용 · baked/ · images/ · content.csv 행 — 받기 · 저장 비활성) |
| 미연결·미확정 | 시스템 자동 조정(autoAdjust) · 자동 조판, A+ 최종 렌더 · 산출물(baked/ · images/ · content.csv) 내보내기 · 다운로드 · 저장, 공개 `images[]` · `render`, 5A color, 규제 재검사 — 서버 계약 대기. 출시 플래그는 바꾸지 않았다 |

---

# FE Spike ① — 긴 원본 뷰어

세로 10,000px 원본을 브라우저에서 스크롤·확대하며 크롭할 수 있는지 검증하는 화면입니다.
**프로덕션 UI가 아닙니다.** 디자인은 회색 박스 수준이며 기능 검증이 목적입니다.

관련 요구사항: `F-CRP-01a` (P0 · must · MVP)

## 실행 방법

```bash
npm install          # 최초 1회
npm run dev
```

브라우저에서 아래 주소를 엽니다.

```
http://localhost:3000/spike/crop-viewer
```

### Docker production build

`Dockerfile`의 `BACKEND_ORIGIN`·`NEXT_PUBLIC_API_MOCKING`·`NEXT_PUBLIC_AUTH_MODE`는 모두 **build 시점** 값입니다(`--build-arg`). 컨테이너 실행 때 env만 바꿔서 dev-login과 session을 전환할 수 없으니 인증 방식을 바꾸려면 다시 빌드합니다. 세 값 모두 공개 설정값이며 비밀값은 넣지 않습니다.

기본 production build(실백엔드 + dev-login, 소셜 버튼 비활성):

```bash
docker build \
  --build-arg BACKEND_ORIGIN=http://pixlate-api:8000 \
  --build-arg NEXT_PUBLIC_API_MOCKING=disabled \
  -t pixlate-fe .
```

session/social 인증 production build(명시적 opt-in, M1 정식 `로그아웃` 버튼 보임·임시 로그아웃 시험 버튼은 숨김):

```bash
docker build \
  --build-arg BACKEND_ORIGIN=http://pixlate-api:8000 \
  --build-arg NEXT_PUBLIC_API_MOCKING=disabled \
  --build-arg NEXT_PUBLIC_AUTH_MODE=session \
  -t pixlate-fe .
```

내부 렌더 경로(`/internal/typeset-render`, BE N6 렌더러 전용)를 쓰는 이미지는 FE revision 을 build arg 로, 토큰을 runtime env 로 넣습니다. 토큰은 이미지 레이어에 남지 않도록 build arg 로 넘기지 않습니다.

```bash
docker build \
  --build-arg BACKEND_ORIGIN=http://pixlate-api:8000 \
  --build-arg NEXT_PUBLIC_API_MOCKING=disabled \
  --build-arg NEXT_PUBLIC_PIXLATE_FE_REVISION=$(git rev-parse HEAD) \
  -t pixlate-fe .
docker run -e PIXLATE_INTERNAL_RENDER_TOKEN=<secret> -p 3000:3000 pixlate-fe
```

## 사용법

| 조작 | 결과 |
|---|---|
| 이미지 위에서 **드래그** | 크롭 영역 생성 |
| 크롭 영역 **클릭** | 선택 (파란 테두리) |
| 우측 목록의 **[삭제]** | 크롭 삭제 |
| 상단 **[확대 +] [축소 −] [100%]** | 줌 변경 — 저장된 좌표는 변하지 않습니다 |
| 상단 **[브라우저 자체 검증 실행]** | 줌·스크롤을 자동으로 돌며 DOM 실측값과 계산값을 비교 |
| 상단 **[저장 후 비우기] → [복원]** | source 좌표만으로 같은 위치에 다시 그려지는지 확인 |
| 상단 **[zoom=0 (에러)]** | 잘못된 배율에서 차단되는지 확인 |

상단 회색 띠(HUD)에 `previewScale` · `zoomScale` · `displayScale` ·
마우스의 화면 좌표와 변환된 원본 좌표 · 왕복 오차가 실시간으로 표시됩니다.

## 테스트 이미지 변경 방법

상단 드롭다운에서 고릅니다.

| fixture | 검증 목적 |
|---|---|
| 7,000px · previewScale 1 | 기본 동작 |
| 10,000px · previewScale 1 | F-CRP-01a 수용기준 ① |
| 14,000px 원본 · previewScale 0.5 | **다운스케일 프리뷰 좌표 검증** |
| `[에러]` 로 시작하는 4개 | 로딩 실패 / previewScale 0 / previewScale 누락 / 크기 미수신 |

**새 이미지를 추가하려면** `lib/spike/fixtures.ts`의 배열에 항목을 추가합니다.

```ts
{
  sourceImageId: 'my-test',
  label: '내 테스트 이미지',
  previewUrl: '/spike/my-image.png',   // public/spike/ 아래에 파일을 둡니다
  originalWidth: 1200,                  // 원본 크기 (프리뷰 크기가 아님)
  originalHeight: 9000,
  previewScale: 0.5,                    // 프리뷰 폭 / 원본 폭
}
```

눈금 이미지를 다시 만들려면 `npm run make:ruler` 를 실행합니다.
크기를 바꾸려면 `scripts/make-ruler.mjs` 하단의 `targets` 배열을 수정합니다.

## 파일 구조

```
lib/spike/
  coordinates.ts    좌표 타입·변환·크롭 확정. React·브라우저 API 없음
  constants.ts      줌 범위, 모듈 규격, 경고 기준 등 바뀔 수 있는 값
  fixtures.ts       테스트 데이터. ★실제 API 교체 지점
app/spike/crop-viewer/
  page.tsx          검증 화면 (state 전부 이 파일의 useState)
scripts/
  verify-coordinates.mjs   좌표 자동 검증 87건
  make-ruler.mjs           눈금 이미지 생성 (외부 라이브러리 미사용)
public/spike/       생성된 눈금 이미지
docs/fe-spike-01/   결과 보고서·좌표 규약·에러 매트릭스·ERD 선행 확인
docs/reference/     PM 원본 문서 로컬 사본 보관 위치. requirements.xlsx만 Git에서 추적하고, 그 외 파일은 .gitignore 처리됨
```

## 문서

| 문서 | 내용 |
|---|---|
| [FE_SPIKE_01_RESULT.md](docs/fe-spike-01/FE_SPIKE_01_RESULT.md) | 검증 결과와 다음 단계 판단 |
| [COORDINATE_CONVENTION_DRAFT.md](docs/fe-spike-01/COORDINATE_CONVENTION_DRAFT.md) | source / piece / module 좌표계 규약 |
| [SCREEN_INPUT_ERROR_MATRIX.md](docs/fe-spike-01/SCREEN_INPUT_ERROR_MATRIX.md) | MVP 11개 화면의 입력값·에러 정리 |
| [ERD_FE_PRECHECK.md](docs/fe-spike-01/ERD_FE_PRECHECK.md) | ERD 확정 전 백엔드 확인 사항 |
