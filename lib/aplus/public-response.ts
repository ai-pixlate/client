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
 * - render(A11 — BE #201 회신): { inputFingerprint, attempt{status, inputFingerprint}, result{inputFingerprint, overflow}, isCurrent }.
 *   result 는 그 지문으로 잰 마지막 결과다 — result.inputFingerprint 가 지금 inputFingerprint 와 같을 때만 지금 입력의 결과로 본다
 *   (resultMatchesInput). attempt.status 가 pending · running 이면 재조회한다(aplusRenderPolling). 이 값들만으로 확정을 막지 않는다.
 * - 이미지(A11): { imageSlotId, fieldPath, url, width, height, aiFit, cutout(none|done|failed) }. 칸 자리는 fieldPath 로 정한다.
 *   width · height 는 파일 자체의 픽셀 크기다(템플릿 슬롯 크기가 아니다). 맞춤은 서버가 appliedFit 을 주면 그 값, 없으면 aiFit 을
 *   렌더러의 기존 규칙(누끼 성공 PNG 는 contain — resolveAplusImageFit)으로 쓴다. 이미지 칸이 아니거나 이 모듈에 없는 항목의 이미지는
 *   그리지 않는 칸으로 무시한다(skippedImages 에 남긴다). 제외 모듈의 이미지도 그대로 읽어 둔다(복원 때 다시 받지 않는다).
 * - 5A 항목(A11 제안 — BE #201 회신): module.items = [{ itemIndex(0부터 · AI 항목 순서), color(#RRGGBB | null) }].
 *   공개 조회 · 내부 측정 · 내부 렌더가 같은 목록을 쓴다. 5A 인데 items 가 없으면(서버 최종 필드 전) 그리지 않는다.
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

/** A11 cutout — none = 누끼 요청 없음 · done = 누끼 PNG · failed = 누끼 실패(원본 크롭) */
export const APLUS_CUTOUT_STATUSES = ['none', 'done', 'failed'] as const;
export type AplusCutoutStatus = (typeof APLUS_CUTOUT_STATUSES)[number];

/** 서버 render.attempt.status 중 재조회할 값(그 밖의 값은 끝난 시도로 본다 — 진행률 · 완료를 지어내지 않는다) */
export const APLUS_RENDER_POLLING_STATUSES = ['pending', 'running'] as const;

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
  /** 렌더 칸 이름 · 항목 번호 — fieldPath 에서 읽는다. 이미지 칸 경로가 아니면 null(그리지 않는 칸) */
  field: string | null;
  itemIndex: number | null;
  fieldPath: string | null;
  url: string | null;
  sha256: string | null;
  /** 파일 자체의 픽셀 크기(템플릿 슬롯 크기가 아니다) */
  width: number | null;
  height: number | null;
  /** AI 제안 맞춤 — appliedFit 이 없으면 렌더러가 이 값으로 정한다(누끼 성공은 contain) */
  aiFit: AplusFit | null;
  /** 서버가 정한 맞춤(이전 제안 필드 — A11 목록에는 없다). 있으면 그대로 쓴다 */
  appliedFit: AplusFit | null;
  /** 알려진 3종 밖이거나 없으면 null */
  cutout: AplusCutoutStatus | null;
}

/** 5A 항목 — itemIndex(0부터) · color(#RRGGBB 또는 null) */
export interface AplusPublicItem {
  itemIndex: number;
  color: string | null;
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

export interface AplusPublicRenderAttempt {
  /** 서버 문자열 그대로(pending · running 이면 재조회) */
  status: string | null;
  inputFingerprint: string | null;
}

export interface AplusPublicRender {
  inputFingerprint: string | null;
  hasAttempt: boolean;
  attempt: AplusPublicRenderAttempt | null;
  result: AplusPublicRenderResult | null;
  /** result 가 지금 입력(inputFingerprint)으로 잰 결과인가 — 지문이 둘 다 있고 같을 때만 true */
  resultMatchesInput: boolean;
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
  /** 5A 항목 목록. 응답에 없으면 null(빈 배열과 다르다) */
  items: AplusPublicItem[] | null;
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

const IMAGE_PATH = /^(?:(image|mark)|items\[(\d+)\]\.image)$/;
const COLOR = /^#[0-9A-Fa-f]{6}$/;

function readImage(v: unknown, i: number, issues: string[]): AplusPublicImage | null {
  const where = `images[${i}]`;
  if (!isObj(v) || !isId(v.imageSlotId)) {
    issues.push(`${where}: imageSlotId 없음 — 읽지 않음`);
    return null;
  }
  // 칸 자리는 fieldPath 로 정한다(A11). 이미지 칸 경로가 아니면 읽어 두되 그리지 않는다
  const fieldPath = nonEmpty(v.fieldPath);
  const m = fieldPath ? IMAGE_PATH.exec(fieldPath) : null;
  if (!m) issues.push(`${where}: fieldPath ${JSON.stringify(v.fieldPath)} 는 이미지 칸이 아님 — 그리지 않음`);
  const cutout = oneOf(APLUS_CUTOUT_STATUSES, v.cutout);
  if (v.cutout != null && !cutout) issues.push(`${where}.cutout ${JSON.stringify(v.cutout)} — 알려진 3종 밖`);
  const pos = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : null);
  return {
    imageSlotId: v.imageSlotId,
    field: m ? (m[1] ?? 'image') : null,
    itemIndex: m && !m[1] ? Number(m[2]) : null,
    fieldPath,
    url: nonEmpty(v.url),
    sha256: nonEmpty(v.sha256),
    width: pos(v.width),
    height: pos(v.height),
    aiFit: fit(v.aiFit),
    appliedFit: fit(v.appliedFit),
    cutout,
  };
}

/** module.items(5A) — 응답에 없으면 null. 형식이 틀린 항목은 버리지 않고 모듈 문제로 알린다(그리지 않는다) */
function readItems(v: unknown, issues: string[]): AplusPublicItem[] | null {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v)) {
    issues.push('items 가 배열이 아님');
    return [];
  }
  const out: AplusPublicItem[] = [];
  v.forEach((it, i) => {
    const itemIndex = isObj(it) ? index(it.itemIndex) : undefined;
    if (!isObj(it) || typeof itemIndex !== 'number') {
      issues.push(`items[${i}].itemIndex 형식이 아님`);
      return;
    }
    if (!(it.color === null || (typeof it.color === 'string' && COLOR.test(it.color)))) {
      issues.push(`items[${i}].color ${JSON.stringify(it.color)} — #RRGGBB 또는 null 이 아님`);
      return;
    }
    out.push({ itemIndex, color: it.color as string | null });
  });
  return out;
}

function readRender(v: unknown, where: string, issues: string[]): AplusPublicRender | null {
  if (v == null) return null;
  if (!isObj(v)) {
    issues.push(`${where}.render 형식이 아님`);
    return null;
  }
  let attempt: AplusPublicRenderAttempt | null = null;
  if (isObj(v.attempt)) attempt = { status: nonEmpty(v.attempt.status), inputFingerprint: nonEmpty(v.attempt.inputFingerprint) };
  else if (v.attempt != null) issues.push(`${where}.render.attempt 형식이 아님`);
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
  const inputFingerprint = nonEmpty(v.inputFingerprint);
  return {
    inputFingerprint,
    hasAttempt: attempt !== null,
    attempt,
    result,
    resultMatchesInput: inputFingerprint !== null && result?.inputFingerprint === inputFingerprint,
    isCurrent: typeof v.isCurrent === 'boolean' ? v.isCurrent : null,
  };
}

/** 지금 결과 판에 서버 측정이 진행 중(pending · running)인 모듈이 있는가 — 있으면 2초 간격으로 다시 받는다 */
export function aplusRenderPolling(result: AplusPublicResult | null): boolean {
  return !!result?.modules.some((m) => (APLUS_RENDER_POLLING_STATUSES as readonly string[]).includes(m.render?.attempt?.status ?? ''));
}

/**
 * 칸 규칙 검사(Q-S-1) — 확정을 막는 것은 「진행 중」(in_progress)뿐이다(FE 버튼 기준 · 원본 규격 N5 와 같다).
 * - failed(검사 최종 실패)는 막지 않는다. check null(칸 검사 미연결)은 통과도 차단도 아니다.
 * - missing · outdated(현재 문구 결과 미등록)는 버튼을 막지 않는다 — 확정 요청이 서버의 등록 경로이고, 서버가 409 check_not_settled 로
 *   막는다. FE 는 그 응답에 결과 판을 다시 받아 in_progress 를 보고 막는다(버튼을 먼저 막으면 등록 요청이 나가지 않는다).
 * - 현재 문구와의 일치는 서버가 state 로 판단한다(inputKey 는 불투명 — FE 가 문구로 키를 만들지 않는다). settled · failed 인데 inputKey 가
 *   없으면 어느 입력의 결과인지 알 수 없어 현재 결과로 보지 않는다(aplusCheckCurrent).
 */
export function aplusCheckBlocksConfirm(check: AplusPublicCheck | null | undefined): boolean {
  return check?.state === 'in_progress';
}

/** 현재 문구의 검사 결과인가 — settled · failed 이고 inputKey 가 있을 때만 */
export function aplusCheckCurrent(check: AplusPublicCheck | null | undefined): boolean {
  return (check?.state === 'settled' || check?.state === 'failed') && check.inputKey !== null;
}

/** 포함 모듈의 칸 검사가 진행 중이면 재조회한다(끝나면 멈춘다 — 원본 규격 N5 의 2초 추적과 같다) */
export function aplusCheckPolling(result: AplusPublicResult | null): boolean {
  return !!result?.modules.some((m) => m.bucket === 'include' && m.texts.some((t) => aplusCheckBlocksConfirm(t.check)));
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
    items: readItems(v.items, own),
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
  // 5A 는 항목 색 목록(items)이 있어야 그린다 — 서버 최종 필드 전에는 그리지 않는다(빈 색으로 그리지 않음)
  if (m.template === '5A' && m.items === null) return { ok: false, reason: '5A 항목 색(items) 미전달 — 서버 최종 필드 대기' };
  const itemIssues = m.issues.filter((x) => x.startsWith('items'));
  if (itemIssues.length > 0) return { ok: false, reason: `항목 목록 형식 — ${itemIssues.join(' / ')}` };
  const adjusted = options.acceptLayoutAdjust ? [] : m.texts.filter((t) => t.layoutAdjust !== null);
  if (adjusted.length > 0) return { ok: false, reason: `배치 조정(layoutAdjust) 계약 미확정 — ${adjusted.map((t) => aplusFieldPath(t.field, t.itemIndex)).join(', ')}` };
  const texts: AplusAssemblyText[] = m.texts.map((t) => ({ slotId: t.textSlotId, field: t.field, itemIndex: t.itemIndex, text: t.text }));
  const skippedImages: string[] = [];
  // 항목 자리는 글 칸 · 항목 목록이 정한다 — 그 밖 항목의 이미지는 이 모듈이 그리지 않는 칸이다(새 항목을 만들지 않는다)
  const declaredItems = new Set([...m.texts.flatMap((t) => (t.itemIndex === null ? [] : [t.itemIndex])), ...(m.items ?? []).map((it) => it.itemIndex)]);
  const images: AplusAssemblyImage[] = m.images.flatMap((im) => {
    const where = im.fieldPath ?? String(im.imageSlotId);
    if (im.field === null) {
      skippedImages.push(`${where}(이미지 칸 아님)`);
      return [];
    }
    if (im.itemIndex !== null && !declaredItems.has(im.itemIndex)) {
      skippedImages.push(`${where}(이 모듈에 없는 항목)`);
      return [];
    }
    const fitValue = im.appliedFit ?? im.aiFit;
    if (!im.url || !im.width || !im.height || !fitValue) {
      skippedImages.push(`${where}(${!fitValue ? '맞춤 없음' : 'url·크기 없음'})`);
      return [];
    }
    return [
      {
        slotId: im.imageSlotId,
        field: im.field,
        itemIndex: im.itemIndex,
        url: im.url,
        width: im.width,
        height: im.height,
        ...(im.appliedFit ? { appliedFit: im.appliedFit } : { aiFit: fitValue }),
        cutoutRequested: im.cutout === 'done' || im.cutout === 'failed',
        cutoutDone: im.cutout === 'done',
      },
    ];
  });
  const assembled = assembleAplusModule({ template: m.template, layout: m.layout, mode: m.mode, mirror: m.mirror }, texts, images, m.items ?? []);
  if (!assembled.ok) return { ok: false, reason: assembled.detail };
  return { ok: true, value: { module: assembled.value.module, resolve: assembled.value.resolve, textSlots: assembled.value.textSlots }, skippedImages };
}
