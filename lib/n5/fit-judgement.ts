/**
 * N5 자리 맞춤 판정 표시 상태(개발 준비 · 운영 화면 미연결) — 순수 함수(scripts/verify-n5-fit-judgement.mjs).
 *
 * PM 확정 정책(2026-12-01):
 * - 이전 완료 판정을 유지한다. 판정 중에는 우측 번역문 칸에 로딩을 표시한다(기존 경고가 없는 블록도). 좌측 이미지 위 로딩은 없다.
 * - 판정 실패 → 로딩을 끝내고 이전 결과를 유지한다. 판정 성공 → 최신 결과를 표시한다.
 * - 대상: 넘침 · 겹침 · 이미지 경계 이탈.
 *
 * 이 파일은 FE 내부 UI 상태만 다룬다. 서버 응답 타입(lib/api)에 필드를 더하지 않는다.
 * 판정 대상 블록 목록(start 의 blockIds)은 BE 의 「판정 범위」 계약이 정해지면 그 값으로 넣는다 —
 * pendingBlockIds 로 대상이나 실패 원인을 추정하지 않는다. 확정 차단 정책과는 무관하다.
 */

export type N5FitIssueKind = 'overflow' | 'overlap' | 'image-boundary';

/** 표시 순서(위 → 아래) */
export const N5_FIT_ISSUE_ORDER: readonly N5FitIssueKind[] = ['overflow', 'overlap', 'image-boundary'];

/** 완료된 판정 하나 — issues 가 비면 「문제 없음」이다 */
export interface N5FitJudgement {
  issues: readonly N5FitIssueKind[];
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
    next.set(event.blockId, { last: { issues }, judgingAttempt: null });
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
  /** 우측 번역문 칸 로딩 */
  loading: boolean;
  /** 완료된 판정이 한 번이라도 있었는지 — 없으면 문제 0개를 「문제 없음」으로 단정하지 않는다 */
  hasCompleted: boolean;
}

export function n5FitView(state: N5BlockFitState | undefined): N5FitView {
  const s = state ?? EMPTY;
  return { issues: s.last?.issues ?? [], loading: s.judgingAttempt !== null, hasCompleted: s.last !== null };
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
