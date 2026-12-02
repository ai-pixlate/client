/**
 * 화면 경로 — 이동 정책(PRD v3.6.4 F-ACC-09 · F-ACC-02 · F-JOB-07 · 03_화면정의서)을 한 곳에 둔다.
 *
 *   /         공개 랜딩(로그인 유지 중이면 H0 로 보낸다)
 *   /home     로그인 후 H0
 *   /archive  M1 보관함 — `?brandId=` 가 그 브랜드의 보관함 맥락(주소에만 두어 새로고침·탭마다 독립)
 *   /brand/select  M0 브랜드 관리
 *
 * 백엔드 프록시 /library(GET /library API)는 페이지 경로로 쓰지 않는다(next.config.ts rewrite).
 * 링크는 목적에 따라 고른다 — 상단 로고는 H0, 작업 나가기·취소·N6 저장 뒤는 그 작업 브랜드의 M1, 로그아웃은 G1.
 *
 * React 없음(scripts 에서 import 가능).
 */

export const LANDING_PATH = '/';
export const HOME_PATH = '/home';
export const ARCHIVE_PATH = '/archive';
export const BRAND_SELECT_PATH = '/brand/select';

/** 그 브랜드의 M1. 브랜드를 모르면 브랜드 없는 보관함(/archive) — 브랜드를 짐작하지 않는다 */
export function archivePath(brandId?: string | number | null): string {
  const id = brandId == null ? '' : String(brandId).trim();
  return /^\d+$/.test(id) ? `${ARCHIVE_PATH}?brandId=${id}` : ARCHIVE_PATH;
}

/** 주소의 brandId(숫자만) — 없거나 형식이 다르면 null */
export function parseArchiveBrandId(raw: string | null | undefined): number | null {
  const id = raw?.trim() ?? '';
  return /^\d+$/.test(id) ? Number(id) : null;
}
