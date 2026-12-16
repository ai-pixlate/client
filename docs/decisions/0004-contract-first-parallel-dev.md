# 0004. OpenAPI 생성 타입·MSW·릴리즈 스위치로 FE·BE 병렬 개발

## 문제

프론트엔드와 백엔드는 다른 저장소에서 동시에 개발했고, 백엔드 API 는 프로젝트 내내 바뀌었습니다. 백엔드 구현을 기다리면 화면 개발이 멈추고, 기다리지 않으면 계약과 다른 화면이 만들어집니다. 또 FE 가 먼저 만든 기능을 백엔드 배포 전에 실서버에서 켜면 오류가 납니다.

## 결정

1. **계약에서 타입 생성**: 백엔드가 공개하는 OpenAPI 문서에서 TypeScript 타입을 생성하고(`openapi-typescript`), 화면 코드는 `lib/api/*-schema.ts` 의 별칭만 씁니다. 계약이 바뀌면 다시 생성해 타입 검사로 영향 범위를 찾습니다.
2. **API 응답은 Adapter 를 거친다**: 응답을 화면 모델로 바꾸는 순수 함수(예: `lib/n5/adapter.ts`)를 두어, 필드 이름이 바뀌어도 고칠 곳을 한 군데로 모았습니다.
3. **MSW Mock 으로 먼저 개발**: `NEXT_PUBLIC_API_MOCKING=enabled` 이면 Service Worker 가 계약 형태 그대로 응답합니다. 오류·지연·재시도 같은 서버 상황은 `sessionStorage` 의 `pixlate:test:*` 스위치(22개)로 재현합니다.
4. **릴리즈 스위치로 출시 범위 분리**: 서버 계약이 확정·배포되기 전 기능은 `*_RELEASED = false` 로 실서버에서 끄고, Mock 에서는 스위치로 켜서 검증합니다. 백엔드 배포가 확인되면 상수 하나만 바꿉니다.

## 구현 근거

| 내용 | 위치 |
| --- | --- |
| 타입 생성 스크립트 | `package.json` `generate:openapi-types` → `lib/api/generated/openapi.d.ts` |
| 타입 별칭(예: `ApiBrand = components['schemas']['Brand']`) | `lib/api/*-schema.ts` |
| MSW 시작(준비 전 화면 렌더 안 함) | `app/providers.tsx`, `lib/msw/` |
| Mock 픽스처 | `lib/mock-api/` |
| 릴리즈 스위치 17개 | `lib/*/release-scope.ts`, `lib/aplus/live-release.ts`, `lib/n5/overlap-release.ts`, `lib/n5/translation-basis.ts` 등. 목록은 [known-limitations.md](../known-limitations.md) |

생성 타입 파일은 2026-09-16 처음 들어왔고 v1.2.0 까지 8번 다시 생성되었습니다(`git log -- lib/api/generated/openapi.d.ts`).

## 사례

| 기능 | FE 구현(스위치 false) | 실서버에서 켬 |
| --- | --- | --- |
| 번역·렌더 전체 실패 시 작업 단위 다시 시도 | 2026-11-29 `c330466` | 2026-11-30 `25fd2d1` (백엔드 공동 검증) |
| 최종 렌더 실패 시 [중단]하고 검수로 복귀 | 2026-11-29 `b1c36cf` | 2026-11-30 `25fd2d1` |
| A+ 실사용 연결 | 2026-12-04 `d5c35c7` | 2026-12-05 `fec5421` (dev QA 후보) |

반대로, QA 에서 문제가 나온 기능은 같은 방식으로 껐습니다. 예: 글 상자 겹침 판정 2026-12-08 `0a679da`.

## 검증 결과

- E2E 122개 파일 대부분이 Mock 위에서 동작합니다. 공통 도우미는 `e2e/helpers/`.
- `npm run verify:msw-flag` 로 Mock 스위치 판정을 확인합니다.
- 각 스위치의 켜짐/꺼짐 동작은 해당 기능의 검증 스크립트·E2E 에서 확인했습니다(예: `verify:aplus-live` 의 릴리스 범위, `e2e/n5-overlap-disabled.spec.ts`, `e2e/n5-image-boundary-off.spec.ts`).

## 한계

- Mock 은 계약 문서를 손으로 옮긴 것이라 실제 서버 동작과 다를 수 있습니다. 실서버 전체 흐름 검증은 완료하지 못했습니다.
- 생성 타입은 컴파일 시점 검사만 합니다. 런타임 스키마 검증 라이브러리는 쓰지 않고 Adapter 의 손으로 쓴 검사에 의존합니다.
- 스위치가 늘면서 코드 주석과 실제 값이 어긋난 곳이 남았습니다. [known-limitations.md](../known-limitations.md)
