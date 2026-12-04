'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { toLibraryCardViewModels } from '@/lib/library/adapter';
import {
  clampPage,
  countHiddenSelected,
  countSelected,
  filterLibraryCards,
  getCodeLabel,
  getCountryFilterCodes,
  getPageItems,
  getSelectionSummary,
  getTotalPages,
  isAllSelected,
  sortLibraryCardsByNewest,
  toggleSelectAll,
  toggleSelection,
  toNameMap,
} from '@/lib/library/view';
import { resolveNewJobEntry } from '@/lib/brand/m2-adapter';
import { getBrandDisplayName, toM0Brands } from '@/lib/brand/m0-view';
import { BRAND_SELECT_PATH, parseArchiveBrandId } from '@/lib/routes';
import { useSearchParams } from 'next/navigation';
import { ApiRequestError } from '@/lib/api/pixlate';
import { useBrandsQuery, useLibraryDeleteMutation, useLibraryQuery, useMasterCountriesQuery } from '@/lib/queries/pixlate';

import { AppHeader } from '../app-header/app-header';

import { LibraryAddCard, LibraryCard } from './library-card';
import { ChevronDownGlyph14, CompactCheckbox, SearchGlyph14 } from './library-controls';
import { LibraryDeleteModal } from './library-delete-modal';
import { LibraryDownloadModal } from './library-download-modal';
import { applyLibraryDeleteResults, isLibraryDeleteEnabled } from '@/lib/library/delete';
import { libraryDownloadTarget } from '@/lib/library/download';
import { LibraryPagination } from './library-pagination';

// ─────────────────────────────────────────────────────────────────
// M1 보관함 (Figma 719:7428, 기준 frame 1920×1080 — 2026-11 최신본)
//
//   공통 헤더(1806:32280)    0/0/1920/72 — AppHeader work 변형. 화면명은 「현재 브랜드 이름 / 보관함」(/archive?brandId=, 최신 Figma
//                           2026-12-01 — 다운로드 창 2064:59958 에서도 같다)이고, 브랜드 맥락이 없으면(/archive) 「보관함」이다. 브랜드 보관함 목록은 GET /library?brandId= 로 받는다.
//   필터1 (1069:11738)       x120 y96, 높이 39, 좌(검색 404·국가 124·정렬 124, gap 16) ↔ 우(gap 12)
//   카드 grid (1843:30258)   x120 y147, 4열, column gap 27, row gap 40(행 y 0·304·608), 카드 400×264
//   이전 Figma 의 큰 제목·설명(753:6374)과 좌측 back 버튼은 최신본에 없어 그리지 않는다. 화면 제목(h1)은 보조기기·모달 포커스 복귀용으로만 남긴다.
//
// 1920 고정 캔버스를 그대로 복사하지 않는다. content는 좌측 120px에서 시작하고 폭은
// "viewport − 좌우 여백(120 + 119)"을 따르되 최대 1681px이다 — 1920에서 정확히 1681(카드 400×4 +
// gap 27×3)이 되고, 그보다 좁은 화면에서는 4열이 함께 줄어 가로로 넘치지 않는다.
//
// 데이터: GET /library → toLibraryCardViewModels(adapter) → 검색·국가 필터·최신순
// (lib/library/view.ts) → 카드. 국가·언어 표시 이름은 GET /master/countries·languages.
//
// 하단 pagination(832:6472): GET /library에 page 계약이 없어 받은 목록을 FE에서 나눈다. 한 페이지는 결과
// "이미지 추가 생성" 카드(매 페이지 첫 칸) + 결과 카드 LIBRARY_PAGE_SIZE(7)장이다. 페이지 수는 현재
// 검색·필터 결과 수로 계산하고, 2페이지 이상일 때만 pagination을 렌더한다(0건·1페이지는 숨김).
// 페이지는 세로 flex라 내용이 짧으면 pagination이 화면 하단(아래 여백 60)에, 길면 내용 아래에 온다.
// pagination이 없을 때도 아래 여백 60은 main이 유지한다.
//
// 계약이 없어 실서버에서 켜지 않은 것: 삭제(DELETE /library/{jobId} 12월 미확정 — Mock 스위치로만 · Figma 2085:41396), 여러 작업 묶음 다운로드(bulk API 없음 —
// 작업 하나는 F-LST-06 으로 연결),
// 다른 버전 만들기(POST /jobs/{jobId}/versions 12월 미확정 — 최신 카드에 버튼 자리도 없다), 미완료 카드(status/currentStep 없음).
//
// 2차 정책(PM 확정): 로그인 후 기존·신규 계정 모두 M1 로 오고, 다음 기능으로 진입하는 활성 액션은
// "이미지 추가 생성 카드 → N1(/jobs/new?brandId=)" 하나다. brandId 는 GET /brands 로 정하고, 브랜드가 없으면
// 브랜드 등록(/brand?mode=create&next=n1)을 거쳐 등록 응답 id 로 N1 에 간다(resolveNewJobEntry). 검색·필터·선택·pagination 은 화면 안 조작이라 범위 밖이고,
// 다운로드 모달(파일 다운로드는 비활성)은 기존 검증 범위로 유지한다. 신규 계정의 빈 보관함은 추가 생성 카드만
// 보이는 기존 상태를 쓰며, FE 가 브랜드를 자동으로 만들거나 N1 으로 강제 이동시키지 않는다(등록은 사용자가 누른다).
// ─────────────────────────────────────────────────────────────────

/** Figma 정렬 dropdown에 있는 항목은 "최신순" 하나뿐이다 — 다른 정렬을 임의로 추가하지 않는다. */
const SORT_NEWEST = 'newest';

export default function LibraryView() {
  // 「이미지 추가 생성」의 brandId — GET /brands 로만 정한다(0개 등록 · 1개 N1 · 2개 이상 고르지 않음)
  const brandsQuery = useBrandsQuery(true);
  // 브랜드 맥락(F-ACC-02) — 주소 ?brandId= 에만 둔다(새로고침 유지 · 탭마다 독립).
  const searchParams = useSearchParams();
  const contextBrandId = parseArchiveBrandId(searchParams.get('brandId'));
  const contextBrandIdRef = useRef(contextBrandId);
  useEffect(() => {
    contextBrandIdRef.current = contextBrandId;
  }, [contextBrandId]);
  const contextBrand = useMemo(
    () => (contextBrandId != null && brandsQuery.data ? (toM0Brands(brandsQuery.data).find((b) => b.id === contextBrandId) ?? null) : null),
    [contextBrandId, brandsQuery.data],
  );
  // 보관함 범위 — 'all'(브랜드 맥락 없음 · 전체 보관함) / 'brand'(그 브랜드의 보관함) / 'brand-missing'(내 브랜드 목록에 없는 id)
  // 브랜드 보관함은 GET /library?brandId=(서버 8cf2529)로 받는다 — 전체와 query key 가 달라 서로의 캐시가 섞이지 않는다.
  // brandName 문자열이나 FE 필터로 거르지 않는다. 다른 브랜드 카드가 섞인 응답(조건을 모르는 이전 서버)은 실패로 다룬다(assertLibraryBrandScope).
  const libraryQuery = useLibraryQuery(contextBrandId == null || contextBrand != null, contextBrandId);
  // 브랜드 목록 캐시에는 있어도 서버가 404(brand_not_found)면 찾을 수 없는 브랜드다
  const brandNotFound = libraryQuery.error instanceof ApiRequestError && libraryQuery.error.status === 404;
  const scope: 'all' | 'brand' | 'brand-missing' | 'checking' =
    contextBrandId == null
      ? 'all'
      : contextBrand
        ? brandNotFound
          ? 'brand-missing'
          : 'brand'
        : // 방금 등록한 브랜드는 목록을 다시 받는 동안 아직 없을 수 있다 — 받는 중에는 없는 브랜드로 단정하지 않는다
          brandsQuery.isSuccess && !brandsQuery.isFetching
          ? 'brand-missing'
          : 'checking';
  const newJobEntry = brandsQuery.isError
    ? 'error'
    : brandsQuery.data
      ? scope === 'brand' && contextBrand
        ? ({ kind: 'n1', href: `/jobs/new?brandId=${contextBrand.id}` } as const)
        : resolveNewJobEntry(brandsQuery.data)
      : 'loading';
  const countriesQuery = useMasterCountriesQuery();

  const [query, setQuery] = useState('');
  const [country, setCountry] = useState('');
  const [selected, setSelected] = useState<Set<number>>(() => new Set());

  // 없는 브랜드 · 확인 중에는 카드를 만들지 않는다. 다시 받기에 실패하면 이전 목록을 선택 · 다운로드 · 삭제 대상으로 남기지 않는다(화면도 오류다)
  const cards = useMemo(
    () => ((scope === 'all' || scope === 'brand') && !libraryQuery.isError ? toLibraryCardViewModels(libraryQuery.data ?? []) : []),
    [scope, libraryQuery.data, libraryQuery.isError],
  );
  const visibleCards = useMemo(
    () => sortLibraryCardsByNewest(filterLibraryCards(cards, { query, country })),
    [cards, query, country],
  );
  const visibleIds = useMemo(() => visibleCards.map((card) => card.jobId), [visibleCards]);

  // 검색·필터로 결과가 줄어 현재 페이지가 사라지면 존재하는 마지막 페이지를 보여준다(렌더 시 파생 —
  // 별도 effect 없이 다음 이동도 이 값에서 시작한다).
  const [page, setPage] = useState(1);
  const totalPages = getTotalPages(visibleCards.length);
  const currentPage = clampPage(page, totalPages);
  const pageCards = useMemo(() => getPageItems(visibleCards, currentPage), [visibleCards, currentPage]);

  const countryNames = useMemo(() => toNameMap(countriesQuery.data), [countriesQuery.data]);
  const countryCodes = useMemo(() => getCountryFilterCodes(cards), [cards]);

  // 확정 정책: 전체선택의 대상은 현재 검색·필터 결과(visibleCards 전체)다. pagination이 있어도
  // 현재 페이지(pageCards)만이 아니라 조건에 맞는 카드 목록 전체를 기준으로 한다.
  // 전체해제도 같은 대상에만 적용한다 — 검색·필터에 가려진 카드의 선택은 전체선택·전체해제 어느 쪽에서도
  // 바뀌지 않고, 검색·필터를 바꿔도 선택 Set은 비우지 않는다. 선택 개수·전체선택 상태·다운로드 활성(=다운로드
  // 대상)은 모두 현재 결과 안의 선택만 센다 — 가려진 선택은 조건을 풀면 다시 개수에 잡힌다.
  const allSelected = isAllSelected(selected, visibleIds);
  const selectedCount = countSelected(selected, visibleIds);
  const hasVisibleSelection = selectedCount > 0;
  // 검색·필터에 가려진 선택은 개수·다운로드 대상에 넣지 않되, 남아 있다는 사실은 보조 문구로 알린다.
  const allIds = useMemo(() => cards.map((card) => card.jobId), [cards]);
  const hiddenSelectedCount = countHiddenSelected(selected, allIds, visibleIds);
  const selectionSummary = getSelectionSummary(selectedCount, hiddenSelectedCount);
  // 보관함 자체가 빈 상태(카드 0건)와 검색·필터 결과 0건을 구분한다.
  const isFilteredEmpty = cards.length > 0 && visibleCards.length === 0;

  // 다운로드 모달 — 선택이 1건 이상이면 상단 다운로드로 연다. 닫아도 카드 선택은 유지한다.
  // 포커스 복귀는 모달이 배경 inert를 푼 뒤(unmount) 직접 한다 — 다운로드 버튼이 없거나 비활성이면 제목으로.
  const [downloadOpen, setDownloadOpen] = useState(false);
  const downloadButtonRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const closeDownload = useCallback(() => setDownloadOpen(false), []);
  const downloadTarget = libraryDownloadTarget(visibleIds.filter((id) => selected.has(id)));

  // 결과물 카드 삭제(F-LST-04 · lib/library/delete.ts) — 서버 계약 전이라 실서버는 꺼져 있다(Mock 스위치로만 켠다).
  // 지울 대상 = 현재 검색 · 필터 결과 안의 선택. 성공한 카드만 선택에서 빼고 목록은 서버 재조회로 바뀐다. 실패한 카드는 선택된 채 창에 남는다.
  const [deleteEnabled] = useState(isLibraryDeleteEnabled);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteFailedCount, setDeleteFailedCount] = useState(0);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const deleteMutation = useLibraryDeleteMutation();
  const deletePendingRef = useRef(false);
  const closeDelete = useCallback(() => {
    if (deletePendingRef.current) return; // 요청 중에는 닫지 않는다(Escape 포함)
    setDeleteOpen(false);
    setDeleteFailedCount(0);
  }, []);
  // 브랜드 맥락이 바뀌면(뒤로 가기 등 — 같은 화면이 그대로 남는다) 열린 다운로드 · 삭제 창을 닫는다. 진행 중인 다운로드는 창이 사라져 결과를 쓰지 않고,
  // 이미 보낸 삭제는 FE 가 취소할 수 없어 서버에서 끝나며(목록은 재조회로 정해진다) 이전 맥락의 결과로 이 화면의 선택을 바꾸지 않는다(scopeAtStart)
  const [brandAtRender, setBrandAtRender] = useState(contextBrandId);
  if (brandAtRender !== contextBrandId) {
    setBrandAtRender(contextBrandId);
    // 다른 보관함의 검색 · 필터 · 페이지 · 선택을 이어받지 않는다(국가 선택지도 목록마다 다르다)
    setQuery('');
    setCountry('');
    setPage(1);
    setSelected(new Set());
    setDownloadOpen(false);
    setDeleteOpen(false);
    setDeleteFailedCount(0);
  }

  const confirmDelete = () => {
    const targets = visibleIds.filter((id) => selected.has(id));
    if (targets.length === 0 || deletePendingRef.current) return;
    deletePendingRef.current = true;
    // 요청 사이 브랜드 맥락이 바뀌면(다른 보관함으로 이동) 이전 결과로 이 화면의 선택을 바꾸지 않는다
    const scopeAtStart = contextBrandId;
    deleteMutation.mutate(targets, {
      onSuccess: (results) => {
        if (scopeAtStart !== contextBrandIdRef.current) return;
        const failed = results.filter((r) => !r.ok).length;
        setSelected((prev) => applyLibraryDeleteResults(prev, results).selection);
        setDeleteFailedCount(failed);
        if (failed === 0) setDeleteOpen(false);
      },
      onSettled: () => {
        deletePendingRef.current = false;
      },
    });
  };

  return (
    <div className="relative flex min-h-screen flex-col bg-white">
      {/* 로그아웃(정식·로컬 인증 시험용 임시)은 공통 헤더의 같은 자리에 있다 — 두 버튼은 노출 조건이 겹치지 않는다 */}
      {/* Figma 1806:32280 화면명 = 「현재 브랜드 / 보관함」(F-ACC-02 「현재 브랜드 컨텍스트(상단 표시)」). 맥락이 없으면 「보관함」 */}
      {/* [브랜드 정보](03_화면정의서 M1) → 그 브랜드의 M2. 브랜드 맥락이 있을 때만 둔다(목록 차단과 무관하게 브랜드 정보는 열 수 있다) */}
      <AppHeader
        variant="work"
        title={contextBrand ? `${getBrandDisplayName(contextBrand)} / 보관함` : '보관함'}
        scope="M1"
        titleAction={
          contextBrand
            ? { href: `/brand?brandId=${contextBrand.id}`, label: '브랜드 정보', testId: 'library-brand-info', ariaLabel: `${getBrandDisplayName(contextBrand)} 브랜드 정보` }
            : undefined
        }
      />

      <main className="flex flex-1 flex-col pb-[60px]">
        <div className="ml-[120px] w-[calc(100%-239px)] max-w-[1681px] pt-6">
          {/* 화면 제목 — 최신 Figma 에는 큰 제목이 없어 시각적으로 숨긴다. tabIndex -1: 모달 포커스 복귀의 대체 위치(Tab 순서에는 들어가지 않는다). */}
          <h1 ref={titleRef} tabIndex={-1} className="sr-only">
            보관함
          </h1>

          {/* 필터1 — 좌측 control group과 우측 action group을 양끝 정렬(justify-between).
              좁은 화면에서는 검색 폭만 줄어든다(Select/Dropdown 최소 폭 가이드 160).
              Select / Dropdown(28:142)은 border 1 + px 14라 우측 glyph(Search·Chevron Down 14)의 오른쪽 끝이
              테두리 바깥에서 15px이다 — label 기준 absolute right-[15px]. */}
          <div className="flex items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-4">
              <label className="relative flex w-[404px] min-w-[160px] shrink items-center">
                <span className="sr-only">상품명 검색</span>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="검색 하기"
                  data-testid="library-search"
                  className="w-full rounded-[6px] border border-[#eaeaea] bg-white py-[10px] pr-[38px] pl-[14px] text-[14px] leading-[17px] tracking-[-0.14px] text-[#707070] placeholder:text-[#707070] outline-none focus:border-[#ff6a38] [&::-webkit-search-cancel-button]:hidden"
                />
                <span className="pointer-events-none absolute top-1/2 right-[15px] -translate-y-1/2">
                  <SearchGlyph14 />
                </span>
              </label>

              <label className="relative flex w-[124px] shrink-0 items-center">
                <span className="sr-only">국가 필터</span>
                <select
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  data-testid="library-country-filter"
                  className="w-full appearance-none rounded-[6px] border border-[#eaeaea] bg-white py-[10px] pr-[38px] pl-[14px] text-[14px] leading-[17px] tracking-[-0.14px] text-[#707070] outline-none focus:border-[#ff6a38]"
                >
                  <option value="">국가</option>
                  {countryCodes.map((code) => (
                    <option key={code} value={code}>
                      {getCodeLabel(code, countryNames)}
                    </option>
                  ))}
                </select>
                <span className="pointer-events-none absolute top-1/2 right-[15px] -translate-y-1/2">
                  <ChevronDownGlyph14 />
                </span>
              </label>

              <label className="relative flex w-[124px] shrink-0 items-center">
                <span className="sr-only">정렬</span>
                <select
                  value={SORT_NEWEST}
                  onChange={() => {}}
                  data-testid="library-sort"
                  className="w-full appearance-none rounded-[6px] border border-[#eaeaea] bg-white py-[10px] pr-[38px] pl-[14px] text-[14px] leading-[17px] tracking-[-0.14px] text-[#707070] outline-none focus:border-[#ff6a38]"
                >
                  <option value={SORT_NEWEST}>최신순</option>
                </select>
                <span className="pointer-events-none absolute top-1/2 right-[15px] -translate-y-1/2">
                  <ChevronDownGlyph14 />
                </span>
              </label>
            </div>

            <div className="flex shrink-0 items-center gap-3">
              {/* 선택 개수(F-LST-03 ②) — Figma 필터1에 자리가 없어 전체선택 왼쪽에 같은 Caption
                  (12 Light −0.48)의 보조색 #707070으로 최소 보완했다. 선택이 하나도 없으면 문구를 비운다. 우측
                  group은 오른쪽 끝 정렬이라 문구가 생겨도 전체선택·다운로드·삭제 위치는 움직이지 않는다.
                  검색·필터에 가려진 선택은 "다른 조건에서 N개 선택됨"을 덧붙인다(현재 결과 선택이 있으면 " · "로
                  이어 쓴다). 보조 문구도 text/secondary #707070(흰 배경 4.95:1)을 쓴다 — text/territory #999는
                  2.85:1로 일반 텍스트 AA(4.5:1)에 못 미친다. 위계는 굵기로 둔다 — 현재 결과 선택 수는
                  Label/LM_pt_rg_12(12 Regular −0.24), 다른 조건 문구와 구분점은 Body/Caption_pt_lt_12(12 Light −0.48). */}
              <span
                role="status"
                data-testid="library-selected-count"
                className="text-[12px] leading-[normal] font-light tracking-[-0.48px] whitespace-nowrap text-[#707070]"
              >
                {selectionSummary && (
                  <>
                    {selectionSummary.visible && (
                      <span data-testid="library-selected-count-visible" className="font-normal tracking-[-0.24px]">
                        {selectionSummary.visible}
                      </span>
                    )}
                    {selectionSummary.visible && selectionSummary.hidden && <span> · </span>}
                    {selectionSummary.hidden && (
                      <span data-testid="library-selected-count-hidden">
                        {selectionSummary.hidden}
                      </span>
                    )}
                  </>
                )}
              </span>
              {/* 검색·필터 결과 0건이면 전체선택 대상이 없어 Disabled(Checkbox 28:74 — box #F5F5F5·border #EAEAEA,
                  label text/territory #999). native disabled라 클릭·키보드로 바뀌지 않고, 결과 밖 선택 Set은 그대로다. */}
              <div className="flex items-center gap-2">
                <CompactCheckbox
                  id="library-select-all"
                  checked={allSelected}
                  disabled={visibleIds.length === 0}
                  onChange={() => setSelected((prev) => toggleSelectAll(prev, visibleIds))}
                  testId="library-select-all"
                />
                <label
                  htmlFor="library-select-all"
                  data-testid="library-select-all-label"
                  className={`text-[12px] leading-[normal] font-light tracking-[-0.48px] whitespace-nowrap ${
                    visibleIds.length === 0 ? 'cursor-not-allowed text-[#999]' : 'cursor-pointer text-[#171717]'
                  }`}
                >
                  전체선택
                </label>
              </div>
              {/* Button Tertiary/SM(57:1605): px 12 + label container px 8(좌우 합 20), 12 Regular −0.24 →
                  81×30. Button Danger/XS(57:1704): border #E5484D(inside), px 10 + label px 2,
                  12 Regular −0.24 → 45×24. 다운로드(F-LST-06)는 선택이 있으면 모달을 연다(작업 하나만 내려받는다).
                  삭제(F-LST-04): 서버 계약 확정 전에는 비활성(lib/library/delete.ts). */}
              <button
                ref={downloadButtonRef}
                type="button"
                disabled={!hasVisibleSelection}
                onClick={() => setDownloadOpen(true)}
                aria-haspopup="dialog"
                data-testid="library-download"
                className="flex items-center justify-center rounded-[4px] bg-white px-5 py-2 text-[12px] leading-[normal] tracking-[-0.24px] whitespace-nowrap text-[#171717] disabled:cursor-not-allowed disabled:opacity-40"
              >
                다운로드
              </button>
              <button
                ref={deleteButtonRef}
                type="button"
                disabled={!deleteEnabled || !hasVisibleSelection || deleteMutation.isPending}
                onClick={() => setDeleteOpen(true)}
                aria-haspopup="dialog"
                data-testid="library-delete"
                className="flex items-center justify-center rounded-[4px] border border-[#e5484d] bg-white px-[11px] py-1 text-[12px] leading-[normal] tracking-[-0.24px] whitespace-nowrap text-[#e5484d] disabled:cursor-not-allowed disabled:opacity-40"
              >
                삭제
              </button>
            </div>
          </div>

          {scope === 'brand-missing' || (scope === 'checking' && !brandsQuery.isError) ? (
            // 브랜드 확인 중 · 없는 브랜드(Figma 미정 fallback · 검색 결과 0건과 같은 문구 스타일). 전체 목록을 대신 보여 주지 않는다.
            <div data-testid="library-grid" data-scope={scope} className="mt-3 grid grid-cols-4 gap-x-[27px] gap-y-10">
              {/* 없는 브랜드면 새 작업을 어느 브랜드로 시작할지 모른다 — 추가 생성 카드를 두지 않는다 */}
              {scope !== 'brand-missing' && <LibraryAddCard entry={scope === 'checking' ? 'loading' : newJobEntry} />}
              <div
                role="status"
                data-testid="library-brand-scope-unavailable"
                className={`${scope === 'brand-missing' ? 'col-span-4' : 'col-span-3'} flex h-[264px] flex-col items-center justify-center gap-2 text-center leading-[normal]`}
              >
                {scope === 'brand-missing' ? (
                  <>
                    <p className="text-[16px] font-medium tracking-[-0.48px] text-[#171717]">브랜드를 찾을 수 없습니다.</p>
                    <Link href={BRAND_SELECT_PATH} className="text-[12px] tracking-[-0.12px] text-[#707070] underline underline-offset-2">
                      브랜드 관리에서 브랜드를 선택해 주세요.
                    </Link>
                  </>
                ) : null}
              </div>
            </div>
          ) : scope === 'checking' || libraryQuery.isError ? (
            // Figma 미정 fallback — 오류 상태 디자인이 없고 공용 error 컴포넌트도 없다. 실패를 빈
            // 보관함처럼 보이지 않게, 다른 화면(N3·N5·N6)과 같은 text-red-500 한 줄 문구만 둔다.
            <p role="alert" className="mt-3 text-[12px] text-red-500">
              보관함을 불러오지 못했습니다.
            </p>
          ) : scope === 'brand' && libraryQuery.isPending ? (
            // 조회 중 — 저장 작업이 없는 브랜드(추가 생성 카드만)와 구분한다(Figma 미정 fallback)
            <p role="status" data-testid="library-loading" className="mt-3 text-[12px] text-[#707070]">
              보관함을 불러오는 중입니다.
            </p>
          ) : (
            libraryQuery.isSuccess &&
            (isFilteredEmpty ? (
              // 검색·필터 결과 0건 — Figma 미정 fallback. 공용 Empty State 컴포넌트가 없어 추가 생성 카드의
              // 제목(16 Medium)·보조(12 Regular) 문구 스타일을 그대로 쓰고, 카드 한 줄 높이(264)를 차지해
              // 하단 pagination 위치가 크게 흔들리지 않게 한다. "+" 카드는 이 상태에서 보이지 않는다.
              <div
                role="status"
                data-testid="library-filtered-empty"
                className="mt-3 flex h-[264px] flex-col items-center justify-center gap-2 leading-[normal]"
              >
                <p className="text-[16px] font-medium tracking-[-0.48px] text-[#171717]">검색 결과가 없습니다.</p>
                <p className="text-[12px] tracking-[-0.12px] text-[#707070]">검색어나 필터 조건을 변경해 보세요.</p>
              </div>
            ) : (
              <div data-testid="library-grid" data-scope={scope} className="mt-3 grid grid-cols-4 gap-x-[27px] gap-y-10">
                {/* 최신 Figma(1833:54561)는 추가 생성 카드가 매 페이지 첫 칸이다 */}
                <LibraryAddCard entry={newJobEntry} />
                {pageCards.map((card) => (
                  <LibraryCard
                    key={card.jobId}
                    card={card}
                    selected={selected.has(card.jobId)}
                    onToggleSelect={() => setSelected((prev) => toggleSelection(prev, card.jobId))}
                  />
                ))}
              </div>
            ))
          )}
        </div>

        {/* Figma: frame 하단에서 60px 위, 가로 중앙(1920에서 x838 y992). */}
        {(scope === 'all' || scope === 'brand') && libraryQuery.isSuccess && totalPages > 1 && (
          <div className="mt-auto flex justify-center pt-10">
            <LibraryPagination currentPage={currentPage} totalPages={totalPages} onPageChange={setPage} />
          </div>
        )}

      </main>

      {deleteOpen && (
        <LibraryDeleteModal
          count={selectedCount}
          pending={deleteMutation.isPending}
          failedCount={deleteFailedCount}
          onCancel={closeDelete}
          onConfirm={confirmDelete}
          returnFocusRef={deleteButtonRef}
          fallbackFocusRef={titleRef}
        />
      )}
      {downloadOpen && (
        <LibraryDownloadModal
          // 대상 작업이 바뀌면 창을 새로 만든다 — 이전 작업의 진행 중 요청 결과(다운로드 시작 · 오류 안내)가 새 대상에 남지 않게(언마운트하면 mutate 콜백이 돌지 않는다)
          key={downloadTarget.kind === 'single' ? `job-${downloadTarget.jobId}` : downloadTarget.kind}
          target={downloadTarget}
          onClose={closeDownload}
          returnFocusRef={downloadButtonRef}
          fallbackFocusRef={titleRef}
        />
      )}
    </div>
  );
}
