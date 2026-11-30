'use client';

import { useCallback, useMemo, useRef, useState } from 'react';

import { AplusModule } from '@/app/_components/aplus/aplus-module';
import { BlockNumberBadge, CellFailureMessage } from '@/app/jobs/[jobId]/_components/n5/n5-panel';
import { StatusTag, VerdictBadge } from '@/app/jobs/[jobId]/_components/n5/n5-section-status';
import { BlockFontScaleToolbar, ViewModeToggle, ZoomControls } from '@/app/jobs/[jobId]/_components/n5/n5-toolbar';
import { JobHeader } from '@/app/jobs/_components/job-header';
import { S0Rail } from '@/app/jobs/_components/s0-rail';
import { type AplusDiagnostic, aplusCharCounts, aplusVisualDiagnostics } from '@/lib/aplus/diagnostics';
import { type AplusBox, type AplusRenderModel, buildAplusModule } from '@/lib/aplus/layout';
import { adaptAplusPlan } from '@/lib/aplus/plan-adapter';
import {
  type AplusLayoutAdjust,
  type AplusReviewField,
  type AplusReviewKey,
  type AplusReviewModule,
  aplusBadgeObstacles,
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
import { type AplusDevAnnotations, type AplusDevFieldAnnotation, aplusEvidenceHref, parseAplusDevAnnotations } from '@/lib/aplus/review-annotations';
import { APLUS_DEV_FIXTURES, APLUS_FE_DEV_FIXTURES, APLUS_FE_DEV_REVIEW_ANNOTATIONS, APLUS_SPEC } from '@/lib/aplus/spec-source';
import type { ResizeHandle } from '@/lib/n5/layout-edit';
import type { N5ViewMode } from '@/lib/n5/viewport';

// ─────────────────────────────────────────────────────────────────
// N5 A+ 모듈 검수 — 개발 화면(/spike/aplus-render?view=review, dev 전용). Figma 1816:36057(기본) · 1860:42908(번역문 오류) ·
// 1860:47056(원문 오류) · 1860:41897(번역 근거). 사용자 작업 라우팅과 연결하지 않는다.
//
// 결과물 영역과 편집 UI 를 나눈다: AplusModule(970×300 렌더 결과)은 그대로 두고, 그 위에 별도 UI 레이어(번호 배지 · 선택 테두리 ·
// 손잡이 · 글자크기 툴바 · 클릭 영역)를 얹는다. 이 레이어는 렌더 결과(data-aplus-render-root)에 들어가지 않는다.
//
// 재사용(원본 규격 N5): JobHeader(「번역 결과 검수」) · S0Rail · ViewModeToggle · ZoomControls · BlockNumberBadge · CellFailureMessage ·
//   BlockFontScaleToolbar · StatusTag · VerdictBadge · 선택 테두리 여백 12 · 손잡이 8개 규칙 · lib/n5/layout-edit 의 이동·크기·[+][−] 계산.
// 배치 영역 조정(PL-26 예외 · F-CFM-15): 텍스트 슬롯 하나 = 글 박스 하나. [+][−]·손잡이·끌기만 — 회전·추가·삭제·자유 재배치 없음.
// 로컬 상태 전용: 저장·규제 재검사 API 를 부르지 않고, 저장 성공·검사 완료를 표시하지 않는다. [확인] · [저장하러 가기] 비활성.
// 실행 취소·다시 실행은 PM 보류 결정대로 노출하지 않는다.
// 슬롯 식별자는 개발 화면 전용(aplus-dev:slot{n}/{fieldPath}) — 운영 식별자가 아니다.
// ─────────────────────────────────────────────────────────────────

const FIXTURES = [
  ...APLUS_DEV_FIXTURES.map((f) => ({ id: f.id, raw: f.raw, dev: false })),
  ...APLUS_FE_DEV_FIXTURES.map((f) => ({ id: f.id, raw: f.raw, dev: true })),
];

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 1.5;
const ZOOM_STEP = 0.1;
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));

/** 원본 규격 N5 viewport 와 같은 화면 px 값 — 선택 테두리 여백 · 글자크기 툴바 위치 · 끌기 시작 거리 · 배지 크기 */
const SELECTION_CHROME_PADDING_PX = 12;
const FONT_TOOLBAR_OFFSET_PX = { left: 4, top: 46 };
const DRAG_START_DISTANCE_PX = 3;
const BADGE_SIZE_PX = 20;

const HANDLE_POSITIONS: { key: ResizeHandle; x: number; y: number; cursor: string }[] = [
  { key: 'nw', x: 0, y: 0, cursor: 'nwse-resize' },
  { key: 'n', x: 0.5, y: 0, cursor: 'ns-resize' },
  { key: 'ne', x: 1, y: 0, cursor: 'nesw-resize' },
  { key: 'w', x: 0, y: 0.5, cursor: 'ew-resize' },
  { key: 'e', x: 1, y: 0.5, cursor: 'ew-resize' },
  { key: 'sw', x: 0, y: 1, cursor: 'nesw-resize' },
  { key: 's', x: 0.5, y: 1, cursor: 'ns-resize' },
  { key: 'se', x: 1, y: 1, cursor: 'nwse-resize' },
];

/** 원본 규격 N5 Tag/Selectable(SectionTag)과 같은 값 — 「Module{n}」 */
function ModuleTag({ n, selected, onSelect, testId }: { n: number; selected: boolean; onSelect: () => void; testId: string }) {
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

interface ModuleRender {
  review: AplusReviewModule;
  /** 조정 전(글만 반영) 모델 — 조정 시작값 계산용 */
  baseModel: AplusRenderModel | null;
  /** 글 + 배치 조정을 반영한 모델 — 그리는 것 */
  model: AplusRenderModel | null;
  reason: string | null;
}

type DragState =
  | { kind: 'move'; key: AplusReviewKey; start: AplusLayoutAdjust; client: { x: number; y: number }; moved: boolean; pointerId: number }
  | { kind: 'resize'; key: AplusReviewKey; handle: ResizeHandle; start: AplusLayoutAdjust; client: { x: number; y: number }; pointerId: number };

/** 편집 상자: 조정값이 있으면 그것, 없으면 배치 상자(흐름 글은 잰 상자) */
function editBoxOf(field: AplusReviewField, render: ModuleRender, adjust: AplusLayoutAdjust | undefined, measured: Record<string, AplusBox | null> | undefined): AplusBox | null {
  if (adjust) return adjust.bbox;
  if (!render.baseModel) return null;
  return startAplusLayoutAdjust(render.baseModel, field.fieldPath, measured?.[`text:${field.fieldPath}`])?.bbox ?? null;
}

/** 왼쪽 — 렌더 결과(970×300) + 별도 편집 UI 레이어 */
function ModuleCanvas({
  render,
  zoom,
  measured,
  adjusts,
  onMeasured,
  selectedKey,
  selectedSlot,
  onSelectField,
  onSelectModule,
  onAdjust,
  registerOverlay,
}: {
  render: ModuleRender;
  zoom: number;
  measured: Record<string, AplusBox | null> | undefined;
  adjusts: ReadonlyMap<string, AplusLayoutAdjust>;
  onMeasured: (slot: number, m: Record<string, AplusBox | null>) => void;
  selectedKey: AplusReviewKey | null;
  selectedSlot: number | null;
  onSelectField: (key: AplusReviewKey) => void;
  onSelectModule: (slot: number) => void;
  onAdjust: (key: AplusReviewKey, next: AplusLayoutAdjust) => void;
  registerOverlay: (key: AplusReviewKey, el: HTMLElement | null) => void;
}) {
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
      if (next) onAdjust(d.key, next);
    }
  };
  const onPointerEnd = (e: React.PointerEvent) => {
    if (drag.current?.pointerId === e.pointerId) drag.current = null;
  };

  return (
    <div data-testid={`aplus-review-module-${review.slot}`} className="flex flex-col gap-1">
      <ModuleTag n={review.moduleNumber} selected={selectedSlot === review.slot} onSelect={() => onSelectModule(review.slot)} testId={`aplus-review-module-tag-${review.slot}`} />
      {model ? (
        <div className="relative w-fit" data-testid={`aplus-review-canvas-${review.slot}`}>
          {/* 결과물 영역 — 편집 UI 가 들어가지 않는다 */}
          <div className="bg-white">
            <AplusModule model={model} scale={zoom} onMeasured={handleMeasured} />
          </div>
          {/* 편집 UI 레이어 — 렌더 결과 위에 얹을 뿐 결과물에 포함되지 않는다 */}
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
                      const start = startOf(f);
                      if (!start) return;
                      e.currentTarget.parentElement?.parentElement?.setPointerCapture?.(e.pointerId);
                      drag.current = { kind: 'move', key: f.key, start, client: { x: e.clientX, y: e.clientY }, moved: false, pointerId: e.pointerId };
                    }}
                    className={`pointer-events-auto absolute touch-none ${selected ? 'cursor-move' : 'cursor-pointer hover:outline hover:outline-1 hover:outline-[#eaeaea]'}`}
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
                      {HANDLE_POSITIONS.map((h) => (
                        <span
                          key={h.key}
                          aria-hidden="true"
                          data-testid={`aplus-review-handle-${h.key}`}
                          className="pointer-events-auto absolute z-[5] box-border size-[7.667px] touch-none rounded-[1.355px] border border-[#ff6a38] bg-white before:absolute before:-inset-[4px]"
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
                      <div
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
                                if (next) onAdjust(f.key, next);
                              }}
                              onDecrease={() => {
                                const next = cur && stepAplusSlotFont(cur, 'decrease');
                                if (next) onAdjust(f.key, next);
                              }}
                            />
                          );
                        })()}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <p data-testid={`aplus-review-unrenderable-${review.slot}`} className="text-[12px] text-[#999]">
          그릴 수 없는 모듈 — {render.reason}
        </p>
      )}
    </div>
  );
}

function SourceCard({ fieldKey, index, blockKey, detail }: { fieldKey: string; index: number; blockKey: string; detail: AplusDevFieldAnnotation['sources'] extends Map<string, infer V> ? V | undefined : never }) {
  const [open, setOpen] = useState(false);
  const href = aplusEvidenceHref(detail?.evidence?.evidenceUrl);
  return (
    <div data-testid={`aplus-review-source-${fieldKey}-${index}`} className="flex flex-col gap-1 rounded-[6px] border border-[#eaeaea] bg-white px-5 py-4 leading-[normal]">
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
      <p className={`text-[14px] tracking-[-0.01em] ${detail?.sourceText ? 'text-[#171717]' : 'text-[#999]'}`}>{detail?.sourceText ?? '원문 데이터 미확보'}</p>
      <p className="text-[11px] font-light tracking-[-0.02em] text-[#999]">출처 블록 {blockKey}</p>
      {open && (
        <div data-testid={`aplus-review-source-detail-${fieldKey}-${index}`} className="mt-2 flex flex-col gap-1">
          <p className="text-[12px] font-light tracking-[-0.04em] text-[#999]">1차 번역</p>
          <p className={`text-[14px] tracking-[-0.01em] ${detail?.firstTranslation ? 'text-[#707070]' : 'text-[#999]'}`}>{detail?.firstTranslation ?? '데이터 미확보'}</p>
          <p className="mt-2 text-[12px] font-light tracking-[-0.04em] text-[#999]">번역근거</p>
          {detail?.evidence?.reason ? <p className="text-[14px] tracking-[-0.01em] text-[#171717]">{detail.evidence.reason}</p> : <p className="text-[14px] text-[#999]">데이터 미확보</p>}
          {(detail?.evidence?.basisArticle || href) && (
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
  selected,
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
  selected: boolean;
  onSelect: () => void;
  onChange: (text: string) => void;
  registerRow: (el: HTMLElement | null) => void;
}) {
  const dirty = value !== field.text;
  const overflow = diags.some((d) => d.code === 'text_overflow' || d.code === 'module_boundary');
  const signals = annotation?.translationSignals ?? [];
  return (
    <li ref={registerRow} data-testid={`aplus-review-field-${field.key}`} data-selected={selected || undefined} className="relative flex scroll-mt-12 scroll-mb-[72px] flex-col gap-2">
      <div className="flex items-center justify-between">
        <BlockNumberBadge index={field.number} isSelected={selected} />
        {(dirty || adjusted) && (
          <span role="status" data-testid={`aplus-review-unsaved-${field.key}`} className="text-[12px] leading-[normal] tracking-[-0.24px] text-[#ff6a38]">
            저장하지 않은 수정 <span className="text-[#999]">· 로컬 미리보기에만 반영{adjusted ? ' · 배치 조정' : ''}</span>
          </span>
        )}
      </div>
      <div onClick={onSelect} className={`rounded-[6px] bg-[#f5f5f5] p-5 ${selected ? 'outline outline-1 outline-[#ff6a38]' : ''}`}>
        {/* 번역문 쪽 판정(Figma 1860:42908) — 칸 위 칩과 사유 */}
        {signals.length > 0 && (
          <div data-testid={`aplus-review-translation-signals-${field.key}`} className="mb-3 flex flex-col gap-2">
            <div className="flex flex-wrap gap-1">
              {signals.map((s) => (
                <VerdictBadge key={s.label} label={s.label} />
              ))}
            </div>
            {signals.filter((s) => s.reason).map((s) => (
              <p key={s.label} className="text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#707070]">
                {s.reason}
              </p>
            ))}
          </div>
        )}
        <textarea
          data-testid={`aplus-review-editor-${field.key}`}
          aria-label={`${field.number}번 칸 번역문`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={onSelect}
          rows={3}
          className="block w-full resize-none bg-transparent text-[16px] leading-[normal] tracking-[-0.03em] text-[#171717] outline-none [field-sizing:content]"
        />
        <div className="mt-[60px] flex items-end justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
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
        field.sources.map((s, i) => <SourceCard key={s.blockKey} fieldKey={field.key} index={i} blockKey={s.blockKey} detail={annotation?.sources.get(s.blockKey)} />)
      )}
    </li>
  );
}

export function AplusReviewScreen({ initialFixture }: { initialFixture: string }) {
  const [fixtureId, setFixtureId] = useState(FIXTURES.some((f) => f.id === initialFixture) ? initialFixture : 'GS-01');
  const fixture = FIXTURES.find((f) => f.id === fixtureId)!;
  const plan = useMemo(() => adaptAplusPlan(fixture.raw, APLUS_SPEC), [fixture]);
  const review = useMemo(() => buildAplusReviewModel(plan, APLUS_SPEC), [plan]);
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
        const r = buildAplusModule(APLUS_SPEC, applyAplusTextEdits(m.slot, m.module, edits));
        if (r.status !== 'ok') return { review: m, baseModel: null, model: null, reason: r.reason };
        return { review: m, baseModel: r.model, model: applyAplusLayoutAdjusts(m.slot, r.model, adjusts), reason: null };
      }),
    [review, edits, adjusts],
  );

  const onMeasured = useCallback((slot: number, m: Record<string, AplusBox | null>) => setMeasuredBySlot((prev) => ({ ...prev, [slot]: m })), []);
  const onAdjust = useCallback((key: AplusReviewKey, next: AplusLayoutAdjust) => setAdjusts((prev) => new Map(prev).set(key, next)), []);

  const selectField = (key: AplusReviewKey, from: 'left' | 'right') => {
    setSelectedKey(key);
    setSelectedSlot(Number(/slot(\d+)/.exec(key)?.[1]));
    // 반대편을 보이는 자리로 옮긴다(포커스는 옮기지 않는다)
    const target = from === 'left' ? rowRefs.current.get(key) : overlayRefs.current.get(key);
    target?.scrollIntoView({ block: 'nearest' });
  };

  const changeFixture = (id: string) => {
    setFixtureId(id);
    setEdits(new Map());
    setAdjusts(new Map());
    setSelectedKey(null);
    setSelectedSlot(null);
    setMeasuredBySlot({});
  };

  // 대조용 원본 — 이 입력에 N3 포함 섹션 목록·원본 이미지가 없다. 구성에 쓰인 섹션 키만 처음 나온 순서로 참고 표시한다(원본 순서라고 단정하지 않음)
  const referencedSections = useMemo(() => [...new Set(plan.slots.flatMap((s) => s.sources))], [plan]);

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
                  <span>로컬 편집·배치 조정만 · 서버 저장·규제 재검사 미연결 · 이미지는 placeholder</span>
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
                        {f.dev ? ' (FE 개발용 · AI 출력 아님)' : ' (AI 출력)'}
                      </option>
                    ))}
                  </select>
                </div>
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
            <div data-testid="aplus-review-scroll-translated" hidden={viewMode !== 'translated'} className="pix-hover-scroll min-h-0 flex-1 overflow-auto px-12 pt-6 pb-24">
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
                    onSelectModule={setSelectedSlot}
                    onAdjust={onAdjust}
                    registerOverlay={(k, el) => (el ? overlayRefs.current.set(k, el) : overlayRefs.current.delete(k))}
                  />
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
            <div data-testid="aplus-review-scroll-original" hidden={viewMode !== 'original'} className="pix-hover-scroll min-h-0 flex-1 overflow-auto px-12 pt-6 pb-24">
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
                    const counts = model ? aplusCharCounts(APLUS_SPEC, applyAplusTextEdits(r.review.slot, r.review.module, edits), model) : [];
                    return (
                      <section key={r.review.slot} data-testid={`aplus-review-group-${r.review.slot}`} className="flex flex-col">
                        <div className="sticky top-0 z-10 flex items-center gap-3 bg-white pb-4">
                          <ModuleTag n={r.review.moduleNumber} selected={selectedSlot === r.review.slot} onSelect={() => setSelectedSlot(r.review.slot)} testId={`aplus-review-group-tag-${r.review.slot}`} />
                          <p className="text-[16px] leading-[normal] tracking-[-0.03em] text-[#171717]">{r.review.displayName}</p>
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
                              selected={selectedKey === f.key}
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
              <button
                type="button"
                disabled
                data-testid="aplus-review-save"
                className="h-[45px] w-full rounded-[6px] bg-[#171717] text-[14px] font-medium tracking-[-0.03em] text-white disabled:opacity-40"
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
