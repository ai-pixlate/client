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
