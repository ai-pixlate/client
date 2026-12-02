import { isApiMockingEnabled } from '@/lib/api/session';

import { N1_SALES_SITE_SERVER_RELEASED } from './sales-site';

/**
 * N1 판매 사이트 저장 연결의 릴리스 범위(GET /master/sales-sites · Job.salesSite · JobPatch.salesSite — BE 12-01 제안 계약).
 *
 * BE develop(bf0a90c · OpenAPI 3.5.10)에는 아직 경로 · 필드 · 코드가 없다. 그래서
 * - 실제 API 모드: N1_SALES_SITE_SERVER_RELEASED(false)만 따른다 — 목록을 부르지 않고 저장 필드도 보내지 않는다(화면 상태만).
 * - Mock 모드: 검증용 sessionStorage 스위치가 있을 때만 켠다. 값은 Mock 목록 상태도 정한다(lib/msw/handlers.ts 가 같은 키를 읽는다)
 *   enabled = 정상 목록 · list-failed = 조회 실패 · list-empty = 빈 목록 · list-other = 저장값(amazon)이 빠진 목록 · disabled = 끔
 * 서버 배포 · OpenAPI 확정을 확인하면 N1_SALES_SITE_SERVER_RELEASED 만 true 로 바꾼다.
 */
export const N1_SALES_SITE_MOCK_FLAG_KEY = 'pixlate:test:n1-sales-site';

export function isSalesSiteServerEnabled(): boolean {
  if (isApiMockingEnabled() && typeof window !== 'undefined') {
    try {
      const forced = window.sessionStorage.getItem(N1_SALES_SITE_MOCK_FLAG_KEY);
      if (forced === 'disabled') return false;
      if (forced) return true;
    } catch {
      // sessionStorage 를 못 읽으면 상수를 따른다
    }
  }
  return N1_SALES_SITE_SERVER_RELEASED;
}
