# 0001. 다폭 섹션 미리보기의 단일 배율 좌표

## 문제

상세페이지 원본은 여러 장의 이미지이고, 이미지마다 폭이 다를 수 있습니다. 검수 화면은 이 이미지들을 축소해 세로로 쌓고, 그 위에 AI 가 찾은 글 상자(bbox, 원본 px 좌표)를 겹쳐 그려야 합니다. 배율이 이미지마다 다르거나 가로·세로가 다르면, 글 상자가 실제 글자 위치에서 어긋나고 저장할 때 좌표가 흔들립니다. 또 섹션을 번역 대상에서 제외하거나 되살릴 때 아래 섹션의 위치가 바뀌면 선택·스크롤 기준이 깨집니다.

## 결정

1. **배율은 서버가 주는 숫자 하나**(`preview.scale`)를 가로·세로에 똑같이 씁니다. FE 는 이 값을 계산하지 않습니다.
2. 캔버스 폭은 `previewWidth`, 없으면 `maxOriginalWidth × scale` 로 정합니다. 폭이 좁은 섹션은 가운데 정렬하지 않고 왼쪽 끝(x = 0)에 붙여, 가로 좌표에 정렬 보정이 끼어들지 않게 했습니다.
3. 섹션마다 따로 발급된 이미지를 `section.width × scale`, `section.height × scale` 크기의 칸(slice)으로 그립니다. 한 장의 큰 이미지를 잘라 쓰던 초기 구조는 계약이 바뀌면서 없앴습니다.
4. 좌표를 두 단계로 나눕니다.
   - **섹션 안 좌표**: 글 상자(bbox)는 그 섹션 이미지 기준 원본 px 입니다. 화면에서는 그 섹션 칸 안에 `left = bbox.x × scale`, `top = bbox.y × scale` 로 놓습니다. 글 상자 그리기·편집·저장은 모두 이 좌표만 씁니다.
   - **전체 페이지(캔버스) 좌표**: 선택 테두리, 화면 이동처럼 캔버스 전체 기준 위치가 필요할 때만, FE 가 앞선 칸의 높이와 섹션 위 상태 표시 공간을 누적한 값(`sliceOffsetYById`)을 더합니다. 이 값은 화면 계산용이며 저장하지 않습니다.
5. 서버의 `displayTop`(포함된 섹션만 누적한 위치)은 화면 배치에 쓰지 않습니다. 제외된 섹션도 쌓기 목록에서 빼지 않고 이미지 칸 높이(`section.height × scale`)를 그대로 둡니다. 그래서 제외·되살리기를 해도 **섹션 이미지 칸이 빠지거나 아래 섹션이 그 칸 높이만큼 당겨지지 않습니다.**
   - 예외: 섹션 이미지 위의 상태 표시 공간(배지 행, `getSectionCanvasHeaderHeight`)은 제외된 섹션에서 0 입니다. 상태 행이 있던 섹션을 제외하면 그 공간 높이만큼 아래 섹션이 올라갑니다. 저장할 때마다 생겼다 사라지는 미리보기 안내는 이 공간에 넣지 않아 화면을 밀지 않습니다.

## 구현 근거

| 내용 | 위치 |
| --- | --- |
| 단일 `scale` 규칙, 좌표 변환 `getBlockDisplayRect(bbox, displayTop, scale)` | `lib/n5/coordinates.ts` |
| 캔버스 폭 `getPreviewContainerWidth` | `lib/n5/adapter.ts` |
| 섹션별 이미지 칸, 왼쪽 정렬(`flex flex-col items-start`), `displayTop = 0` 호출, 칸 누적 `sliceOffsetYById` | `app/jobs/[jobId]/_components/n5/n5-viewport.tsx` |
| 확대·이동(1~400%, 포인터 중심 확대, 화면 맞춤) | `lib/n5/viewport.ts` |

`getBlockDisplayRect` 는 `(displayTop + bbox.y) × scale` 공식을 갖고 있고 검증 스크립트도 이 공식을 확인하지만, 실제 화면은 위 4·5번처럼 `displayTop = 0` 으로 호출합니다.

## 검증 결과

- 초기 Spike(2026-09): 세로 7,000·10,000px 원본과 축소 미리보기(원본 14,000px 가정, 배율 0.5)에서 확대 후 원본 좌표 유지 등을 자동 검증 87건으로 확인했고, 최대 오차는 부동소수점 수준(2.84×10⁻¹⁴px)이었습니다. 이 검증은 초기 Spike 좌표 코드(`lib/spike/coordinates.ts`) 대상입니다. [fe-spike-01/FE_SPIKE_01_RESULT.md](../fe-spike-01/FE_SPIKE_01_RESULT.md)
- 순수 함수 검증 스크립트: `scripts/verify-n5-coordinates.mjs`(좌표 공식, 제외 섹션, 여러 이미지 누적, 클릭 영역), `scripts/verify-n5-viewport.mjs`(확대·이동), `scripts/verify-n5-adapter.mjs`(폭 대체 계산).
- E2E(Mock): `e2e/n5-viewport.spec.ts`(섹션별 이미지, 좌우 선택 연동, 확대 중 좌표, 제외해도 캔버스 크기 유지), `e2e/n5-selection-bbox.spec.ts`(클릭 영역 = 서버 박스 × scale), `e2e/n5-block-hit-area.spec.ts`.

## 한계

- 폭이 서로 다른 섹션의 왼쪽 정렬을 직접 확인하는 테스트는 없습니다(코드 구조로만 보장).
- 제외 E2E(`e2e/n5-viewport.spec.ts`)는 Mock 섹션 하나를 제외·되살린 뒤 캔버스 폭·높이가 같은지만 비교합니다. 상태 행이 있는 섹션을 제외할 때 아래 섹션이 올라가는 동작(5번 예외)은 테스트가 아니라 코드를 읽고 확인한 내용입니다.
- 위 검증은 Mock 데이터 기준이며, 최종 릴리즈에서 전체 E2E 를 한 번에 돌린 기록은 없습니다.
- 섹션 수가 많아도 모든 칸을 한 번에 그립니다(가상화 없음). [performance.md](../performance.md)
