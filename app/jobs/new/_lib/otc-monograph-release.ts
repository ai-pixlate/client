import { isApiMockingEnabled } from '@/lib/api/session';

import { N1_OTC_MONOGRAPH_SERVER_RELEASED } from './otc-monograph';

/**
 * OTC 종류 저장 연결의 릴리스 범위.
 * - 실제 API 모드: N1_OTC_MONOGRAPH_SERVER_RELEASED(false)만 따른다 — 보내지도 읽지도 않는다(화면 상태만).
 * - Mock 모드: 검증용 sessionStorage 스위치가 있을 때만 켠다(lib/msw/handlers.ts 가 같은 키를 읽는다). reject = PATCH 를 400 으로 거절
 */
export const N1_OTC_MONOGRAPH_MOCK_FLAG_KEY = 'pixlate:test:n1-otc-monograph';

export function isOtcMonographServerEnabled(): boolean {
  if (isApiMockingEnabled() && typeof window !== 'undefined') {
    try {
      const forced = window.sessionStorage.getItem(N1_OTC_MONOGRAPH_MOCK_FLAG_KEY);
      if (forced === 'disabled') return false;
      if (forced) return true;
    } catch {
      // sessionStorage 를 못 읽으면 상수를 따른다
    }
  }
  return N1_OTC_MONOGRAPH_SERVER_RELEASED;
}
