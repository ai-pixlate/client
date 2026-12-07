'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import type { ApiBlockPatch, ApiLayoutAdjustPatch, ApiTextBlock } from '@/lib/api/n5-schema';
import type { BoundingBox } from '@/lib/api/types';
import {
  canRestoreSectionInN5,
  getBaseFontScale,
  getRerenderTaskId,
  getTranslatedBaseBox,
  getRevisionConflictLatestBlock,
  isRevisionConflict,
  parseApiError,
  type BlockViewModel,
  type PreviewSectionViewModel,
} from '@/lib/n5/adapter';
import { resolveTranslationSaveFailed, resolveTranslationSaveSucceeded, updateTranslationDrafts, type TranslationDraft } from '@/lib/n5/failed-drafts';
import {
  canRedo,
  canStartSave,
  canUndo,
  INITIAL_N5_EDIT_SESSION,
  peekRedo,
  peekUndo,
  reduceN5EditSession,
  type N5EditCommand,
  type N5EditEvent,
  type N5EditSession,
} from '@/lib/n5/history';
import { autoHeightJudgeBox } from '@/lib/n5/auto-height';
import { fitBoxToTextHeight, isSameBox, pruneBlockDrafts, stepFontScale, type N5FontScaleValue } from '@/lib/n5/layout-edit';
import {
  isLayoutRenderTarget,
  toLayoutBox,
} from '@/lib/n5/layout-adjust';
import { createIdempotencyKey } from '@/lib/api/idempotency';
import {
  createIdempotentPatchRequest,
  describePatchSuccess,
  findLayoutAdjustProblems,
  recordCommitOnce,
  type IdempotentPatchRequest,
  type PatchFailure,
} from '@/lib/api/idempotent-patch';
import { getAuthEpoch } from '@/lib/auth/session-store';
import { openTypesetMeasurer, type TypesetMeasurer } from '@/lib/n5/typeset-measurement';
import { type InkBounds, isTypesetRole } from '@/lib/n5/typeset-rules';
import type { UncertainRefetchResult } from '@/lib/n5/uncertain-save';
import { isN5GeneralHistoryEnabled } from '@/lib/n5/release-scope';
import type { TypesetFontGate } from './use-typeset-font-gate';
import type { N5SaveNotice } from '@/lib/n5/messages';
import type { N5ViewMode } from '@/lib/n5/viewport';
import { pixlateKeys, usePatchN5BlockMutation, useUpdateSectionBucketMutation } from '@/lib/queries/pixlate';
import { sectionActionOf, type SectionPatchBody } from '@/lib/queries/section-bucket-mutation';
import { useSaveRecovery, type SaveRunResult } from '@/lib/queries/use-save-recovery';

// ─────────────────────────────────────────────────────────────────
// N5 편집 세션(F-CFM-03) — N5Loaded 하나가 소유하고 캔버스(N5Viewport)와 패널(N5Panel)이 함께 쓴다.
// 이력 계산은 lib/n5/history.ts 를 그대로 쓰고, 여기서는 실제 저장·화면 값 적용만 맡는다.
// 값은 이 화면의 메모리에만 있다. N5 를 벗어나거나 새로고침하면 사라진다.
//
// 저장 위치
// - 번역문·섹션 제외·되돌리기: 기존 PATCH. 성공한 뒤에만 이력·pointer 가 움직인다.
// - 박스 위치·크기·글자 배율·높이(F-CFM-15 layoutAdjust): 조작 중·조작 뒤 모두 세션 local 초안만 바꾼다(PATCH·재렌더 task 없음).
//   조작한 블록은 「배치 미저장」으로 표시해 두고, [저장하러 가기](N5 최종 저장)에서 saveBlockForConfirm 이 같은 PATCH 경로로 저장한다
//   — 실 API·Mock 동일. 같은 블록의 번역 초안과 함께 바뀌었으면 한 요청(trans1 + layoutAdjust, revision 1회)으로 보낸다.
//   실행 취소·다시 실행도 local 초안만 바꾼다. 저장이 실패하면 확정하지 않고 local 초안을 그대로 둔다.
//   초안이 없으면 renderInput 적용값 > /blocks layoutAdjust > 원본 bbox 가 기준이다(getTranslatedBaseBox·getBaseFontScale).
//
// Auto Height — 폭·글자 배율·번역문이 바뀌면 조판 규칙대로 다시 줄바꿈한 높이로 박스를 맞춘다(Figma Text의 Auto height).
// renderInput 이 연결된 블록은 표시와 같은 서버 style 8키로 잰다(역할 기본값으로 다시 재지 않는다). 그 글꼴이 준비되지 않았으면
// 재지 않는다. 연결이 없는 블록(Mock·QA·이전 계약 응답)은 역할 기본값으로 잰다.
// 잴 수 없는 블록(글이 비었거나 조판 역할이 아니거나 폰트가 준비되지 않음)은 기존 자유 크기 조절을 쓴다.
//
// 멱등 저장(blockPatch · sectionPatch 「저장 공통」) — 번역문 [확인] · 배치 저장 · 섹션 제외/되돌리기 · 실행 취소/다시 실행의 서버 저장은
// 사용자 조작마다 요청 기록(대상 · 키 · 본문 · revision · 시작 시각) 하나를 만들어 Idempotency-Key 와 함께 보낸다. 결과를 알 수 없으면
// 같은 기록을 다시 보내 결과를 확인하고(lib/queries/use-save-recovery.ts), 확인될 때까지 저장 잠금을 풀지 않는다.
// 키를 안전하게 만들 수 없거나 본문 형식이 잘못됐으면(NaN · Infinity · undefined 좌표) 보내지 않고 저장 실패로 둔다.
// 같은 기록의 성공은 이력에 한 번만 남긴다(recordCommitOnce). 값이 바뀌지 않은 저장(no-op — 응답 revision 이 그대로)은 이력을 남기지 않는다.
//
// 릴리스 범위(lib/n5/release-scope.ts) — 일반 실행 취소·다시 실행은 12월 화면에서 숨긴다(버튼 · 캔버스 단축키). 이력 · 저장 구현은 그대로 둔다.
//
// 잠금
// - 서버 실행 취소·다시 실행이 진행 중이면(session.inFlight) 새 편집·실행 취소·다시 실행을 시작하지 않는다.
// - 일반 저장은 기존 정책대로 섹션·블록마다 따로 진행할 수 있어 개수(pendingEdits)로 센다. 하나라도 남아 있으면
//   실행 취소·다시 실행을 시작하지 않는다.
// - 같은 tick 의 연속 입력도 막도록 세션과 개수는 ref 를 정본으로 읽는다.
// ─────────────────────────────────────────────────────────────────

type SectionBucket = 'include' | 'exclude';
type HistoryDirection = 'undo' | 'redo';
/** 번역문 이력 값 — 글과 그때의 박스 초안(없으면 서버 박스). FE 내부 값이며 API DTO 가 아니다 */
interface N5TranslationValue {
  text: string;
  bbox: BoundingBox | null;
}

/** 응답을 받지 못한 저장 뒤 서버 상태를 다시 받는 한 번의 기다림 상한(ms) — FE 구현값. 넘으면 「확인하지 못함」으로 두고 잠금은 유지한다 */
export const N5_UNCERTAIN_SAVE_RECONCILE_LIMIT_MS = 15_000;

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
}

/**
 * 미리보기 재렌더 task 를 만든 저장의 이유.
 * - translation: 번역문 [확인] · [저장하러 가기]의 초안 저장 — 번역문 칸에 「재렌더링 중…」(저장 + 재검사)을 보인다
 * - layout: 박스 이동·크기·글자 배율 — 미리보기만 백그라운드로 다시 만든다(번역문 칸 안내 없음)
 * - history: 실행 취소·다시 실행이 다시 저장한 값 — 번역문 칸 안내 없음
 */
export type N5RerenderReason = 'translation' | 'layout' | 'history';
export interface N5RerenderTask {
  taskId: number | null;
  reason: N5RerenderReason;
}

export interface N5EditSessionApi {
  /** 응답을 받지 못한 저장의 결과를 서버에서 확인하는 중(checking) · 확인하지 못함(unconfirmed). 없으면 null — 있는 동안 편집이 잠긴다 */
  uncertainSave: { status: 'checking' | 'unconfirmed' } | null;
  /** [서버 상태 다시 확인] */
  retryServerCheck: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  notice: N5SaveNotice | null;
  /** 서버 실행 취소·다시 실행 진행 중이거나 [저장하러 가기] 최종 저장 중 — 새 편집을 시작하지 않는다 */
  isEditLocked: boolean;
  /**
   * [저장하러 가기] 최종 저장 잠금. 잠긴 동안 사용자 편집(번역 입력·[확인]·박스 이동/크기·글자 배율·실행 취소/다시 실행·섹션 제외/복원)은
   * handler 에서 무시한다 — 저장 대상을 정한 뒤 생긴 local 수정이 confirm 에서 조용히 빠지지 않게 한다. 이미 있던 초안은 그대로 저장한다.
   * 이미 잠겨 있으면 false
   */
  /** 최종 저장 잠금 중(화면 표시용). handler 는 isFinalizationLocked() 로 같은 tick 값을 읽는다 */
  isFinalizing: boolean;
  beginFinalizationLock: () => boolean;
  endFinalizationLock: () => void;
  isFinalizationLocked: () => boolean;

  /** 사용자가 직접 만든 박스(이동·크기·글자 배율·번역 저장으로 생긴 local 초안). Auto Height 표시값은 들어 있지 않다 */
  bboxDrafts: ReadonlyMap<number, BoundingBox>;
  /** 「번역 후」 화면에 그릴 박스 — 사용자 초안 > Auto Height 표시 박스. 둘 다 없으면 서버 박스(getTranslatedBaseBox)를 쓴다 */
  layoutBoxes: ReadonlyMap<number, BoundingBox>;
  /** 끄는 동안의 화면 박스. 서버 박스·Auto Height 표시 박스와 같으면 사용자 초안으로 남기지 않는다 */
  setBboxDraft: (blockId: number, next: BoundingBox) => void;
  /** 손을 놓은 이동·폭 조절 한 번 = 이력 한 단계. 높이는 사용자가 정하지 않는다(PRD v3.6.5 F-CFM-15 — Auto Height 가 정한다) */
  commitBoxEdit: (kind: 'box-move' | 'box-resize', blockId: number, before: BoundingBox, after: BoundingBox) => void;
  /** 이 박스·배율에서 조판이 요구하는 높이로 맞춘 결과. 잴 수 없으면 null — 그 블록은 폭만 바꾸고 높이를 그대로 둔다 */
  fitAutoHeight: (block: BlockViewModel, box: BoundingBox) => { box: BoundingBox; overflow: boolean } | null;
  /** 조판 측정기가 열렸는지(글꼴 확인 뒤) — 자리 맞춤 판정이 측정기 준비 뒤 다시 잰다 */
  isTypesetMeasurerReady: boolean;
  /** 자리 맞춤 판정용 — 저장된 입력으로 잰 판정 박스 · 실제 ink. 잴 수 없으면 ink 'unmeasured' */
  measureSavedFitOf: (block: BlockViewModel) => { savedBox: BoundingBox; judgeBox: BoundingBox; ink: InkBounds | null | 'unmeasured' };
  /** 손잡이 폭 하한(가장 긴 단어 폭, F-CFM-15 ⑮). 잴 수 없으면 null */
  minResizeWidthOf: (block: BlockViewModel, box: BoundingBox) => number | null;
  /** 겹침 계산용 자동 높이 판정 박스(0.5px 규칙 없음). 렌더 대상이 아니면 null, 높이를 못 재면 주어진 박스 그대로 */
  autoHeightJudgeBoxOf: (block: BlockViewModel, box: BoundingBox) => BoundingBox | null;
  /** blockId → 절대 글자 배율 초안. 항목이 없으면 저장 입력의 fontScale(getBaseFontScale) 이다 — 저장하지 않는다 */
  fontScaleDrafts: ReadonlyMap<number, number>;
  /** [+][-] 한 번 — 박스와 배율을 함께 바꾸고 이력 1단계를 남긴다 */
  changeFontScale: (block: BlockViewModel, direction: 'increase' | 'decrease') => void;
  /** 박스를 끄는 동안에는 실행 취소·다시 실행을 시작하지 않는다 */
  setLayoutDragging: (dragging: boolean) => void;

  pendingSectionIds: ReadonlySet<number>;
  failedSectionId: number | null;
  saveSectionBucket: (sectionId: number, bucket: SectionBucket) => void;

  translationDrafts: ReadonlyMap<number, TranslationDraft>;
  updateTranslationDraft: (
    blockId: number,
    update: (prev: TranslationDraft | undefined) => TranslationDraft | undefined,
  ) => void;
  /**
   * 블록별 마지막 서버 저장이 만든 미리보기 재렌더 task 와 그 이유. task 는 이유와 상관없이 추적한다(완료 뒤 재조회 · [저장하러 가기]
   * 최신 미리보기 장벽). 「재렌더링 중…」 안내는 번역문 [확인] 저장(reason 'translation')에만 보인다.
   */
  rerenderTaskByBlock: ReadonlyMap<number, N5RerenderTask>;
  setRerenderTask: (blockId: number, taskId: number | null, reason: N5RerenderReason) => void;
  /** 실행 취소·다시 실행이 409 로 막힌 블록의 서버 최신값. 편집기의 기존 충돌 표시로 보여 준다 */
  historyConflicts: ReadonlyMap<number, ApiTextBlock>;
  clearHistoryConflict: (blockId: number) => void;
  /** 번역문 저장을 시작해도 되면 true 를 돌려주고 진행 중으로 센다. 끝나면 endServerEdit 을 부른다 */
  beginServerEdit: () => boolean;
  endServerEdit: () => void;
  commitTranslation: (blockId: number, before: string, after: string) => void;
  /** 서버 저장(번역문·섹션·배치)이나 서버 실행 취소·다시 실행이 진행 중 — N5 확정(confirm) 전에 모두 끝나야 한다 */
  hasPendingServerEdits: boolean;
  /** 같은 값을 ref 로 바로 읽는다(같은 tick 의 연속 클릭·강제 이벤트 방어용) */
  isServerEditPending: () => boolean;
  /** 저장하지 않은 수정(서버값과 다른 번역 초안 · 배치 미저장)이 있는 블록 — 화면 블록 순서 */
  listUnsavedBlockIds: () => number[];
  /** 배치 초안만(확정 전 저장 대상) */
  listUnsavedLayoutBlockIds: () => number[];
  /** 저장하지 않은 번역문 초안만(확정 때 저장하지 않는다 — 확인창 「저장되지 않은 번역문」) */
  listUnsavedTranslationBlockIds: () => number[];
  /**
   * [저장하러 가기] 한 블록 저장 — 번역 초안만이면 saveTranslation, 배치만이면 PATCH { trans1(서버 현재 값), revision, layoutAdjust },
   * 둘 다면 PATCH { trans1(초안), revision, layoutAdjust } 한 번. 이미 [확인]으로 저장한 번역문은 다시 보내지 않는다.
   * 실패하면 local 초안(번역문·배치)을 그대로 둔다.
   */
  saveBlockForConfirm: (blockId: number) => Promise<TranslationSaveResult>;
  /**
   * 배치(layoutAdjust) 초안이 있는 블록 — 렌더할 때 읽는 반응형 값. 칸의 [확인]이 배치만 바뀌어도 켜지는 기준이다(12-07 Job 107 교착).
   * 확정 버튼이 경계 이탈로 꺼져 있으면 [저장하러 가기]로는 배치를 저장할 수 없으므로, 배치 저장 경로를 확정과 분리한다.
   */
  unsavedLayoutBlockIds: ReadonlySet<number>;
  /**
   * 칸의 [확인] — 배치만 저장한다. 요청은 [저장하러 가기]의 배치 저장과 같다(PATCH { trans1: 서버 현재 값, revision, layoutAdjust } ·
   * 멱등 키 · 결과 불명 재확인 · revision 충돌 · 재확인 실패 정책 모두 같은 경로). 번역문 초안은 보내지도 지우지도 않는다. 확정(confirm)은 부르지 않는다.
   */
  saveLayout: (blockId: number) => Promise<TranslationSaveResult>;
  /**
   * 번역문 한 칸 저장 — PATCH { trans1, revision(실행 시점 최신) }. 칸의 [확인]과 [저장하러 가기]의 미저장 초안 저장이 같은 경로를 쓴다.
   * 성공하면 초안 정리·재렌더 task 기록·이력 1단계, 실패하면 초안을 남기고 실패 표시(409 는 충돌 최신값).
   * 다른 서버 저장이 진행 중이면 시작하지 않는다(started=false).
   */
  saveTranslation: (blockId: number, text: string) => Promise<TranslationSaveResult>;
}

/** 키를 안전하게 만들 수 없거나 본문 형식이 잘못돼 보내지 않은 저장 — 서버에 아무것도 보내지 않았다 */
export class UnsafeSaveRequestError extends Error {
  readonly reason: string;
  readonly problems: string[];
  constructor(reason: string, problems: string[]) {
    super(
      reason === 'key-unavailable'
        ? '이 브라우저에서 저장 요청을 안전하게 만들 수 없어 저장하지 않았습니다.'
        : reason === 'invalid-revision'
          ? '서버에서 확인한 최신 상태가 없어 저장하지 않았습니다. 화면을 새로 고친 뒤 다시 시도해 주세요.'
          : '저장할 값에 잘못된 숫자가 있어 저장하지 않았습니다.',
    );
    this.name = 'UnsafeSaveRequestError';
    this.reason = reason;
    this.problems = problems;
  }
}

/** 결과를 알 수 없던 저장의 반영 여부를 단정할 수 없음 — 서버 현재 값을 다시 받았다 */
export class UncertainSaveResultError extends Error {
  constructor() {
    super('저장 결과를 확인하지 못했습니다. 서버에서 다시 받은 값을 확인한 뒤 다시 저장해 주세요.');
    this.name = 'UncertainSaveResultError';
  }
}

export type TranslationSaveResult =
  | { started: false }
  | { started: true; ok: true; revision: number | null; rerenderTaskId: number | null; /** 서버 정본(PATCH 응답 block). 보낼 것이 없어 PATCH 하지 않았으면 null */ block: ApiTextBlock | null }
  | { started: true; ok: false; conflict: ApiTextBlock | null; error: unknown };

/** 섹션 저장 결과가 실제 변경인가 — no-op(이미 같은 상태 · revision 그대로)은 이력을 남기지 않는다 */
function isSectionChange(
  request: IdempotentPatchRequest<SectionPatchBody>,
  result: SaveRunResult<{ data: { revision?: number | null }; replayed: boolean }>,
): boolean {
  return result.kind === 'applied' && describePatchSuccess(request.revision, result.response.data.revision, result.response.replayed).changed !== false;
}

export function useN5EditSession({
  jobId,
  blocks,
  sections,
  viewMode,
  isFontReady,
  onSelectBlock,
  onSelectSection,
  onSectionExcluded,
}: {
  jobId: string;
  blocks: BlockViewModel[];
  sections: PreviewSectionViewModel[];
  viewMode: N5ViewMode;
  /** 서버 style 글꼴 준비 여부 */
  isFontReady: TypesetFontGate;
  onSelectBlock: (block: BlockViewModel) => void;
  onSelectSection: (sectionId: number) => void;
  onSectionExcluded: (sectionId: number) => void;
}): N5EditSessionApi {
  const queryClient = useQueryClient();
  const { mutateAsync: patchBlock } = usePatchN5BlockMutation(jobId);
  const { mutateAsync: patchSectionBucket } = useUpdateSectionBucketMutation(jobId);

  const [session, setSession] = useState<N5EditSession>(INITIAL_N5_EDIT_SESSION);
  const sessionRef = useRef(session);
  const dispatch = useCallback((event: N5EditEvent) => {
    sessionRef.current = reduceN5EditSession(sessionRef.current, event);
    setSession(sessionRef.current);
  }, []);

  const [pendingEdits, setPendingEdits] = useState(0);
  const pendingEditsRef = useRef(0);
  const beginServerEdit = useCallback(() => {
    if (!canStartSave(sessionRef.current)) return false;
    pendingEditsRef.current += 1;
    setPendingEdits(pendingEditsRef.current);
    return true;
  }, []);
  const endServerEdit = useCallback(() => {
    pendingEditsRef.current -= 1;
    setPendingEdits(pendingEditsRef.current);
  }, []);

  // ── 결과를 알 수 없는 저장(F-CFM-03) ─ 연결 끊김 · 응답 유실 · 시간 초과 · 커밋 여부가 불명확한 5xx. 서버가 이미 반영했을 수 있다.
  // 같은 요청 기록(키 · 본문)을 다시 보내 결과를 확인한다(lib/queries/use-save-recovery.ts). 확인될 때까지 호출부의 저장 흐름이 끝나지 않아
  // 호출부가 잡은 저장 잠금(pendingEdits · inFlight)이 그대로다 — 추가 저장 · 확정 · 실행 취소/다시 실행 · 섹션 제외가 시작되지 않는다.
  // 서버 상태 다시 받기는 한 번에 상한(N5_UNCERTAIN_SAVE_RECONCILE_LIMIT_MS)까지만 기다린다.
  // PM 2026-12-01: 재확인(같은 기록 재전송)마저 결과를 알 수 없으면 「저장 실패」로 끝내 잠금을 푼다(unconfirmedPolicy 'fail').
  // 첫 결과 불명만으로는 풀지 않는다. 저장하지 않았다는 증명이 아니므로 — 번역문은 입력값을 「저장하지 않은 수정」으로 두고 [확인]을 다시 누를 수 있게,
  // 배치는 마지막 확인값(서버 값)으로 되돌린다. 다음 저장은 새 키 · 그때 서버 revision 이라, 앞 요청이 늦게 반영됐다면 409 REVISION_CONFLICT 로 멈춘다.
  const refetchServerState = useCallback(async (): Promise<UncertainRefetchResult> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<UncertainRefetchResult>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), N5_UNCERTAIN_SAVE_RECONCILE_LIMIT_MS);
    });
    const work = Promise.all([
      queryClient.refetchQueries({ queryKey: pixlateKeys.n5Blocks(jobId), exact: true, type: 'all' }, { throwOnError: true }),
      queryClient.refetchQueries({ queryKey: pixlateKeys.n5Preview(jobId), exact: true, type: 'all' }, { throwOnError: true }),
    ]).then(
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
  const uncertainSaveRef = useRef(uncertainSave);
  useEffect(() => {
    uncertainSaveRef.current = uncertainSave;
  });
  /** 성공을 이력에 남긴 요청 기록 키 — 같은 기록의 성공(재전송 · 재생 확인 포함)을 두 번 남기지 않는다 */
  const committedKeysRef = useRef(new Set<string>());

  /**
   * 블록 저장 요청 기록. revision 은 서버가 준 현재 값(/blocks 캐시)만 쓴다. 키를 만들 수 없거나 본문 형식이 잘못되면 null —
   * 키 없이 조용히 보내지 않는다. 잘못된 좌표를 0 · null 로 바꾸거나 반올림하지 않는다(null 은 조정 해제라는 뜻이 있다).
   */
  const createBlockRequest = useCallback(
    (blockId: number, body: ApiBlockPatch): IdempotentPatchRequest<ApiBlockPatch> | UnsafeSaveRequestError => {
      const problems = findLayoutAdjustProblems(body.layoutAdjust);
      if (typeof body.trans1 !== 'string') problems.push('trans1');
      if (problems.length > 0) return new UnsafeSaveRequestError('invalid-body', problems);
      const created = createIdempotentPatchRequest(
        { operation: 'blockPatch', jobId, targetId: blockId, body, authEpoch: getAuthEpoch() },
        { now: Date.now, createKey: createIdempotencyKey },
      );
      return created.ok ? created.request : new UnsafeSaveRequestError(created.reason, created.problems ?? []);
    },
    [jobId],
  );

  /** 섹션 저장 요청 기록 — revision 은 /preview 캐시(서버 정본)의 섹션 revision. 없으면 만들지 않는다(임의 revision 금지) */
  const createSectionRequest = useCallback(
    (sectionId: number, bucket: SectionBucket): IdempotentPatchRequest<SectionPatchBody> | UnsafeSaveRequestError => {
      const revision = queryClient
        .getQueryData<{ sections?: { id?: number | null; revision?: number | null }[] }>(pixlateKeys.n5Preview(jobId))
        ?.sections?.find((section) => section.id === sectionId)?.revision;
      if (revision == null) return new UnsafeSaveRequestError('invalid-revision', ['revision']);
      const created = createIdempotentPatchRequest(
        { operation: 'sectionPatch', jobId, targetId: sectionId, body: { action: sectionActionOf(bucket), revision }, authEpoch: getAuthEpoch() },
        { now: Date.now, createKey: createIdempotencyKey },
      );
      return created.ok ? created.request : new UnsafeSaveRequestError(created.reason, created.problems ?? []);
    },
    [jobId, queryClient],
  );

  /** 블록 저장 한 번(첫 전송 + 결과 불명 복구) */
  const runBlockSave = useCallback(
    (request: IdempotentPatchRequest<ApiBlockPatch>) => runSave(request, () => patchBlock({ request })),
    [patchBlock, runSave],
  );
  const runSectionSave = useCallback(
    (request: IdempotentPatchRequest<SectionPatchBody>) => runSave(request, () => patchSectionBucket({ request })),
    [patchSectionBucket, runSave],
  );

  /** 재생 응답의 block 은 그때 값이다 — 복구가 다시 받은 /blocks 캐시의 현재 값을 쓴다 */
  const serverBlockAfter = useCallback(
    (blockId: number, response: { block?: ApiTextBlock | null }, replayed: boolean): ApiTextBlock | null =>
      replayed
        ? (queryClient.getQueryData<ApiTextBlock[]>(pixlateKeys.n5Blocks(jobId))?.find((b) => b.id === blockId) ?? null)
        : (response.block ?? null),
    [jobId, queryClient],
  );

  // [저장하러 가기] 최종 저장 잠금 — 사용자 편집 handler 가 같은 tick 에도 바로 읽도록 ref 로 둔다(UI disabled 만 믿지 않는다)
  const finalizingRef = useRef(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const beginFinalizationLock = useCallback(() => {
    if (finalizingRef.current) return false;
    finalizingRef.current = true;
    setIsFinalizing(true);
    return true;
  }, []);
  const endFinalizationLock = useCallback(() => {
    finalizingRef.current = false;
    setIsFinalizing(false);
  }, []);
  const isFinalizationLocked = useCallback(() => finalizingRef.current, []);


  // ── 박스·글자 배율 local 초안 ─ 재조회·보기 전환으로 지우지 않는다. 서버에서 블록·섹션이 사라지면 그 초안만 정리한다
  const [bboxDrafts, setBboxDrafts] = useState<ReadonlyMap<number, BoundingBox>>(() => new Map());
  const [fontScaleDrafts, setFontScaleDrafts] = useState<ReadonlyMap<number, number>>(() => new Map());
  // 높이를 사용자가 직접 정하는 모드는 없다(PRD v3.6.5 F-CFM-15 · PM 11-30 N5 9차) — 손잡이는 폭만, 높이는 늘 Auto Height 다
  if (bboxDrafts.size > 0 || fontScaleDrafts.size > 0) {
    const sectionIds = new Set(sections.map((section) => section.id));
    const validBlockIds = new Set(blocks.filter((block) => sectionIds.has(block.sectionId)).map((block) => block.id));
    let prunedBoxes = pruneBlockDrafts(bboxDrafts, validBlockIds);
    // 서버 박스와 같아진 사용자 박스(저장된 배치가 재조회로 서버 박스가 됨·원본으로 되돌림)는 초안이 아니다 — 지워서 그 위에
    // Auto Height 표시가 다시 적용되게 한다. 이력의 「조작 전」 값(논리 배치)도 그래야 서버 박스가 된다
    for (const block of blocks) {
      const draft = prunedBoxes.get(block.id);
      const base = draft ? getTranslatedBaseBox(block) : null;
      if (draft && base && isSameBox(draft, base)) {
        const next = new Map(prunedBoxes);
        next.delete(block.id);
        prunedBoxes = next;
      }
    }
    if (prunedBoxes !== bboxDrafts) setBboxDrafts(prunedBoxes);
    const prunedScales = pruneBlockDrafts(fontScaleDrafts, validBlockIds);
    if (prunedScales !== fontScaleDrafts) setFontScaleDrafts(prunedScales);
  }
  const [translationDrafts, setTranslationDrafts] = useState<ReadonlyMap<number, TranslationDraft>>(() => new Map());
  // 저장 응답을 기다린 뒤에도 최신 화면 값을 보도록 ref 로 읽는다
  const latestRef = useRef({ blocks, sections, translationDrafts, bboxDrafts, fontScaleDrafts, onSelectBlock, onSelectSection });
  useEffect(() => {
    latestRef.current = { blocks, sections, translationDrafts, bboxDrafts, fontScaleDrafts, onSelectBlock, onSelectSection };
  });

  const layoutDraggingRef = useRef(false);
  /** 끌기 시작 순간의 사용자 초안 — 손을 놓을 때 이력의 「조작 전」(논리 박스)으로 쓴다(끄는 동안 초안이 바뀐다) */
  const dragStartRef = useRef<{ drafts: ReadonlyMap<number, BoundingBox> } | null>(null);
  const setLayoutDragging = useCallback((dragging: boolean) => {
    if (dragging && finalizingRef.current) return;
    if (dragging && !layoutDraggingRef.current) dragStartRef.current = { drafts: latestRef.current.bboxDrafts };
    layoutDraggingRef.current = dragging;
  }, []);

  // 측정기는 세션 동안 하나만 연다(폰트 확인·DOM 생성은 한 번). 폰트가 늦게 오면 로딩이 끝날 때 다시 시도한다
  const [measurer, setMeasurer] = useState<TypesetMeasurer | null>(null);
  useEffect(() => {
    let cancelled = false;
    let opened: TypesetMeasurer | null = null;
    const tryOpen = async () => {
      const result = await openTypesetMeasurer();
      if (!result.ok) return;
      if (cancelled || opened) {
        if (result.measurer !== opened) result.measurer.dispose();
        return;
      }
      opened = result.measurer;
      setMeasurer(opened);
      document.fonts.removeEventListener('loadingdone', tryOpen);
    };
    document.fonts.addEventListener('loadingdone', tryOpen);
    void tryOpen();
    return () => {
      cancelled = true;
      document.fonts.removeEventListener('loadingdone', tryOpen);
      opened?.dispose();
    };
  }, []);

  /** 주어진 글·박스·배율로 조판 규칙대로 줄바꿈한 줄 상자 높이(원본 px). 잴 수 없으면 null */
  const measureNeededHeight = useCallback(
    (block: BlockViewModel, text: string, box: BoundingBox, fontScale: number, section: PreviewSectionViewModel | undefined) => {
      const serverStyle = block.renderBinding?.style ?? null;
      if (!measurer || !section || !isTypesetRole(block.role)) return null;
      if (serverStyle && !isFontReady(serverStyle)) return null;
      return measurer.measureTextHeight({
        text,
        role: block.role,
        sourceImageWidth: section.width,
        userFontScale: fontScale,
        bbox: box,
        textAlign: block.textAlign,
        serverStyle,
      });
    },
    [measurer, isFontReady],
  );

  /** 주어진 글·박스·배율로 Auto Height 를 계산한다(화면·저장 안정화 — 0.5px 이하 변화 무시). 잴 수 없으면 null */
  const fitForText = useCallback(
    (block: BlockViewModel, text: string, box: BoundingBox, fontScale: number, section: PreviewSectionViewModel | undefined) => {
      const needed = measureNeededHeight(block, text, box, fontScale, section);
      return needed === null || !section ? null : fitBoxToTextHeight(box, needed, section);
    },
    [measureNeededHeight],
  );

  /**
   * 자리 맞춤 판정용 — 서버에 저장된 입력(저장 번역문 · 서버 기준 박스 · 저장 배율 · 서버 style)으로 잰 판정 박스와 실제 ink.
   * 초안이 아니라 저장값이다(서버 렌더 결과와 같은 입력). 잴 수 없으면(측정기 · 글꼴 준비 전 · 박스 · 역할 없음) ink 'unmeasured' —
   * 경계 이탈을 정상으로 보지 않는다. 측정기가 준비되면 이 함수가 바뀌어 판정을 다시 한다(use-n5-fit-judgement.ts)
   */
  const measureSavedFitOf = useCallback(
    (block: BlockViewModel): { savedBox: BoundingBox; judgeBox: BoundingBox; ink: InkBounds | null | 'unmeasured' } => {
      const section = sections.find((candidate) => candidate.id === block.sectionId);
      const box = getTranslatedBaseBox(block);
      const serverStyle = block.renderBinding?.style ?? null;
      // 박스가 없으면 크기 0 상자 — 겹침에 참여하지 않는다(getBoxIntersection 은 넓이가 있어야 겹침)
      if (!box) return { savedBox: { x: 0, y: 0, width: 0, height: 0 }, judgeBox: { x: 0, y: 0, width: 0, height: 0 }, ink: 'unmeasured' };
      if (!measurer || !section || !isTypesetRole(block.role) || (serverStyle && !isFontReady(serverStyle))) {
        return { savedBox: box, judgeBox: box, ink: 'unmeasured' };
      }
      const input = {
        text: block.translatedText,
        role: block.role,
        sourceImageWidth: section.width,
        userFontScale: getBaseFontScale(block),
        bbox: box,
        textAlign: block.textAlign,
        serverStyle,
      };
      if (!block.translatedText.trim()) return { savedBox: box, judgeBox: box, ink: null };
      const needed = measurer.measureTextHeight(input);
      const measured = measurer.measure(input);
      return {
        savedBox: box,
        judgeBox: needed === null ? box : autoHeightJudgeBox(box, needed, section),
        ink: measured.ok ? measured.ink : 'unmeasured',
      };
    },
    [measurer, isFontReady, sections],
  );

  /** 손잡이 폭 하한 — 지금 글 · 배율 · 서버 style 로 줄바꿈할 때 가장 긴 단어 폭(F-CFM-15 ⑮). 잴 수 없으면 null(하한 없음) */
  const minResizeWidthOf = useCallback(
    (block: BlockViewModel, box: BoundingBox) => {
      const section = sections.find((candidate) => candidate.id === block.sectionId);
      const serverStyle = block.renderBinding?.style ?? null;
      if (!measurer || !section || !isTypesetRole(block.role)) return null;
      if (serverStyle && !isFontReady(serverStyle)) return null;
      return measurer.measureMinContentWidth({
        text: translationDrafts.get(block.id)?.draft ?? block.translatedText,
        role: block.role,
        sourceImageWidth: section.width,
        userFontScale: fontScaleDrafts.get(block.id) ?? getBaseFontScale(block),
        bbox: box,
        textAlign: block.textAlign,
        serverStyle,
      });
    },
    [measurer, isFontReady, sections, translationDrafts, fontScaleDrafts],
  );

  /**
   * 겹침 계산용 자동 높이 판정 박스 — min(줄 상자 높이, 섹션 높이 − y), 0.5px 규칙 없음(lib/n5/auto-height.ts autoHeightJudgeBox).
   * 렌더 대상이 아니면(제외 섹션 · 편집 불가 블록 · 빈 번역문) null. 높이를 못 재면 논리 박스 그대로(추정하지 않는다).
   */
  const autoHeightJudgeBoxOf = useCallback(
    (block: BlockViewModel, box: BoundingBox) => {
      const section = sections.find((candidate) => candidate.id === block.sectionId);
      if (!section || section.bucket === 'exclude' || !block.editable) return null;
      const text = translationDrafts.get(block.id)?.draft ?? block.translatedText;
      if (text.trim() === '') return null;
      const needed = measureNeededHeight(block, text, box, fontScaleDrafts.get(block.id) ?? getBaseFontScale(block), section);
      return needed === null ? box : autoHeightJudgeBox(box, needed, section);
    },
    [measureNeededHeight, sections, translationDrafts, fontScaleDrafts],
  );

  const fitAutoHeight = useCallback(
    (block: BlockViewModel, box: BoundingBox) =>
      fitForText(
        block,
        translationDrafts.get(block.id)?.draft ?? block.translatedText,
        box,
        fontScaleDrafts.get(block.id) ?? getBaseFontScale(block),
        sections.find((section) => section.id === block.sectionId),
      ),
    [fitForText, fontScaleDrafts, sections, translationDrafts],
  );

  // ── Auto Height · 높이 모드 ─ block 마다 개념상 세 박스가 있다:
  //   ① 서버 기준 박스 getTranslatedBaseBox(renderInput 적용 > 저장 layoutAdjust > 원본) — FE 가 바꾸지 않는다
  //   ② 사용자 배치 초안 bboxDrafts — 사용자가 실제로 박스를 조작했을 때만 있다(이동·폭·글자 배율)
  //   ③ Auto Height 표시 박스 autoFitBoxes — 논리 박스(② ?? ①)의 x·y·폭에서 지금 글·배율·서버 style 로 잰 높이(파생값)
  // 높이는 늘 Auto Height 다(PRD v3.6.5 F-CFM-15) — 사용자 배치가 있어도, 저장된 layoutAdjust 높이를 불러와도 ③ 이 높이를 다시 정한다.
  // ③ 은 이력·commitBoxEdit·PATCH·revision 을 만들지 않는다.
  // 측정은 편집 중 선택 block 의 fitAutoHeight 와 같이 렌더 중에 한다(측정기는 이미 열린 숨은 DOM 이라 화면을 바꾸지 않는다).
  // 측정기·서버 글꼴이 준비되지 않았으면(fitForText null) 논리 박스를 그대로 두고, 준비 뒤 다시 잰다.
  const autoFitBoxes = useMemo(() => {
    const boxes = new Map<number, BoundingBox>();
    if (viewMode !== 'translated' || !measurer) return boxes;
    for (const block of blocks) {
      const section = sections.find((candidate) => candidate.id === block.sectionId);
      if (!section || section.bucket === 'exclude' || !block.editable) continue;
      const logical = bboxDrafts.get(block.id) ?? getTranslatedBaseBox(block);
      const text = translationDrafts.get(block.id)?.draft ?? block.translatedText;
      if (!logical || text.trim() === '') continue;
      // 역할·측정기·서버 글꼴 준비 판정은 fitForText 가 한다. 못 재면 논리 박스를 그대로 둔다
      const fitted = fitForText(block, text, logical, fontScaleDrafts.get(block.id) ?? getBaseFontScale(block), section);
      if (fitted && fitted.box !== logical) boxes.set(block.id, fitted.box);
    }
    return boxes;
  }, [viewMode, measurer, blocks, sections, bboxDrafts, fontScaleDrafts, translationDrafts, fitForText]);

  /** 「번역 후」 화면 박스 = Auto Height(논리 박스) — 잴 수 없으면 논리 박스. 항목이 없으면 서버 기준 박스다 */
  const layoutBoxes = useMemo(() => {
    if (bboxDrafts.size === 0) return autoFitBoxes;
    const merged = new Map(bboxDrafts);
    for (const [id, box] of autoFitBoxes) merged.set(id, box);
    return merged;
  }, [autoFitBoxes, bboxDrafts]);
  const autoFitBoxesRef = useRef(autoFitBoxes);
  useEffect(() => {
    autoFitBoxesRef.current = autoFitBoxes;
  });

  /** 사용자 조작 전의 논리 배치 — 사용자 초안이 없으면 서버 박스·배율이다(Auto Height 표시 박스가 아니다) */
  const logicalLayoutOf = useCallback((blockId: number): { bbox: BoundingBox; fontScale: number } | null => {
    const { blocks: latestBlocks, bboxDrafts: boxes, fontScaleDrafts: scales } = latestRef.current;
    const block = latestBlocks.find((candidate) => candidate.id === blockId);
    if (!block) return null;
    const bbox = boxes.get(blockId) ?? getTranslatedBaseBox(block);
    return bbox ? { bbox, fontScale: scales.get(blockId) ?? getBaseFontScale(block) } : null;
  }, []);

  /**
   * 박스 위치·크기·글자 배율을 조정할 수 있는 블록 — 읽기 전용(editable=false, 번역 제외)은 조정하지 않는다.
   * 화면에서 조정 UI 를 숨기는 것과 별개로 handler 에서도 막는다(박스·배율 초안·배치 미저장·이력을 만들지 않는다)
   */
  const isLayoutEditableBlock = useCallback(
    (blockId: number) => latestRef.current.blocks.find((candidate) => candidate.id === blockId)?.editable === true,
    [],
  );

  /** 사용자 박스 초안을 바꾼다. 서버 박스와 같으면(논리적으로 조정 없음) 초안을 지워 Auto Height 표시로 돌아간다 */
  const setUserBox = useCallback((blockId: number, next: BoundingBox) => {
    const block = latestRef.current.blocks.find((candidate) => candidate.id === blockId);
    const base = block ? getTranslatedBaseBox(block) : null;
    setBboxDrafts((drafts) => {
      if (base && isSameBox(base, next)) {
        if (!drafts.has(blockId)) return drafts;
        const pruned = new Map(drafts);
        pruned.delete(blockId);
        return pruned;
      }
      return new Map(drafts).set(blockId, next);
    });
  }, []);
  /** 끄는 동안의 화면 박스 — Auto Height 표시 박스와 같으면 사용자 초안을 만들지 않는다 */
  const setDragBox = useCallback(
    (blockId: number, next: BoundingBox) => {
      if (finalizingRef.current || !isLayoutEditableBlock(blockId)) return;
      const auto = autoFitBoxesRef.current.get(blockId);
      if (auto && isSameBox(auto, next) && !latestRef.current.bboxDrafts.has(blockId)) return;
      setUserBox(blockId, next);
    },
    [isLayoutEditableBlock, setUserBox],
  );

  // ── 번역문 ─ 초안·재렌더 task·충돌을 여기 두어 패널의 저장과 실행 취소가 같은 값을 본다
  const updateTranslationDraft = useCallback(
    (blockId: number, update: (prev: TranslationDraft | undefined) => TranslationDraft | undefined) => {
      setTranslationDrafts((drafts) => updateTranslationDrafts(drafts, blockId, update));
    },
    [],
  );
  /** 사용자 입력 경로 — 최종 저장 중에는 새 초안을 만들지 않는다(저장 결과 반영은 위 updateTranslationDraft 를 쓴다) */
  const updateTranslationDraftByUser = useCallback(
    (blockId: number, update: (prev: TranslationDraft | undefined) => TranslationDraft | undefined) => {
      if (finalizingRef.current) return;
      updateTranslationDraft(blockId, update);
    },
    [updateTranslationDraft],
  );
  // 사용자 편집(초안) · 서버 저장(PATCH 진행 중 = pendingEdits) · 미리보기 재렌더(이 task)는 서로 다른 상태다
  const [rerenderTaskByBlock, setRerenderTaskByBlock] = useState<ReadonlyMap<number, N5RerenderTask>>(() => new Map());
  const setRerenderTask = useCallback((blockId: number, taskId: number | null, reason: N5RerenderReason) => {
    setRerenderTaskByBlock((tasks) => new Map(tasks).set(blockId, { taskId, reason }));
  }, []);
  const [historyConflicts, setHistoryConflicts] = useState<ReadonlyMap<number, ApiTextBlock>>(() => new Map());
  const clearHistoryConflict = useCallback((blockId: number) => {
    setHistoryConflicts((conflicts) => {
      if (!conflicts.has(blockId)) return conflicts;
      const next = new Map(conflicts);
      next.delete(blockId);
      return next;
    });
  }, []);
  // ── 배치(layoutAdjust) ─ 조작은 local 초안만. 서버 저장은 [저장하러 가기]에서 한 번(saveBlockForConfirm) ──
  /** 배치를 조작했지만 아직 서버에 저장하지 않은 블록 */
  const layoutDirtyRef = useRef(new Set<number>());
  // 위 ref 의 렌더용 사본(칸의 [확인] 활성 — unsavedLayoutBlockIds). 저장 경로는 지금처럼 ref 를 읽는다
  const [layoutDirtyIds, setLayoutDirtyIds] = useState<ReadonlySet<number>>(() => new Set());
  const setLayoutDirty = useCallback((blockId: number, dirty: boolean) => {
    if (dirty === layoutDirtyRef.current.has(blockId)) return;
    if (dirty) layoutDirtyRef.current.add(blockId);
    else layoutDirtyRef.current.delete(blockId);
    setLayoutDirtyIds(new Set(layoutDirtyRef.current));
  }, []);
  /** 배치 초안(박스 · 글자 배율)을 버리고 마지막 확인값(서버 값)으로 돌아간다 — 저장 재확인 실패(PM 2026-12-01)에서만 쓴다 */
  const discardLayoutDraft = useCallback((blockId: number) => {
    const without = <T,>(drafts: ReadonlyMap<number, T>) => {
      if (!drafts.has(blockId)) return drafts;
      const next = new Map(drafts);
      next.delete(blockId);
      return next;
    };
    setBboxDrafts(without);
    setFontScaleDrafts(without);
    if (layoutDirtyRef.current.delete(blockId)) setLayoutDirtyIds(new Set(layoutDirtyRef.current));
  }, []);

  /**
   * 저장할 배치 — 사용자 박스 초안(box)·배율 초안(fontScale) 중 있는 것만. 초안이 서버 값과 같아 지워졌으면 그 키는 싣지 않는다(서버 값 유지).
   * 렌더 대상이 아닌 블록(라벨·로고·빈 원문·빈 번역문 — 409 not_render_target)은 보내지 않는다.
   */
  const pendingLayoutPatch = useCallback((blockId: number): ApiLayoutAdjustPatch | null => {
    if (!layoutDirtyRef.current.has(blockId)) return null;
    const { blocks: latestBlocks, bboxDrafts: boxes, fontScaleDrafts: scales } = latestRef.current;
    const block = latestBlocks.find((candidate) => candidate.id === blockId);
    if (!block || !isLayoutRenderTarget(block)) return null;
    const patch: ApiLayoutAdjustPatch = {};
    const box = boxes.get(blockId);
    if (box) patch.box = toLayoutBox(box);
    const fontScale = scales.get(blockId);
    if (fontScale !== undefined) patch.fontScale = fontScale;
    return Object.keys(patch).length > 0 ? patch : null;
  }, []);

  /** 배치 값을 화면에 둔다. 서버 박스·배율과 같으면(조정 없음) 사용자 초안을 지운다 — 그때는 Auto Height 표시 박스가 보인다 */
  const applyLayoutDraft = useCallback(
    (blockId: number, value: { bbox: BoundingBox; fontScale?: number }) => {
      const { fontScale } = value;
      const block = latestRef.current.blocks.find((candidate) => candidate.id === blockId);
      if (fontScale !== undefined && block && fontScale === getBaseFontScale(block)) {
        setFontScaleDrafts((drafts) => {
          if (!drafts.has(blockId)) return drafts;
          const next = new Map(drafts);
          next.delete(blockId);
          return next;
        });
      } else if (fontScale !== undefined) {
        setFontScaleDrafts((drafts) => new Map(drafts).set(blockId, fontScale));
      }
      setUserBox(blockId, value.bbox);
    },
    [setUserBox],
  );

  const commitBoxEdit = useCallback(
    (kind: 'box-move' | 'box-resize', blockId: number, before: BoundingBox, after: BoundingBox) => {
      if (isSameBox(before, after) || finalizingRef.current || !isLayoutEditableBlock(blockId)) return;
      const start = dragStartRef.current;
      // 이력의 이전 값은 화면 박스가 아니라 끌기 시작 때의 논리 박스(사용자 초안 ?? 서버 박스)다 — 실행 취소가 「조작 전」으로
      // 돌아가고(그 위에 Auto Height 가 다시 적용된다), 서버도 원본과 같으면 layoutAdjust null 로 정규화할 수 있다
      const block = latestRef.current.blocks.find((candidate) => candidate.id === blockId);
      const base = block ? getTranslatedBaseBox(block) : null;
      const logicalBefore = (start?.drafts ?? latestRef.current.bboxDrafts).get(blockId) ?? base ?? before;
      const command: N5EditCommand = { kind, target: { type: 'block', id: blockId }, before: logicalBefore, after };
      // 서버에는 보내지 않는다 — [저장하러 가기]에서 저장한다
      setLayoutDirty(blockId, true);
      dispatch({ type: 'edit-succeeded', command });
    },
    [dispatch, isLayoutEditableBlock, setLayoutDirty],
  );

  const changeFontScale = useCallback(
    (block: BlockViewModel, direction: 'increase' | 'decrease') => {
      if (!canStartSave(sessionRef.current) || finalizingRef.current || !isLayoutEditableBlock(block.id)) return;
      const section = sections.find((candidate) => candidate.id === block.sectionId);
      // 단계 계산은 화면 박스(Auto Height 표시 포함)에서, 이력의 이전 값은 논리 배치(사용자 초안 없으면 서버 박스)로
      const bbox = layoutBoxes.get(block.id) ?? getTranslatedBaseBox(block);
      const logical = logicalLayoutOf(block.id);
      if (!section || !bbox || !logical) return;
      const before: N5FontScaleValue = logical;
      // [+][-] 는 영역 중심 기준(PRD v3.6.4 F-CFM-15) — 글자 정렬과 무관하다
      const stepped = stepFontScale({ bbox, fontScale: logical.fontScale }, direction, section);
      if (!stepped) return;
      // 폭은 배율 규칙을 따르고, 높이는 새 글자 크기로 다시 줄바꿈한 결과가 정본이다. 세로도 영역 중심을 유지한다(섹션 안으로만 민다)
      const text = translationDrafts.get(block.id)?.draft ?? block.translatedText;
      // 중심은 화면에 그려진 영역 기준이다 — 2026-11-30 로컬 검수 결정으로 선택 테두리가 그려진 글 박스(Auto Height 표시 박스 ?? 논리 박스)를
      // 따르므로, 사용자가 보는 테두리의 가운데를 유지한다(이전: 논리 박스 가운데)
      const centerY = bbox.y + bbox.height / 2;
      const recenterY = (box: BoundingBox): BoundingBox => ({
        ...box,
        y: Math.min(Math.max(centerY - box.height / 2, 0), Math.max(section.height - box.height, 0)),
      });
      // 높이는 새 글자 크기로 다시 줄바꿈한 결과(Auto Height). 잴 수 없으면 배율 규칙의 박스를 그대로 쓴다
      const fitted = fitForText(block, text, stepped.bbox, stepped.fontScale, section);
      const after: N5FontScaleValue = fitted ? { bbox: recenterY(fitted.box), fontScale: stepped.fontScale } : stepped;
      applyLayoutDraft(block.id, after);
      const command: N5EditCommand = { kind: 'font-scale', target: { type: 'block', id: block.id }, before, after };
      // 서버에는 보내지 않는다 — [저장하러 가기]에서 저장한다
      setLayoutDirty(block.id, true);
      dispatch({ type: 'edit-succeeded', command });
    },
    [applyLayoutDraft, dispatch, fitForText, isLayoutEditableBlock, layoutBoxes, logicalLayoutOf, sections, setLayoutDirty, translationDrafts],
  );

  const commitTranslation = useCallback(
    (blockId: number, beforeText: string, afterText: string) => {
      if (beforeText === afterText) return;
      // 사용자 박스가 있으면 저장한 글로 다시 줄바꿈해 그 박스 높이를 맞춘다(서버에는 보내지 않고, 글과 박스를 한 단계로 되돌린다).
      // 사용자 박스가 없으면 사용자 배치를 만들지 않는다 — Auto Height 표시 박스가 새 글로 다시 잰다
      const { blocks: latestBlocks, sections: latestSections, bboxDrafts: boxes, fontScaleDrafts: scales } = latestRef.current;
      const block = latestBlocks.find((candidate) => candidate.id === blockId);
      const beforeBox = boxes.get(blockId) ?? null;
      const fitted =
        block && beforeBox
          ? fitForText(block, afterText, beforeBox, scales.get(blockId) ?? getBaseFontScale(block), latestSections.find((s) => s.id === block.sectionId))
          : null;
      const afterBox = fitted && beforeBox && !isSameBox(fitted.box, beforeBox) ? fitted.box : beforeBox;
      if (afterBox) setBboxDrafts((drafts) => new Map(drafts).set(blockId, afterBox));
      const before: N5TranslationValue = { text: beforeText, bbox: beforeBox };
      const after: N5TranslationValue = { text: afterText, bbox: afterBox };
      dispatch({ type: 'edit-succeeded', command: { kind: 'translation', target: { type: 'block', id: blockId }, before, after } });
    },
    [dispatch, fitForText],
  );

  /** 409 REVISION_CONFLICT 의 서버 최신 블록 — 기존 충돌 표시로 넘긴다(서버값으로 초안을 덮지 않는다) */
  const recordConflict = useCallback((blockId: number, failure: PatchFailure | null, error: unknown): ApiTextBlock | null => {
    if (failure?.kind !== 'revision-conflict') return null;
    const parsed = parseApiError((error as { body?: unknown } | null)?.body);
    const conflict = parsed && isRevisionConflict(parsed) ? getRevisionConflictLatestBlock(parsed) : null;
    if (conflict) setHistoryConflicts((conflicts) => new Map(conflicts).set(blockId, conflict));
    return conflict;
  }, []);

  const saveTranslationImpl = useCallback(
    async (blockId: number, text: string): Promise<TranslationSaveResult> => {
      const latest = queryClient.getQueryData<ApiTextBlock[]>(pixlateKeys.n5Blocks(jobId))?.find((b) => b.id === blockId);
      if (latest?.revision == null || !beginServerEdit()) return { started: false };
      clearHistoryConflict(blockId);
      const textBeforeSave = latest.trans1 ?? '';
      try {
        const request = createBlockRequest(blockId, { trans1: text, revision: latest.revision });
        if (request instanceof UnsafeSaveRequestError) {
          updateTranslationDraft(blockId, resolveTranslationSaveFailed);
          return { started: true, ok: false, conflict: null, error: request };
        }
        const result = await runBlockSave(request);
        if (result.kind === 'applied') {
          const { data: response, replayed } = result.response;
          const { changed } = describePatchSuccess(request.revision, response.block?.revision, replayed);
          const rerenderTaskId = getRerenderTaskId(response);
          // 값이 바뀌지 않은 저장(no-op)은 새 task 를 만들지 않았다 — 진행 중인 재렌더 추적을 null 로 덮지 않는다
          if (changed !== false) setRerenderTask(blockId, rerenderTaskId, 'translation');
          updateTranslationDraft(blockId, (prev) => resolveTranslationSaveSucceeded(prev, text));
          // 이력은 실제로 값이 바뀐 저장만, 같은 기록은 한 번만(재생 응답의 trans1 은 보낸 글과 같다)
          if (changed !== false && recordCommitOnce(committedKeysRef.current, request.key)) {
            commitTranslation(blockId, textBeforeSave, replayed ? text : (response.block?.trans1 ?? text));
          }
          const block = serverBlockAfter(blockId, response, replayed);
          return { started: true, ok: true, revision: block?.revision ?? null, rerenderTaskId, block };
        }
        if (result.kind === 'abandoned') return { started: true, ok: false, conflict: null, error: null };
        // 초안은 그대로 두고 실패 표시만 켠다(번역문 저장 실패는 입력 유지) — 409 는 기존 충돌 표시로 넘긴다.
        // 결과 불명 뒤 반영 여부를 단정할 수 없는 경우(unknown)도 성공으로 보지 않는다 — 다시 받은 서버 값과 초안이 함께 보인다.
        // 재확인 실패(unconfirmed)도 같다 — 입력값을 유지한 「저장하지 않은 수정」이고 [확인]을 다시 누를 수 있다
        updateTranslationDraft(blockId, resolveTranslationSaveFailed);
        const conflict = recordConflict(blockId, result.failure, result.error);
        return { started: true, ok: false, conflict, error: result.kind === 'unconfirmed' ? new UncertainSaveResultError() : (result.error ?? new UncertainSaveResultError()) };
      } finally {
        endServerEdit();
      }
    },
    [beginServerEdit, clearHistoryConflict, commitTranslation, createBlockRequest, endServerEdit, jobId, queryClient, recordConflict, runBlockSave, serverBlockAfter, setRerenderTask, updateTranslationDraft],
  );
  /** 칸의 [확인] — 최종 저장 중에는 시작하지 않는다(최종 저장 자체는 saveBlockForConfirm 이 같은 경로를 쓴다) */
  const saveTranslation = useCallback(
    async (blockId: number, text: string): Promise<TranslationSaveResult> =>
      finalizingRef.current ? { started: false } : saveTranslationImpl(blockId, text),
    [saveTranslationImpl],
  );

  // ── 섹션 제외·되돌리기(SEC-03) ─ 저장이 끝난 뒤에 반영한다. 제외 여부의 정본은 프리뷰의 bucket/excludedStage 다
  const [pendingSectionIds, setPendingSectionIds] = useState<ReadonlySet<number>>(() => new Set());
  // 같은 tick 의 연속 클릭은 state 갱신 전에 들어오므로 ref 로 한 번 더 막는다
  const pendingSectionIdsRef = useRef(new Set<number>());
  const [failedSectionId, setFailedSectionId] = useState<number | null>(null);

  const saveSectionBucket = useCallback(
    (sectionId: number, bucket: SectionBucket) => {
      if (finalizingRef.current || pendingSectionIdsRef.current.has(sectionId) || !beginServerEdit()) return;
      pendingSectionIdsRef.current.add(sectionId);
      setPendingSectionIds(new Set(pendingSectionIdsRef.current));
      setFailedSectionId((prev) => (prev === sectionId ? null : prev));
      void (async () => {
        try {
          const request = createSectionRequest(sectionId, bucket);
          if (request instanceof UnsafeSaveRequestError) {
            setFailedSectionId(sectionId);
            return;
          }
          // 섹션마다 따로 끝을 기다린다(mutate 의 호출별 콜백은 마지막 호출에만 불린다). 결과 불명이면 같은 기록으로 확인한다
          const result = await runSectionSave(request);
          if (result.kind === 'abandoned') return;
          if (result.kind !== 'applied') {
            setFailedSectionId(sectionId);
            return;
          }
          // 화면은 다시 받은 /preview 가 정본이다. 이력은 실제로 바뀐 저장만, 같은 기록은 한 번만 남긴다
          if (isSectionChange(request, result) && recordCommitOnce(committedKeysRef.current, request.key)) {
            dispatch({
              type: 'edit-succeeded',
              command: {
                kind: bucket === 'exclude' ? 'section-exclude' : 'section-restore',
                target: { type: 'section', id: sectionId },
                before: bucket === 'exclude' ? 'include' : 'exclude',
                after: bucket,
              },
            });
          }
          if (bucket === 'exclude') onSectionExcluded(sectionId);
        } finally {
          pendingSectionIdsRef.current.delete(sectionId);
          setPendingSectionIds(new Set(pendingSectionIdsRef.current));
          endServerEdit();
        }
      })();
    },
    [beginServerEdit, createSectionRequest, dispatch, endServerEdit, onSectionExcluded, runSectionSave],
  );

  // ── 실행 취소·다시 실행
  const revealBlock = useCallback((blockId: number) => {
    const { blocks: latestBlocks, onSelectBlock: select } = latestRef.current;
    const block = latestBlocks.find((candidate) => candidate.id === blockId);
    if (block) select(block);
  }, []);

  const settle = useCallback(
    (direction: HistoryDirection, command: N5EditCommand | null) => {
      if (!command) dispatch({ type: direction === 'undo' ? 'undo-failed' : 'redo-failed' });
      else dispatch({ type: direction === 'undo' ? 'undo-succeeded' : 'redo-succeeded', command });
    },
    [dispatch],
  );

  const runTranslationCommand = useCallback(
    async (direction: HistoryDirection, command: N5EditCommand, value: N5TranslationValue) => {
      const blockId = command.target.id;
      revealBlock(blockId);
      // 저장하지 않은 초안이 있으면 서버값만 바뀌어 화면과 어긋난다 — 초안을 지키고 시도하지 않는다
      if (latestRef.current.translationDrafts.has(blockId)) {
        settle(direction, null);
        return;
      }
      dispatch({ type: 'save-started', operation: direction });
      clearHistoryConflict(blockId);
      // 실행 시점의 최신 revision 을 쓴다. 이력에는 revision 을 담지 않는다
      const latest = queryClient.getQueryData<ApiTextBlock[]>(pixlateKeys.n5Blocks(jobId))?.find((b) => b.id === blockId);
      if (latest?.revision == null) {
        settle(direction, null);
        return;
      }
      // 실행 취소·다시 실행도 새 사용자 조작이다 — 새 요청 기록(새 키)
      const request = createBlockRequest(blockId, { trans1: value.text, revision: latest.revision });
      if (request instanceof UnsafeSaveRequestError) {
        settle(direction, null);
        return;
      }
      const result = await runBlockSave(request);
      if (result.kind === 'applied' && recordCommitOnce(committedKeysRef.current, request.key)) {
        const { data: response, replayed } = result.response;
        if (describePatchSuccess(request.revision, response.block?.revision, replayed).changed !== false) {
          setRerenderTask(blockId, getRerenderTaskId(response), 'history');
        }
        // 저장에 성공한 뒤에만 그 글의 박스로 돌아간다. 초안이 없던 때로 돌아가면 서버 박스를 다시 쓴다
        setBboxDrafts((drafts) => {
          const next = new Map(drafts);
          if (value.bbox) next.set(blockId, value.bbox);
          else next.delete(blockId);
          return next;
        });
        settle(direction, command);
        return;
      }
      // 409 — 서버값으로 덮어쓰지 않고 기존 충돌 표시로 넘긴다. 사용자가 [최신 값 불러오기]를 고를 때만 바뀐다.
      // 결과 불명 뒤 단정할 수 없는 경우도 이력 위치를 옮기지 않는다
      if (result.kind === 'failed' || result.kind === 'unknown') recordConflict(blockId, result.failure, result.error);
      settle(direction, null);
    },
    [clearHistoryConflict, createBlockRequest, dispatch, jobId, queryClient, recordConflict, revealBlock, runBlockSave, setRerenderTask, settle],
  );

  const runSectionCommand = useCallback(
    async (direction: HistoryDirection, command: N5EditCommand, bucket: SectionBucket) => {
      const sectionId = command.target.id;
      const section = latestRef.current.sections.find((candidate) => candidate.id === sectionId);
      // 서버가 거절하는 조건(N3 제외 섹션 복구)은 실행 취소라도 시도하지 않는다
      if (!section || (bucket === 'include' && section.render.status === 'excluded' && !canRestoreSectionInN5(section))) {
        settle(direction, null);
        return;
      }
      dispatch({ type: 'save-started', operation: direction });
      const request = createSectionRequest(sectionId, bucket);
      if (request instanceof UnsafeSaveRequestError) {
        settle(direction, null);
        return;
      }
      const result = await runSectionSave(request);
      if (result.kind === 'applied' && recordCommitOnce(committedKeysRef.current, request.key)) {
        setFailedSectionId((prev) => (prev === sectionId ? null : prev));
        latestRef.current.onSelectSection(sectionId);
        settle(direction, command);
        return;
      }
      settle(direction, null);
    },
    [createSectionRequest, dispatch, runSectionSave, settle],
  );

  // 「번역 전」에는 조정 UI가 없고 원본 bbox를 보이므로 되돌려도 보이지 않는다 — 「번역 후」에서만 동작한다
  const isHistoryAvailable = viewMode === 'translated';

  const runHistory = useCallback(
    (direction: HistoryDirection) => {
      if (!isHistoryAvailable || !isN5GeneralHistoryEnabled() || layoutDraggingRef.current || finalizingRef.current) return;
      // 버튼(canUndo · canRedo)과 같은 조건 — 저장 진행 · 저장 결과 확인 중(결정 44)에는 단축키도 이력을 움직이지 않는다
      if (!canStartSave(sessionRef.current) || pendingEditsRef.current > 0 || uncertainSaveRef.current !== null) return;
      const { history } = sessionRef.current;
      const command = direction === 'undo' ? peekUndo(history) : peekRedo(history);
      if (!command) return;
      const value = direction === 'undo' ? command.before : command.after;
      switch (command.kind) {
        case 'translation':
          void runTranslationCommand(direction, command, value as N5TranslationValue);
          return;
        case 'section-exclude':
        case 'section-restore':
          void runSectionCommand(direction, command, value as SectionBucket);
          return;
        // 배치 실행 취소·다시 실행도 local 초안만 바꾼다 — 서버 저장은 [저장하러 가기]
        case 'box-move':
        case 'box-resize':
          applyLayoutDraft(command.target.id, { bbox: value as BoundingBox });
          setLayoutDirty(command.target.id, true);
          revealBlock(command.target.id);
          settle(direction, command);
          return;
        case 'font-scale': {
          const { bbox, fontScale } = value as N5FontScaleValue;
          applyLayoutDraft(command.target.id, { bbox, fontScale });
          setLayoutDirty(command.target.id, true);
          revealBlock(command.target.id);
          settle(direction, command);
          return;
        }
      }
    },
    [applyLayoutDraft, isHistoryAvailable, revealBlock, runSectionCommand, runTranslationCommand, setLayoutDirty, settle],
  );

  const undo = useCallback(() => runHistory('undo'), [runHistory]);
  const redo = useCallback(() => runHistory('redo'), [runHistory]);

  // 단축키 — 입력칸의 글자 실행 취소와 열린 확인창은 가로채지 않는다(F-CFM-03). 릴리스 범위가 꺼지면 듣지 않는다(lib/n5/release-scope.ts)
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

  /** [저장하러 가기] 대상 — 서버값과 다른 번역 초안 · 배치 미저장(보낼 값이 있는 것). 화면 블록 순서 */
  /** [저장하러 가기]가 저장할 배치(layoutAdjust) 초안이 있는 블록 */
  const listUnsavedLayoutBlockIds = useCallback(
    (): number[] => latestRef.current.blocks.filter((block) => pendingLayoutPatch(block.id) != null).map((block) => block.id),
    [pendingLayoutPatch],
  );
  /** [확인]으로 저장하지 않은 번역문 초안(서버값과 다름)이 있는 블록 — 확정 때 저장하지 않고 확인창 항목으로만 알린다 */
  const listUnsavedTranslationBlockIds = useCallback((): number[] => {
    const { blocks: latestBlocks, translationDrafts: drafts } = latestRef.current;
    const serverText = new Map((queryClient.getQueryData<ApiTextBlock[]>(pixlateKeys.n5Blocks(jobId)) ?? []).map((b) => [b.id, b.trans1 ?? '']));
    return latestBlocks
      .filter((block) => {
        const draft = drafts.get(block.id);
        return draft != null && serverText.has(block.id) && draft.draft !== serverText.get(block.id);
      })
      .map((block) => block.id);
  }, [jobId, queryClient]);

  const listUnsavedBlockIds = useCallback((): number[] => {
    const { blocks: latestBlocks, translationDrafts: drafts } = latestRef.current;
    const serverText = new Map((queryClient.getQueryData<ApiTextBlock[]>(pixlateKeys.n5Blocks(jobId)) ?? []).map((b) => [b.id, b.trans1 ?? '']));
    return latestBlocks
      .filter((block) => {
        const draft = drafts.get(block.id);
        const textChanged = draft != null && serverText.has(block.id) && draft.draft !== serverText.get(block.id);
        return textChanged || pendingLayoutPatch(block.id) != null;
      })
      .map((block) => block.id);
  }, [jobId, pendingLayoutPatch, queryClient]);

  const saveBlockForConfirm = useCallback(
    async (blockId: number): Promise<TranslationSaveResult> => {
      const latest = queryClient.getQueryData<ApiTextBlock[]>(pixlateKeys.n5Blocks(jobId))?.find((b) => b.id === blockId);
      if (latest?.revision == null) return { started: false };
      // PRD v3.6.4 F-CFM-09 — [확인]을 누르지 않은 번역문 초안은 자동 저장하지 않는다(그 칸은 서버에 저장된 이전 문장으로 확정 · 확인창 항목).
      // 여기서는 배치(layoutAdjust)만 보내고 trans1 은 서버 현재 값 그대로다(같은 값은 번역문 변경 없음 — blockPatch no-op 규칙)
      const text: string | null = null;
      const layoutAdjust = pendingLayoutPatch(blockId);
      if (layoutAdjust == null) {
        setLayoutDirty(blockId, false); // 보낼 배치가 없다(서버 값과 같거나 렌더 대상 아님)
        return { started: true, ok: true, revision: latest.revision, rerenderTaskId: null, block: null };
      }
      if (!beginServerEdit()) return { started: false };
      clearHistoryConflict(blockId);
      try {
        // 번역 초안과 배치를 한 요청으로 — revision 은 실행 시점 최신, 저장(revision +1)·재렌더도 한 번
        const request = createBlockRequest(blockId, { trans1: text ?? latest.trans1 ?? '', revision: latest.revision, layoutAdjust });
        if (request instanceof UnsafeSaveRequestError) return { started: true, ok: false, conflict: null, error: request };
        const result = await runBlockSave(request);
        if (result.kind === 'applied') {
          const { data: response, replayed } = result.response;
          const { changed } = describePatchSuccess(request.revision, response.block?.revision, replayed);
          const rerenderTaskId = getRerenderTaskId(response);
          if (changed !== false) setRerenderTask(blockId, rerenderTaskId, text != null ? 'translation' : 'layout');
          if (text != null) updateTranslationDraft(blockId, (prev) => resolveTranslationSaveSucceeded(prev, text));
          setLayoutDirty(blockId, false);
          // 재생 응답이면 다시 받은 /blocks 의 현재 값을 정본 기대값으로 쓴다(그때 block 이 아니라)
          const block = serverBlockAfter(blockId, response, replayed);
          return { started: true, ok: true, revision: block?.revision ?? null, rerenderTaskId, block };
        }
        if (result.kind === 'abandoned') return { started: true, ok: false, conflict: null, error: null };
        // local 초안(번역문·배치)은 그대로 — 확정하지 않고 N5 에 남는다. 409 는 기존 충돌 표시로.
        // 결과 불명 뒤 단정할 수 없으면(unknown) 실패로 둔다 — 다음 [저장하러 가기]는 다시 받은 최신 revision 으로 새 요청(새 키)을 보낸다
        if (text != null) updateTranslationDraft(blockId, resolveTranslationSaveFailed);
        if (result.kind === 'unconfirmed') {
          // 재확인 실패(PM 2026-12-01) — 배치는 마지막 확인값(서버 값)으로 되돌린다. 확정 거절(503 등)은 위처럼 local 초안을 그대로 둔다
          discardLayoutDraft(blockId);
          return { started: true, ok: false, conflict: null, error: new UncertainSaveResultError() };
        }
        const conflict = recordConflict(blockId, result.failure, result.error);
        return { started: true, ok: false, conflict, error: result.error ?? new UncertainSaveResultError() };
      } finally {
        endServerEdit();
      }
    },
    [beginServerEdit, clearHistoryConflict, createBlockRequest, discardLayoutDraft, endServerEdit, jobId, pendingLayoutPatch, queryClient, recordConflict, runBlockSave, serverBlockAfter, setLayoutDirty, setRerenderTask, updateTranslationDraft],
  );

  /** 칸의 [확인] 배치 저장 — 최종 저장 중에는 시작하지 않는다(saveTranslation 과 같은 규칙). 요청 · 복구는 saveBlockForConfirm 그대로 */
  const saveLayout = useCallback(
    async (blockId: number): Promise<TranslationSaveResult> => (finalizingRef.current ? { started: false } : saveBlockForConfirm(blockId)),
    [saveBlockForConfirm],
  );
  // 렌더할 때 읽는 값 — pendingLayoutPatch 와 같은 규칙(dirty · 렌더 대상 · 박스나 배율 초안이 있음)을 현재 state 로 계산한다
  const unsavedLayoutBlockIds = useMemo(() => {
    const ids = new Set<number>();
    for (const block of blocks) {
      if (!layoutDirtyIds.has(block.id) || !isLayoutRenderTarget(block)) continue;
      if (bboxDrafts.has(block.id) || fontScaleDrafts.has(block.id)) ids.add(block.id);
    }
    return ids;
  }, [blocks, bboxDrafts, fontScaleDrafts, layoutDirtyIds]);

  const isIdle = session.inFlight === null && pendingEdits === 0;
  const hasPendingServerEdits = !isIdle;
  const isServerEditPending = useCallback(() => sessionRef.current.inFlight !== null || pendingEditsRef.current > 0, []);

  return {
    canUndo: isHistoryAvailable && isIdle && !isFinalizing && uncertainSave === null && canUndo(session.history),
    canRedo: isHistoryAvailable && isIdle && !isFinalizing && uncertainSave === null && canRedo(session.history),
    undo,
    redo,
    notice: session.notice,
    isEditLocked: session.inFlight !== null || isFinalizing || uncertainSave !== null,
    uncertainSave,
    retryServerCheck,
    isFinalizing,
    beginFinalizationLock,
    endFinalizationLock,
    isFinalizationLocked,
    bboxDrafts,
    layoutBoxes,
    setBboxDraft: setDragBox,
    commitBoxEdit,
    fitAutoHeight,
    autoHeightJudgeBoxOf,
    minResizeWidthOf,
    measureSavedFitOf,
    isTypesetMeasurerReady: measurer !== null,
    fontScaleDrafts,
    changeFontScale,
    setLayoutDragging,
    pendingSectionIds,
    failedSectionId,
    saveSectionBucket,
    translationDrafts,
    updateTranslationDraft: updateTranslationDraftByUser,
    rerenderTaskByBlock,
    setRerenderTask,
    historyConflicts,
    clearHistoryConflict,
    beginServerEdit,
    endServerEdit,
    commitTranslation,
    hasPendingServerEdits,
    isServerEditPending,
    listUnsavedBlockIds,
    listUnsavedLayoutBlockIds,
    listUnsavedTranslationBlockIds,
    saveBlockForConfirm,
    unsavedLayoutBlockIds,
    saveLayout,
    saveTranslation,
  };
}
