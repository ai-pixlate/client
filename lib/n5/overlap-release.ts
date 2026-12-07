import { isApiMockingEnabled } from '../api/session.ts';

/**
 * N5 글 박스 겹침 판정(원본 규격 자리 맞춤 「다른 요소와 겹침」 · A+ 모듈 글끼리 겹침)의 릴리스 범위.
 *
 * v1.2.0 실서버 QA(12-08)에서 편집 텍스트박스와 겹침 판정 영역이 일치하지 않아 이번 릴리스에서는 임시로 끈다.
 * 꺼져 있으면 겹침을 계산하지 않는다 — 번역문 칸의 겹침 경고와 확정 확인창의 겹침 항목이 나오지 않는다.
 * 넘침 · 이미지 경계 이탈 · 필수 칸 · 규제 검사는 그대로다. 판정 함수(lib/n5/auto-height.ts · lib/aplus/overlap.ts)와 그 검증은 남겨 둔다.
 * 서버 계약에는 겹침 판정 필드가 없다(FE 판정만 끈다).
 *
 * - 실제 API 모드: N5_OVERLAP_JUDGEMENT_RELEASED 만 따른다.
 * - Mock 모드: 검증용 sessionStorage 스위치가 'on' 일 때만 켠다(기존 겹침 E2E 가 켜고 확인한다).
 */
export const N5_OVERLAP_JUDGEMENT_RELEASED = false;
export const N5_OVERLAP_MOCK_FLAG_KEY = 'pixlate:test:n5-overlap';

export function isN5OverlapJudgementEnabled(): boolean {
  if (N5_OVERLAP_JUDGEMENT_RELEASED) return true;
  if (!isApiMockingEnabled() || typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(N5_OVERLAP_MOCK_FLAG_KEY) === 'on';
  } catch {
    return false;
  }
}
