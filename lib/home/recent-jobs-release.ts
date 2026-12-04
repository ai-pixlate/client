import { isApiMockingEnabled } from '../api/session.ts';

/**
 * H0 최근 작업 서버 연결(GET /jobs — BE aec69a1 `jobList`)의 릴리스 범위.
 * - 실제 API 모드: RECENT_JOBS_SERVER_RELEASED(false)만 따른다 — 기존처럼 보관함 카드(GET /library)로 최근 작업을 만든다.
 *   구형 서버의 빈 stub 응답과 정상 0건을 응답만으로 구분하지 않는다 — 켜는 근거는 dev 확인과 활성화 결정이다.
 * - Mock 모드: 검증용 sessionStorage 스위치가 있을 때만 켠다(lib/msw/handlers.ts 가 같은 키를 읽는다).
 *   값: enabled(기본 Mock 데이터) · empty(0건) · legacy(구형 stub 응답)
 */
export const RECENT_JOBS_SERVER_RELEASED = false;
export const RECENT_JOBS_MOCK_FLAG_KEY = 'pixlate:test:recent-jobs';

export function isRecentJobsServerEnabled(): boolean {
  if (isApiMockingEnabled() && typeof window !== 'undefined') {
    try {
      const forced = window.sessionStorage.getItem(RECENT_JOBS_MOCK_FLAG_KEY);
      if (forced === 'disabled') return false;
      if (forced) return true;
    } catch {
      // sessionStorage 를 못 읽으면 상수를 따른다
    }
  }
  return RECENT_JOBS_SERVER_RELEASED;
}
