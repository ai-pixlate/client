/**
 * M0 브랜드 관리 화면 로직(lib/brand/m0-view.ts) 자동 검증 — 검색 · 최신순 · 대표 로고 · 워드마크 · 서버 정렬 준비 · 등록 뒤 이동.
 *
 * 실행:  npm run verify:m0-view
 */

import {
  filterBrands,
  getBrandCardName,
  getBrandDisplayName,
  BRANDS_SERVER_ORDER_RELEASED,
  getBrandWordmark,
  hasServerBrandOrder,
  orderBrandsForDisplay,
  pickBrandLogoUrl,
  sortBrandsByNewest,
  toM0Brands,
} from '../lib/brand/m0-view.ts';
import { BRAND_ARCHIVE_SERVER_RELEASED, createdBrandDestination } from '../lib/library/brand-archive-release.ts';

let pass = 0;
let fail = 0;

function check(name, condition, detail = '') {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${name}  ${detail}`);
  }
}

const brand = (id, overrides = {}) => ({ id, nameKo: `브랜드${id}`, nameEn: `Brand${id}`, overview: null, targetCustomer: null, ...overrides });

console.log('\n[1] toM0Brands — id 없는 항목은 뺀다');
{
  const result = toM0Brands([brand(1), { nameKo: 'x', nameEn: 'y' }, brand(2)]);
  check('id 있는 2건만', result.length === 2 && result[0].id === 1 && result[1].id === 2);
}

console.log('\n[1-1] getBrandCardName — M0 카드 한글명 · 영문명(PM 12-03)');
{
  check('둘 다 → 한글 · 영문', getBrandCardName(brand(1, { nameKo: '아누아', nameEn: 'ANUA' })) === '아누아 · ANUA');
  check('한글 없음 → 영문만', getBrandCardName(brand(1, { nameKo: null, nameEn: 'ANUA' })) === 'ANUA');
  check('영문 없음 → 한글만', getBrandCardName(brand(1, { nameKo: '아누아', nameEn: ' ' })) === '아누아');
  check('같은 이름은 한 번', getBrandCardName(brand(1, { nameKo: 'ANUA', nameEn: 'ANUA' })) === 'ANUA');
}

console.log('\n[2] filterBrands — 한글·영문 부분 일치, 대소문자·공백 무시');
{
  const list = [brand(1, { nameKo: '픽슬레이트', nameEn: 'Pixlate' }), brand(2, { nameKo: '아누아', nameEn: 'Anua' })];
  check('빈 검색어 → 전부', filterBrands(list, '  ').length === 2);
  check('한글 부분 일치', filterBrands(list, '슬레').map((b) => b.id).join() === '1');
  check('영문 대소문자 무시', filterBrands(list, ' ANU ').map((b) => b.id).join() === '2');
  check('없는 검색어 → 0건', filterBrands(list, 'zzz').length === 0);
}

console.log('\n[3] sortBrandsByNewest — updatedAt, 없으면 createdAt, 둘 다 없으면 뒤(서버 순서 유지)');
{
  const list = [
    brand(1, { updatedAt: '2026-11-01T00:00:00Z' }),
    brand(2),
    brand(3, { createdAt: '2026-11-20T00:00:00Z' }),
    brand(4, { updatedAt: 'not-a-date' }),
    brand(5, { updatedAt: '2026-11-10T00:00:00Z', createdAt: '2026-12-31T00:00:00Z' }),
  ];
  check('3 · 5 · 1 · 2 · 4', sortBrandsByNewest(list).map((b) => b.id).join() === '3,5,1,2,4', sortBrandsByNewest(list).map((b) => b.id).join());
  check('원본 배열은 그대로', list.map((b) => b.id).join() === '1,2,3,4,5');
}

console.log('\n[4] pickBrandLogoUrl — 서버 순서의 첫 로고, 없으면 null');
{
  check('undefined → null', pickBrandLogoUrl(undefined) === null);
  check('빈 목록 → null', pickBrandLogoUrl([]) === null);
  check('logoUrl 없는 항목은 건너뜀', pickBrandLogoUrl([{ id: 1 }, { id: 2, logoUrl: 'https://x/2.svg' }, { id: 3, logoUrl: 'https://x/3.svg' }]) === 'https://x/2.svg');
}

console.log('\n[5] 표시 이름 · 워드마크');
{
  check('표시 이름 = 한글명', getBrandDisplayName(brand(1, { nameKo: '구달', nameEn: 'goodal' })) === '구달');
  check('한글명 비면 영문명', getBrandDisplayName(brand(1, { nameKo: ' ', nameEn: 'goodal' })) === 'goodal');
  check('워드마크 = 영문명(대소문자 그대로)', getBrandWordmark(brand(1, { nameEn: 'Lumene' })) === 'Lumene');
  check('영문명 비면 한글명', getBrandWordmark(brand(1, { nameKo: '루메네', nameEn: '' })) === '루메네');
}

console.log('\n[서버 정렬 계약 준비 — PM 12-02 H0 · M0 최근 작업 변경 순]');
{
  const ids = (list) => list.map((b) => b.id).join(',');
  // 서버 순서 1,2,3 — updatedAt 최신순이면 2,3,1
  const server = [
    brand(1, { updatedAt: '2026-09-01T00:00:00Z', lastJobChangedAt: '2026-12-01T09:00:00Z' }),
    brand(2, { updatedAt: '2026-11-30T00:00:00Z', lastJobChangedAt: '2026-10-01T00:00:00Z' }),
    brand(3, { updatedAt: '2026-11-01T00:00:00Z', lastJobChangedAt: null }),
  ];
  check('운영 플래그 false 유지', BRANDS_SERVER_ORDER_RELEASED === false);
  check('새 형식 판별(null 포함)', hasServerBrandOrder(server));
  check('켜짐 + 새 형식 → 서버 순서 그대로', ids(orderBrandsForDisplay(server, true)) === '1,2,3');
  check('서버 순서를 lastJobChangedAt 으로 다시 정렬하지 않는다(null 자리도 서버)', ids(orderBrandsForDisplay([server[2], server[0], server[1]], true)) === '3,1,2');
  check('꺼짐 → 기존 updatedAt 최신순', ids(orderBrandsForDisplay(server, false)) === '2,3,1');
  const legacy = [brand(1, { updatedAt: '2026-09-01T00:00:00Z' }), brand(2, { updatedAt: '2026-11-30T00:00:00Z' })];
  check('구형 응답(속성 없음) → 켜져도 기존 정렬', !hasServerBrandOrder(legacy) && ids(orderBrandsForDisplay(legacy, true)) === '2,1');
  const mixed = [server[0], legacy[1]];
  check('일부만 새 형식 → 서버 정렬로 추정하지 않음', !hasServerBrandOrder(mixed) && ids(orderBrandsForDisplay(mixed, true)) === '2,1');
  const bad = [brand(1, { updatedAt: '2026-09-01T00:00:00Z', lastJobChangedAt: 'not-a-date' }), brand(2, { updatedAt: '2026-11-30T00:00:00Z', lastJobChangedAt: null })];
  check('형식 밖 값 → 기존 정렬', !hasServerBrandOrder(bad) && ids(orderBrandsForDisplay(bad, true)) === '2,1');
  check('빈 목록', ids(orderBrandsForDisplay([], true)) === '');
  const input = [...server];
  orderBrandsForDisplay(input, true);
  check('입력 배열을 바꾸지 않는다', ids(input) === '1,2,3');
  check('검색은 서버 순서를 지킨다', ids(filterBrands(orderBrandsForDisplay(server, true), 'brand')) === '1,2,3');
}

console.log('\n[새 브랜드 등록 뒤 이동 — PM 12-02 · 브랜드별 보관함과 함께 켬]');
check('운영 플래그 true(브랜드별 보관함 8cf2529 dev 배포)', BRAND_ARCHIVE_SERVER_RELEASED === true);
check('켜짐 → 서버가 준 brandId 의 M1', createdBrandDestination(42, null, true) === '/archive?brandId=42');
check('꺼짐 → 지금처럼 그 브랜드 M2', createdBrandDestination(42, undefined, false) === '/brand?brandId=42');
check('next=n1(M1 작업 시작) → 그 브랜드 N1 (켜짐 · 꺼짐 같음)', createdBrandDestination(42, 'n1', true) === '/jobs/new?brandId=42' && createdBrandDestination(42, 'n1', false) === '/jobs/new?brandId=42');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
