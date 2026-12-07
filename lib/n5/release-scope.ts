import { isApiMockingEnabled } from '../api/session.ts';

/**
 * N5 릴리스 범위.
 *
 * 일반 실행 취소 · 다시 실행(PRD v3.6.6 F-CFM-03 — 번역문 · 섹션 제외 · 제외 섹션 [되돌리기] · 박스 이동 · 폭 · 글자 배율 이력)은 12월 범위다
 * (PM 12-02 #52 리뷰 — 12월 범위에서 뺀 적이 없음 · 실행계획 2차).
 * - 캔버스 ↶ ↷ 버튼과 캔버스 단축키(Ctrl/⌘+Z · Shift+Ctrl/⌘+Z)를 켠다. 이력 · 저장(lib/n5/history.ts · use-n5-edit-session.ts)은 결정 44를 따른다 —
 *   서버가 확인한 값만 이력에 남기고, 저장 확인 중에는 버튼 · 단축키를 함께 멈춘다.
 * - 번역문 입력칸의 기본 글자 실행 취소(브라우저 기본 동작)는 가로채지 않는다.
 * - 단계 되돌림(F-NAV-02)과 마스크 조정은 이 이력에 넣지 않는다.
 *
 * 이력 2026-11-27 ~ 12-02: 11-27 작업 지시문(「11/26 PM 결정사항」 기준 · 「PM 결정으로 일반 실행 취소 · 재실행이 이후 일정으로 이동」)에 따라 꺼 두었으나,
 * PM 원문은 확인되지 않았고 PM 이 12-02 에 그런 결정이 없었다고 확인했다.
 */
export const N5_GENERAL_HISTORY_RELEASED = true;

export function isN5GeneralHistoryEnabled(): boolean {
  return N5_GENERAL_HISTORY_RELEASED;
}

/**
 * N5 이미지 경계 이탈 판정(「글자가 이미지 밖으로 잘립니다」 · [저장하러 가기] 차단) 릴리스 범위.
 *
 * 12-08 — 이미지 안에 있는 글자도 가끔 경계 이탈로 판정돼 확정이 막히는 오탐이 있어 원인을 고치기 전까지 끈다.
 * 꺼진 동안 FE 판정 결과에서 image-boundary 만 뺀다(판정 함수 lib/n5/fit-judgement.ts 는 그대로 · 넘침 · 겹침 판정도 그대로).
 * 실제로 이미지 밖으로 나간 글자는 N5 에서 막지 않는다 — 서버 최종 렌더의 IMAGE_BOUNDARY_EXCEEDED(N6 경계 이탈 화면)는 별개로 그대로다.
 * - 실제 API 모드: 상수만 따른다.
 * - Mock 모드: 검증용 sessionStorage 스위치('enabled' 켬 · 'disabled' 끔)가 있으면 그 값을, 없으면 상수를 따른다(기존 경계 이탈 E2E 는 'enabled' 로 계속 검증한다).
 * 오탐을 고친 뒤 N5_IMAGE_BOUNDARY_RELEASED 만 true 로 바꾼다.
 */
export const N5_IMAGE_BOUNDARY_RELEASED = false;
export const N5_IMAGE_BOUNDARY_MOCK_FLAG_KEY = 'pixlate:test:n5-image-boundary';

export function isN5ImageBoundaryEnabled(): boolean {
  if (isApiMockingEnabled() && typeof window !== 'undefined') {
    try {
      const forced = window.sessionStorage.getItem(N5_IMAGE_BOUNDARY_MOCK_FLAG_KEY);
      if (forced === 'enabled') return true;
      if (forced === 'disabled') return false;
    } catch {
      // sessionStorage 를 못 읽으면 상수를 따른다
    }
  }
  return N5_IMAGE_BOUNDARY_RELEASED;
}
