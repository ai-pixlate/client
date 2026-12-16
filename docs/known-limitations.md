# 최종 구현 범위와 제한사항

최종 릴리즈 v1.2.0(`main` `01f8487`, 2026-12-08) 기준으로 **켜진 기능, 꺼진 기능, 검증하지 못한 것**을 정리합니다. 코드에 있지만 꺼져 있는 기능은 완료 기능으로 보지 않습니다.

## 릴리즈 스위치 최종 값

서버 계약이 확정되지 않았거나 QA 에서 문제가 나온 기능은 `*_RELEASED` 상수로 끄고 출시했습니다. 꺼진 기능도 Mock 에서는 `sessionStorage` 스위치로 켜서 검증할 수 있게 남겨 두었습니다.

### 켜짐 (11개)

| 기능 | 상수 | 위치 |
| --- | --- | --- |
| A+ 모듈 실사용 연결(채널 선택, A+ 검수·결과 화면, 문구 저장) | `APLUS_LIVE_SERVER_RELEASED` | `lib/aplus/live-release.ts` |
| A+ 서버 자동 조판값 적용 | `APLUS_AUTO_ADJUST_RELEASED` | `lib/aplus/live-release.ts` |
| A+ 칸 배치 조정 저장 | `APLUS_SLOT_C1_RELEASED` | `lib/aplus/live-release.ts` |
| 일반의약품 분류(OTC 종류) 저장 | `N1_OTC_MONOGRAPH_SERVER_RELEASED` | `app/jobs/new/_lib/otc-monograph.ts` |
| 브랜드별 보관함 이동 | `BRAND_ARCHIVE_SERVER_RELEASED` | `lib/library/brand-archive-release.ts` |
| 검수 화면 실행 취소/다시 실행 | `N5_GENERAL_HISTORY_RELEASED` | `lib/n5/release-scope.ts` |
| 번역 근거(사전 대안·용어집) 표시 | `TRANSLATION_BASIS_SERVER_RELEASED` | `lib/n5/translation-basis.ts` |
| 최종 렌더 실패 시 [중단]하고 검수로 복귀 | `N6_ABORT_SERVER_RELEASED` | `lib/n6/release-scope.ts` |
| 첫 다운로드 완료 기록 | `N6_FIRST_DOWNLOAD_SERVER_RELEASED` | `lib/n6/release-scope.ts` |
| 최종 렌더 이미지 경계 오류 화면 | `N6_BOUNDARY_ERROR_SERVER_RELEASED` | `lib/n6/release-scope.ts` |
| 번역·렌더 전체 실패 시 작업 단위 다시 시도 | `N4_JOB_RESUME_SERVER_RELEASED` | `lib/processing/release-scope.ts` |

### 꺼짐 (6개)

| 기능 | 상수 | 꺼진 이유(코드 주석 기준) | 꺼진 동안 동작 |
| --- | --- | --- | --- |
| 판매 사이트 저장 | `N1_SALES_SITE_SERVER_RELEASED` | 저장 서버 계약 없음 | 선택값은 화면에만 있고 서버로 보내지 않음. 판매 사이트별 검사 기준 표시도 구현하지 않음 |
| 검수 화면 글 상자 겹침 판정 | `N5_OVERLAP_JUDGEMENT_RELEASED` | QA 에서 판정 불일치 | 겹침 안내·확정 차단 없음(A+ 겹침 판정도 이 스위치를 따름) |
| 검수 화면 이미지 경계 이탈 판정 | `N5_IMAGE_BOUNDARY_RELEASED` | 오탐 발생 | 경계 이탈 안내 없음 |
| A+ 모듈 경계 이탈 판정 | `APLUS_IMAGE_BOUNDARY_RELEASED` | 1.2.0 에서 임시로 끔 | 모듈 밖으로 넘친 글자는 잘린 채로 보임 |
| 보관함 결과물 삭제 | `LIBRARY_DELETE_SERVER_RELEASED` | 서버 구현 없음 | 삭제 버튼 비활성 |
| 브랜드 목록 서버 정렬 | `BRANDS_SERVER_ORDER_RELEASED` | 서버 정렬 계약 확인 전 | 기존 `updatedAt` 기준 정렬 유지 |

## 지원하지 않는 기능

- **내보내기 형식**: 이미지와 CSV 만 받을 수 있습니다. HTML·PSD 는 체크박스가 비활성이고 「준비 중」으로 표시됩니다(`n6-result-view.tsx` `COMING_SOON_TYPES`, 보관함 `lib/library/download.ts`).
- **A+ 모듈**: 「번역 전」 보기, 셀러 조정값을 자동값으로 되돌리기, 일부 칸(1A·3A 쌓는 글 칸, 4B 전후 라벨, 규격 기본 문구)의 배치 도구, 4A·7A 세로 가운데 배치(개발 화면 전용)는 넣지 않았습니다. 자세한 내용은 [features/aplus.md](features/aplus.md).
- **긴 페이지 최적화**: 가상화·섹션별 지연 로딩은 적용하지 않았습니다. 글 상자 목록은 작업 전체를 한 번에 받습니다(API 의 `sectionId` 필터는 쓰지 않음). [performance.md](performance.md).

## 검증 범위의 한계

- **CI 없음**: 저장소에 GitHub Actions 등 자동 검증 워크플로가 없습니다. 검증은 개발자가 로컬에서 실행했습니다.
- **최종 전체 회귀 기록 없음**: E2E 122개 파일 전체를 v1.2.0 에서 한 번에 돌린 통과 기록은 남아 있지 않습니다. 기능별 PR 에서 해당 spec 과 검증 스크립트를 실행했습니다. [testing.md](testing.md).
- **Mock 중심 검증**: 대부분의 E2E 는 MSW Mock 위에서 동작합니다. 실서버 연동 확인은 기능별로 부분적으로만 이루어졌고, 실서버 전체 흐름 검증은 완료하지 못했습니다.
- **성능 수치는 과거 기준선**: 2026-09 Mock 개발 환경에서 당시 프로토타입 컴포넌트로 잰 값이며 최종 화면을 다시 측정하지 않았습니다. [performance.md](performance.md).
- **멱등 재전송**: 저장 재확인 로직은 Mock 과 순수 함수 검증으로 확인했습니다(`scripts/verify-save-idempotency.mjs` 주석: 실서버 동작 검증이 아님). 작업 생성 요청의 키 재사용을 직접 확인하는 테스트는 없습니다.

## Mock 환경에서 확인한 표시 문제

2026-12-16 README 화면 캡처 중 **Mock(MSW) 개발 서버**에서 확인한 내용입니다. 모두 Mock 데이터·Mock 응답 기준이며, 실서버에서 같은 문제가 생기는지는 확인하지 않았습니다. 코드와 Mock 데이터는 고치지 않았습니다.

| 화면 | 현상 | 원인(확인한 범위) |
| --- | --- | --- |
| 번역 검수 | 섹션 502 의 긴 주의 문구가 아래 「Instant effect guaranteed」와 겹쳐 보임 | 기본 Mock 데이터(`lib/mock-api/n5-fixtures.ts` 블록 9104)가 넘침 시험용으로 일부러 긴 문장. 겹침 판정 스위치가 꺼져 있어 안내도 없음. `n5-clean` Mock 시나리오는 이 문장을 짧게 바꿈 |
| 번역 검수 | 제목 끝에 글을 덧붙여 두 줄이 되자 아래 글 상자와 겹쳤지만 안내가 없음 | 겹침·이미지 경계 판정이 꺼진 v1.2.0 상태(위 「꺼짐」 표)와 같은 현상 |
| 저장·내보내기 | 결과 미리보기가 「Section 501 · render 80000」 같은 문자 그림이고 긴 문장은 오른쪽에서 잘림 | Mock 최종 렌더 이미지는 번역문 반영 여부만 확인하려고 번역문을 한 줄씩 그린 SVG(`lib/msw/handlers.ts` `buildMockFinalRenderImage`). 실제 렌더 결과가 아님 |
| 보관함 | 대부분의 카드 썸네일이 빈 회색 | Mock 카드 대부분이 `thumbnailUrl: null`(`lib/mock-api/library-fixtures.ts`, 계약상 nullable). 의도된 자리표시 |
| (화면 영향 미확인) | `lib/mock-api/fixtures.ts` 가 `/mock/vc-*.jpg`, `/mock/section-thumb-*.jpg` 등 저장소에 없는 파일을 가리킴 | 해당 경로를 쓰는 화면에서는 이미지가 404 로 비어 보일 수 있음 |

## 정리하지 못한 코드 부채

- `package.json` 에 있지만 코드에서 import 하지 않는 의존성: `zustand`, `react-hook-form`, `@hookform/resolvers`, `zod`, `@dnd-kit/core`, `@dnd-kit/utilities`. 초기 기술 스택 후보로 넣었다가 실제 구현에서는 쓰지 않았습니다(입력 검증은 손으로 쓴 파서, 순서 변경은 HTML5 drag & drop, 섹션 포함/제외는 버튼).
- 공통 오류 본문의 `traceId` 를 화면이나 로그에서 읽지 않습니다.
- 코드 주석과 실제 값이 어긋난 곳이 있습니다. 예: `lib/aplus/live-release.ts` 의 스위치 주석은 「dev QA 후보 전용, 기능 브랜치는 false」라고 적혀 있지만 `main` 값은 `true` 입니다. `lib/aplus/overlap.ts`·`slot-save.ts` 머리 주석의 「운영 미연결」, `scripts/verify-n5-auto-height.mjs` 머리 주석의 「운영·BE 연결 없음」도 지금 연결 상태와 다릅니다.
- A+ 규격 파일은 코드 주석상 「개발용 v1, 운영 API 계약 아님」이고, A+ 내부 렌더 함수 형식은 「FE 제안, BE 확인 전」으로 적혀 있습니다.
