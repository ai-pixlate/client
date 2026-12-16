# pix/ate — Frontend

이미지 안에 글자가 들어 있는 이커머스 상품 상세페이지를 해외 시장용으로 번역하는 **AI 상세페이지 로컬라이제이션 서비스** pix/ate 의 프론트엔드 저장소입니다.

> 최종 릴리즈 **v1.2.0** (2026-12-08) · 개발 기간 2026-09-03 ~ 2026-12-08 · 백엔드·AI 는 별도 저장소

![공개 랜딩](docs/assets/screenshots/01-landing.webp)

## 1. 프로젝트 소개

국내 상세페이지는 대부분 세로로 긴 이미지이고, 상품 설명이 이미지 안에 글자로 그려져 있습니다. 해외 판매를 하려면 이 글자를 번역하고, 번역문이 원래 자리에 자연스럽게 들어가도록 이미지를 다시 만들어야 합니다. 번역하면 글 길이가 바뀌고, 나라마다 쓰면 안 되는 표현(규제 신호)도 다릅니다.

pix/ate 는 AI 가 원본 이미지에서 글자 영역을 찾아 번역하고 다시 그린 뒤, 셀러가 **원문과 번역 결과를 나란히 보며 검수·수정**하고 결과 이미지를 내려받는 흐름을 제공합니다. 이 저장소는 그중 웹 화면 전체를 담당합니다.

## 2. 핵심 기능과 사용자 흐름

```
로그인 → 브랜드 선택/등록 → 작업 만들기 → 원본 분석 → 섹션 확인 → 번역·렌더 → 번역 검수 → 저장·내보내기 → 보관함
```

| 단계 | 사용자가 하는 일 |
| --- | --- |
| 작업 만들기 | 상세페이지 이미지 업로드, 대상 국가·언어, 상품 규제 분류(일반의약품 종류 포함), 출력 규격(원본 상세페이지 또는 A+ 모듈) 선택 |
| 원본 분석 · 번역·렌더 | 진행 확인, 중단 또는 실패 시 다시 시도 |
| 섹션 확인 | AI 가 나눈 섹션을 번역에 포함하거나 제외 |
| **번역 검수** | 원문/번역 미리보기 전환, 번역문 편집, 글 상자 위치·폭·글자 배율 조정, 실행 취소/다시 실행, 규제 신호와 번역 근거 확인, 확정 |
| 저장·내보내기 | 최종 렌더 확인, 이미지·CSV 내려받기 |
| 보관함 | 브랜드별 완료 결과 목록과 다시 받기 |

A+ 모듈(970×300 규격 템플릿) 작업은 검수·결과 화면이 모듈 단위로 바뀝니다. → [docs/features/aplus.md](docs/features/aplus.md)

### 화면

아래는 v1.2.0 의 **실제 구현 화면**입니다. 다만 백엔드 대신 **Mock(MSW) 개발 서버**로 실행해 정상 사용자 흐름으로 진입한 뒤 1920×1080 으로 캡처했고, 이미지·문구는 저장소에 포함된 합성 Mock 데이터입니다. 번역 검수 화면의 글 겹침(넘침 시험용으로 일부러 긴 Mock 문장)과 저장·내보내기 화면의 문자 그림 미리보기(Mock 렌더 이미지)는 Mock 데이터 때문입니다. → [Mock 환경 표시 문제](docs/known-limitations.md#mock-환경에서-확인한-표시-문제)

| 작업 만들기 | 섹션 확인 |
| --- | --- |
| ![작업 만들기](docs/assets/screenshots/02-job-create.webp) | ![섹션 확인](docs/assets/screenshots/03-section-review.webp) |
| **번역 검수 — 가격 문구를 편집한 상태** | **저장·내보내기** |
| ![번역 검수](docs/assets/screenshots/04-translation-review.webp) | ![저장·내보내기](docs/assets/screenshots/05-save-export.webp) |

## 3. 기술 스택과 선택 이유

| 영역 | 선택 | 이유 |
| --- | --- | --- |
| 프레임워크 | Next.js 16 (App Router), React 19 | 라우트별 화면 분리, `rewrites` 로 백엔드 API 프록시, `proxy.ts` 로 내부·개발 경로 접근 제어 |
| 언어 | TypeScript (strict) | 바뀌는 API 계약을 생성 타입으로 컴파일 시점에 확인 |
| 스타일 | Tailwind CSS v4 | 스타일 시스템 하나로 통일 |
| 서버 상태 | TanStack Query 5 | 비동기 작업 폴링, 저장 후 캐시 갱신, 재시도 정책을 한 곳에서 관리 |
| API 타입 · Mock | openapi-typescript 7 · MSW 2 | 백엔드 OpenAPI 문서에서 타입 생성, 백엔드 구현 전 계약 형태로 화면 개발 |
| 테스트 | Playwright 1.62 + Node 검증 스크립트 | 화면 흐름은 E2E, 좌표·저장·조판 규칙은 브라우저 없는 순수 함수 검증 |
| 배포 | Docker (node:22-alpine, `next start`) | API 주소·인증 모드는 빌드 시점에 이미지에 고정하고, 비밀값(내부 렌더 토큰)은 실행 시에만 주입 |

별도 전역 상태 라이브러리는 쓰지 않았습니다. `package.json` 에 남은 `zustand`·`react-hook-form`·`zod`·`@dnd-kit/*` 는 초기 후보였고 코드에서 import 하지 않습니다.

## 4. 프론트엔드 아키텍처

```
브라우저 ─▶ Next.js (App Router)
             ├─ 화면 ─ TanStack Query ─ fetch 래퍼 ─┬─ (Mock) MSW Service Worker
             │                                       └─ (실서버) rewrites → 백엔드 /v1
             └─ /internal/* ◀─ 백엔드 렌더러(헤드리스 브라우저)가 토큰 헤더로 호출
```

API 프록시, 메모리 토큰 + HttpOnly refresh 인증, 공통 오류 형식, 릴리즈 스위치, 내부 렌더 경로는 [docs/architecture.md](docs/architecture.md) 에 정리했습니다.

## 5. 주요 기술적 문제 해결

각 사례의 상세 근거(코드 위치, 테스트 목록, 한계)는 결정 기록에 있습니다.

### 5-1. 폭이 다른 섹션 이미지 위에 글 상자를 정확히 겹치기

- **문제**: 상세페이지는 폭이 다른 여러 이미지로 이루어집니다. 축소 미리보기 위에 원본 px 좌표의 글 상자를 그릴 때 배율이 흔들리거나 섹션 제외로 칸이 빠지면, 선택과 저장 좌표가 어긋납니다.
- **해결**: 서버가 주는 **단일 `scale`** 을 가로·세로에 똑같이 쓰고, 섹션 이미지를 왼쪽 정렬로 쌓았습니다. 좌표는 두 단계로 나눴습니다. 글 상자의 그리기·편집·저장은 **섹션 안 좌표**만 쓰고, 선택 테두리·화면 이동처럼 **전체 페이지 위치**가 필요할 때만 앞선 칸 높이를 누적해 더합니다. 제외된 섹션도 쌓기 목록에서 빼지 않아 이미지 칸이 사라지지 않습니다(섹션 위 상태 배지 공간은 예외).
- **근거·검증**: `lib/n5/coordinates.ts`, `n5-viewport.tsx`(`sliceOffsetYById`) · 초기 Spike 좌표 자동 검증 87건(2026-09), `verify:n5-coords`, Mock E2E `n5-viewport.spec.ts`
- → [docs/decisions/0001-preview-coordinates.md](docs/decisions/0001-preview-coordinates.md)

### 5-2. 편집 저장의 충돌 복구, 재렌더 추적, 멱등성

- **문제**: 저장하면 서버가 섹션을 비동기로 다시 렌더합니다. 다른 탭과의 충돌, 늦게 도착한 옛 응답의 덮어쓰기, 네트워크 오류 뒤 중복 적용이 생길 수 있습니다.
- **해결**: `revision` 충돌(409) 시 초안과 서버 최신값을 둘 다 보여 주고 사용자가 고르게 했습니다. `rerenderTaskId` 를 2초 간격으로 추적하고, 저장 이전에 시작한 조회 응답은 버립니다. 조작마다 새 `Idempotency-Key` 를 쓰고, 결과를 모르면 같은 키·같은 본문으로 재확인합니다.
- **근거·검증**: `use-n5-edit-session.ts`, `lib/api/idempotent-patch.ts` · `verify:save-idempotency`, Mock E2E `n5-stale-snapshot-race.spec.ts` 등(실서버 재전송 검증은 아님)
- → [docs/decisions/0002-save-concurrency.md](docs/decisions/0002-save-concurrency.md)

### 5-3. 브라우저 조판 측정과 번역문 길이 변화 대응

- **문제**: 번역하면 글 길이와 줄 수가 바뀌고, 검수 화면과 최종 이미지의 줄바꿈이 다르면 셀러가 본 것과 받은 것이 달라집니다.
- **해결**: 검수 화면과 백엔드 최종 렌더가 **같은 조판 컴포넌트**를 씁니다(백엔드가 `/internal/typeset-render` 호출). DOM 줄바꿈·기준선·Canvas `TextMetrics` 로 실제 글자 경계를 재고, 상자 높이는 글 높이로 자동 계산하며, 그릴 수 없는 글자는 실패로 드러냅니다.
- **근거·검증**: `lib/n5/typeset-measurement.ts`, `lib/n5/auto-height.ts` · `verify:n5-typeset`·`verify:n5-auto-height`, `n5-typeset-measurement.spec.ts`. 겹침·이미지 경계 판정은 QA 에서 오판이 나와 v1.2.0 에서 껐습니다.
- → [docs/decisions/0003-browser-typesetting.md](docs/decisions/0003-browser-typesetting.md)

### 5-4. OpenAPI 생성 타입·MSW·릴리즈 스위치로 FE·BE 병렬 개발

- **문제**: 백엔드 API 가 계속 바뀌었고, FE 가 먼저 만든 기능을 백엔드 배포 전에 켜면 실서버에서 오류가 납니다.
- **해결**: OpenAPI 에서 타입을 생성하고 Adapter 로 화면 모델을 분리했습니다. MSW 로 먼저 개발하고 `pixlate:test:*` 스위치로 서버 상황을 재현했으며, 계약 확정 전 기능은 `*_RELEASED` 상수로 실서버에서 껐다가 배포 확인 뒤 켰습니다.
- **근거·검증**: `lib/api/*-schema.ts`, `lib/msw/`, `lib/*/release-scope.ts` · 예) 작업 단위 재시도는 11-29 꺼진 채 구현 → 11-30 백엔드 공동 검증용으로 켬
- → [docs/decisions/0004-contract-first-parallel-dev.md](docs/decisions/0004-contract-first-parallel-dev.md)

## 6. 성능과 품질 검증

- 자동 검증: Playwright E2E 122개 파일(테스트 선언 약 600개), 순수 함수 검증 스크립트 54개, `typecheck`, `lint`. 대부분 Mock 환경입니다.
- 위 숫자는 **개수**이며 통과 건수가 아닙니다. CI 는 없고, v1.2.0 에서 전체 E2E 를 한 번에 돌린 통과 기록은 없습니다.
- 성능: 2026-09 Mock 개발 환경에서 실제 상품 이미지 127장(세로 203,900px)을 당시 프로토타입 화면에 올려 잰 **과거 기준선**만 있습니다. 최종 검수 화면은 다시 측정하지 않았습니다.

→ [docs/testing.md](docs/testing.md) · [docs/performance.md](docs/performance.md)

## 7. 최종 구현 범위와 제한사항

v1.2.0 에서 작업 생성~내보내기 전체 흐름, 검수 편집·실행 취소, 번역 근거, 작업 단위 다시 시도, 브랜드별 보관함, 일반의약품 분류, A+ 모듈 검수가 켜져 있습니다.

| 꺼져 있거나 지원하지 않는 것 | 상태 |
| --- | --- |
| 판매 사이트 저장·검사 기준 표시 | 서버 계약 없음 |
| 글 상자 겹침 판정, 이미지 경계 이탈 판정(검수·A+) | QA 오판으로 꺼짐 |
| 보관함 결과물 삭제, 브랜드 목록 서버 정렬 | 서버 미구현·계약 확인 전 |
| HTML·PSD 내보내기 | 준비 중 |
| 실서버 전체 흐름 검증, 최종 전체 회귀 | 완료하지 못함 |

→ 스위치 17개 최종 값과 이유: [docs/known-limitations.md](docs/known-limitations.md)

## 8. 설치와 실행

Node.js 20.9 이상, npm 이 필요합니다.

```bash
npm ci
cp .env.example .env.local   # Mock 모드(NEXT_PUBLIC_API_MOCKING=enabled)
npm run dev                  # http://localhost:3000
```

환경 변수·인증 모드는 [docs/development.md](docs/development.md), 검증 명령 전체는 [docs/testing.md](docs/testing.md), Docker 빌드는 [docs/deployment.md](docs/deployment.md) 를 참고하세요.

## 9. 팀, 릴리즈, 기술 문서

### 팀

pix/ate 는 팀 프로젝트입니다. 이 저장소는 프론트엔드이며, 백엔드와 AI 파이프라인은 같은 GitHub 조직([ai-pixlate](https://github.com/ai-pixlate))의 별도 저장소에서 개발했습니다.

<!-- 팀원별 역할은 확인 후 채운다. 커밋 기록으로 역할을 추정하지 않는다. -->

### 릴리즈

| 버전 | 날짜 | 주요 내용 |
| --- | --- | --- |
| [v1.0.0](https://github.com/ai-pixlate/client/releases/tag/v1.0.0) | 2026-10-23 | 초기 Spike, 작업 생성~저장 Mock 흐름, 백엔드 API 프록시 |
| [v1.1.0](https://github.com/ai-pixlate/client/releases/tag/v1.1.0) | 2026-11-24 | 보관함, 2차 통합, 로그인, 내부 렌더 경로 |
| [v1.2.0](https://github.com/ai-pixlate/client/releases/tag/v1.2.0) | 2026-12-08 | 3차 통합, A+ 모듈, 일반의약품 분류, 브랜드별 보관함, 번역 근거 |

### 기술 문서

| 문서 | 내용 |
| --- | --- |
| [architecture.md](docs/architecture.md) | 라우트, API 계층, 인증, Mock·스위치, `proxy.ts` |
| [development.md](docs/development.md) | 개발 환경, 환경 변수, 인증 모드, 개발 전용 화면 |
| [testing.md](docs/testing.md) | 검증 수단과 전체 명령어 목록 |
| [deployment.md](docs/deployment.md) | Docker 빌드, 빌드/실행 시점 값 |
| [performance.md](docs/performance.md) | 성능 기준선(2026-09)과 한계 |
| [known-limitations.md](docs/known-limitations.md) | 스위치 최종 값, 미지원 기능, 검증 한계 |
| [features/aplus.md](docs/features/aplus.md) | A+ 모듈 번역 |
| [decisions/](docs/decisions/README.md) | 기술 결정 기록 4건 |
| [GIT_WORKFLOW.md](docs/GIT_WORKFLOW.md) | 브랜치·커밋·PR 규칙 |

초기 검증 기록(원문 보존): [fe-spike-01](docs/fe-spike-01/FE_SPIKE_01_RESULT.md) · [fe-spike-04](docs/fe-spike-04/UPLOAD_VALIDATION_RESULT.md) · [fe-spike-05](docs/fe-spike-05/CROSS_BROWSER_E2E_RESULT.md) · [perf-long-page](docs/perf-long-page/BASELINE_RESULT.md)
