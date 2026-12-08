'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { AplusModule } from '@/app/_components/aplus/aplus-module';
import { ModuleCanvas, ModuleTag, type ModuleRender, SourceCard, ZOOM_STEP, clampZoom, linkedSourceDetail } from '@/app/_components/aplus/review/aplus-review-screen';
import { JobMetaTags } from '@/app/jobs/[jobId]/_components/job-meta-tags';
import { BlockNumberBadge, CellFailureMessage, ReviewIssuesDialog } from '@/app/jobs/[jobId]/_components/n5/n5-panel';
import { SignalRows } from '@/app/jobs/[jobId]/_components/n5/n5-section-status';
import { UndoRedoControls, ZoomControls } from '@/app/jobs/[jobId]/_components/n5/n5-toolbar';
import { N5_UNCERTAIN_SAVE_RECONCILE_LIMIT_MS, isTypingTarget } from '@/app/jobs/[jobId]/_components/n5/use-n5-edit-session';
import { SaveRecoveryNotice } from '@/app/jobs/[jobId]/_components/save-recovery-notice';
import { useStableAplusImages } from './use-stable-aplus-images';
import { OTC_MONOGRAPH_NAMES } from '@/app/jobs/new/_lib/otc-monograph';
import { APLUS_DESIGN, APLUS_DESIGN_SOURCE, APLUS_RENDERER_VERSION } from '@/lib/aplus/design-source';
import { aplusVisualDiagnostics } from '@/lib/aplus/diagnostics';
import {
  type AplusAutoAdjust,
  type AplusLayoutSemantics,
  aplusAdjustStart,
  aplusAppliedToRenderLayout,
  applyAplusRenderTexts,
  readAplusAutoAdjust,
  resolveAplusAppliedLayout,
} from '@/lib/aplus/applied-layout';
import { aplusLayoutAdjustUnsupported, applyAplusSellerLayouts } from '@/lib/aplus/internal-render';
import { type AplusLayoutDraft, type AplusLayoutStepKind, type AplusSlotLayoutContext, aplusContinueDraft, aplusDraftForSellerLayout, aplusDraftPatch, aplusSellerLayoutOf, sameAplusSellerLayout } from '@/lib/aplus/live-history';
import { isAplusAutoAdjustEnabled, isAplusImageBoundaryEnabled, isAplusSlotC1Enabled } from '@/lib/aplus/live-release';
import { type AplusBox, type AplusRenderModel, buildAplusModule } from '@/lib/aplus/layout';
import {
  APLUS_LIVE_BLOCK_MESSAGES,
  aplusAdjustableTextBox,
  aplusIssueLocation,
  aplusLiveConfirmBlocks,
  aplusLiveFieldIssue,
  aplusRequiredMissingFields,
  aplusServerRequiredEmpty,
  buildAplusLiveConfirmIssues,
  readAplusRequiredSlotsEmpty,
  readAplusSavedLayout,
  replaceAplusModule,
  replaceAplusTextSlot,
} from '@/lib/aplus/live-review';
import { aplusTextOverlaps } from '@/lib/aplus/overlap';
import { isN5OverlapJudgementEnabled } from '@/lib/n5/overlap-release';
import { type AplusPublicModule, aplusCheckBlocksConfirm, checkAplusRenderCompatibility, parseAplusPublicResult, readAplusJobVersions } from '@/lib/aplus/public-response';
import { aplusPublicReviewKey, aplusReviewKeyOf, buildAplusPublicReviewModel } from '@/lib/aplus/public-review';
import { type AplusLayoutAdjust, type AplusReviewField, type AplusReviewKey, type AplusReviewModule, aplusRequiredEmptyFields, applyAplusTextEdits } from '@/lib/aplus/review';
import { type AplusSlotLayout, type AplusSlotLayoutPatch, checkAplusSlotBox, planAplusSlotSave } from '@/lib/aplus/slot-save';
import { APLUS_SPEC, APLUS_SPEC_SOURCE } from '@/lib/aplus/spec-source';
import { createIdempotencyKey } from '@/lib/api/idempotency';
import { IDEMPOTENT_PATCH_TIMEOUT_MS, type IdempotentPatchOperation, type SaveRunResult, createIdempotentPatchRequest, describePatchSuccess } from '@/lib/api/idempotent-patch';
import { getAuthEpoch } from '@/lib/auth/session-store';
import type { ApiJob, ApiReviewSignal } from '@/lib/api/n5-schema';
import { ApiRequestError, patchAplusModule, patchAplusTextSlot } from '@/lib/api/pixlate';
import { INSPECTION_BASIS_LABELS } from '@/lib/job/regulatory-class-labels';
import {
  buildAcknowledgedWarnings,
  isAllSectionsExcludedError,
  isCheckNotSettledError,
  isInvalidStateError,
  isN5VisibleBlock,
  isRevisionConflict,
  parseApiError,
  toBlockViewModel,
  toJobMetaViewModel,
  toSignalBadges,
} from '@/lib/n5/adapter';
import {
  INITIAL_N5_EDIT_SESSION,
  type N5EditCommand,
  type N5EditEvent,
  type N5EditSession,
  canRedo,
  canUndo,
  peekRedo,
  peekUndo,
  reduceN5EditSession,
} from '@/lib/n5/history';
import { N5_SAVE_NOTICE_MESSAGES } from '@/lib/n5/messages';
import { isN5GeneralHistoryEnabled } from '@/lib/n5/release-scope';
import type { UncertainRefetchResult } from '@/lib/n5/uncertain-save';
import { useSaveRecovery } from '@/lib/queries/use-save-recovery';
import type { N5ReviewIssue } from '@/lib/n5/review-issues';
import {
  pixlateKeys,
  useAplusResultQuery,
  useConfirmN5Mutation,
  useMasterCategoriesQuery,
  useMasterChannelSpecsQuery,
  useMasterCountriesQuery,
  useN5BlocksQuery,
} from '@/lib/queries/pixlate';

// ─────────────────────────────────────────────────────────────────
// N5 — 실제 A+ 작업의 모듈 검수(A+ 1.2.0 실사용 연결). N5View 가 A+ 실사용 릴리스 범위(lib/aplus/live-release.ts)가 켜졌고
// 작업이 A+ 작업(site + amazon_us_aplus 채널 — lib/aplus/channel.ts)일 때만 그린다. 원본 규격 N5 와 API 경로를 섞지 않는다.
//
// 데이터: GET /jobs/{jobId}/aplus(결과 판) · GET /jobs/{jobId}/blocks(출처 원문 — sourceBlockIds) · 작업 aplus(고정 판 5개).
// 개발 fixture 를 쓰지 않는다. 판이 FE 렌더러와 맞지 않거나(정보 없음 포함) 모듈을 그릴 수 없으면 그리지 않고 확정을 막는다.
//
// 화면은 개발 검수 화면(app/_components/aplus/review)의 ModuleCanvas · ModuleTag · SourceCard 와 원본 규격 N5 의 번호 배지 ·
// SignalRows · CellFailureMessage · ZoomControls · 확인창(ReviewIssuesDialog)을 그대로 쓴다. 새 배지 · 토큰을 만들지 않는다.
// - 번역문 · 배치 [확인] = PATCH text-slots(바꾼 것만 — text · layoutAdjust · revision · Idempotency-Key). 저장값(서버)과 초안(로컬)을 나눠 둔다.
// - 배치(layoutAdjust — BE 7b009f2 D6): Figma 1816:36057 의 선택 테두리 · 손잡이(폭) · 끌기(이동) · 「글자크기 [+][−]」. 적용 의미는 내부 렌더
//   (applyAplusSellerLayouts)와 같아 미리보기 = 산출물 PNG 다. 내부 렌더가 적용하지 못하는 칸(1A·3A 쌓는 글 칸 · 4B 전후 라벨 · 규격 기본 문구)은
//   조정 도구를 그리지 않는다. 시스템 자동 조정(autoAdjust)은 A+ 계약이 없어 다루지 않는다(자동 조판 미합의).
// - 모듈 [제외하기] · [되돌리기] = PATCH modules(action · revision). 원본 규격 N5 의 섹션 제외 표시(Figma 1821:49608 · 1898:45712 · 1860:48214)를 그대로 쓴다.
// - [저장하러 가기] = 원본 규격과 같은 정책(PRD F-CFM-09 — lib/aplus/live-review.ts): 막을 것이 있으면 이유를 보이고, 배치 초안을 먼저 저장하고,
//   [확인]하지 않은 번역문 · 겹침은 확인창 항목으로 보인 뒤 POST /jobs/{jobId}/confirm. A+ 전용 확정 API 를 만들지 않는다.
// - 「번역 전」 보기(대조용 원본)는 이번 범위에 넣지 않았다.
// - 실행 취소 · 다시 실행(F-CFM-03 · F-CFM-14 ⑦⑧ — PM 12-02): 원본 규격 N5 와 같은 이력 엔진(lib/n5/history.ts) · 버튼(UndoRedoControls — Figma 1816:36079) ·
//   단축키. 번역문 [확인] · 모듈 제외 · [되돌리기]는 서버 저장 성공 뒤 한 단계, 배치(끌기 · 손잡이 · [+][−])는 조작 한 번이 한 단계(셀러 값 그대로 —
//   lib/aplus/live-history.ts). 자동값 복귀(셀러 값 해제)는 일반 실행 취소와 다른 동작이라 넣지 않았다(신규 UI 결정 필요).
// ─────────────────────────────────────────────────────────────────

/** 이 FE 번들의 판 — 작업에 고정된 판(job.aplus)과 대조한다 */
const RENDER_BUNDLE = {
  specVersion: APLUS_SPEC_SOURCE.version,
  specSha256: APLUS_SPEC_SOURCE.sha256,
  designVersion: APLUS_DESIGN_SOURCE.version,
  designSha256: APLUS_DESIGN_SOURCE.sha256,
  compatibleSpecVersions: APLUS_DESIGN.compatibleSpecVersions,
  rendererVersion: APLUS_RENDERER_VERSION,
};

const SAVE_FAILED = '저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
const SAVE_CONFLICT = '다른 곳에서 먼저 바뀌어 최신 내용을 다시 불러왔습니다. 확인한 뒤 다시 저장해 주세요.';
const NOT_EDITABLE = '지금은 이 작업을 수정할 수 없습니다. 작업 상태를 다시 확인해 주세요.';
const LAYOUT_OUT_OF_CANVAS = '이미지 밖으로 나가는 위치는 저장할 수 없습니다. 위치나 크기를 고쳐 주세요.';
const LAYOUT_INVALID = '이 배치는 저장할 수 없습니다. 위치나 글자 크기를 다시 맞춰 주세요.';
const PHASE_A_FAILED = '저장하지 못한 수정이 있어 다음 단계로 넘어가지 않았습니다. 표시된 칸을 확인한 뒤 다시 시도해 주세요.';
/** 배치가 없는 칸의 글만 저장할 때 적용 상자 검사용 — 셀러 상자가 없으면 서버도 검사하지 않는다(D6 7단계) */
const CANVAS_BOX: AplusBox = { x: 0, y: 0, w: 970, h: 300 };

/** 응답 객체의 revision(정수가 아니면 null — 변경으로 추정하지 않는다) */
const readRevision = (v: unknown): number | null => {
  const r = v && typeof v === 'object' ? (v as { revision?: unknown }).revision : undefined;
  return typeof r === 'number' && Number.isInteger(r) ? r : null;
};

const SAVE_UNCERTAIN = '저장됐는지 확인하지 못했습니다. 최신 내용을 다시 불러왔으니 확인한 뒤 다시 저장해 주세요.';

type SaveFailure = { kind: 'conflict' } | { kind: 'not-editable' } | { kind: 'failed'; message: string } | { kind: 'abandoned' };

/**
 * 멱등 저장(runSaveWithRecovery)이 성공으로 끝나지 않은 결과. failed = 서버가 분명히 거절(cause = 원래 오류) ·
 * unknown = 결과 불명 뒤 반영 여부를 단정할 수 없음 · unconfirmed = 같은 기록 재전송도 결과 불명(N5 정책: 저장 실패로 끝냄) · abandoned = 계정 · 세션이 바뀜
 */
class AplusSaveOutcomeError extends Error {
  constructor(
    readonly outcome: 'failed' | 'unknown' | 'unconfirmed' | 'abandoned',
    readonly cause: unknown,
  ) {
    super(SAVE_FAILED);
    this.name = 'AplusSaveOutcomeError';
  }
}

function outcomeError(result: Exclude<SaveRunResult<unknown>, { kind: 'applied' }>): AplusSaveOutcomeError {
  return result.kind === 'abandoned' ? new AplusSaveOutcomeError('abandoned', null) : new AplusSaveOutcomeError(result.kind, result.error);
}

function toSaveFailure(error: unknown): SaveFailure {
  if (error instanceof AplusSaveOutcomeError) {
    if (error.outcome === 'abandoned') return { kind: 'abandoned' };
    if (error.outcome === 'failed') return toSaveFailure(error.cause);
    return { kind: 'failed', message: SAVE_UNCERTAIN };
  }
  if (error instanceof ApiRequestError) {
    const parsed = parseApiError(error.body);
    if (parsed && isRevisionConflict(parsed)) return { kind: 'conflict' };
    if (parsed && isInvalidStateError(parsed)) return { kind: 'not-editable' };
    if (error.status === 400 && parsed?.code === 'VALIDATION_ERROR') return { kind: 'failed', message: LAYOUT_OUT_OF_CANVAS };
    return { kind: 'failed', message: parsed?.message ?? SAVE_FAILED };
  }
  return { kind: 'failed', message: SAVE_FAILED };
}

const failureText = (f: SaveFailure) => (f.kind === 'conflict' ? SAVE_CONFLICT : f.kind === 'not-editable' ? NOT_EDITABLE : f.kind === 'abandoned' ? null : f.message);

/** 모듈 하나의 화면 렌더 — 미리보기(초안 반영)와 확정 기준(저장 문구 + 저장 예정 배치) */
interface LiveModuleRender extends ModuleRender {
  /** 칸 키 → 저장된 셀러 조정(있는 칸만) */
  savedLayouts: Map<string, AplusSlotLayout>;
  /** 칸 키 → 기본 글 상자(조정할 수 있는 칸만) */
  defaultBoxes: Map<string, AplusBox>;
  /** 칸 키 → 화면 조작 시작값(초안 또는 저장값) */
  adjusts: Map<string, AplusLayoutAdjust>;
  /** 확정 기준 모델 — 저장하지 않은 문구 초안이 있는 모듈만(없으면 model 과 같다) */
  confirmModel: AplusRenderModel | null;
  hasTextDraft: boolean;
  /** 칸 키 → 배치 저장 · 이력 기준(저장값 · 자동값 · 기본 상자 · 조작 시작값 · 저장 의미). 조정할 수 있는 칸만 */
  layoutCtx?: Map<string, AplusSlotLayoutContext>;
}

/** 공개 모듈 → 화면 모델. layouts 를 내부 렌더와 같은 함수로 적용한다(A+ 결과 화면도 쓴다) */
export function buildLiveModel(
  m: AplusReviewModule,
  textEdits: ReadonlyMap<string, string>,
  layoutsFor: (baseModel: AplusRenderModel) => Map<string, AplusSlotLayout>,
  /** 자동 줄바꿈 조정을 적용할 칸 경로(렌더 문구만 — 저장 문구 · 편집 원문은 그대로) */
  lineBreakPaths: ReadonlySet<string> = new Set(),
): { ok: true; baseModel: AplusRenderModel; model: AplusRenderModel } | { ok: false; reason: string } {
  const keyOf = aplusReviewKeyOf(m);
  const built = buildAplusModule(APLUS_SPEC, applyAplusTextEdits(m.slot, m.module, textEdits, keyOf), m.resolve, { tolerateEmptyRequired: true });
  if (built.status !== 'ok') return { ok: false, reason: built.reason };
  const layouts = layoutsFor(built.model);
  const emptyTexts = new Set(m.fields.filter((f) => (textEdits.get(f.key) ?? f.text).trim() === '').map((f) => f.fieldPath));
  const applied = applyAplusSellerLayouts({ layouts, emptyTexts }, applyAplusRenderTexts(built.model, lineBreakPaths));
  if (!applied.ok) return { ok: false, reason: applied.detail };
  return { ok: true, baseModel: built.model, model: applied.model };
}

/** 결과 판 · 저장 · 확정 */
export function AplusLiveReview({ jobId, job }: { jobId: string; job: ApiJob }) {
  const queryClient = useQueryClient();
  // 서버 측정(render.attempt)이 pending · running 이면 2초마다 다시 받는다 — 끝나거나 화면을 떠나면 멈춘다. 확정 판단에는 쓰지 않는다
  const resultQuery = useAplusResultQuery(jobId, true, { pollRender: true });
  const blocksQuery = useN5BlocksQuery(jobId);
  const countriesQuery = useMasterCountriesQuery();
  const categoriesQuery = useMasterCategoriesQuery();
  const channelSpecsQuery = useMasterChannelSpecsQuery();
  const confirmMutation = useConfirmN5Mutation(jobId);

  const parsedResult = useMemo(() => (resultQuery.data === undefined ? null : parseAplusPublicResult(resultQuery.data)), [resultQuery.data]);
  // 이미지 서명 URL — 같은 이미지면 보이는 URL 을 그대로 두고(재조회마다 다시 받지 않음), 받지 못하면 결과 판을 다시 조회한다
  const refetchForImage = useCallback(() => void queryClient.invalidateQueries({ queryKey: pixlateKeys.aplusResult(jobId) }), [queryClient, jobId]);
  const { result, onImageError } = useStableAplusImages(parsedResult, refetchForImage);
  const translatedScrollRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = translatedScrollRef.current;
    if (!el) return;
    // img error 는 버블링하지 않아 캡처 단계에서 받는다. 받기 전에 이미 실패한 img(complete · 크기 0)도 같이 본다(한 URL 한 번 — 훅이 거른다)
    const handle = (e: Event) => {
      const src = e.target instanceof HTMLImageElement ? e.target.getAttribute('src') : null;
      if (src) onImageError(src);
    };
    el.addEventListener('error', handle, true);
    for (const img of el.querySelectorAll<HTMLImageElement>('img[data-aplus-image]')) {
      const src = img.getAttribute('src');
      if (src && img.complete && img.naturalWidth === 0) onImageError(src);
    }
    return () => el.removeEventListener('error', handle, true);
  });
  const compatibility = useMemo(() => checkAplusRenderCompatibility(readAplusJobVersions((job as { aplus?: unknown }).aplus ?? null), RENDER_BUNDLE), [job]);
  const review = useMemo(
    () => (result ? buildAplusPublicReviewModel(result, APLUS_SPEC, compatibility, blocksQuery.data ?? null, { tolerateEmptyRequired: true, acceptLayoutAdjust: true, allowRendererOnlyMismatch: true, keepInvalidModules: true }) : null),
    [result, compatibility, blocksQuery.data],
  );
  const moduleBySlot = useMemo(() => new Map((result?.modules ?? []).map((m) => [m.position, m])), [result]);

  const [drafts, setDrafts] = useState<Map<string, string>>(new Map());
  const [layoutDrafts, setLayoutDrafts] = useState<Map<string, AplusLayoutDraft>>(new Map());
  // 실행 취소 · 다시 실행(F-CFM-03 · F-CFM-14 ⑦⑧) — 원본 규격 N5 와 같은 이력 엔진(lib/n5/history.ts). 화면 메모리에만 둔다(나가면 비워진다)
  const [historySession, setHistorySession] = useState<N5EditSession>(INITIAL_N5_EDIT_SESSION);
  const historyRef = useRef<N5EditSession>(INITIAL_N5_EDIT_SESSION);
  const dispatchHistory = useCallback((event: N5EditEvent) => {
    historyRef.current = reduceN5EditSession(historyRef.current, event);
    setHistorySession(historyRef.current);
  }, []);
  const [zoom, setZoom] = useState(1);
  const [selectedKey, setSelectedKey] = useState<AplusReviewKey | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [measuredBySlot, setMeasuredBySlot] = useState<Record<number, Record<string, AplusBox | null>>>({});
  const [confirmMeasuredBySlot, setConfirmMeasuredBySlot] = useState<Record<number, Record<string, AplusBox | null>>>({});
  const [fieldErrors, setFieldErrors] = useState<Map<string, string>>(new Map());
  const [moduleErrors, setModuleErrors] = useState<Map<number, string>>(new Map());
  const [savingKeys, setSavingKeys] = useState<Set<string>>(new Set());
  const [savingModules, setSavingModules] = useState<Set<number>>(new Set());
  const [finalizing, setFinalizing] = useState(false);
  const finalizingRef = useRef(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [showBlocks, setShowBlocks] = useState(false);
  const [reviewIssues, setReviewIssues] = useState<N5ReviewIssue[] | null>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const overlayRefs = useRef(new Map<string, HTMLElement>());
  const rowRefs = useRef(new Map<string, HTMLElement>());

  const excludedSlots = useMemo(() => new Set((result?.modules ?? []).filter((m) => m.bucket === 'exclude').map((m) => m.position)), [result]);
  /** 칸 키 → 서버 layoutAdjust 원값 */
  const savedLayoutRaw = useMemo(() => {
    const out = new Map<string, unknown>();
    for (const m of result?.modules ?? []) for (const t of m.texts) out.set(aplusPublicReviewKey(m.moduleId, t.textSlotId), t.layoutAdjust);
    return out;
  }, [result]);
  /** 칸 키 → 서버 autoAdjust 원값. 스위치가 꺼져 있으면(실제 API 모드 — 공개 계약 미게시) 읽지 않는다 */
  const autoAdjustRaw = useMemo(() => {
    const out = new Map<string, unknown>();
    if (!isAplusAutoAdjustEnabled()) return out;
    for (const m of result?.modules ?? []) for (const t of m.texts) out.set(aplusPublicReviewKey(m.moduleId, t.textSlotId), t.autoAdjust);
    return out;
  }, [result]);
  const layoutSemantics: AplusLayoutSemantics = isAplusSlotC1Enabled() ? 'c1' : 'legacy';

  const renders: LiveModuleRender[] = useMemo(
    () =>
      (review?.modules ?? []).map((m) => {
        const empty = { savedLayouts: new Map(), defaultBoxes: new Map(), adjusts: new Map(), confirmModel: null, hasTextDraft: false };
        if (m.server?.renderBlocked) return { review: m, baseModel: null, model: null, reason: m.server.renderBlocked, ...empty };
        const savedLayouts = new Map<string, AplusSlotLayout>();
        const autos = new Map<string, AplusAutoAdjust>();
        for (const f of m.fields) {
          const saved = readAplusSavedLayout(savedLayoutRaw.get(f.key));
          if (saved === undefined) return { review: m, baseModel: null, model: null, reason: `${f.fieldPath} 의 저장된 배치 값을 읽을 수 없습니다`, ...empty };
          if (saved) savedLayouts.set(f.key, saved);
          const auto = readAplusAutoAdjust(autoAdjustRaw.get(f.key), (b) => {
            const c = checkAplusSlotBox(b);
            return c.kind === 'ok' ? c.box : null;
          });
          if (auto === undefined) return { review: m, baseModel: null, model: null, reason: `${f.fieldPath} 의 자동 조판 값을 읽을 수 없습니다`, ...empty };
          if (auto) autos.set(f.key, auto);
        }
        const defaultBoxes = new Map<string, AplusBox>();
        const layoutCtx = new Map<string, AplusSlotLayoutContext>();
        const startOf = (key: string, box: AplusBox) => aplusAdjustStart(resolveAplusAppliedLayout(savedLayouts.get(key) ?? null, autos.get(key) ?? null), box);
        const ctxOf = (key: string, box: AplusBox): AplusSlotLayoutContext => ({
          semantics: layoutSemantics,
          saved: savedLayouts.get(key) ?? null,
          auto: autos.get(key) ?? null,
          defaultBox: box,
          start: startOf(key, box),
        });
        // 확정 기준 배치 = (저장값 ⊕ 배치 초안) → 자동값 → 기본값. [저장하러 가기]가 초안을 먼저 저장한다
        const layoutsFor = (baseModel: AplusRenderModel) => {
          const out = new Map<string, AplusSlotLayout>();
          for (const f of m.fields) {
            const saved = savedLayouts.get(f.key) ?? null;
            const box = aplusAdjustableTextBox(baseModel, f.fieldPath);
            if (box) {
              defaultBoxes.set(f.key, box);
              layoutCtx.set(f.key, ctxOf(f.key, box));
            }
            const draft = layoutDrafts.get(f.key);
            const seller = draft && box ? aplusSellerLayoutOf(draft, ctxOf(f.key, box)) : saved;
            const render = aplusAppliedToRenderLayout(resolveAplusAppliedLayout(seller, autos.get(f.key) ?? null));
            if (render) out.set(f.fieldPath, render);
          }
          return out;
        };
        // 자동 줄바꿈은 저장 문구에만 — 문구를 고친 칸은 서버가 저장 때 해제한다(AI-16)
        const lineBreakPaths = (textEdits: ReadonlyMap<string, string>) =>
          new Set(m.fields.filter((f) => autos.get(f.key)?.lineBreakApplied && (textEdits.get(f.key) ?? f.text) === f.text).map((f) => f.fieldPath));
        const preview = buildLiveModel(m, drafts, layoutsFor, lineBreakPaths(drafts));
        if (!preview.ok) return { review: m, baseModel: null, model: null, reason: preview.reason, ...empty };
        const adjusts = new Map<string, AplusLayoutAdjust>();
        for (const f of m.fields) {
          const box = defaultBoxes.get(f.key);
          const draft = layoutDrafts.get(f.key);
          const saved = savedLayouts.get(f.key);
          if (draft) adjusts.set(f.key, draft);
          else if (box && (saved || autos.has(f.key))) adjusts.set(f.key, startOf(f.key, box));
        }
        const hasTextDraft = m.fields.some((f) => drafts.has(f.key) && drafts.get(f.key) !== f.text);
        let confirmModel: AplusRenderModel | null = preview.model;
        if (hasTextDraft) {
          const saved = buildLiveModel(m, new Map(), layoutsFor, lineBreakPaths(new Map()));
          confirmModel = saved.ok ? saved.model : null;
        }
        return { review: m, baseModel: preview.baseModel, model: preview.model, reason: null, savedLayouts, defaultBoxes, adjusts, confirmModel, hasTextDraft, layoutCtx };
      }),
    [review, drafts, layoutDrafts, savedLayoutRaw, autoAdjustRaw, layoutSemantics],
  );

  /** 확정 기준 측정 — 문구 초안이 없는 모듈은 미리보기 측정 그대로, 있으면 숨긴 확정 기준 렌더의 측정 */
  const confirmMeasuredOf = (r: LiveModuleRender) => (r.hasTextDraft ? confirmMeasuredBySlot[r.review.slot] : measuredBySlot[r.review.slot]);

  const overlapModules = (measuredOf: (r: LiveModuleRender) => Record<string, AplusBox | null> | undefined, useConfirm: boolean) =>
    renders.flatMap((r) =>
      (useConfirm ? r.confirmModel : r.model)
        ? [
            {
              moduleNumber: r.review.moduleNumber,
              excluded: excludedSlots.has(r.review.slot),
              texts: r.review.fields.map((f) => ({ key: f.key, number: f.number, box: measuredOf(r)?.[`text:${f.fieldPath}`] ?? null })),
            },
          ]
        : [],
    );
  // 화면 칸 표시(미리보기 = 초안 반영) · 확정 판단(확정 기준). 겹침 판정이 꺼져 있으면(lib/n5/overlap-release.ts) 계산하지 않는다
  const textOverlaps = useMemo(() => (isN5OverlapJudgementEnabled() ? aplusTextOverlaps(overlapModules((r) => measuredBySlot[r.review.slot], false)) : new Map<string, string[]>()), [renders, measuredBySlot, excludedSlots]); // eslint-disable-line react-hooks/exhaustive-deps
  const confirmOverlaps = useMemo(() => (isN5OverlapJudgementEnabled() ? aplusTextOverlaps(overlapModules(confirmMeasuredOf, true)) : new Map<string, string[]>()), [renders, measuredBySlot, confirmMeasuredBySlot, excludedSlots]); // eslint-disable-line react-hooks/exhaustive-deps

  // 이미지(모듈 970×300) 경계 이탈 — FE 미리보기 측정(module_boundary). 공개 render 의 overflow 로 추정하지 않는다.
  // 판정이 꺼져 있으면(lib/aplus/live-release.ts APLUS_IMAGE_BOUNDARY_RELEASED · 12-08 임시) 칸 안내 · 확정 차단 모두 없다
  const boundaryOf = (useConfirm: boolean) => {
    const out = new Set<string>();
    if (!isAplusImageBoundaryEnabled()) return out;
    for (const r of renders) {
      const model = useConfirm ? r.confirmModel : r.model;
      const measured = useConfirm ? confirmMeasuredOf(r) : measuredBySlot[r.review.slot];
      if (!model || !measured || excludedSlots.has(r.review.slot)) continue;
      const keyOf = aplusReviewKeyOf(r.review);
      for (const d of aplusVisualDiagnostics(model, measured)) if (d.code === 'module_boundary') out.add(keyOf(d.field));
    }
    return out;
  };
  const boundaryKeys = boundaryOf(false);
  const confirmBoundaryKeys = boundaryOf(true);

  // 필수 칸 — 확정 판단은 서버 저장값만(초안이 채웠어도 막는다). 칸 경고는 저장값 · 초안 어느 쪽이 비어도 보인다
  // ── 결과를 알 수 없는 저장(F-CFM-03 · 원본 규격 N5 와 같은 구조 — lib/queries/use-save-recovery.ts) ──
  // A+ 슬롯 · 모듈 PATCH 는 블록 PATCH 와 같은 「저장 공통」이다(서버 app/routers/aplus.py — 같은 멱등 기록 · Idempotent-Replayed · 24시간 · 503 · DUPLICATE).
  // 연결 끊김 · 응답 유실 · 시간 초과 · 커밋 여부 불명 5xx 면 같은 기록(키 · 본문 · revision)을 그대로 다시 보내 결과를 확인한다 — 새 키로 다시 보내지 않는다.
  // 확인하는 동안 그 저장의 잠금(savingKeys · savingModules · 이력 inFlight)이 그대로이고, 다른 저장 · 확정 · 실행 취소/다시 실행도 시작하지 않는다.
  // 재확인마저 결과 불명이면 저장 실패로 끝낸다(N5 정책 unconfirmedPolicy 'fail' · PM 12-01) — 초안은 그대로, 다음 저장은 새 키 · 그때 revision.
  const refetchServerState = useCallback(async (): Promise<UncertainRefetchResult> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<UncertainRefetchResult>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), N5_UNCERTAIN_SAVE_RECONCILE_LIMIT_MS);
    });
    const work = queryClient.refetchQueries({ queryKey: pixlateKeys.aplusResult(jobId), exact: true, type: 'all' }, { throwOnError: true }).then(
      (): UncertainRefetchResult => 'ok',
      (): UncertainRefetchResult => 'failed',
    );
    try {
      return await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }, [jobId, queryClient]);
  const { state: uncertainSave, retry: retryServerCheck, run: runSave } = useSaveRecovery(refetchServerState, { unconfirmedPolicy: 'fail' });
  const uncertainRef = useRef(uncertainSave);
  useLayoutEffect(() => {
    uncertainRef.current = uncertainSave;
  });
  /** 요청 기록 하나를 만들어 결과 확인까지 보낸다. 성공이 아니면 AplusSaveOutcomeError */
  const sendRecorded = async <B extends { revision: number }, T extends { replayed: boolean }>(
    operation: IdempotentPatchOperation,
    targetId: number,
    body: B,
    send: (body: B, key: string) => Promise<T>,
  ): Promise<T> => {
    const created = createIdempotentPatchRequest({ operation, jobId, targetId, body, authEpoch: getAuthEpoch() }, { now: Date.now, createKey: createIdempotencyKey });
    if (!created.ok) throw new Error(SAVE_FAILED);
    const { request } = created;
    const result = await runSave(request, () => send(request.body as B, request.key));
    if (result.kind === 'applied') return result.response;
    throw outcomeError(result);
  };

  /** 확정 409 aplus_required_slots_empty 로 서버가 알린 칸(textSlotId → 그때 revision) — 저장 · 제외로 바뀌면 빠진다 */
  const [serverRequiredEmpty, setServerRequiredEmpty] = useState<ReadonlyMap<number, number | null>>(new Map());
  const requiredEmptySaved = useMemo(() => {
    if (!review) return [];
    const local = aplusRequiredEmptyFields(review, APLUS_SPEC, new Map(), excludedSlots);
    return [...local, ...aplusServerRequiredEmpty(review.modules, serverRequiredEmpty, excludedSlots, new Set(local.map((r) => r.key)))];
  }, [review, excludedSlots, serverRequiredEmpty]);
  const requiredEmptyDraft = useMemo(() => (review ? aplusRequiredEmptyFields(review, APLUS_SPEC, drafts, excludedSlots) : []), [review, drafts, excludedSlots]);
  // 슬롯 행 자체가 없는 필수 글 칸(포함 모듈만) — 입력할 textSlotId 가 없어 제외해야 풀린다. 되돌리면 다시 센다
  const requiredMissing = useMemo(() => aplusRequiredMissingFields(review?.modules ?? [], excludedSlots), [review, excludedSlots]);
  const requiredEmptyByKey = new Map<string, 'saved' | 'draft'>([...requiredEmptyDraft.map((r) => [r.key, r.source] as const), ...requiredEmptySaved.map((r) => [r.key, 'saved' as const] as const)]);

  const fieldsOf = (slot: number) => review?.modules.find((m) => m.slot === slot)?.fields ?? [];
  const includedRenders = renders.filter((r) => !excludedSlots.has(r.review.slot));
  // Q-S-1 — 칸 규칙 검사 진행 중만 막는다(실패 · 미연결 null · 미등록은 막지 않음 — 미등록은 확정 요청에 서버가 409 check_not_settled 로 막는다)
  const judgingCount = includedRenders.flatMap((r) => r.review.fields).filter((f) => aplusCheckBlocksConfirm(f.server?.check)).length;

  const layoutPlanOf = (r: LiveModuleRender, f: AplusReviewField, withText: boolean) => {
    const draft = layoutDrafts.get(f.key);
    const box = r.defaultBoxes.get(f.key);
    const saved = r.savedLayouts.get(f.key) ?? null;
    const ctx = r.layoutCtx?.get(f.key);
    const draftLayout: AplusSlotLayoutPatch | undefined = draft && box && ctx ? aplusDraftPatch(draft, ctx) : undefined;
    return planAplusSlotSave({ savedText: f.text, draftText: withText ? drafts.get(f.key) : undefined, savedLayout: saved, draftLayout, autoBox: null, defaultBox: box ?? CANVAS_BOX });
  };
  const isTextDirty = (f: AplusReviewField) => drafts.has(f.key) && drafts.get(f.key) !== f.text;
  const isLayoutDirty = (r: LiveModuleRender, f: AplusReviewField) => layoutDrafts.has(f.key) && layoutPlanOf(r, f, false).kind !== 'skip';

  const saving = savingKeys.size > 0 || savingModules.size > 0 || confirmMutation.isPending || finalizing || uncertainSave !== null;
  const blocks = aplusLiveConfirmBlocks({
    includedCount: includedRenders.length,
    requiredEmptyCount: requiredEmptySaved.length,
    requiredMissingCount: requiredMissing.length,
    judgingCount,
    boundaryCount: confirmBoundaryKeys.size,
    undrawnIncludedCount: includedRenders.filter((r) => !r.model || !r.confirmModel).length,
    unmeasuredIncludedCount: includedRenders.filter((r) => r.confirmModel && !confirmMeasuredOf(r)).length,
    saving,
  });

  const onMeasured = useCallback((slot: number, m: Record<string, AplusBox | null>) => setMeasuredBySlot((prev) => ({ ...prev, [slot]: m })), []);
  const onConfirmMeasured = useCallback((slot: number, m: Record<string, AplusBox | null>) => setConfirmMeasuredBySlot((prev) => ({ ...prev, [slot]: m })), []);

  const refetchResult = () => queryClient.invalidateQueries({ queryKey: pixlateKeys.aplusResult(jobId) });

  const selectField = (key: AplusReviewKey, from: 'left' | 'right') => {
    setSelectedKey(key);
    setSelectedSlot(review?.modules.find((m) => m.fields.some((f) => f.key === key))?.slot ?? null);
    const target = from === 'left' ? rowRefs.current.get(key) : overlayRefs.current.get(key);
    target?.scrollIntoView({ block: 'nearest' });
  };
  const selectModule = (slot: number, from: 'left' | 'right') => {
    setSelectedSlot(slot);
    setSelectedKey((key) => (key && fieldsOf(slot).some((f) => f.key === key) ? key : null));
    const testId = from === 'left' ? `aplus-review-group-${slot}` : `aplus-review-module-${slot}`;
    document.querySelector(`[data-testid="${testId}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  const setMapEntry = <K, V>(setter: React.Dispatch<React.SetStateAction<Map<K, V>>>, key: K, value: V | null) =>
    setter((prev) => {
      const next = new Map(prev);
      if (value === null) next.delete(key);
      else next.set(key, value);
      return next;
    });
  const setFlag = <K,>(setter: React.Dispatch<React.SetStateAction<Set<K>>>, key: K, on: boolean) =>
    setter((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  type SlotBody = { revision: number; text?: string; layoutAdjust?: AplusSlotLayoutPatch };
  /** 실행 취소 · 다시 실행으로 보내는 저장이면 그 명령(성공해야 이력 위치를 옮긴다) */
  type HistoryRun = { direction: 'undo' | 'redo'; command: N5EditCommand };
  type SlotSaveVars = { key: string; textSlotId: number; body: SlotBody; sentLayout: AplusLayoutAdjust | undefined; prevText?: string; history?: HistoryRun };
  /** 칸 저장 — 바뀐 것만. 결과를 알 수 없으면 같은 기록으로 확인한다(sendRecorded). 확인하지 못하면 저장 실패로 둔다(초안 유지) */
  const saveSlot = useMutation({
    mutationFn: ({ textSlotId, body }: SlotSaveVars) =>
      sendRecorded('aplusTextSlotPatch', textSlotId, body, (b, idempotencyKey) => patchAplusTextSlot(jobId, textSlotId, b, { idempotencyKey, timeoutMs: IDEMPOTENT_PATCH_TIMEOUT_MS })),
    onMutate: ({ key }) => {
      setFlag(setSavingKeys, key, true);
      setMapEntry<string, string>(setFieldErrors, key, null);
    },
    onSuccess: (res, { key, body, sentLayout, prevText, textSlotId, history }) => {
      // 이력 — 서버가 확인한 저장만. 번역문 한 단계 = 저장 전 문구 → 저장한 문구(배치는 조작할 때 이미 한 단계로 남았다)
      // 값이 바뀌지 않은 저장(no-op — 응답 revision 이 보낸 revision 과 같음)은 이력에 남기지 않는다(재생 응답도 최초 응답이라 같은 판단)
      const changed = describePatchSuccess(body.revision, readRevision((res.data as { textSlot?: unknown }).textSlot), res.replayed).changed;
      if (history) dispatchHistory({ type: history.direction === 'undo' ? 'undo-succeeded' : 'redo-succeeded', command: history.command });
      else if (changed !== false && body.text !== undefined && prevText !== undefined && prevText !== body.text) {
        dispatchHistory({ type: 'edit-succeeded', command: { kind: 'translation', target: { type: 'block', id: textSlotId }, before: prevText, after: body.text } });
      }
      const next = res.replayed ? null : replaceAplusTextSlot(queryClient.getQueryData(pixlateKeys.aplusResult(jobId)), res.data.textSlot);
      if (next) queryClient.setQueryData(pixlateKeys.aplusResult(jobId), next);
      else void refetchResult();
      // 보낸 값 그대로인 초안만 지운다(저장 중에 더 고친 것은 남긴다)
      if (body.text !== undefined) {
        setDrafts((prev) => {
          if (prev.get(key) !== body.text) return prev;
          const nextDrafts = new Map(prev);
          nextDrafts.delete(key);
          return nextDrafts;
        });
      }
      if (sentLayout) {
        setLayoutDrafts((prev) => {
          if (prev.get(key) !== sentLayout) return prev;
          const nextDrafts = new Map(prev);
          nextDrafts.delete(key);
          return nextDrafts;
        });
      }
    },
    onError: (error, { key, history }) => {
      const failure = toSaveFailure(error);
      // 실행 취소 · 다시 실행 저장 실패 — 이력 위치와 화면은 그대로, 안내만(F-CFM-03 ⑩)
      if (history) dispatchHistory({ type: history.direction === 'undo' ? 'undo-failed' : 'redo-failed' });
      setMapEntry<string, string>(setFieldErrors, key, failureText(failure));
      // 충돌 · 상태 오류 · 결과 불명 — 서버 정본을 다시 받는다. 초안은 지우지 않는다
      void refetchResult();
      if (failure.kind === 'not-editable') void queryClient.invalidateQueries({ queryKey: pixlateKeys.job(jobId), exact: true });
    },
    onSettled: (_r, _e, { key }) => setFlag(setSavingKeys, key, false),
  });

  /** 모듈 [제외하기] · [되돌리기] — bucket 만 바뀐다(문구 · 배치 · state 그대로). 응답은 모듈 전체 */
  const patchModule = useMutation({
    mutationFn: ({ moduleId, body }: { slot: number; moduleId: number; body: { action: 'exclude' | 'restore'; revision: number }; history?: HistoryRun }) =>
      sendRecorded('aplusModulePatch', moduleId, body, (b, idempotencyKey) => patchAplusModule(jobId, moduleId, b, { idempotencyKey, timeoutMs: IDEMPOTENT_PATCH_TIMEOUT_MS })),
    onMutate: ({ slot }) => {
      setFlag(setSavingModules, slot, true);
      setMapEntry<number, string>(setModuleErrors, slot, null);
      setConfirmError(null);
    },
    onSuccess: (res, { moduleId, body, history }) => {
      // 이력 — 제외 · [되돌리기] 각각 한 단계(F-CFM-14 ⑦⑧)
      const changed = describePatchSuccess(body.revision, readRevision(res.data), res.replayed).changed;
      if (history) dispatchHistory({ type: history.direction === 'undo' ? 'undo-succeeded' : 'redo-succeeded', command: history.command });
      else if (changed !== false) {
        const after = body.action === 'exclude' ? 'exclude' : 'include';
        dispatchHistory({
          type: 'edit-succeeded',
          command: { kind: body.action === 'exclude' ? 'section-exclude' : 'section-restore', target: { type: 'section', id: moduleId }, before: after === 'exclude' ? 'include' : 'exclude', after },
        });
      }
      const next = res.replayed ? null : replaceAplusModule(queryClient.getQueryData(pixlateKeys.aplusResult(jobId)), res.data);
      if (next) queryClient.setQueryData(pixlateKeys.aplusResult(jobId), next);
      else void refetchResult();
    },
    onError: (error, { slot, history }) => {
      const failure = toSaveFailure(error);
      if (history) dispatchHistory({ type: history.direction === 'undo' ? 'undo-failed' : 'redo-failed' });
      setMapEntry<number, string>(setModuleErrors, slot, failureText(failure));
      void refetchResult();
    },
    onSettled: (_r, _e, { slot }) => setFlag(setSavingModules, slot, false),
  });

  const toggleModule = (m: AplusPublicModule) => {
    if (typeof m.moduleId !== 'number' || m.revision === null || savingModules.has(m.position) || finalizingRef.current || historyRef.current.inFlight || uncertainRef.current) return;
    patchModule.mutate({ slot: m.position, moduleId: m.moduleId, body: { action: m.bucket === 'exclude' ? 'restore' : 'exclude', revision: m.revision } });
  };

  /** 칸 [확인] 본문(바뀐 것만). 저장할 것이 없으면 kind skip, 보낼 수 없는 배치면 invalid */
  const slotRequestOf = (r: LiveModuleRender, f: AplusReviewField, withText: boolean) => {
    const plan = layoutPlanOf(r, f, withText);
    const slotId = f.server?.textSlotId;
    const revision = f.server?.revision ?? null;
    if (plan.kind !== 'send' || typeof slotId !== 'number' || revision === null) return plan.kind === 'invalid' ? ({ kind: 'invalid', reason: plan.reason } as const) : ({ kind: 'skip' } as const);
    return { kind: 'send', textSlotId: slotId, body: { revision, ...plan.change } as SlotBody } as const;
  };

  const confirmSlot = (r: LiveModuleRender, f: AplusReviewField) => {
    // 실행 취소 · 다시 실행 저장 중에는 새 저장을 시작하지 않는다(저장은 한 번에 하나 — 원본 규격 N5 와 같다)
    if (historyRef.current.inFlight || uncertainRef.current) return;
    const req = slotRequestOf(r, f, true);
    if (req.kind === 'invalid') {
      setMapEntry<string, string>(setFieldErrors, f.key, req.reason === 'out-of-canvas' ? LAYOUT_OUT_OF_CANVAS : LAYOUT_INVALID);
      return;
    }
    if (req.kind === 'skip') {
      // 서버 값과 같아진 초안 — 저장할 것이 없다
      setMapEntry<string, string>(setDrafts, f.key, null);
      setMapEntry<string, AplusLayoutAdjust>(setLayoutDrafts, f.key, null);
      return;
    }
    saveSlot.mutate({ key: f.key, textSlotId: req.textSlotId, body: req.body, sentLayout: req.body.layoutAdjust ? layoutDrafts.get(f.key) : undefined, prevText: f.text });
  };

  // 배치 조작 — 화면 초안만 바꾼다. 조작 한 단계(끌기 · 손잡이는 놓을 때, [+][−] 는 한 번)가 끝나면 셀러 값 전 → 후를 이력에 남긴다
  const layoutDraftsRef = useRef(layoutDrafts);
  useLayoutEffect(() => {
    layoutDraftsRef.current = layoutDrafts;
  }, [layoutDrafts]);
  const gestureRef = useRef(new Map<string, { before: AplusLayoutDraft | undefined; last: AplusLayoutDraft | undefined }>());
  const onAdjust = useCallback((key: AplusReviewKey, next: AplusLayoutAdjust) => {
    if (finalizingRef.current || historyRef.current.inFlight) return;
    const g = gestureRef.current.get(key) ?? { before: layoutDraftsRef.current.get(key), last: undefined };
    // 이력으로 되돌린 정확한 셀러 값에서 이어 조작하면 손대지 않은 항목은 그 값을 지킨다(aplusContinueDraft)
    const draft = aplusContinueDraft(g.last ?? g.before, next);
    gestureRef.current.set(key, { ...g, last: draft });
    setLayoutDrafts((prev) => new Map(prev).set(key, draft));
  }, []);

  const latestRef = useRef({ renders, result, drafts, savingCount: 0, confirming: false });
  useLayoutEffect(() => {
    latestRef.current = { renders, result, drafts, savingCount: savingKeys.size + savingModules.size, confirming: confirmMutation.isPending };
  });
  /** textSlotId → 그 칸 · 모듈 렌더(최신) */
  const slotOf = (textSlotId: number) => {
    for (const r of latestRef.current.renders) {
      const f = r.review.fields.find((x) => x.server?.textSlotId === textSlotId);
      if (f) return { r, f };
    }
    return null;
  };

  const onAdjustEnd = useCallback((key: AplusReviewKey, kind: AplusLayoutStepKind, cancelled: boolean) => {
    const g = gestureRef.current.get(key);
    gestureRef.current.delete(key);
    if (!g) return;
    if (cancelled) {
      // 시스템이 끌기를 취소 — 시작 전 초안으로 돌리고 이력에 남기지 않는다
      setMapEntry<string, AplusLayoutDraft>(setLayoutDrafts, key, g.before ?? null);
      return;
    }
    for (const r of latestRef.current.renders) {
      const f = r.review.fields.find((x) => x.key === key);
      const ctx = f && r.layoutCtx?.get(key);
      if (!f || !ctx || typeof f.server?.textSlotId !== 'number') continue;
      const before = aplusSellerLayoutOf(g.before, ctx);
      const after = aplusSellerLayoutOf(g.last, ctx);
      if (!sameAplusSellerLayout(before, after)) dispatchHistory({ type: 'edit-succeeded', command: { kind, target: { type: 'block', id: f.server.textSlotId }, before, after } });
      return;
    }
  }, [dispatchHistory]);

  /**
   * 실행 취소 · 다시 실행 — 원본 규격 N5(use-n5-edit-session runHistory)와 같은 규칙.
   * - 번역문 · 모듈 제외/되돌리기: 그 값을 다시 PATCH(새 Idempotency-Key · 실행 시점의 최신 revision). 저장에 성공해야 이력 위치를 옮긴다.
   *   그 칸에 저장하지 않은 번역문이 있으면 서버값만 바뀌어 화면과 어긋나므로 시도하지 않는다(실패 안내).
   * - 배치: 셀러 값 그대로의 초안(exact)으로 바꾼다 — 서버 저장은 칸 [확인] · [저장하러 가기]. null · 1.0 · 기본 상자 명시를 합치지 않는다.
   * 저장 중 · 끌기 중 · 확정 중에는 버튼 · 단축키 모두 움직이지 않는다.
   */
  const runHistory = useCallback(
    (direction: 'undo' | 'redo') => {
      if (!isN5GeneralHistoryEnabled() || finalizingRef.current || gestureRef.current.size > 0) return;
      const latest = latestRef.current;
      if (historyRef.current.inFlight || uncertainRef.current || latest.savingCount > 0 || latest.confirming) return;
      const { history } = historyRef.current;
      const command = direction === 'undo' ? peekUndo(history) : peekRedo(history);
      if (!command) return;
      const value = direction === 'undo' ? command.before : command.after;
      const failed = () => dispatchHistory({ type: direction === 'undo' ? 'undo-failed' : 'redo-failed' });
      const succeeded = () => dispatchHistory({ type: direction === 'undo' ? 'undo-succeeded' : 'redo-succeeded', command });

      if (command.kind === 'section-exclude' || command.kind === 'section-restore') {
        const m = latest.result?.modules.find((x) => x.moduleId === command.target.id);
        if (!m || typeof m.moduleId !== 'number' || m.revision === null) return failed();
        document.querySelector(`[data-testid="aplus-review-module-${m.position}"]`)?.scrollIntoView({ block: 'nearest' });
        if (m.bucket === value) return succeeded();
        dispatchHistory({ type: 'save-started', operation: direction });
        patchModule.mutate({ slot: m.position, moduleId: m.moduleId, body: { action: value === 'exclude' ? 'exclude' : 'restore', revision: m.revision }, history: { direction, command } });
        return;
      }
      const found = slotOf(command.target.id);
      if (!found) return failed();
      const { r, f } = found;
      selectField(f.key, 'right');
      if (command.kind === 'translation') {
        const draft = latest.drafts.get(f.key);
        const revision = f.server?.revision ?? null;
        if ((draft !== undefined && draft !== f.text) || revision === null || typeof f.server?.textSlotId !== 'number') return failed();
        dispatchHistory({ type: 'save-started', operation: direction });
        saveSlot.mutate({ key: f.key, textSlotId: f.server.textSlotId, body: { revision, text: value as string }, sentLayout: undefined, history: { direction, command } });
        return;
      }
      const ctx = r.layoutCtx?.get(f.key);
      if (!ctx) return failed();
      setMapEntry<string, AplusLayoutDraft>(setLayoutDrafts, f.key, aplusDraftForSellerLayout(value as AplusSlotLayout, ctx));
      succeeded();
    },
    [dispatchHistory, patchModule, saveSlot], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const undo = useCallback(() => runHistory('undo'), [runHistory]);
  const redo = useCallback(() => runHistory('redo'), [runHistory]);

  // 단축키 — 입력칸의 글자 실행 취소와 열린 확인창은 가로채지 않는다(F-CFM-03 ⑥ · 원본 규격 N5 와 같다)
  useEffect(() => {
    if (!isN5GeneralHistoryEnabled()) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'z') return;
      if (isTypingTarget(e.target) || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [redo, undo]);
  const historyBusy = historySession.inFlight !== null || uncertainSave !== null || savingKeys.size > 0 || savingModules.size > 0 || confirmMutation.isPending || finalizing;

  const issueField = (r: LiveModuleRender, f: AplusReviewField) => ({ slot: r.review.slot, moduleNumber: r.review.moduleNumber, number: f.number, key: f.key });

  /**
   * [저장하러 가기] — 원본 규격 N5 와 같은 순서(PRD F-CFM-09):
   * ① 막을 것(저장 중 · 전체 제외 · 필수 칸 · 판정 중 · 경계 · 못 그림 · 측정 전)이 있으면 이유만 보인다.
   * ② 확인 항목(저장하지 않은 번역문 · 겹침)을 확정 기준으로 정한다 — 배치 초안은 저장할 값이라 확정 기준에 이미 들어 있다.
   * ③ 배치 초안을 칸마다 차례로 저장한다(문구 초안은 보내지 않는다). 하나라도 실패하면 멈춘다.
   * ④ 확인 항목이 있으면 확인창, 없으면 확정.
   */
  async function handleConfirmClick() {
    if (finalizingRef.current || confirmMutation.isPending) return;
    setConfirmError(null);
    if (blocks.length > 0) {
      setShowBlocks(true);
      return;
    }
    setShowBlocks(false);
    const included = includedRenders;
    const issues = buildAplusLiveConfirmIssues({
      unsaved: included.flatMap((r) => r.review.fields.filter(isTextDirty).map((f) => issueField(r, f))),
      fields: included.flatMap((r) => r.review.fields.map((f) => issueField(r, f))),
      overlaps: confirmOverlaps,
    });
    const layoutSaves = included.flatMap((r) => r.review.fields.filter((f) => isLayoutDirty(r, f)).map((f) => ({ r, f })));
    finalizingRef.current = true;
    setFinalizing(true);
    try {
      for (const { r, f } of layoutSaves) {
        const req = slotRequestOf(r, f, false);
        if (req.kind === 'skip') continue;
        if (req.kind === 'invalid') {
          setMapEntry<string, string>(setFieldErrors, f.key, req.reason === 'out-of-canvas' ? LAYOUT_OUT_OF_CANVAS : LAYOUT_INVALID);
          setConfirmError(PHASE_A_FAILED);
          selectField(f.key, 'left');
          return;
        }
        try {
          await saveSlot.mutateAsync({ key: f.key, textSlotId: req.textSlotId, body: req.body, sentLayout: layoutDrafts.get(f.key) });
        } catch {
          setConfirmError(PHASE_A_FAILED);
          selectField(f.key, 'left');
          return;
        }
      }
      if (issues.length > 0) {
        setReviewIssues(issues);
        return;
      }
      await submitConfirm();
    } finally {
      finalizingRef.current = false;
      setFinalizing(false);
    }
  }

  async function submitConfirm() {
    setConfirmError(null);
    try {
      const visible = (blocksQuery.data ?? []).filter(isN5VisibleBlock).map(toBlockViewModel);
      await confirmMutation.mutateAsync({ acknowledgedWarnings: buildAcknowledgedWarnings(visible) });
      // 화면 전환은 재조회한 작업 currentStep 으로 page.tsx 가 정한다(원본 규격과 같다)
    } catch (error) {
      const parsed = error instanceof ApiRequestError ? parseApiError(error.body) : null;
      if (parsed && isAllSectionsExcludedError(parsed)) {
        setConfirmError(APLUS_LIVE_BLOCK_MESSAGES['all-excluded']);
        void refetchResult();
        return;
      }
      if (parsed && isCheckNotSettledError(parsed)) {
        // Q-S-1 — 서버가 이 확정 요청으로 검사를 등록했다(details.blocks · registeredBlockIds 는 빈 배열일 수 있어 읽지 않는다).
        // 오류 안내 없이 결과 판을 다시 받아 칸 상태 · 버튼을 갱신한다. 받는 동안 확정 잠금(저장하는 중…)을 유지한다(원본 규격과 같다)
        setConfirmError(null);
        void queryClient.invalidateQueries({ queryKey: pixlateKeys.n5Blocks(jobId) });
        await queryClient.refetchQueries({ queryKey: pixlateKeys.aplusResult(jobId), exact: true }).catch(() => undefined);
        return;
      }
      const emptySlotIds = readAplusRequiredSlotsEmpty(parsed);
      if (emptySlotIds) {
        // A7(BE 12-04 회신) — 빈 필수 칸으로 거절. 최신 결과 판을 받아 저장값 기준 경고를 다시 그리고, 서버가 알린 칸은 그 revision 동안 빈 필수 칸으로 센다
        setConfirmError(null);
        await queryClient.refetchQueries({ queryKey: pixlateKeys.aplusResult(jobId), exact: true }).catch(() => undefined);
        const fresh = parseAplusPublicResult(queryClient.getQueryData(pixlateKeys.aplusResult(jobId)));
        const revisions = new Map((fresh?.modules ?? []).flatMap((m) => m.texts.flatMap((t) => (typeof t.textSlotId === 'number' ? [[t.textSlotId, t.revision] as const] : []))));
        setServerRequiredEmpty(new Map(emptySlotIds.map((id: number) => [id, revisions.get(id) ?? null] as const)));
        setShowBlocks(true);
        return;
      }
      if (parsed && isInvalidStateError(parsed)) {
        // 빈 필수 슬롯 등 서버 확정 조건 — 세부 사유 필드는 아직 확정되지 않아 읽지 않는다. 최신 결과 판 · 블록을 다시 받아 경고를 저장값 기준으로 다시 그린다
        setConfirmError('지금 상태로는 저장할 수 없습니다. 최신 내용을 다시 불러왔으니 표시된 항목을 확인해 주세요.');
        void refetchResult();
        void queryClient.invalidateQueries({ queryKey: pixlateKeys.n5Blocks(jobId) });
        return;
      }
      setConfirmError(parsed?.message ?? (error instanceof Error ? error.message : '저장하지 못했습니다.'));
    }
  }

  function handleReviewContinue() {
    setReviewIssues(null);
    // 확인창이 열린 사이 생긴 저장 · 막을 것은 다시 본다(원본 규격과 같다)
    if (finalizingRef.current || saving || blocks.length > 0) {
      setShowBlocks(true);
      return;
    }
    finalizingRef.current = true;
    setFinalizing(true);
    void submitConfirm().finally(() => {
      finalizingRef.current = false;
      setFinalizing(false);
    });
  }

  const jobMeta = toJobMetaViewModel(job, countriesQuery.data ?? [], categoriesQuery.data ?? [], INSPECTION_BASIS_LABELS, channelSpecsQuery.data ?? [], OTC_MONOGRAPH_NAMES);

  if (resultQuery.isLoading) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-white">
        <span className="text-sm text-gray-400">검수 데이터를 불러오는 중...</span>
      </div>
    );
  }
  if (resultQuery.isError || !result || !review) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-white">
        <p data-testid="aplus-live-load-error" className="text-sm text-red-500">
          A+ 결과를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.
        </p>
      </div>
    );
  }

  const confirmBlocked = blocks.length > 0;
  const shownBlocks = blocks.filter((b) => b !== 'required-empty');

  return (
    <div className="flex h-full min-h-0 w-full bg-white" data-testid="aplus-live-review">
      <div className="flex h-full min-h-0 min-w-0 flex-1 gap-[clamp(24px,calc((100vw_-_1440px)_*_0.06_+_24px),52px)] pr-[clamp(32px,calc((100vw_-_1440px)_*_0.06_+_32px),60px)] pl-[clamp(0px,calc(6.25vw_-_80px),40px)]">
        {/* 왼쪽 작업 영역(회색 workspace) */}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[#f5f5f5] pt-[96px]">
          <div className="flex shrink-0 items-start justify-between gap-4 pr-6 pl-8">
            <JobMetaTags meta={jobMeta} testId="aplus-live-job-meta" />
            <div className="pt-2">
              <ZoomControls
                zoom={zoom}
                onZoomIn={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
                onZoomOut={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
                onSetZoom={(z) => setZoom(clampZoom(z))}
              />
            </div>
          </div>
          <div ref={translatedScrollRef} data-testid="aplus-review-scroll-translated" className="pix-hover-scroll min-h-0 flex-1 overflow-auto px-12 pt-6 pb-24">
            <div className="flex flex-col gap-4">
              {result.resultId === null && (
                <p data-testid="aplus-live-no-result" className="text-[13px] text-[#707070]">
                  아직 만들어진 A+ 결과가 없습니다.
                </p>
              )}
              {renders.map((r) => {
                const server = moduleBySlot.get(r.review.slot);
                const excluded = excludedSlots.has(r.review.slot);
                const busy = savingModules.has(r.review.slot);
                return (
                  <div key={r.review.slot} className="flex flex-col gap-1">
                    <ModuleCanvas
                      render={r}
                      zoom={zoom}
                      measured={measuredBySlot[r.review.slot]}
                      adjusts={r.adjusts}
                      onMeasured={onMeasured}
                      selectedKey={selectedKey}
                      selectedSlot={selectedSlot}
                      onSelectField={(k) => selectField(k, 'left')}
                      onClearSelection={() => setSelectedKey(null)}
                      onSelectModule={(slot) => selectModule(slot, 'left')}
                      onAdjust={onAdjust}
                      onAdjustEnd={onAdjustEnd}
                      registerOverlay={(k, el) => (el ? overlayRefs.current.set(k, el) : overlayRefs.current.delete(k))}
                      layoutEditable={!excluded && !finalizing}
                      canAdjustField={(f) =>
                        r.defaultBoxes.has(f.key) && aplusLayoutAdjustUnsupported(r.review.module.template, r.review.module.mode, f.fieldPath) === null
                      }
                      interactive={!excluded}
                      showServerStatus={false}
                      unrenderedContent={
                        // 미리보기를 그리지 못해도 모듈 자리 · 번호 · 제외/되돌리기는 남긴다(F-CH-10 — 오류 모듈 자동 제외 금지)
                        r.model ? undefined : (
                          <>
                            {!excluded &&
                              (r.review.server?.missingRequiredTexts ?? []).map((path) => (
                                <div key={path} data-testid={`aplus-live-module-required-missing-${r.review.slot}`} data-field={path} className="flex flex-col gap-1">
                                  <CellFailureMessage kind="requiredEmpty" />
                                  <p className="text-[12px] leading-[normal] font-light tracking-[-0.48px] text-[#707070]">
                                    {path} 칸이 없어 입력할 수 없습니다. 이 모듈을 제외해 주세요.
                                  </p>
                                </div>
                              ))}
                          </>
                        )
                      }
                      canvasOverlay={
                        server && excluded ? (
                          // 원본 규격 N5 섹션 제외와 같은 표시(Figma 1821:49608 · 되돌리기 카드 1898:45712) — 렌더 결과는 흐리게 그대로 둔다
                          <div
                            key="excluded"
                            data-testid={`aplus-live-module-excluded-${r.review.slot}`}
                            className="absolute inset-0 z-[6] flex items-center justify-center overflow-hidden"
                            style={{ backgroundColor: 'rgba(112, 112, 112, 0.24)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' }}
                          >
                            <div className="flex w-max flex-col items-stretch gap-3 rounded-[4px] bg-white px-7 pt-4 pb-3 leading-[normal]">
                              <p className="text-center text-[18px] font-medium tracking-[-0.54px] whitespace-nowrap text-[#171717]">저장 시 제외됩니다</p>
                              <button
                                type="button"
                                data-testid={`aplus-live-module-restore-${r.review.slot}`}
                                disabled={busy}
                                aria-busy={busy}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleModule(server);
                                }}
                                className="flex h-[30px] items-center justify-center rounded-[4px] bg-[#171717] px-5 text-[12px] tracking-[-0.24px] whitespace-nowrap text-white disabled:cursor-not-allowed disabled:bg-[#f5f5f5] disabled:text-[#999]"
                              >
                                되돌리기
                              </button>
                            </div>
                          </div>
                        ) : server ? (
                          // Figma 1860:48214 — 오른쪽 위 12 · 흰 바탕 radius 4. 마우스를 올렸거나 포커스가 있을 때만 보인다
                          <div key="exclude-action" className="absolute top-3 right-3 z-[30] opacity-0 transition-opacity group-focus-within/module:opacity-100 group-hover/module:opacity-100">
                            <button
                              type="button"
                              data-testid={`aplus-live-module-exclude-${r.review.slot}`}
                              disabled={busy}
                              aria-busy={busy}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleModule(server);
                              }}
                              className="flex h-[30px] items-center justify-center rounded-[4px] bg-white px-5 text-[12px] leading-[normal] tracking-[-0.24px] whitespace-nowrap text-[#171717] disabled:cursor-not-allowed disabled:text-[#999]"
                            >
                              제외하기
                            </button>
                          </div>
                        ) : null
                      }
                    />
                    {r.model && !excluded && r.review.server && r.review.server.missingRequiredImages.length > 0 && (
                      // 공개 응답 images[] 는 아직 늘 빈 배열이다(A11 미확정) — 사진을 지어내지 않고 비운 채 그린 사실만 알린다
                      <p data-testid={`aplus-live-module-images-missing-${r.review.slot}`} className="text-[11px] leading-[normal] text-[#999]">
                        이미지를 아직 받지 못해 사진 자리를 비워 두었습니다.
                      </p>
                    )}
                    {moduleErrors.get(r.review.slot) && (
                      <p role="alert" data-testid={`aplus-live-module-error-${r.review.slot}`} className="text-[11px] text-red-500">
                        {moduleErrors.get(r.review.slot)}
                      </p>
                    )}
                  </div>
                );
              })}
              {review.invalidSlots.map((s) => (
                <p key={s.slot} data-testid={`aplus-review-invalid-${s.slot}`} className="text-[12px] text-red-500">
                  모듈을 그릴 수 없습니다.
                </p>
              ))}
            </div>
          </div>
          {/* Figma 1816:36079 「After」 — 원본 규격 N5(544:3168 · 1512:23333)와 같은 실행 취소 · 다시 실행 그룹 · 같은 자리(캔버스 왼쪽 24px · 아래 31px) */}
          {isN5GeneralHistoryEnabled() && (
            <div data-testid="n5-undo-redo-wrap" className="absolute bottom-[31px] left-6 z-10">
              {historySession.notice && (
                <p
                  role="alert"
                  data-testid="n5-history-notice"
                  className="absolute bottom-[56px] left-0 w-[280px] rounded-[6px] border border-[#eaeaea] bg-white px-3 py-2 text-[11px] text-red-500"
                >
                  {N5_SAVE_NOTICE_MESSAGES[historySession.notice]}
                </p>
              )}
              <UndoRedoControls canUndo={!historyBusy && canUndo(historySession.history)} canRedo={!historyBusy && canRedo(historySession.history)} onUndo={undo} onRedo={redo} />
            </div>
          )}
        </div>

        {/* 오른쪽 패널 — 원본 규격 N5Panel 과 같은 폭 · 여백 */}
        <div
          data-testid="aplus-review-panel"
          className="flex h-full w-[var(--n5-panel-width)] shrink-0 flex-col pt-[calc(72px+clamp(16px,2.22vh,24px))] pb-[clamp(32px,5.56vh,60px)] [--n5-panel-width:clamp(360px,calc(100vw_-_1007px),433px)]"
        >
          <div className="flex shrink-0 items-center justify-between pb-[clamp(16px,2.59vh,28px)]">
            <h2 className="text-[18px] leading-[normal] font-medium tracking-[-0.03em] text-[#171717]">번역문 확인 및 수정</h2>
          </div>
          <div className="relative flex min-h-0 flex-1">
            <div className="pix-hover-scroll -mr-1.5 min-h-0 flex-1 overflow-auto">
              <div className="flex w-[var(--n5-panel-width)] min-w-0 flex-col gap-6 pb-[72px] break-words">
                {renders.map((r) => {
                  const excluded = excludedSlots.has(r.review.slot);
                  return (
                    <section
                      key={r.review.slot}
                      data-testid={`aplus-review-group-${r.review.slot}`}
                      data-excluded={excluded || undefined}
                      className={`flex flex-col transition-opacity ${excluded ? 'opacity-40' : ''}`}
                    >
                      <div className="sticky top-0 z-10 flex items-center gap-3 bg-white pb-4">
                        <ModuleTag n={r.review.moduleNumber} selected={selectedSlot === r.review.slot} onSelect={() => selectModule(r.review.slot, 'right')} testId={`aplus-review-group-tag-${r.review.slot}`} />
                        {r.review.displayName && (
                          <p data-testid={`aplus-review-group-name-${r.review.slot}`} className="text-[16px] leading-[normal] tracking-[-0.03em] text-[#171717]">
                            {r.review.displayName}
                          </p>
                        )}
                      </div>
                      <ul className="flex flex-col gap-6">
                        {r.review.fields.map((f) => (
                          <LiveFieldRow
                            key={f.key}
                            field={f}
                            value={drafts.get(f.key) ?? f.text}
                            disabled={excluded || finalizing}
                            dirty={isTextDirty(f) || isLayoutDirty(r, f)}
                            saving={savingKeys.has(f.key)}
                            error={fieldErrors.get(f.key) ?? null}
                            requiredEmpty={excluded ? null : (requiredEmptyByKey.get(f.key) ?? null)}
                            issue={excluded ? null : aplusLiveFieldIssue(boundaryKeys.has(f.key), textOverlaps.has(f.key))}
                            selected={selectedKey === f.key}
                            onSelect={() => selectField(f.key, 'right')}
                            onChange={(text) => setMapEntry<string, string>(setDrafts, f.key, text)}
                            onConfirm={() => confirmSlot(r, f)}
                            registerRow={(el) => (el ? rowRefs.current.set(f.key, el) : rowRefs.current.delete(f.key))}
                          />
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </div>
            </div>
            <div aria-hidden="true" className="pointer-events-none absolute right-0 bottom-0 left-0 h-[72px] bg-gradient-to-b from-white/0 to-white" />
          </div>
          <div className="flex shrink-0 flex-col gap-1">
            {/* 저장 차단 안내 — 원본 규격 N5 와 같은 행. 필수 칸 공란(서버 저장값 기준)은 칸마다 한 줄 */}
            {(requiredEmptySaved.length > 0 || requiredMissing.length > 0) && (
              <div data-testid="aplus-review-block-notice" role="status" className="mb-2 pix-hover-scroll flex max-h-[68px] flex-col gap-1 leading-[normal]">
                {requiredEmptySaved.map((r) => (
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
                {requiredMissing.map((r) => (
                  <div key={r.key} data-testid={`aplus-review-block-row-missing-${r.slot}`} data-field={r.fieldPath} className="flex items-center gap-4 text-[12px]">
                    <div className="flex shrink-0 items-center gap-3">
                      <span className="w-[44px] shrink-0 font-light tracking-[-0.48px] whitespace-nowrap text-[#707070]">모듈 {r.moduleNumber}</span>
                      <span className="w-[120px] shrink-0 tracking-[-0.24px] text-[#ff6a38]">필수 칸 없음</span>
                    </div>
                    <span className="min-w-0 font-light tracking-[-0.48px] break-keep text-[#171717]">
                      {r.fieldPath} 칸이 없어 입력할 수 없습니다.
                      <br />
                      모듈을 제외해 주세요
                    </span>
                  </div>
                ))}
              </div>
            )}
            {showBlocks && shownBlocks.length > 0 && (
              <ul data-testid="aplus-live-block-reasons" role="status" className="mb-2 flex flex-col gap-1">
                {shownBlocks.map((b) => (
                    <li key={b} data-testid={`aplus-live-block-${b}`} className="text-[12px] leading-[normal] font-light tracking-[-0.48px] text-[#171717]">
                      {APLUS_LIVE_BLOCK_MESSAGES[b]}
                    </li>
                  ))}
              </ul>
            )}
            {/* 결과를 알 수 없는 저장 — 확인될 때까지 저장 · 확정이 잠긴다(원본 규격 N5 와 같은 안내) */}
            <SaveRecoveryNotice state={uncertainSave} onRetry={retryServerCheck} testIdPrefix="aplus-live" />
            {confirmError && (
              <p role="alert" data-testid="aplus-live-confirm-error" className="mb-2 text-[12px] text-red-500">
                {confirmError}
              </p>
            )}
            <button
              ref={confirmButtonRef}
              type="button"
              data-testid="aplus-review-save"
              data-blocked={confirmBlocked ? blocks.join(' ') : undefined}
              aria-disabled={confirmBlocked || undefined}
              aria-busy={saving || undefined}
              onClick={() => void handleConfirmClick()}
              className={`h-[45px] w-full rounded-[6px] text-[14px] font-medium tracking-[-0.03em] ${confirmBlocked ? 'bg-[#f5f5f5] text-[#999]' : 'bg-[#171717] text-white'}`}
            >
              {confirmMutation.isPending || finalizing ? '저장하는 중…' : '저장하러 가기'}
            </button>
          </div>
        </div>
      </div>
      {/* 확정 기준 렌더(저장 문구 + 저장 예정 배치) — 문구 초안이 있는 모듈만 화면 밖에 그려 잰다. 확정 판단(경계 · 겹침)에만 쓴다 */}
      <div aria-hidden="true" data-testid="aplus-live-confirm-measure" className="pointer-events-none fixed top-0 -left-[20000px] invisible">
        {renders
          .filter((r) => r.hasTextDraft && r.confirmModel)
          .map((r) => (
            <ConfirmMeasure key={r.review.slot} slot={r.review.slot} model={r.confirmModel!} resolve={r.review.resolve} onMeasured={onConfirmMeasured} />
          ))}
      </div>
      {reviewIssues && (
        <ReviewIssuesDialog
          issues={reviewIssues}
          onCancel={() => setReviewIssues(null)}
          onContinue={handleReviewContinue}
          returnFocusRef={confirmButtonRef}
          formatLocation={(issue) => aplusIssueLocation(issue.sectionOrder, issue.blockOrder ?? 0)}
        />
      )}
    </div>
  );
}

/** 확정 기준 렌더 하나 — 측정 콜백을 안정된 참조로 넘긴다(AplusModule 은 콜백이 바뀌면 다시 잰다) */
function ConfirmMeasure({
  slot,
  model,
  resolve,
  onMeasured,
}: {
  slot: number;
  model: AplusRenderModel;
  resolve: AplusReviewModule['resolve'];
  onMeasured: (slot: number, m: Record<string, AplusBox | null>) => void;
}) {
  const handle = useCallback((m: Record<string, AplusBox | null>) => onMeasured(slot, m), [onMeasured, slot]);
  return <AplusModule model={model} resolve={resolve} scale={1} onMeasured={handle} />;
}

/** 오른쪽 — 칸 하나(번호 · 판정 배지 · 번역문 칸 · [확인] · 연결 원문 카드) */
function LiveFieldRow({
  field,
  value,
  disabled,
  dirty,
  saving,
  error,
  requiredEmpty,
  issue,
  selected,
  onSelect,
  onChange,
  onConfirm,
  registerRow,
}: {
  field: AplusReviewField;
  value: string;
  disabled: boolean;
  /** 저장하지 않은 문구 · 배치 */
  dirty: boolean;
  saving: boolean;
  error: string | null;
  requiredEmpty: 'saved' | 'draft' | null;
  issue: 'imageBoundary' | 'textOverlap' | null;
  selected: boolean;
  onSelect: () => void;
  onChange: (text: string) => void;
  onConfirm: () => void;
  registerRow: (el: HTMLElement | null) => void;
}) {
  const server = field.server;
  // 칸 signals 는 check.state=settled 일 때만 최신 판정으로 보인다(지금 서버는 늘 빈 배열)
  // A+ 칸 자체의 검사 신호는 규칙 검사만 지원한다(BE 12-08) — LLM 축은 읽지 않는다
  const badges = server?.signalsCurrent ? toSignalBadges(server.signals as ApiReviewSignal[], { ruleOnly: true }) : [];
  return (
    <li ref={registerRow} data-testid={`aplus-review-field-${field.key}`} data-selected={selected || undefined} className="relative flex scroll-mt-12 scroll-mb-[72px] flex-col gap-1">
      <div className="mb-1 flex items-center justify-between">
        <BlockNumberBadge index={field.number} isSelected={selected} />
        {dirty && (
          <span role="status" data-testid={`aplus-review-unsaved-${field.key}`} className="text-[12px] leading-[normal] tracking-[-0.24px] text-[#ff6a38]">
            저장하지 않은 수정
          </span>
        )}
      </div>
      {badges.length > 0 && (
        <div data-testid={`aplus-review-translation-signals-${field.key}`} className="mt-2 mb-1">
          <SignalRows badges={badges} testIdPrefix={`aplus-review-signal-${field.key}`} />
        </div>
      )}
      <div onClick={onSelect} className={`rounded-[6px] bg-[#f5f5f5] p-5 ${selected ? 'outline outline-1 outline-[#ff6a38]' : ''}`}>
        <textarea
          data-testid={`aplus-review-editor-${field.key}`}
          aria-label={`${field.number}번 칸 번역문`}
          value={value}
          disabled={disabled}
          placeholder="번역문을 입력해 주세요."
          aria-invalid={requiredEmpty ? true : undefined}
          onChange={(e) => onChange(e.target.value)}
          onFocus={onSelect}
          rows={3}
          className="block w-full resize-none bg-transparent text-[16px] leading-[normal] tracking-[-0.03em] text-[#171717] outline-none placeholder:text-[#999] disabled:cursor-not-allowed [field-sizing:content]"
        />
        <div className="mt-[60px] flex items-end justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            {requiredEmpty && (
              <span data-testid={`aplus-review-required-empty-${field.key}`} data-source={requiredEmpty}>
                <CellFailureMessage kind="requiredEmpty" />
              </span>
            )}
            {issue === 'imageBoundary' && (
              <span data-testid={`aplus-review-boundary-${field.key}`}>
                <CellFailureMessage kind="imageBoundary" />
              </span>
            )}
            {issue === 'textOverlap' && (
              <span data-testid={`aplus-review-overlap-${field.key}`}>
                <CellFailureMessage kind="textOverlap" />
              </span>
            )}
            {server?.check?.state === 'failed' && (
              <span data-testid={`aplus-review-verify-failed-${field.key}`}>
                <CellFailureMessage kind="verify" />
              </span>
            )}
            {error && (
              <p role="alert" data-testid={`aplus-review-save-error-${field.key}`} className="text-[11px] leading-[normal] text-red-500">
                {error}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={disabled || !dirty || saving}
            aria-busy={saving || undefined}
            data-testid={`aplus-review-confirm-${field.key}`}
            onClick={(e) => {
              e.stopPropagation();
              onConfirm();
            }}
            className="flex h-6 shrink-0 items-center justify-center rounded-[4px] bg-white px-2.5 text-[12px] leading-[normal] tracking-[-0.02em] text-[#171717] disabled:cursor-not-allowed disabled:text-[#999]"
          >
            {saving ? '저장 중' : '확인'}
          </button>
        </div>
      </div>
      {field.sources.length > 0 &&
        field.sources.map((s, i) => (
          <SourceCard
            key={s.blockKey}
            fieldKey={field.key}
            index={i}
            blockKey={s.blockKey}
            status={s.sourceStatus}
            detail={s.linked ? linkedSourceDetail(s.linked) : undefined}
            blockLabel=""
            missingNote={s.missingReason === 'blocks-not-loaded' ? '불러오는 중' : undefined}
          />
        ))}
    </li>
  );
}
