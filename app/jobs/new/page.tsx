'use client';

import { Fragment, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';

import {
  useCreateJobMutation,
  useAnalyzeJobMutation,
  useMasterCategoriesQuery,
  useMasterChannelSpecsQuery,
  useMasterSalesSitesQuery,
  usePatchJobMutation,
  useJobCancellationRecheck,
  useN1RestoreQueries,
} from '@/lib/queries/pixlate';
import { ApiRequestError, isJobNotFoundError } from '@/lib/api/pixlate';
import { isCancelledJob } from '@/lib/api/job-status';
import type { ApiJobPatch, ApiRegulatoryClass } from '@/lib/api/job-schema';
import { isApiMockingEnabled } from '@/lib/api/session';
import { hasBodyFieldError, parseApiFieldErrors } from '@/lib/api/field-errors';
import { resolveAplusChannel } from '@/lib/aplus/channel';
import { isAplusLiveEnabled } from '@/lib/aplus/live-release';
import { ARCHIVE_PATH } from '@/lib/routes';
import { REGULATORY_CLASS_LABELS } from '@/lib/job/regulatory-class-labels';
import { MOCK_BRAND_ID } from '@/lib/mock-api/fixtures';
import { RegulatoryClassDropdown, type RegulatoryClassOption } from './_components/regulatory-class-dropdown';
import { SalesSiteConfirmDialog } from './_components/sales-site-confirm-dialog';
import { SizeSelection } from './_components/size-selection';
import { SourceImageUploadStatus } from './_components/source-image-upload-status';
import {
  buildCategoryTree,
  filterCategoryTree,
  findCategoryPath,
  firstBranchPath,
  formatCategoryPath,
  isCategoryLeaf,
  type CategoryNode,
} from './_lib/category-tree';
import { isImeComposingKeyEvent } from './_lib/ime';
import { N1_SIZE_CHANGE_BLOCK_LINES, getN1SubmitBlockMessages, isN1Ready, isSizeChangeBlocked, resolveN1BrandId } from './_lib/n1-readiness';
import { buildRestoredN1, parseRestoreJobId, type RestoredN1 } from './_lib/n1-restore';
import {
  SALES_SITE_OPTIONS,
  buildSalesSiteCreateFields,
  buildSalesSiteUpdateFields,
  isSalesSiteFieldError,
  needsSalesSiteConfirm,
  parseSalesSite,
  readJobSalesSite,
  restoreSalesSite,
  salesSiteNoteOf,
  salesSiteSelectOptions,
  toSalesSiteListState,
  type JobSalesSiteRead,
  type SalesSiteListState,
} from './_lib/sales-site';
import {
  type JobOtcMonographRead,
  OTC_MONOGRAPH_OPTIONS,
  buildOtcMonographPatchFields,
  isOtcMonographFieldError,
  readJobOtcMonograph,
  requiresOtcType,
  restoreOtcMonograph,
} from './_lib/otc-monograph';
import { isOtcMonographServerEnabled } from './_lib/otc-monograph-release';
import { isSalesSiteServerEnabled } from './_lib/sales-site-release';
import { INITIAL_SIZE_SELECTION, resolveSizeChangeChannel, sizeSelectionReducer } from './_lib/size-selection';
import { useSourceImageUploads } from './_lib/use-source-image-uploads';
import { JobHeader } from '../_components/job-header';
import { useJobExitGuard } from '../_components/job-exit-guard';
import { S0Rail } from '../_components/s0-rail';
import { TooltipArrow } from '@/app/_components/tooltip-arrow';

// ─────────────────────────────────────────────────────────────────
// UI용 임시 상수 — 실제 백엔드 연결 시 API 데이터로 교체할 것
// ─────────────────────────────────────────────────────────────────

// TODO: 백엔드 국가 목록 API 연결 시 교체
const COUNTRY_OPTIONS = [
  { value: 'US', label: '미국 (US)' },
  { value: 'JP', label: '일본 (JP)' },
  { value: 'CN', label: '중국 (CN)' },
  { value: 'DE', label: '독일 (DE)' },
  { value: 'FR', label: '프랑스 (FR)' },
];

// TODO: 백엔드 언어 목록 API 연결 시 교체
const LANGUAGE_OPTIONS = [
  { value: 'en', label: '영어' },
  { value: 'ja', label: '일본어' },
  { value: 'zh', label: '중국어 간체' },
  { value: 'de', label: '독일어' },
  { value: 'fr', label: '프랑스어' },
];

/**
 * 국가 → 기본 언어. 국가를 고르면 언어 select의 초기값으로 바로 넣는다(PM 확정, Figma 525:3023).
 * 언어 선택을 제한하는 규칙이 아니다 — 국가와 언어는 독립 축이라 사용자가 select에서 다른 언어로 바꿀 수 있다.
 * 국가를 다시 바꾸면 새 국가의 기본 언어로 다시 맞추고, 국가를 비우면 언어도 비운다.
 */
const COUNTRY_DEFAULT_LANGUAGE: Partial<Record<string, string>> = {
  US: 'en',
  JP: 'ja',
  CN: 'zh',
  DE: 'de',
  FR: 'fr',
};

// 규제 분류 — 미국 MVP 4종. 값은 OpenAPI RegulatoryClass enum 그대로 보내고, 라벨은 Figma(525:3023
// dropdown open 1502:21358) 표기다. 화면 문자열을 API 값으로 보내지 않는다.
// TODO: GET /master/regulatory-classes?country= 연결 시 교체
const REGULATORY_CLASS_OPTIONS: RegulatoryClassOption[] = (['cosmetic', 'otc', 'combination', 'unknown'] as const).map((value) => ({
  value,
  label: REGULATORY_CLASS_LABELS[value],
}));

/**
 * 선택값별 검사 기준 안내 (helper text). PRD F-LNG-03 의 복합 한계 고지는 ★초안이라 화면 문구는 Figma
 * (1170:7877 Field / 규제 분류) 를 따른다. PRD 는 이 고지를 복합에만 두고 OTC 의약품·화장품·잘 모름에는 두지 않는다.
 */
const REGULATORY_CLASS_HELPER: Partial<Record<ApiRegulatoryClass, string[]>> = {
  combination: [
    '선택한 OTC 종류의 기준과 화장품 규칙을 함께 적용해 검사합니다.',
    '성분·함량·시험 요건의 실제 충족 여부는 확인하지 않습니다.',
  ],
};

/** PRD v3.5.10 F-ACC-04 동의 체크 문구 — 고지를 겸하므로 고지 문장을 따로 두지 않는다. 줄바꿈 위치는 Figma(1170:6002) */
const RESPONSIBILITY_CONSENT_LINES = [
  '결과물에 쓰는 인증·시험 결과, 광고 문구, 인증 로고의 사용 권한과 그 책임이 사용자에게 있으며,',
  '규제·현지 검사 결과는 참고용 권고이며, 올린 이미지와 문구가 외부 AI 서비스로 전송됨을 확인했습니다.',
];

// ─────────────────────────────────────────────────────────────────
// 공용 아이콘 — Figma glyph는 7일 만료 원격 asset이라 커밋 코드에 하드링크하지
// 않는다(N5 X 아이콘과 같은 방식). 최소한의 inline SVG만 쓴다.
// ─────────────────────────────────────────────────────────────────

function ChevronDownIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path d="M3.5 5.5L7 9L10.5 5.5" stroke="#707070" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <circle cx="6" cy="6" r="4.5" stroke="#707070" strokeWidth="1.3" />
      <path d="M12 12L9.5 9.5" stroke="#707070" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function PlusIcon({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 4V20M4 12H20" stroke="#171717" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

// Figma(929:7386 "Icon Button" Circle/XXS/Secondary) 실측: Glyph는 12px
// 아이콘 박스 안에서 inset-1/4(사방 25%=3px)만큼 들여 그려진다 — 즉 실제
// 선은 12px 전체가 아니라 가운데 6×6 영역(3~9) 안에만 있다. 색상도 이
// 노드에 등록된 3색(#fff bg / #eaeaea border / #707070) 중 유일하게 남는
// text/secondary #707070이다(검정 #171717이 아니다).
function CloseIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M3 3L9 9M9 3L3 9" stroke="#707070" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

// Figma Card/Action/Check 16(53:1166) — Glyph 박스 inset 30%/22.5% 안의 체크
function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.6 8.2L6.6 11.1L12.4 4.9" stroke="#ff6a38" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path d="M5.5 3.5L9 7L5.5 10.5" stroke="#999" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * POST /jobs Idempotency-Key. OpenAPI상 권장(optional) 헤더라 만들 수 없으면 키 없이 생성한다.
 * crypto.randomUUID는 secure context(HTTPS·localhost)에서만 존재한다 — 일반 HTTP 호스트·LAN IP에서는
 * undefined라 그대로 호출하면 작업 생성 자체가 막힌다.
 */
function createIdempotencyKey(): string | null {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : null;
}

// ─────────────────────────────────────────────────────────────────
// 필드 레이블 — Figma 기준(필수: text-[#171717] + orange *, 선택: text-[#707070])
// ─────────────────────────────────────────────────────────────────

function FieldLabel({ children, required }: { children: React.ReactNode; required?: boolean }) {
  return (
    <p className={`text-[16px] leading-[normal] tracking-[-0.03em] ${required ? 'text-[#171717]' : 'text-[#707070]'}`}>
      {children}
      {required && <span className="ml-1 text-[#ff6a38]">*</span>}
    </p>
  );
}

// 필수값 오류 — Figma에 입력 오류 상태가 없어 프로젝트의 오류 문구 패턴(text-red-500 12px 한 줄)을 쓴다.
// 문구로 알리므로 색만으로 상태를 전달하지 않는다. 해당 필드를 한 번 건드린 뒤에만 보인다.
function FieldError({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className="text-[12px] tracking-[-0.01em] text-red-500">
      {children}
    </p>
  );
}

// ─────────────────────────────────────────────────────────────────
// 카테고리 선택 모달 (Figma 1094:10968 「Category Input / Specimen」 1192×468)
//
// 외곽 크기는 데이터 개수와 무관하게 고정이고, 넘치는 목록은 단 안에서만 스크롤한다.
// 목록은 GET /master/categories 트리다. [선택하기]는 전체 트리를, 검색은 검색어에 맞는 leaf와
// 상위만 남긴 트리(filterCategoryTree)를 같은 창에 보여 준다. leaf(하위 없음 — isCategoryLeaf)를
// 골라야만 [확인]이 열린다. leaf를 눌러도 창 안의 선택만 바뀌고, [확인]을 눌러야 N1 값이 바뀐다.
// X·바깥 클릭·Esc는 선택 전 값을 그대로 둔다. backdrop은 화면을 어둡게 가리지 않는(Figma에 없음)
// 투명 캐처다. 불러오는 중·실패는 Figma에 없어 프로젝트 공통 한 줄 문구로 보완했다
// (실패는 서버 재시도 여부와 무관하게 같은 GET을 다시 부르는 [다시 시도]만 둔다).
// ─────────────────────────────────────────────────────────────────

const CATEGORY_SCROLLING_RESET_MS = 800;

function CategoryColumn({
  heading,
  items,
  selectedId,
  onSelect,
  showChevron,
}: {
  heading: string;
  items: CategoryNode[];
  selectedId: number | null;
  onSelect: (node: CategoryNode) => void;
  showChevron: boolean;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const scrollingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 창을 다시 열었을 때 고른 항목이 목록 아래쪽이면 보이는 위치로 옮긴다
  useEffect(() => {
    scrollerRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
    return () => {
      if (scrollingTimerRef.current) clearTimeout(scrollingTimerRef.current);
    };
  }, []);

  // 실제 스크롤 중에도 스크롤바가 보이게 한다(표시는 globals.css .n1-category-scroll)
  const handleScroll = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.setAttribute('data-scrolling', 'true');
    if (scrollingTimerRef.current) clearTimeout(scrollingTimerRef.current);
    scrollingTimerRef.current = setTimeout(() => scroller.removeAttribute('data-scrolling'), CATEGORY_SCROLLING_RESET_MS);
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col items-start" data-testid={`n1-category-column-${heading}`}>
      <div className="flex w-full shrink-0 items-center px-4 py-2">
        <p className="text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#999]">{heading}</p>
      </div>
      <div
        ref={scrollerRef}
        onScroll={handleScroll}
        data-testid={`n1-category-scroller-${heading}`}
        className="pix-hover-scroll min-h-0 w-full flex-1"
      >
        {items.map((item) => {
          const isSelected = item.id === selectedId;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item)}
              aria-pressed={isSelected}
              className={`flex w-full items-center justify-between gap-2 px-4 py-[18px] text-left text-[14px] leading-[normal] tracking-[-0.01em] transition-colors ${
                isSelected ? 'bg-[#f5f5f5] text-[#ff6a38]' : 'text-[#707070] hover:bg-gray-50'
              }`}
            >
              <span title={item.name} className="min-w-0 truncate">
                {item.name}
              </span>
              {showChevron && !isCategoryLeaf(item) && (
                <span className="shrink-0">
                  <ChevronRightIcon />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const CATEGORY_COLUMN_HEADINGS = ['대분류', '중분류', '소분류'];

function CategoryModal({
  tree,
  status,
  searchQuery,
  onRetry,
  currentId,
  onClose,
  onConfirm,
}: {
  tree: CategoryNode[];
  status: 'pending' | 'error' | 'success';
  /** null이면 [선택하기]로 연 전체 트리다 */
  searchQuery: string | null;
  onRetry: () => void;
  currentId: number | null;
  onClose: () => void;
  onConfirm: (id: number) => void;
}) {
  const visibleTree = useMemo(() => (searchQuery === null ? tree : filterCategoryTree(tree, searchQuery)), [tree, searchQuery]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // 창이 열리면 키보드 Tab이 바로 단 목록으로 들어가게 하고, 닫히면 연 입력·버튼으로 돌려준다
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => opener?.focus();
  }, []);

  return (
    <div className="fixed inset-0 z-50" onClick={onClose} role="presentation">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="카테고리 선택"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        // Figma: 1192×468 · padding 32 · gap 16, 프레임 세로 중앙 +26(1080에서 top 332).
        // 낮은 창에서만 화면 안에 들어오도록 줄고, 내용 때문에 커지지는 않는다.
        className="absolute top-[max(16px,calc(50%-208px))] left-1/2 flex h-[468px] max-h-[calc(100dvh-32px)] w-[1192px] max-w-[calc(100vw-48px)] -translate-x-1/2 flex-col gap-4 rounded-[5px] bg-white p-8 outline-none drop-shadow-[2px_2px_12px_rgba(0,0,0,0.06)]"
        data-testid="n1-category-modal"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="닫기"
          className="absolute top-[24.81px] right-6 z-10 flex size-5 items-center justify-center"
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="M5 5L15 15M15 5L5 15" stroke="#171717" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
        {/* 목록을 다 받은 뒤 시작 경로를 다시 계산하도록 status로 다시 마운트한다 */}
        <CategoryModalBody
          key={status}
          tree={visibleTree}
          status={status}
          isSearch={searchQuery !== null}
          onRetry={onRetry}
          currentId={currentId}
          onClose={onClose}
          onConfirm={onConfirm}
        />
      </div>
    </div>
  );
}

function CategoryModalBody({
  tree,
  status,
  isSearch,
  onRetry,
  currentId,
  onClose,
  onConfirm,
}: {
  tree: CategoryNode[];
  status: 'pending' | 'error' | 'success';
  isSearch: boolean;
  onRetry: () => void;
  currentId: number | null;
  onClose: () => void;
  onConfirm: (id: number) => void;
}) {
  // 창 안의 임시 경로 — [확인] 전에는 N1 값(categoryId)을 바꾸지 않는다.
  // 검색으로 열면 고른 값이 결과에 없을 때 첫 결과 가지를 펼쳐 둔다(leaf는 직접 고른다).
  const [path, setPath] = useState<CategoryNode[]>(() => {
    const currentPath = currentId !== null ? findCategoryPath(tree, currentId) : null;
    return currentPath ?? (isSearch ? firstBranchPath(tree) : []);
  });
  const last = path.at(-1);
  const selectedLeaf = last && isCategoryLeaf(last) ? last : null;

  const columnItems = (depth: number) => (depth === 0 ? tree : (path[depth - 1]?.children ?? []));

  return (
    <>
      {status === 'success' && tree.length > 0 ? (
        <div className="flex min-h-0 w-full flex-1 items-stretch gap-3 overflow-hidden">
          {CATEGORY_COLUMN_HEADINGS.map((heading, depth) => (
            <Fragment key={heading}>
              {depth > 0 && <div className="w-px shrink-0 self-stretch bg-[#eaeaea]" />}
              {/* 상위 선택이 바뀌면 목록도 바뀌므로 스크롤 위치를 맨 위로 되돌린다 */}
              <CategoryColumn
                key={depth === 0 ? 'root' : (path[depth - 1]?.id ?? 'empty')}
                heading={heading}
                items={columnItems(depth)}
                selectedId={path[depth]?.id ?? null}
                showChevron={depth < CATEGORY_COLUMN_HEADINGS.length - 1}
                onSelect={(node) => setPath((prev) => [...prev.slice(0, depth), node])}
              />
            </Fragment>
          ))}
        </div>
      ) : (
        <div className="flex min-h-0 w-full flex-1 items-center justify-center gap-3" data-testid="n1-category-status">
          {status === 'pending' && (
            <p role="status" className="text-[14px] tracking-[-0.01em] text-[#707070]">
              카테고리를 불러오는 중입니다.
            </p>
          )}
          {status === 'error' && (
            <>
              <p role="alert" className="text-[12px] text-red-500">
                카테고리를 불러오지 못했습니다.
              </p>
              <button
                type="button"
                onClick={onRetry}
                className="rounded-[6px] border border-[#eaeaea] bg-white px-4 py-2 text-[12px] font-medium text-[#171717] hover:bg-gray-50"
              >
                다시 시도
              </button>
            </>
          )}
          {status === 'success' && (
            <p role="status" className="text-[14px] tracking-[-0.01em] text-[#707070]">
              {isSearch ? '검색 결과가 없습니다.' : '선택할 수 있는 카테고리가 없습니다.'}
            </p>
          )}
        </div>
      )}

      <div className="flex w-full shrink-0 justify-end">
        <button
          type="button"
          onClick={() => {
            if (!selectedLeaf) return;
            onConfirm(selectedLeaf.id);
            onClose();
          }}
          disabled={!selectedLeaf}
          className="rounded-[6px] bg-[#171717] px-7 py-2.5 text-[14px] leading-[normal] font-medium tracking-[-0.03em] text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
        >
          확인
        </button>
      </div>
    </>
  );
}

// ─────────────────────────────────────────────────────────────────
// N1 페이지 (Figma node 525:3023 "N1 이미지 정보 입력" 기준)
// ─────────────────────────────────────────────────────────────────

export default function NewJobPage() {
  // useSearchParams()는 정적 렌더링 시 이 컴포넌트를 Suspense 경계까지
  // client-only로 opt-in시킨다(Next.js 공식 요구사항) — fallback 없이 즉시
  // 그리는 얇은 wrapper로 감싼다.
  return (
    <Suspense fallback={null}>
      <NewJobPageInner />
    </Suspense>
  );
}

function NewJobPageInner() {
  // ?jobId= 가 있으면 기존 작업의 N1 이다(N2 [중단] → 서버 draft/N1 복귀 등) — 서버 값으로 복원한 뒤 같은 작업으로 이어 쓴다.
  // 없으면 작업이 아직 없는 새 N1 이다(지금까지와 같다)
  const restoreJobId = parseRestoreJobId(useSearchParams().get('jobId'));
  return restoreJobId ? <RestoredN1Gate key={restoreJobId} jobId={restoreJobId} /> : <N1Form restored={null} />;
}

// ─────────────────────────────────────────────────────────────────
// 기존 작업 N1 복원 — JOB-05 로 서버 단계가 N1(draft)인지 먼저 확인하고, JOB-03 · SRC-01 을 서버에서 새로 받은 뒤에만 입력 화면을 연다.
// - 서버가 N1 이 아니거나 취소된 작업이면 작업 화면(/jobs/{id})으로 옮긴다 — 그 화면이 서버 단계·취소 안내를 그린다.
// - 받은 값은 입력 화면의 첫 값으로만 쓴다. 한 번 연 뒤의 재조회(창 focus 등)가 입력 중인 값을 덮거나 화면을 닫지 않게 고정한다.
// - 실패하면 입력 화면을 비운 채 열지 않는다(빈 값으로 저장해 서버 값을 지우지 않게) — 다시 받거나 보관함으로 돌아간다.
// Figma 에 별도 상태가 없어 작업 화면(/jobs/{id})의 조회 중·없는 작업 문구와 같은 모양을 쓴다.
// ─────────────────────────────────────────────────────────────────

const RESTORE_LINK_CLASS =
  'rounded-[6px] border border-[#eaeaea] bg-white px-4 py-2 text-[14px] leading-[17px] text-[#171717] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff6a38]';

function RestoredN1Gate({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [tasks, job, sources] = useN1RestoreQueries(jobId);
  const [restored, setRestored] = useState<RestoredN1 | null>(null);

  const isServerN1 = tasks.isSuccess && !isCancelledJob(tasks.data) && tasks.data.currentStep === 'N1';
  const isElsewhere = tasks.isSuccess && !isServerN1;
  const queries = [tasks, job, sources];
  const isFresh = queries.every((q) => q.isSuccess && q.isFetchedAfterMount && !q.isFetching);
  // 처음 서버 값을 모두 받은 순간 한 번만 고정한다(렌더 중 「이전 값에서 state 조정」 패턴 — effect 안 setState 를 쓰지 않는다)
  if (!restored && isServerN1 && isFresh && job.data && sources.data) {
    setRestored(
      buildRestoredN1(jobId, job.data, sources.data, {
        countries: COUNTRY_OPTIONS.map((o) => o.value),
        languages: LANGUAGE_OPTIONS.map((o) => o.value),
      }),
    );
  }

  useEffect(() => {
    if (!restored && isElsewhere) router.replace(`/jobs/${encodeURIComponent(jobId)}`);
  }, [restored, isElsewhere, jobId, router]);

  if (restored) return <N1Form restored={restored} />;

  const failed = queries.find((q) => q.isError);
  const isNotFound = failed ? isJobNotFoundError(failed.error) : false;
  return (
    <div className="flex h-screen w-full flex-col items-center justify-center gap-4 bg-white" data-testid="n1-restore">
      {!failed && <span className="text-sm text-gray-400">작업 정보를 불러오고 있습니다.</span>}
      {failed && (
        <div role="alert" className="flex flex-col items-center gap-4">
          <p className="text-sm text-[#171717]">
            {isNotFound ? '작업을 찾을 수 없거나 접근할 수 없습니다.' : '작업 정보를 불러오지 못했습니다.'}
          </p>
          <div className="flex gap-2">
            {!isNotFound && (
              <button
                type="button"
                data-testid="n1-restore-retry"
                className={RESTORE_LINK_CLASS}
                onClick={() => queries.forEach((q) => void q.refetch())}
              >
                다시 불러오기
              </button>
            )}
            <Link href={ARCHIVE_PATH} className={RESTORE_LINK_CLASS}>
              보관함으로 돌아가기
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

function N1Form({ restored }: { restored: RestoredN1 | null }) {
  // Client Component page에 Next.js가 넘겨주는 searchParams prop(Promise)은
  // 최초 진입(하드 로드)에서만 정확하고, 같은 경로에서 쿼리스트링만 바뀌는
  // 클라이언트 사이드(soft) 네비게이션에서는 갱신되지 않는다(Next.js 공식
  // 문서가 명시한 known caveat) — 이번 재현에서 실제 사용자는 앱 안에서
  // 링크를 타고 들어왔고(soft navigation), 그 결과 brandId가 URL엔 있는데
  // state는 빈 값으로 고정돼 있었다. 클라이언트 라우팅에도 반응하는
  // useSearchParams()로 바꿔 URL을 실제 source of truth로 삼는다.
  const searchParamsObj = useSearchParams();
  // Mock에서만 기존 fixture로 보완한다. 실서버에서 쿼리가 없으면 임의 값을 만들지 않고 안내한다.
  // 기존 작업은 그 작업의 브랜드다(주소의 brandId 를 섞지 않는다)
  const brandId = restored
    ? (restored.brandId ?? '')
    : resolveN1BrandId(searchParamsObj.get('brandId'), isApiMockingEnabled() ? MOCK_BRAND_ID : null);

  const router = useRouter();
  const createMutation = useCreateJobMutation();
  const patchMutation = usePatchJobMutation();
  const analyzeMutation = useAnalyzeJobMutation();

  // ── 폼 상태 ─────────────────────────────────────────────────────
  // 기존 작업 복원이면 서버 값이 첫 값이다(_lib/n1-restore.ts — 규격 탭 포함). 책임 동의는 서버 값이 없어 다시 고른다
  const [targetCountry, setTargetCountry] = useState(restored?.targetCountry ?? '');
  const [targetLanguage, setTargetLanguage] = useState(restored?.targetLanguage ?? '');
  const [regulatoryClass, setRegulatoryClass] = useState<ApiRegulatoryClass | ''>(restored?.regulatoryClass ?? '');
  // OTC 종류 — 서버 저장 연결은 릴리스 범위(_lib/otc-monograph-release.ts)가 켜졌을 때만이다. 꺼져 있으면 화면 선택(진행 조건)만 둔다.
  // 미선택을 M020 으로 채우지 않는다
  const [otcMonographServer] = useState(isOtcMonographServerEnabled);
  const savedOtcMonographRef = useRef<JobOtcMonographRead>(
    !otcMonographServer ? { kind: 'unsupported' } : (restored?.otcMonograph ?? { kind: 'none' }),
  );
  const [otcType, setOtcType] = useState<string | null>(() =>
    otcMonographServer && restored ? restoreOtcMonograph(restored.otcMonograph, restored.targetCountry, restored.regulatoryClass) : null,
  );
  const [otcTypeFieldError, setOtcTypeFieldError] = useState(false);
  // 선택을 바꾸거나 지우면 이전 입력 오류도 지운다
  const changeOtcType = (value: string | null) => {
    setOtcType(value);
    setOtcTypeFieldError(false);
  };
  // F-ACC-04 동의 — FE 진행 조건으로만 쓴다. 동의 시각·consentId·/consents 호출은 두지 않는다(PM 결정)
  const [hasAcceptedResponsibility, setHasAcceptedResponsibility] = useState(false);
  // category_master id(leaf). PATCH /jobs/{jobId}의 categoryId로 그대로 보낸다
  const [categoryId, setCategoryId] = useState<number | null>(restored?.categoryId ?? null);
  // 필수값 오류는 해당 필드를 한 번 건드린 뒤에만 보인다(처음부터 모든 칸을 오류로 칠하지 않는다)
  const [touched, setTouched] = useState({ productName: false, category: false, regulatoryClass: false, size: false });
  // 사이즈 선택 — 원본 유지면 original. 사이즈 변경은 A+ 실사용(lib/aplus/live-release.ts)이 켜졌고 채널 목록의 amazon_us_aplus 행이
  // 활성일 때 Basic A+ 만 site + 그 행 id 로 보낸다(_lib/size-selection.ts resolveSizeChangeChannel). 꺼져 있으면 채널 목록도 받지 않는다
  const [sizeSelection, dispatchSizeSelection] = useReducer(sizeSelectionReducer, restored?.sizeSelection ?? INITIAL_SIZE_SELECTION);
  const [aplusLive] = useState(isAplusLiveEnabled);
  const channelSpecsQuery = useMasterChannelSpecsQuery(aplusLive);
  const sizeChannel = resolveSizeChangeChannel(sizeSelection, resolveAplusChannel(aplusLive ? channelSpecsQuery.data : null), aplusLive);
  // 서버에 저장된 channelSpecId — 원본 유지로 돌아갈 때 남은 채널을 비우는(null) 데만 쓴다. 없던 값을 새로 보내지 않는다
  const savedChannelSpecIdRef = useRef<number | null>(restored?.channelSpecId ?? null);
  // 400 VALIDATION_ERROR loc = body.channelSpecId — 생성 · 수정 · 분석 시작(채널 없음 · 비활성 · 규격 불일치)
  const [channelSpecFieldError, setChannelSpecFieldError] = useState(false);
  const sizeSectionRef = useRef<HTMLDivElement>(null);
  // 판매 사이트(F-CH-12) — 규격과 독립, 처음은 미선택. 서버 저장 연결은 릴리스 범위(_lib/sales-site-release.ts)가 켜졌을 때만이다.
  // 꺼져 있으면 화면 상태만 두고(목록 고정 · 저장 안 함) 서버 값도 읽지 않는다. 켜져 있으면 목록은 GET /master/sales-sites,
  // 복원은 job.salesSite(N2 중단 뒤 N1), 저장은 PATCH 의 salesSite(바뀌지 않으면 생략 = 유지 · 해제 = null)다.
  const [salesSiteServer] = useState(isSalesSiteServerEnabled);
  const salesSitesQuery = useMasterSalesSitesQuery(salesSiteServer);
  const salesSiteList: SalesSiteListState = !salesSiteServer
    ? { kind: 'unsupported' }
    : salesSitesQuery.data
      ? toSalesSiteListState(salesSitesQuery.data)
      : { kind: 'loading' };
  // 서버에 저장돼 있는 값 — 복원한 작업은 job.salesSite, 새 작업은 POST /jobs 응답의 salesSite(속성이 없으면 구형 서버 — 이후 PATCH 에도 싣지 않는다).
  // 저장에 성공하면 그 값으로 바꾼다
  const savedSalesSiteRef = useRef<JobSalesSiteRead>(
    !salesSiteServer ? { kind: 'unsupported' } : (restored?.salesSite ?? { kind: 'none' }),
  );
  const [salesSite, setSalesSite] = useState<string | null>(() =>
    salesSiteServer && restored?.salesSite.kind === 'value' ? restored.salesSite.code : null,
  );
  // 목록 밖 저장값 · 목록을 못 받은 저장값은 코드 그대로 보이되 다시 고를 수 없다(이름을 짐작하지 않는다)
  const restoredSalesSite = restoreSalesSite(salesSiteServer ? (restored?.salesSite ?? { kind: 'none' }) : { kind: 'none' }, salesSiteList);
  const salesSiteOptions = salesSiteServer
    ? salesSiteSelectOptions(salesSiteList, restoredSalesSite)
    : [{ value: '', label: '선택 안 함', disabled: false }, ...SALES_SITE_OPTIONS.map((o) => ({ value: o.value, label: o.label, disabled: false }))];
  const [salesSiteFieldError, setSalesSiteFieldError] = useState(false);
  const salesSiteNote = salesSiteServer ? salesSiteNoteOf(salesSiteList, restoredSalesSite, salesSite) : null;
  const salesSiteDescribedBy =
    [salesSite && !salesSiteServer ? 'n1-sales-site-unsaved' : null, salesSiteFieldError ? 'n1-sales-site-error' : null, salesSiteNote ? 'n1-sales-site-note' : null]
      .filter(Boolean)
      .join(' ') || undefined;
  const salesSiteSelectRef = useRef<HTMLSelectElement>(null);
  const [salesSiteConfirmOpen, setSalesSiteConfirmOpen] = useState(false);
  const [keywords, setKeywords] = useState<string[]>(restored?.keywords ?? []);
  const [keywordInput, setKeywordInput] = useState('');
  // 원본 이미지 — 파일별 업로드 상태(idle/uploading/done/failed)와 서버 sourceImageId는 hook이 소유한다.
  const { images, notice: uploadNotice, isBusy: isUploadBusy, hasFailed: hasUploadFailed, addFiles, reorderImages, removeImage, uploadPending, retryImage, syncServerOrder, refreshServerPreview } =
    useSourceImageUploads(restored?.sourceImages);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // productName/productCode — Figma(525:3023)에서 새로 보이는 입력 필드이자
  // 실제 OpenAPI(JobPatch/Job) 필드명 그대로(CLAUDE.md: productName 필수,
  // productCode 선택). PATCH /jobs/{jobId}로 보낸다.
  const [productName, setProductName] = useState(restored?.productName ?? '');
  const [productCode, setProductCode] = useState(restored?.productCode ?? '');

  const [isDragOver, setIsDragOver] = useState(false);

  // ── 카테고리 선택 모달 (Figma 381:6293) ─────────────────────────
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  // 창에 적용할 검색어. null이면 [선택하기]의 전체 트리다
  const [categorySearchQuery, setCategorySearchQuery] = useState<string | null>(null);
  // 입력 중인 문구. null이면 입력칸에 확정한 경로를 보여 준다
  const [categoryInputDraft, setCategoryInputDraft] = useState<string | null>(null);
  const categoriesQuery = useMasterCategoriesQuery();
  const categoryTree = useMemo(() => buildCategoryTree(categoriesQuery.data ?? []), [categoriesQuery.data]);
  // 메인 필드에는 확정한 경로 전체를 보인다(예: 스킨케어 > 크림 > 아이크림)
  const selectedCategoryPath = categoryId !== null ? findCategoryPath(categoryTree, categoryId) : null;
  const selectedCategoryLabel = selectedCategoryPath ? formatCategoryPath(selectedCategoryPath) : null;
  const categoryInputValue = categoryInputDraft ?? selectedCategoryLabel ?? '';

  const categoryInputRef = useRef<HTMLInputElement>(null);
  const isCategoryInputComposingRef = useRef(false);

  const openCategorySearch = () => {
    // 조합 중에 아이콘을 누르면 먼저 조합을 끝내고, 확정된 입력칸 값을 읽는다
    if (isCategoryInputComposingRef.current) categoryInputRef.current?.blur();
    const query = (categoryInputRef.current?.value ?? categoryInputValue).trim();
    if (!query) return;
    setCategorySearchQuery(query);
    setCategoryModalOpen(true);
  };

  const openCategoryTree = () => {
    setCategorySearchQuery(null);
    setCategoryModalOpen(true);
  };

  // ── 키워드 ──────────────────────────────────────────────────────

  const addKeyword = () => {
    const kw = keywordInput.trim();
    if (!kw || keywords.includes(kw)) return;
    setKeywords((prev) => [...prev, kw]);
    setKeywordInput('');
  };

  const removeKeyword = (kw: string) => {
    setKeywords((prev) => prev.filter((k) => k !== kw));
  };

  const handleKeywordKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addKeyword();
    }
  };

  // ── 이미지 업로드 ────────────────────────────────────────────────

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    addFiles(Array.from(e.target.files ?? []));
    // 같은 파일 재선택 허용을 위해 input 초기화
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // 드래그 앤 드롭 — Figma FileUploader가 "파일을 이곳에 놓아주세요"를 보여주므로
  // 그 시각적 약속에 맞춰 최소한의 네이티브 drop 처리만 추가한다. 파일이
  // addFiles로 들어가는 이후 흐름(images state, 업로드 목록, 검증)은 클릭
  // 업로드와 완전히 동일하다 — 새 데이터 흐름이 아니라 같은 입력 경로를
  // 여는 것뿐이다.
  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    addFiles(Array.from(e.dataTransfer.files ?? []));
  };

  // 썸네일 드래그 순서 변경(Figma 925:2529) — up/down 버튼은 이 Figma
  // 썸네일 카드에 없다(X 삭제만 있음), 드래그로 대체한다. 내부 재정렬
  // 드래그와 OS 파일 드래그(업로드)를 dataTransfer로 구분해야 하므로,
  // draggingLocalId가 채워져 있을 때만(=우리 쪽 썸네일 drag) preventDefault/
  // stopPropagation해서 상위 드롭존(파일 업로드용 onDrop)으로 번지지 않게
  // 막는다 — OS 파일 드래그는 그대로 버블시켜 기존 handleDrop이 처리한다.
  const [draggingLocalId, setDraggingLocalId] = useState<string | null>(null);
  const [dragOverLocalId, setDragOverLocalId] = useState<string | null>(null);

  // ── 유효성 검사 ──────────────────────────────────────────────────

  // 조건 정본은 _lib/n1-readiness.ts 한 곳이다.
  const readinessInput = {
    brandId,
    productName,
    targetCountry,
    targetLanguage,
    regulatoryClass,
    otcType,
    categoryId,
    hasAcceptedResponsibility,
    imageCount: images.length,
    sizeTab: sizeSelection.tab,
    sizeChangeSupported: sizeChannel.kind === 'aplus',
  };
  const isValid = isN1Ready(readinessInput);
  const isSizeChangeSelected = sizeSelection.tab === 'change';
  const showProductNameError = touched.productName && productName.trim() === '';
  const showCategoryError = touched.category && categoryId === null;
  const showRegulatoryClassError = touched.regulatoryClass && !regulatoryClass;
  const markRegulatoryClassTouched = () =>
    setTouched((prev) => (prev.regulatoryClass ? prev : { ...prev, regulatoryClass: true }));
  const regulatoryClassHelper = regulatoryClass ? REGULATORY_CLASS_HELPER[regulatoryClass] : undefined;

  // PRD F-LNG-03 ⑧ — 국가를 바꾸면 규제 분류와 OTC 종류를 다시 고른다.
  // 언어는 새 국가의 기본 언어로 맞춘다(기본값이 없거나 국가를 비우면 빈 값).
  const handleCountryChange = (value: string) => {
    setTargetCountry(value);
    setTargetLanguage(COUNTRY_DEFAULT_LANGUAGE[value] ?? '');
    setRegulatoryClass('');
    changeOtcType(null);
  };

  const handleRegulatoryClassChange = (value: ApiRegulatoryClass | '') => {
    setRegulatoryClass(value);
    if (!requiresOtcType(targetCountry, value)) changeOtcType(null);
  };

  // ── 제출 ────────────────────────────────────────────────────────
  //
  // draft-first (OpenAPI jobCreate): POST /jobs(brandId) → 원본 업로드 → PATCH
  // /jobs/{jobId}(N1 값) → (서버 순서가 화면과 다르면) reorder → analyze → N2.
  // 생성만으로 분석이 시작되지 않으며, 모든 파일이 업로드 완료되기 전에는
  // PATCH/analyze를 호출하지 않는다. 한 번 만든 draft는 재제출·개별 재시도에서
  // 계속 쓴다(PRD F-SRC-01 — 실패했다고 새 job을 만들지 않는다).

  // 기존 작업 복원이면 그 작업 id 로 시작한다 — [다음]은 POST /jobs 없이 같은 작업에 PATCH · analyze 한다(새 작업을 만들지 않는다)
  const [draftJobId, setDraftJobId] = useState<string | null>(restored?.jobId ?? null);
  // POST /jobs 네트워크 중복 방지용. 같은 draft 생성 시도(성공 전 재요청)에서만 재사용한다.
  const idempotencyKeyRef = useRef<string | null>(null);
  // 같은 키의 재요청은 본문도 같아야 한다 — 첫 생성 시도에 실은 판매 사이트를 키와 함께 고정한다. 그 뒤 바꾼 값은 이어지는 PATCH 가 맞춘다
  const createSalesSiteRef = useRef<{ salesSite?: string } | null>(null);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 같은 task 안의 연속 클릭은 isSubmitting 리렌더 전에 들어온다(React가 갱신을 microtask로 미룬다) —
  // 그 사이에 POST /jobs가 여러 번 나가지 않도록 ref로 한 번 더 막는다.
  const submitInFlightRef = useRef(false);

  // 버튼 상태와 안내 문구의 정본
  const submitBlockMessages = getN1SubmitBlockMessages({ ...readinessInput, isUploadBusy });
  const hasSubmitBlock = submitBlockMessages.length > 0;
  const canSubmit = !hasSubmitBlock && !isSubmitting;
  // 나가기(뒤로 가기 · 상단 메뉴)를 같은 확인으로 묶는다 — 작업이 아직 없으면 미저장 확인, draft 작업이 생겼으면 작업 취소.
  // [다음] 처리 중(POST /jobs 응답 전 포함)에는 나가기를 막는다 — 나간 뒤 작업이 생겨 남는 것을 피한다
  const exitGuard = useJobExitGuard({ jobId: draftJobId, brandId: brandId || null, status: 'active', locked: isSubmitting });
  // draft 작업의 변경 요청(업로드 · 삭제 · 순서 · PATCH · analyze)이 409 INVALID_STATE 로 끝나면 서버 상태를 다시 묻는다. 취소(archived ·
  // cancelled)로 확인됐을 때만 작업 주소로 옮겨 공통 「취소된 작업입니다」 안내를 보인다(N1 에는 그 안내 자리가 없다 — 나가기도 DELETE 없이
  // 통과). 취소가 아니거나 재조회가 실패하면 N1 에 그대로 머물고 기존 오류 문구를 보인다
  useJobCancellationRecheck(draftJobId, () => {
    if (draftJobId) router.replace(`/jobs/${draftJobId}`);
  });

  const handleSubmit = () => {
    if (!isValid) {
      // 막힌 [다음]을 눌렀을 때 비어 있는 필드의 오류 문구를 모두 보여준다
      setTouched({ productName: true, category: true, regulatoryClass: true, size: true });
      // 오류 문구가 그려진 뒤에 옮겨야 문구까지 화면에 들어온다
      if (isSizeChangeSelected) requestAnimationFrame(() => sizeSectionRef.current?.scrollIntoView({ block: 'nearest' }));
      return;
    }
    if (!canSubmit || submitInFlightRef.current) return;
    // 다른 필수 조건이 모두 충족된 뒤에만 확인 모달 ①(F-CH-12) — 진행을 막지 않고 한 번 묻는다
    if (needsSalesSiteConfirm(salesSite)) {
      setSalesSiteConfirmOpen(true);
      return;
    }
    void submitJob();
  };

  // 모달 ① [사이트 고르기] · Escape — 저장 없이 닫고 판매 사이트 칸으로 돌아간다(포커스 복귀는 useModalDialog)
  const handlePickSalesSite = useCallback(() => {
    setSalesSiteConfirmOpen(false);
    salesSiteSelectRef.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  // 모달 ① [이대로 진행] — 판매 사이트 없이 기존 작업 생성 · 재진행 흐름을 잇는다(아무것도 기억하지 않는다)
  const handleProceedWithoutSalesSite = () => {
    setSalesSiteConfirmOpen(false);
    void submitJob();
  };

  const handleSalesSiteChange = (value: string) => {
    setSalesSite(value === '' ? null : value);
    setSalesSiteFieldError(false);
    // 고르면 판매처 맞춤의 사이트 칸이 그 사이트로 맞춰진다(F-CH-02 ④ — 규격 화면에 있는 사이트만). 규격 → 판매 사이트 방향은 없다
    dispatchSizeSelection({ type: 'applySalesSite', salesSite: parseSalesSite(value) });
  };

  const submitJob = async () => {
    if (!canSubmit || submitInFlightRef.current) return;
    submitInFlightRef.current = true;
    let isLeaving = false;
    setSubmitError(null);
    setIsSubmitting(true);
    try {
      let jobId = draftJobId;
      if (!jobId) {
        idempotencyKeyRef.current ??= createIdempotencyKey();
        // 판매 사이트 — 서버 지원(릴리스 범위)이고 골랐을 때만 생성 본문에 싣는다. 미선택은 생략(= 미선택) · 구형 서버에는 보내지 않는다
        createSalesSiteRef.current ??= buildSalesSiteCreateFields(salesSite, salesSiteServer);
        const created = await createMutation.mutateAsync({
          brandId,
          idempotencyKey: idempotencyKeyRef.current ?? undefined,
          extraBody: createSalesSiteRef.current,
        });
        jobId = created.jobId;
        if (salesSiteServer) savedSalesSiteRef.current = readJobSalesSite(created.job);
        if (otcMonographServer) savedOtcMonographRef.current = readJobOtcMonograph(created.job);
        setDraftJobId(jobId);
      }

      // 실패한 파일이 남아 있으면 N1에 머문다 — 카드의 「다시 시도」 또는 삭제 후 다시 진행한다.
      const allUploaded = await uploadPending(jobId);
      if (!allUploaded) return;

      await patchMutation.mutateAsync({
        jobId,
        payload: {
          productName: productName.trim(),
          productCode: productCode.trim() || null,
          targetCountry,
          targetLanguage,
          regulatoryClass: regulatoryClass || null,
          // 규격 — 원본 유지면 original, A+ 채널 경로면 site + 그 채널 id(BE 7b009f2 JobPatch). 막힌 사이즈 변경은 여기까지 오지 못한다.
          // 판매 사이트(salesSite)와 별개 값이다 — 서로 대신하지 않는다. 이미지 유형은 다중 섹션만 지원한다.
          specType: sizeChannel.kind === 'aplus' ? 'site' : 'original',
          ...(sizeChannel.kind === 'aplus'
            ? { channelSpecId: sizeChannel.channelSpecId }
            : savedChannelSpecIdRef.current !== null
              ? { channelSpecId: null }
              : {}),
          imageType: 'multi_section',
          // GET /master/categories에서 고른 leaf id
          categoryId,
          // consentId는 보내지 않는다(동의는 FE 진행 조건만).
          keywords,
          // OTC 종류 — 서버 지원(릴리스 범위)일 때만 보낸다. 미국 OTC · 복합이 아니면 null(JobPatch 생성 타입 미반영이라 이 한 곳에서만 넓힌다)
          ...(buildOtcMonographPatchFields(savedOtcMonographRef.current, { targetCountry, regulatoryClass, selected: otcType }, otcMonographServer) as Partial<ApiJobPatch>),
          // 판매 사이트 — 서버 지원(릴리스 범위)일 때만 보낸다. 바뀌지 않았으면 생략(= 유지), 해제는 null. channelSpecId로 대신하지 않는다.
          // JobPatch 생성 타입에는 아직 필드가 없다(OpenAPI 미반영) — 생성 타입을 손으로 고치지 않고 이 한 곳에서만 넓힌다
          ...(buildSalesSiteUpdateFields(savedSalesSiteRef.current, salesSite, salesSiteServer) as Partial<ApiJobPatch>),
        },
      });
      if (salesSiteServer) savedSalesSiteRef.current = salesSite === null ? { kind: 'none' } : { kind: 'value', code: salesSite };
      savedChannelSpecIdRef.current = sizeChannel.kind === 'aplus' ? sizeChannel.channelSpecId : null;
      await syncServerOrder(jobId);
      await analyzeMutation.mutateAsync(jobId);
      // analyze가 접수된 뒤에는 이 draft를 다시 고칠 수 없다(PATCH 409). 화면이 바뀔 때까지 [다음]을 막아 둔다
      isLeaving = true;
      router.push(`/jobs/${jobId}`);
    } catch (error) {
      // 판매 사이트 입력 오류(400 VALIDATION_ERROR · details.fields[].loc = body.salesSite)는 그 칸에 알린다 — 문구로 분기하지 않는다
      if (error instanceof ApiRequestError && isSalesSiteFieldError(error.status, error.body)) setSalesSiteFieldError(true);
      if (error instanceof ApiRequestError && isOtcMonographFieldError(error.status, error.body)) setOtcTypeFieldError(true);
      // 규격 채널 오류(400 loc = body.channelSpecId) — 사이즈 선택 칸에 알린다. msg 로 분기하지 않는다
      if (error instanceof ApiRequestError && hasBodyFieldError(parseApiFieldErrors(error.status, error.body, [400]), 'channelSpecId', false)) setChannelSpecFieldError(true);
      setSubmitError(error);
    } finally {
      if (!isLeaving) {
        submitInFlightRef.current = false;
        setIsSubmitting(false);
      }
    }
  };

  const handleRetryUpload = (localId: string) => {
    if (draftJobId) void retryImage(draftJobId, localId);
  };

  // ── 렌더링 ──────────────────────────────────────────────────────

  return (
    // 폰트는 app/layout.tsx(전역 1곳)에서 Pretendard를 로드하고
    // globals.css의 body font-family로 전체 화면에 적용한다 — N1에서
    // 별도로 <link>를 넣거나 font-family를 다시 걸지 않는다(body에서
    // 상속받는다).
    <div className="relative flex h-screen w-full bg-white" data-exit-guard={exitGuard.guarding ? 'on' : 'off'}>
      {/* 작업용 공통 헤더(Figma 1792:21551) — 화면명 「정보 입력」이 N1 제목 역할을 한다. 겹쳐 놓아 본문을 밀지 않는다 */}
      <JobHeader step="N1" onLogoutRequest={exitGuard.requestLogout} />
      <S0Rail currentStep="N1" />
      {exitGuard.dialog}

      {/* Figma(525:3023 · 2026-11-30 재확인 — 헤더 아래 24 여백 제거) 실측 — rail(x36·w44) 뒤 본문 좌우 여백 60(업로더 x140 · 패널 오른쪽 끝 1860),
          위 72(헤더 바로 아래) · 아래 60. 좌측 진행 단계는 y96 그대로다(s0-rail).
          좌측 열: 국가·언어 행 top 72(h39) → gap 12 → 업로더 top 123 ~ bottom 1020(h897).
          우측 열(x1344 w516): 필드 패널 top 72 ~ 867 → 동의 체크 907 → [다음] 975~1020.
          예전 제목·설명 행(이미지 입력)은 최신 Figma 에서 빠졌다 — 작업용 헤더의 화면명이 대신한다. */}
      <div className="flex min-h-0 min-w-0 flex-1 gap-5 px-[60px] pt-[72px] pb-[60px]">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          {/* 국가선택 / 언어선택 / 판매 사이트 — 12/3 최종 시안: 업로더와 같은 폭(1184)의 한 줄. 라벨 길이만 다르고 select 폭은 같다.
              좁은 창에서는 열 폭을 따라 세 칸이 함께 줄어든다(우측 패널을 침범하지 않는다) */}
          <div data-testid="n1-target-row" className="grid w-full min-w-0 shrink-0 grid-cols-[360fr_358fr_372fr] items-center gap-[clamp(12px,2.45vw,47px)]">
            <div className="flex min-w-0 items-center gap-5">
              <p className="shrink-0 text-[12px] tracking-[-0.02em] text-[#707070]">국가선택</p>
              <div className="relative min-w-0 flex-1">
                <select
                  value={targetCountry}
                  onChange={(e) => handleCountryChange(e.target.value)}
                  className="h-[39px] w-full appearance-none truncate rounded-[6px] border border-[#eaeaea] bg-white pr-9 pl-[14px] text-[14px] tracking-[-0.01em] text-[#707070] outline-none focus:border-[#ff6a38]"
                >
                  <option value="">선택하세요</option>
                  {COUNTRY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
                <div className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2">
                  <ChevronDownIcon />
                </div>
              </div>
            </div>

            <div className="flex min-w-0 items-center gap-5">
              <p className="shrink-0 text-[12px] tracking-[-0.02em] text-[#707070]">언어선택</p>
              {/* 국가 select와 같은 구조 — 국가를 고르면 기본 언어가 자동으로 들어가고, 여기서 다른 언어로 바꿀 수 있다 */}
              <div className="relative min-w-0 flex-1">
                <select
                  value={targetLanguage}
                  onChange={(e) => setTargetLanguage(e.target.value)}
                  className="h-[39px] w-full appearance-none truncate rounded-[6px] border border-[#eaeaea] bg-white pr-9 pl-[14px] text-[14px] tracking-[-0.01em] text-[#707070] outline-none focus:border-[#ff6a38]"
                >
                  <option value="">선택하세요</option>
                  {LANGUAGE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
                <div className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2">
                  <ChevronDownIcon />
                </div>
              </div>
            </div>

            {/* 판매 사이트(PRD v3.6.4 F-CH-12) — 규격과 독립, 원본 유지에서도 보인다. 선택 사항이라 * 없음. 12/3 최종 시안: 국가·언어와 같은 줄 */}
            <div className="flex min-w-0 items-center gap-5" data-testid="n1-sales-site">
              <label htmlFor="n1-sales-site-select" className="shrink-0 text-[12px] tracking-[-0.02em] text-[#707070]">
                판매 사이트
              </label>
              <div className="relative min-w-0 flex-1">
                <select
                  id="n1-sales-site-select"
                  ref={salesSiteSelectRef}
                  value={salesSite ?? ''}
                  onChange={(e) => handleSalesSiteChange(e.target.value)}
                  aria-describedby={salesSiteDescribedBy}
                  aria-invalid={salesSiteFieldError || undefined}
                  className="h-[39px] w-full appearance-none truncate rounded-[6px] border border-[#eaeaea] bg-white pr-9 pl-[14px] text-[14px] tracking-[-0.01em] text-[#707070] outline-none focus:border-[#ff6a38]"
                >
                  {salesSiteOptions.map((o) => (
                    <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>
                  ))}
                </select>
                <div className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2">
                  <ChevronDownIcon />
                </div>
              </div>
            </div>
          </div>

          {((salesSite && !salesSiteServer) || salesSiteFieldError || salesSiteNote) && (
            <div data-testid="n1-sales-site-notes" className="flex shrink-0 flex-col items-end">
              {/* 서버에 저장되지 않는 동안에는 사이트 규칙 검사를 한 것처럼 보이지 않게 알린다(Figma 없음 — 보완 문구) */}
              {salesSite && !salesSiteServer && (
                <p id="n1-sales-site-unsaved" data-testid="n1-sales-site-unsaved" className="text-left text-[12px] font-light tracking-[-0.04em] break-keep text-[#999]">
                  판매 사이트는 아직 작업에 저장되지 않아 이번 작업에서는 사이트 규칙을 검사하지 않아요.
                </p>
              )}
              {/* 목록 상태 · 목록 밖 저장값 · 입력 오류(Figma 없음 — 같은 보조 문구 모양으로 보완). 채널 정책 판정 완료를 뜻하지 않는다 */}
              {salesSiteFieldError && <FieldError id="n1-sales-site-error">선택한 판매 사이트를 저장할 수 없어요. 다시 골라 주세요.</FieldError>}
              {salesSiteNote && (
                <p id="n1-sales-site-note" data-testid={`n1-sales-site-note-${salesSiteNote.kind}`} className="text-left text-[12px] font-light tracking-[-0.04em] break-keep text-[#999]">
                  {salesSiteNote.text}
                  {salesSiteNote.kind === 'list-failed' && (
                    <button type="button" data-testid="n1-sales-site-retry" onClick={() => void salesSitesQuery.refetch()} className="ml-2 underline underline-offset-2 text-[#707070]">
                      다시 불러오기
                    </button>
                  )}
                </p>
              )}
            </div>
          )}

          {/* 좌측 — 업로드 영역. 우측 열은 패널만 스크롤되고 동의 체크와 버튼은 늘 보인다 */}
          <div
            data-testid="n1-image-dropzone"
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={handleDrop}
            // min-w-0 — 4열 그리드(1039px 고정)가 flex-1 아이템의 기본
            // min-width:auto(콘텐츠 크기) 때문에 부모 row를 밀어내 우측
            // 516px 패널이 뷰포트 밖으로 잘려나가는 걸 막는다(실측
            // 확인). 안쪽 스크롤 wrapper(overflow-auto)가 실제 스크롤을
            // 담당하고, 이 div는 그 스크롤 영역이 자기 폭보다 좁아지는
            // 걸 허용만 하면 된다.
            className={`flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-10 rounded-[8px] border transition-colors ${
              isDragOver ? 'border-[#ff6a38] bg-[#faf3ed]' : 'border-[#eaeaea] bg-white'
            }`}
          >
            {images.length === 0 ? (
              <div className="flex flex-col items-center gap-10 px-6">
                <div className="flex flex-col items-center gap-5">
                  <div className="flex size-[72px] items-center justify-center rounded-full border border-[#eaeaea] bg-white">
                    <PlusIcon />
                  </div>
                  <div className="flex flex-col items-center gap-2 text-center">
                    <p className="text-[18px] leading-[normal] font-medium tracking-[-0.03em] whitespace-nowrap text-[#171717]">
                      파일을 이곳에 놓아주세요.
                    </p>
                    <p className="text-[14px] leading-[normal] tracking-[-0.01em] whitespace-nowrap text-[#707070]">또는 클릭해서 선택 · JPG, PNG</p>
                  </div>
                  <label
                    htmlFor="image-upload"
                    className="cursor-pointer rounded-[6px] bg-[#171717] px-11 py-3.5 text-[14px] leading-[normal] font-medium tracking-[-0.03em] whitespace-nowrap text-white"
                  >
                    파일 선택
                  </label>
                </div>
                {/* 책임 고지는 하단 동의 체크(F-ACC-04)가 겸한다 — 여기에는 업로드 안내만 둔다 */}
                <p className="max-w-xl text-center text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#999]">
                  최대 1GB · 여러 파일을 한 번에 업로드할 수 있습니다.
                </p>
              </div>
            ) : (
              // Figma(925:2529 "N1 이미지 업로드 썸네일") 실측 비율은
              // 244:320, gap은 21px(가로)/20px(세로, row1 bottom 522 →
              // row2 top 542), X 버튼은 24px 원(rounded-12) + top/right
              // 12px(=카드 폭의 4.92%) 오프셋 — 하지만 이 Figma 프레임 자체가
              // 1920px 루트라, 244px 절대값을 그대로 쓰면 1440px 뷰포트에서
              // 우측 516px 패널과 함께 4열이 가로 스크롤 없이 안 들어간다.
              // "4열×2행 한눈에 보기"가 우선이므로 카드 폭은 고정값이
              // 아니라 grid-template-columns: repeat(4, 1fr)로 부모 가용
              // 폭을 4등분한 값을 쓰고, 세로는 aspect-[244/320]로 자동
              // 계산한다(가로/세로를 따로 줄이지 않아 비율이 절대 안
              // 깨진다). 마지막 칸에 FileUploader(273:2103) 컴팩트
              // variant를 그대로 "파일 추가" 자리로 쓴다(Figma에 별도
              // "+이미지 추가" 헤더 버튼은 없다). up/down 버튼은 이 카드에
              // 없다(X만 있음) — 대신 드래그 재정렬로 대체한다.
              // 열 수는 업로더 안쪽 폭(container query)으로 정한다 — 카드가 「파일 추가」 내용(약 208px)보다 좁아지지 않게
              // 880 이상 4열(1920·1728) · 650 이상 3열(1512·1440) · 그보다 좁으면 2열(1280). 예전 4열 고정은 1280 에서 카드가
              // 112px 로 줄고 「파일 추가」 문구가 카드 밖으로 넘쳐 그 카드만 키가 커졌다(실측 237 vs 146).
              <div className="@container flex h-full w-full flex-col gap-4 overflow-y-auto p-6">
                <p className="text-[14px] text-[#707070]">이미지 {images.length}개</p>
                <div className="grid grid-cols-2 gap-x-4 gap-y-5 @min-[650px]:grid-cols-3 @min-[880px]:grid-cols-4">
                  {images.map((img) => {
                    const isDragging = draggingLocalId === img.localId;
                    const isDragOverTarget = dragOverLocalId === img.localId && draggingLocalId !== img.localId;
                    return (
                      <div
                        key={img.localId}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', img.localId);
                          // 브라우저 기본 drag ghost가 카드 대신 내부 <img>만
                          // 원본 픽셀 크기로 캡처하는 경우가 있어(브라우저마다
                          // 다름) 카드 엘리먼트 자체를 drag image로 명시
                          // 지정한다. 카드 폭이 이제 뷰포트에 따라 달라지므로
                          // 절반 오프셋도 그 순간의 실제 렌더 크기에서
                          // 계산한다(고정 122/160 하드코딩 금지) — 어떤
                          // 뷰포트에서도 244×320 비율·object-contain 여백이
                          // 그대로 유지된 채 드래그된다.
                          const rect = e.currentTarget.getBoundingClientRect();
                          e.dataTransfer.setDragImage(e.currentTarget, rect.width / 2, rect.height / 2);
                          setDraggingLocalId(img.localId);
                        }}
                        onDragEnd={() => {
                          setDraggingLocalId(null);
                          setDragOverLocalId(null);
                        }}
                        onDragOver={(e) => {
                          // draggingLocalId가 있을 때만 우리 쪽 썸네일 재정렬
                          // 드래그다 — 그 외(OS 파일 드래그)는 막지 않고
                          // 그대로 상위 드롭존으로 버블시킨다.
                          if (!draggingLocalId) return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (draggingLocalId !== img.localId) setDragOverLocalId(img.localId);
                        }}
                        onDrop={(e) => {
                          if (!draggingLocalId) return;
                          e.preventDefault();
                          e.stopPropagation();
                          reorderImages(draggingLocalId, img.localId);
                          setDraggingLocalId(null);
                          setDragOverLocalId(null);
                        }}
                        className={`relative aspect-[244/320] w-full max-w-[244px] cursor-grab overflow-hidden bg-[#eee] transition-opacity ${
                          isDragging ? 'opacity-50' : ''
                        } ${isDragOverTarget ? 'ring-2 ring-[#ff6a38]' : ''}`}
                      >
                        {/* object-contain — 원본 비율 유지, crop/stretch
                            없음. 카드 배경이 이미 #eee라 이미지가 축소
                            표시될 때 생기는 여백은 그대로 카드 배경색이
                            채운다(세로형은 좌우, 가로형은 상하 letterbox). */}
                        {/* eslint-disable-next-line @next/next/no-img-element -- 로컬 blob: objectURL·만료되는 presigned URL이라 next/image 최적화 대상이 아니다 */}
                        <img
                          src={img.previewUrl || undefined}
                          alt={img.name}
                          className="h-full w-full object-contain"
                          // 기존 작업 원본(presigned)을 불러오지 못하면 SRC-01 로 URL 만 한 번 새로 받는다(hook 이 URL 마다 1회로 제한)
                          onError={() => void refreshServerPreview(draftJobId, img.localId)}
                        />
                        <SourceImageUploadStatus
                          fileName={img.name}
                          upload={img.upload}
                          onRetry={() => handleRetryUpload(img.localId)}
                          retryDisabled={isSubmitting || !draftJobId}
                        />
                        <button
                          type="button"
                          onClick={() => void removeImage(draftJobId, img.localId)}
                          // 업로드 중에는 삭제할 수 없다(서버 결과를 기다린다). 업로드 완료 파일은 서버 DELETE 후 지운다.
                          disabled={img.upload.status === 'uploading' || img.deleting || isSubmitting}
                          aria-label={`${img.name} 삭제`}
                          // top/right를 %로 둬서(12px÷244px≈4.92%) 카드가
                          // 축소돼도 여백 비율이 그대로 유지된다 — 버튼
                          // 자체 크기(24px)는 클릭 타겟 확보를 위해 고정.
                          className="absolute top-[4.92%] right-[4.92%] flex size-6 items-center justify-center rounded-full border border-[#eaeaea] bg-white hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <CloseIcon />
                        </button>
                      </div>
                    );
                  })}

                  <div
                    data-testid="n1-add-file-card"
                    className="flex aspect-[244/320] w-full max-w-[244px] min-w-0 flex-col items-center justify-center gap-5 overflow-hidden rounded-[8px] border border-[#eaeaea] bg-white px-4 py-8"
                  >
                    <div className="flex size-10 items-center justify-center rounded-full border border-[#eaeaea] bg-white">
                      <PlusIcon size={16} />
                    </div>
                    <div className="flex flex-col items-center gap-2 text-center">
                      {/* 좁은 카드에서는 단어 단위로 줄바꿈한다(카드 밖으로 넘치지 않게) */}
                      <p className="text-[16px] font-medium tracking-[-0.03em] break-keep text-[#171717]">
                        파일을 드래그하거나 선택
                      </p>
                      <p className="text-[12px] tracking-[-0.01em] break-keep text-[#707070]">JPG, PNG · 최대 1GB</p>
                    </div>
                    {/* 기존 빈 상태와 동일한 label 패턴 — htmlFor로 숨은
                        input#image-upload를 직접 연다(accessible name이
                        타일 전체 텍스트로 뭉개지지 않도록 label을 이
                        버튼 텍스트에만 좁게 건다). */}
                    <label
                      htmlFor="image-upload"
                      className="cursor-pointer rounded-[6px] bg-[#171717] px-5 py-2.5 text-[14px] font-medium tracking-[-0.03em] whitespace-nowrap text-white hover:opacity-90"
                    >
                      파일 선택
                    </label>
                  </div>
                </div>
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*"
              className="hidden"
              onChange={handleFileChange}
              id="image-upload"
            />
          </div>
        </div>

          {/* 우측 — 필드 패널 */}
          {/* 우측 필드 패널 — Figma(643:5942) 폭 516px. get_metadata로 4개
              블록(상품명~규제분류 묶음/토글/결과물규격/핵심키워드)의 실제
              y좌표를 각각 다시 쟀다: 643:5913 bottom=305 → 673:7820
              top=359.67(gap 54.67), 673:7820 bottom=401.67 → 643:5914
              top=456.33(gap 54.66), 643:5914 bottom=616.33 → 643:5924
              top=671(gap 54.67) — 네 간격이 모두 54.6~54.7px로 사실상
              같은 값이라 gap-[55px] 하나로도 Figma 실측과 맞는다(블록마다
              다른 값을 억지로 만들지 않았다 — 실제로 같다).
              패널 자체 높이(770)는 Figma의 1080 프레임 기준이라, 그보다
              낮은 실제 브라우저 창에서는 자연 높이(~757)가 남는 공간을
              넘어설 수 있다 — 이전엔 고정 height 없이 그대로 뒀더니
              부모 flex-1 row가 패널을 눌러 압축했고, 핵심 키워드가 패널
              테두리 밖으로 그대로 흘러나와 다음 버튼과 겹쳤다(1440×800
              실측 재현). overflow-y-auto를 다시 두되, 이번엔 "필요 이상
              공간을 만들어 생기는" 스크롤이 아니라 "실제 콘텐츠가 진짜
              가용 공간보다 클 때만" 나오는 안전장치다 — 평소 뷰포트에서는
              나타나지 않는다. 블록 간격은 최신 Figma(1170:7877) gap 52 · 첫 묶음 안 gap 16. */}
          <div className="flex min-h-0 w-[516px] shrink-0 flex-col">
            {/* 스크롤바 자리 6px을 오른쪽 여백에서 빼고 안쪽 폭을 474로 고정해, Figma 폭과 정렬이 유지된다 */}
            <div className="pix-hover-scroll min-h-0 flex-1 overflow-y-auto rounded-[8px] border border-[#eaeaea] py-5 pr-[14px] pl-5" data-testid="n1-input-panel">
              <div className="flex w-[474px] flex-col gap-[52px]">
              <div className="flex flex-col gap-4 pt-2">
                <div className="flex flex-col gap-1">
                  <FieldLabel required>상품명</FieldLabel>
                  <input
                    type="text"
                    aria-label="상품명"
                    value={productName}
                    onChange={(e) => setProductName(e.target.value)}
                    onBlur={() => setTouched((prev) => ({ ...prev, productName: true }))}
                    aria-invalid={showProductNameError || undefined}
                    aria-describedby={showProductNameError ? 'n1-product-name-error' : undefined}
                    placeholder="상품 이름을 입력해주세요"
                    className="h-[39px] w-full rounded-[6px] border border-[#eaeaea] px-4 text-[14px] tracking-[-0.01em] text-[#171717] outline-none placeholder:text-[#707070] focus:border-[#ff6a38]"
                  />
                  {showProductNameError && <FieldError id="n1-product-name-error">상품명을 입력해 주세요.</FieldError>}
                </div>

                <div className="flex flex-col gap-1">
                  <FieldLabel>상품코드</FieldLabel>
                  <input
                    type="text"
                    aria-label="상품코드"
                    value={productCode}
                    onChange={(e) => setProductCode(e.target.value)}
                    placeholder="상품 코드를 입력해주세요"
                    className="h-[39px] w-full rounded-[6px] border border-[#eaeaea] px-4 text-[14px] tracking-[-0.01em] text-[#171717] outline-none placeholder:text-[#707070] focus:border-[#ff6a38]"
                  />
                </div>

                {/* 카테고리 — Figma(1170:7877) 「검색하기」 필드 + 「선택하기」 버튼 한 행.
                    검색은 직접 입력한 뒤 Enter·아이콘으로 실행해 맞는 항목만 창에 보이고,
                    선택하기는 전체 트리를 연다. 값은 창의 [확인]으로만 바뀐다. */}
                <div className="flex flex-col gap-1">
                  <FieldLabel required>카테고리</FieldLabel>
                  {/* 최신 Figma(1170:7877) — 행은 패널 안쪽 폭(474) 전체: 입력 flex-1(350) · gap 16 · 버튼 108. 버튼 오른쪽이 다른 입력칸과 맞는다
                      (이전 Frame 62 의 447 은 PM 12-07 검수로 폐기) */}
                  <div className="flex w-full items-center gap-4">
                    <div
                      data-testid="n1-category-field"
                      className="flex h-[39px] min-w-0 flex-1 items-center gap-2 rounded-[6px] border border-[#eaeaea] bg-white pr-[14px] pl-[14px] focus-within:border-[#ff6a38]"
                    >
                      <input
                        ref={categoryInputRef}
                        type="search"
                        aria-label="카테고리 검색"
                        aria-describedby={showCategoryError ? 'n1-category-error' : undefined}
                        aria-invalid={showCategoryError || undefined}
                        value={categoryInputValue}
                        title={categoryInputValue || undefined}
                        placeholder="검색하기"
                        onChange={(e) => setCategoryInputDraft(e.target.value)}
                        onCompositionStart={() => {
                          isCategoryInputComposingRef.current = true;
                        }}
                        onCompositionEnd={() => {
                          isCategoryInputComposingRef.current = false;
                        }}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter') return;
                          // 조합 중 Enter는 글자 확정만 한다. 여기서 창을 열면 포커스가 옮겨 가며 마지막 음절이 중복된다
                          if (isCategoryInputComposingRef.current || isImeComposingKeyEvent(e.nativeEvent)) return;
                          e.preventDefault();
                          openCategorySearch();
                        }}
                        // 고른 값이 있으면 실행하지 않은 입력을 남기지 않는다 — 입력칸이 실제 값과 달라 보이면 안 된다
                        onBlur={() => {
                          if (selectedCategoryLabel !== null || categoryInputValue.trim() === '') setCategoryInputDraft(null);
                        }}
                        className="h-full min-w-0 flex-1 appearance-none truncate bg-transparent text-[14px] tracking-[-0.01em] text-[#171717] outline-none placeholder:text-[#707070] [&::-webkit-search-cancel-button]:appearance-none"
                      />
                      <button
                        type="button"
                        aria-label="검색 실행"
                        data-testid="n1-category-search"
                        // 입력 포커스를 유지해 blur 처리가 검색어를 지우지 않게 한다
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={openCategorySearch}
                        className="flex size-[14px] shrink-0 items-center justify-center"
                      >
                        <SearchIcon />
                      </button>
                    </div>
                    {/* h-[37px]를 고정한 채 py-2.5(=line-height 21px과 합쳐 41px)를
                        그대로 두면 실제 필요한 높이(41px)가 선언한 높이(37px)를
                        넘어서 텍스트가 세로 중앙에서 어긋나 보였다(실측: 다른
                        버튼과 달리 이 버튼만 고정 height를 썼는데 flex 정렬이
                        없었다) — Figma 치수(w-108/h-37/py-10)는 그대로 두고
                        flex items-center justify-center로 항상 정중앙에 오게
                        고쳤다. */}
                    <button
                      type="button"
                      onClick={openCategoryTree}
                      className="flex h-[37px] w-[108px] shrink-0 items-center justify-center rounded-[6px] border border-[#eaeaea] bg-white px-5 py-2.5 text-[14px] font-medium tracking-[-0.03em] text-[#171717] hover:bg-gray-50"
                    >
                      선택하기
                    </button>
                  </div>
                  {showCategoryError && <FieldError id="n1-category-error">카테고리를 선택해 주세요.</FieldError>}
                </div>

                {/* 규제 분류 — Figma(1170:7877 Field / 규제 분류): 라벨 아래 안내(12 Light #999) →
                    select(gap 8) → OTC 종류 태그(gap 12). 안내 문구는 PRD 정본. */}
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-col gap-1">
                      <FieldLabel required>규제 분류</FieldLabel>
                      {regulatoryClassHelper && (
                        <p data-testid="n1-regulatory-helper" className="text-left text-[12px] font-light tracking-[-0.04em] text-[#999]">
                          {regulatoryClassHelper.map((line, i) => (
                            <Fragment key={line}>
                              {i > 0 && <br />}
                              {line}
                            </Fragment>
                          ))}
                        </p>
                      )}
                    </div>
                    <RegulatoryClassDropdown
                      options={REGULATORY_CLASS_OPTIONS}
                      value={regulatoryClass}
                      onChange={handleRegulatoryClassChange}
                      onClose={markRegulatoryClassTouched}
                      invalid={showRegulatoryClassError}
                      describedBy={showRegulatoryClassError ? 'n1-regulatory-class-error' : undefined}
                    />
                    {showRegulatoryClassError && (
                      <FieldError id="n1-regulatory-class-error">규제 분류를 선택해 주세요.</FieldError>
                    )}
                  </div>

                  {/* OTC 종류 — OTC 의약품·복합일 때만(PRD F-LNG-03). Tag / flexible(406:6648) 단일 선택 —
                      Selected는 orange border·text. 미국에서만 보인다(BE 12-03 — 선택지가 있는 국가는 미국뿐). */}
                  {requiresOtcType(targetCountry, regulatoryClass) && (
                    <div role="radiogroup" aria-label="OTC 종류" aria-describedby={otcTypeFieldError ? 'n1-otc-type-error' : undefined} aria-invalid={otcTypeFieldError || undefined} className="flex flex-wrap gap-1" data-testid="n1-otc-type">
                      {OTC_MONOGRAPH_OPTIONS.map((o) => {
                        const selected = otcType === o.value;
                        return (
                          <button
                            key={o.value}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => changeOtcType(o.value)}
                            className={`flex h-7 items-center justify-center rounded-[6px] border bg-white px-2 text-[12px] leading-[14px] transition-colors ${
                              selected ? 'border-[#ff6a38] text-[#ff6a38]' : 'border-[#eaeaea] text-[#171717] hover:bg-gray-50'
                            }`}
                          >
                            {o.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {otcTypeFieldError && <FieldError id="n1-otc-type-error">선택한 OTC 종류를 저장할 수 없어요. 다시 골라 주세요.</FieldError>}
                </div>
              </div>

              {/* 이미지 연속 여부 토글 — 9월 MVP는 이 입력 유형 선택 자체가 아직
                  없다(12월 예정, imageType='multi_section' 고정 — 기존 결정
                  유지). Figma는 이 토글을 필수(*) 입력으로 보여주는데 아직
                  실제로 값을 바꿀 수 없는 상태라 디자인과 현재 계약이 충돌한다
                  — 그대로 숨기지 않고, "출력 규격"의 나머지 옵션과 같은 방식
                  (보여주되 비활성)으로 처리하고 보고에 남긴다. */}
              <div className="flex flex-col">
                <div className="flex h-7 items-center gap-2">
                  <p className="text-[18px] leading-[normal] font-medium tracking-[-0.03em] text-[#171717]">
                    이미지 안에 여러 내용이 이어져 있나요?
                  </p>
                  {/* 미지원 안내 — [다음] 막힘 안내와 같은 말풍선(Figma 1090:10048 패턴 · TooltipArrow)을 hover·키보드 초점에 보인다.
                      이전의 브라우저 기본 title 은 늦게·작게 떠 안내로 알아보기 어려웠다(PM 12-07). 값은 바꿀 수 없고 다중 섹션으로 분석한다 */}
                  <div className="group relative flex shrink-0">
                    <div
                      role="switch"
                      tabIndex={0}
                      aria-checked={false}
                      aria-disabled="true"
                      aria-label="이미지 안에 여러 내용이 이어져 있나요?"
                      aria-describedby="n1-image-type-tooltip"
                      data-testid="n1-image-type-switch"
                      className="flex h-5 w-9 shrink-0 cursor-not-allowed items-center rounded-full border border-[#eaeaea] bg-[#eaeaea] p-0.5 outline-offset-2 focus-visible:outline-2 focus-visible:outline-[#ff6a38]"
                    >
                      <div className="size-4 rounded-full bg-white shadow-sm" />
                    </div>
                    <div
                      id="n1-image-type-tooltip"
                      role="tooltip"
                      data-testid="n1-image-type-tooltip"
                      className="invisible absolute bottom-[calc(100%+8px)] left-1/2 z-10 flex w-max -translate-x-1/2 flex-col items-center gap-1 rounded-[8px] whitespace-nowrap border border-[#ff6a38] bg-white px-4 py-2.5 text-center text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#ff6a38] group-focus-within:visible group-hover:visible"
                    >
                      <p>아직 지원하지 않는 기능입니다.</p>
                      <p>지금은 여러 내용이 이어진 이미지로 분석합니다.</p>
                      <TooltipArrow className="left-1/2 -translate-x-1/2" />
                    </div>
                  </div>
                  <span className="self-start text-[18px] leading-[normal] font-medium tracking-[-0.03em] text-[#ff6a38]">*</span>
                </div>
                {/* Figma(673:7819)는 이 helper text를 라벨/토글과 같은 좌측
                    기준선에 맞춘다 — 혼자 text-center로 떠 있던 것을 고쳤다. */}
                <p className="text-left text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#707070]">
                  이미지 유형에 따라 분석 방식이 달라집니다.
                </p>
              </div>

              <div ref={sizeSectionRef}>
                <SizeSelection
                  state={sizeSelection}
                  dispatch={(action) => {
                    dispatchSizeSelection(action);
                    if (action.type === 'selectTab') setTouched((prev) => ({ ...prev, size: false }));
                    setChannelSpecFieldError(false);
                  }}
                >
                  {channelSpecFieldError && (
                    <FieldError id="n1-channel-spec-error">선택한 규격을 지금 사용할 수 없습니다. 원본 유지를 선택하거나 잠시 뒤 다시 시도해 주세요.</FieldError>
                  )}
                  {isSizeChangeBlocked(readinessInput) && touched.size && (
                    <FieldError id="n1-size-error">
                      {N1_SIZE_CHANGE_BLOCK_LINES[0]}
                      <br />
                      {N1_SIZE_CHANGE_BLOCK_LINES[1]}
                    </FieldError>
                  )}
                </SizeSelection>
              </div>

              <div className="flex flex-col gap-1">
                <div className="mb-1">
                  <FieldLabel>핵심 키워드</FieldLabel>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={keywordInput}
                    onChange={(e) => setKeywordInput(e.target.value)}
                    onKeyDown={handleKeywordKeyDown}
                    placeholder="키워드를 입력해주세요."
                    className="h-[39px] min-w-0 flex-1 rounded-[6px] border border-[#eaeaea] px-4 text-[14px] tracking-[-0.01em] text-[#171717] outline-none placeholder:text-[#707070] focus:border-[#ff6a38]"
                  />
                  <button
                    type="button"
                    onClick={addKeyword}
                    className="h-[39px] shrink-0 rounded-[6px] border border-[#eaeaea] px-4 text-[12px] font-medium text-[#171717] hover:bg-gray-50"
                  >
                    추가
                  </button>
                </div>
                <p className="text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#707070]">
                  번역 중 강조할 표현을 태그로 추가합니다.
                </p>
                {keywords.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {keywords.map((kw) => (
                      <span
                        key={kw}
                        className="inline-flex items-center gap-1 rounded-[6px] border border-[#eaeaea] bg-[#f5f5f5] px-2.5 py-1 text-[12px] font-medium text-[#707070]"
                      >
                        {kw}
                        <button
                          type="button"
                          onClick={() => removeKeyword(kw)}
                          className="ml-0.5 text-[#999] hover:text-[#171717]"
                          aria-label={`${kw} 삭제`}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
              </div>
            </div>

            {(submitError != null || hasUploadFailed || uploadNotice) && (
              <p role="alert" className="mt-3 shrink-0 text-sm text-red-500">
                {hasUploadFailed
                  ? '업로드에 실패한 파일이 있습니다. 다시 시도하거나 삭제한 뒤 진행해 주세요.'
                  : uploadNotice ??
                    (submitError instanceof Error ? submitError.message : '오류가 발생했습니다. 다시 시도해 주세요.')}
              </p>
            )}

            {/* Figma에 없는 보완 — 화면에 없는 값 때문에 이유 없이 [다음]이 막히지 않도록 알린다 */}
            {!brandId && (
              <p role="alert" data-testid="n1-brand-missing" className="mt-3 shrink-0 text-sm text-red-500">
                연결된 브랜드 정보가 없어 다음 단계로 진행할 수 없습니다. 브랜드가 지정된 경로로 다시 들어와 주세요.
              </p>
            )}

            {/* 책임 동의 — PRD F-ACC-04, Figma Checkbox(1170:6002): 패널(72~867) 아래 40(y907) · [다음] 위 40.
                2026-11-30 디자인 결정으로 패널이 y72 에서 시작하고 높이 795 는 그대로라 패널 ↔ 동의 간격이 16 → 40 이 됐다.
                Checkbox / Compact(1063:5156) 18px 박스, Checked는 orange border + check. */}
            <label className="mt-10 flex shrink-0 cursor-pointer items-center gap-3" data-testid="n1-consent">
              {/* 필수 * — Figma(525:3023): Checkbox x1344·y907(28 높이), * x1363·y903(8×19, Pretendard Regular 16 · -3%). checkbox ↔ 문구 gap 12. 체크박스 바로 오른쪽 위의 별도 표시다.
                  별표는 시각 보조라 aria-hidden이고, 필수 여부는 input의 aria-required와 sr-only 문구로 전달한다. */}
              <span className="relative flex size-5 shrink-0 items-center justify-center">
                <input
                  type="checkbox"
                  aria-required="true"
                  checked={hasAcceptedResponsibility}
                  onChange={(e) => setHasAcceptedResponsibility(e.target.checked)}
                  className="peer size-[18px] cursor-pointer appearance-none rounded-[4px] border border-[#707070] bg-white outline-offset-2 checked:border-[#ff6a38] focus-visible:outline-2 focus-visible:outline-[#ff6a38]"
                />
                <span className="pointer-events-none absolute hidden peer-checked:block">
                  <CheckIcon />
                </span>
                <span
                  aria-hidden="true"
                  data-testid="n1-consent-required-mark"
                  className="pointer-events-none absolute top-[-8px] left-[19px] h-[19px] w-2 text-[16px] leading-[normal] font-normal tracking-[-0.03em] text-[#ff6a38]"
                >
                  *
                </span>
              </span>
              <span className="text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#707070]">
                <span className="sr-only">(필수) </span>
                {RESPONSIBILITY_CONSENT_LINES[0]}
                <br />
                {RESPONSIBILITY_CONSENT_LINES[1]}
              </span>
            </label>

            {/* 하단 버튼 — [다음](Primary 148)만 오른쪽에 둔다. 인증 마크 업로드(PRD v3.6.4 F-SRC-08)는 「이후」 기능이라
                이번 릴리스에서는 버튼·툴팁·업로드 진입을 두지 않는다(자리도 남기지 않음 — 2026-11-30 로컬 검수).
                원본 이미지에 이미 있는 인증 마크 처리(F-SEC-04)와 서버 데이터 모델은 그대로다. */}
            <div className="mt-10 flex shrink-0 items-center justify-end gap-2">
              {/* 막힌 이유를 hover·focus에 보여주려고 disabled 대신 aria-disabled를 쓴다.
                  처리 조건은 handleSubmit이 막는다. 툴팁 모양은 Figma 1090:10048 패턴을 그대로 쓴다. */}
              <div className="group relative">
                <button
                  type="button"
                  onClick={handleSubmit}
                  aria-disabled={!canSubmit}
                  aria-describedby={hasSubmitBlock ? 'n1-next-tooltip' : undefined}
                  className="h-[45px] w-[148px] shrink-0 rounded-[6px] bg-[#171717] px-8 py-3.5 text-[14px] leading-[normal] font-medium tracking-[-0.03em] text-white aria-disabled:cursor-not-allowed aria-disabled:bg-[#f5f5f5] aria-disabled:text-[#999]"
                >
                  {isSubmitting ? '생성 중...' : '다음'}
                </button>
                {hasSubmitBlock && (
                  <div
                    id="n1-next-tooltip"
                    role="tooltip"
                    data-testid="n1-next-tooltip"
                    className="invisible absolute bottom-[calc(100%-3px)] left-1/2 z-10 flex w-[193px] -translate-x-1/2 flex-col items-center gap-1 rounded-[8px] break-keep border border-[#ff6a38] bg-white px-4 py-2.5 text-center text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#ff6a38] group-focus-within:visible group-hover:visible"
                  >
                    {submitBlockMessages.map((message) => (
                      <p key={message}>{message}</p>
                    ))}
                    <TooltipArrow className="left-1/2 -translate-x-1/2" />
                  </div>
                )}
              </div>
            </div>
          </div>
      </div>

      {salesSiteConfirmOpen && (
        <SalesSiteConfirmDialog
          onPickSite={handlePickSalesSite}
          onProceed={handleProceedWithoutSalesSite}
          returnFocusRef={salesSiteSelectRef}
        />
      )}

      {/* 카테고리 선택 모달 (Figma 381:6293) */}
      {categoryModalOpen && (
        <CategoryModal
          tree={categoryTree}
          status={categoriesQuery.status}
          searchQuery={categorySearchQuery}
          onRetry={() => void categoriesQuery.refetch()}
          currentId={categoryId}
          onClose={() => {
            setCategoryModalOpen(false);
            setTouched((prev) => ({ ...prev, category: true }));
          }}
          onConfirm={(id) => {
            setCategoryId(id);
            setCategoryInputDraft(null);
          }}
        />
      )}

    </div>
  );
}
