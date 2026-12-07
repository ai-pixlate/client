import { isApiMockingEnabled } from '@/lib/api/session';

import { BRANDS_SERVER_ORDER_RELEASED } from './m0-view';

/**
 * H0 · M0 브랜드 서버 정렬(GET /brands 응답 순서 · Brand.lastJobChangedAt — BE 제안 · PM 12-02 확정)의 릴리스 범위.
 *
 * BE develop(bf0a90c · OpenAPI 3.5.10)에는 아직 필드 · 정렬이 없다. 그래서
 * - 실제 API 모드: BRANDS_SERVER_ORDER_RELEASED(false)만 따른다 — 기존 updatedAt 최신순 그대로.
 * - Mock 모드: 검증용 sessionStorage 스위치('enabled')가 있을 때만 켠다. 데이터는 ?mockScenario=m2-brand-server-order 가 준다.
 * 서버 배포 · OpenAPI 확정을 확인하면 BRANDS_SERVER_ORDER_RELEASED 만 true 로 바꾼다.
 */
export const BRANDS_SERVER_ORDER_MOCK_FLAG_KEY = 'pixlate:test:brand-server-order';

export function isBrandServerOrderEnabled(): boolean {
  if (isApiMockingEnabled() && typeof window !== 'undefined') {
    try {
      const forced = window.sessionStorage.getItem(BRANDS_SERVER_ORDER_MOCK_FLAG_KEY);
      if (forced === 'enabled') return true;
      if (forced === 'disabled') return false;
    } catch {
      // sessionStorage 를 못 읽으면 상수를 따른다
    }
  }
  return BRANDS_SERVER_ORDER_RELEASED;
}
