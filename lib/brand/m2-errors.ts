// ─────────────────────────────────────────────────────────────────
// M2 브랜드 등록·수정 서버 오류 해석 — React·브라우저 API 를 쓰지 않는 순수 로직(scripts/verify-m2-errors.mjs).
//
// 새 계약(BE 합의 · 서버 구현·배포 전)과 기존 서버 응답을 함께 받는다.
// - 중복 409: 새 계약은 error.code=DUPLICATE · details.reason=brand_name_duplicate · details.conflicts[]{field, loc, brandId, brandNameKo, brandNameEn}.
//   기존 서버(또는 읽을 수 없는 DUPLICATE)는 필드를 모르는 409 — 일반 「이름 겹침」 안내로 둔다.
// - 유효성: 새 계약 400 VALIDATION_ERROR 와 기존 서버 422 VALIDATION_ERROR 모두 details.fields[].loc 로 필드를 정한다.
//   message · msg 문자열로 오류 종류를 판정하지 않는다(필드만 쓴다).
// - 그 밖·예상 밖 모양은 failed — 기존 일반 오류 안내.
// ─────────────────────────────────────────────────────────────────

export type M2BrandNameField = 'nameKo' | 'nameEn';

/** 한 이름 필드의 중복 상대. brandId 를 모르면 이동 경로를 만들지 않는다 */
export interface M2BrandConflict {
  field: M2BrandNameField;
  brandId: number | null;
  /** 안내에 보일 상대 브랜드 이름(한글명 우선) — 없으면 null */
  name: string | null;
}

export type M2BrandServerError =
  /** 새 계약 중복 — 필드별 상대 브랜드(서로 다른 브랜드일 수 있다) */
  | { kind: 'duplicate'; conflicts: M2BrandConflict[] }
  /** 필드를 알 수 없는 이름 겹침(기존 서버 409 · 읽을 수 없는 DUPLICATE) */
  | { kind: 'conflict' }
  /** 유효성 — names: 오류가 온 이름 필드, other: 이름 밖(또는 알 수 없는 loc) 오류가 있었는지 */
  | { kind: 'validation'; names: M2BrandNameField[]; other: boolean }
  | { kind: 'failed' };

const NAME_FIELDS: readonly M2BrandNameField[] = ['nameKo', 'nameEn'];

function asRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** loc(예: ['body', 'nameKo']) 안의 이름 필드. 없으면 null */
function nameFieldOfLoc(loc: unknown): M2BrandNameField | null {
  if (!Array.isArray(loc)) return null;
  for (let i = loc.length - 1; i >= 0; i -= 1) {
    if (NAME_FIELDS.includes(loc[i] as M2BrandNameField)) return loc[i] as M2BrandNameField;
  }
  return null;
}

function parseConflicts(raw: unknown): M2BrandConflict[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: M2BrandConflict[] = [];
  for (const entry of raw) {
    const item = asRecord(entry);
    if (!item) return null;
    const field = NAME_FIELDS.includes(item.field as M2BrandNameField) ? (item.field as M2BrandNameField) : nameFieldOfLoc(item.loc);
    if (!field) return null;
    const brandId = typeof item.brandId === 'number' && Number.isInteger(item.brandId) ? item.brandId : null;
    const name = field === 'nameKo' ? (text(item.brandNameKo) ?? text(item.brandNameEn)) : (text(item.brandNameEn) ?? text(item.brandNameKo));
    // 같은 필드가 두 번 오면 처음 것을 쓴다(필드마다 한 줄)
    if (!out.some((c) => c.field === field)) out.push({ field, brandId, name });
  }
  return out;
}

export function parseBrandServerError(status: number, body: unknown): M2BrandServerError {
  const error = asRecord(asRecord(body)?.error);
  const code = typeof error?.code === 'string' ? error.code : null;
  const details = asRecord(error?.details);

  if (status === 409) {
    if (code === 'DUPLICATE' && details?.reason === 'brand_name_duplicate') {
      const conflicts = parseConflicts(details.conflicts);
      if (conflicts) return { kind: 'duplicate', conflicts };
    }
    // 기존 409 CONFLICT · 형식 밖 DUPLICATE — 어느 필드인지 추정하지 않는다
    if (code === 'DUPLICATE' || code === 'CONFLICT' || code == null) return { kind: 'conflict' };
    return { kind: 'failed' };
  }

  if ((status === 400 || status === 422) && code === 'VALIDATION_ERROR') {
    const fields = Array.isArray(details?.fields) ? details.fields : null;
    if (!fields || fields.length === 0) return { kind: 'validation', names: [], other: true };
    const names = new Set<M2BrandNameField>();
    let other = false;
    for (const entry of fields) {
      const field = nameFieldOfLoc(asRecord(entry)?.loc);
      if (field) names.add(field);
      else other = true;
    }
    return { kind: 'validation', names: NAME_FIELDS.filter((f) => names.has(f)), other };
  }

  return { kind: 'failed' };
}

/** 필드 아래에 보일 중복 안내(상대 이름이 없으면 이름 없이) */
export function conflictFieldMessage(conflict: M2BrandConflict): string {
  const label = conflict.field === 'nameKo' ? '한글명' : '영문명';
  return conflict.name ? `이미 등록된 브랜드 「${conflict.name}」와 ${label}이 겹칩니다.` : `이미 등록된 브랜드와 ${label}이 겹칩니다.`;
}

export const M2_SERVER_NAME_ERROR: Record<M2BrandNameField, string> = {
  nameKo: '한글 브랜드명을 확인해주세요.',
  nameEn: '영문 브랜드명을 확인해주세요.',
};
