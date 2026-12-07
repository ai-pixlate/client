'use client';

import { useState } from 'react';

import { INSPECTION_BASIS_LABELS } from '@/lib/job/regulatory-class-labels';
import { OTC_MONOGRAPH_NAMES } from '@/app/jobs/new/_lib/otc-monograph';
import { classifyAplusJob } from '@/lib/aplus/channel';
import { isAplusLiveEnabled } from '@/lib/aplus/live-release';
import { AplusLiveReview } from '../aplus/aplus-live-review';
import {
  useJobQuery,
  useMasterCategoriesQuery,
  useMasterChannelSpecsQuery,
  useMasterCountriesQuery,
  useN5BlocksQuery,
  useN5ReviewTasksQuery,
  useN5SectionStatusQuery,
  useN5PreviewQuery,
  useN5SnapshotFocusRefresh,
} from '@/lib/queries/pixlate';
import {
  buildSectionStatus,
  getBlockTaskFailures,
  isN5VisibleBlock,
  syncPreviewWithBlocks,
  toBlockViewModel,
  toJobMetaViewModel,
  toPreviewStatusInput,
  toPreviewViewModel,
} from '@/lib/n5/adapter';
import type {
  BlockTaskFailures,
  BlockViewModel,
  JobMetaViewModel,
  PreviewViewModel,
  SectionInputSync,
  SectionStatusViewModel,
} from '@/lib/n5/adapter';
import type { N5ViewMode } from '@/lib/n5/viewport';
import { N5Viewport, type N5CanvasSelectIntent } from './n5-viewport';
import { N5Panel, type N5PanelRevealRequest } from './n5-panel';
import { useN5EditSession } from './use-n5-edit-session';
import { useN5CheckSync } from './use-n5-check-sync';
import { N5TaskRetryProvider } from './n5-task-retry';
import { useN5PreviewSync } from './use-n5-preview-sync';
import { useTypesetFontGate } from './use-typeset-font-gate';

// ─────────────────────────────────────────────────────────────────
// N5 — 검수 shell (Figma node 544:3168, "N5 검수" 기준)
//
// 3단계(v3.4.2 실제 계약 연결): GET /jobs/{jobId} + GET /jobs/{jobId}/blocks +
// GET /jobs/{jobId}/preview 세 조회를 병렬로 받아 각각 Adapter(lib/n5/adapter.ts)를
// 거쳐 ViewModel로만 하위 컴포넌트에 전달한다. N5Viewport/N5Panel은 generated
// DTO(Api*)를 직접 import하지 않는다.
//
// 구 /review, /preview(API-CFM-03 v3.4.1) 계약 기반 코드(useReviewQuery,
// usePreviewQuery, ReviewSection/PreviewSourceImage)는 5단계에서 호출부가
// 전혀 없음을 확인하고 완전히 제거했다. ReviewSection/ReviewSourceImage
// "타입"만 app/perf/long-page(별도 성능 검증 spike 화면)가 여전히 써서
// lib/api/types.ts에는 남아 있다 — 이 화면(N5)에서는 더 이상 참조하지 않는다.
//
// F-CFM-13(이번 반영): selectedBlockId/selectedSectionId는 이 컴포넌트(N5Loaded)
// 하나가 정본으로 소유하고, N5Viewport(좌)와 N5Panel(우) 둘 다 이 값을 prop으로만
// 받는다 — 각자 별도 selection state를 두지 않는다.
//
// 선택 상태와 자동 이동(navigation)은 분리한다(PM 확정). 이동은 selection 값의 변화로 추론하지 않고
// 선택이 일어난 곳(출처)에서 명시적으로 요청한다. 사용자가 직접 누른 쪽은 다시 움직이지 않는다.
//   - 왼쪽 section 배경 클릭(번역 후·번역 전 공통): block 선택 해제 + section 선택만. 캔버스·패널 모두 이동 없음
//   - 왼쪽 block 클릭: 캔버스 최소 reveal + 패널은 그 block row 를 nearest 로 보이게(이미 보이면 그대로)
//   - 패널 block row·SectionTag 클릭: 캔버스만 reveal. 패널은 사용자가 보고 있는 위치 그대로
//   - 실행 취소·다시 실행이 고른 대상: 양쪽 모두 reveal(사용자가 직접 보고 있던 대상이 아니다)
//
// revealRequestSeq(9/24 edge case 보정): selectedBlockId/selectedSectionId는
// selection 값 자체의 SSOT일 뿐, "지금 이 위치를 다시 보여달라"는 요청까지는
// 표현하지 못한다 — 예를 들어 이미 선택된 block을 사용자가 우측에서 다시
// 클릭해도 selection 값은 안 바뀐다. 그런데 그 사이 사용자가 좌측을 수동
// pan해서 그 block을 화면 밖으로 보냈다면, 같은 row를 다시 클릭했을 때도
// 좌측이 다시 이동해야 한다(F-CFM-13). 그래서 selection 갱신과 별개로,
// "우측에서 위치 이동을 요구하는 상호작용"(row/editor 클릭, textarea
// focus)이 일어날 때마다 이 숫자를 무조건 1 증가시킨다 — selection의
// 정본이 아니라 일회성 navigation 신호일 뿐이라 N5Panel에는 넘기지 않고
// N5Viewport에만 전달한다. 패널 쪽 이동은 별도 토큰(panelReveal)으로 요청한다 — 같은 block 을
// 다시 눌러도 새 seq 를 받아 그 row 를 다시 보이게 한다.
// ─────────────────────────────────────────────────────────────────

function N5Loaded({
  jobId,
  preview,
  blocks,
  jobMeta,
  sectionStatusById,
  blockTaskFailuresById,
  syncBySection,
  productLabels,
}: {
  jobId: string;
  preview: PreviewViewModel;
  blocks: BlockViewModel[];
  /** 제품 라벨 블록(isExcluded=true · role=product_label) — 번역 카드가 아니라 섹션 그룹 헤더 요약으로 보인다(F-CFM-01) */
  productLabels: BlockViewModel[];
  jobMeta: JobMetaViewModel;
  sectionStatusById: ReadonlyMap<number, SectionStatusViewModel>;
  blockTaskFailuresById: ReadonlyMap<number, BlockTaskFailures>;
  /** 섹션별 지문 A/B 일치 — 같은 저장 입력으로 연결된 섹션만 renderInput 조판을 쓴다 */
  syncBySection: ReadonlyMap<number, SectionInputSync>;
}) {
  // 서버 style 글꼴 준비 확인 — 준비 전에는 HTML 조판·서버 style 측정을 하지 않는다
  const isFontReady = useTypesetFontGate(blocks.flatMap((block) => (block.renderBinding ? [block.renderBinding.style] : [])));

  // N5는 번역 검수 화면이다 — 렌더 이미지가 없다는 이유로 원문 모드로
  // 강제 전환하지 않는다. 최초 진입은 항상 'translated'다(요청 3). 렌더가
  // 안 된 section은 캔버스 쪽에서 개별 section 단위로 "렌더 대기 중"을
  // 보여줄 뿐(n5-viewport.tsx ImageLayer의 isPending, 변경하지 않음),
  // 패널의 번역문 편집 자체를 막지 않는다. "번역 렌더 이미지가 없다"는
  // 캔버스 전용 개념이라 N5Panel은 이 상태를 아예 모른다 — 한때 이
  // 컴포넌트가 계산해 N5Viewport에 내려주던 전체 안내용 플래그
  // (translatedPreviewUnavailable)는 section-local 표시와 중복돼 4차
  // 정리에서 없앴다.
  const [viewMode, setViewMode] = useState<N5ViewMode>('translated');
  const [selectedBlockId, setSelectedBlockId] = useState<number | null>(null);
  const [selectedSectionId, setSelectedSectionId] = useState<number | null>(null);
  // selection 값과 무관하게 "다시 보여달라"는 요청 자체를 매번 새 값으로
  // 알리기 위한 일회성 navigation 토큰(위 F-CFM-13 주석 참고).
  const [revealRequestSeq, setRevealRequestSeq] = useState(0);
  // 패널 자동 이동 요청 — selection 값이 아니라 "이 대상을 패널에 보여 달라"는 일회성 이벤트다
  const [panelReveal, setPanelReveal] = useState<N5PanelRevealRequest | null>(null);

  // 제품 라벨 강조(F-CFM-01) — 패널 「제품 라벨 N개 — 원본 유지」 요약과 캔버스 라벨이 같은 값을 본다. 선택(블록·섹션)과 별개의 표시다
  const [highlightedLabelSectionId, setHighlightedLabelSectionId] = useState<number | null>(null);
  const [productLabelReveal, setProductLabelReveal] = useState<{ sectionId: number; seq: number } | null>(null);

  // 선택된 블록이 재조회 뒤 보이지 않게 되면(제외 블록이 되었거나 사라짐) 선택을 푼다 — 보이지 않는 블록의 선택 UI 를 남기지 않는다
  if (selectedBlockId != null && !blocks.some((block) => block.id === selectedBlockId)) setSelectedBlockId(null);

  function selectBlock(block: BlockViewModel, navigation: { canvas: boolean; panel: boolean; focusEditor?: boolean }) {
    setHighlightedLabelSectionId(null);
    setSelectedBlockId(block.id);
    setSelectedSectionId(block.sectionId);
    if (navigation.canvas) setRevealRequestSeq((seq) => seq + 1);
    if (navigation.panel) {
      setPanelReveal((prev) => ({ kind: 'block', id: block.id, seq: (prev?.seq ?? 0) + 1, focusEditor: navigation.focusEditor === true }));
    }
  }

  function selectSection(sectionId: number, navigation: { canvas: boolean; panel: boolean }) {
    setHighlightedLabelSectionId((current) => (current === sectionId ? current : null));
    setSelectedSectionId(sectionId);
    setSelectedBlockId(null);
    if (navigation.canvas) setRevealRequestSeq((seq) => seq + 1);
    if (navigation.panel) setPanelReveal((prev) => ({ kind: 'section', id: sectionId, seq: (prev?.seq ?? 0) + 1 }));
  }

  // 왼쪽(캔버스) 출처 — block 은 패널에서 그 row 를 보여 주고, section 배경은 선택만 바꾼다
  // F-CFM-13 ④ — 글 박스를 클릭·Enter 로 고르면 패널의 그 번역문 칸에 입력 포커스를 넣는다. 끌기로 고른 것은 넣지 않는다
  const handleSelectBlockFromViewport = (block: BlockViewModel, intent: N5CanvasSelectIntent = 'none') =>
    selectBlock(block, { canvas: true, panel: true, focusEditor: intent === 'edit' });
  const handleSelectSectionFromViewport = (sectionId: number) => selectSection(sectionId, { canvas: false, panel: false });
  // 오른쪽(패널) 출처 — 패널은 그대로 두고 캔버스만 그 대상을 보이게 한다
  const handleSelectBlockFromPanel = (block: BlockViewModel) => selectBlock(block, { canvas: true, panel: false });
  const handleSelectSectionFromPanel = (sectionId: number) => selectSection(sectionId, { canvas: true, panel: false });
  // 제품 라벨 — 패널 요약: 그 섹션 라벨을 모두 강조하고 캔버스를 첫 라벨로 옮긴다. 캔버스 라벨: 강조하고 패널의 그 요약으로 간다
  function handleSelectProductLabelFromPanel(sectionId: number) {
    selectSection(sectionId, { canvas: false, panel: false });
    setHighlightedLabelSectionId(sectionId);
    setProductLabelReveal((prev) => ({ sectionId, seq: (prev?.seq ?? 0) + 1 }));
  }
  function handleSelectProductLabelFromViewport(sectionId: number) {
    selectSection(sectionId, { canvas: false, panel: false });
    setHighlightedLabelSectionId(sectionId);
    setPanelReveal((prev) => ({ kind: 'product-label', id: sectionId, seq: (prev?.seq ?? 0) + 1 }));
  }
  // 실행 취소·다시 실행이 고른 대상 — 양쪽 모두 보이게 한다
  const handleSelectBlockFromHistory = (block: BlockViewModel) => selectBlock(block, { canvas: true, panel: true });
  const handleSelectSectionFromHistory = (sectionId: number) => selectSection(sectionId, { canvas: true, panel: true });

  // 섹션 제외 저장 성공 — 그 섹션 안에 선택(섹션 또는 블록)이 있으면 비운다. 제외된 섹션은
  // 캔버스에 블록 표시·선택 태그를 그리지 않으므로, 선택만 남으면 보이지 않는 선택이 된다.
  // 저장 응답을 기다린 뒤 불리므로 그 사이 바뀐 선택을 보도록 함수형 갱신을 쓴다.
  // 우측 패널의 블록 목록 자체는 바꾸지 않는다(제외 섹션 블록 표시 정책은 이번 범위 밖).
  function handleSectionExcluded(sectionId: number) {
    setSelectedSectionId((current) => (current === sectionId ? null : current));
    setSelectedBlockId((current) =>
      current != null && blocks.find((block) => block.id === current)?.sectionId === sectionId ? null : current,
    );
  }

  // 실행 취소·다시 실행의 정본(F-CFM-03) — 캔버스와 패널의 모든 편집이 같은 이력을 쓴다
  const editSession = useN5EditSession({
    jobId,
    blocks,
    sections: preview.sections,
    viewMode,
    isFontReady,
    onSelectBlock: handleSelectBlockFromHistory,
    onSelectSection: handleSelectSectionFromHistory,
    onSectionExcluded: handleSectionExcluded,
  });
  // 재조회 계기(진행 중인 시도·이 화면 저장의 재렌더 task 완료·d/e/g·A≠B)는 여기 한 곳에서 맡는다
  const previewSync = useN5PreviewSync(
    jobId,
    preview,
    syncBySection,
    [...editSession.rerenderTaskByBlock.values()].flatMap((task) => (task.taskId != null ? [task.taskId] : [])),
  );

  return (
    <div className="flex h-full w-full bg-white">
      {/* 본문: 중앙 viewer + 우측 panel. 세로 padding을 주지 않는다 — Figma의
          gray workspace(602:4953)가 top:0, height:1080(뷰포트 전체)이라,
          이 행 자체가 위아래 여백 없이 h-full을 그대로 채워야 workspace도
          같이 꽉 찬다(세로 여백은 N5Panel 안쪽에서 개별적으로 준다, 아래
          참고). 좌우 padding은 rail→workspace 간격(pl, ProcessingStageLayout
          의 calc(6.25vw-80px) 공식과 동일 — rail 몫 80px을 먼저 상쇄)과
          panel→프레임 오른쪽 끝 간격(pr)과 workspace↔panel gap은 Figma 1920
          실측(60 · 52)을 상한으로 둔다.
          노트북 반응형 순서 — 먼저 gap(52→24)과 오른쪽 gutter(60→32)가 1920→1440
          사이에 같은 기울기(0.06 — 1440에서 24·32, 1900 부근부터 상한 52·60에 고정돼 1920은 Figma 그대로)로 줄고, 그다음 1440 아래에서 panel(433→360, n5-panel.tsx)이
          줄어든다. workspace(N5Viewport)는 flex-1 · min-w-0 로 남은 폭을 받는다. */}
      <div className="flex h-full min-h-0 min-w-0 flex-1 gap-[clamp(24px,calc((100vw_-_1440px)_*_0.06_+_24px),52px)] pr-[clamp(32px,calc((100vw_-_1440px)_*_0.06_+_32px),60px)] pl-[clamp(0px,calc(6.25vw_-_80px),40px)]">
        <N5Viewport
          preview={preview}
          blocks={blocks}
          sectionStatusById={sectionStatusById}
          jobMeta={jobMeta}
          viewMode={viewMode}
          selectedBlockId={selectedBlockId}
          selectedSectionId={selectedSectionId}
          revealRequestSeq={revealRequestSeq}
          onSelectBlock={handleSelectBlockFromViewport}
          onSelectSection={handleSelectSectionFromViewport}
          editSession={editSession}
          syncBySection={syncBySection}
          isFontReady={isFontReady}
          productLabels={productLabels}
          highlightedLabelSectionId={highlightedLabelSectionId}
          productLabelReveal={productLabelReveal}
          onSelectProductLabel={handleSelectProductLabelFromViewport}
        />
        <N5Panel
          jobId={jobId}
          sections={preview.sections}
          blocks={blocks}
          sectionStatusById={sectionStatusById}
          blockTaskFailuresById={blockTaskFailuresById}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          selectedBlockId={selectedBlockId}
          selectedSectionId={selectedSectionId}
          revealRequest={panelReveal}
          onSelectBlock={handleSelectBlockFromPanel}
          onSelectSection={handleSelectSectionFromPanel}
          editSession={editSession}
          previewSync={previewSync}
          productLabels={productLabels}
          highlightedLabelSectionId={highlightedLabelSectionId}
          onSelectProductLabel={handleSelectProductLabelFromPanel}
        />
      </div>
    </div>
  );
}

export function N5View({ jobId }: { jobId: string }) {
  const jobQuery = useJobQuery(jobId);
  const blocksQuery = useN5BlocksQuery(jobId);
  const previewQuery = useN5PreviewQuery(jobId);
  // 탭 복귀·재연결 재조회는 /blocks·/preview 한 쌍으로(지문 A·B 중간 조합을 그리지 않는다)
  useN5SnapshotFocusRefresh(jobId);
  // 상단 정보의 표시 이름용. 받지 못해도 검수는 막지 않고 그 항목만 비워 둔다
  const countriesQuery = useMasterCountriesQuery();
  const categoriesQuery = useMasterCategoriesQuery();
  const channelSpecsQuery = useMasterChannelSpecsQuery();
  // 실패 상태 표시용. 받지 못해도 검수는 막지 않고 그 표시만 비워 둔다
  const reviewTasksQuery = useN5ReviewTasksQuery(jobId);
  // 보이는 블록 중 규칙 검사 또는 LLM 규제 판정이 진행 중(check · llmCheck state=in_progress)이면 끝날 때까지 추적한다(use-n5-check-sync.ts).
  // 두 상태는 독립이다 — 어느 쪽이든 진행 중이면 같은 추적(verify 시도 · /blocks 재조회)으로 끝을 본다
  const checkInProgress = (blocksQuery.data ?? []).some(
    (block) => isN5VisibleBlock(block) && (block.check?.state === 'in_progress' || block.llmCheck?.state === 'in_progress'),
  );
  useN5CheckSync(jobId, checkInProgress);
  const sectionDtoById = useN5SectionStatusQuery(jobId);

  // A+ 작업(site + amazon_us_aplus 채널)은 A+ 모듈 검수 화면으로 — A+ 실사용 릴리스 범위(lib/aplus/live-release.ts)가 켜졌을 때만.
  // 꺼져 있으면 지금처럼 원본 규격 N5 다(A+ 응답을 부르지 않는다). specType=site 만으로 A+ 로 보지 않고 채널 code 로 정한다
  const [aplusLive] = useState(isAplusLiveEnabled);
  const aplusKind = aplusLive && jobQuery.data ? classifyAplusJob(jobQuery.data, channelSpecsQuery.data ?? null) : 'not-aplus';
  if (aplusKind === 'aplus' && jobQuery.data) return <AplusLiveReview jobId={jobId} job={jobQuery.data} />;
  if (aplusKind === 'unknown') {
    return (
      <div className="flex h-full w-full items-center justify-center bg-white">
        {channelSpecsQuery.isError || channelSpecsQuery.isSuccess ? (
          <p data-testid="n5-channel-unknown" className="text-sm text-red-500">
            작업 규격을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.
          </p>
        ) : (
          <span className="text-sm text-gray-400">검수 데이터를 불러오는 중...</span>
        )}
      </div>
    );
  }

  const isLoading = jobQuery.isLoading || blocksQuery.isLoading || previewQuery.isLoading;
  const isError = jobQuery.isError || blocksQuery.isError || previewQuery.isError;

  if (isLoading) {
    return (
      <div className="flex h-full w-full bg-white">
        <div className="flex min-w-0 flex-1 items-center justify-center">
          <span className="text-sm text-gray-400">검수 데이터를 불러오는 중...</span>
        </div>
      </div>
    );
  }

  if (isError) {
    const err = jobQuery.error ?? blocksQuery.error ?? previewQuery.error;
    return (
      <div className="flex h-full w-full bg-white">
        <div className="flex min-w-0 flex-1 items-center justify-center">
          <p className="text-sm text-red-500">
            {err instanceof Error ? err.message : '오류가 발생했습니다.'}
          </p>
        </div>
      </div>
    );
  }

  if (!jobQuery.data || !blocksQuery.data || !previewQuery.data) return null;

  const preview = toPreviewViewModel(previewQuery.data);
  // 지문 A(/blocks) = B(/preview) 인 섹션만 renderInput(정렬·서버 style·적용 박스)을 블록에 잇는다
  // 지문 A 는 섹션의 /blocks 전체로 비교한다(제외 블록 포함 — 서버 계산과 같은 집합). 그 뒤 N5 에 보일 블록만 남긴다:
  // 제외 블록(isExcluded=true)은 패널 행·캔버스 번호·선택·끌기·편집 어디에도 들어가지 않는다. raw 캐시는 그대로다
  const synced = syncPreviewWithBlocks(blocksQuery.data.map(toBlockViewModel), preview);
  const syncBySection = synced.syncBySection;
  const visibleBlockIds = new Set(blocksQuery.data.filter(isN5VisibleBlock).map((block) => block.id));
  const blocks = synced.blocks.filter((block) => visibleBlockIds.has(block.id));
  // 제품 라벨은 서버 role(product_label)과 isExcluded=true 로만 고른다 — 글 내용으로 추측하지 않는다. 브랜드 로고(isExcluded=true, 다른 role)는 넣지 않는다
  const productLabels = blocksQuery.data
    .filter((block) => block.isExcluded === true && block.role === 'product_label')
    .map(toBlockViewModel);

  const jobMeta = toJobMetaViewModel(jobQuery.data, countriesQuery.data ?? [], categoriesQuery.data ?? [], INSPECTION_BASIS_LABELS, channelSpecsQuery.data ?? [], OTC_MONOGRAPH_NAMES);

  const taskItems = reviewTasksQuery.data?.items ?? [];
  const sectionStatusById = new Map(
    preview.sections.map((section) => [
      section.id,
      buildSectionStatus(
        section.id,
        section.badges,
        taskItems,
        sectionDtoById.get(section.id),
        section.render.status,
        // 이번 계약 키가 없거나 조합이 계약 밖이면 기존 renderedUrl 기준 표시로 둔다
        toPreviewStatusInput(section, syncBySection.get(section.id)?.match ?? 'incomparable'),
      ),
    ]),
  );
  // 검사 실패는 블록 check.state 가 정본이다 — raw /blocks 의 check 를 함께 넘긴다
  // LLM 규제 판정 상태(llmCheck)도 같은 /blocks 값으로 따로 본다 — 규칙 check 와 섞지 않는다(합의 FE 12-03)
  const checkByBlockId = new Map(blocksQuery.data.map((block) => [block.id, block.check ?? null]));
  const llmCheckByBlockId = new Map(blocksQuery.data.map((block) => [block.id, block.llmCheck ?? null]));
  const blockTaskFailuresById = new Map(
    blocks.map((block) => [block.id, getBlockTaskFailures(checkByBlockId.get(block.id), llmCheckByBlockId.get(block.id))]),
  );


  return (
    <N5TaskRetryProvider jobId={jobId}>
      <N5Loaded
        jobId={jobId}
        preview={preview}
        blocks={blocks}
        jobMeta={jobMeta}
        sectionStatusById={sectionStatusById}
        blockTaskFailuresById={blockTaskFailuresById}
        syncBySection={syncBySection}
        productLabels={productLabels}
      />
    </N5TaskRetryProvider>
  );
}
