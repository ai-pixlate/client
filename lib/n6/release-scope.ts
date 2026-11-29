import { isApiMockingEnabled } from '../api/session.ts';

/**
 * N6 최종 렌더 실패 → [중단] → N5 복귀(POST /jobs/{jobId}/abort 의 N6 확장) 릴리스 범위.
 *
 * 이 확장은 BE 11/28 제안 계약이다. 공개 명세(OpenAPI 3.5.10)의 /abort 는 N2·N4 처리 중만 받고, 실서버에는 아직 구현·배포되지 않았다.
 * - 실제 API 모드(NEXT_PUBLIC_API_MOCKING ≠ enabled): [중단]을 비활성으로 두고 「준비 중」 안내를 그대로 보인다(요청을 보내지 않는다).
 * - Mock 모드: 제안 계약대로 만든 Mock(lib/msw/handlers.ts)으로 흐름을 검증한다.
 * 서버 지원(배포·공개 명세 반영)을 확인하면 이 상수만 true 로 바꾼다.
 */
export const N6_ABORT_SERVER_RELEASED = false;

export function isN6AbortEnabled(): boolean {
  return N6_ABORT_SERVER_RELEASED || isApiMockingEnabled();
}

/**
 * N6 첫 다운로드 완료 기록(POST /jobs/{jobId}/exports/{artifactId}/download) 릴리스 범위 — BE PR #160(4b1f18e) 계약 · 미병합 · dev 미확인.
 * - 실제 API 모드: 기존 GET 다운로드 그대로(완료 기록 없음 · 버튼 문구 「선택 항목 내보내기」).
 * - Mock 모드: 기존 E2E(GET 흐름 · 임시 문구)를 그대로 두기 위해 기본은 꺼 두고, 검증용 sessionStorage 스위치로만 켠다
 *   (lib/n5/release-scope.ts 의 일반 실행 취소 스위치와 같은 방식 · e2e/helpers 에서 켠다).
 * 서버 배포를 확인하면 N6_FIRST_DOWNLOAD_SERVER_RELEASED 만 true 로 바꾼다.
 */
export const N6_FIRST_DOWNLOAD_SERVER_RELEASED = false;
export const N6_FIRST_DOWNLOAD_MOCK_FLAG_KEY = 'pixlate:test:n6-first-download';

export function isN6FirstDownloadEnabled(): boolean {
  if (N6_FIRST_DOWNLOAD_SERVER_RELEASED) return true;
  if (!isApiMockingEnabled() || typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(N6_FIRST_DOWNLOAD_MOCK_FLAG_KEY) === 'enabled';
  } catch {
    return false;
  }
}
