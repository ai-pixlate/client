# A+ 모듈 번역

아마존 A+ 콘텐츠처럼 **970×300px 규격 모듈**로 이루어진 상세 콘텐츠를 번역·검수하는 기능입니다. 원본 상세페이지(세로로 긴 이미지)와 달리, 정해진 템플릿의 칸(slot)에 번역문을 다시 조판합니다. 기준은 v1.2.0(`main` `01f8487`)입니다.

> v1.2.0 이전 README 에는 「운영 화면·실제 서버와는 아직 연결하지 않았다」, `APLUS_LIVE_SERVER_RELEASED=false` 라고 적혀 있었습니다. v1.2.0 에서 이 스위치를 켜고 출시했으므로 이 문서가 최신 상태입니다.

## 사용자 흐름

1. **작업 만들기**: 출력 채널로 A+ 를 고릅니다(`app/jobs/new/page.tsx`).
2. **검수**: A+ 작업이면 검수 화면이 `aplus-live-review.tsx` 로 바뀝니다. 모듈별로 번역문을 고치고, 일부 칸은 위치·크기를 조정하고, 모듈을 제외하거나 되살립니다.
3. **확정**: 원본 상세페이지와 같은 확정 API(`POST /jobs/{id}/confirm`)와 확인창을 씁니다. A+ 전용 확정 API 는 없습니다. 확정을 막는 조건은 `lib/aplus/live-review.ts` 에 있습니다.
4. **결과**: `aplus-live-result.tsx` 가 포함된 모듈을 읽기 전용으로 보여 주고, 원본 상세페이지와 같은 내보내기 API 를 씁니다.

## 판(버전) 고정

FE 와 BE 가 같은 결과를 그리도록 규격·디자인·렌더러를 판 이름과 해시로 고정했습니다.

| 항목 | 값 | 위치 |
| --- | --- | --- |
| 규격 | `aplus-spec@2026-11-24.3` (모듈 템플릿 14종: 1A~7B), sha256 대조 | `lib/aplus/spec-source.ts`, `lib/aplus/spec/` |
| 디자인 | `aplus-design@2026-11-30.2` (`.1` 은 보존만, 렌더하지 않음) | `lib/aplus/design-source.ts`, `lib/aplus/design/` |
| 렌더러 | `aplus-renderer@fe-2026-12-05.1` | `lib/aplus/design-source.ts` |
| 빌드 식별자 | `fe-<FE 커밋 40자 SHA>` | `lib/aplus/internal-render.ts` `aplusBundleId()` |

규격 파일은 백엔드 저장소의 개발용 규격 사본이며, 코드 주석상 「운영 API 계약이 아님」입니다. 운영 이미지에는 `lib/` 의 JSON 원문이 없어 `node scripts/generate-aplus-design-files.mjs` 로 원문 텍스트를 생성 파일에 그대로 넣습니다(재직렬화하지 않아 sha256 이 같음).

## 구성 요소

| 역할 | 파일 | 설명 |
| --- | --- | --- |
| 배치 계산 | `lib/aplus/layout.ts` | 템플릿·디자인 판·문구로 칸 위치를 계산 |
| 그리기 | `app/_components/aplus/aplus-module.tsx` | 970×300 모듈 렌더 |
| 내부 렌더 | `/internal/aplus-render` (`window.__pixlateAplusRender.render`) | 규격·디자인 sha256 과 렌더러 판이 모두 같을 때만 그림 |
| 내부 측정 | 같은 페이지 `window.__pixlateAplusMeasure.measure` | 빌드 식별자가 다르면 `version-mismatch` |
| 디자인 제공 | `GET /internal/aplus-design/{version}.json` | 응답 헤더 `X-Pixlate-Design-Sha256` |
| 공개 응답 해석 | `lib/aplus/public-response.ts` | `GET /jobs/{id}/aplus` 응답을 화면 모델로 변환. 모르는 값은 null |
| 칸 저장 | `lib/aplus/slot-save.ts`, `lib/api/pixlate.ts` `patchAplusTextSlot` | 바뀐 필드만 PATCH, `Idempotency-Key` 포함 |
| 모듈 제외/복원 | `aplus-live-review.tsx` | `{action: 'exclude' \| 'restore', revision}` |

내부 렌더 경로는 원본 상세페이지 내부 렌더와 같은 토큰 검사를 씁니다([architecture.md](../architecture.md#proxyts-nextjs-16-미들웨어)). 함수 이름·입력·결과 형식은 코드 주석상 「FE 제안」으로 남아 있습니다.

## 스위치

| 상수 | 값 | 내용 |
| --- | --- | --- |
| `APLUS_LIVE_SERVER_RELEASED` | true | 채널 선택, A+ 검수·결과 화면 |
| `APLUS_AUTO_ADJUST_RELEASED` | true | 서버 자동 조판값(`autoAdjust`) 적용 |
| `APLUS_SLOT_C1_RELEASED` | true | 셀러 배치 조정 저장 |
| `APLUS_IMAGE_BOUNDARY_RELEASED` | **false** | 모듈 경계 이탈 안내·확정 차단. 꺼진 동안 넘친 글자는 잘린 채로 보임 |

글끼리 겹침 판정은 원본 검수 화면의 `N5_OVERLAP_JUDGEMENT_RELEASED`(false)를 따르므로 꺼져 있습니다.

## 구현하지 않은 것

- 「번역 전」 보기
- 셀러 조정값을 자동값으로 되돌리기
- 1A·3A 쌓는 글 칸, 4B 전후 라벨, 규격 기본 문구의 배치 도구
- 4A·7A 세로 가운데 배치(`lib/aplus/vcenter.ts`): 개발 화면 전용, 운영·내부 렌더에서는 꺼짐
- 참고 렌더러의 자동 글자 축소(`fit.js`)는 가져오지 않음
- HTML·PSD 내보내기(준비 중)

## 개발 화면

`npm run dev` 에서만 열립니다.

- `/spike/aplus-render`: 템플릿 렌더, `?view=review&fixture=…` 로 검수 화면 fixture 확인
- `/spike/aplus-design`: 디자인 판 비교
- `/spike/aplus-typeset-measure`: 칸별 조판 측정

## 검증

- 순수 함수 검증: `npm run verify:aplus` 와 `verify:aplus-*` 스크립트(규격·배치·진단, 실사용 저장 본문·확정 차단, 970×300 경계, 조판 적용 우선순위, 겹침, 세로 가운데 배치, 측정 입력)
- E2E: `e2e/aplus-*.spec.ts` 6개(Mock 실사용 흐름 포함), `e2e/internal-aplus-*.spec.ts` 3개(내부 렌더 토큰 필요)
- 명령어는 [testing.md](../testing.md) 참고. 실서버 전체 흐름 검증은 완료하지 못했습니다.
