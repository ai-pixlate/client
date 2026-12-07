/**
 * N6 최종 렌더 실패 화면 분기 — 일반 실패(general)와 이미지 경계 이탈(boundary).
 *
 * PM 확정: 경계 이탈은 최종 렌더 실패 · 자동 재시도 없음 · [중단] → N5 복귀 · 수정 내용 유지 · 부분 산출물 없음 · 일반 박스 넘침과 구분.
 * 12-08 BE 요청(PR #65): 서버가 경계 실패 처리를 끄면, 그 전에 IMAGE_BOUNDARY_EXCEEDED 로 실패한 작업도 다른 재시도 조건을 충족할 때
 *   retryable=true 를 준다 — 경계 화면도 서버의 재시도 가능 여부(retryable === true)를 따라 [다시 시도]를 보인다.
 * BE 확정(12-02 · 서버 배포 대기): /tasks items[].errorCode = IMAGE_BOUNDARY_EXCEEDED · retryable:false ·
 *   같은 입력 재시도는 409 RETRY_NOT_ALLOWED.
 *
 * - boundary 는 정확한 errorCode 로만 고른다. retryable:false(한도 소진 · 렌더러 불일치 · RENDER_INPUT_INVALID 등)만으로 경계 이탈이라고 보지 않는다.
 * - boundaryEnabled(lib/n6/release-scope.ts)가 false 면 같은 코드가 와도 일반 실패 화면이다.
 * - [다시 시도]는 서버가 retryable=true 라고 한 task 에만 둔다(JOB-05). 일반 실패 · 경계 이탈 모두 같은 규칙이다.
 *
 * React · 경로 별칭 없이 Node 에서 검증한다(scripts/verify-n6-render-error.mjs).
 */

export const N6_BOUNDARY_ERROR_CODE = 'IMAGE_BOUNDARY_EXCEEDED';

export type N6RenderErrorVariant = 'general' | 'boundary';

export interface N6RenderErrorView {
  variant: N6RenderErrorVariant;
  /** [다시 시도] 노출 — retryable === true 일 때만(일반 실패 · 경계 이탈 공통) */
  showRetry: boolean;
}

export function resolveN6RenderErrorView(task: { errorCode?: string | null; retryable?: boolean | null }, boundaryEnabled: boolean): N6RenderErrorView {
  const boundary = boundaryEnabled && task.errorCode === N6_BOUNDARY_ERROR_CODE;
  return { variant: boundary ? 'boundary' : 'general', showRetry: task.retryable === true };
}
