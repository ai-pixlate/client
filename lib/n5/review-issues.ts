/**
 * N5 [저장하러 가기] 전 확인 항목(F-CFM-09, Figma 1313:12384) — 순수 함수(scripts/verify-n5-review-issues.mjs).
 *
 * PRD 확인 대상: 미해결 규제 경고(번역문에 남은 금지·조건부 — 미적용 강제 용어는 세지 않는다) · 검사 실패 블록 ·
 * 번역 실패로 번역문이 빈 블록 · 제외하지 않은 실행 실패 섹션. 여기에 [확인]으로 저장하지 않은 번역문 초안을 별도 묶음으로 더한다
 * (PRD v3.6.4 F-CFM-09 — 그 칸은 자동 저장하지 않고 서버에 저장된 이전 문장으로 확정된다 · 빈 번역과 뜻이 달라 합치지 않는다).
 * 넣지 않는 것: 일반 넘침 · 미리보기 갱신 실패 · N2 원문 판정 · 미적용 강제 용어(mandatory_term_unapplied) · 인페인팅 잔존율 품질 주의.
 * 규제 경고는 영향을 받은 번역문 블록 수로 센다 — 한 블록에 금지(regulated)·조건부(conditional)가 함께 있어도 1건이고,
 * 항목에 두 라벨을 함께 싣는다(regulationLabels). 구분값이 없는 기존 prohibited_expression 은 공통 「규제 경고」 라벨이다.
 * 이 항목은 FE 확인 흐름일 뿐이다 — 서버 필수 확인(acknowledgedWarnings)이나 확정 차단 조건이 아니다. 제외한 섹션은 어느 항목도 세지 않는다.
 */

import type { BlockTaskFailures, BlockViewModel, PreviewSectionViewModel, SectionStatusViewModel } from './adapter';

export type N5ReviewIssueKind =
  | 'regulatory-warning'
  | 'verification-failed'
  | 'empty-translation'
  | 'execution-failed'
  | 'unsaved-translation'
  /** 자리 맞춤 — 다른 글과 겹침(PM 12-01 · 확인 후 확정, 막지 않음). 같은 겹침 관계는 한 번만 */
  | 'overlap';

export interface N5ReviewIssue {
  kind: N5ReviewIssueKind;
  sectionId: number;
  sectionOrder: number;
  blockId?: number;
  /** section 안 번호(우측 패널·canvas 배지와 같은 값) */
  blockOrder?: number;
  /** 실행 실패 단계 표시 이름 */
  stageLabel?: string;
  /** 규제 경고 항목의 판정 유형 라벨(금지 표현 · 조건부 규제 · 규제 경고) — 한 블록의 서로 다른 유형을 모두 싣는다 */
  regulationLabels?: string[];
  message: string;
}

export interface N5ReviewIssueGroup {
  kind: N5ReviewIssueKind;
  title: string;
  /** 제목·점 색. 규제 경고만 Warning이다(Figma 1313:12384) */
  isWarning: boolean;
  issues: N5ReviewIssue[];
}

const GROUP_ORDER: { kind: N5ReviewIssueKind; title: string; isWarning: boolean }[] = [
  { kind: 'regulatory-warning', title: '규제 경고', isWarning: true },
  { kind: 'verification-failed', title: '검사 실패', isWarning: false },
  { kind: 'empty-translation', title: '번역문 비어 있음', isWarning: false },
  { kind: 'execution-failed', title: '실행 실패', isWarning: false },
  { kind: 'unsaved-translation', title: '저장되지 않은 번역문', isWarning: false },
  { kind: 'overlap', title: '다른 요소와 겹침', isWarning: false },
];

/** 겹침 확인 항목 문구(PM 12-02 #54 리뷰 — 상대 위치를 함께 둔다. A+ 는 같은 틀에 모듈 위치를 넣는다. 바꿀 때는 여기만) */
export const N5_OVERLAP_ISSUE_MESSAGE = (otherLocation: string) => `겹친 채 결과물에 들어갑니다(겹친 곳: ${otherLocation}).`;

/** 저장되지 않은 번역문 확인 항목 문구(PM 12-02 #54 리뷰) */
export const N5_UNSAVED_TRANSLATION_ISSUE_MESSAGE = '이전에 저장된 문장으로 들어갑니다.';

export function buildN5ReviewIssues(input: {
  sections: readonly Pick<PreviewSectionViewModel, 'id' | 'sectionOrder' | 'bucket'>[];
  blocks: readonly Pick<BlockViewModel, 'id' | 'sectionId' | 'translatedText' | 'badges'>[];
  sectionStatusById: ReadonlyMap<number, Pick<SectionStatusViewModel, 'failedStages'>>;
  blockTaskFailuresById: ReadonlyMap<number, Pick<BlockTaskFailures, 'verifyFailed'>>;
  /** [확인]으로 저장하지 않은(저장 실패 포함) 서버값과 다른 번역문 초안이 있는 block */
  unsavedDraftBlockIds: ReadonlySet<number>;
  /** 화면에 보이는 블록의 섹션 안 번호(패널·캔버스 번호와 같은 값). 없거나 빠진 블록은 섹션 안 순서로 센다 */
  blockOrderById?: ReadonlyMap<number, number>;
  /** 마지막 완료 자리 맞춤 판정의 겹침 상대(blockId → 상대 blockId 목록). 같은 관계(A↔B)는 앞 번호 블록에 한 번만 싣는다 */
  overlapWithById?: ReadonlyMap<number, readonly number[]>;
}): N5ReviewIssue[] {
  const includedSectionIds = new Set(input.sections.filter((s) => s.bucket !== 'exclude').map((s) => s.id));
  const sectionOf = new Map(input.blocks.map((b) => [b.id, b.sectionId]));
  const seenPairs = new Set<string>();
  /**
   * 겹침 상대의 섹션 안 번호 — 셀 수 없으면 null(항목을 만들지 않는다). PRD F-CFM-09: 겹침은 「같은 섹션의 다른 글 박스」다.
   * - 자기 자신 · 블록 목록에 없는 상대 · 다른 섹션 상대는 세지 않는다(내 섹션 번호에 다른 섹션 순번을 붙이거나 「-0」을 만들지 않는다).
   * - 화면 번호(blockOrderById)를 받았으면 그 번호가 있는 상대만 — 번호가 없는 제품 라벨·로고 블록은 결과물에 남지만 12월에는 겹침 판정 대상이 아니다.
   * - 번호는 1 이상의 정수만 쓴다.
   * 정상 판정 경로(judgeN5FitSection)는 섹션마다 그 섹션 렌더 대상끼리만 비교하므로 다른 섹션 상대는 생기지 않는다 — 방어용이다.
   */
  const overlapPartnerOrder = (blockId: number, other: number): number | null => {
    if (other === blockId) return null;
    const mySection = sectionOf.get(blockId);
    const otherSection = sectionOf.get(other);
    if (mySection === undefined || otherSection === undefined || otherSection !== mySection || !includedSectionIds.has(otherSection)) return null;
    const order = input.blockOrderById
      ? input.blockOrderById.get(other)
      : input.blocks.filter((b) => b.sectionId === otherSection).findIndex((b) => b.id === other) + 1;
    return order !== undefined && Number.isInteger(order) && order >= 1 ? order : null;
  };
  const issues: N5ReviewIssue[] = [];
  for (const section of input.sections) {
    if (section.bucket === 'exclude') continue;
    const location = { sectionId: section.id, sectionOrder: section.sectionOrder };

    for (const stage of input.sectionStatusById.get(section.id)?.failedStages ?? []) {
      issues.push({
        ...location,
        kind: 'execution-failed',
        stageLabel: stage === 'render' ? '렌더링' : '인페인팅',
        message: stage === 'render' ? '원본 이미지가 그대로 결과물에 사용됩니다.' : '원본 이미지 위에 번역문을 조판해 결과물에 사용합니다.',
      });
    }

    const sectionBlocks = input.blocks.filter((block) => block.sectionId === section.id);
    sectionBlocks.forEach((block, index) => {
      const at = { ...location, blockId: block.id, blockOrder: input.blockOrderById?.get(block.id) ?? index + 1 };
      // 규제 경고 — 블록당 1건. 서로 다른 판정 유형 라벨과 사유는 모두 남긴다(같은 code 라고 하나로 합쳐 지우지 않는다)
      const regulation = block.badges.filter((badge) => badge.code === 'prohibited_expression');
      if (regulation.length > 0) {
        const labels = [...new Set(regulation.map((badge) => badge.label))];
        const reasons = [...new Set(regulation.flatMap((badge) => (badge.reason ? [badge.reason] : [])))];
        issues.push({
          ...at,
          kind: 'regulatory-warning',
          regulationLabels: labels,
          message: reasons.length > 0 ? reasons.join(' / ') : '규제 경고를 확인해 주세요.',
        });
      }
      if (input.blockTaskFailuresById.get(block.id)?.verifyFailed) {
        issues.push({ ...at, kind: 'verification-failed', message: '번역문 검사를 완료하지 못했습니다.' });
      }
      if (block.translatedText === '' && block.badges.some((badge) => badge.code === 'translation_failed')) {
        issues.push({ ...at, kind: 'empty-translation', message: '이대로 저장하면 해당 문장이 결과물에서 빠질 수 있습니다.' });
      }
      if (input.unsavedDraftBlockIds.has(block.id)) {
        issues.push({ ...at, kind: 'unsaved-translation', message: N5_UNSAVED_TRANSLATION_ISSUE_MESSAGE });
      }
      for (const other of input.overlapWithById?.get(block.id) ?? []) {
        const otherOrder = overlapPartnerOrder(block.id, other);
        if (otherOrder === null) continue;
        const pair = [Math.min(block.id, other), Math.max(block.id, other)].join('-');
        if (seenPairs.has(pair)) continue;
        seenPairs.add(pair);
        issues.push({ ...at, kind: 'overlap', message: N5_OVERLAP_ISSUE_MESSAGE(`섹션 ${section.sectionOrder} -${otherOrder}`) });
      }
    });
  }
  return issues;
}

/** 항목이 있는 묶음만 정해진 순서로 돌려준다 */
export function groupN5ReviewIssues(issues: readonly N5ReviewIssue[]): N5ReviewIssueGroup[] {
  return GROUP_ORDER.flatMap((group) => {
    const matched = issues.filter((issue) => issue.kind === group.kind);
    return matched.length > 0 ? [{ ...group, issues: matched }] : [];
  });
}

/** Figma 1657:10490 — 「섹션 3 -2」(block, 앞자리 0 없음 · - 뒤 공백 없음) · 「섹션 1 렌더링」(section 실행 실패) */
export function formatN5ReviewIssueLocation(issue: N5ReviewIssue): string {
  if (issue.blockOrder != null) return `섹션 ${issue.sectionOrder} -${issue.blockOrder}`;
  return `섹션 ${issue.sectionOrder}${issue.stageLabel ? ` ${issue.stageLabel}` : ''}`;
}
