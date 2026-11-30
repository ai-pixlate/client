/**
 * AI 7칸 구성 결과(AplusPlan · schema_version "1") → FE 렌더러 내부 모델.
 *
 * - 입력은 AI 내부 형식이다(server pipeline/types.py AplusPlan · AplusSlotPlan · AplusModule). 인계 형식·운영 API가 아니다
 *   (docs/ai/aplus.md 6장 · open-questions #97). 그래서 여기 타입은 FE 내부 모델이며 BE 모듈 ID·슬롯 ID·revision 을 만들지 않는다.
 * - 구성 자리(slot 1~7)와 텍스트 칸(field — headline·body·items[i].title …)은 다른 개념이다.
 * - template·module 이 null 인 구성 자리는 「빈 자리」로 둔다. 가짜 모듈로 채우지 않는다.
 * - 빈 자리와 규격 오류를 구분한다: AI errors · 읽기 실패 · FE 규격 검사 실패는 「규격 오류」이고 그리지 않는다.
 * - 모르는 필드는 버린다(예: 누끼 결과의 subject_bbox 는 이 입력에 없고, 있어도 재단 좌표로 쓰지 않는다).
 *
 * React·브라우저 API 없음(scripts/verify-aplus-renderer.mjs).
 */

import { type AplusSpec, aplusRequirements, allowedAplusModes, getAplusTemplate } from './spec.ts';

export type AplusFit = 'contain' | 'cover';

export interface AplusTextValue {
  text: string;
  originBlockKeys: string[];
}

export interface AplusBBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 이미지 칸 — 원본 섹션에서 자를 자리. cutoutRequested 는 누끼 「요청」일 뿐 성공이 아니다 */
export interface AplusImageValue {
  sectionKey: string;
  bbox: AplusBBox;
  fit: AplusFit;
  cutoutRequested: boolean;
}

export interface AplusItemValue {
  title: AplusTextValue | null;
  body: AplusTextValue | null;
  image: AplusImageValue | null;
  color: string | null;
}

export interface AplusModuleValue {
  template: string;
  layout: string;
  mode: string | null;
  mirror: boolean;
  label: AplusTextValue | null;
  headline: AplusTextValue | null;
  subheadline: AplusTextValue | null;
  body: AplusTextValue | null;
  image: AplusImageValue | null;
  mark: AplusImageValue | null;
  /** 배열 순서를 그대로 둔다 */
  items: AplusItemValue[];
}

/** module = 그릴 수 있는 모듈 · empty = 빈 구성 자리 · spec_error = 규격 오류(그리지 않음) */
export type AplusSlotState = 'module' | 'empty' | 'spec_error';

export interface AplusSlotValue {
  slot: number;
  template: string | null;
  why: string;
  module: AplusModuleValue | null;
  sources: string[];
  dropped: { field: string; blockKeys: string[]; reason: string }[];
  /** AI가 바로잡았거나 사람이 확인할 점 */
  flags: string[];
  /** AI가 낸 템플릿 규칙 위반(있으면 그릴 수 없다) */
  errors: string[];
  /** FE가 읽거나 규격과 대조하다 찾은 문제 */
  issues: string[];
  state: AplusSlotState;
}

export interface AplusPlanValue {
  schemaVersion: string | null;
  status: string | null;
  specVersion: string | null;
  inputFingerprint: string | null;
  error: string | null;
  slots: AplusSlotValue[];
  /** 문서 전체 문제(형식·버전) */
  issues: string[];
}

type Raw = Record<string, unknown>;

const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function readText(v: unknown, where: string, issues: string[]): AplusTextValue | null {
  if (v == null) return null;
  if (!isObj(v) || typeof v.text !== 'string' || v.text.trim() === '') {
    issues.push(`${where}: 글 칸 형식이 아님`);
    return null;
  }
  return { text: v.text, originBlockKeys: strList(v.origin_block_keys) };
}

function readImage(v: unknown, where: string, issues: string[]): AplusImageValue | null {
  if (v == null) return null;
  const bbox = isObj(v) && isObj(v.bbox) ? v.bbox : null;
  const nums = bbox ? (['x', 'y', 'w', 'h'] as const).map((k) => bbox[k]) : [];
  if (!isObj(v) || typeof v.section_key !== 'string' || nums.length !== 4 || nums.some((n) => typeof n !== 'number' || !Number.isFinite(n))) {
    issues.push(`${where}: 이미지 칸 형식이 아님`);
    return null;
  }
  const [x, y, w, h] = nums as number[];
  if (w <= 0 || h <= 0) {
    issues.push(`${where}: 자를 자리의 넓이가 0`);
    return null;
  }
  if (v.fit !== 'contain' && v.fit !== 'cover') {
    issues.push(`${where}: fit 값이 contain·cover 가 아님`);
    return null;
  }
  return { sectionKey: v.section_key, bbox: { x, y, w, h }, fit: v.fit, cutoutRequested: v.cutout === true };
}

function readModule(v: unknown, issues: string[]): AplusModuleValue | null {
  if (!isObj(v) || typeof v.template !== 'string') {
    issues.push('module: 형식이 아님');
    return null;
  }
  if (v.schema_version !== '1') issues.push(`module.schema_version ${JSON.stringify(v.schema_version)} — 이 adapter 는 "1" 만 읽는다`);
  const items = Array.isArray(v.items) ? v.items : [];
  return {
    template: v.template,
    layout: str(v.layout) ?? 'default',
    mode: str(v.mode),
    mirror: v.mirror === true,
    label: readText(v.label, 'label', issues),
    headline: readText(v.headline, 'headline', issues),
    subheadline: readText(v.subheadline, 'subheadline', issues),
    body: readText(v.body, 'body', issues),
    image: readImage(v.image, 'image', issues),
    mark: readImage(v.mark, 'mark', issues),
    items: items.map((it, i) => ({
      title: readText(isObj(it) ? it.title : null, `items[${i}].title`, issues),
      body: readText(isObj(it) ? it.body : null, `items[${i}].body`, issues),
      image: readImage(isObj(it) ? it.image : null, `items[${i}].image`, issues),
      color: isObj(it) ? str(it.color) : null,
    })),
  };
}

const FIELD_PRESENT: Record<string, (m: AplusModuleValue) => boolean> = {
  label: (m) => m.label !== null,
  headline: (m) => m.headline !== null,
  subheadline: (m) => m.subheadline !== null,
  body: (m) => m.body !== null,
  image: (m) => m.image !== null,
  mark: (m) => m.mark !== null,
  items: (m) => m.items.length > 0,
};

function itemHas(it: AplusItemValue, field: string): boolean {
  // 「color|image」 = 둘 중 하나(server spec.py 와 같은 표기)
  return field.split('|').some((f) => (it as unknown as Record<string, unknown>)[f] != null);
}

/** 모듈을 규격(템플릿 소속 · 배치 변형 · 모드 · 필수 칸 · 항목 수)과 대조한다. 문제 목록이 비면 규격에 맞다 */
export function checkAplusModuleAgainstSpec(spec: AplusSpec, slot: number, m: AplusModuleValue): string[] {
  const t = getAplusTemplate(spec, m.template);
  if (!t) return [`template ${m.template}: 규격에 없는 템플릿`];
  const out: string[] = [];
  if (t.slot !== slot) out.push(`template ${m.template}: 구성 자리 ${slot} 의 템플릿이 아님(규격 slot ${t.slot})`);
  if (!t.layouts.includes(m.layout)) out.push(`layout ${m.layout}: ${m.template} 허용값(${t.layouts.join('·')}) 밖`);
  if (!allowedAplusModes(t).includes(m.mode)) out.push(`mode ${m.mode}: ${m.template} 허용값 밖`);
  const req = aplusRequirements(t, m.layout, m.mode);
  if (req.forbiddenLayouts.includes(m.layout)) out.push(`layout ${m.layout}: mode ${m.mode} 에서 쓸 수 없음`);
  for (const f of req.required) if (!FIELD_PRESENT[f]?.(m)) out.push(`${f}: 필수 칸 비어 있음`);
  if (req.items) {
    const n = m.items.length;
    if (n < req.items.min || n > req.items.max) out.push(`items: ${n}개 — 허용 ${req.items.min}~${req.items.max}개`);
    m.items.forEach((it, i) => {
      for (const f of req.items!.required) if (!itemHas(it, f)) out.push(`items[${i}].${f}: 필수 칸 비어 있음`);
    });
  } else if (m.items.length > 0) {
    out.push(`items: 이 변형에서는 항목을 쓰지 않음(${m.items.length}개 있음)`);
  }
  return out;
}

/** AI 7칸 구성 JSON(unknown) → 내부 모델. 던지지 않고 문제를 issues 로 모은다 */
export function adaptAplusPlan(raw: unknown, spec: AplusSpec): AplusPlanValue {
  const issues: string[] = [];
  if (!isObj(raw)) return { schemaVersion: null, status: null, specVersion: null, inputFingerprint: null, error: null, slots: [], issues: ['문서 형식이 아님'] };
  const checked = isObj(raw.checked) ? raw.checked : {};
  const specVersion = str(checked.spec_version);
  if (raw.schema_version !== '1') issues.push(`schema_version ${JSON.stringify(raw.schema_version)} — 이 adapter 는 "1" 만 읽는다`);
  if (specVersion !== spec.version) issues.push(`checked.spec_version ${specVersion} ≠ FE 고정 규격 ${spec.version}`);
  if (raw.status !== 'ok') issues.push(`status ${JSON.stringify(raw.status)} — ok 가 아니면 구성 결과를 믿을 수 없음`);

  const slots: AplusSlotValue[] = (Array.isArray(raw.slots) ? raw.slots : []).map((s, i) => {
    const slotIssues: string[] = [];
    const o = isObj(s) ? s : {};
    const slot = typeof o.slot === 'number' ? o.slot : i + 1;
    const template = str(o.template);
    const moduleValue = o.module == null ? null : readModule(o.module, slotIssues);
    if ((template === null) !== (o.module == null)) slotIssues.push('template 과 module 이 함께 있거나 함께 없어야 함');
    if (moduleValue && template !== null && moduleValue.template !== template) slotIssues.push(`module.template ${moduleValue.template} ≠ template ${template}`);
    if (moduleValue) slotIssues.push(...checkAplusModuleAgainstSpec(spec, slot, moduleValue));
    const errors = strList(o.errors);
    const isEmpty = template === null && o.module == null;
    const state: AplusSlotState = isEmpty && slotIssues.length === 0 && errors.length === 0 ? 'empty' : moduleValue && slotIssues.length === 0 && errors.length === 0 ? 'module' : 'spec_error';
    return {
      slot,
      template,
      why: str(o.why) ?? '',
      module: moduleValue,
      sources: strList(o.sources),
      dropped: (Array.isArray(o.dropped) ? o.dropped : []).filter(isObj).map((d) => ({ field: str(d.field) ?? '', blockKeys: strList(d.block_keys), reason: str(d.reason) ?? '' })),
      flags: strList(o.flags),
      errors,
      issues: slotIssues,
      state,
    };
  });

  return {
    schemaVersion: str(raw.schema_version),
    status: str(raw.status),
    specVersion,
    inputFingerprint: str(checked.input_fingerprint),
    error: str(raw.error),
    slots,
    issues,
  };
}
