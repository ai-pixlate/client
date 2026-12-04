import { isApiMockingEnabled } from '../api/session.ts';

/**
 * 브랜드별 보관함(M1 · GET /library?brandId= · LibraryCard.brandId — BE 8cf2529 dev 배포 · 공개 OpenAPI 미반영) 릴리스 범위.
 * M1 목록 조회는 연결됐다(library-view.tsx). 이 상수는 M0 카드 · 등록 완료의 이동만 정한다.
 *
 * PM 12-02 #52 리뷰: M0 카드 → 그 브랜드 M1 · 새 브랜드 등록 완료 → 그 브랜드 M1 은 브랜드별 보관함 조회를 연결할 때 함께 켠다.
 * - 실제 API 모드: BRAND_ARCHIVE_SERVER_RELEASED(true)만 따른다 — M0 카드 본문 · 등록 완료 모두 그 브랜드 M1 로 간다.
 * - Mock 모드: 상수를 따르고, 검증용 sessionStorage 스위치('enabled' · 'disabled')로 바꿀 수 있다.
 * 서버가 브랜드 조건을 모르는 이전 판이면 목록은 오류로 보인다(assertLibraryBrandScope) — 다른 브랜드 카드를 보이지 않는다.
 */
export const BRAND_ARCHIVE_SERVER_RELEASED = true;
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
