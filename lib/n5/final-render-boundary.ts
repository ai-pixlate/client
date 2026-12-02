/**
 * N6 최종 렌더 경계 실패 기록 → N5 복귀 뒤 「지금 입력의 문제 블록」 판정 준비.
 *
 * BE 제안(공개 OpenAPI 3.5.10 미반영 · 실서버 미배포): /preview 최상위 finalRenderBoundaryFailure
 *   { renderTaskId, rule, sections: [{ sectionId, kind, blockIds, inputFingerprint }] } | null
 *   kind = section_clip · final_image(제안) · 새 최종 렌더가 시작되면 null.
 * 실제 /preview 연결과 화면 표시는 정본 확정 뒤에 한다 — 여기서는 파서와 판정 함수만 둔다(운영 미연결).
 *
 * 규칙
 * - 필드가 없으면(구형 서버) unsupported, null 이면 none — 둘 다 서버 실패 기록을 표시하지 않는다.
 * - 실패 당시 섹션 입력 지문 = 지금 /preview sections[].inputFingerprint(입력 상태 ready)일 때만 현재 문제로 본다. 다르면 과거 기록.
 * - 지금 입력 지문을 모르거나(준비 중 · 입력 오류) 기록의 식별 정보가 모자라거나 형식이 틀리면 최신 판정이라고 추정하지 않는다.
 * - 제외된 섹션의 기록은 현재 확정 차단에 넣지 않는다.
 * - 같은 블록에 여러 kind 가 있어도 블록은 한 번만 센다. kind · rule 의 의미와 표현은 계약 확정 전이라 해석하지 않고 원문 그대로 둔다.
 * - 서버 기록과 FE 자체 경계 판정(lib/n5/fit-judgement.ts)은 따로 관리한다 — 합칠 때도 출처를 지우지 않고, 서버 기록이 없어도 FE 판정은 남는다.
 *
 * React · 경로 별칭 없이 Node 에서 검증한다(scripts/verify-n5-final-render-boundary.mjs).
 */

export interface FinalRenderBoundarySection {
  sectionId: number;
  /** 원문 그대로(section_clip · final_image 제안) — 표현 방식이 확정되기 전이라 해석하지 않는다 */
  kind: string;
  blockIds: number[];
  inputFingerprint: string;
}

export type FinalRenderBoundaryRead =
  | { kind: 'unsupported' }
  | { kind: 'none' }
  | { kind: 'invalid'; problems: string[] }
  | {
      kind: 'value';
      renderTaskId: number;
      /** 원문 그대로 — 의미가 확정되기 전이라 판정에 쓰지 않는다 */
      rule: unknown;
      sections: FinalRenderBoundarySection[];
      /** 형식이 틀려 버린 섹션 기록(최신 판정으로 추정하지 않는다) */
      problems: string[];
    };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

/** /preview 응답(최상위 객체)에서 finalRenderBoundaryFailure 를 읽는다 */
export function readFinalRenderBoundaryFailure(preview: unknown): FinalRenderBoundaryRead {
  if (!isObj(preview) || !Object.hasOwn(preview, 'finalRenderBoundaryFailure')) return { kind: 'unsupported' };
  const raw = preview.finalRenderBoundaryFailure;
  if (raw === null) return { kind: 'none' };
  if (!isObj(raw)) return { kind: 'invalid', problems: ['finalRenderBoundaryFailure: not an object'] };
  if (!isId(raw.renderTaskId)) return { kind: 'invalid', problems: ['renderTaskId: not an integer'] };
  if (!Array.isArray(raw.sections)) return { kind: 'invalid', problems: ['sections: not an array'] };

  const sections: FinalRenderBoundarySection[] = [];
  const problems: string[] = [];
  raw.sections.forEach((entry, i) => {
    if (!isObj(entry)) return void problems.push(`sections[${i}]: not an object`);
    const { sectionId, kind, blockIds, inputFingerprint } = entry;
    if (!isId(sectionId)) return void problems.push(`sections[${i}].sectionId: not an integer`);
    if (typeof kind !== 'string' || kind === '') return void problems.push(`sections[${i}].kind: not a string`);
    if (!Array.isArray(blockIds) || !blockIds.every(isId)) return void problems.push(`sections[${i}].blockIds: not an integer array`);
    if (typeof inputFingerprint !== 'string' || inputFingerprint === '') return void problems.push(`sections[${i}].inputFingerprint: missing`);
    sections.push({ sectionId, kind, blockIds: [...blockIds], inputFingerprint });
  });
  return { kind: 'value', renderTaskId: raw.renderTaskId, rule: raw.rule, sections, problems };
}

/** 지금 N5 섹션 상태 — included = 포함 섹션(bucket), fingerprint = /preview 입력 상태 ready 의 지문(그 밖은 null) */
export interface CurrentSectionInput {
  included: boolean;
  fingerprint: string | null;
}

export interface CurrentServerBoundary {
  /** 지금 입력에서 유효한 서버 실패 블록(중복 없음) */
  blockIds: Set<number>;
  /** 블록별 원문 kind 목록(중복 없음 · 들어온 순서) — 표현은 계약 확정 뒤 정한다 */
  kindsByBlock: Map<number, string[]>;
  /** 지금 입력과 일치하는 실패 섹션(블록 목록이 비어 있는 기록 포함) */
  sectionIds: Set<number>;
  /** 현재 문제로 보지 않은 기록 — 지문 불일치(과거) · 지금 지문 모름 · 제외 섹션 · 지금 없는 섹션 */
  ignored: { sectionId: number; reason: 'stale' | 'current-unknown' | 'excluded' | 'missing-section' }[];
}

export function currentServerBoundary(read: FinalRenderBoundaryRead, current: ReadonlyMap<number, CurrentSectionInput>): CurrentServerBoundary {
  const result: CurrentServerBoundary = { blockIds: new Set(), kindsByBlock: new Map(), sectionIds: new Set(), ignored: [] };
  if (read.kind !== 'value') return result;
  for (const record of read.sections) {
    const section = current.get(record.sectionId);
    if (!section) {
      result.ignored.push({ sectionId: record.sectionId, reason: 'missing-section' });
      continue;
    }
    if (!section.included) {
      result.ignored.push({ sectionId: record.sectionId, reason: 'excluded' });
      continue;
    }
    if (section.fingerprint == null || section.fingerprint === '') {
      result.ignored.push({ sectionId: record.sectionId, reason: 'current-unknown' });
      continue;
    }
    if (section.fingerprint !== record.inputFingerprint) {
      result.ignored.push({ sectionId: record.sectionId, reason: 'stale' });
      continue;
    }
    result.sectionIds.add(record.sectionId);
    for (const blockId of record.blockIds) {
      result.blockIds.add(blockId);
      const kinds = result.kindsByBlock.get(blockId) ?? [];
      if (!kinds.includes(record.kind)) kinds.push(record.kind);
      result.kindsByBlock.set(blockId, kinds);
    }
  }
  return result;
}

export interface BoundaryBlockSources {
  /** FE 자체 판정 또는 서버 기록 — 확정 차단에 쓰는 합집합 */
  all: Set<number>;
  fromFe: Set<number>;
  fromServer: Set<number>;
}

/** FE 자체 경계 판정과 서버 실패 기록을 합친다 — 출처는 따로 남기고, 한쪽이 비어도 다른 쪽은 그대로다 */
export function mergeBoundaryBlockSources(fe: ReadonlySet<number>, server: ReadonlySet<number>): BoundaryBlockSources {
  return { all: new Set([...fe, ...server]), fromFe: new Set(fe), fromServer: new Set(server) };
}
