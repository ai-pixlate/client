/**
 * 실제 A+ 작업 N5(app/jobs/[jobId]/_components/aplus/aplus-live-review.tsx) — 화면 판단 규칙. React · 경로 별칭 없음(scripts/verify-aplus-live.mjs).
 *
 * - 캐시는 서버 응답(JSON) 그대로다. 슬롯 · 모듈 PATCH 성공 응답은 같은 id 항목만 바꿔 끼운다(다른 모듈 · 순서 · omittedPositions 는 그대로).
 * - 셀러 제외는 bucket 이다. state(ok · error)로 제외를 표현하지 않고, error 모듈을 자동으로 빼지 않는다.
 * - 확정 차단(PRD F-CH-10 · F-CFM-09 · PM 12월 정책): 포함 모듈 0개 · 포함 모듈의 빈 필수 칸 · 판정 중(check.state=in_progress) ·
 *   이미지 경계 이탈(FE 미리보기 측정) · 포함 모듈을 그리지 못함 · 저장하지 않은 수정 · 저장 중. 겹침만으로는 막지 않는다. 넘침 자체는 셀러에게 보이지 않는다.
 * - 칸 하나에 경계 이탈과 겹침이 함께 있으면 경계 이탈만 보인다.
 */

export type AplusLiveBlockReason = 'all-excluded' | 'required-empty' | 'judging' | 'image-boundary' | 'not-drawn' | 'unsaved' | 'saving';

export interface AplusLiveBlockInput {
  includedCount: number;
  requiredEmptyCount: number;
  judgingCount: number;
  boundaryCount: number;
  undrawnIncludedCount: number;
  unsavedCount: number;
  saving: boolean;
}

/** 확정을 막는 이유(표시 순서). 비어 있으면 확정할 수 있다 */
export function aplusLiveConfirmBlocks(i: AplusLiveBlockInput): AplusLiveBlockReason[] {
  const out: AplusLiveBlockReason[] = [];
  if (i.saving) out.push('saving');
  if (i.includedCount === 0) out.push('all-excluded');
  if (i.requiredEmptyCount > 0) out.push('required-empty');
  if (i.judgingCount > 0) out.push('judging');
  if (i.boundaryCount > 0) out.push('image-boundary');
  if (i.undrawnIncludedCount > 0) out.push('not-drawn');
  if (i.unsavedCount > 0) out.push('unsaved');
  return out;
}

export const APLUS_LIVE_BLOCK_MESSAGES: Record<AplusLiveBlockReason, string> = {
  saving: '저장하고 있습니다. 끝나면 다시 눌러 주세요.',
  'all-excluded': '모든 모듈이 제외되어 저장할 수 없습니다. 모듈을 하나 이상 되돌려 주세요.',
  'required-empty': '비어 있는 필수 칸을 채우거나 그 모듈을 제외해 주세요.',
  judging: '판정 중인 칸이 있습니다. 판정이 끝나면 저장할 수 있습니다.',
  'image-boundary': '이미지 밖으로 잘리는 글자가 있습니다. 번역문을 줄여 주세요.',
  'not-drawn': '그리지 못한 모듈이 있어 저장할 수 없습니다.',
  unsaved: '[확인]을 누르지 않은 수정이 있습니다. 저장하거나 되돌린 뒤 다시 눌러 주세요.',
};

/** 칸 하나의 표시 — 경계 이탈이 겹침보다 먼저다(PM 12월 정책). 넘침 자체는 표시하지 않는다 */
export function aplusLiveFieldIssue(boundary: boolean, overlap: boolean): 'imageBoundary' | 'textOverlap' | null {
  if (boundary) return 'imageBoundary';
  if (overlap) return 'textOverlap';
  return null;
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

/** 번역문 [확인] 저장 본문 — 바뀐 글만(revision 필수). 같은 글이면 요청을 만들지 않는다(null) */
export function buildAplusTextSlotPatch(saved: { text: string; revision: number | null }, draft: string): { text: string; revision: number } | null {
  if (saved.revision === null || draft === saved.text) return null;
  return { text: draft, revision: saved.revision };
}
