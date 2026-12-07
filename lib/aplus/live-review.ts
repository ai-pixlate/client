/**
 * 실제 A+ 작업 N5(app/jobs/[jobId]/_components/aplus/aplus-live-review.tsx) — 화면 판단 규칙. React · 경로 별칭 없음(scripts/verify-aplus-live.mjs).
 *
 * - 캐시는 서버 응답(JSON) 그대로다. 슬롯 · 모듈 PATCH 성공 응답은 같은 id 항목만 바꿔 끼운다(다른 모듈 · 순서 · omittedPositions 는 그대로).
 * - 셀러 제외는 bucket 이다. state(ok · error)로 제외를 표현하지 않고, error 모듈을 자동으로 빼지 않는다.
 * - 확정 정책 = 원본 규격 N5 와 같다(PRD F-CFM-09 · PM 12-02 — A+ 별도 확정 정책 없음):
 *   막는 것 — 저장 중 · 포함 모듈 0개 · 포함 모듈의 빈 필수 칸(서버 저장값 기준 + 서버가 확정에서 알린 칸) · 슬롯 행 자체가 없는 필수 칸 · 판정 중 · 이미지 경계 이탈 ·
 *   포함 모듈을 그리지 못함 · 확정 기준 미리보기 측정 전.
 *   「판정 중」은 칸 규칙 검사(check.state=in_progress — 원본 규격 check_not_settled 와 같은 계약)다. 서버 A+ 측정 · 자동 조판 상태가 아니다.
 *   「그리지 못함」 · 「측정 전」은 FE 미리보기 상태다 — 서버 render(null · isCurrent) · 서버 측정 실패 · 최신 판정값 없음 · 자동 조판 호출 실패는
 *   쓰지 않는다(BE 12-04 회신: 이것들만으로 확정을 막지 않는다). 렌더러 판만 다르면 FE 렌더러로 그린다(public-review allowRendererOnlyMismatch).
 *   판 정보 없음(작업 판 고정 누락) · 규격/디자인 판 불일치는 FE 가 그릴 판을 모르므로 그리지 않는다(서버도 판 고정 누락은 409 INVALID_STATE).
 *   막지 않고 확인창 항목으로 — [확인]으로 저장하지 않은 번역문(서버에 저장된 이전 문장으로 들어간다) · 글끼리 겹침.
 *   배치(layoutAdjust) 초안은 [저장하러 가기]가 먼저 저장한다(원본 규격과 같다). 넘침 자체는 셀러에게 보이지 않는다.
 * - 확정 판단(경계 · 겹침 · 필수 칸)은 실제 확정에 쓰일 값 = 서버 저장 문구 + 저장(예정) 배치로 한다. 미저장 문구 초안으로 판단하지 않는다.
 * - 칸 하나에 경계 이탈과 겹침이 함께 있으면 경계 이탈만 보인다.
 */

import type { AplusBox, AplusRenderModel } from './layout.ts';
import { type AplusSlotLayout, type AplusSlotLayoutPatch, NO_SELLER_LAYOUT, checkAplusSlotBox } from './slot-save.ts';
import { type N5ReviewIssue, N5_OVERLAP_ISSUE_MESSAGE, N5_UNSAVED_TRANSLATION_ISSUE_MESSAGE } from '../n5/review-issues.ts';

export type AplusLiveBlockReason = 'saving' | 'all-excluded' | 'required-empty' | 'required-missing' | 'judging' | 'image-boundary' | 'not-drawn' | 'measuring';

export interface AplusLiveBlockInput {
  includedCount: number;
  /** 서버 저장값 기준 빈 필수 칸 수(미저장 초안이 채웠어도 센다) */
  requiredEmptyCount: number;
  /** 포함 모듈 중 규격상 필수 글 칸의 슬롯 행 자체가 없는 칸 수(입력할 칸이 없어 제외만 가능) */
  requiredMissingCount?: number;
  judgingCount: number;
  /** 확정 기준 미리보기의 경계 이탈 칸 수 */
  boundaryCount: number;
  undrawnIncludedCount: number;
  /** 확정 기준 미리보기를 아직 재지 못한 포함 모듈 수 */
  unmeasuredIncludedCount: number;
  /** 저장 중 · 저장 여부 확인 중 · 확정 요청 중 */
  saving: boolean;
}

/** 확정을 막는 이유(표시 순서). 비어 있으면 확인창(있으면) 뒤 확정할 수 있다. 미저장 초안 · 겹침은 여기에 없다 */
export function aplusLiveConfirmBlocks(i: AplusLiveBlockInput): AplusLiveBlockReason[] {
  const out: AplusLiveBlockReason[] = [];
  if (i.saving) out.push('saving');
  if (i.includedCount === 0) out.push('all-excluded');
  if (i.requiredEmptyCount > 0) out.push('required-empty');
  if ((i.requiredMissingCount ?? 0) > 0) out.push('required-missing');
  if (i.judgingCount > 0) out.push('judging');
  if (i.boundaryCount > 0) out.push('image-boundary');
  if (i.undrawnIncludedCount > 0) out.push('not-drawn');
  if (i.unmeasuredIncludedCount > 0 && i.undrawnIncludedCount === 0) out.push('measuring');
  return out;
}

export const APLUS_LIVE_BLOCK_MESSAGES: Record<AplusLiveBlockReason, string> = {
  saving: '저장하고 있습니다. 끝나면 다시 눌러 주세요.',
  'all-excluded': '모든 모듈이 제외되어 저장할 수 없습니다. 모듈을 하나 이상 되돌려 주세요.',
  'required-empty': '비어 있는 필수 칸을 채우거나 그 모듈을 제외해 주세요.',
  'required-missing': '필수 칸이 없는 모듈이 있습니다. 그 모듈을 제외해 주세요.',
  judging: '판정 중인 칸이 있습니다. 판정이 끝나면 저장할 수 있습니다.',
  'image-boundary': '이미지 밖으로 잘리는 글자가 있습니다. 번역문이나 위치를 고쳐 주세요.',
  'not-drawn': '그리지 못한 모듈이 있어 저장할 수 없습니다.',
  measuring: '미리보기를 확인하고 있습니다. 잠시 뒤 다시 눌러 주세요.',
};

/**
 * 확정 409 INVALID_STATE · details.reason = aplus_required_slots_empty(BE 12-04 회신 A7) → details.textSlotIds(정수만 · 형식이 다르면 빈 목록).
 * 다른 오류 · 다른 INVALID_STATE 사유면 null — 다른 INVALID_STATE 를 빈 필수 칸으로 단정하지 않는다.
 */
export function readAplusRequiredSlotsEmpty(error: { code: string; details: Record<string, unknown> | null } | null): number[] | null {
  if (error?.code !== 'INVALID_STATE' || error.details?.reason !== 'aplus_required_slots_empty') return null;
  const ids = error.details.textSlotIds;
  return Array.isArray(ids) ? ids.filter((v): v is number => typeof v === 'number' && Number.isInteger(v)) : [];
}

/**
 * 서버가 확정에서 빈 필수 칸으로 알린 슬롯(textSlotId → 그때 revision) 중 아직 유효한 것. 그 뒤 슬롯을 저장해 revision 이 바뀌었거나
 * 모듈을 제외했으면 빠진다(서버가 다시 판단한다). FE 가 이미 빈 칸으로 센 칸은 빼서 두 번 세지 않는다.
 */
export function aplusServerRequiredEmpty<F extends { key: string; server?: { textSlotId: unknown; revision: number | null } | undefined }>(
  modules: readonly { slot: number; moduleNumber: number; fields: readonly (F & { number: number })[] }[],
  flagged: ReadonlyMap<number, number | null>,
  excludedSlots: ReadonlySet<number>,
  alreadyCounted: ReadonlySet<string>,
): { key: string; slot: number; moduleNumber: number; number: number; source: 'saved' }[] {
  if (flagged.size === 0) return [];
  return modules
    .filter((m) => !excludedSlots.has(m.slot))
    .flatMap((m) =>
      m.fields
        .filter((f) => {
          const id = f.server?.textSlotId;
          return typeof id === 'number' && flagged.has(id) && flagged.get(id) === (f.server?.revision ?? null) && !alreadyCounted.has(f.key);
        })
        .map((f) => ({ key: f.key, slot: m.slot, moduleNumber: m.moduleNumber, number: f.number, source: 'saved' as const })),
    );
}

/**
 * 포함 모듈의 「슬롯 행 자체가 없는 필수 글 칸」(review 모델 server.missingRequiredTexts) — 칸마다 한 항목. 제외 모듈은 빼고, 되돌리면 다시 센다.
 * textSlotId 가 없으므로 PATCH 대상이 아니다(없는 슬롯을 만들지 않는다). 서버 render · 측정 실패는 여기에 들어오지 않는다.
 */
export function aplusRequiredMissingFields(
  modules: readonly { slot: number; moduleNumber: number; server?: { missingRequiredTexts: readonly string[] } | undefined }[],
  excludedSlots: ReadonlySet<number>,
): { key: string; slot: number; moduleNumber: number; fieldPath: string }[] {
  return modules
    .filter((m) => !excludedSlots.has(m.slot))
    .flatMap((m) => (m.server?.missingRequiredTexts ?? []).map((fieldPath) => ({ key: `aplus:missing/${m.slot}/${fieldPath}`, slot: m.slot, moduleNumber: m.moduleNumber, fieldPath })));
}

/** 칸 하나의 표시 — 경계 이탈이 겹침보다 먼저다(PM 12월 정책). 넘침 자체는 표시하지 않는다 */
export function aplusLiveFieldIssue(boundary: boolean, overlap: boolean): 'imageBoundary' | 'textOverlap' | null {
  if (boundary) return 'imageBoundary';
  if (overlap) return 'textOverlap';
  return null;
}

/** 확인창 위치 표기 — 원본 규격 「섹션 3 -2」 와 같은 틀(아래 차단 안내 줄 「모듈 3 -2」 와 같은 말) */
export const aplusIssueLocation = (moduleNumber: number, fieldNumber: number) => `모듈 ${moduleNumber} -${fieldNumber}`;

export interface AplusLiveIssueField {
  slot: number;
  moduleNumber: number;
  number: number;
  key: string;
}

/**
 * 확정 확인창 항목(원본 규격 ReviewIssuesDialog 그대로) — 저장하지 않은 번역문 · 글끼리 겹침.
 * sectionId = 구성 자리(position), sectionOrder = 모듈 번호, blockOrder = 칸 번호. 같은 겹침 관계(A↔B)는 앞 번호 칸에 한 번만.
 * overlaps 는 확정 기준(저장 문구) 미리보기로 잰 겹침이다. 제외 모듈 칸은 넣지 않는다(호출부가 뺀다).
 */
export function buildAplusLiveConfirmIssues(input: {
  unsaved: readonly AplusLiveIssueField[];
  fields: readonly AplusLiveIssueField[];
  overlaps: ReadonlyMap<string, readonly string[]>;
}): N5ReviewIssue[] {
  const issues: N5ReviewIssue[] = [];
  for (const f of input.unsaved) issues.push({ kind: 'unsaved-translation', sectionId: f.slot, sectionOrder: f.moduleNumber, blockOrder: f.number, message: N5_UNSAVED_TRANSLATION_ISSUE_MESSAGE });
  const byKey = new Map(input.fields.map((f) => [f.key, f]));
  for (const f of [...input.fields].sort((a, b) => a.moduleNumber - b.moduleNumber || a.number - b.number)) {
    for (const otherKey of input.overlaps.get(f.key) ?? []) {
      const other = byKey.get(otherKey);
      if (!other || other.slot !== f.slot || other.number <= f.number) continue;
      issues.push({ kind: 'overlap', sectionId: f.slot, sectionOrder: f.moduleNumber, blockOrder: f.number, message: N5_OVERLAP_ISSUE_MESSAGE(aplusIssueLocation(other.moduleNumber, other.number)) });
    }
  }
  return issues;
}

// ─────────────────────────────────────────────────────────────────
// 셀러 배치(layoutAdjust — BE 7b009f2 D6). 시스템 자동 조정(autoAdjust)은 A+ 계약이 없어 다루지 않는다(자동 조판 미합의).
// 적용 의미는 내부 렌더(lib/aplus/internal-render.ts applyAplusSellerLayouts)와 같다 — 글 상자 = 셀러 상자 ?? 기본 상자, 글자 = 기준 × 배율.
// ─────────────────────────────────────────────────────────────────

/** 셀러 조정을 그릴 수 있는 칸 — 내부 렌더가 적용하는 칸(따로 놓인 글 칸 · 규격 기본 문구 아님 · 알약 아님)과 같다 */
export function aplusAdjustableTextBox(model: AplusRenderModel, fieldPath: string): AplusBox | null {
  for (const e of model.elements) {
    if (e.kind === 'text' && e.field === fieldPath && !e.fromSpec && e.style.tone !== 'pill') return { ...e.box };
  }
  return null;
}

/** 서버 저장값(AplusTextSlot.layoutAdjust) 읽기 — null = 조정 없음, undefined = 형식 오류(그리지 않는다) */
export function readAplusSavedLayout(v: unknown): AplusSlotLayout | null | undefined {
  if (v === null || v === undefined) return null;
  if (!isObj(v) || !Object.hasOwn(v, 'box') || !Object.hasOwn(v, 'fontScale')) return undefined;
  if (Object.keys(v).some((k) => k !== 'box' && k !== 'fontScale')) return undefined;
  let box: AplusBox | null = null;
  if (v.box !== null) {
    const checked = checkAplusSlotBox(v.box);
    if (checked.kind !== 'ok') return undefined;
    box = checked.box;
  }
  const fontScale = v.fontScale;
  if (fontScale !== null && !(typeof fontScale === 'number' && Number.isFinite(fontScale) && fontScale > 0)) return undefined;
  return { box, fontScale: fontScale as number | null };
}

const sameBox = (a: AplusBox, b: AplusBox) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * 편집 초안(화면 조작값 — 상자 · 배율 전부) → 저장할 부분 조정. 서버 현행 정규화(fontScale 1.0 = null)를 따르고,
 * 저장된 셀러 상자가 없는데 기본 상자와 같은 상자는 보내지 않는다(서버는 기본 영역을 몰라 null 로 바꾸지 않는다 — D6).
 * 실제로 달라진 키만 고르는 것은 planAplusSlotSave 가 한다.
 */
export function aplusLayoutDraftPatch(draft: { bbox: AplusBox; fontScale: number }, saved: AplusSlotLayout | null, defaultBox: AplusBox): AplusSlotLayoutPatch {
  const s = saved ?? NO_SELLER_LAYOUT;
  return {
    box: s.box === null && sameBox(draft.bbox, defaultBox) ? null : { ...draft.bbox },
    fontScale: draft.fontScale === 1 ? null : draft.fontScale,
  };
}

/** 화면 조작 시작값(ModuleCanvas adjusts) — 저장값이 있으면 그것(상자 없으면 기본 상자 · 배율 없으면 1) */
export function aplusSavedAdjustStart(saved: AplusSlotLayout, defaultBox: AplusBox): { bbox: AplusBox; fontScale: number } {
  return { bbox: saved.box ? { ...saved.box } : { ...defaultBox }, fontScale: saved.fontScale ?? 1 };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 캐시(서버 JSON)의 슬롯 하나를 PATCH 응답 textSlot 으로 바꾼다. 같은 id 가 없으면 그대로(null — 호출부가 다시 조회한다) */
export function replaceAplusTextSlot(raw: unknown, textSlot: unknown): unknown | null {
  if (!isObj(raw) || !Array.isArray(raw.modules) || !isObj(textSlot)) return null;
  let found = false;
  const modules = raw.modules.map((m) => {
    if (!isObj(m) || !Array.isArray(m.texts)) return m;
    const at = m.texts.findIndex((t) => isObj(t) && t.textSlotId === textSlot.textSlotId);
    if (at < 0) return m;
    found = true;
    return { ...m, texts: m.texts.map((t, i) => (i === at ? textSlot : t)) };
  });
  return found ? { ...raw, modules } : null;
}

/** 캐시의 모듈 하나를 PATCH 응답(모듈 전체)으로 바꾼다. 같은 id 가 없으면 null */
export function replaceAplusModule(raw: unknown, module: unknown): unknown | null {
  if (!isObj(raw) || !Array.isArray(raw.modules) || !isObj(module)) return null;
  let found = false;
  const modules = raw.modules.map((m) => {
    if (isObj(m) && m.moduleId === module.moduleId) {
      found = true;
      return module;
    }
    return m;
  });
  return found ? { ...raw, modules } : null;
}
