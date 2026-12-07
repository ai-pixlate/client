/**
 * N5 자리 맞춤 판정 상태 — 순수 함수(scripts/verify-n5-fit-judgement.mjs). 운영 N5 패널이 use-n5-fit-judgement.ts 로 쓴다(2026-12-01 PM 결정 —
 * BE lastOverflow 계약을 기다리지 않고 FE 가 브라우저 메모리에 마지막 완료 판정을 기억한다).
 *
 * PM 확정 정책(2026-12-01):
 * - 이전 완료 판정을 유지한다. 판정 중에는 우측 번역문 칸에 로딩을 표시한다(기존 경고가 없는 블록도). 좌측 이미지 위 로딩은 없다.
 * - 판정 실패 → 로딩을 끝내고 이전 결과를 유지한다. 판정 성공 → 최신 결과를 표시한다.
 * - 대상: 넘침 · 겹침 · 이미지 경계 이탈.
 *
 * 이 파일은 FE 내부 UI 상태만 다룬다. 서버 응답 타입(lib/api)에 필드를 더하지 않는다.
 * 판정 대상 = 섹션의 렌더 대상 블록 전체(pendingBlockIds 로 대상이나 실패 원인을 추정하지 않는다).
 * 진행 신호는 /preview render(attempt.status · isCurrent)뿐이다 — 규칙 검사 check.state 와 섞지 않는다(n5SectionFitSignal).
 * 판정 종류마다 완료 여부를 따로 둔다 — 잴 수 없었던 종류는 unknown 에 남기고 「문제 없음」으로 바꾸지 않는다.
 */

import { computeJudgeBoxOverlaps } from './auto-height.ts';
import type { BoundingBox } from '../api/types';
import { evaluateFinalImageBoundary, type FinalOutputOffset } from './typeset-final-output.ts';
import { type InkBounds, imageBoundaryViolation } from './typeset-rules.ts';

export type N5FitIssueKind = 'overflow' | 'overlap' | 'image-boundary';

/** 표시 순서(위 → 아래) */
export const N5_FIT_ISSUE_ORDER: readonly N5FitIssueKind[] = ['overflow', 'overlap', 'image-boundary'];

/** 완료된 판정 하나 — issues 가 비고 unknown 도 비면 「문제 없음」이다 */
export interface N5FitJudgement {
  issues: readonly N5FitIssueKind[];
  /** 이번 판정에서 잴 수 없었던 종류(측정 실패 · 서버 값 없음). 이 종류는 문제 없음이 아니다 */
  unknown?: readonly N5FitIssueKind[];
  /** 겹친 상대 블록 — 확인창에서 같은 겹침 관계를 한 번만 안내하는 데 쓴다 */
  overlapWith?: readonly number[];
}

export interface N5BlockFitState {
  /** 마지막으로 완료된 판정. 아직 한 번도 없으면 null */
  last: N5FitJudgement | null;
  /** 진행 중인 판정의 시도 번호. 없으면 null */
  judgingAttempt: number | null;
}

export type N5FitEvent =
  /** 판정 시작 — attempt 는 호출부가 늘려 가는 시도 번호(늦게 온 이전 시도 결과를 버리는 데 쓴다) */
  | { type: 'start'; attempt: number; blockIds: readonly number[] }
  | { type: 'success'; attempt: number; blockId: number; judgement: N5FitJudgement }
  | { type: 'failure'; attempt: number; blockIds: readonly number[] };

export type N5FitStates = ReadonlyMap<number, N5BlockFitState>;

const EMPTY: N5BlockFitState = { last: null, judgingAttempt: null };

export function reduceN5FitStates(states: N5FitStates, event: N5FitEvent): N5FitStates {
  const next = new Map(states);
  if (event.type === 'start') {
    for (const id of event.blockIds) next.set(id, { ...(next.get(id) ?? EMPTY), judgingAttempt: event.attempt });
    return next;
  }
  if (event.type === 'success') {
    const cur = next.get(event.blockId);
    // 진행 중인 같은 시도의 결과만 받는다 — 이미 끝났거나 다른 시도가 시작됐으면 늦은 결과다
    if (!cur || cur.judgingAttempt !== event.attempt) return states;
    const issues = N5_FIT_ISSUE_ORDER.filter((k) => event.judgement.issues.includes(k));
    const unknown = N5_FIT_ISSUE_ORDER.filter((k) => event.judgement.unknown?.includes(k) && !issues.includes(k));
    const overlapWith = issues.includes('overlap') ? [...(event.judgement.overlapWith ?? [])].sort((a, b) => a - b) : [];
    next.set(event.blockId, { last: { issues, unknown, overlapWith }, judgingAttempt: null });
    return next;
  }
  let changed = false;
  for (const id of event.blockIds) {
    const cur = next.get(id);
    if (!cur || cur.judgingAttempt !== event.attempt) continue;
    next.set(id, { ...cur, judgingAttempt: null }); // 이전 결과 유지
    changed = true;
  }
  return changed ? next : states;
}

export interface N5FitView {
  /** 표시할 문제(마지막 완료 판정 기준). 판정 중에도 지우지 않는다 */
  issues: readonly N5FitIssueKind[];
  /** 마지막 완료 판정에서 잴 수 없었던 종류 — 문제 없음이 아니다 */
  unknown: readonly N5FitIssueKind[];
  /** 마지막 완료 판정에서 겹친 상대 블록 */
  overlapWith: readonly number[];
  /** 우측 번역문 칸 로딩 */
  loading: boolean;
  /** 완료된 판정이 한 번이라도 있었는지 — 없으면 문제 0개를 「문제 없음」으로 단정하지 않는다 */
  hasCompleted: boolean;
}

export function n5FitView(state: N5BlockFitState | undefined): N5FitView {
  const s = state ?? EMPTY;
  return {
    issues: s.last?.issues ?? [],
    unknown: s.last?.unknown ?? [],
    overlapWith: s.last?.overlapWith ?? [],
    loading: s.judgingAttempt !== null,
    hasCompleted: s.last !== null,
  };
}

/* ------------------------------------------------------------------ *
 * 섹션 렌더 상태 → 판정 진행 신호(운영 연결)
 * ------------------------------------------------------------------ */

/** /preview 섹션 렌더 상태 중 판정 신호에 쓰는 부분(lib/n5/preview-state.ts PreviewRenderState 와 같은 모양) */
export interface N5FitRenderInput {
  kind: 'current' | 'waiting' | 'running' | 'failed' | 'stale' | 'missing' | 'excluded' | 'invalid-contract';
  attempt: { taskId: number } | null;
  result: { taskId: number } | null;
  /** stale · missing 일 때 이유(preview-state.ts) — adoption-pending 만 「끝난 시도의 채택 대기」라 진행 중이다 */
  staleReason?: 'adoption-pending' | 'renderer-changed' | 'input-changed' | null;
  /** 이 채택 대기를 계약대로 한 번 다시 받았는데 그대로다(reviewPreview 렌더 판정 d — 채택 거절). 판정을 끝낸다 */
  adoptionSettled?: boolean;
}

export type N5SectionFitSignal =
  /** 새 입력의 렌더를 기다리는 중 — 서버 attempt pending · running, 또는 끝난 시도의 채택 대기(stale adoption-pending) */
  | { kind: 'judging'; attempt: number }
  /** 이번 시도가 실패했다 — 이전 완료 판정을 유지한다 */
  | { kind: 'failed'; attempt: number }
  /** 서버가 최신 입력과 일치한다고 계산한 채택 결과(isCurrent=true — 입력 지문 B=C)가 있다 */
  | { kind: 'completed'; attempt: number }
  /** 판정 대상 아님(제외 섹션) · 결과도 시도도 없음 · 계약 밖 응답 — 판정을 만들지 않는다 */
  | { kind: 'none' };

/**
 * 섹션 렌더 상태를 판정 신호로 바꾼다. 시도 번호는 서버 taskId 라 늦게 온 이전 시도 결과는 reduceN5FitStates 가 버린다.
 * stale · missing(표시 결과 없음)은 끝난 시도의 채택 대기(adoption-pending)만 진행 중이고, 한 번 다시 받아도 그대로면(채택 거절) 실패와 같이 끝낸다. 새 시도가 없는 stale(입력 변경 · 렌더러 갱신)은 서버가 렌더를
 * 시작하지 않은 상태라 판정 중으로 두지 않는다(끝나지 않는 로딩 · 확정 잠금을 만들지 않는다). 저장 직후의 진행은 호출부가 재렌더 task 로 더한다.
 */
export function n5SectionFitSignal(render: N5FitRenderInput): N5SectionFitSignal {
  switch (render.kind) {
    case 'current':
      return render.result ? { kind: 'completed', attempt: render.result.taskId } : { kind: 'none' };
    case 'waiting':
    case 'running':
      return render.attempt ? { kind: 'judging', attempt: render.attempt.taskId } : { kind: 'none' };
    case 'failed':
      return render.attempt ? { kind: 'failed', attempt: render.attempt.taskId } : { kind: 'none' };
    case 'stale':
    case 'missing':
      if (render.staleReason !== 'adoption-pending' || !render.attempt) return { kind: 'none' };
      return { kind: render.adoptionSettled ? 'failed' : 'judging', attempt: render.attempt.taskId };
    default:
      return { kind: 'none' };
  }
}

/** 판정 신호를 한 번만 처리하기 위한 서명. 완료는 측정기 준비 세대가 바뀌면 다시 판정한다 */
export function n5FitSignalKey(signal: Exclude<N5SectionFitSignal, { kind: 'none' }>, measureGen: number): string {
  return signal.kind === 'completed' ? `${signal.kind}:${signal.attempt}:${measureGen}` : `${signal.kind}:${signal.attempt}`;
}

/**
 * 이 신호의 판정이 아직 끝나지 않았는가(화면 파생 — effect 로 판정을 기록하기 전의 렌더도 판정 중으로 본다).
 * completed 는 다른 시도의 기록이 있을 때만 — 첫 진입의 첫 판정과 측정기 재준비는 로딩으로 보이지 않는다.
 */
export function isN5FitSignalUnsettled(signal: N5SectionFitSignal, processedKey: string | undefined): boolean {
  if (signal.kind === 'judging') return true;
  return signal.kind === 'completed' && processedKey !== undefined && !processedKey.startsWith(`completed:${signal.attempt}:`);
}

/** 번역문 칸 자리 맞춤 표시(F-CFM-05 ⑤ 네 단계) — 하나만. 경계 이탈(확정 차단) > 겹침 > 줄여서 맞췄음 > 맞음(표시 없음) */
export type N5FitDisplay = 'image-boundary' | 'overlap' | 'shrunk' | 'none';

/**
 * F-TRN-04 ⑫ — 「글자를 줄여 맞췄습니다」는 폰트 축소가 남아 있고 넘침 · 겹침 · 이미지 경계 이탈이 없는 블록에만.
 * 넘침은 표시하지 않지만 축소 안내는 막는다. 표시만 정한다 — 확정 차단 · 확인 항목은 issues 전체를 그대로 쓴다.
 */
export function n5FitDisplay(input: { issues: readonly N5FitIssueKind[]; overflowing: boolean; fontScale: number }): N5FitDisplay {
  if (input.issues.includes('image-boundary')) return 'image-boundary';
  if (input.issues.includes('overlap')) return 'overlap';
  return !input.overflowing && input.fontScale < 1 ? 'shrunk' : 'none';
}

/** 판정 하나에 쓰는 블록 값 — 저장된 입력(서버 렌더 입력과 같은 글 · 박스 · 배율)으로 잰 값 */
export interface N5FitBlockInput {
  id: number;
  /** 서버 넘침(/preview result.overflow, 원본 규격은 자동 높이 기준). null = 서버 값 없음 */
  overflow: boolean | null;
  /** 저장 박스와 자동 높이 판정 박스(lib/n5/auto-height.ts — 0.5px 규칙 없음) */
  savedBox: BoundingBox;
  judgeBox: BoundingBox;
  /** 실제 ink(섹션 로컬 원본 px). null = 그린 글자 없음 · 'unmeasured' = 측정 실패(정상이 아니다) */
  ink: InkBounds | null | 'unmeasured';
}

/**
 * 섹션 하나의 판정 — 넘침은 서버 값, 겹침은 같은 섹션 렌더 대상 블록의 판정 박스끼리(양쪽 블록 모두).
 * 이미지 경계 이탈(BE–AI 계약 §6.6 — 둘 다 본다, 하나라도 이탈하면 이탈 · 한 블록에 한 번만):
 *   ① 섹션 촬영 영역 잘림 — 실제 렌더는 섹션마다 overflow:hidden 으로 찍는다(app/internal/typeset-render render-host). 섹션 로컬
 *      ink 를 (0,0)–(섹션 폭, 섹션 높이)와 비교한다 — 다음 섹션으로 넘어가는 글자 · 최대 폭보다 좁은 섹션의 오른쪽 이탈도 잡는다.
 *   ② 최종 합성 이미지 경계 이탈 — 포함 섹션을 쌓은 이미지(evaluateFinalImageBoundary).
 * ink 기준 · 허용 오차 0. 일반 넘침(박스 밖)으로 경계 이탈을 대신하지 않는다. 섹션 크기 · 최종 위치를 모르면 잴 수 없다(unknown).
 */
export function judgeN5FitSection(
  blocks: readonly N5FitBlockInput[],
  section: { width: number; height: number } | null,
  offset: FinalOutputOffset | undefined,
  image: { width: number; height: number },
  /** overlap=false 면 겹침을 계산하지 않는다(lib/n5/overlap-release.ts — 문제 없음 · unknown 어느 쪽에도 넣지 않는다) */
  options: { overlap?: boolean } = {},
): Map<number, N5FitJudgement> {
  const sectionOk = section !== null && section.width > 0 && section.height > 0 && Number.isFinite(section.width) && Number.isFinite(section.height);
  const out = new Map<number, N5FitJudgement>();
  const boxes = blocks.map((b) => ({ id: b.id, savedBox: b.savedBox, judgeBox: b.judgeBox }));
  for (const b of blocks) {
    const issues: N5FitIssueKind[] = [];
    const unknown: N5FitIssueKind[] = [];
    if (b.overflow === true) issues.push('overflow');
    else if (b.overflow === null) unknown.push('overflow');
    const overlapWith = options.overlap === false ? [] : computeJudgeBoxOverlaps(b.id, boxes).overlaps.map((o) => o.blockId);
    if (overlapWith.length > 0) issues.push('overlap');
    if (b.ink === 'unmeasured' || offset === undefined || !sectionOk) unknown.push('image-boundary');
    else if (b.ink) {
      const clippedInSection = imageBoundaryViolation(b.ink, { x: 0, y: 0 }, section!).any;
      const outOfFinalImage = evaluateFinalImageBoundary(b.ink, offset, image).any;
      if (clippedInSection || outOfFinalImage) issues.push('image-boundary');
    }
    out.set(b.id, { issues, unknown, overlapWith });
  }
  return out;
}

/** 판정에 쓰는 섹션 저장 입력(/preview renderInput)의 최소 모양 */
export interface N5FitInputSection {
  input: { kind: string };
  renderBlocks: readonly { blockId: number }[];
}

/** 판정에 쓰는 블록 입력의 최소 모양 — renderBinding 은 /blocks 지문 A 와 /preview 지문 B 가 같을 때만 붙는다(syncPreviewWithBlocks) */
export interface N5FitInputBlock {
  id: number;
  revision: number;
  translatedText: string;
  renderBinding: { revision: number; text: string; box: BoundingBox; style: { fontScale?: number | null } } | null;
}

/**
 * 서버 채택 결과의 저장 입력에 아직 연결되지 않은 블록 — 섹션 renderInput 에는 이 블록이 있는데 /blocks 와 /preview 지문이 달라
 * (A ≠ B, 계약상 「미리보기는 최신이지만 표가 다른 입력을 봤다」) renderBinding 이 없다. 이때 측정기는 서버 style(자동 조판 배율)·저장 박스 대신
 * 역할 기본값 · 이전 박스로 재게 되어 서버 렌더와 다른 글자를 잰다(12-07 dev QA — 이미지 안 글자가 「이미지 밖으로 잘림」 · 확정 차단).
 * 그 값으로 경계 이탈을 판정하지 않는다(잴 수 없음 = unknown). renderInput 이 없는 섹션(준비 중 · 이전 계약)은 기존대로 블록 값으로 잰다.
 */
export function isN5FitAwaitingRenderBinding(section: N5FitInputSection, block: Pick<N5FitInputBlock, 'id' | 'renderBinding'>): boolean {
  return section.input.kind === 'ready' && !block.renderBinding && section.renderBlocks.some((b) => b.blockId === block.id);
}

/**
 * 판정 입력 지문 — 같은 렌더 시도라도 판정에 쓰는 블록 입력(연결 여부 · revision · 문장 · 저장 박스 · 배율)이 바뀌면 다시 판정한다.
 * 섹션 신호만으로 기억하면, 지문 A 가 늦게 맞춰지거나 섹션 블록이 나중에 도착(lazy-load · 확대 · 스크롤 시점 차이)했을 때 처음 잰 값이 남는다.
 */
export function n5FitInputKey(targets: readonly N5FitInputBlock[]): string {
  return targets
    .map((b) => {
      const rb = b.renderBinding;
      if (!rb) return `${b.id}:u:${b.revision}:${b.translatedText.length}:${b.translatedText}`;
      return `${b.id}:b:${rb.revision}:${rb.box.x},${rb.box.y},${rb.box.width},${rb.box.height}:${rb.style.fontScale ?? ''}:${rb.text.length}:${rb.text}`;
    })
    .join('|');
}

/** 판정 기록이 없는 블록의 이유 — 「처음부터 없음」과 「서버에 이전 결과는 있으나 최신 입력과 맞지 않아 쓸 수 없음」을 나눈다 */
export type N5FitAbsence = 'never' | 'previous-not-current';

/**
 * 섹션의 판정 없음 이유. 마지막 완료 판정은 브라우저 메모리에만 있어 새로고침하면 사라진다 — 서버가 최신 입력과 같은 채택 결과(isCurrent)를
 * 주면 다시 판정되지만(completed), 렌더가 실패했거나 아직 새 시도가 없으면 이전 결과를 판정에 쓸 수 없다(서버 result 는 있으나 최신 아님).
 */
export function n5FitAbsenceOf(render: N5FitRenderInput): N5FitAbsence {
  return render.result ? 'previous-not-current' : 'never';
}

/** 최종 이미지 판정에 쓰는 섹션 값 */
export interface N5FitFrameSection {
  id: number;
  sourceImageId: number;
  sectionOrder: number;
  width: number;
  height: number;
  bucket: 'include' | 'exclude';
}

/**
 * 섹션별 최종 이미지 틀 — 최종 결과물은 원본 이미지(sourceImageId)마다 하나다(N6 deliverables). 원본마다 포함 섹션만 sectionOrder 순서로
 * 쌓은 높이 합이 이미지 높이, 포함 섹션 폭의 최댓값이 이미지 폭이다(제외 섹션은 높이 · 폭 모두 빠진다 · BE typeset_boundary.judge_final 과 같은 규칙).
 * 다른 원본의 섹션을 한 이미지로 합치지 않는다. 높이 · 순서가 잘못된 원본은 틀을 만들지 않는다(그 섹션 경계 이탈은 unknown).
 */
export function buildN5FinalImageFrames(
  sections: readonly N5FitFrameSection[],
  build: (s: readonly { id: number; sectionOrder: number; height: number; bucket: 'include' | 'exclude' }[]) => { offsets: ReadonlyMap<number, FinalOutputOffset>; totalHeight: number },
): Map<number, { offset: FinalOutputOffset; image: { width: number; height: number } }> {
  const bySource = new Map<number, N5FitFrameSection[]>();
  for (const s of sections) bySource.set(s.sourceImageId, [...(bySource.get(s.sourceImageId) ?? []), s]);
  const out = new Map<number, { offset: FinalOutputOffset; image: { width: number; height: number } }>();
  for (const group of bySource.values()) {
    let layout: { offsets: ReadonlyMap<number, FinalOutputOffset>; totalHeight: number };
    try {
      layout = build(group);
    } catch {
      continue;
    }
    const width = Math.max(0, ...group.filter((s) => s.bucket !== 'exclude').map((s) => s.width));
    for (const [id, offset] of layout.offsets) out.set(id, { offset, image: { width, height: layout.totalHeight } });
  }
  return out;
}

/**
 * 개발용 재현 시나리오(운영 데이터 아님) — 정책 6건. 블록 id 는 의미 없는 예시다.
 * 각 시나리오는 빈 상태에서 events 를 차례로 적용한 결과를 본다.
 */
export const N5_FIT_DEV_SCENARIOS: readonly { id: string; title: string; blockIds: readonly number[]; events: readonly N5FitEvent[] }[] = [
  {
    id: 'no-warning-judging',
    title: '1. 이전 경고 없음 + 판정 진행 중',
    blockIds: [101],
    events: [
      { type: 'start', attempt: 1, blockIds: [101] },
      { type: 'success', attempt: 1, blockId: 101, judgement: { issues: [] } },
      { type: 'start', attempt: 2, blockIds: [101] },
    ],
  },
  {
    id: 'overflow-judging',
    title: '2. 이전 넘침 있음 + 판정 진행 중',
    blockIds: [201],
    events: [
      { type: 'start', attempt: 1, blockIds: [201] },
      { type: 'success', attempt: 1, blockId: 201, judgement: { issues: ['overflow'] } },
      { type: 'start', attempt: 2, blockIds: [201] },
    ],
  },
  {
    id: 'overlap-failed',
    title: '3. 이전 겹침 있음 + 판정 실패',
    blockIds: [301],
    events: [
      { type: 'start', attempt: 1, blockIds: [301] },
      { type: 'success', attempt: 1, blockId: 301, judgement: { issues: ['overlap'] } },
      { type: 'start', attempt: 2, blockIds: [301] },
      { type: 'failure', attempt: 2, blockIds: [301] },
    ],
  },
  {
    id: 'new-success',
    title: '4. 새 판정 성공(넘침 → 이미지 경계 이탈)',
    blockIds: [401],
    events: [
      { type: 'start', attempt: 1, blockIds: [401] },
      { type: 'success', attempt: 1, blockId: 401, judgement: { issues: ['overflow'] } },
      { type: 'start', attempt: 2, blockIds: [401] },
      { type: 'success', attempt: 2, blockId: 401, judgement: { issues: ['image-boundary'] } },
    ],
  },
  {
    id: 'never-completed',
    title: '5. 이전 완료 판정 자체가 없음',
    blockIds: [501],
    events: [{ type: 'start', attempt: 1, blockIds: [501] }],
  },
  {
    id: 'same-section-many',
    title: '6. 같은 섹션의 여러 블록 판정 중(일부만 먼저 끝남)',
    blockIds: [601, 602, 603],
    events: [
      { type: 'start', attempt: 1, blockIds: [601, 602, 603] },
      { type: 'success', attempt: 1, blockId: 601, judgement: { issues: [] } },
      { type: 'success', attempt: 1, blockId: 602, judgement: { issues: ['overlap', 'overflow'] } },
      { type: 'success', attempt: 1, blockId: 603, judgement: { issues: [] } },
      { type: 'start', attempt: 2, blockIds: [601, 602, 603] },
      { type: 'success', attempt: 2, blockId: 603, judgement: { issues: ['overflow'] } },
    ],
  },
];

export function runN5FitScenario(events: readonly N5FitEvent[]): N5FitStates {
  return events.reduce<N5FitStates>((s, e) => reduceN5FitStates(s, e), new Map());
}
