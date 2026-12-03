'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { retryJobTask } from '@/lib/api/pixlate';
import type { ApiJobAsyncTaskItem } from '@/lib/api/n5-schema';
import type { RetryTarget } from '@/lib/n5/adapter';
import { pixlateKeys, refreshN5Snapshot, useN5TaskStatusQuery } from '@/lib/queries/pixlate';

// ─────────────────────────────────────────────────────────────────
// N5 실패 작업 [다시 시도] — API-JOB-06 POST /jobs/{jobId}/tasks/{taskId}/retry.
// 실패 상태가 서버에서 받은 taskId·retryable(RetryTarget)만 쓴다 — blockId·sectionId 로 task 를 찾지 않는다.
//   retryable=false · taskId 없음 → 버튼 비활성
//   누름 → 재시도 요청(버튼 비활성·「다시 시도하는 중…」) → 응답의 새 taskId 를 기존 2초 task 조회로 추적
//   → 끝나면(done·failed·cancelled·목록에서 사라짐) /blocks·/preview 를 한 쌍으로 다시 받고 /tasks 를 갱신한다
//   요청 실패(409 등)·재시도 실패 → 서버가 주는 실패 상태가 그대로 남는다
// 미리보기 갱신 실패·섹션 렌더 실패는 각자의 자리와 상태를 그대로 두고 이 버튼만 같이 쓴다.
// 재시도는 서버에 마지막으로 저장된 입력을 다시 렌더한다(PM 12-02) — 그 칸에 저장하지 않은 초안이 있으면 호출한 자리가 blockedReason 으로 막는다.
// 번역 실패 칸에는 [다시 시도]를 두지 않는다(이후 기능 — n5-panel.tsx). 인페인팅은 재시도 계약이 없어 버튼이 없다.
// ─────────────────────────────────────────────────────────────────

const N5JobIdContext = createContext<string | null>(null);

export function N5TaskRetryProvider({ jobId, children }: { jobId: string; children: ReactNode }) {
  return <N5JobIdContext.Provider value={jobId}>{children}</N5JobIdContext.Provider>;
}

function useN5TaskRetry(target: RetryTarget | null, blocked: boolean, onRetried?: (task: ApiJobAsyncTaskItem) => void) {
  const jobId = useContext(N5JobIdContext);
  const queryClient = useQueryClient();
  const [trackedTaskId, setTrackedTaskId] = useState<number | null>(null);
  const mutation = useMutation({ mutationFn: (taskId: number) => retryJobTask(jobId as string, taskId) });
  const status = useN5TaskStatusQuery(jobId ?? '', trackedTaskId);
  const item = trackedTaskId != null ? status.data?.items?.find((candidate) => candidate.taskId === trackedTaskId) : undefined;
  const finished =
    trackedTaskId != null &&
    status.data != null &&
    (item == null || item.status === 'done' || item.status === 'failed' || item.status === 'cancelled');

  // 끝난 재시도 — 추적을 멈추고(렌더 중 상태 조정) 끝난 시도 번호를 남긴다. 재조회는 아래 effect 가 한 번만 한다
  const [finishedTaskId, setFinishedTaskId] = useState<number | null>(null);
  if (finished && trackedTaskId != null) {
    setFinishedTaskId(trackedTaskId);
    setTrackedTaskId(null);
  }
  useEffect(() => {
    if (finishedTaskId == null || !jobId) return;
    void refreshN5Snapshot(queryClient, jobId).catch(() => {
      void queryClient.invalidateQueries({ queryKey: pixlateKeys.n5Blocks(jobId) });
      void queryClient.invalidateQueries({ queryKey: pixlateKeys.n5Preview(jobId) });
    });
    void queryClient.invalidateQueries({ queryKey: pixlateKeys.tasks(jobId), exact: true });
  }, [finishedTaskId, jobId, queryClient]);

  const busy = mutation.isPending || trackedTaskId != null;
  // blocked — 호출한 자리가 지금 재시도를 막는다(예: 미저장 초안). 재시도는 서버에 저장된 입력만 다시 돌리므로 초안을 저장하지도 보내지도 않는다
  const canRetry = jobId != null && target != null && target.retryable && target.taskId != null && !busy && !blocked;
  const retry = () => {
    if (!canRetry || !target) return;
    mutation.mutate(target.taskId, {
      onSuccess: (task) => {
        if (task.taskId != null) setTrackedTaskId(task.taskId);
        onRetried?.(task);
      },
    });
  };
  return { canRetry, busy, retry, failed: mutation.isError };
}

/** Figma Button Style=Secondary · Size=XS(57:1440) — 24 높이 · 좌우 12 · radius 4 · #eaeaea 선 · 12px Regular #171717 */
const RETRY_BUTTON_CLASS =
  'flex h-6 shrink-0 items-center justify-center rounded-[4px] border px-3 text-[12px] leading-[normal] tracking-[-0.02em] whitespace-nowrap text-[#171717]';
const RETRY_BUTTON_ENABLED_CLASS = 'border-[#eaeaea] bg-white hover:bg-[#f5f5f5]';
/** Figma Button Style=Secondary · Size=XS · State=Disabled(57:1450) — BG/subtle #f5f5f5 면 · 선 없음(높이 유지를 위해 투명 선) · 글자 그대로 · hover 없음 */
const RETRY_BUTTON_DISABLED_CLASS = 'cursor-not-allowed border-transparent bg-[#f5f5f5]';

/** Figma 1244:8238·8444 의 [다시 시도] 버튼 모양 그대로 — 재시도할 수 없으면 비활성 */
export function TaskRetryButton({
  label,
  testId,
  target,
  onRetried,
  blockedReason,
}: {
  label: string;
  testId: string;
  /** 실패 상태가 서버에서 받은 재시도 대상(taskId·retryable). 없으면 비활성 */
  target: RetryTarget | null;
  /** 재시도 요청이 받아들여진 뒤(새 시도) — 같은 칸의 재렌더 추적을 새 taskId 로 잇는 데 쓴다 */
  onRetried?: (task: ApiJobAsyncTaskItem) => void;
  /** 재시도를 막는 사유(있으면 비활성 · title 로 안내). 서버 retryable · taskId · 진행 상태 판단은 그대로 함께 본다 */
  blockedReason?: string | null;
}) {
  const blocked = blockedReason != null;
  const { canRetry, busy, retry, failed } = useN5TaskRetry(target, blocked, onRetried);
  return (
    <button
      type="button"
      data-testid={testId}
      data-retry-state={busy ? 'retrying' : failed ? 'request-failed' : 'idle'}
      data-retry-blocked={blocked || undefined}
      disabled={!canRetry}
      aria-busy={busy || undefined}
      title={canRetry || busy ? undefined : (blockedReason ?? '다시 시도할 수 없습니다.')}
      onClick={(e) => {
        e.stopPropagation();
        retry();
      }}
      className={`${RETRY_BUTTON_CLASS} ${canRetry ? RETRY_BUTTON_ENABLED_CLASS : RETRY_BUTTON_DISABLED_CLASS}`}
    >
      {busy ? '다시 시도하는 중…' : label}
    </button>
  );
}
