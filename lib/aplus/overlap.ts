/**
 * A+ 모듈 글 박스 겹침 판정(PM 12-02) — 순수 함수(scripts/verify-aplus-overlap.mjs).
 *
 * PM 확정 규칙:
 * - 편집 가능 영역은 모듈 캔버스 전체 970×300 이다. 텍스트 슬롯마다 따로 이동 허용 영역을 두지 않는다(spec.json regions 는 초기 배치만).
 * - 같은 모듈 안에서 글 박스끼리 겹치면 겹침이다. 다른 모듈의 글 박스와는 비교하지 않는다. 제외된 모듈은 판정하지 않는다.
 * - 겹침은 저장을 막지 않는다 — 확정 확인창의 「다른 요소와 겹침」 묶음(lib/n5/review-issues.ts)과 같은 정책으로 확인받는다.
 *
 * 섞지 않는 것:
 * - 모듈 경계 이탈(module_boundary · 이동/크기 조정의 970×300 제한)은 겹침이 아니다 — 기존 경계 검사(diagnostics · review.ts)가 맡는다.
 * - 글이 사진·장식과 겹침(element_overlap)은 글끼리 겹침(box_overlap)과 별개다 — 여기서는 글끼리만 본다.
 * - 원본 규격 N5 의 겹침 판정 · 문구(「다른 요소와 겹칩니다」)는 바꾸지 않는다. A+ 칸 문구는 「다른 글자와 겹칩니다」다.
 *
 * 상자는 브라우저가 잰 글 상자(렌더 좌표 970×300 — diagnostics.ts aplusVisualDiagnostics 와 같은 측정값)다. 못 잰 칸(null)은 판정하지 않는다.
 * 경계가 맞닿기만 한 것은 겹침이 아니다(aplusBoxesIntersect).
 *
 * 운영 연결 없음: A+ 운영 N5 화면 · 모듈 제외 계약 · 저장 API 가 아직 없다. 개발 검수 화면(/spike/aplus-render?view=review)에서만 쓴다.
 */

import { aplusBoxesIntersect } from './diagnostics.ts';
import type { AplusBox } from './layout.ts';
import { N5_OVERLAP_ISSUE_MESSAGE } from '../n5/review-issues.ts';

/** A+ 번역문 칸 겹침 문구(PM 12-02) — ⚠ 는 화면의 경고 글리프가 붙인다 */
export const APLUS_TEXT_OVERLAP_MESSAGE = '다른 글자와 겹칩니다';

export interface AplusOverlapModule {
  /** 화면 모듈 번호(Module n) */
  moduleNumber: number;
  /** 제외된 모듈 — 판정하지 않는다. 제외 계약이 없으면 false 로 둔다(추정하지 않는다) */
  excluded: boolean;
  /** 이 모듈의 글 박스 — key 는 칸 키, number 는 모듈 안 칸 번호, box 는 잰 글 상자(못 쟀으면 null) */
  texts: readonly { key: string; number: number; box: AplusBox | null }[];
}

/** 칸 키 → 같은 모듈에서 겹치는 다른 칸 키(칸 순서). 겹침이 없는 칸은 싣지 않는다 */
export function aplusTextOverlaps(modules: readonly AplusOverlapModule[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const m of modules) {
    if (m.excluded) continue;
    const texts = m.texts.filter((t): t is { key: string; number: number; box: AplusBox } => t.box != null);
    for (const a of texts) {
      for (const b of texts) {
        if (a.key === b.key || !aplusBoxesIntersect(a.box, b.box)) continue;
        const list = result.get(a.key) ?? [];
        list.push(b.key);
        result.set(a.key, list);
      }
    }
  }
  return result;
}

export interface AplusOverlapIssue {
  kind: 'overlap';
  moduleNumber: number;
  fieldKey: string;
  fieldNumber: number;
  message: string;
}

/**
 * 확정 확인창 항목 — 원본 규격과 같은 「다른 요소와 겹침」 묶음 · 같은 문구 틀(N5_OVERLAP_ISSUE_MESSAGE).
 * 같은 겹침 관계(A↔B)는 앞 번호 칸에 한 번만 싣는다.
 */
export function aplusOverlapIssues(modules: readonly AplusOverlapModule[]): AplusOverlapIssue[] {
  const overlaps = aplusTextOverlaps(modules);
  const issues: AplusOverlapIssue[] = [];
  for (const m of modules) {
    if (m.excluded) continue;
    const numberOf = new Map(m.texts.map((t) => [t.key, t.number]));
    for (const t of [...m.texts].sort((a, b) => a.number - b.number)) {
      for (const other of overlaps.get(t.key) ?? []) {
        const otherNumber = numberOf.get(other);
        if (otherNumber === undefined || otherNumber <= t.number) continue;
        issues.push({ kind: 'overlap', moduleNumber: m.moduleNumber, fieldKey: t.key, fieldNumber: t.number, message: N5_OVERLAP_ISSUE_MESSAGE(`Module${m.moduleNumber} -${otherNumber}`) });
      }
    }
  }
  return issues;
}

/**
 * 확정 진행 판단 — 겹침만 있으면 막지 않고 확인창을 거친다(confirm). 확인할 항목이 없으면 바로 진행(proceed).
 * 저장 전 경계 검사(모듈 밖 상자)는 여기서 다루지 않는다 — 이동 · 크기 조정이 970×300 안으로 제한한다(review.ts).
 */
export function aplusConfirmStep(issues: readonly AplusOverlapIssue[]): 'proceed' | 'confirm' {
  return issues.length > 0 ? 'confirm' : 'proceed';
}
