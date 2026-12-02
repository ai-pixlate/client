/**
 * A+ 텍스트 슬롯 저장 전 검증 — 개발 화면 · 순수 검증 범위만(운영 슬롯 PATCH 는 정본 확정 전 연결하지 않는다).
 *
 * BE 제안에 대한 FE 수용 방향(공개 OpenAPI 미반영):
 * - 최종 적용 슬롯 상자가 970×300 캔버스를 벗어나면 서버는 400 VALIDATION_ERROR 이고 상자를 고쳐 주지 않는다 → FE 가 보내기 전에 막는다.
 * - revision 만 있는 요청은 422 → 바뀐 것이 없으면 요청 자체를 만들지 않는다(빈 layoutAdjust 도 만들지 않는다).
 * - A+ 슬롯 수정은 원본 블록(blockStatus · trans1 · revision)을 바꾸지 않는다 — 여기서 만드는 변경 묶음에는 text · layoutAdjust 만 있다.
 *
 * 여기서 만드는 AplusSlotChange 는 FE 안의 「바뀐 것」 묶음이다. 실제 요청 본문 필드 이름 · revision 위치는 계약 확정 뒤 정한다.
 * 슬롯 상자 경계(이 파일)와 글자 ink 경계(조판 진단)는 다른 판정이다 — 섞지 않는다.
 *
 * React · 경로 별칭 없이 Node 에서 검증한다(scripts/verify-aplus-slot-save.mjs).
 */

import { APLUS_SLOT_BOUNDS } from './review.ts';
import type { AplusBox } from './layout.ts';

export type AplusSlotBoxCheck =
  | { kind: 'ok'; box: AplusBox }
  /** 좌표 · 크기가 유한한 수가 아니다 */
  | { kind: 'invalid-number' }
  /** 폭 · 높이가 0 이하 */
  | { kind: 'invalid-size' }
  /** 캔버스(970×300) 밖으로 나간다 — 경계에 꼭 맞는 것은 밖이 아니다 */
  | { kind: 'out-of-canvas' };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function checkAplusSlotBox(box: unknown, canvas: { width: number; height: number } = APLUS_SLOT_BOUNDS): AplusSlotBoxCheck {
  const b = box as Partial<AplusBox> | null;
  if (!b || typeof b !== 'object' || !isNum(b.x) || !isNum(b.y) || !isNum(b.w) || !isNum(b.h)) return { kind: 'invalid-number' };
  if (b.w <= 0 || b.h <= 0) return { kind: 'invalid-size' };
  if (b.x < 0 || b.y < 0 || b.x + b.w > canvas.width || b.y + b.h > canvas.height) return { kind: 'out-of-canvas' };
  return { kind: 'ok', box: { x: b.x, y: b.y, w: b.w, h: b.h } };
}

/** 셀러 명시 조정값 — null 은 「명시 값 없음(자동값 또는 기본값을 쓴다)」 */
export interface AplusSlotLayout {
  box: AplusBox | null;
  fontScale: number | null;
}

/** 부분 조정 — 키가 없으면 유지, null 이면 해제(C-1: 자동값 또는 기본값으로), 값이면 그 값 */
export interface AplusSlotLayoutPatch {
  box?: AplusBox | null;
  fontScale?: number | null;
}

export const NO_SELLER_LAYOUT: AplusSlotLayout = { box: null, fontScale: null };

export function mergeAplusSlotLayout(saved: AplusSlotLayout | null, patch: AplusSlotLayoutPatch): AplusSlotLayout {
  const base = saved ?? NO_SELLER_LAYOUT;
  return {
    box: Object.hasOwn(patch, 'box') ? (patch.box ?? null) : base.box,
    fontScale: Object.hasOwn(patch, 'fontScale') ? (patch.fontScale ?? null) : base.fontScale,
  };
}

/** 최종 적용 상자 — 셀러 명시 값이 우선이고, 없으면 자동 조정 상자, 그것도 없으면 템플릿 기본 상자 */
export function appliedAplusSlotBox(layout: AplusSlotLayout, fallback: { autoBox: AplusBox | null; defaultBox: AplusBox }): AplusBox {
  return layout.box ?? fallback.autoBox ?? fallback.defaultBox;
}

const sameBox = (a: AplusBox | null, b: AplusBox | null) => (a === null || b === null ? a === b : a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

/** FE 안의 변경 묶음 — 바뀐 것만. text · layoutAdjust 밖의 키(원본 블록 상태 등)는 두지 않는다 */
export interface AplusSlotChange {
  text?: string;
  layoutAdjust?: AplusSlotLayoutPatch;
}

export type AplusSlotSavePlan =
  /** 바뀐 것이 없다 — 요청을 만들지 않는다(revision 만 있는 요청 · 빈 layoutAdjust 금지) */
  | { kind: 'skip' }
  | { kind: 'invalid'; reason: Exclude<AplusSlotBoxCheck['kind'], 'ok'> | 'invalid-font-scale' }
  | { kind: 'send'; change: AplusSlotChange; appliedBox: AplusBox };

export interface AplusSlotSaveInput {
  savedText: string;
  /** 편집 중 글. undefined = 글은 건드리지 않음 */
  draftText?: string;
  savedLayout: AplusSlotLayout | null;
  /** 편집 중 조정(부분). undefined = 조정은 건드리지 않음 */
  draftLayout?: AplusSlotLayoutPatch;
  autoBox: AplusBox | null;
  defaultBox: AplusBox;
}

export function planAplusSlotSave(input: AplusSlotSaveInput): AplusSlotSavePlan {
  const saved = input.savedLayout ?? NO_SELLER_LAYOUT;
  const merged = mergeAplusSlotLayout(saved, input.draftLayout ?? {});

  const change: AplusSlotChange = {};
  if (input.draftText !== undefined && input.draftText !== input.savedText) change.text = input.draftText;

  // 조정은 키마다 실제로 달라진 것만 — fontScale 1.0 과 null(해제 = 기본값)은 다른 값이다
  const layout: AplusSlotLayoutPatch = {};
  if (!sameBox(merged.box, saved.box)) layout.box = merged.box;
  if (merged.fontScale !== saved.fontScale) layout.fontScale = merged.fontScale;
  if (Object.keys(layout).length > 0) change.layoutAdjust = layout;

  if (change.text === undefined && change.layoutAdjust === undefined) return { kind: 'skip' };

  if (merged.fontScale !== null && (!isNum(merged.fontScale) || merged.fontScale <= 0)) return { kind: 'invalid', reason: 'invalid-font-scale' };
  const applied = appliedAplusSlotBox(merged, { autoBox: input.autoBox, defaultBox: input.defaultBox });
  const check = checkAplusSlotBox(applied);
  if (check.kind !== 'ok') return { kind: 'invalid', reason: check.kind };
  return { kind: 'send', change, appliedBox: check.box };
}
