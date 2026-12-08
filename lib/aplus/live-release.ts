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
// dev QA 후보(integration/aplus-dev-qa) 전용 — 실제 서버 QA 를 위해 켠다. 기능 브랜치(feature/aplus-live-integration · PR #61)는 false 그대로다.
export const APLUS_LIVE_SERVER_RELEASED = true;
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

/**
 * A+ 슬롯 자동 조판값(autoAdjust — AI aplus-typeset/2 결과) 적용. BE 7b009f2 의 공개 A+ 응답(AplusTextSlot)에는 autoAdjust 가 없고
 * 저장 구조(system.box 포함)도 미게시다 — 실제 API 모드에서는 읽지 않는다(false). Mock 은 sessionStorage 스위치가 'on' 일 때만
 * 결과 판에 자동값을 싣고 N5 미리보기에 적용한다(lib/aplus/applied-layout.ts — 셀러 → 자동 → 템플릿, 배율은 대체).
 */
// dev QA 후보 전용 — BE develop 659898c 공개 AplusTextSlot.autoAdjust(box · fontScale · lineBreakApplied)를 읽는다.
export const APLUS_AUTO_ADJUST_RELEASED = true;
export const APLUS_AUTO_ADJUST_MOCK_FLAG_KEY = 'pixlate:test:aplus-auto';

/**
 * C-1(A+ 슬롯 셀러 조정 의미 전환 — fontScale 1.0 · 기본 상자 명시 = 고정 셀러 값, null = 해제). BE 는 「전환 대기」(7b009f2 README O3)라
 * 실제 API 모드는 현행 정규화(1.0 → null)를 그대로 따른다(false). 원본 규격 블록에는 쓰지 않는다. Mock 은 스위치 'on' 일 때만 C-1 의미로 저장한다.
 */
// dev QA 후보 전용 — BE develop d69b005 「C-1 A+ 슬롯 한정 반영」(1.0 정규화 없음)과 같은 의미로 저장한다.
export const APLUS_SLOT_C1_RELEASED = true;
export const APLUS_SLOT_C1_MOCK_FLAG_KEY = 'pixlate:test:aplus-c1';

function readMockSwitch(key: string): boolean {
  if (!isApiMockingEnabled() || typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(key) === 'on';
  } catch {
    return false;
  }
}

export const isAplusAutoAdjustEnabled = () => APLUS_AUTO_ADJUST_RELEASED || readMockSwitch(APLUS_AUTO_ADJUST_MOCK_FLAG_KEY);
export const isAplusSlotC1Enabled = () => APLUS_SLOT_C1_RELEASED || readMockSwitch(APLUS_SLOT_C1_MOCK_FLAG_KEY);

/**
 * A+ 글자 이미지 경계 이탈(module_boundary — 그린 글자가 모듈 970×300 밖으로 나감) 판정 · 확정 차단 릴리스 범위.
 * 12-08 — N5 경계 이탈 판정(lib/n5/release-scope.ts N5_IMAGE_BOUNDARY_RELEASED)과 함께 1.2.0 에서 임시로 끈다(PR #65).
 * 꺼진 동안 칸의 「이미지 밖으로 잘리는 글자」 안내와 [저장하러 가기] 차단이 없고, 넘친 글자는 잘린 채로 나온다.
 * 박스 위치 검사(slot-save.ts out-of-canvas · 서버 400)는 별개라 그대로다. 서버 A+ 최종 렌더에는 원래 경계 판정이 없다.
 * Mock 은 sessionStorage 스위치('on' 켬 · 'off' 끔)가 있으면 그 값을, 없으면 상수를 따른다. 다시 켤 때는 N5 와 함께 true 로 바꾼다.
 */
export const APLUS_IMAGE_BOUNDARY_RELEASED = false;
export const APLUS_IMAGE_BOUNDARY_MOCK_FLAG_KEY = 'pixlate:test:aplus-image-boundary';

export function isAplusImageBoundaryEnabled(): boolean {
  if (isApiMockingEnabled() && typeof window !== 'undefined') {
    try {
      const forced = window.sessionStorage.getItem(APLUS_IMAGE_BOUNDARY_MOCK_FLAG_KEY);
      if (forced === 'on') return true;
      if (forced === 'off') return false;
    } catch {
      // sessionStorage 를 못 읽으면 상수를 따른다
    }
  }
  return APLUS_IMAGE_BOUNDARY_RELEASED;
}
