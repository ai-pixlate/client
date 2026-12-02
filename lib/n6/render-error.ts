/**
 * N6 최종 렌더 실패 화면 분기 — 일반 실패(general)와 이미지 경계 이탈(boundary).
 *
 * PM 확정: 경계 이탈은 최종 렌더 실패 · 자동 재시도 없음 · [다시 시도] 숨김 · [중단] → N5 복귀 · 수정 내용 유지 · 부분 산출물 없음 · 일반 박스 넘침과 구분.
 * BE 제안(공개 OpenAPI 3.5.10 미반영 · 실서버 미배포): /tasks items[].errorCode = IMAGE_BOUNDARY_EXCEEDED · retryable:false ·
 *   같은 입력 재시도는 409 RETRY_NOT_ALLOWED.
 *
 * - boundary 는 정확한 errorCode 로만 고른다. retryable:false(한도 소진 · 렌더러 불일치 · RENDER_INPUT_INVALID 등)만으로 경계 이탈이라고 보지 않는다.
 * - 계약 확정 전에는 boundaryEnabled=false(lib/n6/release-scope.ts) — 같은 코드가 와도 지금처럼 일반 실패 화면이다.
 * - [다시 시도]는 일반 실패에서 서버가 retryable=true 라고 한 task 에만 둔다(JOB-05 — 기존 그대로).
 *
 * React · 경로 별칭 없이 Node 에서 검증한다(scripts/verify-n6-render-error.mjs).
 */

export const N6_BOUNDARY_ERROR_CODE = 'IMAGE_BOUNDARY_EXCEEDED';

export type N6RenderErrorVariant = 'general' | 'boundary';

export interface N6RenderErrorView {
  variant: N6RenderErrorVariant;
  /** [다시 시도] 노출 — 일반 실패 · retryable === true 일 때만 */
  showRetry: boolean;
}

export function resolveN6RenderErrorView(task: { errorCode?: string | null; retryable?: boolean | null }, boundaryEnabled: boolean): N6RenderErrorView {
  const boundary = boundaryEnabled && task.errorCode === N6_BOUNDARY_ERROR_CODE;
  return boundary ? { variant: 'boundary', showRetry: false } : { variant: 'general', showRetry: task.retryable === true };
}
