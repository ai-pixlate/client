/**
 * N5 A+ 모듈 검수 — 개발 화면용 순수 모델(Figma 1816:36057 · 1860:42908 · 1860:47056 · 1860:41897).
 *
 * - 구성 자리(slot 1~7)와 텍스트 슬롯(fieldPath — headline · items[0].title …)을 구분한다.
 * - 슬롯 식별자 `aplus-dev:slot{n}/{fieldPath}` 는 개발 화면에서만 쓰는 값이다. 실제 BE 모듈·슬롯 ID·revision 이 아니며
 *   운영 식별자로 쓰지 않는다(BE 계약 #97 전).
 * - 빈 구성 자리는 모듈로 만들지 않는다(가짜 모듈 없음). 규격 오류 자리도 검수 목록에 넣지 않고 따로 알린다.
 * - origin_block_keys 를 그대로 둔다 — 여러 출처 블록이 한 번역문 칸에 묶인다. 원문(한국어)·1차 번역·근거는 이 입력에 없으므로
 *   지어내지 않는다(sourceStatus: 'missing'). 실제 sourceBlockIds 를 새로 만들지 않는다.
 * - 번역문 수정은 로컬 상태에만 있다(applyAplusTextEdits). 저장 API·규제 재검사를 부르지 않는다.
 *
 * React·브라우저 API 없음(scripts/verify-aplus-renderer.mjs).
 */

import type { AplusModuleValue, AplusPlanValue, AplusTextValue } from './plan-adapter.ts';
import { type AplusSpec, aplusRequirements, getAplusTemplate } from './spec.ts';
import type { AplusBox, AplusImageResolver, AplusRenderModel, AplusTextElement } from './layout.ts';
import type { AplusCheckState, AplusPublicId, AplusPublicSignal } from './public-response.ts';
import type { TranslationBasisView } from '../n5/translation-basis.ts';
import {
  N5_FONT_SCALE_STEP,
  canDecreaseScale,
  canIncreaseScale,
  effectiveFontSize,
  moveBoxWithinSection,
  resizeBoxWithinSection,
  stepFontScale,
  type ResizeHandle,
} from '../n5/layout-edit.ts';

/** 개발 fixture 칸 = aplus-dev:slot{n}/{fieldPath} · 공개 응답 칸 = aplus:m{moduleId}/t{textSlotId}(서버 발급 ID — public-review.ts) */
export type AplusReviewKey = `aplus-dev:slot${number}/${string}` | `aplus:m${string}/t${string}`;

export function aplusReviewKey(slot: number, fieldPath: string): AplusReviewKey {
  return `aplus-dev:slot${slot}/${fieldPath}`;
}

export function parseAplusReviewKey(key: string): { slot: number; fieldPath: string } | null {
  const m = /^aplus-dev:slot(\d+)\/(.+)$/.exec(key);
  return m ? { slot: Number(m[1]), fieldPath: m[2] } : null;
}

export interface AplusReviewSource {
  /** 개발 fixture = AI 내부 블록 키(origin_block_keys 원소 — 실제 BE sourceBlockId 아님) · 공개 응답 = 서버 sourceBlockId 문자열 */
  blockKey: string;
  /** missing = 원문·1차 번역·근거 데이터가 없다 · linked = /blocks 에서 찾았다(공개 응답만) */
  sourceStatus: 'missing' | 'linked';
  /** 공개 응답 — 서버 sourceBlockId(그대로) */
  blockId?: AplusPublicId;
  /** 공개 응답 · missing 일 때 — /blocks 를 받지 않았는가, 받았는데 그 블록이 없는가 */
  missingReason?: 'blocks-not-loaded' | 'not-in-blocks';
  /** 공개 응답 · linked — /blocks 의 실제 원문·1차 번역·블록 신호(지어내지 않음 · 없으면 null) */
  linked?: { sourceKo: string | null; trans1: string | null; revision: number | null; signals: AplusPublicSignal[]; /** 출처 TextBlock 의 최초 번역근거(lib/n5/adapter.ts translationEvidenceOf) — 칸 합산 근거와 섞지 않는다 */ translationEvidence: TranslationBasisView };
}

/** 공개 응답 칸의 서버 값 — 화면 표시용. FE 가 상태를 확정하거나 바꾸지 않는다 */
export interface AplusReviewServerField {
  textSlotId: AplusPublicId;
  fieldPath: string | null;
  revision: number | null;
  edited: boolean;
  textOrigin: string | null;
  /** check 가 null 이면 null. state 가 5종 밖이면 state=null · rawState 에 원래 값 */
  check: { state: AplusCheckState | null; rawState: string | null; inputKey: string | null } | null;
  /** 칸 signals[] — check.state 가 settled 일 때만 최신 검사 결과다(signalsCurrent) */
  signals: AplusPublicSignal[];
  signalsCurrent: boolean;
  /** render.result.overflow[textSlotId] — 결과가 없거나 이 칸 값이 없으면 null. 최신 여부는 모듈 render.isCurrent · overflowForInput */
  overflow: boolean | null;
  /** overflow 가 지금 입력(render.inputFingerprint)으로 잰 결과인가 — 아니면 이전 결과다(최신 판정으로 보지 않는다) */
  overflowForInput: boolean;
}

/** 공개 응답 모듈의 서버 값 */
export interface AplusReviewServerModule {
  moduleId: AplusPublicId;
  position: number;
  displayOrder: number | null;
  state: string | null;
  /** 서버 render.isCurrent 그대로(null = 모름) */
  renderIsCurrent: boolean | null;
  hasRenderResult: boolean;
  /** 서버 render.attempt.status 그대로(없으면 null) — pending · running 이면 화면이 재조회한다. 확정 판단에 쓰지 않는다 */
  renderAttemptStatus: string | null;
  /** FE 가 그리지 않는 사유(판 불일치 · 미확정 계약 · 칸 오류). null 이면 그린다 */
  renderBlocked: string | null;
  /** 그리지 못한 이미지 칸(url·크기·맞춤 없음 · 이미지 칸 아님 · 이 모듈에 없는 항목) */
  skippedImages: string[];
  /**
   * 비어 있는 필수 이미지 칸(fieldPath) — 실제 작업 N5(tolerateEmptyRequired)에서만 채운다. 서버가 그 칸 images[] 를 주지 않으면(A11 연결 전 ·
   * 파일 없음) 그 칸을 비운 채 그리고 모듈에 따로 알린다. 개발 화면은 지금처럼 규격 오류로 그리지 않는다(빈 배열)
   */
  missingRequiredImages: string[];
  /**
   * 규격상 필수인데 서버 슬롯 행 자체가 없는 글 칸(fieldPath) — 실제 작업 N5(keepInvalidModules)에서만 채운다. 셀러가 입력할 textSlotId 가 없어
   * 제외해야만 확정할 수 있다(F-CH-10 · F-CFM-09). 작업 규격이 FE 사본과 다르면 판단하지 않는다(빈 배열). 서버 render · 측정 실패와 무관하다
   */
  missingRequiredTexts: string[];
  issues: string[];
}

export interface AplusReviewField {
  key: AplusReviewKey;
  fieldPath: string;
  /** 1부터 — 검수 칸 번호(왼쪽 번호 배지와 같은 값) */
  number: number;
  /** AI 가 준 번역문(수정 전) */
  text: string;
  sources: AplusReviewSource[];
  /** origin_block_keys(공개 응답은 sourceBlockIds)가 비어 있는 문구(규격 고정 라벨 등 — 블록에서 오지 않음) */
  fromBlocks: boolean;
  /** 공개 응답 칸만 */
  server?: AplusReviewServerField;
}

export interface AplusReviewModule {
  slot: number;
  /** 검수 화면의 모듈 번호(빈 자리를 건너뛴 순서 · Figma 「Module1」) */
  moduleNumber: number;
  /** 표시명 — 규격 slots[n].name_ko */
  /**
   * 모듈 유형명 — 우측 검수 UI 전용(결과물·렌더 이미지·산출물에 넣지 않는다). 고정 규격 slots[position].name_ko 그대로.
   * 공개 응답에서는 작업의 규격 판이 FE 고정 사본과 다르거나 규격에 없는 구성 자리면 null(추정하지 않는다)
   */
  displayName: string | null;
  template: string;
  module: AplusModuleValue;
  fields: AplusReviewField[];
  /** 이미지 출처(공개 응답 — 서버 url · appliedFit). 없으면 placeholder(개발 fixture) */
  resolve?: AplusImageResolver;
  /** 공개 응답 모듈만 */
  server?: AplusReviewServerModule;
}

export interface AplusReviewModel {
  modules: AplusReviewModule[];
  /** 빈 구성 자리(모듈 없음) */
  emptySlots: number[];
  /** 규격 오류로 검수할 수 없는 자리 */
  invalidSlots: { slot: number; reasons: string[] }[];
  /** 공개 응답 omittedPositions(사유는 서버 문자열 그대로) */
  omittedPositions?: { position: number; reason: string | null }[];
}

/** 모듈의 글 칸을 화면 순서(라벨 → 제목 → 한 줄 설명 → 본문 → 항목 순서)로 */
export function aplusModuleTextFields(m: AplusModuleValue): { fieldPath: string; value: AplusTextValue }[] {
  const out: { fieldPath: string; value: AplusTextValue }[] = [];
  for (const k of ['label', 'headline', 'subheadline', 'body'] as const) {
    const v = m[k];
    if (v) out.push({ fieldPath: k, value: v });
  }
  m.items.forEach((it, i) => {
    if (it.title) out.push({ fieldPath: `items[${i}].title`, value: it.title });
    if (it.body) out.push({ fieldPath: `items[${i}].body`, value: it.body });
  });
  return out;
}

export function buildAplusReviewModel(plan: AplusPlanValue, spec: AplusSpec): AplusReviewModel {
  const modules: AplusReviewModule[] = [];
  const emptySlots: number[] = [];
  const invalidSlots: { slot: number; reasons: string[] }[] = [];
  for (const s of plan.slots) {
    if (s.state === 'empty') {
      emptySlots.push(s.slot);
      continue;
    }
    if (s.state === 'spec_error' || !s.module) {
      invalidSlots.push({ slot: s.slot, reasons: [...s.errors, ...s.issues] });
      continue;
    }
    const fields = aplusModuleTextFields(s.module).map(({ fieldPath, value }, i) => ({
      key: aplusReviewKey(s.slot, fieldPath),
      fieldPath,
      number: i + 1,
      text: value.text,
      sources: value.originBlockKeys.map((blockKey) => ({ blockKey, sourceStatus: 'missing' as const })),
      fromBlocks: value.originBlockKeys.length > 0,
    }));
    modules.push({
      slot: s.slot,
      moduleNumber: modules.length + 1,
      displayName: spec.slots[String(s.slot)]?.name_ko ?? `구성 자리 ${s.slot}`,
      template: s.module.template,
      module: s.module,
      fields,
    });
  }
  return { modules, emptySlots, invalidSlots };
}

/**
 * 로컬 수정본을 모듈에 덮어 렌더 입력을 만든다. 원본 모듈은 바꾸지 않는다.
 * 빈 문자열 수정도 그대로 반영한다(글을 지운 상태를 숨기지 않는다 — 빈 칸은 렌더러가 그리지 않는다).
 * origin_block_keys 는 그대로 둔다.
 */
export function applyAplusTextEdits(
  slot: number,
  m: AplusModuleValue,
  edits: ReadonlyMap<string, string>,
  keyOf: (fieldPath: string) => string = (fieldPath) => aplusReviewKey(slot, fieldPath),
): AplusModuleValue {
  const pick = (fieldPath: string, v: AplusTextValue | null): AplusTextValue | null => {
    if (!v) return v;
    const e = edits.get(keyOf(fieldPath));
    return e === undefined ? v : { ...v, text: e };
  };
  return {
    ...m,
    label: pick('label', m.label),
    headline: pick('headline', m.headline),
    subheadline: pick('subheadline', m.subheadline),
    body: pick('body', m.body),
    items: m.items.map((it, i) => ({ ...it, title: pick(`items[${i}].title`, it.title), body: pick(`items[${i}].body`, it.body) })),
  };
}

/**
 * 필수 글 칸인가(F-CH-10) — 규격(spec.json) 필수 칸 규칙 그대로다. 구성 자리 번호·템플릿 이름으로 정하지 않는다.
 * 모듈 칸 = required · 항목 칸 = items.required(배치 변형·모드 반영). 이미지·색 칸은 글 칸이 아니라 여기서 보지 않는다.
 * 규격에 없는 템플릿이면 필수라고 추측하지 않는다(false).
 */
export function isAplusRequiredTextField(spec: AplusSpec, m: AplusModuleValue, fieldPath: string): boolean {
  const template = getAplusTemplate(spec, m.template);
  if (!template) return false;
  const req = aplusRequirements(template, m.layout, m.mode);
  const item = /^items\[\d+\]\.(\w+)$/.exec(fieldPath);
  return item ? !!req.items?.required.includes(item[1]) : req.required.includes(fieldPath);
}

export interface AplusRequiredEmpty {
  key: AplusReviewKey;
  slot: number;
  moduleNumber: number;
  /** 모듈 안 칸 번호(오른쪽 번호 배지와 같은 값) */
  number: number;
  /** saved = 저장된 번역문이 비어 있음 · draft = 저장하지 않은 수정으로 비운 칸 */
  source: 'saved' | 'draft';
}

/**
 * 비어 있는 필수 칸(F-CH-10 · F-CFM-09) — 지금 칸에 보이는 글(로컬 수정 반영) 기준이다. 공백만 있어도 빈 칸이다.
 * excludedSlots 의 모듈은 차단 대상에서 빠지고, 되돌리면 다시 들어온다.
 */
export function aplusRequiredEmptyFields(
  model: AplusReviewModel,
  spec: AplusSpec,
  edits: ReadonlyMap<string, string>,
  excludedSlots: ReadonlySet<number> = new Set(),
): AplusRequiredEmpty[] {
  return model.modules
    .filter((m) => !excludedSlots.has(m.slot))
    .flatMap((m) =>
      m.fields
        .filter((f) => (edits.get(f.key) ?? f.text).trim() === '' && isAplusRequiredTextField(spec, m.module, f.fieldPath))
        .map((f) => ({ key: f.key, slot: m.slot, moduleNumber: m.moduleNumber, number: f.number, source: f.text.trim() === '' ? ('saved' as const) : ('draft' as const) })),
    );
}

/** 로컬 수정이 있는 칸(원래 번역문과 다른 것만) */
export function aplusDirtyKeys(model: AplusReviewModel, edits: ReadonlyMap<string, string>): AplusReviewKey[] {
  return model.modules.flatMap((m) => m.fields.filter((f) => edits.has(f.key) && edits.get(f.key) !== f.text).map((f) => f.key));
}

// ─────────────────────────────────────────────────────────────────
// 텍스트 슬롯 배치 영역 조정(PRD v3.6.4 PL-26 예외 · F-CFM-15) — 개발 화면 로컬 상태 전용.
// A+ 에서는 텍스트 슬롯 하나가 글 박스 하나다. [+][−] = 영역과 글자를 같은 비율로, 손잡이 = 영역만, 끌기 = 이동.
// 경계는 템플릿 슬롯(모듈 970×300) — 원본 규격 N5 의 「섹션 안」 규칙을 그대로 쓴다(lib/n5/layout-edit.ts 재사용).
// 회전·기울이기·박스 추가·삭제·자유 재배치 없음. 자동 글자 축소 없음.
// layoutAdjust(셀러 조정)와 autoAdjust(시스템 조판 조정 — A+ 는 아직 없음)를 섞지 않는다. 운영 API 필드가 아니다.
// ─────────────────────────────────────────────────────────────────


/** 셀러 조정값(FE 개발 화면 로컬) — 970×300 렌더 좌표 */
export interface AplusLayoutAdjust {
  bbox: AplusBox;
  fontScale: number;
  /** 1A·3A 쌓는 글 칸에서 빠져나온 글이 원래 차지하던 높이 — 다른 글이 밀려 올라가지 않게 자리를 남긴다 */
  reservedHeight?: number;
}

/** 슬롯 하나의 조정 상태. autoAdjust 는 시스템 조판 조정 자리 — A+ 에는 아직 계약·구현이 없어 늘 null */
export interface AplusSlotAdjustState {
  layoutAdjust: AplusLayoutAdjust | null;
  autoAdjust: null;
}

export const APLUS_SLOT_BOUNDS = { width: 970, height: 300 } as const;

const toBounding = (b: AplusBox) => ({ x: b.x, y: b.y, width: b.w, height: b.h });
const fromBounding = (b: { x: number; y: number; width: number; height: number }): AplusBox => ({ x: b.x, y: b.y, w: b.width, h: b.height });

function findText(model: AplusRenderModel, fieldPath: string): { text: AplusTextElement; inFlow: boolean } | null {
  for (const e of model.elements) {
    if (e.kind === 'text' && e.field === fieldPath) return { text: e, inFlow: false };
    if (e.kind === 'flow') for (const s of e.slots) if (s.text?.field === fieldPath) return { text: s.text, inFlow: true };
  }
  return null;
}

/**
 * 조정 시작값 — 배치 상자를 그대로 쓴다. 1A·3A 쌓는 글 칸의 글은 위치가 DOM 흐름으로 정해지므로 실제로 잰 상자가 있어야 시작할 수 있다(없으면 null).
 */
export function startAplusLayoutAdjust(model: AplusRenderModel, fieldPath: string, measured: AplusBox | null | undefined): AplusLayoutAdjust | null {
  const found = findText(model, fieldPath);
  if (!found) return null;
  if (!found.inFlow) return { bbox: { ...found.text.box }, fontScale: 1 };
  if (!measured) return null;
  return { bbox: { ...measured }, fontScale: 1, reservedHeight: measured.h };
}

export function moveAplusSlot(start: AplusLayoutAdjust, delta: { x: number; y: number }): AplusLayoutAdjust {
  const b = moveBoxWithinSection(toBounding(start.bbox), { x: start.bbox.x + delta.x, y: start.bbox.y + delta.y }, APLUS_SLOT_BOUNDS);
  return { ...start, bbox: fromBounding(b) };
}

/** 손잡이 — 폭만 바꾸고(세로 성분은 버린다 · PRD N5 「손잡이(폭만)」) 글자 크기는 그대로. 0 이하가 되면 null(직전 값 유지) */
export function resizeAplusSlot(start: AplusLayoutAdjust, handle: ResizeHandle, delta: { x: number; y: number }): AplusLayoutAdjust | null {
  const b = resizeBoxWithinSection(toBounding(start.bbox), handle, { x: delta.x, y: 0 }, APLUS_SLOT_BOUNDS);
  return b ? { ...start, bbox: fromBounding(b) } : null;
}

/** [+][−] — 영역과 글자 배율을 같은 비율로(영역 중심 기준). 할 수 없으면 null */
export function stepAplusSlotFont(adj: AplusLayoutAdjust, direction: 'increase' | 'decrease'): AplusLayoutAdjust | null {
  const r = stepFontScale({ bbox: toBounding(adj.bbox), fontScale: adj.fontScale }, direction, APLUS_SLOT_BOUNDS);
  return r ? { ...adj, bbox: fromBounding(r.bbox), fontScale: r.fontScale } : null;
}

export function canStepAplusSlotFont(adj: AplusLayoutAdjust, direction: 'increase' | 'decrease'): boolean {
  const input = { box: toBounding(adj.bbox), currentScale: adj.fontScale, step: N5_FONT_SCALE_STEP, section: APLUS_SLOT_BOUNDS };
  return direction === 'increase' ? canIncreaseScale(input) : canDecreaseScale(input);
}

/**
 * 조정값을 렌더 모델에 적용한다(원본 모델은 바꾸지 않음). 글 상자 = 조정 영역, 글자 = 기준 크기 × 배율.
 * 쌓는 글 칸(flow)의 글은 흐름에서 빼 조정 영역에 두고, 원래 칸에는 reservedHeight 만큼 자리를 남긴다.
 * 넘침·경계·겹침 진단은 조정된 상자 기준으로 그대로 돈다.
 */
export function applyAplusLayoutAdjusts(
  slot: number,
  model: AplusRenderModel,
  adjusts: ReadonlyMap<string, AplusLayoutAdjust>,
  keyOf: (fieldPath: string) => string = (field) => aplusReviewKey(slot, field),
): AplusRenderModel {
  const adjustText = (t: AplusTextElement, a: AplusLayoutAdjust): AplusTextElement => ({
    ...t,
    box: { ...a.bbox },
    style: { ...t.style, fontSize: effectiveFontSize(t.style.fontSize, a.fontScale) },
  });
  const detached: AplusTextElement[] = [];
  const elements = model.elements.map((e) => {
    if (e.kind === 'text') {
      const a = adjusts.get(keyOf(e.field));
      return a ? adjustText(e, a) : e;
    }
    if (e.kind === 'flow') {
      return {
        ...e,
        slots: e.slots.map((s) => {
          const a = s.text ? adjusts.get(keyOf(s.text.field)) : undefined;
          if (!s.text || !a) return s;
          detached.push(adjustText(s.text, a));
          return { ...s, text: null, height: a.reservedHeight ?? s.height, minHeight: undefined };
        }),
      };
    }
    return e;
  });
  return { ...model, elements: [...elements, ...detached] };
}

/**
 * 편집용 번호 배지 자리(렌더 좌표) — 원본 규격 N5 처럼 글 왼쪽 위 바깥을 먼저 쓰고, 피할 상자(템플릿 장식·이미지·다른 글 상자)와 겹치면
 * 글 오른쪽 같은 높이 → 글 위쪽 → 글 오른쪽 위 → 글 왼쪽 아래 순으로 비켜 둔다. 장식·글 위치는 바꾸지 않는다. 모두 겹치면 첫 자리.
 * size 는 배지 크기(렌더 좌표 — 화면 20px ÷ 배율).
 */
export function placeAplusBadge(text: AplusBox, obstacles: readonly AplusBox[], size: number): { x: number; y: number } {
  const candidates = [
    { x: text.x - size, y: text.y - size },
    { x: text.x + text.w + 2, y: text.y },
    { x: text.x, y: text.y - size - 2 },
    { x: text.x + text.w, y: text.y - size },
    { x: text.x - size, y: text.y + text.h },
  ];
  const hits = (c: { x: number; y: number }) => obstacles.some((o) => c.x < o.x + o.w && o.x < c.x + size && c.y < o.y + o.h && o.y < c.y + size);
  return candidates.find((c) => !hits(c)) ?? candidates[0];
}

/** 배지가 피해야 할 템플릿 장식·이미지 상자 */
export function aplusBadgeObstacles(model: AplusRenderModel): AplusBox[] {
  return model.elements.flatMap((e) => (e.kind === 'check' || e.kind === 'number' || e.kind === 'arrow' || e.kind === 'image' || e.kind === 'swatch' ? [e.box] : []));
}
