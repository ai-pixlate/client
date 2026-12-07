/**
 * A+ 조판 측정 함수(window.__pixlateAplusMeasure.measure) — 입력 검증 · 시험값 적용 · 응답 조립. 순수 함수.
 *
 * 형식은 12/1 FE 측정 계약안 §3.3 · §3.4(docs/be-reply-2026-12-01-typeset-aplus.md)를 따른다. 이름 · 경로는 FE 제안이고,
 * BE 어댑터(server app/flows/aplus_typeset.py make_measurer — trials = [{fieldPath, text, box, style}])가 이 형식으로 바꿔 부른다.
 * 최종 렌더 함수(window.__pixlateAplusRender.render)와 입력 · 응답 · 그림 결과를 섞지 않는다 — 같은 페이지 · 번들 · 글꼴 · 측정기만 함께 쓴다.
 *
 * - 기본 배치 측정 = trial 없음: 셀러 값 · 자동 조판값을 적용하지 않은 템플릿 배치.
 * - 조판 시도 측정 = trial 있음: 그 칸의 상자 · 배율(style.fontScale) · 렌더 문구만 바꿔 잰다. 다른 7키는 디자인 값과 같아야 한다(AI 는 바꾸지 않는다).
 * - 판정 상자: box · vcenter = 적용 상자, pill = 고정 슬롯 상자, flow(1A·3A) = 미합의 → 없음(status excluded · reason no-judge-box).
 *   판정 상자가 없으면 overflow 를 만들지 않는다(넘침 없음으로 채우지 않는다) — 잰 ink · 줄은 unjudged 에 진단으로만 싣는다.
 * - 측정 실패(glyph-missing · 높이를 못 잼 등)는 status failed 다. 판정 상자 없음(excluded)과 구분한다.
 * - flow · pill 칸의 상자 · 배율 시험은 적용 의미가 미합의라 적용하지 않고 excluded(trial-unsupported)로 돌려준다. 렌더 문구 시험은 잰다.
 *   단 pill(4B 전후 라벨)은 시험 상자가 고정 슬롯 상자와 정확히 같고 배율이 1 이면 실제 조정이 없는 시험으로 보고 잰다(BE #201 ③ 최소안 —
 *   내부 렌더 applyAplusSellerLayouts 와 같은 기준 · 허용 오차 없음). flow 는 칸별 기본 상자가 없어(글 요소 상자 = 묶음 전체) 그대로다.
 * - 5A 는 items([{itemIndex, color}] — 공개 조회 · 내부 렌더와 같은 목록)가 있어야 잰다. 없으면 unsupported-variant.
 *
 * React · 브라우저 API 없음(scripts/verify-aplus-typeset-apply.mjs).
 */

import { effectiveFontSize } from '../n5/layout-edit.ts';
import { type InkBounds, type OverflowSides, inkOverflowSides } from '../n5/typeset-rules.ts';
import type { AplusBox, AplusElement, AplusRenderModel, AplusTextElement } from './layout.ts';
import { checkAplusSlotBox } from './slot-save.ts';
import { type AplusAssemblyImage, type AplusAssemblyText, assembleAplusModule } from './slot-assembly.ts';
import type { AplusModuleValue } from './plan-adapter.ts';
import type { AplusTypesetGraphic, AplusTypesetPlacement, AplusTypesetStyle } from './typeset-input.ts';
import type { AplusModelTextMeasure } from './typeset-measure.ts';

export const APLUS_STYLE_KEYS = ['fontFamily', 'fontWeight', 'fontSizePx', 'fontScale', 'fontColor', 'align', 'letterSpacingEm', 'lineHeightRatio'] as const;

export type AplusMeasureFailureReason = 'busy' | 'invalid-input' | 'version-mismatch' | 'font-not-ready' | 'unsupported-variant' | 'measure-failed';

export interface AplusMeasureBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AplusMeasureTrial {
  box?: AplusMeasureBox;
  style?: AplusTypesetStyle;
  renderText?: string;
}

export interface AplusMeasureTextInput {
  textSlotId: string | number | null;
  fieldPath: string;
  text: string;
  trial: AplusMeasureTrial | null;
}

export interface AplusMeasureRequest {
  resultId: string | number | null;
  moduleId: string | number | null;
  requestKey: string;
  slot: number;
  template: string;
  layout: string;
  mode: string | null;
  mirror: boolean;
  canvas: { width: number; height: number };
  specVersion: string;
  specSha256: string;
  designVersion: string;
  designSha256: string;
  rendererVersion: string;
  bundleId: string | null;
  texts: AplusMeasureTextInput[];
  /**
   * FE 추가 제안(§3.3 에 없음 — BE 확인 필요): 이미지가 들어 있는 이미지 칸 경로(image · mark · items[0].image).
   * 측정은 이미지 바이트를 받지 않지만, 사진 장애물(graphics photo)은 이미지가 있는 칸만 그려진다. 생략하면 이미지 칸이 없는 것으로 잰다.
   */
  images?: { fieldPath: string }[];
  /** 항목 목록(5A 색 — BE #201 회신). 5A 는 필수 */
  items?: { itemIndex: number; color: string | null }[];
}

export interface AplusMeasureBundle {
  specVersion: string;
  specSha256: string;
  designVersion: string;
  designSha256: string;
  compatibleSpecVersions: readonly string[];
  rendererVersion: string;
  canvas: { width: number; height: number };
  /** 이 페이지의 fe-<40자>. 빌드에 revision 이 없으면 null(개발) — 그때는 요청 bundleId 도 null 이어야 한다 */
  bundleId: string | null;
}

export interface AplusMeasureLine {
  text: string;
  rect: { left: number; top: number; right: number; bottom: number };
  baselineY: number;
  ink: InkBounds;
}

export interface AplusMeasureSuccess {
  ok: true;
  fontPx: number;
  lines: AplusMeasureLine[];
  ink: InkBounds | null;
  overflow: OverflowSides;
}

export interface AplusMeasureTextResult {
  textSlotId: string | number | null;
  fieldPath: string;
  status: 'measured' | 'failed' | 'excluded';
  /** failed: 측정 실패 사유 코드 · excluded: empty-text | no-judge-box | trial-unsupported */
  reason: string | null;
  /** 진단용 자세한 사유(사람이 읽는 글) */
  detail: string | null;
  appliedBox: AplusMeasureBox | null;
  judgeBox: AplusMeasureBox | null;
  placement: AplusTypesetPlacement;
  appliedStyle: AplusTypesetStyle | null;
  renderedText: string;
  /** status=measured 일 때만. AI read_measure 가 읽는 모양 */
  measure: AplusMeasureSuccess | null;
  /** FE 추가: 판정 상자가 없어 measure 를 만들지 않은 칸(flow)의 잰 값 — 넘침 판정 없음. 그 밖에는 null */
  unjudged: { fontPx: number; lines: AplusMeasureLine[]; ink: InkBounds | null } | null;
  textHeightPx: number | null;
  fallbackGraphemes: string[];
}

export interface AplusMeasureGraphic {
  kind: AplusTypesetGraphic['kind'];
  id: string;
  box: AplusMeasureBox;
}

export interface AplusMeasureVersions {
  specVersion: string;
  specSha256: string;
  designVersion: string;
  designSha256: string;
  rendererVersion: string;
  bundleId: string | null;
}

export interface AplusFontReport {
  family: string;
  weights: { weight: number; ready: boolean }[];
  requestedUrls: string[];
}

export type AplusMeasureResponse =
  | {
      ok: true;
      requestKey: string;
      moduleId: string | number | null;
      versions: AplusMeasureVersions;
      fonts: AplusFontReport;
      graphics: AplusMeasureGraphic[];
      texts: AplusMeasureTextResult[];
      ms: number;
    }
  | { ok: false; requestKey: string | null; reason: AplusMeasureFailureReason; detail: string; fieldPath: string | null; versions: AplusMeasureVersions };

export interface AplusPreparedMeasure {
  request: AplusMeasureRequest;
  module: AplusModuleValue;
  /** 요청 순서 그대로 */
  texts: AplusMeasureTextInput[];
  trials: Map<string, AplusMeasureTrial>;
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isSlotId = (v: unknown) => v === null || (typeof v === 'string' && v !== '') || (typeof v === 'number' && Number.isSafeInteger(v));
const TEXT_PATH = /^(?:(label|headline|subheadline|body)|items\[(\d+)\]\.(title|body))$/;
const IMAGE_PATH = /^(?:(image|mark)|items\[(\d+)\]\.image)$/;

type Fail = { ok: false; reason: AplusMeasureFailureReason; detail: string; fieldPath: string | null };
const fail = (reason: AplusMeasureFailureReason, detail: string, fieldPath: string | null = null): Fail => ({ ok: false, reason, detail, fieldPath });

/** 경로 → (field, itemIndex). 글 칸이 아니면 null */
export function parseAplusTextPath(path: string): { field: string; itemIndex: number | null } | null {
  const m = TEXT_PATH.exec(path);
  if (!m) return null;
  return m[1] ? { field: m[1], itemIndex: null } : { field: m[3], itemIndex: Number(m[2]) };
}

function readBox(v: unknown): AplusMeasureBox | null {
  if (!isObj(v) || Object.keys(v).some((k) => !['x', 'y', 'w', 'h'].includes(k))) return null;
  const c = checkAplusSlotBox(v);
  return c.kind === 'ok' ? c.box : null;
}

function readStyle(v: unknown): AplusTypesetStyle | null {
  if (!isObj(v)) return null;
  const keys = Object.keys(v);
  if (keys.length !== APLUS_STYLE_KEYS.length || APLUS_STYLE_KEYS.some((k) => !keys.includes(k))) return null;
  if (typeof v.fontFamily !== 'string' || typeof v.fontColor !== 'string') return null;
  if (!isNum(v.fontWeight) || !isNum(v.fontSizePx) || !isNum(v.fontScale) || !isNum(v.letterSpacingEm) || !isNum(v.lineHeightRatio)) return null;
  if (v.fontSizePx <= 0 || v.fontScale <= 0 || v.lineHeightRatio <= 0) return null;
  if (v.align !== 'left' && v.align !== 'center') return null;
  return v as unknown as AplusTypesetStyle;
}

/** 입력 형식 → 판 대조 → 모듈 값. 시험값의 디자인 대조(7키)는 모델을 만든 뒤 checkAplusMeasureTrialStyles 가 한다 */
export function prepareAplusMeasure(raw: unknown, bundle: AplusMeasureBundle): { ok: true; prepared: AplusPreparedMeasure } | Fail {
  if (!isObj(raw)) return fail('invalid-input', 'req 가 객체가 아니다');
  if (typeof raw.requestKey !== 'string' || raw.requestKey === '') return fail('invalid-input', 'requestKey 가 비어 있다');
  if (!isSlotId(raw.resultId) || !isSlotId(raw.moduleId)) return fail('invalid-input', 'resultId · moduleId 는 문자열 · 정수 · null');
  if (!Number.isSafeInteger(raw.slot) || (raw.slot as number) < 1) return fail('invalid-input', `slot=${String(raw.slot)}`);
  if (!isObj(raw.canvas) || typeof raw.canvas.width !== 'number' || typeof raw.canvas.height !== 'number') return fail('invalid-input', 'canvas 가 {width,height} 가 아니다');
  for (const k of ['specVersion', 'specSha256', 'designVersion', 'designSha256', 'rendererVersion', 'template', 'layout'] as const) {
    if (typeof raw[k] !== 'string' || raw[k] === '') return fail('invalid-input', `${k} 가 비어 있다`);
  }
  if (!(raw.bundleId === null || typeof raw.bundleId === 'string')) return fail('invalid-input', 'bundleId 는 문자열 또는 null');
  if (!(raw.mode === null || typeof raw.mode === 'string')) return fail('invalid-input', 'mode 는 문자열 또는 null');
  if (typeof raw.mirror !== 'boolean') return fail('invalid-input', 'mirror 는 boolean');
  if (!Array.isArray(raw.texts)) return fail('invalid-input', 'texts 는 배열');
  if (raw.images !== undefined && !Array.isArray(raw.images)) return fail('invalid-input', 'images 는 배열(생략 가능)');
  if (raw.items !== undefined && !Array.isArray(raw.items)) return fail('invalid-input', 'items 는 배열(생략 가능)');

  const req = raw as unknown as AplusMeasureRequest;
  if (req.canvas.width !== bundle.canvas.width || req.canvas.height !== bundle.canvas.height) return fail('version-mismatch', `canvas ${req.canvas.width}×${req.canvas.height}`);
  if (req.specVersion !== bundle.specVersion || req.specSha256 !== bundle.specSha256) return fail('version-mismatch', `spec ${req.specVersion}(또는 sha256 다름)`);
  if (req.designVersion !== bundle.designVersion || req.designSha256 !== bundle.designSha256) return fail('version-mismatch', `design ${req.designVersion}(또는 sha256 다름)`);
  if (!bundle.compatibleSpecVersions.includes(req.specVersion)) return fail('version-mismatch', `디자인 판이 ${req.specVersion} 과 호환되지 않는다`);
  if (req.rendererVersion !== bundle.rendererVersion) return fail('version-mismatch', `renderer ${req.rendererVersion} ≠ ${bundle.rendererVersion}`);
  if (req.bundleId !== bundle.bundleId) return fail('version-mismatch', `bundleId ${String(req.bundleId)} ≠ 이 페이지 ${String(bundle.bundleId)}`);
  if (req.template === '5A' && raw.items === undefined) return fail('unsupported-variant', '5A 항목 색(items) 미전달');
  const items: { itemIndex: number; color: string | null }[] = [];
  for (const [i, it] of ((raw.items as unknown[] | undefined) ?? []).entries()) {
    if (!isObj(it) || Object.keys(it).some((k) => k !== 'itemIndex' && k !== 'color')) return fail('invalid-input', `items[${i}] 는 {itemIndex, color}`);
    if (!(typeof it.itemIndex === 'number' && Number.isSafeInteger(it.itemIndex) && it.itemIndex >= 0)) return fail('invalid-input', `items[${i}].itemIndex=${String(it.itemIndex)}`);
    if (!(it.color === null || (typeof it.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(it.color)))) return fail('invalid-input', `items[${i}].color 는 #RRGGBB 또는 null`);
    items.push({ itemIndex: it.itemIndex, color: it.color as string | null });
  }

  const texts: AplusAssemblyText[] = [];
  const inputs: AplusMeasureTextInput[] = [];
  const trials = new Map<string, AplusMeasureTrial>();
  const seen = new Set<string>();
  for (const [i, t] of (raw.texts as unknown[]).entries()) {
    if (!isObj(t)) return fail('invalid-input', `texts[${i}] 가 객체가 아니다`);
    if (typeof t.fieldPath !== 'string') return fail('invalid-input', `texts[${i}].fieldPath 가 없다`);
    const path = t.fieldPath;
    const parsed = parseAplusTextPath(path);
    if (!parsed) return fail('invalid-input', `texts[${i}].fieldPath=${path} 은 글 칸이 아니다`, path);
    if (seen.has(path)) return fail('invalid-input', `글 칸 ${path} 중복`, path);
    seen.add(path);
    if (!isSlotId(t.textSlotId)) return fail('invalid-input', `texts[${i}].textSlotId 형식`, path);
    if (typeof t.text !== 'string') return fail('invalid-input', `texts[${i}].text 가 문자열이 아니다`, path);
    let trial: AplusMeasureTrial | null = null;
    if (t.trial !== null && t.trial !== undefined) {
      if (!isObj(t.trial) || Object.keys(t.trial).some((k) => k !== 'box' && k !== 'style' && k !== 'renderText')) return fail('invalid-input', `texts[${i}].trial 은 {box?, style?, renderText?}`, path);
      trial = {};
      if (t.trial.box !== undefined) {
        const box = readBox(t.trial.box);
        if (!box) return fail('invalid-input', `texts[${i}].trial.box 는 캔버스 안 {x,y,w,h}`, path);
        trial.box = box;
      }
      if (t.trial.style !== undefined) {
        const style = readStyle(t.trial.style);
        if (!style) return fail('invalid-input', `texts[${i}].trial.style 은 8키(${APLUS_STYLE_KEYS.join('·')})`, path);
        trial.style = style;
      }
      if (t.trial.renderText !== undefined) {
        if (typeof t.trial.renderText !== 'string') return fail('invalid-input', `texts[${i}].trial.renderText 가 문자열이 아니다`, path);
        trial.renderText = t.trial.renderText;
      }
      trials.set(path, trial);
    }
    inputs.push({ textSlotId: t.textSlotId as string | number | null, fieldPath: path, text: t.text, trial });
    texts.push({ slotId: path, field: parsed.field, itemIndex: parsed.itemIndex, text: t.text });
  }
  const images: AplusAssemblyImage[] = [];
  for (const [i, im] of ((raw.images as unknown[] | undefined) ?? []).entries()) {
    if (!isObj(im) || typeof im.fieldPath !== 'string' || Object.keys(im).some((k) => k !== 'fieldPath')) return fail('invalid-input', `images[${i}] 는 {fieldPath}`);
    const m = IMAGE_PATH.exec(im.fieldPath);
    if (!m) return fail('invalid-input', `images[${i}].fieldPath=${im.fieldPath} 는 이미지 칸이 아니다`, im.fieldPath);
    // 측정은 이미지를 그리지 않는다 — 자리(장애물)만 쓰므로 바이트 · 크기 · 맞춤은 의미 없는 고정값이다
    images.push({ slotId: im.fieldPath, field: m[1] ?? 'image', itemIndex: m[1] ? null : Number(m[2]), url: 'about:blank', width: 1, height: 1, appliedFit: 'cover', cutoutRequested: false, cutoutDone: false });
  }
  const assembled = assembleAplusModule({ template: req.template, layout: req.layout, mode: req.mode, mirror: req.mirror }, texts, images, items);
  if (!assembled.ok) return fail('invalid-input', assembled.detail);
  return { ok: true, prepared: { request: req, module: assembled.value.module, texts: inputs, trials } };
}

/** 모델의 글 요소(따로 놓인 글 + flow 안 글) — 경로별. 규격 기본 문구(fromSpec)는 글 칸이 아니다 */
function textElements(model: AplusRenderModel): Map<string, { e: AplusTextElement; placement: AplusTypesetPlacement }> {
  const out = new Map<string, { e: AplusTextElement; placement: AplusTypesetPlacement }>();
  for (const el of model.elements) {
    if (el.kind === 'text' && !el.fromSpec) out.set(el.field, { e: el, placement: el.style.tone === 'pill' ? 'pill' : el.style.verticalCenter ? 'vcenter' : 'box' });
    if (el.kind === 'flow') for (const s of el.slots) if (s.text && !s.text.fromSpec) out.set(s.text.field, { e: s.text, placement: 'flow' });
  }
  return out;
}

/** 시험 style 의 7키가 이 칸의 디자인 값과 같은지(fontScale 만 바뀔 수 있다). 다르면 그 칸 경로 */
export function checkAplusMeasureTrialStyles(prepared: AplusPreparedMeasure, baseStyles: ReadonlyMap<string, AplusTypesetStyle>): Fail | null {
  for (const [path, trial] of prepared.trials) {
    if (!trial.style) continue;
    const base = baseStyles.get(path);
    if (!base) return fail('invalid-input', `${path} 는 이 배치가 그리지 않는 글 칸인데 시험값이 왔다`, path);
    const diff = APLUS_STYLE_KEYS.filter((k) => k !== 'fontScale' && trial.style![k] !== base[k]);
    if (diff.length > 0) return fail('invalid-input', `${path} 시험 style 의 ${diff.join('·')} 가 디자인 값과 다르다(바꿀 수 있는 것은 fontScale 뿐)`, path);
  }
  return null;
}

/**
 * 시험값을 모델에 적용한다(원본 모델은 바꾸지 않음). 상자 = 시험 상자 · 글자 = 기준 × 시험 배율 · 렌더 문구 = 시험 문구.
 * flow · pill 칸의 상자 · 배율 시험은 적용하지 않고 unsupported 로 돌려준다(렌더 문구 시험만 적용).
 */
export function applyAplusMeasureTrials(model: AplusRenderModel, trials: ReadonlyMap<string, AplusMeasureTrial>): { model: AplusRenderModel; unsupported: Map<string, string>; appliedScale: Map<string, number> } {
  const unsupported = new Map<string, string>();
  const appliedScale = new Map<string, number>();
  const adjust = (t: AplusTextElement, placement: AplusTypesetPlacement): AplusTextElement => {
    const trial = trials.get(t.field);
    if (!trial || t.fromSpec) return t;
    const scale = trial.style?.fontScale ?? 1;
    // pill 은 고정 슬롯 상자 그대로 · 배율 1 이면 조정 없는 시험이다(허용 오차 없음). flow 는 칸별 기본 상자가 없어 비교하지 않는다
    const sameAsPill = placement === 'pill' && scale === 1 && (trial.box === undefined || sameAplusBox(trial.box, t.box));
    const geometry = !sameAsPill && (trial.box !== undefined || scale !== 1);
    if (geometry && (placement === 'flow' || placement === 'pill')) {
      unsupported.set(t.field, placement === 'flow' ? '1A·3A 쌓는 글 칸의 상자 · 배율 조정 의미 미합의(AI 결정 — flow trial.box)' : '4B 전후 라벨(알약)의 상자 · 배율 조정 허용 미합의(AI 결정)');
      return trial.renderText !== undefined ? { ...t, text: trial.renderText } : t;
    }
    appliedScale.set(t.field, scale);
    return {
      ...t,
      text: trial.renderText ?? t.text,
      box: trial.box ? { ...trial.box } : t.box,
      style: scale === 1 ? t.style : { ...t.style, fontSize: effectiveFontSize(t.style.fontSize, scale) },
    };
  };
  const elements = model.elements.map((el): AplusElement => {
    if (el.kind === 'text') return adjust(el, el.style.tone === 'pill' ? 'pill' : 'box');
    if (el.kind === 'flow') return { ...el, slots: el.slots.map((s) => (s.text ? { ...s, text: adjust(s.text, 'flow') } : s)) };
    return el;
  });
  return { model: { ...model, elements }, unsupported, appliedScale };
}

/** 기본 스타일(8키) — fontScale 1. 측정 응답의 appliedStyle 은 여기서 fontScale 만 바꾼다 */
export function aplusMeasureBaseStyles(model: AplusRenderModel, styleOf: (e: AplusTextElement) => AplusTypesetStyle): Map<string, AplusTypesetStyle> {
  return new Map([...textElements(model)].map(([path, { e }]) => [path, styleOf(e)]));
}

const toLine = (l: { text: string; left: number; top: number; right: number; bottom: number; baselineY: number; ink: InkBounds }): AplusMeasureLine => ({
  text: l.text,
  rect: { left: l.left, top: l.top, right: l.right, bottom: l.bottom },
  baselineY: l.baselineY,
  ink: l.ink,
});

/**
 * 측정 결과 → 칸별 응답. 요청한 모든 fieldPath 에 결과를 하나씩(누락 없음 · 요청 순서).
 * baseModel = 시험 적용 전 모델(기본 스타일 · 그리는 칸 판단), measures = 시험 적용 모델을 잰 결과.
 */
export function collectAplusMeasureTexts(
  prepared: AplusPreparedMeasure,
  baseStyles: ReadonlyMap<string, AplusTypesetStyle>,
  trialResult: { unsupported: ReadonlyMap<string, string>; appliedScale: ReadonlyMap<string, number> },
  measures: readonly AplusModelTextMeasure[],
): AplusMeasureTextResult[] {
  const byPath = new Map(measures.map((m) => [m.text.field, m]));
  return prepared.texts.map((input): AplusMeasureTextResult => {
    const path = input.fieldPath;
    const m = byPath.get(path);
    const base = baseStyles.get(path) ?? null;
    const scale = trialResult.appliedScale.get(path) ?? 1;
    const common = {
      textSlotId: input.textSlotId,
      fieldPath: path,
      appliedStyle: base ? { ...base, fontScale: scale } : null,
      renderedText: m ? m.text.text : (input.trial?.renderText ?? input.text),
      measure: null,
      unjudged: null,
      textHeightPx: null,
      fallbackGraphemes: [] as string[],
    };
    if (!m) {
      // 빈 문구 · 이 배치가 그리지 않는 칸 — 측정 대상이 아니다(넘침 없음으로 채우지 않는다)
      const empty = input.text.trim() === '' && (input.trial?.renderText ?? '').trim() === '';
      return { ...common, status: 'excluded', reason: empty ? 'empty-text' : 'not-drawn', detail: empty ? '문구가 비어 그리지 않는 칸' : '이 배치가 그리지 않는 칸', appliedBox: null, judgeBox: null, placement: 'box' };
    }
    const placement = m.text.placement;
    const appliedBox = m.appliedBox;
    const unsupported = trialResult.unsupported.get(path);
    if (unsupported) return { ...common, status: 'excluded', reason: 'trial-unsupported', detail: unsupported, appliedBox, judgeBox: null, placement };
    const r = m.measure;
    if (r.status === 'empty') return { ...common, status: 'excluded', reason: 'empty-text', detail: '문구가 비어 그리지 않는 칸', appliedBox, judgeBox: null, placement };
    if (r.status === 'unsupported') return { ...common, status: 'excluded', reason: 'unsupported-placement', detail: r.reason, appliedBox, judgeBox: null, placement };
    if (r.status === 'failed') return { ...common, status: 'failed', reason: r.code ?? 'measure-failed', detail: r.detail, appliedBox, judgeBox: null, placement };
    const lines = r.lines.map(toLine);
    const judgeBox = placement === 'flow' ? null : appliedBox;
    const measured = { ...common, appliedBox, placement, textHeightPx: r.textHeightPx, fallbackGraphemes: r.fallbackGraphemes };
    if (!judgeBox) {
      return { ...measured, status: 'excluded', reason: 'no-judge-box', detail: '1A·3A 쌓는 글 칸의 판정 상자 미합의 — 넘침을 판정하지 않는다', judgeBox: null, unjudged: { fontPx: r.fontPx, lines, ink: r.ink } };
    }
    const overflow = r.ink ? inkOverflowSides(r.ink, { x: judgeBox.x, y: judgeBox.y, width: judgeBox.w, height: judgeBox.h }) : { left: false, right: false, top: false, bottom: false, any: false };
    return { ...measured, status: 'measured', reason: null, detail: null, judgeBox, measure: { ok: true, fontPx: r.fontPx, lines, ink: r.ink, overflow } };
  });
}

/** graphics — aplusTypesetGraphics 결과를 응답 모양으로(상자 {x,y,w,h}) */
export const aplusMeasureGraphics = (gs: readonly AplusTypesetGraphic[]): AplusMeasureGraphic[] => gs.map((g) => ({ kind: g.kind, id: g.id, box: { x: g.box.x, y: g.box.y, w: g.box.w, h: g.box.h } }));

/** 이 모델이 시험 상자를 그대로 쓰는지 — 측정 결과의 appliedBox 와 비교용(진단) */
export const sameAplusBox = (a: AplusBox | null, b: AplusBox | null) => (a === null || b === null ? a === b : a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);
