import { isApiMockingEnabled } from '../api/session.ts';

/**
 * N4 오류 [다시 시도] = 작업 단위 재시도(JOB-08 POST /resume · JOB-05 jobRetry) 릴리스 범위.
 *
 * 계약은 BE PR #157(9300950)에서 합의·구현됐지만(server develop 병합) 공개 명세 게시본과 dev 배포는 아직 확인되지 않았다.
 * - 실제 API 모드(NEXT_PUBLIC_API_MOCKING ≠ enabled): 기존 정책 그대로 — [다시 시도]를 연결하지 않는다(누를 수 없음).
 * - Mock 모드: 합의 계약대로 만든 Mock(lib/msw/handlers.ts)으로 흐름을 검증한다.
 * 서버 배포를 확인하면 이 상수만 true 로 바꾼다(N6 [중단]의 lib/n6/release-scope.ts 와 같은 방식).
 * 2026-11-30 공동 검증용으로 켬 — BE 3bb23ed 코드에서 구현 확인(읽기 전용). 공개 명세(docs/openapi.yaml)의 「미배포」 표기와 실제 dev 배포는 공동 검증에서 확인한다.
 * (app/routers/jobs.py POST /jobs/{job_id}/resume — failed·N4 만 202, 차단 시 409 RETRY_NOT_ALLOWED + details.blocking)
 */
export const N4_JOB_RESUME_SERVER_RELEASED = true;

export function isN4JobResumeEnabled(): boolean {
  return N4_JOB_RESUME_SERVER_RELEASED || isApiMockingEnabled();
}
