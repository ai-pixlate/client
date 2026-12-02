/**
 * M0 브랜드 선택 · H 홈 브랜드 목록 화면 로직 — 검색 · 최신순 · 대표 로고 · 선택.
 *
 * React 없이 Node 에서 검증할 수 있는 순수 함수만 둔다(scripts/verify-m0-view.mjs).
 * 입력은 GET /brands(Brand) · GET /brands/{brandId}/logos(BrandLogo) 응답 그대로다(OpenAPI v3.5.10).
 *
 * 계약 범위:
 *   - Brand 에 국가 필드가 없다 — 국가 필터는 거를 기준이 없어 여기서 만들지 않는다(가짜 필터 금지).
 *   - 정렬은 Figma 「최신순」 하나다. 지금 운영은 Brand.updatedAt(없으면 createdAt) 내림차순이고, 둘 다 없거나 읽을 수 없으면 뒤로 보낸다.
 *     서버 정렬 계약(최근 작업 변경 순 · PM 12-02)이 배포되면 응답 순서를 그대로 쓴다(orderBrandsForDisplay).
 *   - 브랜드별 보관함(M1) 조회 계약이 없어 「브랜드 진입」은 여기서 다루지 않는다. 선택은 화면 안 시각 상태일 뿐이다.
 */

import type { ApiBrand, ApiBrandLogo } from '../api/brand-schema.ts';

/** 화면이 쓰는 브랜드 — id 가 없는 항목은 계약 밖이라 뺀다(배열 index 로 대신하지 않는다) */
export type M0Brand = ApiBrand & { id: number };

export function toM0Brands(brands: readonly ApiBrand[]): M0Brand[] {
  return brands.filter((brand): brand is M0Brand => typeof brand.id === 'number');
}

/** 카드·접근성에 쓰는 이름 — 한글명, 없으면 영문명 */
export function getBrandDisplayName(brand: ApiBrand): string {
  const ko = brand.nameKo?.trim();
  if (ko) return ko;
  return brand.nameEn?.trim() ?? '';
}

/** 검색 — 한글명·영문명 부분 일치(대소문자 무시, 앞뒤 공백 무시). 빈 검색어면 전부 */
export function filterBrands<T extends ApiBrand>(brands: readonly T[], query: string): T[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [...brands];
  return brands.filter((brand) =>
    [brand.nameKo, brand.nameEn].some((name) => typeof name === 'string' && name.toLocaleLowerCase().includes(q)),
  );
}

function brandTime(brand: ApiBrand): number | null {
  for (const value of [brand.updatedAt, brand.createdAt]) {
    if (!value) continue;
    const t = Date.parse(value);
    if (!Number.isNaN(t)) return t;
  }
  return null;
}

/** 최신순 — updatedAt(없으면 createdAt) 내림차순. 시각이 없는 브랜드는 서버 순서를 지킨 채 뒤로 */
export function sortBrandsByNewest<T extends ApiBrand>(brands: readonly T[]): T[] {
  return [...brands].sort((a, b) => {
    const ta = brandTime(a);
    const tb = brandTime(b);
    if (ta === null && tb === null) return 0;
    if (ta === null) return 1;
    if (tb === null) return -1;
    return tb - ta;
  });
}

/* ------------------------------------------------------------------ *
 * 서버 정렬 계약 준비(PM 12-02 확정 · BE 제안 — 공개 OpenAPI 미반영 · 실서버 미배포)
 *   GET /brands 응답 순서 = 최근 작업 변경 시각(lastJobChangedAt) 기준 서버 정렬. H0 · M0 가 같은 순서를 쓴다.
 *   lastJobChangedAt(최근 작업 변경 시각)과 updatedAt(브랜드 정보 수정 시각)은 다른 값이다 — 서로 대신하지 않는다.
 *   작업이 없는 브랜드(null)의 자리도 서버가 정한다. FE 는 날짜를 만들거나 다시 정렬하지 않는다.
 * 전환: 서버 정렬이 켜졌고(BRANDS_SERVER_ORDER_RELEASED · brand-order-release.ts) 응답이 새 형식이면 서버 순서 그대로,
 *       아니면 지금 운영 정렬(sortBrandsByNewest)을 그대로 쓴다.
 * ------------------------------------------------------------------ */

/** 브랜드 서버 정렬 계약이 배포됐는지. BE 배포 · OpenAPI 확정 확인 전까지 false — 기존 updatedAt 정렬 유지 */
export const BRANDS_SERVER_ORDER_RELEASED = false;

/**
 * 응답이 새 정렬 계약 형식인지 — 모든 브랜드에 lastJobChangedAt 속성이 있고 값이 null 또는 읽을 수 있는 시각이어야 한다.
 * 속성이 빠진 항목(구형 응답)이나 형식 밖 값이 하나라도 있으면 서버 정렬이라고 추정하지 않는다.
 */
export function hasServerBrandOrder(brands: readonly ApiBrand[]): boolean {
  return brands.every((brand) => {
    if (!Object.hasOwn(brand, 'lastJobChangedAt')) return false;
    const value = (brand as { lastJobChangedAt?: unknown }).lastJobChangedAt;
    return value === null || (typeof value === 'string' && !Number.isNaN(Date.parse(value)));
  });
}

/** H0 · M0 브랜드 표시 순서 — 서버 정렬이면 응답 순서 그대로(복사만), 아니면 기존 최신순(updatedAt) */
export function orderBrandsForDisplay<T extends ApiBrand>(brands: readonly T[], serverOrderEnabled: boolean): T[] {
  return serverOrderEnabled && hasServerBrandOrder(brands) ? [...brands] : sortBrandsByNewest(brands);
}

/**
 * 카드에 보일 대표 로고 — 서버 순서(orderNo ASC)의 첫 로고. FE 가 다시 정렬하지 않는다(lib/brand/m2-adapter toM2Logos 와 같은 원칙).
 * logoUrl 은 presigned(만료 5분)라 저장하지 않고 조회 결과에서 바로 쓴다. 로고가 없으면 null(카드는 영문명 워드마크를 보인다).
 */
export function pickBrandLogoUrl(logos: readonly ApiBrandLogo[] | undefined): string | null {
  const first = logos?.find((logo) => typeof logo.logoUrl === 'string' && logo.logoUrl !== '');
  return first?.logoUrl ?? null;
}

/** 로고가 없을 때 Figma 「워드마크」 변형(1839:36610)에 쓰는 글자 — 영문명(필수 필드), 없으면 한글명 */
export function getBrandWordmark(brand: ApiBrand): string {
  const en = brand.nameEn?.trim();
  if (en) return en;
  return brand.nameKo?.trim() ?? '';
}

/* ------------------------------------------------------------------ *
 * 선택 — 브랜드 id Set. 전체선택은 현재 검색 결과에만 적용한다(M1 과 같은 규칙).
 * ------------------------------------------------------------------ */

export function toggleBrandSelection(selected: ReadonlySet<number>, id: number): Set<number> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function isAllBrandsSelected(selected: ReadonlySet<number>, ids: readonly number[]): boolean {
  return ids.length > 0 && ids.every((id) => selected.has(id));
}

/** 현재 결과가 모두 선택돼 있으면 그 결과만 해제, 아니면 결과 전부 선택. 결과 밖 선택은 그대로 둔다 */
export function toggleSelectAllBrands(selected: ReadonlySet<number>, ids: readonly number[]): Set<number> {
  const next = new Set(selected);
  if (isAllBrandsSelected(selected, ids)) ids.forEach((id) => next.delete(id));
  else ids.forEach((id) => next.add(id));
  return next;
}
