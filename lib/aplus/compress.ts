/**
 * A+ 2차 번역 압축 결과(AplusCompressResult · schema_version "1") 비교 — 개발 화면용.
 *
 * - 렌더 입력은 compress 문서의 `slots` 다(plan 과 같은 AplusSlotPlan 형식 — adaptAplusPlan 으로 읽는다).
 * - `fields` 는 압축 과정의 기록·검증 용도로만 쓴다. answer_text 를 렌더 데이터에 덮어쓰지 않는다.
 *   outcome=kept 인 칸은 slots 에 남아 있는 기존 문구 그대로다.
 * - origin_block_keys 를 그대로 둔다. 운영 API 계약이 아니다(AI 내부 형식).
 * - 압축 전(plan.slots)과 압축 후(compress.slots)를 같은 렌더러·규격·배율·placeholder 로 그려 비교한다.
 *
 * React·브라우저 API 없음(scripts/verify-aplus-renderer.mjs).
 */

import { aplusModuleTextFields } from './review.ts';
import type { AplusPlanValue } from './plan-adapter.ts';

export interface AplusCompressField {
  slot: number;
  /** 텍스트 칸(headline · items[1].title …) */
  fieldPath: string;
  originBlockKeys: string[];
  primaryText: string;
  primaryChars: number | null;
  /** 템플릿 한도(권장) */
  maxChars: number | null;
  /** 압축 허용 글자 수(권장 × over_ratio) */
  allowedChars: number | null;
  guideMaxChars: number | null;
  outcome: 'compressed' | 'kept' | string;
  reason: string | null;
  /** 기록용 — 렌더에 쓰지 않는다 */
  answerText: string | null;
  answerChars: number | null;
}

export interface AplusCompressRecord {
  status: string | null;
  specVersion: string | null;
  overRatio: number | null;
  fields: AplusCompressField[];
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** compress 문서의 `fields`(압축 기록) 읽기 */
export function parseAplusCompressRecord(raw: unknown): AplusCompressRecord {
  if (!isObj(raw)) return { status: null, specVersion: null, overRatio: null, fields: [] };
  const checked = isObj(raw.checked) ? raw.checked : {};
  const fields = (Array.isArray(raw.fields) ? raw.fields : []).filter(isObj).map((f) => ({
    slot: num(f.slot) ?? 0,
    fieldPath: str(f.field) ?? '',
    originBlockKeys: Array.isArray(f.origin_block_keys) ? f.origin_block_keys.filter((k): k is string => typeof k === 'string') : [],
    primaryText: str(f.primary_text) ?? '',
    primaryChars: num(f.primary_chars),
    maxChars: num(f.max_chars),
    allowedChars: num(f.allowed_chars),
    guideMaxChars: num(f.guide_max_chars),
    outcome: str(f.outcome) ?? '',
    reason: str(f.reason),
    answerText: str(f.answer_text),
    answerChars: num(f.answer_chars),
  }));
  return { status: str(raw.status), specVersion: str(checked.spec_version), overRatio: num(checked.over_ratio), fields };
}

export interface AplusTextChange {
  fieldPath: string;
  before: string;
  after: string;
  changed: boolean;
  /** 압축 대상이면 그 기록(아니면 null) */
  record: AplusCompressField | null;
}

export interface AplusModuleComparison {
  slot: number;
  template: string | null;
  texts: AplusTextChange[];
  changedCount: number;
}

export interface AplusCompressComparison {
  modules: AplusModuleComparison[];
  /** 압축 전후 문서가 텍스트 외에 다르거나 기록과 slots 가 맞지 않는 점 — 있으면 비교를 그대로 믿지 않는다 */
  issues: string[];
}

function stripTexts(plan: AplusPlanValue): string {
  return JSON.stringify(
    plan.slots.map((s) => ({
      slot: s.slot,
      template: s.template,
      state: s.state,
      module: s.module && {
        ...s.module,
        label: s.module.label && { ...s.module.label, text: '' },
        headline: s.module.headline && { ...s.module.headline, text: '' },
        subheadline: s.module.subheadline && { ...s.module.subheadline, text: '' },
        body: s.module.body && { ...s.module.body, text: '' },
        items: s.module.items.map((it) => ({ ...it, title: it.title && { ...it.title, text: '' }, body: it.body && { ...it.body, text: '' } })),
      },
    })),
  );
}

/** 압축 전(plan) · 압축 후(compress.slots) 비교. 렌더는 양쪽 slots 를 그대로 쓰고, 기록(fields)은 대조에만 쓴다 */
export function compareAplusCompress(before: AplusPlanValue, after: AplusPlanValue, record: AplusCompressRecord): AplusCompressComparison {
  const issues: string[] = [];
  if (stripTexts(before) !== stripTexts(after)) issues.push('압축 전후 문서의 모듈 구성·이미지·배치·출처 블록 등 텍스트 외 값이 다름');
  const recordOf = (slot: number, fieldPath: string) => record.fields.find((f) => f.slot === slot && f.fieldPath === fieldPath) ?? null;
  const modules = before.slots.map((bs) => {
    const as = after.slots.find((s) => s.slot === bs.slot);
    const bt = bs.module ? aplusModuleTextFields(bs.module) : [];
    const at = as?.module ? aplusModuleTextFields(as.module) : [];
    const texts = bt.map(({ fieldPath, value }) => {
      const a = at.find((x) => x.fieldPath === fieldPath)?.value;
      return { fieldPath, before: value.text, after: a?.text ?? '', changed: value.text !== (a?.text ?? ''), record: recordOf(bs.slot, fieldPath) };
    });
    return { slot: bs.slot, template: bs.template, texts, changedCount: texts.filter((t) => t.changed).length };
  });
  // 기록과 slots 대조 — answer_text 로 덮어쓰지 않고 맞는지만 본다
  for (const f of record.fields) {
    const t = modules.find((m) => m.slot === f.slot)?.texts.find((x) => x.fieldPath === f.fieldPath);
    if (!t) {
      issues.push(`기록 slot ${f.slot} ${f.fieldPath}: 압축 전 문서에 없는 칸`);
      continue;
    }
    if (t.before !== f.primaryText) issues.push(`기록 slot ${f.slot} ${f.fieldPath}: primary_text 가 압축 전 문구와 다름`);
    if (f.outcome === 'compressed' && t.after !== f.answerText) issues.push(`기록 slot ${f.slot} ${f.fieldPath}: compressed 인데 slots 문구가 answer_text 와 다름`);
    if (f.outcome === 'kept' && t.after !== t.before) issues.push(`기록 slot ${f.slot} ${f.fieldPath}: kept 인데 slots 문구가 바뀜`);
  }
  for (const m of modules) for (const t of m.texts) if (t.changed && !t.record) issues.push(`slot ${m.slot} ${t.fieldPath}: 기록 없이 문구가 바뀜`);
  return { modules, issues };
}
