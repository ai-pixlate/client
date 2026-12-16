# 프론트엔드 아키텍처

pix/ate 프론트엔드(`pixlate` client)의 구조를 설명합니다. 기준은 최종 릴리즈 v1.2.0(`main` `01f8487`)입니다.

## 전체 구성

```
브라우저 ──▶ Next.js 16 (App Router, React 19)
              ├─ 화면(app/**/page.tsx) ── TanStack Query(lib/queries) ── fetch 래퍼(lib/api/pixlate.ts)
              │                                                              │
              │                         ┌────── NEXT_PUBLIC_API_MOCKING=enabled ──────┐
              │                         ▼                                             ▼
              │                  MSW Service Worker(lib/msw)                next.config.ts rewrites
              │                  + Mock 픽스처(lib/mock-api)                  → BACKEND_ORIGIN/v1/...
              │                                                              (pix/ate 백엔드 REST API)
              └─ 내부 렌더 경로(/internal/*) ◀── 백엔드 렌더러가 토큰 헤더로 호출(proxy.ts 에서 검사)
```

- 언어·스타일: TypeScript(strict), Tailwind CSS v4.
- 서버 상태: TanStack Query 5. 전역 설정은 `app/providers.tsx`(`staleTime` 60초, 재시도 정책 `shouldRetryQuery`), 훅은 `lib/queries/` 에 모았습니다.
- 클라이언트 상태: React `useState`/`useReducer` 와 작은 모듈 store(인증 세션 `lib/auth/session-store.ts`). 별도 전역 상태 라이브러리는 쓰지 않습니다.

## 화면과 라우트

| 경로 | 화면 | 하는 일 |
| --- | --- | --- |
| `/` | 공개 랜딩 | 서비스 소개. 세션이 살아 있으면 `/home` 으로 이동 |
| `/login`, `/login/callback/[provider]` | 로그인 | 소셜 로그인과 콜백 |
| `/home` | 홈 | 로그인 후 첫 화면. 최근 작업·브랜드 진입 |
| `/brand/select` | 브랜드 선택·관리 | 브랜드 카드 목록, 등록 진입 |
| `/brand?brandId=` | 브랜드 정보 | 브랜드 이름·로고 등 등록·수정 |
| `/archive?brandId=` | 보관함 | 완료된 결과물 목록과 다시 받기 |
| `/jobs/new` | 작업 만들기 | 상세페이지 원본 이미지 업로드, 대상 국가·언어·규제 분류·출력 규격 입력. `?jobId=` 로 초안 복원 |
| `/jobs/[jobId]` | 작업 진행 | 서버가 주는 `currentStep` 에 따라 아래 단계 화면 중 하나를 그림 |

`/jobs/[jobId]` 의 단계 화면(`app/jobs/[jobId]/_components/`)

| 단계 | 기능 이름 | 컴포넌트 | 사용자가 하는 일 |
| --- | --- | --- | --- |
| N2 | 원본 분석 | `n2-analysis-view.tsx` | 분석 진행 상황 확인, 중단 또는 실패 시 다시 시도 |
| N3 | 섹션 확인 | `n3/n3-view.tsx` | AI 가 나눈 섹션을 번역에 포함/제외(버튼으로 이동), 다음 단계 진행 |
| N4 | 번역·렌더 진행 | `n4-processing-view.tsx` | 진행 상황 확인, 전체 실패 시 다시 시도 |
| N5 | 번역 검수 | `n5/n5-view.tsx` | 원문·번역문 비교, 번역문 편집, 글 상자 위치·폭·글자 배율 조정, 실행 취소/다시 실행, 규제 신호·번역 근거 확인, 확정 |
| N6 | 저장·내보내기 | `n6-result-view.tsx` (A+ 작업은 `aplus/aplus-live-result.tsx`) | 최종 렌더 확인, 이미지·CSV 내보내기 |

서버 단계가 N1(작성 중)이면 `/jobs/new?jobId=` 로 돌려보냅니다. 단계 화면 번호(N1~N6)는 기획 문서의 화면 ID 이며 코드와 테스트 이름에도 쓰입니다.

개발 전용 경로: `/spike/*`(실험 화면 7개), `/perf/long-page`(성능 측정 harness), `/internal/typeset-render`·`/internal/aplus-render`(백엔드 렌더러 전용). 아래 「proxy.ts」 참고.

## API 계층

- **상대 경로 + rewrites**: 화면 코드는 `/jobs/...`, `/brands/...` 같은 상대 경로만 씁니다. `/v1` 접두어와 백엔드 주소는 `next.config.ts` 의 rewrites 가 붙입니다(`BACKEND_ORIGIN`, 기본 `http://pixlate-api:8000`).
- **`/jobs` 충돌 처리**: 페이지 `/jobs/[jobId]` 와 API `/jobs/*` 가 같은 경로라서, `x-pixlate-api-proxy` 헤더가 있는 요청만 백엔드로 rewrite 합니다(`next.config.ts`, `lib/api/pixlate.ts` `withProxyHeader`).
- **fetch 래퍼**: `lib/api/pixlate.ts`. 프록시 헤더와 `Authorization: Bearer` 를 붙이고, 실패하면 본문의 `error.message`/`error.code` 로 오류를 만듭니다. 충돌(409)처럼 본문이 필요한 경우는 `ApiRequestError` 가 상태와 본문을 보존합니다.
- **공통 오류 형식**: `{ error: { code, message, retryable, details?, traceId } }`. 화면은 `error.code` 로 분기하고, 다시 시도 버튼은 서버의 `retryable` 을 따릅니다. 필드 오류는 `lib/api/field-errors.ts` 가 `details.fields[].loc` 로 해석합니다.
- **폴링**: 비동기 작업(task) 조회는 모두 2초 주기입니다(`lib/queries/pixlate.ts` 작업 목록·task 상태·A+ 결과, N5 검사 상태, N5 확정 뒤 재렌더). 작업이 없어지거나(404) 취소되면 멈춥니다.

### 인증

- access token 은 **메모리에만** 둡니다(`lib/auth/session-store.ts`, localStorage·sessionStorage 사용 안 함).
- refresh 는 서버의 HttpOnly 쿠키로 합니다. 401 을 받으면 refresh → `/auth/me` 로 계정 확인 → 원래 요청을 1회 재시도합니다. 한 탭 안에서는 refresh 를 하나로 묶고, 탭 사이에는 잠금을 둡니다(`lib/auth/refresh.ts`).
- 인증 방식(`lib/auth/capability.ts` `getAuthMode()`): Mock 이거나 `NEXT_PUBLIC_AUTH_MODE=session` 이면 세션 인증(소셜 로그인 포함), 그 밖에는 개발용 간이 로그인(dev-login). 자세한 조합은 [development.md](development.md).

### OpenAPI 생성 타입

- `npm run generate:openapi-types` 가 백엔드의 공개 OpenAPI 문서에서 `lib/api/generated/openapi.d.ts` 를 만듭니다.
- 화면 코드는 생성 파일을 직접 import 하지 않고, `lib/api/*-schema.ts` 의 타입 별칭(예: `ApiBrand = components['schemas']['Brand']`)을 거칩니다.
- 런타임 검증은 스키마 라이브러리 없이 손으로 쓴 Adapter·파서가 합니다(예: `lib/n5/adapter.ts` 가 API 응답을 화면용 모델로 바꿈).

## Mock 과 기능 스위치

- **MSW**: `NEXT_PUBLIC_API_MOCKING=enabled` 이면 `app/providers.tsx` 가 `lib/msw/browser` 를 불러 Service Worker 를 시작하고, 준비될 때까지 화면을 그리지 않습니다. 핸들러는 `lib/msw/`, 픽스처는 `lib/mock-api/`.
- **Mock 상황 스위치**: Mock 일 때만 `sessionStorage` 의 `pixlate:test:*` 키(22개)를 읽어 오류·지연·특정 응답을 재현합니다. E2E 는 `page.addInitScript` 로 넣습니다. 목록은 [testing.md](testing.md).
- **릴리즈 스위치**: 서버 계약이 확정되지 않았거나 QA 에서 문제가 나온 기능은 `*_RELEASED` 상수로 끕니다. 꺼진 기능도 Mock 스위치로는 켜서 검증할 수 있습니다. 최종 값은 [known-limitations.md](known-limitations.md).

## proxy.ts (Next.js 16 미들웨어)

matcher: `/internal/:path*`, `/spike`, `/spike/:path*`, `/perf`, `/perf/:path*`

- `/spike`, `/perf` 는 `NODE_ENV` 가 `development` 가 아니면 화면을 그리기 전에 404 를 돌려줍니다.
- `/internal/*` 는 `x-pixlate-internal-render` 헤더를 서버 환경 변수 `PIXLATE_INTERNAL_RENDER_TOKEN` 과 `timingSafeEqual` 로 비교합니다. 토큰이 없거나 다르면, 또는 로드밸런서를 거친 외부 요청(`x-amzn-trace-id` 헤더)이면 404 입니다. 통과한 응답에는 `Cache-Control: no-store`, `X-Robots-Tag: noindex` 를 붙입니다.

## 내부 렌더 경로

백엔드는 최종 이미지를 만들 때 프론트엔드와 **같은 조판 코드**로 번역문을 그리기 위해 헤드리스 브라우저로 내부 경로를 엽니다.

- `/internal/typeset-render` — 원본 규격 상세페이지 섹션 조판
- `/internal/aplus-render`, `/internal/aplus-design/{version}.json` — A+ 모듈 조판과 디자인 데이터

빌드 시점의 FE 커밋(`NEXT_PUBLIC_PIXLATE_FE_REVISION`)을 페이지에 노출해 백엔드가 어떤 FE 판으로 그렸는지 대조할 수 있게 했습니다. 조판 측정은 [decisions/0003-browser-typesetting.md](decisions/0003-browser-typesetting.md), A+ 는 [features/aplus.md](features/aplus.md).

## 디렉터리

```
app/                 라우트와 화면 컴포넌트 (App Router)
  _components/       여러 화면이 함께 쓰는 컴포넌트(헤더, 브랜드·보관함 카드, A+ 검수 등)
  jobs/[jobId]/_components/  단계 화면(n3/, n5/, aplus/, processing/ …)
  internal/          백엔드 렌더러 전용 경로
  spike/, perf/      개발 전용 실험·측정 화면
lib/
  api/               fetch 래퍼, 스키마 타입 별칭, 생성 타입(generated/)
  auth/              세션·refresh·인증 모드
  queries/           TanStack Query 훅
  n3/, n5/, n6/, processing/, library/, brand/, home/  화면별 순수 로직(Adapter, 판정, 릴리즈 스위치)
  aplus/             A+ 규격·디자인·렌더러·측정
  msw/, mock-api/    Mock 핸들러와 픽스처
e2e/                 Playwright 테스트
scripts/             순수 함수 검증 스크립트와 픽스처 생성기
proxy.ts             /internal 토큰 검사, /spike·/perf 운영 차단
docs/                기술 문서
```
