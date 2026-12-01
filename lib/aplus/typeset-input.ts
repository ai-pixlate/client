/**
 * A+ 조판 자동 조정(BE pipeline/aplus/typeset.py · docs/ai/aplus.md 4.9, 개발용 v1) 에 FE 가 줄 수 있는 입력 — 개발 측정 경로 전용.
 *
 * - FE 는 자동 조정 알고리즘(줄바꿈 → 폭 확장 → 최대 −10% 축소)을 다시 만들지 않는다. 렌더러 배치(layout.ts)와 같은 값으로
 *   글 칸 상자 · 렌더 스타일(BE STYLE_KEYS 8키 = N5 TypesetServerStyle 과 같은 모양) · 사진 · 장식 · (1B) 글 상자 구역 자리만 꺼낸다.
 * - 측정(실제 줄바꿈 · 글 높이 · ink · 방향별 넘침)은 브라우저에서 기존 N5 측정기(lib/n5/typeset-measurement.ts)로 한다.
 *   A+ 글 CSS 와 N5 측정 CSS 는 pre-line · 일반 줄바꿈 · kerning normal 로 같다. 다른 부분만 여기서 맞춘다:
 *   대문자 변환(문구를 대문자로 넘김) · 상자 안 세로 가운데(그릴 위치를 내림) · 1A·3A 쌓는 글 칸(칸 위치를 순서대로 계산) ·
 *   pill(4B 전후 라벨 — 안쪽 여백을 뺀 글 자리와 알약 자간으로 재고, 알약은 슬롯 상자 아래에 붙는다).
 * - autoAdjust 저장 구조 · 운영 API 필드는 만들지 않는다. appliedFit · layoutAdjust 의미를 바꾸지 않는다.
 *
 * React·브라우저 API 없음(scripts/verify-aplus-typeset-input.mjs).
 */

import type { AplusBox, AplusElement, AplusFlowSlot, AplusRenderModel, AplusTextElement } from './layout.ts';
import { APLUS_DESIGN } from './design-source.ts';
import { APLUS_PROVISIONAL_THEME } from './provisional-style.ts';
import { type AplusSpec, getAplusRegion, getAplusTemplate } from './spec.ts';

/** BE typeset.py STYLE_KEYS 와 같은 8키(fontScale 은 시스템 조정 전 1) */
export interface AplusTypesetStyle {
  fontFamily: string;
  fontWeight: number;
  fontSizePx: number;
  fontScale: number;
  fontColor: string;
  align: 'left' | 'center';
  letterSpacingEm: number;
  lineHeightRatio: number;
}

/**
 * 그리는 자리 — box: 상자 위에서부터 · vcenter: 상자 안 세로 가운데 · flow: 1A·3A 쌓는 칸(위치는 글 높이로 정해짐) ·
 * pill: 4B 전후 라벨 알약(aplus-module.tsx — 슬롯 상자 안 아래 붙임 flex-end · 왼쪽 시작 · 알약 너비는 글에 맞춰 줄고 최대 슬롯 폭)
 */
export type AplusTypesetPlacement = 'box' | 'vcenter' | 'flow' | 'pill';

/** 알약 모양(디자인 JSON elements.pill) — 글 자리 = 슬롯 상자에서 좌우 paddingX · 아래 paddingY 를 뺀 곳 */
export interface AplusPillGeometry {
  paddingX: number;
  paddingY: number;
}

export interface AplusTypesetText {
  id: string;
  field: string;
  /** 측정기에 넘길 문구(대문자 변환 반영) */
  text: string;
  /** 모델 상자. flow 글은 flow 전체 자리다(실제 칸 위치는 aplusFlowLayout) */
  box: AplusBox;
  style: AplusTypesetStyle;
  placement: AplusTypesetPlacement;
  /** flow 글이면 소속 flow 의 slot key */
  flowSlot: string | null;
  /** placement=pill 일 때 알약 안쪽 여백 */
  pill: AplusPillGeometry | null;
  /** 측정하지 않는 이유. 지금 렌더러의 글 칸은 모두 잴 수 있어 null 이다(새 그림 방식이 생기면 이유를 적는다 — 슬롯을 빼지 않는다) */
  unsupported: string | null;
}

export interface AplusTypesetGraphic {
  kind: 'photo' | 'decoration' | 'text_area';
  id: string;
  box: AplusBox;
}

const FULL_PHOTO_TEMPLATES = new Set(['1B']);
const TONE_COLOR = {
  text: APLUS_PROVISIONAL_THEME.text,
  muted: APLUS_PROVISIONAL_THEME.muted,
  accent: APLUS_PROVISIONAL_THEME.accentText,
  pill: APLUS_PROVISIONAL_THEME.pillText,
} as const;

export function aplusTypesetStyle(e: AplusTextElement, fontFamily: string): AplusTypesetStyle {
  const s = e.style;
  return {
    fontFamily,
    fontWeight: s.fontWeight,
    fontSizePx: s.fontSize,
    fontScale: 1,
    fontColor: TONE_COLOR[s.tone],
    align: s.align,
    // 알약은 안쪽 글에 알약 자간을 따로 준다(aplus-module.tsx 와 같은 값)
    letterSpacingEm: s.tone === 'pill' ? APLUS_DESIGN.elements.pill.letterSpacingEm : s.letterSpacingEm,
    lineHeightRatio: s.lineHeight,
  };
}

/** 알약 글 자리(측정 상자) — 슬롯 상자에서 좌우 안쪽 여백을 뺀 폭. 세로 위치는 글 높이로 정해진다(aplusPillTextTop) */
export function aplusPillTextBox(box: AplusBox, pill: AplusPillGeometry): AplusBox {
  return { x: box.x + pill.paddingX, y: box.y, w: Math.max(0, box.w - pill.paddingX * 2), h: box.h };
}

/** 알약은 슬롯 상자 아래에 붙는다 — 글 위끝 = 상자 아래 − 아래 안쪽 여백 − 글 높이(넘치면 위로 자란다) */
export function aplusPillTextTop(box: AplusBox, textHeight: number, pill: AplusPillGeometry): number {
  return box.y + box.h - pill.paddingY - textHeight;
}

/** 모델의 글 칸 전부(flow 안 글 포함, 그리는 순서) */
export function aplusTypesetTexts(model: AplusRenderModel, fontFamily: string): AplusTypesetText[] {
  const pillShape = APLUS_DESIGN.elements.pill;
  const one = (e: AplusTextElement, placement: AplusTypesetPlacement, flowSlot: string | null): AplusTypesetText => ({
    id: e.id,
    field: e.field,
    // 알약은 CSS 로 늘 대문자다(aplus-module.tsx textTransform uppercase)
    text: e.style.uppercase || placement === 'pill' ? e.text.toUpperCase() : e.text,
    box: e.box,
    style: aplusTypesetStyle(e, fontFamily),
    placement,
    flowSlot,
    pill: placement === 'pill' ? { paddingX: pillShape.paddingX, paddingY: pillShape.paddingY } : null,
    unsupported: null,
  });
  return model.elements.flatMap((el) => {
    if (el.kind === 'text') return [one(el, el.style.tone === 'pill' ? 'pill' : el.style.verticalCenter ? 'vcenter' : 'box', null)];
    if (el.kind === 'flow') return el.slots.flatMap((s) => (s.text ? [one(s.text, 'flow', s.key)] : []));
    return [];
  });
}

/**
 * 장애물 · 글 상자 구역(BE GRAPHIC_KINDS). photo = 큰 사진 · 마크 · 항목 사진 · 사진 배경 구역 · 색 견본, decoration = 체크 · 번호 · 화살표.
 * 1B 는 사진을 장애물로 넘기지 않고 글 상자 구역(규격 「글 얹기 상자」, mirror 면 x' = 970 − x − w)을 넘긴다.
 * 카드 배경 · 타임라인 선 · 글 얹기 상자 그림(panel)은 글 아래 그림이라 장애물이 아니다.
 */
export function aplusTypesetGraphics(spec: AplusSpec, model: AplusRenderModel): AplusTypesetGraphic[] {
  const fullPhoto = FULL_PHOTO_TEMPLATES.has(model.template);
  const out: AplusTypesetGraphic[] = [];
  for (const e of model.elements as AplusElement[]) {
    if (!fullPhoto && (e.kind === 'zone' || e.kind === 'image' || e.kind === 'swatch')) out.push({ kind: 'photo', id: e.id, box: e.box });
    if (e.kind === 'check' || e.kind === 'number' || e.kind === 'arrow') out.push({ kind: 'decoration', id: e.id, box: e.box });
  }
  if (fullPhoto) {
    const t = getAplusTemplate(spec, model.template);
    const r = t ? getAplusRegion(t, '글 얹기 상자') : null;
    if (r) out.push({ kind: 'text_area', id: 'text_area', box: { x: model.mirror ? model.canvas.width - r.x - r.w : r.x, y: r.y, w: r.w, h: r.h } });
  }
  return out;
}

/** 상자 안 세로 가운데 — flex align-items:center 와 같다(글이 상자보다 높으면 위아래로 같이 넘친다) */
export function aplusVcenterTop(box: AplusBox, textHeight: number): number {
  return box.y + (box.h - textHeight) / 2;
}

export interface AplusFlowSlotRect {
  key: string;
  y: number;
  h: number;
}

/**
 * 1A·3A 쌓는 글 칸의 실제 위치 — aplus-module.tsx flow(column flex)와 같은 계산.
 * 칸 높이 = 고정 높이(라벨) ?? max(최소 높이, 글 높이) · 칸 위치 = 앞 칸 아래 + marginTop · vcenter 면 묶음을 자리 안 세로 가운데로
 * (justify-content:center — 넘치면 위아래로 같이 넘친다). 글이 있는데 높이를 못 재면 null(위치를 추정하지 않는다).
 */
export function aplusFlowLayout(flow: { box: AplusBox; vcenter: boolean; slots: AplusFlowSlot[] }, heights: Record<string, number | null>): { slots: AplusFlowSlotRect[]; total: number; offset: number } | null {
  let cursor = 0;
  const rel: AplusFlowSlotRect[] = [];
  for (const s of flow.slots) {
    const th = s.text ? heights[s.key] : 0;
    if (th === null || th === undefined) return null;
    const h = s.height ?? Math.max(s.minHeight ?? 0, th);
    const y = cursor + s.marginTop;
    rel.push({ key: s.key, y, h });
    cursor = y + h;
  }
  const offset = flow.vcenter ? (flow.box.h - cursor) / 2 : 0;
  return { slots: rel.map((r) => ({ ...r, y: flow.box.y + offset + r.y })), total: cursor, offset };
}
