import { isApiMockingEnabled } from '../api/session.ts';

/**
 * A+ 1.2.0 실사용 연결(N1 A+ 채널 선택 · N5 A+ 결과 판 조회 · 슬롯 저장 · 모듈 제외)의 릴리스 범위.
 *
 * - 실제 API 모드: APLUS_LIVE_SERVER_RELEASED(false)만 따른다. 서버의 A+ 채널(amazon_us_aplus)은 비활성으로 들어가 있고
 *   결과 판을 만드는 경로(N4 A+ 구성)·빈 필수 슬롯 확정 차단·A+ 최종 렌더·산출물이 서버에 아직 없다(BE 7b009f2 docs/README.md 7.9).
 *   API 가 배포됐다는 이유만으로 켜지 않는다 — 서버 활성화와 dev 조합 검증 뒤 켠다.
 *   꺼져 있으면 N1 은 기존처럼 사이즈 변경을 막고, N5 는 원본 규격 화면 그대로다(A+ 응답을 부르지 않는다).
 * - Mock 모드: 검증용 sessionStorage 스위치가 있을 때만 켠다(lib/msw/handlers.ts 가 같은 키를 읽는다).
 *   값: enabled(Mock A+ 채널 활성 · A+ 결과 판) · inactive(채널은 목록에 있으나 비활성) · missing(채널이 목록에 없음) · disabled
 */
export const APLUS_LIVE_SERVER_RELEASED = false;
export const APLUS_LIVE_MOCK_FLAG_KEY = 'pixlate:test:aplus-live';

export function readAplusLiveMockMode(): string | null {
  if (!isApiMockingEnabled() || typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(APLUS_LIVE_MOCK_FLAG_KEY);
  } catch {
    return null;
  }
}

export function isAplusLiveEnabled(): boolean {
  const forced = readAplusLiveMockMode();
  if (forced === 'disabled') return false;
  if (forced) return true;
  return APLUS_LIVE_SERVER_RELEASED;
}
