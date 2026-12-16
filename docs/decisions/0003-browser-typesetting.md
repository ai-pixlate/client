# 0003. 브라우저 조판 측정과 번역문 길이 변화 대응

## 문제

번역하면 글 길이가 바뀝니다. 한국어 문장이 영어·일본어로 바뀌면 원래 글 상자보다 길어지거나 줄 수가 늘어 이미지 밖으로 넘칠 수 있습니다. 검수 화면에서 보이는 줄바꿈과 백엔드가 만드는 최종 이미지의 줄바꿈이 다르면, 셀러가 확인한 결과와 다운로드한 결과가 달라집니다.

## 결정

1. **하나의 조판 코드**: 검수 화면과 최종 이미지가 같은 조판 규칙·같은 컴포넌트를 쓰게 했습니다. 백엔드는 최종 이미지를 만들 때 헤드리스 브라우저로 FE 의 내부 렌더 경로(`/internal/typeset-render`)를 열어 같은 코드로 그립니다.
2. **브라우저에서 실제로 잰다**: 글자 폭을 추정하지 않고 DOM 으로 줄바꿈하고, 줄마다 기준선(baseline)을 잡고, Canvas `TextMetrics` 로 실제 글자 그림 경계(ink)를 잽니다.
3. **높이와 넘침을 나눠 본다**: 글 상자 높이는 줄 상자 높이로 자동 계산하고(`자동 높이 = min(글 높이, 섹션 높이 − y)`), 넘침은 ink 기준으로 판정합니다(아래쪽 허용 오차 0). 화면 안정화를 위한 반올림과 엄격한 판정을 섞지 않습니다.
4. **측정 실패를 숨기지 않는다**: 대체 글꼴로 그린 글자는 진단 정보로 남기고, 어떤 글꼴로도 못 그린 글자(`.notdef`)는 `glyph-missing` 으로 실패 처리합니다. 측정 실패를 추정값으로 바꾸지 않습니다.
5. **판(버전) 대조**: 빌드한 FE 커밋 SHA 를 내부 렌더 페이지에 노출해(`<html data-fe-revision>`), 백엔드가 어떤 FE 판으로 그렸는지 확인할 수 있게 했습니다.

서버가 글자를 줄여 맞춘 경우(`autoAdjust.fontScale < 1`)에는 검수 화면에 「글자를 줄여 맞췄습니다」를 보입니다.

## 구현 근거

| 내용 | 위치 |
| --- | --- |
| 조판 규칙(역할별 스타일, 배율, 넘침 방향) | `lib/n5/typeset-rules.ts` |
| 측정 엔진(줄바꿈, 기준선, ink, 글리프 실패) | `lib/n5/typeset-measurement.ts` |
| 자동 높이·아래쪽 넘침 계산 | `lib/n5/auto-height.ts` |
| 화면·측정 공용 조판 컴포넌트 | `app/_components/typeset/typeset-block.tsx` (검수 화면 `n5-viewport.tsx` 와 내부 렌더 `render-host.tsx` 가 함께 사용) |
| 내부 렌더 진입점 `window.__pixlateRender.render` | `app/internal/typeset-render/_components/render-host.tsx` |
| 토큰 검사 | `proxy.ts` |
| 「글자를 줄여 맞췄습니다」 | `app/jobs/[jobId]/_components/n5/n5-panel.tsx` |

측정 엔진은 2026-10-31 처음 추가했고(`a4a69a1`), 이후 표시와 측정이 같은 CSS 를 쓰게 정리했습니다(`58efe34`). A+ 렌더러도 같은 측정 엔진을 씁니다.

## 검증 결과

- 순수 함수 검증: `scripts/verify-n5-typeset-rules.mjs`, `verify-n5-typeset-final-output.mjs`, `verify-n5-auto-height.mjs`, `verify-n5-fit-judgement.mjs`.
- E2E: `e2e/n5-typeset-measurement.spec.ts`, `e2e/n5-auto-height.spec.ts`, `e2e/n5-overflow-server-source.spec.ts`(Mock), `e2e/internal-typeset-render.spec.ts`(내부 렌더 토큰 필요).
- 개발 화면 `/spike/typeset-measure`, Mock 조판 미리보기 `/jobs/1?qaTypeset=1` 로 눈으로 확인했습니다.

## 한계

- 겹침 판정과 이미지 경계 이탈 판정은 QA 에서 불일치·오탐이 나와 v1.2.0 에서 껐습니다(`N5_OVERLAP_JUDGEMENT_RELEASED`, `N5_IMAGE_BOUNDARY_RELEASED` = false). [known-limitations.md](../known-limitations.md)
- 일반 넘침은 검수 화면 셀 문구로 표시하지 않습니다.
- 최종 렌더 경계 실패 기록 파서(`lib/n5/final-render-boundary.ts`)는 운영 화면에 연결하지 않았습니다.
- 실제 상품 데이터로 FE 미리보기와 BE 최종 이미지를 전수 대조한 기록은 없습니다.
