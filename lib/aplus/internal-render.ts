/**
 * A+ 내부 렌더(/internal/aplus-render) 입력 검증·판 대조·모듈 변환 — 순수 함수.
 *
 * ⚠ 형식은 BE 통합 계약(11-30) 4-3 의 「BE 제안」 필드를 따른 FE 구현 초안이다. 운영 계약으로 확정된 것이 아니다.
 *   window.__pixlateAplusRender.render(req) 라는 이름도 FE 제안이다(BE 확인 전).
 *
 * - 판: specVersion·specSha256·designVersion·designSha256·rendererVersion 이 이 번들과 모두 같아야 그린다. 다르면 대체 없이 실패.
 *   지난 디자인 판 파일은 보존되지만(design-source.ts) 렌더러는 현재 판 하나에 묶여 있어 다른 판은 렌더하지 않는다.
 * - 이미지: 입력 appliedFit 만 쓴다(AI fit·누끼 상태로 다시 계산하지 않음). cutout 은 내부 렌더 입력의 상태 문자열이다
 *   (공개 /aplus 응답의 cutout 객체와 다르다). 누끼 성공 PNG 의 투명 여백은 그대로 둔다(CSS 맞춤만).
 * - 필수 칸(이미지 포함) 누락은 규격 검사(checkAplusModuleAgainstSpec)가 spec_error 로 막는다. 선택 칸이 없으면 그리지 않을 뿐 실패가 아니다.
 * - layoutAdjust 는 저장된 셀러 조정({box, fontScale} — 공개 AplusLayoutAdjust 와 같은 모양)만 받아 실제 렌더에 적용한다.
 *   box null · fontScale null 또는 정확히 1 은 조정 없음이다(모든 칸).
 *   알약 라벨(4B 전후 — BE #201 회신 ③ 최소안): 상자가 고정 슬롯 상자와 정확히 같고(허용 오차 · 반올림 없음) 배율이 null 또는 정확히 1 이면
 *   실제 배치 조정이 없는 것으로 그린다(문구는 text 그대로 — BE 가 반영한 줄바꿈 변경 문구 포함). 그 밖의 상자 · 배율은 거절한다.
 *   쌓는 글 칸(1A·3A)은 글 요소 상자가 묶음 전체 자리라 칸별 기본 상자가 없다 — 상자가 오면 비교하지 않고 거절한다(허용 범위를 넓히지 않음).
 *   AI 자동 조정값(system · autoAdjust)과 그 밖의 키는 미합의(README 7.9 ③ M4)라 거절한다.
 * - 5A 는 항목 색 목록 items([{itemIndex, color}] — BE #201 회신)가 있어야 그린다. 없으면 unsupported-variant(빈 색으로 그리지 않음).
 *   색 · 이미지가 모두 없는 항목은 규격 검사(spec-error)가 막는다. 4A·7A vcenter 는 개발 전용이라 실패.
 *
 * React·브라우저 API 없음(scripts/verify-aplus-renderer.mjs).
 */

import type { AplusFit, AplusModuleValue } from './plan-adapter.ts';
import { aplusVisualDiagnostics } from './diagnostics.ts';
import { effectiveFontSize } from '../n5/layout-edit.ts';
import { type InkBounds, type OverflowSides, inkOverflowSides } from '../n5/typeset-rules.ts';
import { type AplusBox, type AplusImageResolver, type AplusRenderModel, type AplusTextElement, aplusTextElements } from './layout.ts';
import { type AplusSlotLayout, checkAplusSlotBox } from './slot-save.ts';
import type { AplusModelTextMeasure } from './typeset-measure.ts';
import { type AplusAssemblyImage, type AplusAssemblyText, aplusFieldPath, assembleAplusModule, isAplusImageField, isAplusTextField } from './slot-assembly.ts';

export type AplusInternalRenderFailureReason =
  | 'busy'
  | 'invalid-input'
  | 'version-mismatch'
  | 'unsupported-variant'
  | 'unsupported-input'
  | 'spec-error'
  | 'font-not-ready'
  | 'image-failed'
  | 'measure-failed';

export type AplusSlotId = string | number;

export interface AplusInternalRenderText {
  textSlotId: AplusSlotId;
  /** 모듈 칸 이름 — itemIndex 가 null 이면 label·headline·subheadline·body, 숫자면 항목의 title·body */
  field: string;
  itemIndex: number | null;
  text: string;
  /** 저장된 셀러 배치 조정. null = 조정 없음. 안쪽 box null = 템플릿 기본 상자 · fontScale null = 배율 1 */
  layoutAdjust: AplusSlotLayout | null;
}

export type AplusInternalRenderCutout = 'none' | 'done' | 'failed';

export interface AplusInternalRenderImage {
  imageSlotId: AplusSlotId;
  /** itemIndex 가 null 이면 image·mark, 숫자면 항목 image */
  field: string;
  itemIndex: number | null;
  url: string;
  sha256: string;
  width: number;
  height: number;
  appliedFit: AplusFit;
  cutout: AplusInternalRenderCutout;
}

export interface AplusInternalRenderItem {
  /** 0부터 · AI 항목 순서 */
  itemIndex: number;
  /** #RRGGBB 또는 null */
  color: string | null;
}

export interface AplusInternalRenderRequest {
  moduleId: AplusSlotId;
  canvas: { width: number; height: number };
  specVersion: string;
  specSha256: string;
  designVersion: string;
  designSha256: string;
  rendererVersion: string;
  template: string;
  layout: string;
  mode: string | null;
  mirror: boolean;
  texts: AplusInternalRenderText[];
  images: AplusInternalRenderImage[];
  /** 항목 목록(5A 색). 5A 는 필수 · 다른 템플릿은 생략하거나 color null */
  items?: AplusInternalRenderItem[];
}

/** 이 번들이 그릴 수 있는 판(호출자가 spec-source · design-source 값을 넘긴다 — 순수 검증에서 바꿔 끼울 수 있게) */
export interface AplusInternalRenderBundle {
  specVersion: string;
  specSha256: string;
  designVersion: string;
  designSha256: string;
  compatibleSpecVersions: readonly string[];
  rendererVersion: string;
  canvas: { width: number; height: number };
}

export interface AplusPreparedRender {
  request: AplusInternalRenderRequest;
  module: AplusModuleValue;
  resolve: AplusImageResolver;
  /** 렌더 칸 경로(headline · items[1].title …) → textSlotId */
  textSlots: Map<string, AplusSlotId>;
  /** 이미지 칸 경로(image · mark · items[0].image) → 입력 이미지 */
  imageSlots: Map<string, AplusInternalRenderImage>;
  /** 렌더 칸 경로 → 셀러 조정(조정이 있는 칸만) */
  layouts: Map<string, AplusSlotLayout>;
  /** 문구가 공백뿐이라 그리지 않는 글 칸 */
  emptyTexts: Set<string>;
}

export interface AplusInternalRenderFailure {
  ok: false;
  reason: AplusInternalRenderFailureReason;
  detail: string;
  /** 실패한 칸 경로. 판 불일치 · busy · 글꼴 등 한 칸으로 정할 수 없으면 null */
  fieldPath: string | null;
}

export type AplusPrepareResult = { ok: true; prepared: AplusPreparedRender } | AplusInternalRenderFailure;

const FITS = new Set(['contain', 'cover']);
const CUTOUTS = new Set(['none', 'done', 'failed']);
const COLOR = /^#[0-9A-Fa-f]{6}$/;

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const isSlotId = (v: unknown): v is AplusSlotId => (typeof v === 'string' && v !== '') || (typeof v === 'number' && Number.isSafeInteger(v));
const isIndex = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);
const isPositiveInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const SHA256 = /^[0-9a-f]{64}$/;


function fail(reason: AplusInternalRenderFailureReason, detail: string, fieldPath: string | null = null): AplusInternalRenderFailure {
  return { ok: false, reason, detail, fieldPath };
}

const FIELD_ISSUE = /^((?:label|headline|subheadline|body|image|mark)|items\[\d+\]\.(?:title|body|image)): /;

/** 규격 문제 목록이 한 칸만 가리키면 그 칸 경로, 여러 칸이거나 배치·항목 수 문제면 null */
export function aplusSpecIssueField(issues: readonly string[]): string | null {
  const paths = new Set(issues.map((x) => FIELD_ISSUE.exec(x)?.[1] ?? null));
  return paths.size === 1 ? [...paths][0] : null;
}

/** 셀러 조정을 그릴 수 없는 칸의 이유. 그릴 수 있으면 null(조정 도구 표시 기준 — 실제 조정이 없는 값의 허용은 aplusNoopLayoutForPill) */
export function aplusLayoutAdjustUnsupported(template: string, mode: string | null, fieldPath: string): string | null {
  if (template === '1A' || template === '3A') return '1A·3A 쌓는 글 칸의 배치 조정 의미 · 판정 상자 미합의';
  if (template === '4B' && mode === 'before_after' && fieldPath !== 'headline') return '4B 전후 라벨(알약)의 배치 조정 의미 미합의';
  return null;
}

const sameBox = (a: AplusBox, b: AplusBox) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * 알약 라벨에 온 조정이 실제 배치 조정이 없는 값인가(BE #201 ③ 최소안) — 상자 null 또는 고정 슬롯 상자와 정확히 같음(허용 오차 없음) +
 * 배율 null 또는 정확히 1. pillBox 는 렌더 모델의 그 라벨 상자다.
 */
export function aplusNoopLayoutForPill(layout: AplusSlotLayout, pillBox: AplusBox): boolean {
  return (layout.box === null || sameBox(layout.box, pillBox)) && (layout.fontScale === null || layout.fontScale === 1);
}

function readLayoutAdjust(v: unknown, at: string, fieldPath: string): { ok: true; layout: AplusSlotLayout | null } | AplusInternalRenderFailure {
  if (v === null) return { ok: true, layout: null };
  if (!isObj(v)) return fail('invalid-input', `${at} 는 null 또는 { box, fontScale }`, fieldPath);
  const extra = Object.keys(v).filter((k) => k !== 'box' && k !== 'fontScale');
  if (extra.length > 0) return fail('unsupported-input', `${at} 에 미확정 키 ${extra.join('·')} — 자동 조정값 적용 구조 미합의`, fieldPath);
  // 저장된 값(AplusLayoutAdjust)은 두 키가 모두 있다 — 부분 조정(PATCH 본문)을 저장값으로 읽지 않는다
  if (!Object.hasOwn(v, 'box') || !Object.hasOwn(v, 'fontScale')) return fail('invalid-input', `${at} 에 box · fontScale 키가 모두 있어야 한다`, fieldPath);
  let box: AplusBox | null = null;
  if (v.box !== null) {
    const checked = checkAplusSlotBox(v.box);
    if (checked.kind !== 'ok') return fail('invalid-input', `${at}.box ${checked.kind}`, fieldPath);
    box = checked.box;
  }
  if (v.fontScale !== null && !(typeof v.fontScale === 'number' && Number.isFinite(v.fontScale) && v.fontScale > 0)) {
    return fail('invalid-input', `${at}.fontScale=${String(v.fontScale)}`, fieldPath);
  }
  // 상자 없음 + 배율 null · 정확히 1 = 조정 없음
  return { ok: true, layout: box === null && (v.fontScale === null || v.fontScale === 1) ? null : { box, fontScale: v.fontScale as number | null } };
}

/** 입력 형식 → 판 대조 → 미확정 입력 거절 → 렌더러 모듈 값 */
export function prepareAplusInternalRender(raw: unknown, bundle: AplusInternalRenderBundle): AplusPrepareResult {
  if (!isObj(raw)) return fail('invalid-input', 'req 가 객체가 아니다');
  const r = raw;
  if (!isSlotId(r.moduleId)) return fail('invalid-input', `moduleId=${String(r.moduleId)}`);
  if (!isObj(r.canvas) || typeof r.canvas.width !== 'number' || typeof r.canvas.height !== 'number') return fail('invalid-input', 'canvas 가 {width,height} 가 아니다');
  for (const k of ['specVersion', 'specSha256', 'designVersion', 'designSha256', 'rendererVersion', 'template', 'layout'] as const) {
    if (typeof r[k] !== 'string' || r[k] === '') return fail('invalid-input', `${k} 가 비어 있다`);
  }
  if (!(r.mode === null || typeof r.mode === 'string')) return fail('invalid-input', 'mode 는 문자열 또는 null');
  if (typeof r.mirror !== 'boolean') return fail('invalid-input', 'mirror 는 boolean');
  if (!Array.isArray(r.texts) || !Array.isArray(r.images)) return fail('invalid-input', 'texts·images 는 배열');
  if (r.items !== undefined && !Array.isArray(r.items)) return fail('invalid-input', 'items 는 배열(생략 가능)');

  // 판 — 하나라도 다르면 그리지 않는다(대체 없음)
  const req = r as unknown as AplusInternalRenderRequest;
  if (req.canvas.width !== bundle.canvas.width || req.canvas.height !== bundle.canvas.height) {
    return fail('version-mismatch', `canvas ${req.canvas.width}×${req.canvas.height} ≠ ${bundle.canvas.width}×${bundle.canvas.height}`);
  }
  if (req.specVersion !== bundle.specVersion || req.specSha256 !== bundle.specSha256) return fail('version-mismatch', `spec ${req.specVersion} ≠ ${bundle.specVersion}(또는 sha256 다름)`);
  if (req.designVersion !== bundle.designVersion || req.designSha256 !== bundle.designSha256) {
    return fail('version-mismatch', `design ${req.designVersion} ≠ ${bundle.designVersion}(또는 sha256 다름) — 렌더러는 현재 디자인 판 하나에 묶여 있다`);
  }
  if (!bundle.compatibleSpecVersions.includes(req.specVersion)) return fail('version-mismatch', `디자인 판이 ${req.specVersion} 과 호환되지 않는다`);
  if (req.rendererVersion !== bundle.rendererVersion) return fail('version-mismatch', `renderer ${req.rendererVersion} ≠ ${bundle.rendererVersion}`);

  // 5A 는 항목 색 목록이 있어야 한다(서버 최종 필드 전에는 그리지 않는다)
  if (req.template === '5A' && r.items === undefined) return fail('unsupported-variant', '5A 항목 색(items) 미전달');
  const items: AplusInternalRenderItem[] = [];
  for (const [i, it] of ((r.items as unknown[] | undefined) ?? []).entries()) {
    if (!isObj(it) || Object.keys(it).some((k) => k !== 'itemIndex' && k !== 'color')) return fail('invalid-input', `items[${i}] 는 {itemIndex, color}`);
    if (!(typeof it.itemIndex === 'number' && Number.isSafeInteger(it.itemIndex) && it.itemIndex >= 0)) return fail('invalid-input', `items[${i}].itemIndex=${String(it.itemIndex)}`);
    if (!(it.color === null || (typeof it.color === 'string' && COLOR.test(it.color)))) return fail('invalid-input', `items[${i}].color 는 #RRGGBB 또는 null`, `items[${it.itemIndex}]`);
    items.push({ itemIndex: it.itemIndex, color: it.color as string | null });
  }

  // 글 칸 · 이미지 칸 — 형식만 여기서 보고, 칸 자리 채우기는 공개 /aplus adapter 와 같은 assembleAplusModule 이 한다
  const slotIds = new Set<string>();
  const claim = (kind: 'text' | 'image', id: AplusSlotId) => {
    const key = `${kind}:${typeof id}:${String(id)}`;
    if (slotIds.has(key)) return false;
    slotIds.add(key);
    return true;
  };
  const texts: AplusAssemblyText[] = [];
  const layouts = new Map<string, AplusSlotLayout>();
  const emptyTexts = new Set<string>();
  for (const [i, t] of (r.texts as unknown[]).entries()) {
    if (!isObj(t)) return fail('invalid-input', `texts[${i}] 가 객체가 아니다`);
    if (!isSlotId(t.textSlotId) || !claim('text', t.textSlotId)) return fail('invalid-input', `texts[${i}].textSlotId 가 없거나 중복`);
    if (!isIndex(t.itemIndex)) return fail('invalid-input', `texts[${i}].itemIndex=${String(t.itemIndex)}`);
    if (typeof t.field !== 'string' || !isAplusTextField(t.field, t.itemIndex)) return fail('invalid-input', `texts[${i}].field=${String(t.field)}`);
    const path = aplusFieldPath(t.field, t.itemIndex);
    if (typeof t.text !== 'string') return fail('invalid-input', `texts[${i}].text 가 문자열이 아니다`, path);
    // 빈 문구(공백뿐)는 그리지 않는 칸이다 — 필수 칸이면 규격 검사(spec-error)가 막는다
    if (t.text.trim() === '') {
      if (path === 'label' && (req.template === '3A' || req.template === '7A')) {
        return fail('unsupported-input', '3A·7A 라벨이 빈 문구인데 배치는 규격 기본 라벨을 그린다 — 빈 라벨의 뜻 미합의', path);
      }
      emptyTexts.add(path);
    }
    const layout = readLayoutAdjust(t.layoutAdjust, `texts[${i}].layoutAdjust`, path);
    if (!layout.ok) return layout;
    if (layout.layout) {
      const why = aplusLayoutAdjustUnsupported(req.template, req.mode, path);
      // 알약 라벨은 고정 슬롯 상자와 비교해야 하므로 여기서 거절하지 않고 applyAplusSellerLayouts 가 정한다(조정 없는 값만 통과)
      const pill = req.template === '4B' && req.mode === 'before_after' && path !== 'headline';
      if (why && !pill) return fail('unsupported-input', `texts[${i}].layoutAdjust — ${why}`, path);
      layouts.set(path, layout.layout);
    }
    texts.push({ slotId: t.textSlotId, field: t.field, itemIndex: t.itemIndex, text: t.text });
  }
  const images: AplusAssemblyImage[] = [];
  const inputs = new Map<AplusAssemblyImage, AplusInternalRenderImage>();
  for (const [i, im] of (r.images as unknown[]).entries()) {
    if (!isObj(im)) return fail('invalid-input', `images[${i}] 가 객체가 아니다`);
    if (!isSlotId(im.imageSlotId) || !claim('image', im.imageSlotId)) return fail('invalid-input', `images[${i}].imageSlotId 가 없거나 중복`);
    if (!isIndex(im.itemIndex)) return fail('invalid-input', `images[${i}].itemIndex=${String(im.itemIndex)}`);
    if (typeof im.field !== 'string' || !isAplusImageField(im.field, im.itemIndex)) return fail('invalid-input', `images[${i}].field=${String(im.field)}`);
    const path = aplusFieldPath(im.field, im.itemIndex);
    if (typeof im.url !== 'string' || im.url === '') return fail('invalid-input', `images[${i}].url 이 비어 있다`, path);
    if (typeof im.sha256 !== 'string' || !SHA256.test(im.sha256)) return fail('invalid-input', `images[${i}].sha256 형식`, path);
    if (!isPositiveInt(im.width) || !isPositiveInt(im.height)) return fail('invalid-input', `images[${i}] width·height`, path);
    if (typeof im.appliedFit !== 'string' || !FITS.has(im.appliedFit)) return fail('invalid-input', `images[${i}].appliedFit=${String(im.appliedFit)}`, path);
    if (typeof im.cutout !== 'string' || !CUTOUTS.has(im.cutout)) return fail('invalid-input', `images[${i}].cutout=${String(im.cutout)}`, path);
    const image = im as unknown as AplusInternalRenderImage;
    const slot: AplusAssemblyImage = {
      slotId: image.imageSlotId,
      field: image.field,
      itemIndex: image.itemIndex,
      url: image.url,
      width: image.width,
      height: image.height,
      appliedFit: image.appliedFit,
      cutoutRequested: image.cutout !== 'none',
      cutoutDone: image.cutout === 'done',
    };
    images.push(slot);
    inputs.set(slot, image);
  }
  const assembled = assembleAplusModule({ template: req.template, layout: req.layout, mode: req.mode, mirror: req.mirror }, texts, images, items);
  if (!assembled.ok) return fail('invalid-input', assembled.detail);
  const { module: mod, resolve, textSlots } = assembled.value;
  const imageSlots = new Map([...assembled.value.imageSlots].map(([path, slot]) => [path, inputs.get(slot)!]));

  return { ok: true, prepared: { request: req, module: mod, resolve, textSlots, imageSlots, layouts, emptyTexts } };
}

// ---------------------------------------------------------------- 결과

export interface AplusInternalRenderTextDiagnostic {
  textSlotId: AplusSlotId;
  field: string;
  /** 허용 상자(렌더 좌표 970×300) */
  box: AplusBox;
  /** 브라우저가 잰 글 상자 */
  measured: AplusBox;
  /** 상자 밖으로 나간 px(0 이상 · 소수 유지) */
  overflowPx: { left: number; right: number; top: number; bottom: number };
}

/** 내부 진단 — 경계 이탈·겹침의 공개 계약 필드명은 미확정이라 FE 진단 코드(lib/aplus/diagnostics.ts)를 그대로 싣는다 */
export interface AplusInternalRenderDiagnostics {
  texts: AplusInternalRenderTextDiagnostic[];
  findings: { code: string; field: string; message: string }[];
  /** 입력에 있지만 이 배치가 그리지 않는 칸(예: 6A timeline 단계 사진) */
  omitted: { field: string; reason: string }[];
}

export interface AplusInternalRenderIdentity {
  specVersion: string;
  specSha256: string;
  designVersion: string;
  designSha256: string;
  rendererVersion: string;
  /** FE 빌드 식별자 fe-<전체 SHA 40자> — 빌드에 revision 이 없으면 null(rendererVersion 과 별개) */
  bundleId: string | null;
}

/** 글 칸별 실제 글자 측정. 좌표는 모듈 로컬 CSS px(970×300 · 배율 1)이다 */
export interface AplusInternalRenderTextMeasure {
  textSlotId: AplusSlotId;
  fieldPath: string;
  /** empty = 문구가 공백뿐이라 그리지 않은 칸 */
  status: 'measured' | 'empty';
  /** 실제 글자 경계(Canvas ink). 그릴 글자가 없을 때만 null — 측정 실패는 모듈 실패다 */
  ink: InkBounds | null;
  /** 글이 실제로 놓인 상자. 그리지 않은 칸은 셀러 상자가 있을 때만 값이 있다(기본 상자를 지어내지 않는다) */
  appliedBox: AplusBox | null;
  /** 글자 경계를 비교하는 상자. 쌓는 글 칸(1A·3A)은 판정 상자가 미합의라 null */
  judgeBox: AplusBox | null;
  /** ink 와 judgeBox 비교(허용 오차 없음). judgeBox 나 ink 가 null 이면 null */
  inkOverflow: OverflowSides | null;
  lineCount: number;
  /** 렌더 DOM − 측정(px). 검증용 — 2/64 를 넘으면 모듈 실패 */
  domDelta: { left: number; top: number; width: number; height: number } | null;
  /** 이 템플릿·배치가 고른 기본 글자 크기(셀러 fontScale 적용 전). 빈 칸은 null */
  baseFontSizePx: number | null;
  /** 실제 글 DOM 의 getComputedStyle().fontSize(반올림 추가 없음). 빈 칸은 null — 못 재면 null 이 아니라 모듈 실패다 */
  appliedFontSizePx: number | null;
}

/** 이미지 슬롯. box 는 모듈 표시 슬롯이며 다운로드 규격이 아니다 */
export interface AplusInternalRenderImageResult {
  imageSlotId: AplusSlotId;
  fieldPath: string;
  status: 'drawn' | 'omitted';
  box: AplusBox | null;
  appliedFit: AplusFit | null;
  /** omitted 인 이유. drawn 이면 null */
  reason: string | null;
  naturalWidth: number | null;
  naturalHeight: number | null;
}

export type AplusInternalRenderResult =
  | ({
      ok: true;
      moduleId: AplusSlotId;
      /** 실제로 그린 캔버스 — scale 은 화면 px ÷ 모듈 좌표 */
      canvas: { width: number; height: number; scale: number };
      /** textSlotId → 넘침 여부(DOM 글 상자 기준 — 기존 필드 유지. 글자 경계 기준은 texts[].inkOverflow) */
      overflow: Record<string, boolean>;
      texts: AplusInternalRenderTextMeasure[];
      diagnostics: AplusInternalRenderDiagnostics;
      fonts: { family: string; weights: number[] };
      images: AplusInternalRenderImageResult[];
      ms: number;
    } & AplusInternalRenderIdentity)
  | (AplusInternalRenderFailure & AplusInternalRenderIdentity);

export const aplusBundleId = (revision: string | undefined): string | null => (revision && /^[0-9a-f]{40}$/.test(revision) ? `fe-${revision}` : null);

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * 셀러 조정을 모델에 적용한다(원본 모델은 바꾸지 않음). 글 상자 = 셀러 상자 ?? 기본 상자, 글자 = 기준 크기 × 배율(한 번만).
 * 상자 안 세로 가운데 · 정렬 · 줄 높이 비율 · 자간 비율은 디자인 그대로다. 적용하지 못한 칸이 있으면 무시하지 않고 실패한다.
 */
export function applyAplusSellerLayouts(prepared: Pick<AplusPreparedRender, 'layouts' | 'emptyTexts'>, model: AplusRenderModel): { ok: true; model: AplusRenderModel } | AplusInternalRenderFailure {
  if (prepared.layouts.size === 0) return { ok: true, model };
  const applied = new Set<string>();
  const rejected = new Map<string, string>();
  const adjust = (t: AplusTextElement): AplusTextElement => {
    const a = prepared.layouts.get(t.field);
    if (!a || t.fromSpec) return t;
    if (t.style.tone === 'pill') {
      // 알약 라벨 — 고정 슬롯 상자 그대로 · 배율 1 이면 조정 없음으로 그린다(BE #201 ③). 실제 상자 · 배율 변경은 거절
      if (aplusNoopLayoutForPill(a, t.box)) applied.add(t.field);
      else rejected.set(t.field, '4B 전후 라벨(알약)의 상자 · 배율 변경은 적용 의미 미합의');
      return t;
    }
    applied.add(t.field);
    return { ...t, box: a.box ? { ...a.box } : t.box, style: { ...t.style, fontSize: effectiveFontSize(t.style.fontSize, a.fontScale ?? 1) } };
  };
  const next = { ...model, elements: model.elements.map((e) => (e.kind === 'text' ? adjust(e) : e)) };
  for (const path of prepared.layouts.keys()) {
    const why = rejected.get(path);
    if (why) return fail('unsupported-input', `${path} — ${why}`, path);
    if (!applied.has(path) && !prepared.emptyTexts.has(path)) return fail('unsupported-input', `${path} 의 배치 조정을 이 배치에 적용하지 못한다`, path);
  }
  return { ok: true, model: next };
}

/** 글 칸 경로 → 기본 글자 크기. 셀러 조정을 적용하기 전 모델을 넘긴다(규격 문구 fromSpec 은 글 칸이 아니다) */
export function aplusBaseFontSizes(baseModel: AplusRenderModel): Map<string, number> {
  return new Map(aplusTextElements(baseModel).filter((e) => !e.fromSpec).map((e) => [e.field, e.style.fontSize]));
}

/** getComputedStyle().fontSize → px 숫자. px 가 아니거나 0 이하면 null(못 잰 것) */
export function parseAplusFontSizePx(value: string): number | null {
  const m = /^(\d+(?:\.\d+)?(?:e[+-]?\d+)?)px$/i.exec(value);
  const n = m ? Number(m[1]) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

export interface AplusFontSizes {
  /** 글 칸 경로 → 기본 크기(aplusBaseFontSizes) */
  base: ReadonlyMap<string, number>;
  /** 글 요소 id → 실제 적용 크기(parseAplusFontSizePx) */
  applied: ReadonlyMap<string, number | null>;
}

/** DOM 과 측정 위치 허용 차이 — Chromium 레이아웃 단위(1/64px) 반올림 두 번 */
export const APLUS_DOM_TOLERANCE = 2 / 64;

/**
 * 공통 조판 측정기로 잰 글자 경계를 textSlotId 별로 묶는다. rendered = 렌더 DOM 글 상자(보정 전, 글 요소 id 별).
 * 하나라도 재지 못했거나 렌더 DOM 과 위치 · 크기가 다르면 결과를 만들지 않는다(다르게 그린 측정을 글자 경계로 쓰지 않는다).
 */
export function collectAplusTextMeasures(
  prepared: AplusPreparedRender,
  measures: readonly AplusModelTextMeasure[],
  rendered: Record<string, AplusBox | null>,
  fontSizes: AplusFontSizes,
): { ok: true; texts: AplusInternalRenderTextMeasure[] } | AplusInternalRenderFailure {
  const byField = new Map(measures.map((m) => [m.text.field, m]));
  const texts: AplusInternalRenderTextMeasure[] = [];
  for (const [path, textSlotId] of prepared.textSlots) {
    if (prepared.emptyTexts.has(path)) {
      texts.push({ textSlotId, fieldPath: path, status: 'empty', ink: null, appliedBox: prepared.layouts.get(path)?.box ?? null, judgeBox: null, inkOverflow: null, lineCount: 0, domDelta: null, baseFontSizePx: null, appliedFontSizePx: null });
      continue;
    }
    const r = byField.get(path);
    if (!r) return fail('measure-failed', `글 칸 ${path} 를 이 배치가 그리지 않았다`, path);
    const m = r.measure;
    if (m.status !== 'measured') return fail('measure-failed', `글 칸 ${path} 글자 경계 측정 실패 — ${m.status === 'failed' ? m.detail : m.status === 'unsupported' ? m.reason : '빈 글'}`, path);
    if (!m.ink || m.lines.length === 0) return fail('measure-failed', `글 칸 ${path} 는 글이 있는데 글자 경계가 없다`, path);
    const dom = rendered[r.text.id];
    if (!dom) return fail('measure-failed', `글 칸 ${path} 를 재지 못했다`, path);
    const pill = r.text.pill ?? { paddingX: 0, paddingY: 0 };
    const left = Math.min(...m.lines.map((l) => l.left));
    const right = Math.max(...m.lines.map((l) => l.right));
    const domDelta = {
      left: round(dom.x + pill.paddingX - left),
      top: round(dom.y + pill.paddingY - m.top),
      width: round(dom.w - pill.paddingX * 2 - (right - left)),
      height: round(dom.h - pill.paddingY * 2 - m.textHeightPx),
    };
    if (Object.values(domDelta).some((v) => Math.abs(v) > APLUS_DOM_TOLERANCE)) {
      return fail('measure-failed', `글 칸 ${path} 의 측정 위치가 렌더와 다르다 ${JSON.stringify(domDelta)}`, path);
    }
    const baseFontSizePx = fontSizes.base.get(path) ?? null;
    const appliedFontSizePx = fontSizes.applied.get(r.text.id) ?? null;
    if (baseFontSizePx === null || appliedFontSizePx === null) return fail('measure-failed', `글 칸 ${path} 의 글자 크기를 재지 못했다`, path);
    const judgeBox = r.text.placement === 'flow' ? null : r.appliedBox;
    texts.push({
      textSlotId,
      fieldPath: path,
      status: 'measured',
      ink: m.ink,
      appliedBox: r.appliedBox,
      judgeBox,
      inkOverflow: judgeBox ? inkOverflowSides(m.ink, { x: judgeBox.x, y: judgeBox.y, width: judgeBox.w, height: judgeBox.h }) : null,
      lineCount: m.lines.length,
      domDelta,
      baseFontSizePx,
      appliedFontSizePx,
    });
  }
  return { ok: true, texts };
}

/**
 * 이미지 슬롯 결과 — 입력 슬롯마다 그렸는지(모델 요소 + 렌더 DOM) 또는 배치가 그리지 않았는지(model.omitted)를 나눈다.
 * drawn = 렌더된 이미지 칸(경로 → 슬롯 상자 · 원본 크기). 어느 쪽도 아니면 실패다. 배경 구역 · 글 · 장식은 이미지 슬롯이 아니다.
 */
export function collectAplusImageResults(
  prepared: AplusPreparedRender,
  model: AplusRenderModel,
  drawn: ReadonlyMap<string, { box: AplusBox; naturalWidth: number; naturalHeight: number }>,
): { ok: true; images: AplusInternalRenderImageResult[] } | AplusInternalRenderFailure {
  const elements = new Map<string, { box: AplusBox; objectFit: AplusFit }>();
  for (const e of model.elements) {
    if (e.kind === 'image') elements.set(e.field, e);
    // 스와치는 실제 이미지 입력이 있을 때만 이미지 슬롯이다(색 견본은 아니다)
    if (e.kind === 'swatch' && e.image) elements.set(`${e.field}.image`, e);
  }
  for (const path of drawn.keys()) if (!prepared.imageSlots.has(path)) return fail('image-failed', `입력에 없는 이미지 칸 ${path}`, path);
  const omitted = new Map(model.omitted.map((o) => [o.field, o.reason]));
  const images: AplusInternalRenderImageResult[] = [];
  for (const [path, input] of prepared.imageSlots) {
    const e = elements.get(path);
    const d = drawn.get(path);
    const common = { imageSlotId: input.imageSlotId, fieldPath: path };
    if (e && d) {
      const off = Math.max(Math.abs(d.box.x - e.box.x), Math.abs(d.box.y - e.box.y), Math.abs(d.box.w - e.box.w), Math.abs(d.box.h - e.box.h));
      if (off > APLUS_DOM_TOLERANCE) return fail('image-failed', `이미지 칸 ${path} 가 배치와 다른 자리에 그려졌다(차이 ${round(off)}px)`, path);
      images.push({ ...common, status: 'drawn', box: e.box, appliedFit: e.objectFit, reason: null, naturalWidth: d.naturalWidth, naturalHeight: d.naturalHeight });
    } else if (!e && !d && omitted.has(path)) {
      images.push({ ...common, status: 'omitted', box: null, appliedFit: null, reason: omitted.get(path)!, naturalWidth: null, naturalHeight: null });
    } else return fail('image-failed', `이미지 칸 ${path} 를 그리지 않았다`, path);
  }
  return { ok: true, images };
}

/**
 * 잰 글 상자로 textSlotId 별 넘침·진단을 만든다. 넘침 판정은 FE 진단(text_overflow — 글 상자, Chromium 1/64px 반올림 보정)과 같다.
 * 그린 글 칸이 입력 textSlot 과 어긋나면(못 그렸거나 못 잼) 결과를 만들지 않고 실패로 돌려준다.
 */
export function collectAplusInternalRenderResult(
  prepared: AplusPreparedRender,
  model: AplusRenderModel,
  measured: Record<string, AplusBox | null>,
): { ok: true; overflow: Record<string, boolean>; diagnostics: AplusInternalRenderDiagnostics } | AplusInternalRenderFailure {
  const elements = aplusTextElements(model).filter((e) => !e.fromSpec);
  const drawn = new Map(elements.map((e) => [e.field, e]));
  for (const path of prepared.textSlots.keys()) {
    if (!drawn.has(path) && !prepared.emptyTexts.has(path)) return fail('measure-failed', `글 칸 ${path} 를 이 배치가 그리지 않았다`, path);
  }
  const findings = aplusVisualDiagnostics(model, measured);
  const overflow: Record<string, boolean> = {};
  const texts: AplusInternalRenderTextDiagnostic[] = [];
  for (const [path, slotId] of prepared.textSlots) {
    if (prepared.emptyTexts.has(path)) {
      overflow[String(slotId)] = false;
      continue;
    }
    const e = drawn.get(path)!;
    const m = measured[e.id];
    if (!m) return fail('measure-failed', `글 칸 ${path} 를 재지 못했다`, path);
    overflow[String(slotId)] = findings.some((d) => d.code === 'text_overflow' && d.field === path);
    texts.push({
      textSlotId: slotId,
      field: path,
      box: e.box,
      measured: m,
      overflowPx: {
        left: round(Math.max(0, e.box.x - m.x)),
        right: round(Math.max(0, m.x + m.w - (e.box.x + e.box.w))),
        top: round(Math.max(0, e.box.y - m.y)),
        bottom: round(Math.max(0, m.y + m.h - (e.box.y + e.box.h))),
      },
    });
  }
  return {
    ok: true,
    overflow,
    diagnostics: {
      texts,
      findings: findings.filter((d) => d.code !== 'not_measured').map((d) => ({ code: d.code, field: d.field, message: d.message })),
      omitted: model.omitted,
    },
  };
}
