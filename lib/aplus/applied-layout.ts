/**
 * A+ 글 칸의 실제 적용값 — 셀러 조정(layoutAdjust) · 시스템 자동 조판(autoAdjust) · 템플릿 기본값을 합치는 규칙.
 * N5 미리보기(app/jobs/[jobId]/_components/aplus/aplus-live-review.tsx)와 조판 측정(lib/aplus/measure-contract.ts)이 함께 쓴다.
 *
 * - 항목별로 따로 고른다: 상자 = 셀러 상자 ?? 자동 상자 ?? 템플릿 기본 상자 · 배율 = 셀러 배율 ?? 자동 배율 ?? 1.
 *   배율은 곱하지 않고 대체한다(기본 30px · 자동 0.9 · 셀러 1.1 → 33px). 템플릿의 기본 크기는 바뀌지 않는다.
 * - 줄바꿈 조정(lineBreakApplied)은 렌더 문구에만 적용한다 — 서버 저장 번역문 · 사용자 편집 원문 · content.csv 의 text 는 그대로다.
 *   규칙은 AI collapse_breaks(server pipeline/handoff/typeset_adjust.py `_BREAK`, aplus-typeset/2 가 그대로 씀)와 같은 정규식이다:
 *   명시적 개행(CRLF · CR · LF · U+2028 · U+2029)과 그 앞뒤 일반 공백 · 탭만 공백 하나로. NBSP(U+00A0) · 좁은 NBSP(U+202F) 등은 건드리지 않는다.
 *   개행이 연속되면 개행마다 공백 하나다(AI 와 같은 결과 — 공백을 다시 합치지 않는다).
 * - 줄바꿈 조정을 셀러 조정이 대체하지 않는다(셀러 조정에는 줄바꿈 항목이 없다). 셀러가 문구를 고친 뒤 계속 쓸지는 BE · AI 결정이다(AI-16 —
 *   서버는 슬롯 문구 저장 때 지난 자동 줄바꿈을 해제한다). FE 는 서버가 준 값을 그대로 적용한다.
 *
 * React · 브라우저 API 없음(scripts/verify-aplus-typeset-apply.mjs).
 */

import type { AplusBox, AplusRenderModel, AplusTextElement } from './layout.ts';
import type { AplusSlotLayout, AplusSlotLayoutPatch } from './slot-save.ts';

/** AI collapse_breaks 와 같은 정규식(전역) */
export const APLUS_LINE_BREAK_PATTERN = /[ \t]*(?:\r\n|\r|\n|\u2028|\u2029)[ \t]*/g;

/** 렌더 문구 — 줄바꿈 조정이 적용됐으면 명시적 개행을 공백 하나로. 원문은 바꾸지 않는다(새 문자열) */
export function aplusRenderText(text: string, lineBreakApplied: boolean): string {
  return lineBreakApplied ? text.replace(APLUS_LINE_BREAK_PATTERN, ' ') : text;
}

/** 시스템 자동 조판값(AI system — 결과 판을 만들 때 한 번). box 는 A+ 전용 nullable(BE 권장안 — 공개 계약 미게시) */
export interface AplusAutoAdjust {
  box: AplusBox | null;
  fontScale: number | null;
  lineBreakApplied: boolean;
}

export type AplusAppliedSource = 'seller' | 'auto' | 'base';

export interface AplusAppliedLayout {
  /** null = 템플릿 기본 상자 */
  box: AplusBox | null;
  /** 실제 배율(기본 1) */
  fontScale: number;
  lineBreakApplied: boolean;
  source: { box: AplusAppliedSource; fontScale: AplusAppliedSource };
}

/** 항목별 우선순위: 셀러 → 자동 → 템플릿 기본. 셀러 null = 해제(자동이 있으면 자동, 없으면 기본) */
export function resolveAplusAppliedLayout(seller: AplusSlotLayout | null, auto: AplusAutoAdjust | null): AplusAppliedLayout {
  const sellerBox = seller?.box ?? null;
  const sellerScale = seller?.fontScale ?? null;
  const autoBox = auto?.box ?? null;
  const autoScale = auto?.fontScale ?? null;
  return {
    box: sellerBox ?? autoBox,
    fontScale: sellerScale ?? autoScale ?? 1,
    lineBreakApplied: auto?.lineBreakApplied === true,
    source: {
      box: sellerBox ? 'seller' : autoBox ? 'auto' : 'base',
      fontScale: sellerScale !== null ? 'seller' : autoScale !== null ? 'auto' : 'base',
    },
  };
}

/** 적용값 → 렌더러 입력(AplusSlotLayout — applyAplusSellerLayouts 가 그리는 값). 기본값만이면 null(조정 없음) */
export function aplusAppliedToRenderLayout(a: AplusAppliedLayout): AplusSlotLayout | null {
  if (a.box === null && a.fontScale === 1) return null;
  return { box: a.box, fontScale: a.fontScale === 1 ? null : a.fontScale };
}

/** 서버 autoAdjust 읽기 — null = 없음, undefined = 형식 오류(그리지 않는다). box · fontScale 은 없어도 된다(원본 규격 AutoAdjust 에는 box 가 없다) */
export function readAplusAutoAdjust(v: unknown, checkBox: (b: unknown) => AplusBox | null): AplusAutoAdjust | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== 'box' && k !== 'fontScale' && k !== 'lineBreakApplied')) return undefined;
  let box: AplusBox | null = null;
  if (o.box !== undefined && o.box !== null) {
    box = checkBox(o.box);
    if (!box) return undefined;
  }
  const fontScale = o.fontScale ?? null;
  if (fontScale !== null && !(typeof fontScale === 'number' && Number.isFinite(fontScale) && fontScale > 0)) return undefined;
  if (o.lineBreakApplied !== undefined && typeof o.lineBreakApplied !== 'boolean') return undefined;
  return { box, fontScale: fontScale as number | null, lineBreakApplied: o.lineBreakApplied === true };
}

// ─────────────────────────────────────────────────────────────────
// 셀러 조정 저장 의미 — 현행(legacy) · C-1(A+ 슬롯 우선 전환)
// ─────────────────────────────────────────────────────────────────

/**
 * legacy — 지금 서버(7b009f2): fontScale 1.0 은 null 로 정규화되고, 저장된 셀러 상자가 없을 때 기본 상자와 같은 상자는 보내지 않는다.
 * c1 — 1.0 · 기본 상자 명시 = 그 값으로 고정하는 셀러 값 · null = 셀러 조정 해제(자동값 → 기본값) · 항목별 null = 그 항목만 해제 · 생략 = 유지.
 * 자동 조판값이 있으면 1.0 과 null 은 다른 결과다. 원본 규격 블록 저장 의미는 이 값과 무관하다(바꾸지 않는다).
 */
export type AplusLayoutSemantics = 'legacy' | 'c1';

const sameBox = (a: AplusBox, b: AplusBox) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * 편집 초안(화면 조작값 — 상자 · 배율 전부) → 저장할 부분 조정.
 * legacy: 서버 현행 정규화(1.0 = null · 저장된 셀러 상자가 없는데 기본 상자와 같으면 null)를 따른다.
 * c1: 조작 시작값(셀러 ?? 자동 ?? 기본)과 달라진 항목만 그 값 그대로 보낸다 — 1.0 · 기본 상자도 값이다. 시작값으로 되돌린 항목은 보내지 않는다(유지).
 * 실제로 저장값과 달라졌는지는 planAplusSlotSave 가 다시 본다.
 */
export function aplusLayoutDraftPatchFor(
  semantics: AplusLayoutSemantics,
  draft: { bbox: AplusBox; fontScale: number },
  saved: AplusSlotLayout | null,
  defaultBox: AplusBox,
  start: { bbox: AplusBox; fontScale: number },
): AplusSlotLayoutPatch {
  if (semantics === 'legacy') {
    const savedBox = saved?.box ?? null;
    return {
      box: savedBox === null && sameBox(draft.bbox, defaultBox) ? null : { ...draft.bbox },
      fontScale: draft.fontScale === 1 ? null : draft.fontScale,
    };
  }
  const patch: AplusSlotLayoutPatch = {};
  if (!sameBox(draft.bbox, start.bbox)) patch.box = { ...draft.bbox };
  if (draft.fontScale !== start.fontScale) patch.fontScale = draft.fontScale;
  return patch;
}

/** 화면 조작 시작값 — 실제 적용값(셀러 → 자동 → 기본) */
export function aplusAdjustStart(applied: AplusAppliedLayout, defaultBox: AplusBox): { bbox: AplusBox; fontScale: number } {
  return { bbox: applied.box ? { ...applied.box } : { ...defaultBox }, fontScale: applied.fontScale };
}

/** 줄바꿈 조정을 렌더 모델에 적용 — 그 경로의 글 요소(따로 놓인 글 · flow 안 글) 문구만 aplusRenderText 로 바꾼 새 모델. 규격 기본 문구는 건드리지 않는다 */
export function applyAplusRenderTexts(model: AplusRenderModel, lineBreakPaths: ReadonlySet<string>): AplusRenderModel {
  if (lineBreakPaths.size === 0) return model;
  const fix = (t: AplusTextElement): AplusTextElement => (!t.fromSpec && lineBreakPaths.has(t.field) ? { ...t, text: aplusRenderText(t.text, true) } : t);
  return {
    ...model,
    elements: model.elements.map((el) => {
      if (el.kind === 'text') return fix(el);
      if (el.kind === 'flow') return { ...el, slots: el.slots.map((s) => (s.text ? { ...s, text: fix(s.text) } : s)) };
      return el;
    }),
  };
}
