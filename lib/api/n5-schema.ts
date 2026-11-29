/**
 * N5(검수)에서 쓰는 OpenAPI generated 스키마만 골라 별칭을 붙인다.
 *
 * lib/api/generated/openapi.d.ts(`npm run generate:openapi-types`로 생성, 직접 수정 금지)를
 * 직접 import하는 곳을 이 파일 하나로 좁힌다 — lib/api/types.ts(수기 타입) 전체를 한 번에
 * 갈아엎지 않고, N5가 실제로 쓰는 스키마부터 generated 계약으로 옮기기 위한 경계다.
 *
 * lib/n5/adapter.ts를 포함해 N5 관련 코드는 lib/api/generated/openapi.d.ts를 직접
 * import하지 않고 이 파일의 별칭만 참조한다.
 */

import type { components } from './generated/openapi';

export type ApiTextBlock = components['schemas']['TextBlock'];
export type ApiBbox = components['schemas']['Bbox'];
export type ApiAutoAdjust = components['schemas']['AutoAdjust'];
export type ApiBlockRole = components['schemas']['BlockRole'];
export type ApiBlockStatus = components['schemas']['BlockStatus'];
export type ApiSectionBucket = components['schemas']['SectionBucket'];
export type ApiExcludedStage = components['schemas']['ExcludedStage'];

export type ApiSignalCode = components['schemas']['SignalCode'];
export type ApiReviewSignal = components['schemas']['ReviewSignal'];

/**
 * prohibited_expression 의 판정 유형(BE 합의 새 필드 · 공개 명세·생성 타입에 아직 없음). regulated = 금지 표현 · conditional = 조건부 규제.
 * 값이 없거나 null 이면 구분 없는 기존 규제 경고다. 생성 타입을 고치지 않고 이 최소 호환 타입으로만 읽는다(lib/n5/adapter.ts toSignalBadges).
 */
export type ApiRegulationVerdict = 'regulated' | 'conditional';
export type ApiReviewSignalCompat = ApiReviewSignal & { regulationVerdict?: ApiRegulationVerdict | null };

export type ApiReviewPreview = components['schemas']['ReviewPreview'];
/** ReviewPreview.sections는 스펙에서 별도 이름 없는 inline object라 인덱스 접근으로 뽑아낸다 */
export type ApiPreviewSection = NonNullable<ApiReviewPreview['sections']>[number];

/** /preview 렌더 입력·시도·결과(PR #108) — 입력 상태와 렌더 상태는 따로 판단한다(lib/n5/preview-state.ts) */
export type ApiPreviewRenderer = components['schemas']['PreviewRenderer'];
export type ApiPreviewRenderInput = components['schemas']['PreviewRenderInput'];
export type ApiPreviewRenderBlock = components['schemas']['PreviewRenderBlock'];
export type ApiPreviewRenderStyle = ApiPreviewRenderBlock['style'];
export type ApiPreviewInputError = components['schemas']['PreviewInputError'];
export type ApiPreviewRender = components['schemas']['PreviewRender'];
export type ApiPreviewRenderAttempt = components['schemas']['PreviewRenderAttempt'];
export type ApiPreviewRenderResult = components['schemas']['PreviewRenderResult'];
export type ApiRenderStatus = components['schemas']['RenderStatus'];

export type ApiBlockPatch = components['schemas']['BlockPatch'];

/** BlockPatch.layoutAdjust — 셀러 배치 조정 요청(F-CFM-15). BE develop 구현 완료·dev 배포 확인 필요. 안쪽 키 생략 = 유지, null = 그 값만 해제, 빈 객체 금지 */
export type ApiLayoutAdjustPatch = components['schemas']['LayoutAdjustPatch'];

/** TextBlock.layoutAdjust — 저장된 셀러 조정(정규화 후). 둘 다 없으면 이 객체 대신 null */
export type ApiLayoutAdjust = components['schemas']['LayoutAdjust'];

/** 섹션 로컬 원본 px 박스 {x,y,w,h} — 소수 그대로(반올림 없음) */
export type ApiLayoutBox = components['schemas']['LayoutBox'];
export type ApiBlockPatchResponse = components['schemas']['BlockPatchResponse'];

export type ApiJobTaskStatus = components['schemas']['JobTaskStatus'];
export type ApiJobAsyncTaskItem = components['schemas']['JobAsyncTaskItem'];

/** GET /jobs/{jobId} 응답 — N5 헤더의 targetCountry/targetLanguage 출처 */
export type ApiJob = components['schemas']['Job'];

/** POST /jobs/{jobId}/confirm request body (API-CFM-04, N5→N6) */
export type ApiConfirmRequest = components['schemas']['ConfirmRequest'];

/** 전역 내장 Error 타입과 이름이 겹치므로 ApiErrorBody로 별칭한다 */
export type ApiErrorBody = components['schemas']['Error'];
