'use client';

import { useCallback, useMemo, useRef, useState } from 'react';

import { AplusModule } from '@/app/_components/aplus/aplus-module';
import { BlockNumberBadge, CellFailureMessage } from '@/app/jobs/[jobId]/_components/n5/n5-panel';
import { SignalRows, StatusTag } from '@/app/jobs/[jobId]/_components/n5/n5-section-status';
import { BlockFontScaleToolbar, ViewModeToggle, ZoomControls } from '@/app/jobs/[jobId]/_components/n5/n5-toolbar';
import { JobHeader } from '@/app/jobs/_components/job-header';
import { S0Rail } from '@/app/jobs/_components/s0-rail';
import { type AplusDiagnostic, aplusCharCounts, aplusVisualDiagnostics } from '@/lib/aplus/diagnostics';
import { aplusTextOverlaps } from '@/lib/aplus/overlap';
import { type AplusBox, type AplusRenderModel, buildAplusModule } from '@/lib/aplus/layout';
import { adaptAplusPlan } from '@/lib/aplus/plan-adapter';
import {
  type AplusLayoutAdjust,
  type AplusReviewField,
  type AplusReviewKey,
  type AplusReviewModel,
  type AplusReviewModule,
  APLUS_SLOT_BOUNDS,
  aplusBadgeObstacles,
  aplusRequiredEmptyFields,
  applyAplusLayoutAdjusts,
  applyAplusTextEdits,
  buildAplusReviewModel,
  canStepAplusSlotFont,
  moveAplusSlot,
  placeAplusBadge,
  resizeAplusSlot,
  startAplusLayoutAdjust,
  stepAplusSlotFont,
} from '@/lib/aplus/review';
import { type AplusDevAnnotations, type AplusDevFieldAnnotation, type AplusDevSignal, type AplusDevSourceDetail, aplusEvidenceHref, parseAplusDevAnnotations } from '@/lib/aplus/review-annotations';
import { APLUS_API_MOCKS, APLUS_DEV_FIXTURES, APLUS_FE_DEV_FIXTURES, APLUS_FE_DEV_REVIEW_ANNOTATIONS, APLUS_SPEC, APLUS_SPEC_SOURCE } from '@/lib/aplus/spec-source';
import { APLUS_DESIGN, APLUS_DESIGN_SOURCE, APLUS_RENDERER_VERSION } from '@/lib/aplus/design-source';
import { type AplusCompatibility, checkAplusRenderCompatibility, parseAplusPublicResult, readAplusJobVersions } from '@/lib/aplus/public-response';
import { aplusReviewKeyOf, buildAplusPublicReviewModel, parseAplusApiMock } from '@/lib/aplus/public-review';
import { getSignalLabel } from '@/lib/api/labels';
import type { ApiReviewSignal, ApiSignalCode } from '@/lib/api/n5-schema';
import { type SignalBadge, toSignalBadges } from '@/lib/n5/adapter';
import { TranslationBasisContent } from '@/app/jobs/[jobId]/_components/n5/translation-basis-content';
import type { ResizeHandle } from '@/lib/n5/layout-edit';
import type { N5ViewMode } from '@/lib/n5/viewport';

// ─────────────────────────────────────────────────────────────────
// N5 A+ 모듈 검수 — 개발 화면(/spike/aplus-render?view=review, dev 전용). Figma 1816:36057(기본) · 1860:42908(번역문 오류) ·
// 1860:47056(원문 오류) · 1860:41897(번역 근거). 이 화면(AplusReviewScreen)은 사용자 작업 라우팅과 연결하지 않는다.
// 실제 A+ 작업의 N5(app/jobs/[jobId]/_components/aplus/aplus-live-review.tsx)는 아래 ModuleCanvas · ModuleTag · SourceCard 를 함께 쓴다.
//
// 결과물 영역과 편집 UI 를 나눈다: AplusModule(970×300 렌더 결과)은 그대로 두고, 그 위에 별도 UI 레이어(번호 배지 · 선택 테두리 ·
// 손잡이 · 글자크기 툴바 · 클릭 영역)를 얹는다. 이 레이어는 렌더 결과(data-aplus-render-root)에 들어가지 않는다.
//
// 재사용(원본 규격 N5): JobHeader(「번역 결과 검수」) · S0Rail · ViewModeToggle · ZoomControls · BlockNumberBadge · CellFailureMessage ·
//   BlockFontScaleToolbar · StatusTag · SignalRows(규제 배지 — 섹션 방식과 같은 컴포넌트) · 선택 테두리 여백 12 · 손잡이 8개 규칙 · lib/n5/layout-edit 의 이동·크기·[+][−] 계산.
// 배치 영역 조정(PL-26 예외 · F-CFM-15): 텍스트 슬롯 하나 = 글 박스 하나. [+][−]·손잡이·끌기만 — 회전·추가·삭제·자유 재배치 없음.
// 필수 칸 공란 차단(F-CH-10 · F-CFM-09)은 규격 필수 칸과 칸의 글로만 판단한다. 모듈 제외는 계약이 없어 두지 않는다(계산 함수는 제외 자리를 받을 수 있다).
// 로컬 상태 전용: 저장·규제 재검사 API 를 부르지 않고, 저장 성공·검사 완료를 표시하지 않는다. [확인] · [저장하러 가기] 비활성.
// 실행 취소·다시 실행은 PM 보류 결정대로 노출하지 않는다.
// 슬롯 식별자는 개발 화면 전용(aplus-dev:slot{n}/{fieldPath}) — 운영 식별자가 아니다.
// API-MOCK-* 는 BE 11-30 제안 구조의 공개 조회 응답 Mock 이다(lib/aplus/public-response · public-review). 서버 발급 ID 로 칸 키를 만들고
//   /blocks Mock 과 sourceBlockIds 를 잇는다. 실제 /aplus 요청은 보내지 않는다 — check·signals·render.isCurrent 는 Mock 값을 그대로 보인다.
// ─────────────────────────────────────────────────────────────────

type FixtureKind = 'ai' | 'fe-dev' | 'api-mock';
const FIXTURES: { id: string; raw: unknown; kind: FixtureKind }[] = [
  ...APLUS_DEV_FIXTURES.map((f) => ({ id: f.id, raw: f.raw, kind: 'ai' as const })),
  ...APLUS_FE_DEV_FIXTURES.map((f) => ({ id: f.id, raw: f.raw, kind: 'fe-dev' as const })),
  ...APLUS_API_MOCKS.map((f) => ({ id: f.id, raw: f.raw, kind: 'api-mock' as const })),
];
const FIXTURE_LABEL: Record<FixtureKind, string> = { ai: ' (AI 출력)', 'fe-dev': ' (FE 개발용 · AI 출력 아님)', 'api-mock': ' (API Mock · BE 제안 구조 · 실제 서버 아님)' };

/** 이 FE 번들의 판 — 공개 응답 판과 대조한다 */
const RENDER_BUNDLE = {
  specVersion: APLUS_SPEC_SOURCE.version,
  specSha256: APLUS_SPEC_SOURCE.sha256,
  designVersion: APLUS_DESIGN_SOURCE.version,
  designSha256: APLUS_DESIGN_SOURCE.sha256,
  compatibleSpecVersions: APLUS_DESIGN.compatibleSpecVersions,
  rendererVersion: APLUS_RENDERER_VERSION,
};

const CHECK_LABEL: Record<string, string> = {
  settled: '검사 완료',
  in_progress: '검사 중',
  failed: '검사 실패',
  missing: '검사 결과 없음',
  outdated: '이전 입력 기준 결과 · 최신 아님',
};

/**
 * /blocks 의 실제 블록 → 원문 카드 표시값(없는 값은 null 그대로 — 지어내지 않는다).
 * 번역근거 = 출처 TextBlock 의 최초 번역근거(lib/n5/adapter.ts translationEvidenceOf → translationBasis). 칸 합산 근거(AplusTextSlot)와 섞지 않는다.
 * signals[] 의 reason · basisArticle · evidenceUrl 은 규제 검사 근거라 번역근거 자리에 넣지 않는다(번역문 칸 SignalRows 가 보인다).
 */
export function linkedSourceDetail(linked: NonNullable<AplusReviewField['sources'][number]['linked']>): AplusDevSourceDetail {
  return {
    sourceText: linked.sourceKo,
    firstTranslation: linked.trans1,
    evidence: null,
    translationBasis: linked.translationEvidence,
    // 출처 블록 번역 실패 · 인식 실패(empty_block + 원문 없음 — lib/n5/adapter.ts getBlockSourceState 와 같은 기준).
    // 원본 규격 N5 와 같이 서버 근거 값이 없을 때만 안내 문구를 정한다
    basisFailure: linked.signals.some((sg) => sg.code === 'translation_failed')
      ? 'translation'
      : linked.signals.some((sg) => sg.code === 'empty_block') && (linked.sourceKo ?? '').trim() === ''
        ? 'recognition'
        : null,
    sourceSignals: linked.signals.map((sg) => ({ label: getSignalLabel(sg.code as ApiSignalCode), reason: sg.reason, regulationVerdict: null })),
  };
}

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 1.5;
export const ZOOM_STEP = 0.1;
export const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));

/** 원본 규격 N5 viewport 와 같은 화면 px 값 — 선택 테두리 여백 · 글자크기 툴바 위치 · 끌기 시작 거리 · 배지 크기 */
const SELECTION_CHROME_PADDING_PX = 12;
const FONT_TOOLBAR_OFFSET_PX = { left: 4, top: 46 };
const DRAG_START_DISTANCE_PX = 3;
const BADGE_SIZE_PX = 20;
/** 툴바를 스크롤 영역 위 끝에서 띄우는 여백(화면 px) */
const TOOLBAR_REVEAL_MARGIN_PX = 8;

/**
 * 글 칸을 고르면 「글자크기」 툴바(선택 테두리 위에 뜬다)가 스크롤 영역 위 끝에 잘리지 않게 스크롤만 그만큼 올린다.
 * 툴바 · 선택 테두리 위치와 모듈 · 판정 좌표는 그대로다(원본 규격 N5 와 같은 디자인). 툴바가 처음 그려질 때(= 칸을 고를 때) 한 번만 본다.
 */
function revealToolbar(el: HTMLElement | null) {
  if (!el) return;
  let scroller = el.parentElement;
  while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
  if (!scroller) return;
  const hidden = scroller.getBoundingClientRect().top + TOOLBAR_REVEAL_MARGIN_PX - el.getBoundingClientRect().top;
  if (hidden > 0) scroller.scrollTop -= hidden;
}

/** 원본 규격 N5 와 같은 손잡이 — 좌우 변 가운데 두 개(최신 Figma 1512:23496 Selection Handle 8×20). 손잡이는 폭만 바꾼다(PRD N5 「손잡이(폭만)」) */
const HANDLE_POSITIONS: { key: ResizeHandle; x: number; y: number; cursor: string }[] = [
  { key: 'w', x: 0, y: 0.5, cursor: 'ew-resize' },
  { key: 'e', x: 1, y: 0.5, cursor: 'ew-resize' },
];

/** 원본 규격 N5 Tag/Selectable(SectionTag)과 같은 값 — 「Module{n}」 */
export function ModuleTag({ n, selected, onSelect, testId }: { n: number; selected: boolean; onSelect: () => void; testId: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={selected}
      onClick={onSelect}
      className={`flex h-7 w-fit items-center justify-center rounded-[6px] border px-2 text-[12px] leading-[14px] whitespace-nowrap transition-colors ${
        selected ? 'border-[#ff6a38] bg-white text-[#ff6a38]' : 'border-[#eaeaea] bg-white text-[#707070]'
      }`}
    >
      Module{n}
    </button>
  );
}

export interface ModuleRender {
  review: AplusReviewModule;
  /** 조정 전(글만 반영) 모델 — 조정 시작값 계산용 */
  baseModel: AplusRenderModel | null;
  /** 글 + 배치 조정을 반영한 모델 — 그리는 것 */
  model: AplusRenderModel | null;
  reason: string | null;
}

type DragState =
  | { kind: 'move'; key: AplusReviewKey; start: AplusLayoutAdjust; client: { x: number; y: number }; moved: boolean; pointerId: number }
  | { kind: 'resize'; key: AplusReviewKey; handle: ResizeHandle; start: AplusLayoutAdjust; client: { x: number; y: number }; pointerId: number; moved?: boolean };

/** 편집 상자: 조정값이 있으면 그것, 없으면 배치 상자(흐름 글은 잰 상자) */
function editBoxOf(field: AplusReviewField, render: ModuleRender, adjust: AplusLayoutAdjust | undefined, measured: Record<string, AplusBox | null> | undefined): AplusBox | null {
  if (adjust) return adjust.bbox;
  if (!render.baseModel) return null;
  return startAplusLayoutAdjust(render.baseModel, field.fieldPath, measured?.[`text:${field.fieldPath}`])?.bbox ?? null;
}

/**
 * 공개 응답 모듈의 서버 렌더 최신성 — render.isCurrent 를 그대로 보인다(FE 판 호환 여부로 바꾸지 않는다). 개발 화면 보조 표시이며 Figma 확정 UI 가 아니다.
 * 서버 ID·state 는 개발 확인용 회색 글.
 */
function ServerRenderStatus({ slot, server }: { slot: number; server: NonNullable<AplusReviewModule['server']> }) {
  const label = server.renderIsCurrent === true ? '서버 렌더 최신' : server.renderIsCurrent === false ? (server.hasRenderResult ? '서버 렌더 갱신 전 · 이전 결과' : '서버 렌더 결과 없음') : '서버 렌더 최신 여부 모름';
  return (
    <span className="flex items-center gap-2 text-[11px] leading-[normal]">
      <span data-testid={`aplus-review-render-current-${slot}`} data-current={String(server.renderIsCurrent)} className={server.renderIsCurrent === true ? 'text-[#171717]' : 'text-[#ff6a38]'}>
        {label}
      </span>
      <span className="text-[#999]">
        모듈 {String(server.moduleId)} · state {server.state ?? '—'}
      </span>
    </span>
  );
}

/** 왼쪽 — 렌더 결과(970×300) + 별도 편집 UI 레이어 */
export function ModuleCanvas({
  render,
  zoom,
  measured,
  adjusts,
  onMeasured,
  selectedKey,
  selectedSlot,
  onSelectField,
  onClearSelection,
  onSelectModule,
  onAdjust,
  onAdjustEnd,
  registerOverlay,
  layoutEditable = true,
  interactive = true,
  showServerStatus = true,
  canvasOverlay,
  canAdjustField,
  unrenderedContent,
}: {
  render: ModuleRender;
  zoom: number;
  measured: Record<string, AplusBox | null> | undefined;
  adjusts: ReadonlyMap<string, AplusLayoutAdjust>;
  onMeasured: (slot: number, m: Record<string, AplusBox | null>) => void;
  selectedKey: AplusReviewKey | null;
  selectedSlot: number | null;
  onSelectField: (key: AplusReviewKey) => void;
  /** 글 박스가 아닌 곳을 누르면 선택 해제(PRD N5 화면정의 — 원본 규격 N5 와 같다) */
  onClearSelection: () => void;
  onSelectModule: (slot: number) => void;
  onAdjust: (key: AplusReviewKey, next: AplusLayoutAdjust) => void;
  /**
   * 조작 한 단계가 끝났다(실행 취소 이력 단위 — 원본 규격 N5 와 같다): 끌기 · 손잡이는 손을 놓을 때, [+][−] 는 한 번 누를 때.
   * cancelled = 시스템이 끌기를 취소했다(pointercancel — 이력에 남기지 않고 시작 전으로 돌린다). 없으면 알리지 않는다(개발 화면)
   */
  onAdjustEnd?: (key: AplusReviewKey, kind: 'box-move' | 'box-resize' | 'font-scale', cancelled: boolean) => void;
  registerOverlay: (key: AplusReviewKey, el: HTMLElement | null) => void;
  /** 배치 조정(끌기 · 손잡이 · [+][−]) — 실제 작업 N5 는 layoutAdjust 저장을 아직 연결하지 않아 false */
  layoutEditable?: boolean;
  /** false 면 편집 UI 레이어(클릭 영역 · 번호 · 선택 테두리 · 손잡이)를 그리지 않는다 — 제외된 모듈 */
  interactive?: boolean;
  /** 서버 렌더 최신 여부 · 서버 ID(개발 확인용 회색 글) */
  showServerStatus?: boolean;
  /** 렌더 결과 위에 얹는 표시(제외 모듈의 「저장 시 제외됩니다」 등) — 결과물(data-aplus-render-root)에 들어가지 않는다 */
  canvasOverlay?: React.ReactNode;
  /** 칸별 배치 조정 가능 여부(실제 작업 N5 — 내부 렌더가 적용하지 못하는 칸은 손잡이 · 끌기 · [+][−] 없음). 없으면 layoutEditable 을 따른다 */
  canAdjustField?: (field: AplusReviewField) => boolean;
  /**
   * 그리지 못한 모듈의 자리(실제 작업 N5) — 주면 렌더 결과와 같은 970×300 자리에 이 내용과 canvasOverlay(제외 · 되돌리기)를 그린다.
   * 없으면 지금처럼 사유 한 줄만(개발 화면)
   */
  unrenderedContent?: React.ReactNode;
}) {
  const adjustable = (f: AplusReviewField) => layoutEditable && (canAdjustField ? canAdjustField(f) : true);
  const { review, model, baseModel } = render;
  const handleMeasured = useCallback((m: Record<string, AplusBox | null>) => onMeasured(review.slot, m), [onMeasured, review.slot]);
  const drag = useRef<DragState | null>(null);
  const obstacles = useMemo(() => (model ? aplusBadgeObstacles(model) : []), [model]);

  const startOf = (f: AplusReviewField): AplusLayoutAdjust | null =>
    adjusts.get(f.key) ?? (baseModel ? startAplusLayoutAdjust(baseModel, f.fieldPath, measured?.[`text:${f.fieldPath}`]) : null);

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const delta = { x: (e.clientX - d.client.x) / zoom, y: (e.clientY - d.client.y) / zoom };
    if (d.kind === 'move') {
      if (!d.moved && Math.hypot(e.clientX - d.client.x, e.clientY - d.client.y) < DRAG_START_DISTANCE_PX) return;
      d.moved = true;
      onAdjust(d.key, moveAplusSlot(d.start, delta));
    } else {
      const next = resizeAplusSlot(d.start, d.handle, delta);
      if (next) {
        d.moved = true;
        onAdjust(d.key, next);
      }
    }
  };
  const onPointerEnd = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d?.pointerId !== e.pointerId) return;
    drag.current = null;
    if (d.moved) onAdjustEnd?.(d.key, d.kind === 'move' ? 'box-move' : 'box-resize', e.type === 'pointercancel');
  };

  return (
    <div data-testid={`aplus-review-module-${review.slot}`} data-module-id={review.server ? String(review.server.moduleId) : undefined} className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <ModuleTag n={review.moduleNumber} selected={selectedSlot === review.slot} onSelect={() => onSelectModule(review.slot)} testId={`aplus-review-module-tag-${review.slot}`} />
        {showServerStatus && review.server && <ServerRenderStatus slot={review.slot} server={review.server} />}
      </div>
      {model ? (
        <div
          className="group/module relative w-fit"
          data-testid={`aplus-review-canvas-${review.slot}`}
          onPointerDown={(e) => {
            // 칸 · 손잡이 · 글자크기 툴바가 아닌 곳(렌더 결과 빈 곳)을 누르면 선택을 푼다
            if (!(e.target as HTMLElement).closest('[data-testid^="aplus-review-hit-"], [data-testid^="aplus-review-handle-"], [data-testid="n5-font-scale-toolbar"]')) onClearSelection();
          }}
        >
          {/* 결과물 영역 — 편집 UI 가 들어가지 않는다 */}
          <div className="bg-white">
            <AplusModule model={model} resolve={review.resolve} scale={zoom} onMeasured={handleMeasured} />
          </div>
          {canvasOverlay}
          {/* 편집 UI 레이어 — 렌더 결과 위에 얹을 뿐 결과물에 포함되지 않는다 */}
          {interactive && (
          <div data-testid={`aplus-review-ui-layer-${review.slot}`} className="pointer-events-none absolute inset-0" onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}>
            {review.fields.map((f) => {
              const b = editBoxOf(f, render, adjusts.get(f.key), measured);
              if (!b) return null;
              const selected = selectedKey === f.key;
              // 피할 상자 = 템플릿 장식·이미지 + 다른 칸의 글 상자(배지가 글을 가리지 않게)
              const others = review.fields.flatMap((o) => (o.key === f.key ? [] : [editBoxOf(o, render, adjusts.get(o.key), measured)].filter((x): x is AplusBox => !!x)));
              const badge = placeAplusBadge(b, [...obstacles, ...others], BADGE_SIZE_PX / zoom);
              return (
                <div key={f.key}>
                  {/* 클릭 = 선택, 선택된 칸을 끌면 이동(슬롯 970×300 안) */}
                  <div
                    ref={(el) => registerOverlay(f.key, el)}
                    role="button"
                    tabIndex={0}
                    data-testid={`aplus-review-hit-${f.key}`}
                    data-selected={selected || undefined}
                    aria-label={`Module${review.moduleNumber} ${f.number}번 칸 선택`}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectField(f.key);
                      }
                    }}
                    onPointerDown={(e) => {
                      onSelectField(f.key);
                      if (!adjustable(f)) return;
                      const start = startOf(f);
                      if (!start) return;
                      e.currentTarget.parentElement?.parentElement?.setPointerCapture?.(e.pointerId);
                      drag.current = { kind: 'move', key: f.key, start, client: { x: e.clientX, y: e.clientY }, moved: false, pointerId: e.pointerId };
                    }}
                    className={`pointer-events-auto absolute touch-none ${selected && adjustable(f) ? 'cursor-move' : 'cursor-pointer hover:outline hover:outline-1 hover:outline-[#eaeaea]'}`}
                    style={{ left: b.x * zoom, top: b.y * zoom, width: b.w * zoom, height: b.h * zoom }}
                  />
                  <span
                    data-testid={`aplus-review-badge-${f.key}`}
                    className="pointer-events-none absolute z-10"
                    style={{ left: badge.x * zoom, top: badge.y * zoom }}
                  >
                    <BlockNumberBadge index={f.number} isSelected={selected} />
                  </span>
                  {selected && (
                    <>
                      <span
                        aria-hidden="true"
                        data-testid="aplus-review-selection-frame"
                        className="absolute z-[4] box-border border border-[#ff6a38]"
                        style={{
                          left: b.x * zoom - SELECTION_CHROME_PADDING_PX,
                          top: b.y * zoom - SELECTION_CHROME_PADDING_PX,
                          width: b.w * zoom + SELECTION_CHROME_PADDING_PX * 2,
                          height: b.h * zoom + SELECTION_CHROME_PADDING_PX * 2,
                        }}
                      />
                      {adjustable(f) && HANDLE_POSITIONS.map((h) => (
                        <span
                          key={h.key}
                          aria-hidden="true"
                          data-testid={`aplus-review-handle-${h.key}`}
                          className="pointer-events-auto absolute z-[5] box-border h-[20px] w-[8px] touch-none rounded-[2px] border border-[#ff6a38] bg-white before:absolute before:-inset-[4px]"
                          style={{
                            left: b.x * zoom - SELECTION_CHROME_PADDING_PX + (b.w * zoom + SELECTION_CHROME_PADDING_PX * 2) * h.x,
                            top: b.y * zoom - SELECTION_CHROME_PADDING_PX + (b.h * zoom + SELECTION_CHROME_PADDING_PX * 2) * h.y,
                            transform: 'translate(-50%, -50%)',
                            cursor: h.cursor,
                          }}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            const start = startOf(f);
                            if (!start) return;
                            e.currentTarget.parentElement?.parentElement?.setPointerCapture?.(e.pointerId);
                            drag.current = { kind: 'resize', key: f.key, handle: h.key, start, client: { x: e.clientX, y: e.clientY }, pointerId: e.pointerId };
                          }}
                        />
                      ))}
                      {adjustable(f) && (
                      <div
                        ref={revealToolbar}
                        className="pointer-events-auto absolute z-20"
                        onPointerDown={(e) => e.stopPropagation()}
                        style={{ left: b.x * zoom - SELECTION_CHROME_PADDING_PX + FONT_TOOLBAR_OFFSET_PX.left, top: b.y * zoom - SELECTION_CHROME_PADDING_PX - FONT_TOOLBAR_OFFSET_PX.top }}
                      >
                        {(() => {
                          const cur = startOf(f);
                          return (
                            <BlockFontScaleToolbar
                              showTail
                              canIncrease={!!cur && canStepAplusSlotFont(cur, 'increase')}
                              canDecrease={!!cur && canStepAplusSlotFont(cur, 'decrease')}
                              onIncrease={() => {
                                const next = cur && stepAplusSlotFont(cur, 'increase');
                                if (next) {
                                  onAdjust(f.key, next);
                                  onAdjustEnd?.(f.key, 'font-scale', false);
                                }
                              }}
                              onDecrease={() => {
                                const next = cur && stepAplusSlotFont(cur, 'decrease');
                                if (next) {
                                  onAdjust(f.key, next);
                                  onAdjustEnd?.(f.key, 'font-scale', false);
                                }
                              }}
                            />
                          );
                        })()}
                      </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
          )}
        </div>
      ) : unrenderedContent !== undefined ? (
        <div
          className="group/module relative w-fit"
          data-testid={`aplus-review-unrendered-${review.slot}`}
        >
          <div className="overflow-hidden border border-[#eaeaea] bg-white" style={{ width: APLUS_SLOT_BOUNDS.width * zoom, height: APLUS_SLOT_BOUNDS.height * zoom }}>
            <div className="flex h-full flex-col justify-center gap-2 px-8">
              <p data-testid={`aplus-review-unrenderable-${review.slot}`} className="text-[12px] text-[#999]">
                그리지 않는 모듈 — {render.reason}
              </p>
              {unrenderedContent}
            </div>
          </div>
          {canvasOverlay}
        </div>
      ) : (
        <p data-testid={`aplus-review-unrenderable-${review.slot}`} className="text-[12px] text-[#999]">
          그리지 않는 모듈 — {render.reason}
        </p>
      )}
    </div>
  );
}

export function SourceCard({
  fieldKey,
  index,
  blockKey,
  detail,
  status,
  blockLabel,
  missingNote,
}: {
  fieldKey: string;
  index: number;
  blockKey: string;
  detail: AplusDevSourceDetail | undefined;
  status?: 'missing' | 'linked';
  /** 출처 표시 — 기본은 개발 fixture 의 AI 블록 키 */
  blockLabel?: string;
  /** 원문이 없을 때의 사유(공개 응답 — /blocks 미수신 · /blocks 에 없음) */
  missingNote?: string;
}) {
  const [open, setOpen] = useState(false);
  const href = aplusEvidenceHref(detail?.evidence?.evidenceUrl);
  return (
    <div data-testid={`aplus-review-source-${fieldKey}-${index}`} data-source-status={status} className="flex flex-col gap-1 rounded-[6px] border border-[#eaeaea] bg-white px-5 py-4 leading-[normal]">
      {/* 원문 쪽 판정(Figma 1860:47056) — 번역문 칸의 칩과 섞지 않는다 */}
      {detail && detail.sourceSignals.length > 0 && (
        <div data-testid={`aplus-review-source-signals-${fieldKey}-${index}`} className="mb-2 flex flex-wrap gap-1">
          {detail.sourceSignals.map((s) => (
            <StatusTag key={s.label} tone="neutral">
              {s.label}
            </StatusTag>
          ))}
        </div>
      )}
      <p className="text-[12px] font-light tracking-[-0.04em] text-[#999]">원문 {index + 1}</p>
      <p className={`text-[14px] tracking-[-0.01em] ${detail?.sourceText ? 'text-[#171717]' : 'text-[#999]'}`}>{detail?.sourceText ?? `원문 데이터 미확보${missingNote ? ` — ${missingNote}` : ''}`}</p>
      <p className="text-[11px] font-light tracking-[-0.02em] text-[#999]">{blockLabel ?? `출처 블록 ${blockKey}`}</p>
      {open && (
        <div data-testid={`aplus-review-source-detail-${fieldKey}-${index}`} className="mt-2 flex flex-col gap-1">
          <p className="text-[12px] font-light tracking-[-0.04em] text-[#999]">1차 번역</p>
          <p className={`text-[14px] tracking-[-0.01em] ${detail?.firstTranslation ? 'text-[#707070]' : 'text-[#999]'}`}>{detail?.firstTranslation ?? '데이터 미확보'}</p>
          <p className="mt-2 text-[12px] font-light tracking-[-0.04em] text-[#999]">번역근거</p>
          {/* 실제 출처 블록 — 원본 규격 N5 번역근거와 같은 표시(lib/n5/translation-basis.ts). 근거가 없으면 「—」(지어내지 않는다) */}
          {detail?.translationBasis !== undefined ? (
            <TranslationBasisContent
              basis={detail.translationBasis}
              testId={`aplus-review-evidence-${fieldKey}-${index}`}
              failure={detail.basisFailure ?? null}
            />
          ) : detail?.evidence?.reason ? (
            <p className="text-[14px] tracking-[-0.01em] text-[#171717]">{detail.evidence.reason}</p>
          ) : (
            <p data-testid={`aplus-review-evidence-empty-${fieldKey}-${index}`} className="text-[14px] text-[#999]">—</p>
          )}
          {detail?.translationBasis === undefined && (detail?.evidence?.basisArticle || href) && (
            <p className="text-[12px] font-light tracking-[-0.04em] text-[#999]">
              {detail?.evidence?.basisArticle}
              {href && (
                <>
                  {' '}
                  <a href={href} target="_blank" rel="noopener noreferrer" data-testid={`aplus-review-evidence-link-${fieldKey}-${index}`} className="font-normal text-[#999] underline hover:text-[#171717]">
                    [보기]
                  </a>
                </>
              )}
            </p>
          )}
        </div>
      )}
      <button
        type="button"
        aria-expanded={open}
        data-testid={`aplus-review-source-toggle-${fieldKey}-${index}`}
        onClick={() => setOpen((v) => !v)}
        className="mt-1 w-fit text-[12px] font-light tracking-[-0.04em] text-[#999]"
      >
        {open ? '원문만 보기 ⌃' : '원문 번역 · 근거 보기 ⌄'}
      </button>
    </div>
  );
}

/** 오른쪽 — 칸 하나(번호 · 번역문 칩 · 로컬 번역문 칸 · [확인] · 연결 원문 카드) */
function FieldRow({
  field,
  value,
  diags,
  charInfo,
  annotation,
  devNotice,
  adjusted,
  textOverlap,
  requiredEmpty,
  selected,
  renderIsCurrent,
  onSelect,
  onChange,
  registerRow,
}: {
  field: AplusReviewField;
  value: string;
  diags: AplusDiagnostic[];
  charInfo: { chars: number; templateLimit: number | null; guideLimit: number | null } | undefined;
  annotation: AplusDevFieldAnnotation | undefined;
  devNotice: string | null;
  adjusted: boolean;
  /** 같은 모듈의 다른 글과 겹침(lib/aplus/overlap.ts — 잰 글 상자 기준). 저장을 막지 않는다 */
  textOverlap: boolean;
  /** 필수 칸이 비어 있음(F-CH-10) — 저장된 값이 빈 것과 저장하지 않은 수정으로 비운 것을 구분한다 */
  requiredEmpty: 'saved' | 'draft' | null;
  selected: boolean;
  /** 공개 응답 — 모듈 render.isCurrent(서버 값 그대로) */
  renderIsCurrent?: boolean | null;
  onSelect: () => void;
  onChange: (text: string) => void;
  registerRow: (el: HTMLElement | null) => void;
}) {
  const dirty = value !== field.text;
  const server = field.server;
  // 공개 응답: 넘침은 서버 render.result.overflow[textSlotId] · 개발 fixture: FE 측정 진단
  const overflow = server ? server.overflow === true : diags.some((d) => d.code === 'text_overflow' || d.code === 'module_boundary');
  // 공개 응답: 칸 signals 는 check.state=settled 일 때만 최신 검사 결과로 보인다
  const signals = server ? (server.signalsCurrent ? toSignalBadges(server.signals as ApiReviewSignal[], { ruleOnly: true }) : []) : (annotation?.translationSignals ?? []).map(toDevBadge);
  return (
    <li ref={registerRow} data-testid={`aplus-review-field-${field.key}`} data-selected={selected || undefined} className="relative flex scroll-mt-12 scroll-mb-[72px] flex-col gap-1">
      <div className="mb-1 flex items-center justify-between">
        <BlockNumberBadge index={field.number} isSelected={selected} />
        {(dirty || adjusted) && (
          <span role="status" data-testid={`aplus-review-unsaved-${field.key}`} className="text-[12px] leading-[normal] tracking-[-0.24px] text-[#ff6a38]">
            저장하지 않은 수정 <span className="text-[#999]">· 로컬 미리보기에만 반영{adjusted ? ' · 배치 조정' : ''}</span>
          </span>
        )}
      </div>
      {/* 번역문 쪽 규제 신호 — 섹션 방식과 같은 SignalRows. 번호 아래 · 회색 입력 칸 바로 위, 배지마다 한 줄 */}
      {signals.length > 0 && (
        <div data-testid={`aplus-review-translation-signals-${field.key}`} className="mt-2 mb-1">
          <SignalRows badges={signals} testIdPrefix={`aplus-review-signal-${field.key}`} />
        </div>
      )}
      <div onClick={onSelect} className={`rounded-[6px] bg-[#f5f5f5] p-5 ${selected ? 'outline outline-1 outline-[#ff6a38]' : ''}`}>
        <textarea
          data-testid={`aplus-review-editor-${field.key}`}
          aria-label={`${field.number}번 칸 번역문`}
          value={value}
          placeholder="번역문을 입력해 주세요."
          aria-invalid={requiredEmpty ? true : undefined}
          onChange={(e) => onChange(e.target.value)}
          onFocus={onSelect}
          rows={3}
          className="block w-full resize-none bg-transparent text-[16px] leading-[normal] tracking-[-0.03em] text-[#171717] outline-none placeholder:text-[#999] [field-sizing:content]"
        />
        <div className="mt-[60px] flex items-end justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            {requiredEmpty && (
              <span data-testid={`aplus-review-required-empty-${field.key}`} data-source={requiredEmpty}>
                <CellFailureMessage kind="requiredEmpty" />
              </span>
            )}
            {annotation?.verifyFailed && (
              <span data-testid={`aplus-review-verify-failed-${field.key}`}>
                <CellFailureMessage kind="verify" />
              </span>
            )}
            {overflow && (
              <span data-testid={`aplus-review-overflow-${field.key}`}>
                <CellFailureMessage kind="overflow" />
              </span>
            )}
            {textOverlap && (
              <span data-testid={`aplus-review-overlap-${field.key}`}>
                <CellFailureMessage kind="textOverlap" />
              </span>
            )}
            {server && overflow && (renderIsCurrent !== true || !server.overflowForInput || dirty) && (
              <p data-testid={`aplus-review-overflow-stale-${field.key}`} className="text-[11px] leading-[normal] text-[#999]">
                {renderIsCurrent !== true ? '이전 서버 렌더 결과 기준' : '로컬 수정 전 서버 렌더 결과 기준'}
              </p>
            )}
            {server && (
              // 공개 응답 검사 상태 — 서버 check 를 그대로 보인다(개발 화면 보조 표시 · Figma 확정 UI 아님)
              <p data-testid={`aplus-review-check-${field.key}`} data-check={server.check ? (server.check.state ?? 'unknown') : 'null'} className="text-[11px] leading-[normal] text-[#707070]">
                {server.check ? (server.check.state ? CHECK_LABEL[server.check.state] : `알 수 없는 검사 상태(${server.check.rawState ?? '—'})`) : '검사 정보 없음'}
                {!server.signalsCurrent && server.signals.length > 0 ? ` · 신호 ${server.signals.length}건은 최신 검사 결과가 아니라 표시하지 않음` : ''}
              </p>
            )}
            {server && (
              <p data-testid={`aplus-review-server-${field.key}`} className="text-[11px] leading-[normal] text-[#999]">
                서버 칸 {String(server.textSlotId)} · revision {server.revision ?? '—'}
                {server.edited ? ' · 사용자수정' : ''} · textOrigin {server.textOrigin ?? '—'}
              </p>
            )}
            {charInfo && (
              // 개발 확인용 — N5 화면에 띄우지 않는 정보(docs/ai/aplus.md 4.4)라 개발 화면에서만 회색 보조 글로 둔다
              <p data-testid={`aplus-review-chars-${field.key}`} className="text-[11px] leading-[normal] text-[#999]">
                개발 확인: {charInfo.chars}자 · 권장 {charInfo.templateLimit ?? '미정'} · 가이드 상한 {charInfo.guideLimit ?? '—'}
              </p>
            )}
            {annotation && devNotice && (
              <p data-testid={`aplus-review-dev-annotation-${field.key}`} className="text-[11px] leading-[normal] text-[#7c3aed]">
                개발용 예시 표시 — AI 판정·검사 결과 아님
              </p>
            )}
          </div>
          <button
            type="button"
            disabled
            title="개발 화면 — 저장 API 미연결"
            data-testid={`aplus-review-confirm-${field.key}`}
            className="flex h-6 shrink-0 items-center justify-center rounded-[4px] bg-white px-2.5 text-[12px] leading-[normal] tracking-[-0.02em] text-[#999] disabled:cursor-not-allowed"
          >
            확인
          </button>
        </div>
      </div>
      {field.sources.length === 0 ? (
        <div data-testid={`aplus-review-no-source-${field.key}`} className="rounded-[6px] border border-[#eaeaea] bg-white px-5 py-4 text-[12px] leading-[normal] text-[#999]">
          블록에서 오지 않은 문구(규격 고정 라벨 등) — 연결된 원문이 없습니다
        </div>
      ) : (
        field.sources.map((s, i) =>
          server ? (
            <SourceCard
              key={s.blockKey}
              fieldKey={field.key}
              index={i}
              blockKey={s.blockKey}
              status={s.sourceStatus}
              detail={s.linked ? linkedSourceDetail(s.linked) : undefined}
              blockLabel={`출처 블록 #${s.blockKey}${s.linked?.revision != null ? ` · revision ${s.linked.revision}` : ''}`}
              missingNote={s.missingReason === 'not-in-blocks' ? '/blocks 에 이 블록이 없음' : s.missingReason === 'blocks-not-loaded' ? '/blocks 미수신' : undefined}
            />
          ) : (
            <SourceCard key={s.blockKey} fieldKey={field.key} index={i} blockKey={s.blockKey} detail={annotation?.sources.get(s.blockKey)} />
          ),
        )
      )}
    </li>
  );
}

/** 개발용 규제 표시 데이터 → 섹션 방식과 같은 배지 데이터 */
function toDevBadge(s: AplusDevSignal): SignalBadge {
  return { code: 'prohibited_expression', label: s.label, reason: s.reason, basisArticle: null, evidenceUrl: null, taskId: null, retryable: null, regulationVerdict: s.regulationVerdict, judgment: null, undeterminedReason: null, judgmentReason: null, unverifiedConditions: [] };
}

type ReviewSource =
  | { kind: 'ai' | 'fe-dev'; review: AplusReviewModel; referencedSections: string[] }
  | { kind: 'api-mock'; review: AplusReviewModel; referencedSections: string[]; notice: string; resultId: string | number | null; compatibility: AplusCompatibility; issues: string[] };

const EMPTY_REVIEW: AplusReviewModel = { modules: [], emptySlots: [], invalidSlots: [] };

function readReviewSource(fixture: (typeof FIXTURES)[number]): ReviewSource {
  if (fixture.kind === 'api-mock') {
    const mock = parseAplusApiMock(fixture.raw);
    if (!mock) return { kind: 'api-mock', review: EMPTY_REVIEW, referencedSections: [], notice: '', resultId: null, compatibility: { status: 'unknown', problems: [], specMatches: false }, issues: ['Mock 표시(_mock)가 없는 문서 — 읽지 않음'] };
    const result = parseAplusPublicResult(mock.aplus);
    const compatibility = checkAplusRenderCompatibility(readAplusJobVersions(mock.jobAplus), RENDER_BUNDLE);
    return {
      kind: 'api-mock',
      review: buildAplusPublicReviewModel(result, APLUS_SPEC, compatibility, mock.blocks),
      referencedSections: [],
      notice: mock.notice,
      resultId: result.resultId,
      compatibility,
      issues: [...result.issues, ...result.modules.flatMap((m) => m.issues.map((i) => `모듈 ${m.moduleId}: ${i}`))],
    };
  }
  const plan = adaptAplusPlan(fixture.raw, APLUS_SPEC);
  // 대조용 원본 — 이 입력에 N3 포함 섹션 목록·원본 이미지가 없다. 구성에 쓰인 섹션 키만 처음 나온 순서로 참고 표시한다(원본 순서라고 단정하지 않음)
  return { kind: fixture.kind, review: buildAplusReviewModel(plan, APLUS_SPEC), referencedSections: [...new Set(plan.slots.flatMap((s) => s.sources))] };
}

/** API Mock 안내 — Mock 임을 밝히고 결과 판·판 호환·읽기 문제를 보인다 */
function ApiMockBanner({ source }: { source: Extract<ReviewSource, { kind: 'api-mock' }> }) {
  const c = source.compatibility;
  return (
    <div data-testid="aplus-review-api-mock-banner" className="flex max-w-[720px] flex-col gap-0.5 text-[11px] leading-[normal] text-[#707070]">
      <p className="text-[#5b21b6]">{source.notice}</p>
      <p>
        결과 판 {source.resultId === null ? '없음(null)' : String(source.resultId)} ·{' '}
        <span data-testid="aplus-review-compat" data-status={c.status}>
          FE 렌더러 판 {c.status === 'compatible' ? '호환' : c.status === 'mismatch' ? `불일치 — 그리지 않음(${c.problems.join(' / ')})` : `정보 없음 — 그리지 않음(${c.problems.join(' / ')})`}
        </span>
        {' '}· 서버 render.isCurrent 는 판 호환과 별개로 그대로 표시
      </p>
      {source.issues.length > 0 && <p data-testid="aplus-review-api-issues">응답 읽기 문제: {source.issues.join(' / ')}</p>}
    </div>
  );
}

export function AplusReviewScreen({ initialFixture }: { initialFixture: string }) {
  const [fixtureId, setFixtureId] = useState(FIXTURES.some((f) => f.id === initialFixture) ? initialFixture : 'GS-01');
  const fixture = FIXTURES.find((f) => f.id === fixtureId)!;
  const source = useMemo(() => readReviewSource(fixture), [fixture]);
  const review = source.review;
  const annotations: AplusDevAnnotations | null = useMemo(() => {
    const parsed = parseAplusDevAnnotations(APLUS_FE_DEV_REVIEW_ANNOTATIONS[fixtureId]);
    return parsed && parsed.fixture === fixtureId ? parsed : null;
  }, [fixtureId]);
  const [edits, setEdits] = useState<Map<string, string>>(new Map());
  const [adjusts, setAdjusts] = useState<Map<string, AplusLayoutAdjust>>(new Map());
  const [viewMode, setViewMode] = useState<N5ViewMode>('translated');
  const [zoom, setZoom] = useState(1);
  const [selectedKey, setSelectedKey] = useState<AplusReviewKey | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<number | null>(review.modules[0]?.slot ?? null);
  const [measuredBySlot, setMeasuredBySlot] = useState<Record<number, Record<string, AplusBox | null>>>({});
  const overlayRefs = useRef(new Map<string, HTMLElement>());
  const rowRefs = useRef(new Map<string, HTMLElement>());

  const renders: ModuleRender[] = useMemo(
    () =>
      review.modules.map((m) => {
        // 공개 응답 모듈은 서버 ID 칸 키 · 판 불일치·미확정 계약이면 그리지 않는다(현재 판으로 대체하지 않음)
        if (m.server?.renderBlocked) return { review: m, baseModel: null, model: null, reason: m.server.renderBlocked };
        const keyOf = m.server ? aplusReviewKeyOf(m) : undefined;
        const r = buildAplusModule(APLUS_SPEC, applyAplusTextEdits(m.slot, m.module, edits, keyOf), m.resolve);
        if (r.status !== 'ok') return { review: m, baseModel: null, model: null, reason: r.reason };
        return { review: m, baseModel: r.model, model: applyAplusLayoutAdjusts(m.slot, r.model, adjusts, keyOf), reason: null };
      }),
    [review, edits, adjusts],
  );

  // 같은 모듈 글끼리 겹침(PM 12-02) — 그린 모듈의 잰 글 상자만 본다. 다른 모듈끼리는 비교하지 않는다.
  // 개발 화면에는 모듈 제외 상태(계약)가 없어 excluded=false 로 둔다(추정하지 않음)
  const textOverlaps = useMemo(
    () =>
      aplusTextOverlaps(
        renders.flatMap((r) =>
          r.model
            ? [
                {
                  moduleNumber: r.review.moduleNumber,
                  excluded: false,
                  texts: r.review.fields.map((f) => ({ key: f.key, number: f.number, box: measuredBySlot[r.review.slot]?.[`text:${f.fieldPath}`] ?? null })),
                },
              ]
            : [],
        ),
      ),
    [renders, measuredBySlot],
  );

  const requiredEmpty = useMemo(() => aplusRequiredEmptyFields(review, APLUS_SPEC, edits), [review, edits]);
  const requiredEmptyByKey = new Map(requiredEmpty.map((r) => [r.key, r.source]));
  const isSaveBlocked = requiredEmpty.length > 0;

  const onMeasured = useCallback((slot: number, m: Record<string, AplusBox | null>) => setMeasuredBySlot((prev) => ({ ...prev, [slot]: m })), []);
  const onAdjust = useCallback((key: AplusReviewKey, next: AplusLayoutAdjust) => setAdjusts((prev) => new Map(prev).set(key, next)), []);

  const selectField = (key: AplusReviewKey, from: 'left' | 'right') => {
    setSelectedKey(key);
    setSelectedSlot(review.modules.find((m) => m.fields.some((f) => f.key === key))?.slot ?? null);
    // 반대편을 보이는 자리로 옮긴다(포커스는 옮기지 않는다)
    const target = from === 'left' ? rowRefs.current.get(key) : overlayRefs.current.get(key);
    target?.scrollIntoView({ block: 'nearest' });
  };

  // 모듈 선택(F-CFM-13 · 섹션↔모듈 연동) — 반대편의 같은 모듈(왼쪽 캔버스 모듈 ↔ 오른쪽 검수 묶음)을 보이는 자리로 옮긴다(포커스는 옮기지 않는다).
  // 다른 모듈의 칸이 선택돼 있으면 푼다 — 선택 칸과 선택 모듈이 서로 다른 모듈을 가리키지 않게. 모듈은 slot(구성 자리)으로만 찾는다(표시 번호와 섞지 않는다)
  const selectModule = (slot: number, from: 'left' | 'right') => {
    setSelectedSlot(slot);
    setSelectedKey((key) => (key && review.modules.find((m) => m.slot === slot)?.fields.some((f) => f.key === key) ? key : null));
    const testId = from === 'left' ? `aplus-review-group-${slot}` : `aplus-review-module-${slot}`;
    document.querySelector(`[data-testid="${testId}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  // 작업(fixture)을 바꾸면 이전 작업의 편집 · 선택 · 측정과 함께 보기 위치(두 보기의 스크롤 — scrollEpoch 로 새로 그림) · 배율 · 보기도 처음으로 돌린다
  const [scrollEpoch, setScrollEpoch] = useState(0);
  const changeFixture = (id: string) => {
    setFixtureId(id);
    setScrollEpoch((n) => n + 1);
    setZoom(1);
    setViewMode('translated');
    setEdits(new Map());
    setAdjusts(new Map());
    setSelectedKey(null);
    setSelectedSlot(null);
    setMeasuredBySlot({});
  };

  const referencedSections = source.referencedSections;

  return (
    <div className="relative flex h-screen flex-col bg-white" data-testid="aplus-review-screen">
      <JobHeader step="N5" />
      <div className="flex min-h-0 flex-1 bg-white">
        <S0Rail currentStep="N5" />
        <div className="flex h-full min-h-0 min-w-0 flex-1 gap-[clamp(24px,calc((100vw_-_1440px)_*_0.06_+_24px),52px)] pr-[clamp(32px,calc((100vw_-_1440px)_*_0.06_+_32px),60px)] pl-[clamp(0px,calc(6.25vw_-_80px),40px)]">
          {/* 왼쪽 작업 영역(Figma 회색 workspace) */}
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[#f5f5f5] pt-[96px]">
            {/* 작업 정보·개발 안내 줄 — 스크롤 영역 위에 고정(겹쳐 놓지 않는다) */}
            <div className="flex shrink-0 items-start justify-between gap-4 pr-6 pl-8">
              <div className="flex flex-col gap-1">
                {/* 작업 정보 태그 자리(Figma 「미국 · 아마존 · OTC 의약품 · 선크림」) — 개발 fixture 에 작업 데이터가 없어 비운다 */}
                <p data-testid="aplus-review-job-tags" className="flex h-7 items-center text-[12px] leading-[14px] text-[#999]">
                  작업 정보 태그 — 작업 데이터 없음(개발용 fixture)
                </p>
                <div data-testid="aplus-review-dev-banner" className="flex flex-wrap items-center gap-2 text-[11px] leading-[normal] text-[#707070]">
                  <span className="rounded-[4px] border border-[#7c3aed] px-1.5 py-0.5 text-[#5b21b6]">개발 화면</span>
                  <span>로컬 편집·배치 조정만 · 서버 저장·규제 재검사 미연결 · {source.kind === 'api-mock' ? '이미지는 Mock data URL(서버 appliedFit 적용)' : '이미지는 placeholder'}</span>
                  <select
                    aria-label="fixture"
                    data-testid="aplus-review-fixture"
                    value={fixtureId}
                    onChange={(e) => changeFixture(e.target.value)}
                    className="rounded border border-[#eaeaea] bg-white px-1 py-0.5 text-[11px]"
                  >
                    {FIXTURES.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.id}
                        {FIXTURE_LABEL[f.kind]}
                      </option>
                    ))}
                  </select>
                </div>
                {source.kind === 'api-mock' && <ApiMockBanner source={source} />}
              </div>
              <div className="pt-2">
                <ZoomControls
                  zoom={zoom}
                  onZoomIn={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
                  onZoomOut={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
                  onSetZoom={(z) => setZoom(clampZoom(z))}
                />
              </div>
            </div>
            {/* 번역 후 · 번역 전 — 둘 다 그려 두고 하나만 보인다(보기마다 스크롤 위치를 기억 · 위치 동기화 없음) */}
            <div key={`translated-${scrollEpoch}`} data-testid="aplus-review-scroll-translated" hidden={viewMode !== 'translated'} className="pix-hover-scroll min-h-0 flex-1 overflow-auto px-12 pt-6 pb-24">
              <div className="flex flex-col gap-4">
                {renders.map((r) => (
                  <ModuleCanvas
                    key={r.review.slot}
                    render={r}
                    zoom={zoom}
                    measured={measuredBySlot[r.review.slot]}
                    adjusts={adjusts}
                    onMeasured={onMeasured}
                    selectedKey={selectedKey}
                    selectedSlot={selectedSlot}
                    onSelectField={(k) => selectField(k, 'left')}
                    onClearSelection={() => setSelectedKey(null)}
                    onSelectModule={(slot) => selectModule(slot, 'left')}
                    onAdjust={onAdjust}
                    registerOverlay={(k, el) => (el ? overlayRefs.current.set(k, el) : overlayRefs.current.delete(k))}
                  />
                ))}
                {source.kind === 'api-mock' && source.resultId === null && (
                  <p data-testid="aplus-review-no-result" className="text-[13px] text-[#707070]">
                    A+ 결과 없음 — 서버에 만들어진 결과 판이 없습니다(resultId null · 모듈 0개)
                  </p>
                )}
                {(review.omittedPositions ?? []).map((o) => (
                  <p key={o.position} data-testid={`aplus-review-omitted-${o.position}`} className="text-[12px] text-[#999]">
                    구성 자리 {o.position}({APLUS_SPEC.slots[String(o.position)]?.name_ko ?? '—'}) 생략 — 사유 {o.reason ?? '없음'}
                  </p>
                ))}
                {review.emptySlots.length > 0 && (
                  <p data-testid="aplus-review-empty-slots" className="text-[12px] text-[#999]">
                    빈 구성 자리 {review.emptySlots.join(', ')} — 모듈을 만들지 않습니다
                  </p>
                )}
                {review.invalidSlots.map((s) => (
                  <p key={s.slot} data-testid={`aplus-review-invalid-${s.slot}`} className="text-[12px] text-red-500">
                    구성 자리 {s.slot} 규격 오류 — {s.reasons.join(' / ')}
                  </p>
                ))}
              </div>
            </div>
            <div key={`original-${scrollEpoch}`} data-testid="aplus-review-scroll-original" hidden={viewMode !== 'original'} className="pix-hover-scroll min-h-0 flex-1 overflow-auto px-12 pt-6 pb-24">
              {/* 대조용 원본(PRD F-CFM-01 · F-CRP-01a) — N3 에서 제외되지 않은 원본 섹션을 원본 순서대로. A+ 모듈 위치와 맞추지 않는다.
                  이미지 칸의 크롭을 원본 전체 대신 쓰지 않는다 */}
              <div data-testid="aplus-review-original-viewer" className="flex w-fit flex-col gap-3 rounded-[6px] border border-dashed border-[#cfcfcf] bg-white px-8 py-10" style={{ width: 970 * zoom }}>
                <p className="text-[14px] text-[#707070]">대조용 원본 — N3 포함 섹션 목록·원본 이미지 미확보</p>
                <p className="text-[12px] text-[#999]">N3 에서 제외되지 않은 원본 섹션을 원본 순서대로 보여 주는 자리입니다. A+ 결과와 위치를 맞추지 않습니다.</p>
                {referencedSections.length > 0 && (
                  <p data-testid="aplus-review-original-referenced" className="text-[11px] text-[#999]">
                    참고 — 이 구성에 쓰인 섹션 키(처음 나온 순서, 원본 순서 아님): {referencedSections.join(', ')}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* 오른쪽 패널 — 원본 규격 N5Panel 과 같은 폭·여백 */}
          <div
            data-testid="aplus-review-panel"
            className="flex h-full w-[var(--n5-panel-width)] shrink-0 flex-col pt-[calc(72px+clamp(16px,2.22vh,24px))] pb-[clamp(32px,5.56vh,60px)] [--n5-panel-width:clamp(360px,calc(100vw_-_1007px),433px)]"
          >
            <div className="flex shrink-0 items-center justify-between pb-[clamp(16px,2.59vh,28px)]">
              <h2 className="text-[18px] leading-[normal] font-medium tracking-[-0.03em] text-[#171717]">번역문 확인 및 수정</h2>
              <ViewModeToggle mode={viewMode} onChange={setViewMode} />
            </div>
            <div className="relative flex min-h-0 flex-1">
              <div className="pix-hover-scroll -mr-1.5 min-h-0 flex-1 overflow-auto">
                <div className="flex w-[var(--n5-panel-width)] min-w-0 flex-col gap-6 pb-[72px] break-words">
                  {renders.map((r) => {
                    const model = r.model;
                    const measured = measuredBySlot[r.review.slot];
                    const diags = model && measured ? aplusVisualDiagnostics(model, measured) : [];
                    const counts = model ? aplusCharCounts(APLUS_SPEC, applyAplusTextEdits(r.review.slot, r.review.module, edits, r.review.server ? aplusReviewKeyOf(r.review) : undefined), model) : [];
                    return (
                      <section key={r.review.slot} data-testid={`aplus-review-group-${r.review.slot}`} className="flex flex-col">
                        <div className="sticky top-0 z-10 flex items-center gap-3 bg-white pb-4">
                          <ModuleTag n={r.review.moduleNumber} selected={selectedSlot === r.review.slot} onSelect={() => selectModule(r.review.slot, 'right')} testId={`aplus-review-group-tag-${r.review.slot}`} />
                          {/* 모듈 유형명(우측 검수 UI 전용) — 고정 규격 slots[position].name_ko. 규격 판이 달라 이름을 정할 수 없으면 이름 대신 개발 안내 */}
                          {r.review.displayName ? (
                            <p data-testid={`aplus-review-group-name-${r.review.slot}`} className="text-[16px] leading-[normal] tracking-[-0.03em] text-[#171717]">
                              {r.review.displayName}
                            </p>
                          ) : (
                            <p data-testid={`aplus-review-group-name-missing-${r.review.slot}`} className="text-[11px] leading-[normal] text-[#999]">
                              유형명 확인 불가 — 작업 규격 판이 FE 규격과 다르거나 규격에 없는 구성 자리
                            </p>
                          )}
                        </div>
                        <ul className="flex flex-col gap-6">
                          {r.review.fields.map((f) => (
                            <FieldRow
                              key={f.key}
                              field={f}
                              value={edits.get(f.key) ?? f.text}
                              diags={diags.filter((d) => d.field === f.fieldPath)}
                              charInfo={counts.find((c) => c.field === f.fieldPath)}
                              annotation={annotations?.fields.get(f.key)}
                              devNotice={annotations?.notice ?? null}
                              adjusted={adjusts.has(f.key)}
                              textOverlap={textOverlaps.has(f.key)}
                              requiredEmpty={requiredEmptyByKey.get(f.key) ?? null}
                              selected={selectedKey === f.key}
                              renderIsCurrent={r.review.server?.renderIsCurrent}
                              onSelect={() => selectField(f.key, 'right')}
                              onChange={(text) => setEdits((prev) => new Map(prev).set(f.key, text))}
                              registerRow={(el) => (el ? rowRefs.current.set(f.key, el) : rowRefs.current.delete(f.key))}
                            />
                          ))}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              </div>
              {/* 아래 페이드 — 원본 규격 N5 패널(Figma 1069:10284 높이 72) */}
              <div aria-hidden="true" className="pointer-events-none absolute right-0 bottom-0 left-0 h-[72px] bg-gradient-to-b from-white/0 to-white" />
            </div>
            <div className="flex shrink-0 flex-col gap-1">
              {/* 저장 차단 안내 — 원본 규격 N5 와 같은 행(위치 · 상태 · 안내). 시안 「공란」 */}
              {requiredEmpty.length > 0 && (
                <div data-testid="aplus-review-block-notice" role="status" className="mb-2 pix-hover-scroll flex max-h-[68px] flex-col gap-1 leading-[normal]">
                  {requiredEmpty.map((r) => (
                    <div key={r.key} data-testid={`aplus-review-block-row-${r.key}`} className="flex items-center gap-4 text-[12px]">
                      <div className="flex shrink-0 items-center gap-3">
                        <span className="w-[44px] shrink-0 font-light tracking-[-0.48px] whitespace-nowrap text-[#707070]">
                          모듈 {r.moduleNumber} -{r.number}
                        </span>
                        <span className="w-[120px] shrink-0 tracking-[-0.24px] text-[#ff6a38]">공란</span>
                      </div>
                      <span className="min-w-0 font-light tracking-[-0.48px] break-keep text-[#171717]">
                        필수 번역문이 비어 있습니다.
                        <br />
                        입력하거나 모듈을 제외해 주세요
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {/* 저장 API 가 연결되지 않아 늘 비활성이다. 확정 차단(공란)은 원본 규격 N5 의 회색 비활성 모양으로 구분한다 */}
              <button
                type="button"
                disabled
                data-testid="aplus-review-save"
                data-blocked={isSaveBlocked ? 'required-empty' : undefined}
                title={isSaveBlocked ? '비어 있는 필수 칸을 채우거나 모듈을 제외하면 저장할 수 있습니다.' : '개발 화면 — 저장 API 미연결'}
                className={`h-[45px] w-full rounded-[6px] text-[14px] font-medium tracking-[-0.03em] ${isSaveBlocked ? 'bg-[#f5f5f5] text-[#999]' : 'bg-[#171717] text-white opacity-40'}`}
              >
                저장하러 가기
              </button>
              <p className="text-center text-[11px] text-[#999]">개발 화면 — 저장 API 미연결(로컬 편집·배치 조정은 새로고침하면 사라집니다)</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
