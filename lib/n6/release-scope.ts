import { isApiMockingEnabled } from '../api/session.ts';

/**
 * N6 최종 렌더 실패 → [중단] → N5 복귀(POST /jobs/{jobId}/abort 의 N6 확장) 릴리스 범위.
 *
 * 이 확장은 BE 11/28 제안 계약이다. 공개 명세(OpenAPI 3.5.10)의 /abort 는 N2·N4 처리 중만 받고, 실서버에는 아직 구현·배포되지 않았다.
 * - 실제 API 모드(NEXT_PUBLIC_API_MOCKING ≠ enabled): [중단]을 비활성으로 두고 「준비 중」 안내를 그대로 보인다(요청을 보내지 않는다).
 * - Mock 모드: 제안 계약대로 만든 Mock(lib/msw/handlers.ts)으로 흐름을 검증한다.
 * 서버 지원(배포·공개 명세 반영)을 확인하면 이 상수만 true 로 바꾼다.
 * 2026-11-30 공동 검증용으로 켬 — BE 3bb23ed 코드에서 구현 확인(읽기 전용). 공개 명세(docs/openapi.yaml)의 「미배포」 표기와 실제 dev 배포는 공동 검증에서 확인한다.
 * (app/routers/jobs.py POST /jobs/{job_id}/abort — N6·failed → N5 복귀, N6 다른 상태는 409 render_in_progress · render_completed)
 */
export const N6_ABORT_SERVER_RELEASED = true;

export function isN6AbortEnabled(): boolean {
  return N6_ABORT_SERVER_RELEASED || isApiMockingEnabled();
}

/**
 * N6 첫 다운로드 완료 기록(POST /jobs/{jobId}/exports/{artifactId}/download) 릴리스 범위 — BE PR #160(4b1f18e) 계약 · 미병합 · dev 미확인.
 * - 실제 API 모드: 기존 GET 다운로드 그대로(완료 기록 없음 · 버튼 문구 「선택 항목 내보내기」).
 * - Mock 모드: 기존 E2E(GET 흐름 · 임시 문구)를 그대로 두기 위해 기본은 꺼 두고, 검증용 sessionStorage 스위치로만 켠다
 *   (lib/n5/release-scope.ts 의 일반 실행 취소 스위치와 같은 방식 · e2e/helpers 에서 켠다).
 * 서버 배포를 확인하면 N6_FIRST_DOWNLOAD_SERVER_RELEASED 만 true 로 바꾼다.
 * 2026-11-30 공동 검증용으로 켬 — BE 3bb23ed 코드에서 구현 확인(읽기 전용). 공개 명세(docs/openapi.yaml)의 「미배포」 표기와 실제 dev 배포는 공동 검증에서 확인한다.
 * (app/routers/finalize.py POST /jobs/{job_id}/exports/{artifact_id}/download — 저장 대기면 done·is_saved 로 완료 기록)
 * 켜면 Mock 모드에서도 늘 켜진다(sessionStorage 스위치는 꺼진 상태를 강제하지 않는다).
 */
export const N6_FIRST_DOWNLOAD_SERVER_RELEASED = true;
export const N6_FIRST_DOWNLOAD_MOCK_FLAG_KEY = 'pixlate:test:n6-first-download';

/**
 * 실제 API 모드는 서버 지원 상수만 따른다. Mock 모드는 검증용 sessionStorage 스위치가 있으면 그 값을('enabled' 켬 · 'disabled' 끔),
 * 없으면 상수를 따른다 — 상수를 켠 뒤에도 기존 GET 흐름(상수를 되돌릴 때의 동작) E2E 를 'disabled' 로 계속 검증한다.
 */
export function isN6FirstDownloadEnabled(): boolean {
  if (isApiMockingEnabled() && typeof window !== 'undefined') {
    try {
      const forced = window.sessionStorage.getItem(N6_FIRST_DOWNLOAD_MOCK_FLAG_KEY);
      if (forced === 'enabled') return true;
      if (forced === 'disabled') return false;
    } catch {
      // sessionStorage 를 못 읽으면 상수를 따른다
    }
  }
  return N6_FIRST_DOWNLOAD_SERVER_RELEASED;
}

/**
 * N6 이미지 경계 이탈 오류 화면(errorCode IMAGE_BOUNDARY_EXCEEDED → 기존 boundary 모달) 릴리스 범위 — BE 코드 확정(12-02) · 서버 배포 대기.
 * - 실제 API 모드: 상수(true)만 따른다 — 정확한 코드가 올 때만 경계 화면이고, 코드를 보내지 않는 구형 서버는 지금처럼 일반 실패 화면이다.
 * - Mock 모드: 상수를 따르고 검증용 sessionStorage 스위치('enabled' 켬 · 'disabled' 끔)로 바꿀 수 있다.
 * finalRenderBoundaryFailure · result.boundary 는 이번 출시에 연결하지 않는다.
 */
export const N6_BOUNDARY_ERROR_SERVER_RELEASED = true;
export const N6_BOUNDARY_ERROR_MOCK_FLAG_KEY = 'pixlate:test:n6-boundary-error';

export function isN6BoundaryErrorEnabled(): boolean {
  if (isApiMockingEnabled() && typeof window !== 'undefined') {
    try {
      const forced = window.sessionStorage.getItem(N6_BOUNDARY_ERROR_MOCK_FLAG_KEY);
      if (forced === 'enabled') return true;
      if (forced === 'disabled') return false;
    } catch {
      // sessionStorage 를 못 읽으면 상수를 따른다
    }
  }
  return N6_BOUNDARY_ERROR_SERVER_RELEASED;
}
