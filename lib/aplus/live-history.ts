/**
 * A+ N5 실행 취소 · 다시 실행(PRD F-CFM-03 · F-CFM-14 ⑦⑧) — 셀러 배치 값의 이력 규칙. 순수 함수.
 *
 * 이력 엔진은 원본 규격 N5 와 같은 lib/n5/history.ts 를 그대로 쓴다(서버가 확인한 값만 · 저장 뒤 pointer 이동 · 50단계).
 * 대상 · 값:
 * - 번역문(translation): 대상 block = textSlotId, 값 = 서버에 저장된 문구. 실행 취소 = 그 문구를 다시 PATCH(새 Idempotency-Key · 최신 revision).
 * - 모듈 제외 · 되돌리기(section-exclude · section-restore): 대상 section = moduleId, 값 = bucket. 실행 취소 = 반대 action PATCH.
 * - 배치(box-move · box-resize · font-scale): 대상 block = textSlotId, 값 = **셀러 값 그대로**(AplusSlotLayout — box · fontScale 의 null 을 지킨다).
 *   원본 규격 N5 와 같이 배치 실행 취소 · 다시 실행은 화면 초안만 바꾸고, 서버 저장은 칸 [확인] · [저장하러 가기]가 한다.
 *
 * 왜 화면 크기가 아니라 셀러 값을 담는가 — C-1 에서는 fontScale null(해제 → 자동값) · 1.0(고정) · box null(해제) · 기본 상자 명시가 서로 다른 저장값이다.
 * 화면에 같은 크기로 보여도 합치지 않는다. 그래서 이력으로 되돌린 값은 「정확한 셀러 값」 초안(exact)으로 두고, 저장 본문은 그 값을 그대로 쓴다
 * (planAplusSlotSave 가 저장값과 다른 키만 보낸다). 자동값 복귀(셀러 값 해제)는 일반 실행 취소와 다른 동작이며 이 모듈이 만들지 않는다.
 *
 * React · 브라우저 API 없음(scripts/verify-aplus-typeset-apply.mjs).
 */

import { type AplusAutoAdjust, type AplusLayoutSemantics, aplusLayoutDraftPatchFor, resolveAplusAppliedLayout } from './applied-layout.ts';
import type { AplusBox } from './layout.ts';
import type { AplusLayoutAdjust } from './review.ts';
import { type AplusSlotLayout, type AplusSlotLayoutPatch, NO_SELLER_LAYOUT, mergeAplusSlotLayout } from './slot-save.ts';

/**
 * 화면 배치 초안. exact 가 있으면 이력에서 되돌린 정확한 셀러 값이다(화면 bbox · fontScale 은 그 값을 그린 모습).
 * from 은 exact 초안에서 이어 조작한 초안 — 손대지 않은 항목은 그 정확한 값(null · 1.0 · 기본 상자 명시)을 그대로 지킨다.
 */
export type AplusLayoutDraft = AplusLayoutAdjust & { exact?: AplusSlotLayout; from?: { exact: AplusSlotLayout; bbox: AplusBox; fontScale: number } };

/** 조작으로 생긴 새 화면 값 → 초안. 앞 초안이 정확한 셀러 값(또는 그 이어짐)이면 그 기준을 이어 간다 */
export function aplusContinueDraft(prev: AplusLayoutDraft | undefined, next: AplusLayoutAdjust): AplusLayoutDraft {
  // 조작 결과는 화면 값뿐이다(ModuleCanvas 가 앞 초안을 펼쳐 넘길 수 있어 exact · from 은 버린다)
  const screen: AplusLayoutDraft = { bbox: next.bbox, fontScale: next.fontScale, ...(next.reservedHeight !== undefined ? { reservedHeight: next.reservedHeight } : {}) };
  if (prev?.exact) return { ...screen, from: { exact: prev.exact, bbox: prev.bbox, fontScale: prev.fontScale } };
  if (prev?.from) return { ...screen, from: prev.from };
  return screen;
}

const sameBox = (a: AplusBox | null, b: AplusBox | null) => (a === null || b === null ? a === b : a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

/** 셀러 값이 정확히 같은지 — null 과 1.0, null 상자와 기본 상자 명시는 다르다 */
export const sameAplusSellerLayout = (a: AplusSlotLayout, b: AplusSlotLayout) => sameBox(a.box, b.box) && a.fontScale === b.fontScale;

export interface AplusSlotLayoutContext {
  semantics: AplusLayoutSemantics;
  /** 서버 저장값(없으면 null) */
  saved: AplusSlotLayout | null;
  auto: AplusAutoAdjust | null;
  defaultBox: AplusBox;
  /** 화면 조작 시작값(셀러 → 자동 → 기본) */
  start: { bbox: AplusBox; fontScale: number };
}

/** 초안 → 저장할 부분 조정. exact 면 그 셀러 값 그대로(두 키 모두 — 저장값과 같은 키는 planAplusSlotSave 가 뺀다) */
export function aplusDraftPatch(draft: AplusLayoutDraft, ctx: AplusSlotLayoutContext): AplusSlotLayoutPatch {
  if (draft.exact) return { box: draft.exact.box, fontScale: draft.exact.fontScale };
  if (draft.from) {
    const { from } = draft;
    const legacy = ctx.semantics === 'legacy';
    // 바뀐 항목만 새 값 — 현행(legacy)은 서버 정규화(1.0 = null · 기본 상자로 돌아오면 null)를 따른다
    const box = sameBox(draft.bbox, from.bbox) ? from.exact.box : legacy && from.exact.box === null && sameBox(draft.bbox, ctx.defaultBox) ? null : { ...draft.bbox };
    const fontScale = draft.fontScale === from.fontScale ? from.exact.fontScale : legacy && draft.fontScale === 1 ? null : draft.fontScale;
    return { box, fontScale };
  }
  return aplusLayoutDraftPatchFor(ctx.semantics, draft, ctx.saved, ctx.defaultBox, ctx.start);
}

/** 이 칸의 셀러 값(초안이 있으면 저장값 ⊕ 초안, 없으면 저장값). 이력 값이다 */
export function aplusSellerLayoutOf(draft: AplusLayoutDraft | undefined, ctx: AplusSlotLayoutContext): AplusSlotLayout {
  const saved = ctx.saved ?? NO_SELLER_LAYOUT;
  if (!draft) return { ...saved };
  return mergeAplusSlotLayout(saved, aplusDraftPatch(draft, ctx));
}

/**
 * 셀러 값 → 화면 초안. 저장값과 정확히 같으면 null(초안 없음 — 저장값을 그대로 보인다).
 * 아니면 exact 초안 — 화면 모습은 그 셀러 값에 자동값 · 기본값을 적용한 상자 · 배율이다.
 */
export function aplusDraftForSellerLayout(target: AplusSlotLayout, ctx: Pick<AplusSlotLayoutContext, 'saved' | 'auto' | 'defaultBox'>): AplusLayoutDraft | null {
  if (sameAplusSellerLayout(target, ctx.saved ?? NO_SELLER_LAYOUT)) return null;
  const applied = resolveAplusAppliedLayout(target, ctx.auto);
  return { bbox: { ...(applied.box ?? ctx.defaultBox) }, fontScale: applied.fontScale, exact: { box: target.box ? { ...target.box } : null, fontScale: target.fontScale } };
}

/** 배치 이력 한 단계의 종류 — 끌기 = 위치, 손잡이 = 폭, [+][−] = 글자 배율(원본 규격 N5 와 같은 구분) */
export type AplusLayoutStepKind = 'box-move' | 'box-resize' | 'font-scale';
