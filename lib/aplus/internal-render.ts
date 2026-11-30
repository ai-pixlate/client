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
 * - 미확정 계약은 받지 않는다: layoutAdjust(fontScale 포함)가 null 이 아니면 실패, 5A 는 color 전달 구조 미확정이라 실패.
 *
 * React·브라우저 API 없음(scripts/verify-aplus-renderer.mjs).
 */

import type { AplusFit, AplusModuleValue } from './plan-adapter.ts';
import { aplusVisualDiagnostics } from './diagnostics.ts';
import { type AplusBox, type AplusImageResolver, type AplusRenderModel, aplusTextElements } from './layout.ts';
import { type AplusAssemblyImage, type AplusAssemblyText, assembleAplusModule, isAplusImageField, isAplusTextField } from './slot-assembly.ts';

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
  /** 셀러 배치 조정 — 계약 미확정(fontScale·autoAdjust 포함)이라 지금은 null 만 받는다 */
  layoutAdjust: null;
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
}

export type AplusPrepareResult = { ok: true; prepared: AplusPreparedRender } | { ok: false; reason: AplusInternalRenderFailureReason; detail: string };

const FITS = new Set(['contain', 'cover']);
const CUTOUTS = new Set(['none', 'done', 'failed']);
/** 5A 스와치 color 전달 구조가 미확정이라 내부 렌더에서 그리지 않는다(빈 색으로 그리면 틀린 결과물이 된다) */
const UNSUPPORTED_TEMPLATES: Record<string, string> = { '5A': '5A 스와치 color 전달 구조 미확정(BE 계약)' };

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const isSlotId = (v: unknown): v is AplusSlotId => (typeof v === 'string' && v !== '') || (typeof v === 'number' && Number.isSafeInteger(v));
const isIndex = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);
const isPositiveInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const SHA256 = /^[0-9a-f]{64}$/;


function fail(reason: AplusInternalRenderFailureReason, detail: string): AplusPrepareResult {
  return { ok: false, reason, detail };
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

  const unsupported = UNSUPPORTED_TEMPLATES[req.template];
  if (unsupported) return fail('unsupported-variant', unsupported);

  // 글 칸 · 이미지 칸 — 형식만 여기서 보고, 칸 자리 채우기는 공개 /aplus adapter 와 같은 assembleAplusModule 이 한다
  const slotIds = new Set<string>();
  const claim = (kind: 'text' | 'image', id: AplusSlotId) => {
    const key = `${kind}:${typeof id}:${String(id)}`;
    if (slotIds.has(key)) return false;
    slotIds.add(key);
    return true;
  };
  const texts: AplusAssemblyText[] = [];
  for (const [i, t] of (r.texts as unknown[]).entries()) {
    if (!isObj(t)) return fail('invalid-input', `texts[${i}] 가 객체가 아니다`);
    if (!isSlotId(t.textSlotId) || !claim('text', t.textSlotId)) return fail('invalid-input', `texts[${i}].textSlotId 가 없거나 중복`);
    if (!isIndex(t.itemIndex)) return fail('invalid-input', `texts[${i}].itemIndex=${String(t.itemIndex)}`);
    if (typeof t.field !== 'string' || !isAplusTextField(t.field, t.itemIndex)) return fail('invalid-input', `texts[${i}].field=${String(t.field)}`);
    if (typeof t.text !== 'string' || t.text.trim() === '') return fail('invalid-input', `texts[${i}].text 가 비어 있다`);
    if (t.layoutAdjust !== null) return fail('unsupported-input', `texts[${i}].layoutAdjust — 배치 조정(fontScale·autoAdjust 포함) 계약 미확정`);
    texts.push({ slotId: t.textSlotId, field: t.field, itemIndex: t.itemIndex, text: t.text });
  }
  const images: AplusAssemblyImage[] = [];
  const inputs = new Map<AplusAssemblyImage, AplusInternalRenderImage>();
  for (const [i, im] of (r.images as unknown[]).entries()) {
    if (!isObj(im)) return fail('invalid-input', `images[${i}] 가 객체가 아니다`);
    if (!isSlotId(im.imageSlotId) || !claim('image', im.imageSlotId)) return fail('invalid-input', `images[${i}].imageSlotId 가 없거나 중복`);
    if (!isIndex(im.itemIndex)) return fail('invalid-input', `images[${i}].itemIndex=${String(im.itemIndex)}`);
    if (typeof im.field !== 'string' || !isAplusImageField(im.field, im.itemIndex)) return fail('invalid-input', `images[${i}].field=${String(im.field)}`);
    if (typeof im.url !== 'string' || im.url === '') return fail('invalid-input', `images[${i}].url 이 비어 있다`);
    if (typeof im.sha256 !== 'string' || !SHA256.test(im.sha256)) return fail('invalid-input', `images[${i}].sha256 형식`);
    if (!isPositiveInt(im.width) || !isPositiveInt(im.height)) return fail('invalid-input', `images[${i}] width·height`);
    if (typeof im.appliedFit !== 'string' || !FITS.has(im.appliedFit)) return fail('invalid-input', `images[${i}].appliedFit=${String(im.appliedFit)}`);
    if (typeof im.cutout !== 'string' || !CUTOUTS.has(im.cutout)) return fail('invalid-input', `images[${i}].cutout=${String(im.cutout)}`);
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
  const assembled = assembleAplusModule({ template: req.template, layout: req.layout, mode: req.mode, mirror: req.mirror }, texts, images);
  if (!assembled.ok) return fail('invalid-input', assembled.detail);
  const { module: mod, resolve, textSlots } = assembled.value;
  const imageSlots = new Map([...assembled.value.imageSlots].map(([path, slot]) => [path, inputs.get(slot)!]));

  return { ok: true, prepared: { request: req, module: mod, resolve, textSlots, imageSlots } };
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
  rendererVersion: string;
  designVersion: string;
  /** FE 빌드 식별자 fe-<전체 SHA 40자> — 빌드에 revision 이 없으면 null(rendererVersion 과 별개) */
  bundleId: string | null;
}

export type AplusInternalRenderResult =
  | ({
      ok: true;
      moduleId: AplusSlotId;
      /** textSlotId → 넘침 여부(BE 계약 필수 결과) */
      overflow: Record<string, boolean>;
      diagnostics: AplusInternalRenderDiagnostics;
      fonts: { family: string; weights: number[] };
      images: { imageSlotId: AplusSlotId; naturalWidth: number; naturalHeight: number }[];
      ms: number;
    } & AplusInternalRenderIdentity)
  | ({ ok: false; reason: AplusInternalRenderFailureReason; detail: string } & AplusInternalRenderIdentity);

export const aplusBundleId = (revision: string | undefined): string | null => (revision && /^[0-9a-f]{40}$/.test(revision) ? `fe-${revision}` : null);

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * 잰 글 상자로 textSlotId 별 넘침·진단을 만든다. 넘침 판정은 FE 진단(text_overflow — 글 상자, Chromium 1/64px 반올림 보정)과 같다.
 * 그린 글 칸이 입력 textSlot 과 어긋나면(못 그렸거나 못 잼) 결과를 만들지 않고 실패로 돌려준다.
 */
export function collectAplusInternalRenderResult(
  prepared: AplusPreparedRender,
  model: AplusRenderModel,
  measured: Record<string, AplusBox | null>,
): { ok: true; overflow: Record<string, boolean>; diagnostics: AplusInternalRenderDiagnostics } | { ok: false; reason: AplusInternalRenderFailureReason; detail: string } {
  const elements = aplusTextElements(model).filter((e) => !e.fromSpec);
  const drawn = new Map(elements.map((e) => [e.field, e]));
  for (const path of prepared.textSlots.keys()) {
    if (!drawn.has(path)) return { ok: false, reason: 'measure-failed', detail: `글 칸 ${path} 를 이 배치가 그리지 않았다` };
  }
  const findings = aplusVisualDiagnostics(model, measured);
  const overflow: Record<string, boolean> = {};
  const texts: AplusInternalRenderTextDiagnostic[] = [];
  for (const [path, slotId] of prepared.textSlots) {
    const e = drawn.get(path)!;
    const m = measured[e.id];
    if (!m) return { ok: false, reason: 'measure-failed', detail: `글 칸 ${path} 를 재지 못했다` };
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
