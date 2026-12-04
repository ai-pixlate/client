/**
 * A+ 공개 조회 응답(GET /v1/jobs/{jobId}/aplus) adapter — 순수 함수.
 *
 * ⚠ 형식은 BE 11-30 통합 계약의 「제안 구조」다. 실제 공개 API 가 구현·배포됐다고 가정하지 않는다. 이 파일은 실제 요청을 보내지 않는다
 *   (조회 활성화는 이번 범위 밖). AI 내부 7칸 구성 형식(plan-adapter.ts)과 섞지 않는다.
 *
 * - ID: moduleId · textSlotId · imageSlotId · sourceBlockIds 는 서버 발급값을 그대로 둔다(문자열·숫자 모두 받음 · 다시 만들지 않음).
 *   position · fieldPath · order · displayOrder 는 표시·매핑용이다. 모듈 이름은 고정 규격 slots[position].name_ko 에서 찾는다(review 쪽).
 * - 값 목록(FE·BE 12-03 합의 · 서버 OpenAPI 07fcfb8 은 아직 「미결」 표기): module.state = ok|error · omittedPositions[].reason = no_material ·
 *   textOrigin = compressed|composed. 모르는 값(check.state 포함)은 임의로 해석하지 않는다 — null 로 두고 원래 문자열(raw…)을 남기며 문제로 알린다.
 * - state(서버가 본 정상·오류)와 bucket(셀러의 포함·제외)은 별개다. error 모듈을 제외로 바꾸지 않는다. 만들지 않은 자리(omittedPositions)와도 다르다.
 * - 칸 검사 상태 필드명은 BE 제안대로 `check.state` 다(`status` 는 읽지 않는다).
 * - render.attempt 는 내부 필드가 미확정이라 열어 보지 않는다(있는지만 안다).
 * - 이미지: appliedFit 만 렌더에 쓴다. aiFit 은 읽어 두기만 하고 다시 계산하지 않는다.
 * - 판(spec·design·renderer)은 작업 응답의 aplus 에서 온다(readAplusJobVersions). FE 렌더러 호환 여부(checkAplusRenderCompatibility)와
 *   서버의 render.isCurrent 는 별개다 — 판이 안 맞아도 isCurrent 를 바꾸지 않고, 맞지 않는 판을 현재 판으로 대체하지 않는다.
 *
 * React·브라우저 API 없음(scripts/verify-aplus-renderer.mjs).
 */

import type { AplusFit, AplusModuleValue } from './plan-adapter.ts';
import type { AplusImageResolver } from './layout.ts';
import { type AplusAssemblyImage, type AplusAssemblyText, aplusFieldPath, assembleAplusModule } from './slot-assembly.ts';

export type AplusPublicId = string | number;

export const APLUS_CHECK_STATES = ['settled', 'in_progress', 'failed', 'missing', 'outdated'] as const;
export type AplusCheckState = (typeof APLUS_CHECK_STATES)[number];

/** ok = 정상 · error = 필수 칸이 빠져 N5 에 오류로 보여야 하는 모듈(만들어진 모듈이다) */
export const APLUS_MODULE_STATES = ['ok', 'error'] as const;
export type AplusModuleState = (typeof APLUS_MODULE_STATES)[number];

/** no_material = 채울 블록이 없어 모듈을 만들지 않은 자리 */
export const APLUS_OMITTED_REASONS = ['no_material'] as const;
export type AplusOmittedReason = (typeof APLUS_OMITTED_REASONS)[number];

/** compressed = 압축 단계에서 채택된 문구 · composed = 구성 단계 문구 그대로 */
export const APLUS_TEXT_ORIGINS = ['compressed', 'composed'] as const;
export type AplusTextOrigin = (typeof APLUS_TEXT_ORIGINS)[number];

/** 셀러의 모듈 포함·제외 — state 와 별개 */
export const APLUS_MODULE_BUCKETS = ['include', 'exclude'] as const;
export type AplusModuleBucket = (typeof APLUS_MODULE_BUCKETS)[number];

export const APLUS_CUTOUT_STATUSES = ['done', 'failed', 'not_requested'] as const;
export type AplusCutoutStatus = (typeof APLUS_CUTOUT_STATUSES)[number];

export interface AplusPublicCheck {
  /** BE 제안 check.state — 5종 밖의 값이면 null(rawState 에 원래 값) */
  state: AplusCheckState | null;
  rawState: string | null;
  /** 불투명 문자열 — 같은지 비교에만 쓴다 */
  inputKey: string | null;
}

export interface AplusPublicSignal {
  code: string;
  reason: string | null;
  basisArticle: string | null;
  evidenceUrl: string | null;
}

export interface AplusPublicText {
  textSlotId: AplusPublicId;
  field: string;
  itemIndex: number | null;
  /** 서버 표시용 경로(렌더 매핑은 field + itemIndex) */
  fieldPath: string | null;
  order: number | null;
  text: string;
  /** 합의한 2종 밖이면 null(rawTextOrigin 에 원래 값) */
  textOrigin: AplusTextOrigin | null;
  rawTextOrigin: string | null;
  sourceBlockIds: AplusPublicId[];
  revision: number | null;
  edited: boolean;
  /** 셀러 배치 조정 — 계약 미확정. 값이 있으면 렌더를 막고 알린다(적용하지 않은 채 그리면 서버 결과와 달라진다) */
  layoutAdjust: unknown;
  /** 시스템 자동 조판값 — 공개 계약 미게시(BE 7b009f2 AplusTextSlot 에 없음). 원값만 둔다 — 적용은 스위치(isAplusAutoAdjustEnabled)가 켜졌을 때만 */
  autoAdjust: unknown;
  check: AplusPublicCheck | null;
  signals: AplusPublicSignal[];
}

export interface AplusPublicImage {
  imageSlotId: AplusPublicId;
  field: string;
  itemIndex: number | null;
  fieldPath: string | null;
  url: string | null;
  sha256: string | null;
  width: number | null;
  height: number | null;
  /** AI 제안 맞춤 — 표시·대조용. 렌더에 쓰지 않는다 */
  aiFit: AplusFit | null;
  appliedFit: AplusFit | null;
  cutout: { requested: boolean; status: AplusCutoutStatus | null };
}

export interface AplusPublicRenderer {
  rendererVersion: string | null;
  bundleId: string | null;
  rendererId: string | null;
}

export interface AplusPublicRenderResult {
  taskId: AplusPublicId | null;
  inputFingerprint: string | null;
  renderer: AplusPublicRenderer | null;
  /** textSlotId(문자열) → 넘침 여부 */
  overflow: Record<string, boolean>;
}

export interface AplusPublicRender {
  inputFingerprint: string | null;
  /** 내부 필드 미확정 — 있는지만 본다 */
  hasAttempt: boolean;
  result: AplusPublicRenderResult | null;
  /** 서버 값 그대로(FE 가 판 호환 여부로 바꾸지 않는다). 없으면 null */
  isCurrent: boolean | null;
}

export interface AplusPublicModule {
  moduleId: AplusPublicId;
  position: number;
  displayOrder: number | null;
  /** 합의한 2종 밖이면 null(rawState 에 원래 값) */
  state: AplusModuleState | null;
  rawState: string | null;
  /** 셀러의 포함·제외. 응답에 없거나 모르는 값이면 null(포함으로 추정하지 않는다) */
  bucket: AplusModuleBucket | null;
  /** 모듈 제외·복원 전용 revision(글 칸 revision 과 독립). 없으면 null */
  revision: number | null;
  template: string;
  layout: string;
  mode: string | null;
  mirror: boolean;
  texts: AplusPublicText[];
  images: AplusPublicImage[];
  render: AplusPublicRender | null;
  /** 이 모듈을 읽다 찾은 문제 */
  issues: string[];
}

export interface AplusPublicResult {
  resultId: AplusPublicId | null;
  omittedPositions: { position: number; reason: AplusOmittedReason | null; rawReason: string | null }[];
  /** displayOrder 순(같거나 없으면 position 순) */
  modules: AplusPublicModule[];
  /** 문서 전체 문제 */
  issues: string[];
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const nonEmpty = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) ? v : null);
const isId = (v: unknown): v is AplusPublicId => (typeof v === 'string' && v !== '') || (typeof v === 'number' && Number.isSafeInteger(v));
const fit = (v: unknown): AplusFit | null => (v === 'contain' || v === 'cover' ? v : null);
const index = (v: unknown): number | null | undefined => (v === null ? null : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : undefined);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : null);

/** 합의한 값이면 그 값, 아니면 null 로 두고 알린다. 값이 없으면(null·생략) 알리지 않는다 */
function readEnum<T extends string>(list: readonly T[], v: unknown, where: string, issues: string[]): T | null {
  const value = oneOf(list, v);
  if (!value && v != null) issues.push(`${where} ${JSON.stringify(v)} — 알려진 ${list.length}종 밖(해석하지 않음)`);
  return value;
}

function readSignals(v: unknown): AplusPublicSignal[] {
  return (Array.isArray(v) ? v : []).filter(isObj).flatMap((s) =>
    nonEmpty(s.code) ? [{ code: s.code as string, reason: nonEmpty(s.reason), basisArticle: nonEmpty(s.basisArticle), evidenceUrl: nonEmpty(s.evidenceUrl) }] : [],
  );
}

function readCheck(v: unknown, where: string, issues: string[]): AplusPublicCheck | null {
  if (v == null) return null;
  if (!isObj(v)) {
    issues.push(`${where}.check 형식이 아님`);
    return null;
  }
  const state = oneOf(APLUS_CHECK_STATES, v.state);
  if (!state) issues.push(`${where}.check.state ${JSON.stringify(v.state)} — 알려진 5종 밖(해석하지 않음)`);
  return { state, rawState: str(v.state), inputKey: nonEmpty(v.inputKey) };
}

function readText(v: unknown, i: number, issues: string[]): AplusPublicText | null {
  const where = `texts[${i}]`;
  if (!isObj(v) || !isId(v.textSlotId)) {
    issues.push(`${where}: textSlotId 없음 — 읽지 않음`);
    return null;
  }
  const itemIndex = index(v.itemIndex);
  if (itemIndex === undefined || typeof v.field !== 'string') {
    issues.push(`${where}: field·itemIndex 형식이 아님 — 읽지 않음`);
    return null;
  }
  if (typeof v.text !== 'string') issues.push(`${where}: text 가 문자열이 아님(빈 글로 둠)`);
  const ids = Array.isArray(v.sourceBlockIds) ? v.sourceBlockIds : [];
  if (ids.some((id) => !isId(id))) issues.push(`${where}: sourceBlockIds 에 ID 가 아닌 값 — 버림`);
  return {
    textSlotId: v.textSlotId,
    field: v.field,
    itemIndex,
    fieldPath: nonEmpty(v.fieldPath),
    order: int(v.order),
    text: str(v.text) ?? '',
    textOrigin: readEnum(APLUS_TEXT_ORIGINS, v.textOrigin, `${where}.textOrigin`, issues),
    rawTextOrigin: nonEmpty(v.textOrigin),
    sourceBlockIds: ids.filter(isId),
    revision: int(v.revision),
    edited: v.edited === true,
    layoutAdjust: v.layoutAdjust ?? null,
    autoAdjust: v.autoAdjust ?? null,
    check: readCheck(v.check, where, issues),
    signals: readSignals(v.signals),
  };
}

function readImage(v: unknown, i: number, issues: string[]): AplusPublicImage | null {
  const where = `images[${i}]`;
  if (!isObj(v) || !isId(v.imageSlotId)) {
    issues.push(`${where}: imageSlotId 없음 — 읽지 않음`);
    return null;
  }
  const itemIndex = index(v.itemIndex);
  if (itemIndex === undefined || typeof v.field !== 'string') {
    issues.push(`${where}: field·itemIndex 형식이 아님 — 읽지 않음`);
    return null;
  }
  const c = isObj(v.cutout) ? v.cutout : {};
  const cutoutStatus = oneOf(APLUS_CUTOUT_STATUSES, c.status);
  if (v.cutout != null && !cutoutStatus) issues.push(`${where}.cutout.status ${JSON.stringify(c.status)} — 알려진 3종 밖`);
  const pos = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : null);
  return {
    imageSlotId: v.imageSlotId,
    field: v.field,
    itemIndex,
    fieldPath: nonEmpty(v.fieldPath),
    url: nonEmpty(v.url),
    sha256: nonEmpty(v.sha256),
    width: pos(v.width),
    height: pos(v.height),
    aiFit: fit(v.aiFit),
    appliedFit: fit(v.appliedFit),
    cutout: { requested: c.requested === true, status: cutoutStatus },
  };
}

function readRender(v: unknown, where: string, issues: string[]): AplusPublicRender | null {
  if (v == null) return null;
  if (!isObj(v)) {
    issues.push(`${where}.render 형식이 아님`);
    return null;
  }
  let result: AplusPublicRenderResult | null = null;
  if (isObj(v.result)) {
    const r = v.result;
    const overflow: Record<string, boolean> = {};
    if (isObj(r.overflow)) for (const [k, b] of Object.entries(r.overflow)) if (typeof b === 'boolean') overflow[k] = b;
    const rd = isObj(r.renderer) ? r.renderer : null;
    result = {
      taskId: isId(r.taskId) ? r.taskId : null,
      inputFingerprint: nonEmpty(r.inputFingerprint),
      renderer: rd ? { rendererVersion: nonEmpty(rd.rendererVersion), bundleId: nonEmpty(rd.bundleId), rendererId: nonEmpty(rd.rendererId) } : null,
      overflow,
    };
  } else if (v.result != null) issues.push(`${where}.render.result 형식이 아님`);
  if (typeof v.isCurrent !== 'boolean') issues.push(`${where}.render.isCurrent 없음 — 최신 여부를 모름`);
  return { inputFingerprint: nonEmpty(v.inputFingerprint), hasAttempt: v.attempt != null, result, isCurrent: typeof v.isCurrent === 'boolean' ? v.isCurrent : null };
}

function readModule(v: unknown, i: number, issues: string[]): AplusPublicModule | null {
  if (!isObj(v) || !isId(v.moduleId)) {
    issues.push(`modules[${i}]: moduleId 없음 — 읽지 않음`);
    return null;
  }
  const position = int(v.position);
  if (position === null || typeof v.template !== 'string' || v.template === '') {
    issues.push(`modules[${i}](${String(v.moduleId)}): position·template 형식이 아님 — 읽지 않음`);
    return null;
  }
  const own: string[] = [];
  const texts = (Array.isArray(v.texts) ? v.texts : []).flatMap((t, j) => readText(t, j, own) ?? []);
  const images = (Array.isArray(v.images) ? v.images : []).flatMap((m, j) => readImage(m, j, own) ?? []);
  const seen = new Set<string>();
  for (const id of [...texts.map((t) => `text:${t.textSlotId}`), ...images.map((m) => `image:${m.imageSlotId}`)]) {
    if (seen.has(id)) own.push(`슬롯 ID ${id} 중복`);
    seen.add(id);
  }
  return {
    moduleId: v.moduleId,
    position,
    displayOrder: int(v.displayOrder),
    state: readEnum(APLUS_MODULE_STATES, v.state, 'state', own),
    rawState: nonEmpty(v.state),
    bucket: readEnum(APLUS_MODULE_BUCKETS, v.bucket, 'bucket', own),
    revision: int(v.revision),
    template: v.template,
    layout: nonEmpty(v.layout) ?? 'default',
    mode: str(v.mode),
    mirror: v.mirror === true,
    texts,
    images,
    render: readRender(v.render, 'module', own),
    issues: own,
  };
}

/** GET /jobs/{jobId}/aplus 응답(unknown) → 내부 모델. 던지지 않고 문제를 issues 로 모은다 */
export function parseAplusPublicResult(raw: unknown): AplusPublicResult {
  const issues: string[] = [];
  if (!isObj(raw)) return { resultId: null, omittedPositions: [], modules: [], issues: ['응답 형식이 아님'] };
  const resultId = isId(raw.resultId) ? raw.resultId : null;
  if (raw.resultId != null && resultId === null) issues.push('resultId 형식이 아님');
  const modules = (Array.isArray(raw.modules) ? raw.modules : []).flatMap((m, i) => readModule(m, i, issues) ?? []);
  const omittedPositions = (Array.isArray(raw.omittedPositions) ? raw.omittedPositions : []).filter(isObj).flatMap((o) => {
    const position = int(o.position);
    return position === null ? [] : [{ position, reason: readEnum(APLUS_OMITTED_REASONS, o.reason, `omittedPositions(${position}).reason`, issues), rawReason: nonEmpty(o.reason) }];
  });
  // 결과 판이 없으면 modules·omittedPositions 도 비어야 한다 — 섞여 오면 그리지 않고 알린다
  if (resultId === null && (modules.length > 0 || omittedPositions.length > 0)) {
    issues.push('resultId 가 null 인데 modules·omittedPositions 가 있다 — 결과 없음으로 본다');
    return { resultId: null, omittedPositions: [], modules: [], issues };
  }
  const ids = new Set<string>();
  const positions = new Set<number>();
  for (const m of modules) {
    if (ids.has(String(m.moduleId))) issues.push(`moduleId ${m.moduleId} 중복`);
    if (positions.has(m.position)) issues.push(`position ${m.position} 에 모듈이 둘 이상`);
    if (omittedPositions.some((o) => o.position === m.position)) issues.push(`position ${m.position} 이 모듈과 생략 목록에 함께 있다`);
    ids.add(String(m.moduleId));
    positions.add(m.position);
  }
  const ordered = [...modules].sort((a, b) => (a.displayOrder ?? Infinity) - (b.displayOrder ?? Infinity) || a.position - b.position);
  return { resultId, omittedPositions, modules: ordered, issues };
}

// ---------------------------------------------------------------- 판

export interface AplusJobVersions {
  specVersion: string | null;
  specSha256: string | null;
  designVersion: string | null;
  designSha256: string | null;
  rendererVersion: string | null;
}

/** 작업 응답의 aplus(예정 필드) → 판 5개. 없거나 형식이 아니면 null 로 둔다 */
export function readAplusJobVersions(raw: unknown): AplusJobVersions {
  const o = isObj(raw) ? raw : {};
  return {
    specVersion: nonEmpty(o.specVersion),
    specSha256: nonEmpty(o.specSha256),
    designVersion: nonEmpty(o.designVersion),
    designSha256: nonEmpty(o.designSha256),
    rendererVersion: nonEmpty(o.rendererVersion),
  };
}

export interface AplusRenderBundleVersions {
  specVersion: string;
  specSha256: string;
  designVersion: string;
  designSha256: string;
  compatibleSpecVersions: readonly string[];
  rendererVersion: string;
}

/**
 * compatible = 이 FE 렌더러로 그린다 · mismatch = 판이 다르다(그리지 않음 · 대체 없음) · unknown = 판 정보가 없다(그리지 않음).
 * specMatches = 작업에 고정된 규격(specVersion · specSha256)이 FE 고정 사본과 같다 — 같을 때만 slots[position].name_ko 를 모듈 유형명으로 쓴다
 */
/**
 * rendererOnly — 규격 · 디자인은 맞고 렌더러 판만 다르다. BE 12-04 회신: 렌더러 판 불일치만으로 N5 확정을 막지 않는다.
 * 그때 실사용 N5 는 FE 렌더러로 미리보기를 그린다(buildAplusPublicReviewModel allowRendererOnlyMismatch). 다른 화면은 그대로 그리지 않는다
 */
export type AplusCompatibility =
  | { status: 'compatible'; specMatches: true }
  | { status: 'mismatch' | 'unknown'; problems: string[]; specMatches: boolean; rendererOnly?: boolean };

export function checkAplusRenderCompatibility(v: AplusJobVersions, bundle: AplusRenderBundleVersions): AplusCompatibility {
  const absent = (Object.keys(v) as (keyof AplusJobVersions)[]).filter((k) => v[k] === null);
  const specMatches = v.specVersion === bundle.specVersion && v.specSha256 === bundle.specSha256;
  if (absent.length > 0) return { status: 'unknown', problems: absent.map((k) => `${k} 없음`), specMatches };
  const problems: string[] = [];
  if (v.specVersion !== bundle.specVersion || v.specSha256 !== bundle.specSha256) problems.push(`규격 ${v.specVersion} ≠ FE ${bundle.specVersion}(또는 sha256 다름)`);
  else if (!bundle.compatibleSpecVersions.includes(v.specVersion!)) problems.push(`디자인 판이 규격 ${v.specVersion} 과 호환되지 않음`);
  if (v.designVersion !== bundle.designVersion || v.designSha256 !== bundle.designSha256) problems.push(`디자인 ${v.designVersion} ≠ FE ${bundle.designVersion}(또는 sha256 다름)`);
  const nonRenderer = problems.length;
  if (v.rendererVersion !== bundle.rendererVersion) problems.push(`렌더러 ${v.rendererVersion} ≠ FE ${bundle.rendererVersion}`);
  return problems.length === 0 ? { status: 'compatible', specMatches: true } : { status: 'mismatch', problems, specMatches, rendererOnly: nonRenderer === 0 };
}

// ---------------------------------------------------------------- 렌더 입력

/** 미확정 계약이라 FE 가 그리지 않는 템플릿 */
const BLOCKED_TEMPLATES: Record<string, string> = { '5A': '5A 스와치 color 운영 계약 미확정' };

export interface AplusPublicRenderInput {
  module: AplusModuleValue;
  resolve: AplusImageResolver;
  /** 렌더 칸 경로 → textSlotId */
  textSlots: Map<string, AplusPublicId>;
}

/**
 * 공개 모듈 → 렌더러 입력. 그릴 수 없으면 사유를 돌려준다(가짜 값으로 채우지 않는다).
 * 이미지에 url·크기·appliedFit 이 없으면 그 칸을 비운다 — 필수 칸이면 이후 규격 검사가 규격 오류로 막는다.
 */
export function aplusPublicRenderInput(
  m: AplusPublicModule,
  /** acceptLayoutAdjust — 실제 작업 N5(BE 7b009f2 D6 계약 반영). 저장된 셀러 조정은 화면이 내부 렌더와 같은 규칙(applyAplusSellerLayouts)으로 적용한다. 기본 false — 개발 화면 그대로 */
  options: { acceptLayoutAdjust?: boolean } = {},
): { ok: true; value: AplusPublicRenderInput; skippedImages: string[] } | { ok: false; reason: string } {
  const blocked = BLOCKED_TEMPLATES[m.template];
  if (blocked) return { ok: false, reason: blocked };
  const adjusted = options.acceptLayoutAdjust ? [] : m.texts.filter((t) => t.layoutAdjust !== null);
  if (adjusted.length > 0) return { ok: false, reason: `배치 조정(layoutAdjust) 계약 미확정 — ${adjusted.map((t) => aplusFieldPath(t.field, t.itemIndex)).join(', ')}` };
  const texts: AplusAssemblyText[] = m.texts.map((t) => ({ slotId: t.textSlotId, field: t.field, itemIndex: t.itemIndex, text: t.text }));
  const skippedImages: string[] = [];
  const images: AplusAssemblyImage[] = m.images.flatMap((im) => {
    if (!im.url || !im.width || !im.height || !im.appliedFit) {
      skippedImages.push(`${aplusFieldPath(im.field, im.itemIndex)}(${!im.appliedFit ? 'appliedFit 없음' : 'url·크기 없음'})`);
      return [];
    }
    return [{ slotId: im.imageSlotId, field: im.field, itemIndex: im.itemIndex, url: im.url, width: im.width, height: im.height, appliedFit: im.appliedFit, cutoutRequested: im.cutout.requested, cutoutDone: im.cutout.status === 'done' }];
  });
  const assembled = assembleAplusModule({ template: m.template, layout: m.layout, mode: m.mode, mirror: m.mirror }, texts, images);
  if (!assembled.ok) return { ok: false, reason: assembled.detail };
  return { ok: true, value: { module: assembled.value.module, resolve: assembled.value.resolve, textSlots: assembled.value.textSlots }, skippedImages };
}
