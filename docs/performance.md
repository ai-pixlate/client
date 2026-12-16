# 성능 검증

pix/ate 는 세로 수만 px 에 이르는 이커머스 상품 상세페이지를 다룹니다. 이 문서는 프로젝트 중 실제로 측정한 성능 기록과, 그 기록을 어디까지 근거로 쓸 수 있는지를 정리합니다.

> **읽기 전에** — 아래 수치는 모두 **2026-09 개발 초기**에 **Mock(MSW) 환경의 개발 서버**에서 잰 **과거 기준선**입니다. 측정 대상은 당시 프로토타입 컴포넌트이며, 최종 릴리즈(v1.2.0)의 검수 화면은 이후 다른 구조(`app/jobs/[jobId]/_components/n5/`)로 다시 만들어졌습니다. 따라서 이 수치는 **최종 화면의 성능을 증명하지 않습니다.** 최종 화면에 대한 같은 조건의 재측정 기록은 없습니다.

원문: [perf-long-page/BASELINE_RESULT.md](perf-long-page/BASELINE_RESULT.md)

## 측정 목적

최적화(가상화, lazy loading, IntersectionObserver, `React.memo`, `content-visibility`)를 **적용하지 않은 상태**에서 긴 상세페이지를 어느 규모까지 다룰 수 있는지 확인하고, 이런 최적화를 미리 도입할지 결정하는 것이었습니다.

## 측정 조건

| 항목 | 내용 |
| --- | --- |
| 시기 | 2026-09 (원문 커밋 `1c220e8` 2026-09-03, 정정 `a5ae922` 2026-09-10) |
| 환경 | 개발 서버 + MSW Mock, Chrome DevTools Performance 기록 병행 |
| 화면 | 개발 전용 harness `/perf/long-page` (`app/perf/long-page/`). production 에서는 `proxy.ts` 가 404 로 막고, 자산 경로 `/api/dev/perf-assets` 도 `NODE_ENV=development` 에서만 응답 |
| 자산 | 실제 상품 5개의 상세 이미지 127장(JPG/JPEG/PNG/WEBP), 총 46.83MB, 세로 합계 203,900px. 실제 상품 이미지라 저장소에 포함하지 않음(`perf-assets/` 는 `.gitignore`). GIF 는 제외 |
| 수치의 뜻 | `mount→paint` = 컴포넌트 `useEffect` 시작에서 다음 `requestAnimationFrame` 까지의 시간(`harness.tsx` `useSimpleRenderTiming`). 코드 주석대로 **참고값**이고, 판정은 DevTools Performance 기록(긴 작업·프레임)으로 했습니다 |

## 결과

### 검수 화면 harness (N5)

harness 는 당시 검수 화면 컴포넌트(`image-viewer.tsx`, `section-group.tsx`)를 그대로 쌓아 측정했습니다. 두 컴포넌트는 v1.2.0 검수 화면에서 더 이상 사용되지 않습니다.

| 경우 | 이미지 | 세로 합계 | 용량 | 편집 칸(textarea) | mount→paint(참고값) |
| --- | --- | --- | --- | --- | --- |
| A | 29 | 30,125px | 5.80MB | 30 | 약 13.0ms |
| B | 87 | 121,003px | 약 31.25MB | 90 | 약 23.6ms |
| C | 127 | 203,900px | 46.83MB | 300 | 약 34.4ms |
| C (캐시 끄고 첫 로드) | 127 | 203,900px | 46.83MB | 300 | 약 65.8ms |

- 경우 C 까지 스크롤 중 메인 스레드를 오래 막는 작업은 관찰되지 않았고 프레임도 대부분 유지됐다고 기록되어 있습니다.
- 첫 로드 Network 기록: 요청 129건(이미지 127 + manifest 2), 약 49,181kB 전송. 이미지 중복 다운로드는 없었습니다.

### 섹션 목록 harness (N3)

원문에 따르면 이 harness 는 실제 섹션 확인 화면(N3View)이 아닌 `SectionCard` 를 섹션 수만큼 쌓아 잰 값이라, **원문 스스로 실제 화면의 판단 근거로 쓰지 않는다고 적고 있습니다.** 기록 보존 목적으로만 남깁니다.

| 섹션 수 | 10 | 30 | 50 | 100 | 150 |
| --- | --- | --- | --- | --- | --- |
| mount→paint(참고값) | 약 3.0ms | 약 4.4ms | 약 5.4ms | 약 7.6ms | 약 11.2ms |

## 이 기록으로 내린 결정

- 2026-09 시점에는 가상화·lazy loading 을 **미리 도입하지 않기로** 했습니다(측정 가능한 병목이 생기면 도입).
- 최종 검수 화면은 합친 큰 이미지 하나 대신 **섹션마다 따로 발급된 이미지**를 차례로 쌓아 그립니다. 이는 성능 최적화라기보다 미리보기 API 계약(섹션별 `originalUrl`/`renderedUrl`)에 따른 구조입니다. 글 상자 목록(`/blocks`)은 API 가 `sectionId` 필터를 지원하지만, 화면은 작업 전체를 한 번에 받습니다. 가상화나 섹션별 지연 로딩은 적용하지 않았습니다. 자세한 내용은 [decisions/0001-preview-coordinates.md](decisions/0001-preview-coordinates.md) 를 참고하세요.

## 다시 측정하려면

1. 상세 이미지를 `perf-assets/long-pages/<상품ID>/` 에 둡니다(저장소에 커밋하지 않음).
2. `npm run dev` 후 `/perf/long-page` 를 엽니다. 자산 목록은 개발 전용 경로 `/api/dev/perf-assets` 로 읽습니다.
3. Chrome DevTools Performance 로 기록합니다. 최종 검수 화면을 재려면 harness 를 현재 `n5/` 컴포넌트 기준으로 바꿔야 합니다.
