'use client';

import { useMemo, useState } from 'react';

import { AppHeader } from '@/app/_components/app-header/app-header';
import { BrandAddCard, BrandCard } from '@/app/_components/brand/brand-card';
import { ChevronDownGlyph14, SearchGlyph14 } from '@/app/_components/library/library-controls';
import { LibraryPagination } from '@/app/_components/library/library-pagination';
import { isBrandServerOrderEnabled } from '@/lib/brand/brand-order-release';
import { filterBrands, orderBrandsForDisplay, toM0Brands } from '@/lib/brand/m0-view';
import { isBrandArchiveEnabled } from '@/lib/library/brand-archive-release';
import { clampPage, getPageItems, getTotalPages } from '@/lib/library/view';
import { archivePath } from '@/lib/routes';
import { useBrandsQuery } from '@/lib/queries/pixlate';

// ─────────────────────────────────────────────────────────────────
// M0 브랜드 선택 (Figma 1792:20008, 기준 frame 1920×1080)
//
//   공통 헤더(1792:20853)   0/0/1920/72 — AppHeader work 변형 · 화면명 「브랜드 관리」(최신 Figma 2026-12-01) · 우측 [브랜드 관리] 없음(자기 자신)
//   필터1 (1792:20031)      x120 y96, 높이 39 — 검색 404 · 정렬 124, gap 16. 국가 필터 · 전체선택 · 카드 checkbox 는 두지 않는다(PM 12-02 —
//                           브랜드에 국가가 없고 선택으로 할 일(브랜드 삭제)은 이후다. M1 의 선택 · 전체선택은 그대로)
//   카드 grid (1821:45446)  x120 y147, 폭 1682 · 4열 = 브랜드 추가 404 + 브랜드 400×3, column gap 26(첫 줄 x 0·430·856·1282) · row gap 40(행 y 0·304·608) · 카드 264 높이
//     Figma 둘째 줄부터는 400×4 가 27.33 간격이라 x 427·855 로 최대 2.7px 다르다 — 한 grid 로 첫 줄(실측 정본)에 맞춘다
//   삭제 모달(1833:50729)   만들지 않는다 — 브랜드 삭제는 12월 이후 범위이고 DELETE /brands/{brandId} 계약도 없다. Figma 에도 여는 버튼이 없다.
//
// 폭 규칙: 좌측 120에서 시작하고 "viewport − 238", 최대 1682(Figma 1821:45446). 좁은 화면에서는 4열이 같은 비율(404:400)로 줄어 가로로 넘치지 않는다.
//
// 데이터(OpenAPI v3.5.10): GET /brands(목록) + 카드마다 GET /brands/{brandId}/logos(대표 로고). Figma 의 브랜드명·로고는 예시다.
//   검색 — 한글명·영문명 · 최신순 — 지금 운영은 updatedAt(없으면 createdAt) 내림차순, 서버 정렬 계약이 켜지면 응답 순서(lib/brand/m0-view.ts)
//   pagination — Figma Frame 477 자리. M1 과 같은 쪽 크기(브랜드 7 + 추가 카드 1)를 쓴다. 2쪽 이상일 때만 보인다
//
// 카드 동작(요구사항 v3.6.4 M0 · F-ACC-02 · PM 12-02): 본문 클릭 = 그 브랜드의 M1(/archive?brandId= · 카드의 brandId). 브랜드별 보관함
// 조회와 함께 켠다(lib/library/brand-archive-release.ts — 실서버 false · Mock 스위치). 꺼져 있으면 본문은 이동하지 않는다. [정보 수정] = 그 브랜드 M2.
// ─────────────────────────────────────────────────────────────────

const SORT_NEWEST = 'newest';

export default function M0BrandSelectView() {
  const brandsQuery = useBrandsQuery(true);
  const brands = useMemo(() => toM0Brands(brandsQuery.data ?? []), [brandsQuery.data]);

  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);

  // 순서는 전체 목록에서 먼저 정한다(서버 정렬 형식 판단을 검색 결과 일부로 하지 않는다) — 검색은 순서를 바꾸지 않는다. H0 와 같은 함수다
  const [serverOrder] = useState(isBrandServerOrderEnabled);
  const visibleBrands = useMemo(() => filterBrands(orderBrandsForDisplay(brands, serverOrder), query), [brands, query, serverOrder]);
  const totalPages = getTotalPages(visibleBrands.length);
  const currentPage = clampPage(page, totalPages);
  const pageBrands = useMemo(() => getPageItems(visibleBrands, currentPage), [visibleBrands, currentPage]);
  const [archiveEnabled] = useState(isBrandArchiveEnabled);
  const isFilteredEmpty = brands.length > 0 && visibleBrands.length === 0;

  return (
    <div className="relative flex min-h-screen flex-col bg-white">
      <AppHeader variant="work" title="브랜드 관리" scope="M0" showBrandManage={false} />

      <main data-testid="m0-brand-select" className="flex flex-1 flex-col pb-[60px]">
        <div className="ml-[120px] w-[calc(100%-238px)] max-w-[1682px] pt-6">
          <h1 className="sr-only">브랜드 관리</h1>

          {/* 필터1 — M1 과 같은 Select / Dropdown(28:142) 인스턴스(검색 · 정렬) */}
          <div className="flex items-center gap-4">
            <div className="flex min-w-0 items-center gap-4">
              <label className="relative flex w-[404px] min-w-[160px] shrink items-center">
                <span className="sr-only">브랜드명 검색</span>
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="검색 하기"
                  data-testid="m0-search"
                  className="w-full rounded-[6px] border border-[#eaeaea] bg-white py-[10px] pr-[38px] pl-[14px] text-[14px] leading-[17px] tracking-[-0.14px] text-[#707070] placeholder:text-[#707070] outline-none focus:border-[#ff6a38] [&::-webkit-search-cancel-button]:hidden"
                />
                <span className="pointer-events-none absolute top-1/2 right-[15px] -translate-y-1/2">
                  <SearchGlyph14 />
                </span>
              </label>

              <label className="relative flex w-[124px] shrink-0 items-center">
                <span className="sr-only">정렬</span>
                <select
                  value={SORT_NEWEST}
                  onChange={() => {}}
                  data-testid="m0-sort"
                  className="w-full appearance-none rounded-[6px] border border-[#eaeaea] bg-white py-[10px] pr-[38px] pl-[14px] text-[14px] leading-[17px] tracking-[-0.14px] text-[#707070] outline-none focus:border-[#ff6a38]"
                >
                  <option value={SORT_NEWEST}>최신순</option>
                </select>
                <span className="pointer-events-none absolute top-1/2 right-[15px] -translate-y-1/2">
                  <ChevronDownGlyph14 />
                </span>
              </label>
            </div>
          </div>

          {brandsQuery.isError ? (
            // Figma 미정 fallback — M1 과 같은 한 줄 오류 문구. 실패를 빈 목록처럼 보이지 않게 한다
            <p role="alert" data-testid="m0-error" className="mt-3 text-[12px] text-red-500">
              브랜드 목록을 불러오지 못했습니다.
            </p>
          ) : brandsQuery.isPending ? (
            <p role="status" data-testid="m0-loading" className="sr-only">
              브랜드 목록을 불러오는 중입니다.
            </p>
          ) : isFilteredEmpty ? (
            <div
              role="status"
              data-testid="m0-filtered-empty"
              className="mt-3 flex h-[264px] flex-col items-center justify-center gap-2 leading-[normal]"
            >
              <p className="text-[16px] font-medium tracking-[-0.48px] text-[#171717]">검색 결과가 없습니다.</p>
              <p className="text-[12px] tracking-[-0.12px] text-[#707070]">검색어를 변경해 보세요.</p>
            </div>
          ) : (
            <div data-testid="m0-grid" className="mt-3 grid grid-cols-[minmax(0,404fr)_repeat(3,minmax(0,400fr))] gap-x-[26px] gap-y-10">
              <BrandAddCard />
              {pageBrands.map((brand) => (
                <BrandCard key={brand.id} brand={brand} href={archiveEnabled ? archivePath(brand.id) : undefined} />
              ))}
            </div>
          )}
        </div>

        {brandsQuery.isSuccess && totalPages > 1 && (
          <div className="mt-auto flex justify-center pt-10">
            <LibraryPagination currentPage={currentPage} totalPages={totalPages} onPageChange={setPage} />
          </div>
        )}
      </main>
    </div>
  );
}
