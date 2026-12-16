# 개발 환경

pix/ate 프론트엔드를 로컬에서 실행하고 개발하는 방법입니다. 기준은 v1.2.0(`main` `01f8487`)입니다.

## 요구 사항

- Node.js 20.9 이상(`package.json` `engines`). Docker 이미지는 Node 22 를 씁니다.
- npm(`package-lock.json` 기준)

## 빠른 시작 (Mock)

```bash
npm install
cp .env.example .env.local   # NEXT_PUBLIC_API_MOCKING=enabled
npm run dev                  # http://localhost:3000
```

백엔드 없이 MSW(Mock Service Worker)가 API 를 대신 응답합니다. Mock 데이터는 `lib/mock-api/`, 핸들러는 `lib/msw/` 에 있습니다.

실백엔드에 붙이려면 `NEXT_PUBLIC_API_MOCKING` 을 `enabled` 가 아닌 값으로 두고 `BACKEND_ORIGIN` 에 백엔드 주소를 넣습니다(기본 `http://pixlate-api:8000`, `next.config.ts` rewrites 가 `/v1` 을 붙임).

## 환경 변수

| 변수 | 값 | 설명 |
|---|---|---|
| `NEXT_PUBLIC_API_MOCKING` | `enabled` / 미설정(또는 그 외 값) | `enabled`면 MSW(Mock Service Worker)를 사용합니다. 미설정 또는 그 외 값이면 실제 backend를 사용합니다(`NODE_ENV`와는 무관합니다). |
| `NEXT_PUBLIC_DEV_SELLER_EMAIL` | 이메일 문자열 | 실백엔드 개발 세션 로그인용 이메일입니다. 미설정 시 코드 기본값을 사용합니다. |
| `NEXT_PUBLIC_AUTH_MODE` | `session` / 미설정 | 실백엔드 세션 인증 opt-in 스위치입니다. `session`이면 Mock을 끈 실백엔드에서도 세션 인증·소셜 로그인·로그아웃 재시도를 켭니다. `next dev`와 production build 모두 적용됩니다. 미설정(또는 `session`이 아닌 값)이면 실백엔드는 기존 개발용 간이 로그인(dev-login)을 씁니다. client 번들에 들어가는 build 시점 값이라 production에서는 runtime env만 바꿔서 전환할 수 없고 다시 빌드해야 합니다. |
| `NEXT_PUBLIC_PIXLATE_FE_REVISION` | 전체 40자 commit SHA | 빌드 대상 commit(소문자 전체 40자, 짧은 SHA·태그 불가 — Docker 빌드에서 형식이 다르면 실패). 내부 렌더 경로가 `<html data-fe-revision>`으로 노출하고 BE가 `bundleId`(`fe-<SHA>`)와 대조합니다. build 시점 값입니다. |
| `PIXLATE_INTERNAL_RENDER_TOKEN` | 비밀 문자열 | **서버 runtime env 전용 secret.** 내부 렌더 경로(`/internal/typeset-render`)의 `x-pixlate-internal-render` 헤더와 비교합니다. 비어 있으면 경로가 항상 404입니다. `NEXT_PUBLIC_` 접두어·Docker build arg·`.env` 커밋 금지 — 컨테이너 실행 때만 주입합니다. |
| `BACKEND_ORIGIN` | URL | rewrites 대상 백엔드 주소. `next.config.ts` 가 빌드 시 평가합니다. 미설정이면 `http://pixlate-api:8000`. |

비밀값(JWT, access token, 비밀번호, 내부 렌더 토큰)은 Git 에 커밋하지 않습니다. `.env`, `.env.local` 은 `.gitignore` 대상입니다.

## 인증 모드

`lib/auth/capability.ts` 가 아래 조합으로 인증 방식을 정합니다.

| 조합 | 인증 방식 | 소셜 로그인 | 로그아웃 재시도 | M1 정식 `로그아웃` 버튼 | M1 임시 로그아웃 시험 버튼 |
|---|---|---|---|---|---|
| Mock(`NEXT_PUBLIC_API_MOCKING=enabled`) | session | 켜짐 | 켜짐 | 보임 | 숨김 |
| 실백엔드 + `NEXT_PUBLIC_AUTH_MODE` 미설정(기본) | dev-login | 꺼짐(버튼 비활성, 요청 없음) | 꺼짐 | 숨김 | 숨김 |
| 실백엔드 + `NEXT_PUBLIC_AUTH_MODE=session` + `next dev` | session | 켜짐 | 켜짐 | 숨김 | **보임**(`isLocalAuthTestMode()`) |

- 정식 로그아웃 버튼(`isAccountLogoutEnabled()`)은 공통 헤더(`app/_components/app-header/app-header.tsx`)와 작업 화면 헤더에 있습니다. 로컬 인증 시험 모드의 임시 버튼과 동시에 보이지 않습니다.
- `/home` 은 새로고침 직후 보호 API 대신 세션만 확인합니다(`lib/auth/runtime.ts` `probeSessionForPublicEntry`). 세션이 없으면 공개 랜딩, 있으면 홈, 서버·네트워크 오류면 「확인 실패」 안내를 보입니다.
- Mock 에서는 소셜 로그인(`/login` → `/login/callback/{provider}` → `/home`)과 세션 복구(401 → refresh → `/auth/me` → 원래 요청 1회 재시도)를 확인할 수 있습니다. Mock 인증 시나리오는 `lib/mock-api/auth-fixtures.ts` 의 `pixlate:mock-auth-scenario`(sessionStorage) 설명을 참고합니다.
- 로컬 백엔드와 실제 브라우저로 소셜 로그인을 시험할 때:

  ```bash
  BACKEND_ORIGIN=http://127.0.0.1:8000 NEXT_PUBLIC_API_MOCKING=disabled NEXT_PUBLIC_AUTH_MODE=session npx next dev -p 3000
  ```

  백엔드의 Origin·callback·쿠키가 `localhost:3000` 기준이므로 `http://localhost:3000` 으로 접속합니다.

## Mock 전용 확인 주소

Mock 이 켜져 있을 때만 동작합니다.

| 주소 | 용도 |
| --- | --- |
| `/jobs/1?qaTypeset=1` | 검수 화면 조판 미리보기. 렌더 이미지 대신 글자 없는 면 위에 조판 규칙으로 번역문을 그려 줄바꿈·자동 높이·글자 크기를 확인 |
| `/jobs/1?scenario=n2-error`, `/jobs/1?scenario=n4-error` | 원본 분석·번역 진행 단계의 전체 오류 화면 고정 |

오류·지연 같은 서버 상황은 `sessionStorage` 의 `pixlate:test:*` 키로 재현합니다. 키별 의미는 [testing.md](testing.md) 의 명령어 표에 있습니다.

## API 타입 생성

```bash
npm run generate:openapi-types
```

백엔드 저장소가 공개하는 OpenAPI 문서(`https://ai-pixlate.github.io/server/openapi.yaml`)에서 `lib/api/generated/openapi.d.ts` 를 다시 만듭니다. 화면 코드는 이 파일을 직접 import 하지 않고 `lib/api/*-schema.ts` 의 별칭을 씁니다. 백엔드 계약이 바뀌면 생성 → `npm run typecheck` 로 영향 범위를 확인했습니다.

## 개발 전용 화면

`npm run dev`(`NODE_ENV=development`)에서만 열립니다. production 에서는 `proxy.ts` 가 404 를 돌려줍니다.

| 경로 | 내용 |
| --- | --- |
| `/spike/crop-viewer` | 초기 Spike ①: 긴 원본 이미지 확대·스크롤·크롭 좌표 검증(아래 안내) |
| `/spike/upload-validation` | 초기 Spike ④: 업로드 파일 검증. 결과 [fe-spike-04](fe-spike-04/UPLOAD_VALIDATION_RESULT.md) |
| `/spike/typeset-measure` | 브라우저 조판 측정 엔진 확인 |
| `/spike/n5-fit-judgement` | 넘침·겹침 판정 표시 확인 |
| `/spike/aplus-render`, `/spike/aplus-design`, `/spike/aplus-typeset-measure` | A+ 렌더러·디자인 판·측정 확인. [features/aplus.md](features/aplus.md) |
| `/perf/long-page` | 긴 상세페이지 성능 harness. [performance.md](performance.md) |

### Spike ① 긴 원본 뷰어 (`/spike/crop-viewer`)

세로 10,000px 원본을 브라우저에서 스크롤·확대하며 크롭할 수 있는지 검증한 화면입니다(관련 요구사항 `F-CRP-01a`). 제품 화면이 아니며, 결과는 [fe-spike-01/FE_SPIKE_01_RESULT.md](fe-spike-01/FE_SPIKE_01_RESULT.md) 에 있습니다. 아래는 v1.2.0 README 에 있던 사용 안내를 옮긴 것입니다(문서 링크 경로만 이 문서 위치에 맞게 고침).

#### 사용법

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

#### 테스트 이미지 변경 방법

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

#### 관련 파일

```
lib/spike/coordinates.ts         좌표 타입·변환·크롭 확정(React·브라우저 API 없음)
lib/spike/constants.ts           줌 범위, 경고 기준 등
lib/spike/fixtures.ts            테스트 데이터
app/spike/crop-viewer/page.tsx   검증 화면
scripts/verify-coordinates.mjs   좌표 자동 검증(npm run verify:coords)
scripts/make-ruler.mjs           눈금 이미지 생성
public/spike/                    생성된 눈금 이미지
```

#### 관련 문서

| 문서 | 내용 |
|---|---|
| [FE_SPIKE_01_RESULT.md](fe-spike-01/FE_SPIKE_01_RESULT.md) | 검증 결과와 다음 단계 판단 |
| [COORDINATE_CONVENTION_DRAFT.md](fe-spike-01/COORDINATE_CONVENTION_DRAFT.md) | source / piece / module 좌표계 규약 초안 |
| [SCREEN_INPUT_ERROR_MATRIX.md](fe-spike-01/SCREEN_INPUT_ERROR_MATRIX.md) | 초기 MVP 화면의 입력값·에러 정리 |
| [ERD_FE_PRECHECK.md](fe-spike-01/ERD_FE_PRECHECK.md) | ERD 확정 전 백엔드 확인 사항 |

## 저장소 규칙

- 브랜치·커밋·PR 규칙: [GIT_WORKFLOW.md](GIT_WORKFLOW.md)
- 이름 규칙: [pixlate-naming-convention.md](pixlate-naming-convention.md)
- [reference/requirements.txt](reference/requirements.txt): 초기 README 의 개발 환경·기술 스택 메모를 텍스트로 옮긴 파일입니다(요구사항 명세가 아님). 기획 원본(PDF·XLSX)은 저장소에 포함하지 않습니다.
