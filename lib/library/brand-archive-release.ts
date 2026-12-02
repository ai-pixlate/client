import { isApiMockingEnabled } from '../api/session.ts';

/**
 * 브랜드별 보관함(M1 · GET /library 브랜드 조건 · LibraryCard.brandId — BE 로컬 구현 회신 · 공개 OpenAPI 미반영 · 실서버 미배포) 릴리스 범위.
 *
 * PM 12-02 #52 리뷰: M0 카드 → 그 브랜드 M1 · 새 브랜드 등록 완료 → 그 브랜드 M1 은 브랜드별 보관함 조회를 연결할 때 함께 켠다.
 * - 실제 API 모드: BRAND_ARCHIVE_SERVER_RELEASED(false)만 따른다 — M0 카드 본문은 이동하지 않고, 등록 완료는 지금처럼 그 브랜드 M2 로 간다.
 * - Mock 모드: 검증용 sessionStorage 스위치('enabled')가 있을 때만 켠다(이동만 — M1 목록은 여전히 「조회 준비 중」이다).
 * 서버 배포 · OpenAPI 확정과 M1 목록 연결을 확인하면 이 상수만 true 로 바꾼다.
 */
export const BRAND_ARCHIVE_SERVER_RELEASED = false;
export const BRAND_ARCHIVE_MOCK_FLAG_KEY = 'pixlate:test:brand-archive';

export function isBrandArchiveEnabled(): boolean {
  if (isApiMockingEnabled() && typeof window !== 'undefined') {
    try {
      const forced = window.sessionStorage.getItem(BRAND_ARCHIVE_MOCK_FLAG_KEY);
      if (forced === 'enabled') return true;
      if (forced === 'disabled') return false;
    } catch {
      // sessionStorage 를 못 읽으면 상수를 따른다
    }
  }
  return BRAND_ARCHIVE_SERVER_RELEASED;
}

/** 새 브랜드 등록을 마친 뒤 갈 곳 — next=n1(M1 작업 시작에서 온 등록)이면 그 브랜드 N1, 브랜드별 보관함이 켜졌으면 그 브랜드 M1, 아니면 그 브랜드 M2 */
export function createdBrandDestination(brandId: number, next: string | null | undefined, archiveEnabled: boolean): string {
  if (next === 'n1') return `/jobs/new?brandId=${brandId}`;
  return archiveEnabled ? `/archive?brandId=${brandId}` : `/brand?brandId=${brandId}`;
}
