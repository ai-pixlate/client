'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { getAuthEpoch } from '@/lib/auth/session-store';
import type { BlockViewModel, PreviewSectionViewModel } from '@/lib/n5/adapter';
import {
  type N5FitAbsence,
  type N5FitEvent,
  type N5FitStates,
  type N5FitView,
  type N5SectionFitSignal,
  buildN5FinalImageFrames,
  isN5FitAwaitingRenderBinding,
  isN5FitSignalUnsettled,
  judgeN5FitSection,
  n5FitAbsenceOf,
  n5FitInputKey,
  n5FitSignalKey,
  n5FitView,
  n5SectionFitSignal,
  reduceN5FitStates,
} from '@/lib/n5/fit-judgement';
import { isLayoutRenderTarget } from '@/lib/n5/layout-adjust';
import { isN5OverlapJudgementEnabled } from '@/lib/n5/overlap-release';
import { adoptionPendingKey } from '@/lib/n5/preview-state';
import { isN5ImageBoundaryEnabled } from '@/lib/n5/release-scope';
import { buildFinalSectionOffsets } from '@/lib/n5/typeset-final-output';

import type { N5EditSessionApi } from './use-n5-edit-session';

/**
 * N5 자리 맞춤 판정(PM 2026-12-01) — 마지막 완료 판정을 브라우저 메모리에만 기억한다.
 *
 * - 진행 신호: /preview 섹션 render(attempt.status · isCurrent — lib/n5/fit-judgement.ts n5SectionFitSignal). 규칙 검사 check.state 는 쓰지 않는다.
 * - 대상: 섹션의 렌더 대상 블록 전체(경고가 없던 블록도 로딩). 제외 섹션은 판정하지 않는다.
 * - 완료: 서버가 최신 입력과 일치한다고 계산한 채택 결과(isCurrent)가 왔을 때. 넘침은 그 응답의 서버 값, 겹침 · 이미지 경계 이탈은
 *   저장된 입력으로 FE 측정기가 잰 값(경계 이탈 = 섹션 촬영 영역 잘림 또는 최종 합성 이미지 이탈 — §6.6). 섹션 렌더 성공만으로 FE 측정까지 끝났다고 보지 않는다.
 * - 채택 대기(끝난 시도가 아직 결과가 아님): 판정 중. 계약대로 한 번 다시 받아도 그대로면 채택 거절로 보고 실패처럼 끝낸다(settledAdoptionKeys).
 * - 실패: 로딩을 끝내고 이전 완료 판정을 유지한다. 늦게 온 이전 시도 결과는 reduceN5FitStates 가 버린다(시도 번호 = 서버 taskId).
 * - 작업 · 계정이 바뀌면 기록을 버린다. 새로고침하면 기록이 없다(판정 없음 — 문제 없음과 다르다).
 */
export interface N5FitJudgementApi {
  viewOf: (blockId: number) => N5FitView | undefined;
  /** 포함 섹션에서 판정 중인 블록 */
  judgingBlockIds: ReadonlySet<number>;
  /** 포함 섹션에서 마지막 완료 판정이 이미지 경계 이탈인 블록 */
  boundaryBlockIds: ReadonlySet<number>;
  /** 포함 섹션 블록의 마지막 완료 겹침 상대(확인창 — 같은 관계 한 번) */
  overlapWithById: ReadonlyMap<number, readonly number[]>;
  /** 판정 기록이 없는 블록의 이유(처음부터 없음 · 서버 이전 결과는 있으나 최신 아님). 기록이 있으면 null */
  absenceOf: (blockId: number) => N5FitAbsence | null;
}

type Store = { owner: string; states: N5FitStates; processed: ReadonlyMap<number, string> };

function sectionSignal(section: PreviewSectionViewModel, settledAdoptionKeys: ReadonlySet<string>): N5SectionFitSignal {
  const { kind, attempt, result, staleReason } = section.renderState;
  const pendingKey = adoptionPendingKey(section.id, section.renderState, section.input.fingerprint);
  return n5SectionFitSignal({ kind, attempt, result, staleReason, adoptionSettled: pendingKey !== null && settledAdoptionKeys.has(pendingKey) });
}

export function useN5FitJudgement({
  jobId,
  sections,
  blocks,
  editSession,
  rerenderingSectionIds,
  settledAdoptionKeys,
}: {
  jobId: string;
  sections: readonly PreviewSectionViewModel[];
  blocks: readonly BlockViewModel[];
  editSession: Pick<N5EditSessionApi, 'measureSavedFitOf' | 'isTypesetMeasurerReady'>;
  /**
   * 저장으로 생긴 재렌더 task 가 아직 끝나지 않은 섹션(번역문 칸이 task 로 안다). /preview 는 task 가 끝난 뒤 다시 받으므로
   * 저장 직후부터 판정 중으로 보이려면 이 값이 필요하다. 마지막 완료 판정은 건드리지 않는다(로딩만 더한다)
   */
  rerenderingSectionIds: ReadonlySet<number>;
  /** 다시 받기를 마친 채택 대기(use-n5-preview-sync.ts) */
  settledAdoptionKeys: ReadonlySet<string>;
}): N5FitJudgementApi {
  const owner = `${jobId}|${getAuthEpoch()}`;
  const [store, setStore] = useState<Store>({ owner, states: new Map(), processed: new Map() });
  const { measureSavedFitOf, isTypesetMeasurerReady } = editSession;
  // 렌더마다 바뀌는 함수 참조로 다시 판정하지 않는다 — 최신 함수는 ref 로 읽고, 측정기 준비 여부가 바뀔 때만 완료 판정을 다시 한다
  const measureRef = useRef(measureSavedFitOf);
  useEffect(() => {
    measureRef.current = measureSavedFitOf;
  });
  const measureGen = isTypesetMeasurerReady ? 1 : 0;
  // 이미지 경계 이탈 판정 릴리스 범위(lib/n5/release-scope.ts) — 꺼지면 판정 결과에서 image-boundary 만 뺀다(칸 안내 · 확정 차단 · 판정 중 유지 모두 없음)
  const [imageBoundaryEnabled] = useState(isN5ImageBoundaryEnabled);
  const storeRef = useRef(store);
  useEffect(() => {
    storeRef.current = store;
  });

  useEffect(() => {
    const base: Store = storeRef.current.owner === owner ? storeRef.current : { owner, states: new Map(), processed: new Map() };
    // 최종 결과물은 원본 이미지마다 하나 — 원본별로 포함 섹션을 쌓는다(다른 원본을 한 이미지로 합치지 않는다)
    const frames = buildN5FinalImageFrames(sections, buildFinalSectionOffsets);
    const included = sections.filter((s) => s.bucket !== 'exclude');
    const events: N5FitEvent[] = [];
    const processed = new Map(base.processed);
    for (const section of included) {
      const signal = sectionSignal(section, settledAdoptionKeys);
      if (signal.kind === 'none') continue;
      const targets = blocks.filter((b) => b.sectionId === section.id && isLayoutRenderTarget(b));
      // 같은 시도라도 판정 입력(저장 입력 연결 · 문장 · 박스 · 배율)이 바뀌면 다시 판정한다 — 처음 잰 값이 최신 입력을 가리지 않게
      const key = `${n5FitSignalKey(signal, measureGen)}#${signal.kind === 'completed' ? n5FitInputKey(targets) : ''}`;
      if (processed.get(section.id) === key) continue;
      const ids = targets.map((b) => b.id);
      if (signal.kind === 'judging') events.push({ type: 'start', attempt: signal.attempt, blockIds: ids });
      else if (signal.kind === 'failed') events.push({ type: 'failure', attempt: signal.attempt, blockIds: ids });
      else {
        // 측정하지 못한 블록은 경계 이탈 unknown(정상 아님) — 측정기가 준비되면 measureGen 이 바뀌어 다시 판정한다
        const judgements = judgeN5FitSection(
          targets.map((block) => {
            const fit = measureRef.current(block);
            return {
              id: block.id,
              overflow: block.serverOverflow === 'legacy' ? null : block.serverOverflow,
              savedBox: fit.savedBox,
              judgeBox: fit.judgeBox,
              // 저장 입력에 연결되지 않은 블록은 서버가 그린 글자를 잰 값이 아니다 — 경계 이탈을 판정하지 않는다(unknown, 연결되면 위 key 로 다시 판정)
              ink: isN5FitAwaitingRenderBinding(section, block) ? 'unmeasured' : fit.ink,
            };
          }),
          { width: section.width, height: section.height },
          frames.get(section.id)?.offset,
          frames.get(section.id)?.image ?? { width: 0, height: 0 },
          { overlap: isN5OverlapJudgementEnabled() },
        );
        events.push({ type: 'start', attempt: signal.attempt, blockIds: ids });
        for (const [blockId, measured] of judgements) {
          const judgement = imageBoundaryEnabled
            ? measured
            : { ...measured, issues: measured.issues.filter((k) => k !== 'image-boundary'), unknown: measured.unknown?.filter((k) => k !== 'image-boundary') };
          // 마지막 완료 판정이 경계 이탈인 블록이 아직 새 저장 입력에 연결되지 않았으면(A ≠ B) 「판정 불가」로 끝내지 않고 판정 중으로 둔다 —
          // 배치를 고쳐 저장한 뒤 이전 입력의 판정이나 잴 수 없는 값으로 확정이 열리지 않게(12-07 Job 107). 연결되면 입력 key 가 바뀌어 다시 판정한다.
          // 경계 이탈 기록이 없던 블록의 판정 불가 처리는 그대로다
          const target = targets.find((b) => b.id === blockId);
          const wasBoundary = base.states.get(blockId)?.last?.issues.includes('image-boundary') === true;
          if (target && wasBoundary && isN5FitAwaitingRenderBinding(section, target)) continue;
          events.push({ type: 'success', attempt: signal.attempt, blockId, judgement });
        }
      }
      processed.set(section.id, key);
    }
    if (events.length === 0 && base === storeRef.current) return;
    const states = events.reduce<N5FitStates>((s, e) => reduceN5FitStates(s, e), base.states);
    setStore({ owner, states, processed });
  }, [owner, sections, blocks, measureGen, settledAdoptionKeys, imageBoundaryEnabled]);

  return useMemo(() => {
    const states = store.owner === owner ? store.states : new Map();
    const includedSectionIds = new Set(sections.filter((s) => s.bucket !== 'exclude').map((s) => s.id));
    const processed = store.owner === owner ? store.processed : new Map<number, string>();
    const unsettledSectionIds = new Set(
      sections.filter((s) => s.bucket !== 'exclude' && isN5FitSignalUnsettled(sectionSignal(s, settledAdoptionKeys), processed.get(s.id))).map((s) => s.id),
    );
    const judgingBlockIds = new Set<number>();
    const boundaryBlockIds = new Set<number>();
    for (const block of blocks) {
      if (!includedSectionIds.has(block.sectionId)) continue;
      const view = n5FitView(states.get(block.id));
      const inFlight = (rerenderingSectionIds.has(block.sectionId) || unsettledSectionIds.has(block.sectionId)) && isLayoutRenderTarget(block);
      if (view.loading || inFlight) judgingBlockIds.add(block.id);
      if (view.issues.includes('image-boundary')) boundaryBlockIds.add(block.id);
    }
    const overlapWithById = new Map<number, readonly number[]>();
    for (const block of blocks) {
      if (!includedSectionIds.has(block.sectionId)) continue;
      const view = n5FitView(states.get(block.id));
      if (view.issues.includes('overlap')) overlapWithById.set(block.id, view.overlapWith);
    }
    const absenceBySection = new Map(
      sections.map((s) => {
        const rs = s.renderState as { result?: { taskId: number } | null };
        return [s.id, n5FitAbsenceOf({ kind: 'missing', attempt: null, result: rs.result ?? null })] as const;
      }),
    );
    return {
      viewOf: (blockId: number) => {
        const view = states.has(blockId) ? n5FitView(states.get(blockId)) : undefined;
        if (!judgingBlockIds.has(blockId)) return view;
        return { issues: view?.issues ?? [], unknown: view?.unknown ?? [], overlapWith: view?.overlapWith ?? [], hasCompleted: view?.hasCompleted ?? false, loading: true };
      },
      judgingBlockIds,
      boundaryBlockIds,
      overlapWithById,
      absenceOf: (blockId: number) => {
        if (states.get(blockId)?.last) return null;
        const block = blocks.find((b) => b.id === blockId);
        return block ? (absenceBySection.get(block.sectionId) ?? 'never') : 'never';
      },
    };
  }, [store, owner, sections, blocks, rerenderingSectionIds, settledAdoptionKeys]);
}
