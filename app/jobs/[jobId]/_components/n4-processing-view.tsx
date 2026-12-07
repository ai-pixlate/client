import { useEffect, useMemo, useState } from 'react';

import type { ApiJobTaskStatus } from '@/lib/api/job-schema';
import {
  clearN4StartMark,
  hasN4StartMark,
  markN4Started,
  n4DisplayedProgressKey,
  readDisplayedProgress,
} from '@/lib/processing/displayed-progress-storage';
import { describeJobRetryBlocking, parseJobRetry, type JobRetryBlockingItem } from '@/lib/processing/job-retry';
import { isN4JobResumeEnabled } from '@/lib/processing/release-scope';
import { useSectionsQuery } from '@/lib/queries/pixlate';
import type { ProcessingErrorAbort, ProcessingErrorState } from './processing/processing-error-content';
import { ProcessingStageLayout, keepSingleActive, type ProcessingStageGroup, type ProcessingStepState } from './processing/processing-stage-layout';
import { hasProcessingFailure, useDisplayedProgress } from './processing/use-displayed-progress';

// ─────────────────────────────────────────────────────────────────
// N4 — 번역 중 (Figma 1821:48003 · 1821:48808 「N4 번역중」, PM 승인 화면 정본)
//
// 레이아웃은 N2와 같아 ./processing/processing-stage-layout.tsx를 재사용한다. 이 파일에는 N4 고유의 것만
// 남는다: copy와 N4 backend stage → 사용자 단계 묶음 해석.
//
// 사용자 단계 묶음(Figma 4개) ↔ 서버 stage(OpenAPI JobTaskStatus.stages "N4 inpaint→translate→verify→render"):
// - 01 배경 복원 · 번역 · 용어 맞춤 ← inpaint + translate
// - 02 규제 기준 확인           ← verify
// - 03 글자 수, 줄바꿈 조정      ← render
// - 04 이미지 합성              ← render (render 하나를 03·04 가 함께 설명한다 — 서버에 둘을 가르는 substage 가 없다)
//
// 서버는 섹션마다 inpaint/translate/verify/render 를 병렬로 처리하고, stages 는 task_type 집계라(하나라도 running 이면
// running) 여러 stage 가 동시에 running 일 수 있다. 서버 작업은 그대로 두고, 표시만 「아직 완료되지 않은 가장 앞 묶음
// 하나」를 진행 중으로 고른다 — 화면의 「진행 중」은 항상 최대 1개다(resolveN4Presentation).
// - 묶음 완료: 그 묶음의 stage 가 모두 서버에서 명시적으로 done 일 때뿐이다. 응답에 없는 stage 는 완료로 추정하지 않는다.
// - 뒤 stage 가 이미 running 이어도 앞 묶음이 미완료면 뒤 묶음은 진행 중으로 올리지 않는다(대기).
// - 03·04 는 render 하나라 render 단계에서는 앞 묶음(03)만 진행 중, 04 는 대기다(04 단독 단계를 만들지 않는다).
// - N4 전체 완료는 서버 currentStep=N5 뿐이다. render=done·progress=1 은 지금 생성된 render 시도들의 집계일 뿐이라 처리
//   중에는 완료·100% 를 만들지 않는다. N5 응답 뒤에만 page.tsx 가 isCompleted 로 잠깐 유지해 모든 묶음 완료를 보여 준다.
//
// 표시 % 상한·LOG 현재 상태도 화면에 진행 중으로 그린 묶음 하나를 기준으로 한다 — dot·「진행 중」·LOG 상태·% 가 같은 사용자
// 단계를 말한다. 뒤쪽 병렬 stage 가 running 이라는 이유로 상한을 열지 않는다. 숫자는 서버 처리율이 아니라 UX 표시용이며,
// 상한만 열고 현재 값에서 tick 마다 조금씩 오른다(lib/processing/displayed-progress.ts). 2초 polling 사이에 지나간 단계는
// 관측하지 못할 수 있다 — 그 단계를 화면에 재생하지 않는다.
//
// 상세 단계를 관측하지 못한 동안(네 stage 모두 pending · stages 빈 배열 · 모르는 key 만)에는 모든 묶음이 대기다(BE 12/3 확정).
// progress·items·taskId·errorCode 로 특정 단계나 제품 라벨 판단을 추정하지 않는다.
//
// 작업 시작 전(PM 12-07 — 원본 규격 · A+ 규격 공통): 서버 stages 에서 실제 시작(running · done · failed)을 한 번도 관측하지 못했으면
// 표시 %·막대는 0 에 머물고 LOG 는 「작업 준비 중」이다(예전처럼 미관측 동안 39 까지 먼저 오르지 않는다). 시작을 관측한 뒤에는
// 기존 표시 그대로다. 그 뒤 응답 지연 · 일시 조회 실패(이전 data 유지) · 다시 미관측인 응답이 와도 준비 중 · 0% 로 돌아가지 않는다 —
// 숫자는 원래 내려가지 않고, 묶음 · LOG 는 마지막으로 관측한 시작 상태를 유지한다. 새로고침 뒤에는 저장된 표시 %(0 초과)로 시작을 이어받는다.
// ─────────────────────────────────────────────────────────────────

const N4_AUTO_ADVANCE_NOTICE = '완료되면 검수 화면으로 자동 이동합니다.';

// Figma 1821:48015 「N2 / Step List」(N4) — 묶음 4개, 라벨은 Figma 그대로다.
const STAGE_GROUP_META: Omit<ProcessingStageGroup, 'state'>[] = [
  { no: '01', labels: ['배경 복원', '번역 · 용어 맞춤'] },
  { no: '02', labels: ['규제 기준 확인'] },
  { no: '03', labels: ['글자 수, 줄바꿈 조정'] },
  { no: '04', labels: ['이미지 합성'] },
];

type GroupIndex = 0 | 1 | 2;

/** 묶음별 서버 stage — 03·04 는 render 하나를 함께 쓴다(04 는 render 단계에서도 대기라 별도 index 가 없다) */
const GROUP_STAGES: Record<GroupIndex, readonly N4ObservedStage[]> = {
  0: ['inpaint', 'translate'],
  1: ['verify'],
  2: ['render'],
};

/** 서버 stages[] 로 실제 구분할 수 있는 N4 단계 — 04/05 substage 나 'done' 은 없다. */
type N4ObservedStage = 'inpaint' | 'translate' | 'verify' | 'render';

const N4_OBSERVED_STAGE_ORDER: readonly N4ObservedStage[] = ['inpaint', 'translate', 'verify', 'render'];

/** 관측 단계 → 진행 중으로 그릴 묶음 */
const GROUP_BY_N4_STAGE: Record<N4ObservedStage, GroupIndex> = { inpaint: 0, translate: 0, verify: 1, render: 2 };

/**
 * 진행 중 묶음이 여는 표시 % 상한. UX 표시 전용 값이며 서버 처리율이 아니다(서버는 단계 안의 진행을 주지 않는다).
 * 01 은 inpaint·translate 를 함께 담아 39 까지, render(03·04)는 나누지 않는 한 구간이고 N4 처리 중 최대 99 다.
 */
const DISPLAY_CEILING_BY_GROUP: Record<GroupIndex, number> = { 0: 39, 1: 59, 2: 99 };
/** 작업 시작 전(시작 미관측) — 숫자를 먼저 올리지 않는다(PM 12-07, 예전 39 선행 증가 제거) */
const DISPLAY_CEILING_NOT_STARTED = 0;

/**
 * TRANSLATION LOG 현재 상태(설명 줄 앞)와 세부 설명 — 진행 중 묶음의 지금 단계를 말한다(01 묶음은 그 안에서 아직 끝나지
 * 않은 앞 stage). render 는 03·04 중 하나를 고르지 않고 render 전체를 설명한다. 예전 GIF 하단 caption 문구를 그대로 쓴다.
 */
const LOG_STATUS_BY_N4_STAGE: Record<N4ObservedStage, { status: string; description: string }> = {
  inpaint: { status: '원문 제거·배경 복원 중', description: '원문을 지우고 주변 배경을 자연스럽게 복원하고 있습니다.' },
  translate: { status: '번역·용어 맞춤 중', description: '번역문과 제품·브랜드 용어를 맞추고 있습니다.' },
  verify: { status: '규제 기준 확인 중', description: '번역문이 대상 국가의 규제 기준에 맞는지 확인합니다.' },
  render: { status: '번역 결과 이미지 적용 중', description: '번역문을 디자인에 맞게 조정하고 이미지에 반영합니다.' },
};

/** 작업은 시작됐지만 진행 중이라고 말할 상세 단계를 서버가 알려 주지 않은 동안의 LOG */
const LOG_STATUS_UNOBSERVED = { status: '번역 처리 중', description: '번역 작업을 처리하고 있습니다.' };
/** 서버에서 실제 작업 시작을 아직 관측하지 못한 동안의 LOG(PM 12-07) */
const LOG_STATUS_NOT_STARTED = { status: '작업 준비 중', description: '번역 작업을 시작할 준비를 하고 있습니다.' };

/**
 * 실제 완료(currentStep=N5) 응답 뒤 완료 표시 동안의 문구 — Figma 에 별도 완료 상태가 없어 기존 슬롯(LOG·progress 안내) 안에서만 최소한으로 바꾼다. 완료 표시 동안 "진행중"·"…하고 있습니다"·
 * "완료되면 이동합니다"가 남아 100%·모든 묶음 완료와 서로 다른 말을 하지 않게 한다.
 */
const N4_COMPLETION_COPY = {
  logHeading: '번역 완료',
  logDescription: '번역과 이미지 적용이 완료되었습니다.',
  progressHint: '검수 화면으로 이동합니다.',
};
type GroupStates = readonly [ProcessingStepState, ProcessingStepState, ProcessingStepState, ProcessingStepState];
const ALL_DONE: GroupStates = ['done', 'done', 'done', 'done'];
const ALL_PENDING: GroupStates = ['pending', 'pending', 'pending', 'pending'];

/**
 * 이번 poll 의 stages 에서 지금 처리 중인 N4 단계를 고른다. 섹션마다 단계가 달라 여러 stage 가
 * 동시에 running 이거나 일부 render 가 이미 done 일 수 있다.
 * 1. running 이 있으면 그중 가장 앞 단계 — render=done 을 running 보다 우선하지 않는다.
 * 2. failed 가 있으면 그중 가장 앞 단계(멈춘 곳).
 * 3. 그 외에는 마지막 done 다음 단계(render 가 done 이어도 render 에 머문다 — 완료는 N5 전환뿐).
 * 4. 모두 pending 이거나 아는 stage 가 없으면 null — 특정 단계를 진행 중이라고 하지 않는다.
 */
function resolveN4ObservedStage(stages: ApiJobTaskStatus['stages']): N4ObservedStage | null {
  const statusOf = (key: N4ObservedStage) => stages?.find((s) => s.key?.toLowerCase() === key)?.status;
  const observed = N4_OBSERVED_STAGE_ORDER.filter((key) => statusOf(key) !== undefined);

  const running = observed.find((key) => statusOf(key) === 'running');
  if (running) return running;
  const failed = observed.find((key) => statusOf(key) === 'failed');
  if (failed) return failed;
  const lastDone = [...observed].reverse().find((key) => statusOf(key) === 'done');
  if (lastDone) return N4_OBSERVED_STAGE_ORDER[Math.min(N4_OBSERVED_STAGE_ORDER.indexOf(lastDone) + 1, N4_OBSERVED_STAGE_ORDER.length - 1)];
  return null;
}

/** 진행 중 묶음 하나 → 4개 묶음 상태. 앞 묶음은 완료, 뒤 묶음은 대기다(03 진행 중이면 04 는 대기). */
function groupStatesFor(active: GroupIndex): GroupStates {
  const states: ProcessingStepState[] = [0, 1, 2, 3].map((i) => (i < active ? 'done' : i === active ? 'active' : 'pending'));
  return states as unknown as GroupStates;
}

/**
 * 이번 poll 의 묶음 상태와, 그 진행 중 묶음을 설명하는 서버 stage(caption 용). 위 머리 주석 참고.
 * - N4 key 가 둘 이상이고 running 이 있는 응답(섹션 병렬): 서버가 명시적으로 모두 done 이라고 한 묶음을 앞에서부터 건너뛰고,
 *   처음 만나는 미완료 묶음 하나만 진행 중이다. 응답에 없는 stage 는 완료로 보지 않는다. 뒤 묶음의 running 은 대기로 둔다.
 * - key 가 하나뿐인 호환(sparse) 응답·running 이 없는 응답은 resolveN4ObservedStage 순서 규칙 그대로 한 묶음을 고른다.
 * - 시작 기록(running·done·failed)이 없는 묶음은 진행 중으로 고르지 않고, 진행 중 묶음 안에 서버가 running·failed 라고 한
 *   stage 가 없으면 caption 은 전체 처리 안내다(captionStage=null).
 * - 관측된 단계가 없으면 activeGroup=null · 모든 묶음 대기다.
 * activeGroup 은 dot·표시 % 상한이 함께 쓰는 하나의 값이다.
 */
function resolveN4Presentation(
  stages: ApiJobTaskStatus['stages'],
): { rows: GroupStates; activeGroup: GroupIndex | null; captionStage: N4ObservedStage | null } {
  const statusOf = (key: N4ObservedStage) => stages?.find((s) => s.key?.toLowerCase() === key)?.status;
  const observed = N4_OBSERVED_STAGE_ORDER.filter((key) => statusOf(key) !== undefined);
  const hasRunning = observed.some((key) => statusOf(key) === 'running');

  if (observed.length >= 2 && hasRunning) {
    const isGroupDone = (group: GroupIndex) => GROUP_STAGES[group].every((key) => statusOf(key) === 'done');
    const isGroupStarted = (group: GroupIndex) => GROUP_STAGES[group].some((key) => ['running', 'done', 'failed'].includes(statusOf(key) ?? ''));
    const activeGroup = ([0, 1, 2] as const).find((group) => !isGroupDone(group) && isGroupStarted(group)) ?? 2;
    // caption 은 진행 중 묶음 안에서 서버가 running(없으면 failed)이라고 한 stage 만 설명한다
    const groupKeys = GROUP_STAGES[activeGroup];
    const captionStage =
      groupKeys.find((key) => statusOf(key) === 'running') ?? groupKeys.find((key) => statusOf(key) === 'failed') ?? null;
    // 건너뛴 앞 묶음은 서버가 모두 done 이라고 한 것만 완료다
    const rows = groupStatesFor(activeGroup).map((state, i) => (state === 'done' && !isGroupDone(i as GroupIndex) ? 'pending' : state));
    return { rows: rows as unknown as GroupStates, activeGroup, captionStage };
  }

  const stage = resolveN4ObservedStage(stages);
  if (!stage) return { rows: ALL_PENDING, activeGroup: null, captionStage: null };
  const activeGroup = GROUP_BY_N4_STAGE[stage];
  return { rows: groupStatesFor(activeGroup), activeGroup, captionStage: stage };
}

function buildStageGroups(states: GroupStates): ProcessingStageGroup[] {
  const single = keepSingleActive(states);
  return STAGE_GROUP_META.map((group, i) => ({ ...group, state: single[i] }));
}

// 전체 실패 안내(Figma 795:4820). 서버 응답에 사용자용 문구가 없어(errorCode 뿐) 실패 단계를 추측하지 않고 이 문구를 쓴다
const N4_ERROR = { sectionLabel: 'TRANSLATION STATUS', title: '번역을 완료하지 못했습니다', description: '번역 처리 중 오류가 발생했습니다.' };

/** 서버가 막았다고 했지만 사유를 읽을 수 없을 때(모르는 값) — 사유를 지어내지 않고 이 한 줄만 둔다 */
const N4_RETRY_BLOCKED_UNKNOWN = '지금은 다시 시도할 수 없습니다.';

/** page.tsx 의 useJobResume 을 N4 오류 화면으로 넘기는 값 */
export interface N4ResumeControl {
  onResume: () => void;
  resumePending: boolean;
  resumeNotice: string | null;
  /** 마지막 409 RETRY_NOT_ALLOWED 의 차단 항목 — 재조회한 JOB-05 에 jobRetry 가 없을 때만 쓴다 */
  rejectedBlocking: JobRetryBlockingItem[] | null;
}

/**
 * N4 전체 실패의 [다시 시도] · 차단 사유(JOB-05 jobRetry · JOB-08). 꺼진 경우(실제 API 모드 — lib/processing/release-scope.ts)는
 * 기존 정책대로 onRetry 를 넘기지 않는다(누를 수 없음 · 사유 없음).
 * - jobRetry.available=true → 누를 수 있다 / false → 누를 수 없고 차단 사유를 보인다 / 없음 → 가능 여부를 정하지 않는다(누를 수 없음).
 *   items[].retryable 은 보지 않는다.
 * - 중단 요청 중에는 누를 수 없다(반대로 재시도 요청 중에는 [중단]을 누를 수 없다 — 아래 abort 처리).
 */
function useN4RetryState(jobId: string, status: ApiJobTaskStatus, isFailed: boolean, resume: N4ResumeControl | undefined, abortPending: boolean) {
  const enabled = isFailed && resume != null && isN4JobResumeEnabled();
  const jobRetry = enabled ? parseJobRetry(status) : ({ kind: 'absent' } as const);
  // jobRetry 가 막았으면 그 사유, jobRetry 가 없으면 직전 409 의 사유(서버가 준 값만)
  const blocking = !enabled ? undefined : jobRetry.kind === 'blocked' ? jobRetry.blocking : jobRetry.kind === 'absent' ? resume?.rejectedBlocking : undefined;
  const hasSectionBlocking = Array.isArray(blocking) && blocking.some((item) => item.sectionId != null);
  // 섹션 번호는 작업의 섹션 순서(SEC-01 sectionOrder)로 보인다 — 섹션 차단이 있을 때만 받는다
  const sectionsQuery = useSectionsQuery(jobId, { enabled: hasSectionBlocking });
  const sectionOrderById = useMemo(() => {
    if (!sectionsQuery.data) return null;
    const map = new Map<number, number>();
    for (const section of [...(sectionsQuery.data.include ?? []), ...(sectionsQuery.data.exclude ?? [])]) {
      if (section.id != null && section.sectionOrder != null) map.set(section.id, section.sectionOrder);
    }
    return map;
  }, [sectionsQuery.data]);

  if (!enabled || !resume) return { onRetry: undefined, retryPending: false, retryNotice: null, retryBlockedLines: undefined };
  let retryBlockedLines: string[] | undefined;
  if (blocking === null) retryBlockedLines = jobRetry.kind === 'blocked' ? [N4_RETRY_BLOCKED_UNKNOWN] : undefined;
  else if (blocking) retryBlockedLines = blocking.length > 0 ? describeJobRetryBlocking(blocking, sectionOrderById) : jobRetry.kind === 'blocked' ? [N4_RETRY_BLOCKED_UNKNOWN] : undefined;
  return {
    onRetry: jobRetry.kind === 'available' && !abortPending ? resume.onResume : undefined,
    retryPending: resume.resumePending,
    retryNotice: resume.resumeNotice,
    retryBlockedLines,
  } satisfies Pick<ProcessingErrorState, 'onRetry' | 'retryPending' | 'retryNotice' | 'retryBlockedLines'>;
}

export function N4ProcessingView({
  jobId,
  status,
  isCompleted = false,
  isFailed = false,
  abort,
  resume,
}: {
  jobId: string;
  status: ApiJobTaskStatus;
  /** N4 전체 실패 [다시 시도](JOB-08) — page.tsx 의 useJobResume 이 넘긴다 */
  resume?: N4ResumeControl;
  /** [중단](API-JOB-07) — page.tsx 의 useJobAbort 가 넘긴다. 처리 중 버튼(Figma 일시 정지 자리)과 전체 실패 화면 [중단]이 같은 값을 쓴다 */
  abort?: ProcessingErrorAbort;
  /** N4 전체 실패(currentStep=N4 && jobStatus=failed) — page.tsx 가 그 조건으로만 넘긴다. 일부 항목 실패만으로는 true 가 아니다 */
  isFailed?: boolean;
  /**
   * 서버가 이미 N4 를 끝냈다(currentStep=N5 응답) — page.tsx 가 N5 로 넘어가기 직전 완료 표시를 하는
   * 동안만 true 로 넘긴다. 그때 status 는 그 N5 응답이다.
   */
  isCompleted?: boolean;
}) {
  // 묶음·caption·표시 % 상한은 이번 poll 의 stages 로만 정한다. status.progress 로 단계를 추정하지 않는다 —
  // 숫자는 hook 이 상한 안에서 따로 올린다.
  const observed = resolveN4Presentation(status.stages);
  // 마지막으로 관측한 시작 상태 — 시작 뒤 다시 미관측인 응답이 와도 준비 중 · 모든 묶음 대기로 돌아가지 않는다(렌더 중 state 조정 패턴)
  const [lastStarted, setLastStarted] = useState<ReturnType<typeof resolveN4Presentation> | null>(null);
  if (observed.activeGroup !== null && observed !== lastStarted && JSON.stringify(observed) !== JSON.stringify(lastStarted)) setLastStarted(observed);
  // 새로고침 전에 이미 시작한 실행 — 준비 중 · 0% 로 되돌리지 않는다. 서버 시작을 관측한 기록(markN4Started)이 있거나,
  // 표시 % 가 0 초과(시작 전에는 0 에서 오르지 않으므로 시작 뒤 값)이면 시작 뒤다. 표시 % 상한은 여기서 정하지 않는다.
  const [resumedStarted] = useState(() => {
    const now = Date.now();
    return hasN4StartMark(jobId, now) || (readDisplayedProgress(n4DisplayedProgressKey(jobId), now)?.value ?? 0) > 0;
  });
  // 시작을 관측하면 기록한다. 이후 미관측(빈 stages · 모두 대기) 응답에서는 지우지 않는다. 새로고침으로 이어받은 시작도
  // 다시 기록한다 — 개발 모드 재마운트의 정리(아래)가 지운 기록이 다음 새로고침에서 비지 않게
  const observedStarted = observed.activeGroup !== null;
  useEffect(() => {
    if (observedStarted || resumedStarted) markN4Started(jobId);
  }, [jobId, observedStarted, resumedStarted]);
  // 화면이 다음 단계로 넘어가거나 새 실행으로 다시 그려지면 지운다(표시 % 의 unmount 정리와 같은 시점)
  useEffect(() => () => clearN4StartMark(jobId), [jobId]);
  const { rows, activeGroup, captionStage } = observed.activeGroup === null && lastStarted ? lastStarted : observed;
  const started = activeGroup !== null || resumedStarted;
  const logStatus = captionStage ? LOG_STATUS_BY_N4_STAGE[captionStage] : started ? LOG_STATUS_UNOBSERVED : LOG_STATUS_NOT_STARTED;
  const displayedProgress = useDisplayedProgress({
    persistKey: n4DisplayedProgressKey(jobId),
    ceiling: activeGroup === null ? DISPLAY_CEILING_NOT_STARTED : DISPLAY_CEILING_BY_GROUP[activeGroup],
    isFrozen: !isCompleted && hasProcessingFailure(status),
    isCompleted,
  });
  const steps = buildStageGroups(isCompleted ? ALL_DONE : rows);
  const retry = useN4RetryState(jobId, status, isFailed, resume, abort?.abortPending ?? false);
  // 재시도 요청 중에는 [중단]을 누를 수 없다 — 같은 작업에 재시도와 중단이 겹쳐 나가지 않게
  const errorAbort: ProcessingErrorAbort | undefined = abort && retry.retryPending ? { ...abort, onAbort: undefined } : abort;

  return (
    <ProcessingStageLayout
      header={{
        // 화면 읽기용 h1 — 공통 작업 헤더(「번역 진행 중」 · job-header.tsx)와 같은 말. 단계 표시(step-nav 「번역 중」)는 따로다
        title: '번역 진행 중',
      }}
      visual={{
        // N2/N4 공용 GIF — 별도 복사본을 만들지 않는다.
        src: '/process/ai-processing.gif',
        overlayTopLabel: 'SOURCE  →  LOCALIZED',
      }}
      log={{
        sectionLabel: 'TRANSLATION LOG',
        heading: isCompleted ? N4_COMPLETION_COPY.logHeading : '지금 처리하는 일',
        status: isCompleted ? undefined : logStatus.status,
        description: isCompleted ? N4_COMPLETION_COPY.logDescription : logStatus.description,
      }}
      steps={steps}
      progressPercent={displayedProgress}
      progressHint={isCompleted ? N4_COMPLETION_COPY.progressHint : N4_AUTO_ADVANCE_NOTICE}
      // 처리 중 [중단] — 완료 표시(isCompleted) 동안은 이미 다음 단계라 누를 수 없다
      abort={isCompleted ? undefined : abort}
      // 부분 실패 항목(unitType·unitId·errorCode)은 내부 진단 정보라 N4 화면에 내지 않는다 — 블록·섹션 오류는 N5 에서 확인한다.
      // 진행 멈춤(hasProcessingFailure)·전체 실패(jobStatus=failed) 판정은 그대로다
      failedItems={[]}
      error={isFailed ? { ...N4_ERROR, ...errorAbort, ...retry } : undefined}
    />
  );
}
