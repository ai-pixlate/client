/**
 * A+ 규격 데이터(spec.json) 읽기 — FE 렌더러가 쓰는 부분만 타입으로 둔다.
 *
 * 정본은 AI 담당이 관리하는 server `pipeline/data/aplus/spec.json`(개발용 v1 — 운영 계약 아님)이고,
 * FE는 버전을 고정한 사본(spec/aplus-spec-2026-11-24.3.json · 출처·해시는 spec-source.ts)을 읽기만 한다. 값을 바꾸지 않는다.
 * 한도 선택 규칙은 server `pipeline/aplus/spec.py`(char_limit · guide_limit · requirements)와 같게 둔다.
 *
 * React·브라우저 API·JSON import 없음 — 규격 객체를 인자로 받는다(scripts/verify-aplus-renderer.mjs가 Node에서 검증).
 */

export interface AplusSpecRegion {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'zone' | 'image' | 'text' | 'extra' | 'note' | string;
  note: string;
}

export interface AplusSpecCharLimit {
  field: string;
  max_chars: number;
  when?: { items?: number; layout?: string; mode?: string | null };
  guide_field: string | null;
  confirmed_at: string;
}

export interface AplusSpecItemsRule {
  min: number;
  max: number;
  required: string[];
  fields: string[];
}

export interface AplusSpecVariant {
  when: { layout?: string; mode?: string | null };
  items?: 'forbidden' | { min: number; max: number; required: string[] };
  required?: string[];
  forbidden_layouts?: string[];
}

export interface AplusSpecTemplate {
  slot: number;
  frame: string;
  one_sided: boolean;
  required: string[];
  optional: string[];
  items: AplusSpecItemsRule | null;
  layouts: string[];
  variants: AplusSpecVariant[];
  label_source: string | null;
  default_label: string | null;
  char_limits: AplusSpecCharLimit[];
  regions: AplusSpecRegion[];
}

export interface AplusSpecGuideRow {
  field_id: string;
  char_limit: number | null;
}

export interface AplusSpec {
  version: string;
  status: string;
  canvas: { width: number; height: number };
  slots: Record<string, { name_ko: string; templates: string[] }>;
  module_spec: AplusSpecGuideRow[];
  templates: Record<string, AplusSpecTemplate>;
}

/** 이 FE 렌더러가 기대하는 규격 버전. 다른 버전을 넣으면 렌더하지 않고 알린다 */
export const APLUS_SPEC_VERSION = 'aplus-spec@2026-11-24.3';

export function getAplusTemplate(spec: AplusSpec, templateId: string): AplusSpecTemplate | null {
  return Object.prototype.hasOwnProperty.call(spec.templates, templateId) ? spec.templates[templateId] : null;
}

/** 템플릿의 구역 하나(규격 원본 좌표 · 970×300). 이름이 없으면 null — 치수를 지어내지 않는다 */
export function getAplusRegion(template: AplusSpecTemplate, name: string): AplusSpecRegion | null {
  return template.regions.find((r) => r.name === name) ?? null;
}

/** 규격이 허용하는 mode 값 — variants.when.mode 로만 생긴다(없으면 null 만 허용) */
export function allowedAplusModes(template: AplusSpecTemplate): (string | null)[] {
  const modes = template.variants.map((v) => v.when.mode).filter((m): m is string => typeof m === 'string');
  return [null, ...new Set(modes)];
}

interface MatchInput {
  items: number;
  layout: string;
  mode: string | null;
}

function matches(when: Record<string, unknown>, actual: MatchInput): boolean {
  return Object.entries(when).every(([k, v]) => (actual as unknown as Record<string, unknown>)[k] === v);
}

export interface AplusRequirements {
  required: string[];
  items: { min: number; max: number; required: string[]; fields: string[] } | null;
  forbiddenLayouts: string[];
}

/** 배치 변형 · 모드에 따른 필수 칸과 항목 규칙(server spec.py requirements 와 같은 규칙) */
export function aplusRequirements(template: AplusSpecTemplate, layout: string, mode: string | null): AplusRequirements {
  let required = [...template.required];
  let items: AplusRequirements['items'] = template.items ? { ...template.items } : null;
  const forbiddenLayouts: string[] = [];
  for (const v of template.variants) {
    if (!matches(v.when, { items: -1, layout, mode })) continue;
    if (v.required) required = [...v.required];
    if (v.items === 'forbidden') items = null;
    else if (v.items && items) items = { min: v.items.min, max: v.items.max, required: [...v.items.required], fields: items.fields };
    if (v.forbidden_layouts) forbiddenLayouts.push(...v.forbidden_layouts);
  }
  return { required, items, forbiddenLayouts };
}

export interface AplusCharLimits {
  /** 템플릿 한도 — 권장 길이(2차 번역 목표). 자료에 값이 없으면 null(한도 없음이 아니라 미정) */
  template: number | null;
  /** 가이드 상한 — 넘으면 안 되는 바깥 한계. 대응 필드가 없으면 null */
  guide: number | null;
}

/**
 * 칸 하나의 두 한도. field 는 규격 표기(`headline` · `body` · `items.title` · `items.body` …).
 * 템플릿 한도는 조건(when)이 맞는 행 중 조건이 가장 많은 행을 쓴다(server spec.py char_limit).
 */
export function resolveAplusCharLimits(
  spec: AplusSpec,
  template: AplusSpecTemplate,
  field: string,
  ctx: MatchInput,
): AplusCharLimits {
  let best: { n: number; max: number } | null = null;
  const guideIds = new Set<string>();
  for (const r of template.char_limits) {
    if (r.field !== field) continue;
    if (r.guide_field) guideIds.add(r.guide_field);
    const when = r.when ?? {};
    if (!matches(when, ctx)) continue;
    const n = Object.keys(when).length;
    if (!best || n > best.n) best = { n, max: r.max_chars };
  }
  const guideId = guideIds.values().next().value;
  const guide = guideId ? (spec.module_spec.find((g) => g.field_id === guideId)?.char_limit ?? null) : null;
  return { template: best?.max ?? null, guide };
}

/** 한도 비교용 글자 수 — 공백 포함 Unicode 코드 포인트 수(server content.py count_chars = Python len) */
export function countAplusChars(text: string): number {
  return [...text].length;
}
