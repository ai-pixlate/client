import { isApiMockingEnabled } from '@/lib/api/session';

import { N1_OTC_MONOGRAPH_SERVER_RELEASED } from './otc-monograph';

/**
 * OTC 종류 저장 연결의 릴리스 범위.
 * - 실제 API 모드: N1_OTC_MONOGRAPH_SERVER_RELEASED(true)를 따른다. Job 응답에 otcMonograph 속성이 없는 서버에는 보내지 않는다.
 * - Mock 모드: sessionStorage 스위치가 있을 때만 Mock 서버가 이 필드를 지원한다(lib/msw/handlers.ts 가 같은 키를 읽는다). reject = PATCH 를 400 으로 거절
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
