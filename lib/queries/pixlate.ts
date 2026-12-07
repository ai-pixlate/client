"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { focusManager, notifyManager, onlineManager, useQueries, useQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { getAuthEpoch } from '@/lib/auth/session-store';
import { aplusCheckPolling, aplusRenderPolling, parseAplusPublicResult } from '@/lib/aplus/public-response';
import { AuthRecoveryError, AuthSessionChangedError } from '@/lib/auth/authorized-request';

import {
  createJob,
  analyzeJob,
  retryAnalyzeJob,
  uploadSourceImages,
  deleteSourceImage,
  reorderSourceImages,
  patchJob,
  cancelJob,
  abortJob,
  resumeJob,
  getSectionDetail,
  getSections,
  updateSectionBucket,
  proceedSections,
  getSourceImages,
  getJob,
  getN5Blocks,
  getN5Preview,
  patchN5Block,
  getJobTasks,
  isJobNotFoundError,
  confirmN5,
  renderStart,
  getDeliverables,
  getValidation,
  createExport,
  createLibraryExport,
  deleteLibraryCard,
  getLibraryExportDownload,
  getExportDownload,
  completeExportDownload,
  saveJob,
  getLibrary,
  getAplusResult,
  getMasterCountries,
  getMasterLanguages,
  getMasterCategories,
  getMasterSalesSites,
  getMasterChannelSpecs,
  getBrands,
  getBrand,
  createBrand,
  getBrandLogos,
  ApiRequestError,
} from '@/lib/api/pixlate';
import type { ApiJobPatch } from '@/lib/api/job-schema';
import type { ApiBrand, ApiBrandCreate } from '@/lib/api/brand-schema';
import {
  clearDisplayedProgress,
  n2DisplayedProgressKey,
  n4DisplayedProgressKey,
} from '@/lib/processing/displayed-progress-storage';
import type { ApiBlockPatch, ApiConfirmRequest, ApiJob, ApiJobTaskStatus, ApiTextBlock } from '@/lib/api/n5-schema';
import { IDEMPOTENT_PATCH_TIMEOUT_MS, type IdempotentPatchRequest } from '@/lib/api/idempotent-patch';
import type { ApiDownloadResponse } from '@/lib/api/n6-schema';
import { sectionBucketMutationOptions } from '@/lib/queries/section-bucket-mutation';
import { shouldRetryQuery } from '@/lib/auth/query-retry';
import {
  ABORT_RETURN_STEP,
  abortRequestResultOf,
  resolveAbortOutcome,
  type AbortFromStep,
  type AbortRecheck,
  type AbortRequestResult,
} from '@/lib/processing/abort-outcome';
import {
  blockingFromErrorBody,
  resolveResumeOutcome,
  resumeRequestResultOf,
  type JobRetryBlockingItem,
  type ResumeRecheck,
  type ResumeRequestResult,
} from '@/lib/processing/job-retry';

/** GET /tasks 재시도 — 404(없는 작업·미소유 작업)는 0회, 그 밖은 전역 정책(인증 최종 실패 0회 · 일반 오류 1회) */
function retryTasksQuery(failureCount: number, error: unknown): boolean {
  if (isJobNotFoundError(error)) return false;
  return shouldRetryQuery(failureCount, error);
}
import type { ApiSection } from '@/lib/api/n3-schema';
import { isN6RenderStatusUnknown, resetN6RenderStatusTracking, resolveN6RenderPhase } from './n6-render-task';
import { isCancelledJob } from '@/lib/api/job-status';
import {
  ANALYZE_RETRY_NOTICE,
  ANALYZE_RETRY_RECHECK_INTERVAL_MS,
  ANALYZE_RETRY_RECHECK_MAX,
  analysisAttemptKey,
  analyzeRetryRequestResultOf,
  analyzeRetryStayedNotice,
  mayHaveStartedAnalysis,
  resolveAnalyzeRetryOutcome,
  type AnalyzeRetryOutcome,
  type AnalyzeRetryRecheck,
  type AnalyzeRetryRequestResult,
} from '@/lib/processing/analyze-retry';
import {
  artifactKeyOf,
  canReuseArtifact,
  mayHaveCompleted,
  n6DownloadFailureOf,
  needsStatusRecheck,
  type N6DownloadFailure,
  type N6StatusRecheck,
} from '@/lib/n6/first-download';
import { isN6FirstDownloadEnabled } from '@/lib/n6/release-scope';
import { assertLibraryBrandScope } from '@/lib/library/adapter';
import type { LibraryDeleteResult } from '@/lib/library/delete';
import { classifyLibraryDownloadFailure, isUsableLibraryDownloadLink, type LibraryDownloadFailure } from '@/lib/library/download';
import { subscribeJobStateConflict } from '@/lib/api/job-state-conflict';

// ─────────────────────────────────────────────
// Query Keys
//
// 5단계: 구 /review·/preview(v3.4.1) 전용이던 review/preview 키는 호출부
// (useReviewQuery/usePreviewQuery)와 함께 제거했다 — N5는 n5Blocks/n5Preview만 쓴다.
//
// 오늘(N1→N6 happy path): 구 status 키(GET /api/jobs/:jobId/status, mockJobState
// 기준)는 tasks 키(GET /jobs/:jobId/tasks, currentStep/userFacingStatus를 서버가
// 그대로 내려줌)로 교체됐다 — page.tsx의 화면 분기도 이 키를 본다. n5Task는
// N5 block 재렌더 task(rerenderTaskId 단건) 전용이라 별도 키로 남겨 둔다 — 같은
// 엔드포인트를 부르지만 polling 중단 조건(특정 taskId 완료 vs currentStep 전환)이
// 달라 캐시를 공유하면 두 refetchInterval이 서로의 조건을 밟는다.
// ─────────────────────────────────────────────

export const pixlateKeys = {
  all: ['pixlate'] as const,
  job: (jobId: string) => ['pixlate', 'job', jobId] as const,
  tasks: (jobId: string) => ['pixlate', 'job', jobId, 'tasks'] as const,
  sections: (jobId: string) => ['pixlate', 'job', jobId, 'sections'] as const,
  // sections 아래에 둔다 — bucket 변경 뒤 sections invalidate가 상세까지 함께 갱신한다
  sectionDetail: (jobId: string, sectionId: number) => ['pixlate', 'job', jobId, 'sections', sectionId] as const,
  sourceImages: (jobId: string) => ['pixlate', 'job', jobId, 'source-images'] as const,
  n5Blocks: (jobId: string) => ['pixlate', 'job', jobId, 'n5-blocks'] as const,
  n5Preview: (jobId: string) => ['pixlate', 'job', jobId, 'n5-preview'] as const,
  /** N6 렌더 진행·실패 중 미리보기 — 같은 GET /preview 이지만 N5 snapshot(n5Blocks 와 한 쌍) 캐시와 섞지 않는다 */
  n6InterimPreview: (jobId: string) => ['pixlate', 'job', jobId, 'n6-interim-preview'] as const,
  n5Task: (jobId: string, taskId: number | null) => ['pixlate', 'job', jobId, 'n5-task', taskId] as const,
  // N3 캐시를 이어받지 않는다 — N4에서 바뀐 warningBadge 등을 N5 진입 시 새로 읽는다
  n5SectionStatus: (jobId: string) => ['pixlate', 'job', jobId, 'n5-section-status'] as const,
  deliverables: (jobId: string) => ['pixlate', 'job', jobId, 'deliverables'] as const,
  validation: (jobId: string) => ['pixlate', 'job', jobId, 'validation'] as const,
  /** 보관함 전체 무효화용 앞부분 키 — 전체 · 브랜드별 목록이 모두 이 아래다 */
  library: () => ['pixlate', 'library'] as const,
  libraryList: (brandId: number | null) => ['pixlate', 'library', 'list', brandId ?? 'all'] as const,
  masterCountries: () => ['pixlate', 'master', 'countries'] as const,
  masterLanguages: () => ['pixlate', 'master', 'languages'] as const,
  masterCategories: () => ['pixlate', 'master', 'categories'] as const,
  masterChannelSpecs: () => ['pixlate', 'master', 'channel-specs'] as const,
  masterSalesSites: () => ['pixlate', 'master', 'sales-sites'] as const,
  brands: () => ['pixlate', 'brands'] as const,
  /** A+ 결과 판(GET /jobs/{jobId}/aplus) — 계정이 바뀌면 app/providers.tsx 가 캐시 전체를 비운다 */
  aplusResult: (jobId: string) => ['pixlate', 'job', jobId, 'aplus'] as const,
  brand: (brandId: number) => ['pixlate', 'brands', brandId] as const,
  brandLogos: (brandId: number) => ['pixlate', 'brands', brandId, 'logos'] as const,
};

// ─────────────────────────────────────────────
// N1 — job 생성 + 분석 시작
//
// CLAUDE.md 원칙: 작업 생성만으로 분석이 자동 시작되지 않는다 — 생성과 처리
// 시작은 각 API 흐름을 따른다. useAnalyzeJobMutation은 jobId를 hook 생성
// 시점이 아니라 mutate(jobId) 호출 시점에 받는다 — N1은 createJob이 성공해야
// jobId를 알 수 있기 때문이다(다른 N3~N5 mutation처럼 jobId를 hook 인자로
// 고정할 수 없다).
// ─────────────────────────────────────────────

export function useCreateJobMutation() {
  return useMutation({
    mutationFn: ({ brandId, idempotencyKey, extraBody }: { brandId: string; idempotencyKey?: string; extraBody?: { salesSite?: string } }) =>
      createJob(brandId, { idempotencyKey, extraBody }),
  });
}

// N1 원본 업로드·삭제·재정렬과 N1 값 세팅도 createJob 이후에야 jobId를 알 수 있어
// useAnalyzeJobMutation처럼 mutate 시점에 jobId를 받는다.

export function useUploadSourceImagesMutation() {
  return useMutation({
    mutationFn: ({ jobId, files }: { jobId: string; files: File[] }) => uploadSourceImages(jobId, files),
  });
}

export function useDeleteSourceImageMutation() {
  return useMutation({
    mutationFn: ({ jobId, sourceImageId }: { jobId: string; sourceImageId: number }) =>
      deleteSourceImage(jobId, sourceImageId),
  });
}

export function useReorderSourceImagesMutation() {
  return useMutation({
    mutationFn: ({ jobId, order }: { jobId: string; order: number[] }) => reorderSourceImages(jobId, order),
  });
}

export function usePatchJobMutation() {
  return useMutation({
    mutationFn: ({ jobId, payload }: { jobId: string; payload: ApiJobPatch }) => patchJob(jobId, payload),
  });
}

export function useCancelJobMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => cancelJob(jobId),
    // 저장된 작업을 취소하면 보관함 카드도 사라진다
    onSuccess: () => queryClient.invalidateQueries({ queryKey: pixlateKeys.library() }),
  });
}

export function useAnalyzeJobMutation() {
  return useMutation({
    mutationFn: (jobId: string) => analyzeJob(jobId),
    // 새 N2 실행 — 이전 실행이 남긴 표시 % 를 이어받지 않는다(displayed-progress-storage.ts)
    onSuccess: (_data, jobId) => clearDisplayedProgress(n2DisplayedProgressKey(jobId)),
  });
}

// ─────────────────────────────────────────────
// N2 / N4 / N6 — 비동기 처리 진행 polling (API-JOB-05, GET /jobs/:jobId/tasks)
//
// 폴링 주기 2초(계약 그대로). currentStep이 N2·N4(진행 중 단계)면 무조건
// polling한다 — N1/N3/N5는 사용자 조작을 기다리는 정적 단계라 계속 찔러볼
// 필요가 없다. N6은 그 자체는 정적 단계지만, confirm이 자동 등록한 현재 최종
// render task(n6-render-task.ts selectN6RenderTask)가 진행 중이거나 아직 1건으로
// 관측되지 않았을 때만 계속 polling한다(관측 못 한 상태는 상한까지만). currentStep이
// 바뀌면(N2→N3, N4→N5) page.tsx가 그 값을 보고 다음 화면을 그대로 렌더한다 —
// FE가 별도로 "다음 단계 진입"을 계산하지 않는다(userFacingStatus/currentStep은
// 서버 응답 그대로 쓴다).
// ─────────────────────────────────────────────

export {
  selectN6RenderTask,
  resolveN6RenderPhase,
  isN6RenderStatusUnknown,
  resetN6RenderStatusTracking,
  N6_TASK_UNRESOLVED_LIMIT_MS,
  type N6RenderTaskSelection,
  type N6RenderPhase,
} from './n6-render-task';

/**
 * N6 에서 /tasks 를 계속 다시 물어야 하는가 — 현재 최종 렌더가 진행 중이거나, 아직 확인되지 않았을 때
 * (0건 · 여러 건 · 작업 상태와 어긋남 — n6-render-task.ts resolveN6RenderPhase). 저장 대기 · 완료 · 실패는 멈춘다
 */
function shouldPollN6Tasks(data: ApiJobTaskStatus, jobId: string): boolean {
  const phase = resolveN6RenderPhase(data, jobId);
  return phase.kind === 'rendering' || phase.kind === 'unresolved';
}

export function useJobTasksQuery(jobId: string, options: { polling?: boolean } = {}) {
  const { polling = false } = options;

  return useQuery({
    queryKey: pixlateKeys.tasks(jobId),
    queryFn: () => getJobTasks(jobId),
    enabled: !!jobId,
    retry: retryTasksQuery,
    refetchInterval: polling
      ? (query) => {
          // 작업이 없거나 접근할 수 없음(404) — 종료 상태다. 같은 404 를 2초마다 다시 묻지 않는다
          if (isJobNotFoundError(query.state.error)) return false;
          const data = query.state.data;
          if (!data) return 2_000; // 첫 응답 대기 중
          // 취소된 작업(구 서버 archived · 새 서버 cancelled)은 종료 상태다 — currentStep 이 N2·N4 에 남아 있어도 다시 묻지 않는다
          if (isCancelledJob(data)) return false;
          // N2·N4 전체 실패(jobStatus=failed)는 종료 상태라 폴링을 멈춘다
          if ((data.currentStep === 'N2' || data.currentStep === 'N4') && data.jobStatus === 'failed') return false;
          if (data.currentStep === 'N2' || data.currentStep === 'N4') return 2_000;
          if (data.currentStep === 'N6') {
            // 0건·여러 건이 상한을 넘게 이어지면 멈춘다(n6-render-task.ts N6_TASK_UNRESOLVED_LIMIT_MS) — 이후는 [다시 확인]으로만 재조회
            if (isN6RenderStatusUnknown(jobId, data, query.state.dataUpdatedAt)) return false;
            return shouldPollN6Tasks(data, jobId) ? 2_000 : false;
          }
          return false;
        }
      : false,
  });
}

// ─────────────────────────────────────────────
// 취소된 작업의 409 — 변경 요청이 409 INVALID_STATE · RETRY_NOT_ALLOWED 로 끝나면(lib/api/job-state-conflict.ts 신호)
// JOB-05 를 서버에서 다시 받아 tasks cache 에 넣는다. 취소(archived · cancelled)인지는 이 재조회 결과로만 정한다.
// - 취소면: 같은 cache 를 보는 page.tsx 가 편집 화면 대신 「취소된 작업입니다」를 그린다. N1(tasks 화면이 없음)은 onCancelled 로 옮긴다.
// - 취소가 아니면: 받은 서버 값만 cache 에 넣고 아무것도 하지 않는다 — 각 화면의 기존 409 처리가 그대로 보인다.
// - 재조회가 실패하면: 아무것도 바꾸지 않는다(취소로 추정하지 않음 · cache 를 지우거나 보관함으로 옮기지 않음).
// 같은 작업의 재조회가 진행 중이면 새 신호는 그 결과를 함께 쓴다(요청을 겹쳐 보내지 않는다).
// ─────────────────────────────────────────────

export function useJobCancellationRecheck(jobId: string | null, onCancelled?: () => void) {
  const queryClient = useQueryClient();
  const onCancelledRef = useRef(onCancelled);
  useEffect(() => {
    onCancelledRef.current = onCancelled;
  }, [onCancelled]);

  useEffect(() => {
    if (!jobId) return;
    let inFlight = false;
    let disposed = false;
    const unsubscribe = subscribeJobStateConflict((conflictJobId) => {
      if (conflictJobId !== jobId || inFlight) return;
      inFlight = true;
      getJobTasks(jobId)
        .then((data) => {
          if (disposed) return;
          queryClient.setQueryData(pixlateKeys.tasks(jobId), data);
          if (isCancelledJob(data)) onCancelledRef.current?.();
        })
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [jobId, queryClient]);
}

// ─────────────────────────────────────────────
// N2·N4 오류 화면 [중단] — 처리 중단·직전 화면 복귀 (API-JOB-07, POST /jobs/:jobId/abort)
//
// 1. 같은 화면의 연속 클릭은 ref 로 막는다(상태 갱신 전에 들어오는 두 번째 클릭 포함).
// 2. 보내기 전에 진행 중인 tasks 조회를 끊는다 — 중단 전에 출발한 응답이 늦게 와 복귀한 화면을 처리 단계로 되돌리지 않게.
// 3. 결과와 관계없이(성공·409·응답 유실·5xx) JOB-05 를 서버에서 다시 받아 tasks cache 에 넣는다. 받기 직전에 한 번 더 끊는다
//    (요청 중 창 focus 등으로 출발한 조회는 중단 처리 전 상태일 수 있다). 재조회 실패는 cache 를 건드리지 않는다.
// 4. 화면 전환은 page.tsx 가 갱신된 currentStep 을 그대로 그려서 일어난다 — 여기서 라우팅하거나 단계를 만들지 않는다.
//    서버가 이전 단계(N1·N3)면 섹션·작업·원본 조회를 무효화해 그 화면이 서버 정본을 새로 받게 한다(상태를 초기화하지 않는다).
// 5. 서버가 아직 같은 단계이거나 재조회에 실패하면 오류 화면에 머물고 안내만 둔다(lib/processing/abort-outcome.ts).
// 계정 전환·로그아웃(AuthSessionChangedError)은 응답을 버린다 — 화면은 이미 이동 중이라 안내·재조회를 하지 않는다.
// 작업 취소(DELETE /jobs/:jobId)와 다르다 — 이 hook 은 cancelJob 을 부르지 않는다.
// ─────────────────────────────────────────────

function httpStatusOf(error: unknown): number | null {
  return error instanceof ApiRequestError ? error.status : null;
}

export function useJobAbort(jobId: string) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  const abort = useCallback(
    async (from: AbortFromStep) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      setPending(true);
      setNotice(null);
      const tasksKey = pixlateKeys.tasks(jobId);
      try {
        await queryClient.cancelQueries({ queryKey: tasksKey });
        let request: AbortRequestResult;
        try {
          await abortJob(jobId);
          request = 'ok';
        } catch (error) {
          if (error instanceof AuthSessionChangedError) return;
          request = error instanceof AuthRecoveryError ? 'auth' : abortRequestResultOf(httpStatusOf(error));
        }

        await queryClient.cancelQueries({ queryKey: tasksKey });
        let recheck: AbortRecheck;
        try {
          const data = await getJobTasks(jobId);
          // N6 → N5 복귀는 tasks 를 넣는 순간 N5 화면이 열린다 — 그 전에 이전 N5·N6 캐시를 비워 N5 가 서버 정본을 새로 받게 한다
          if (from === 'N6' && data.currentStep === ABORT_RETURN_STEP.N6 && !isCancelledJob(data)) clearCachesForN5Return(queryClient, jobId);
          queryClient.setQueryData(tasksKey, data);
          recheck = { kind: 'status', currentStep: data.currentStep, isCancelled: isCancelledJob(data) };
        } catch (error) {
          if (error instanceof AuthSessionChangedError) return;
          if (isJobNotFoundError(error)) {
            // 없는 작업 — page 의 tasks 조회가 다시 받아 「작업을 찾을 수 없음」을 그린다
            await queryClient.invalidateQueries({ queryKey: tasksKey });
            recheck = { kind: 'not-found' };
          } else {
            recheck = { kind: 'failed' };
          }
        }

        const outcome = resolveAbortOutcome(from, request, recheck);
        // N6 → N5 는 재조회 직후(위) 캐시를 비웠다 — N5 가 열리며 JOB-05(refetchOnMount) · /blocks · /preview · 섹션을 새로 받는다
        if (outcome.kind === 'returned' && from !== 'N6') {
          // 이전 단계 화면이 서버 정본을 새로 받는다 — N3 섹션(포함·제외·revision) · N1 작업 입력값·원본
          void queryClient.invalidateQueries({ queryKey: pixlateKeys.sections(jobId) });
          void queryClient.invalidateQueries({ queryKey: pixlateKeys.job(jobId), exact: true });
          void queryClient.invalidateQueries({ queryKey: pixlateKeys.sourceImages(jobId) });
        } else if (outcome.kind === 'stayed' || outcome.kind === 'unverified') {
          setNotice(outcome.notice);
        }
      } finally {
        inFlightRef.current = false;
        setPending(false);
      }
    },
    [jobId, queryClient],
  );

  return { abort, pending, notice };
}

// ─────────────────────────────────────────────
// N4 오류 작업 단위 재시도 (API-JOB-08 POST /jobs/{jobId}/resume) — BE PR #157 합의 계약 · 실서버 배포 미확인(lib/processing/release-scope.ts)
//
// useJobAbort 와 같은 구조다: 요청 → JOB-05 재조회 → 재조회 currentStep · jobStatus 로 결과를 정한다(lib/processing/job-retry.ts).
// - 중복 요청은 inFlight 로 막는다. 멱등성이 계약에 없어 자동 재전송하지 않는다(응답 유실도 재조회로만 판단).
// - 계정 전환(AuthSessionChangedError)이면 이전 요청 결과를 화면에 넣지 않고 끝낸다.
// - N4 처리 중으로 돌아가면 새 실행이다 — 이전 실행의 표시 진행률(sessionStorage)을 지우고 runKey 를 올려 N4 화면을 새로 그린다.
// - 409 RETRY_NOT_ALLOWED 의 details.blocking 은 재조회한 JOB-05 에 jobRetry 가 없을 때 화면이 차단 사유로 쓴다.
// ─────────────────────────────────────────────

export function useJobResume(jobId: string) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** 마지막 409 RETRY_NOT_ALLOWED 의 차단 항목(읽을 수 없으면 null). 새 요청을 시작하면 지운다 */
  const [rejectedBlocking, setRejectedBlocking] = useState<JobRetryBlockingItem[] | null>(null);
  /** N4 새 실행마다 1 씩 오른다 — N4 화면 key 로 써서 이전 실행의 표시 상태를 이어받지 않는다 */
  const [runKey, setRunKey] = useState(0);
  const inFlightRef = useRef(false);

  const resume = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setPending(true);
    setNotice(null);
    setRejectedBlocking(null);
    const tasksKey = pixlateKeys.tasks(jobId);
    try {
      await queryClient.cancelQueries({ queryKey: tasksKey });
      let request: ResumeRequestResult;
      let blocking: JobRetryBlockingItem[] | null = null;
      try {
        await resumeJob(jobId);
        request = 'accepted';
      } catch (error) {
        if (error instanceof AuthSessionChangedError) return;
        if (error instanceof AuthRecoveryError) {
          request = 'auth';
        } else {
          const body = error instanceof ApiRequestError ? error.body : null;
          const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
          request = resumeRequestResultOf(httpStatusOf(error), typeof code === 'string' ? code : null);
          if (request === 'not-allowed') blocking = blockingFromErrorBody(body);
        }
      }

      await queryClient.cancelQueries({ queryKey: tasksKey });
      let recheck: ResumeRecheck;
      try {
        const data = await getJobTasks(jobId);
        recheck = { kind: 'status', currentStep: data.currentStep, jobStatus: data.jobStatus, isCancelled: isCancelledJob(data) };
        // 새 N4 실행 — tasks 를 넣어 처리 화면이 다시 그려지기 전에 이전 실행의 표시 % 를 지우고 화면 key 를 바꾼다
        if (resolveResumeOutcome(request, recheck).kind === 'restarted') {
          clearDisplayedProgress(n4DisplayedProgressKey(jobId));
          setRunKey((k) => k + 1);
        }
        queryClient.setQueryData(tasksKey, data);
      } catch (error) {
        if (error instanceof AuthSessionChangedError) return;
        if (isJobNotFoundError(error)) {
          await queryClient.invalidateQueries({ queryKey: tasksKey });
          recheck = { kind: 'not-found' };
        } else {
          recheck = { kind: 'failed' };
        }
      }

      const outcome = resolveResumeOutcome(request, recheck);
      if (outcome.kind === 'stayed' || outcome.kind === 'unverified') {
        setNotice(outcome.notice);
        if (request === 'not-allowed') setRejectedBlocking(blocking);
      }
    } finally {
      inFlightRef.current = false;
      setPending(false);
    }
  }, [jobId, queryClient]);

  return { resume, pending, notice, rejectedBlocking, runKey };
}

// ─────────────────────────────────────────────
// N2 전체 분석 실패 [다시 시도] — 분석 시작(API-ANL-01 POST /analyze · 요청 본문 없음 · lib/processing/analyze-retry.ts).
// useJobResume 과 같은 잠금: 처리기 안 ref 로 겹친 호출을 막고, 요청·재조회가 끝날 때까지 pending 을 유지한다(page 는 그동안 polling 을 멈춘다).
// - 202 뒤 JOB-05 를 다시 받는다. 아직 이전 실패(같은 분석 시도)가 보이면 잠금을 풀지 않고 2초 간격으로 몇 번 더 받는다 —
//   새 시도가 진행 중 · 다시 실패 · 다른 단계 · 취소 중 하나가 보이면 그 상태로 풀고, 끝내 같으면 안내와 함께 푼다(영구 잠금 없음).
// - 응답 유실 · 5xx 도 같다(접수 여부를 모르므로 ANL-01 을 다시 보내지 않고 상태부터 본다). 400 · 409 는 한 번 재조회 뒤 안내와 함께 푼다.
// - 재조회가 실패하면 tasks query 를 무효화해 기존 조회 재시도에 맡기고, 안내와 함께 푼다.
// failed 상태를 받았다고 ANL-01 을 스스로 다시 보내지 않는다 — 요청은 사용자가 누를 때 한 번뿐이다.
// ─────────────────────────────────────────────

export function useJobAnalyzeRetry(jobId: string) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** N2 새 실행마다 1 씩 오른다 — N2 화면 key 로 써서 이전 실행의 표시 상태를 이어받지 않는다 */
  const [runKey, setRunKey] = useState(0);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const retry = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setPending(true);
    setNotice(null);
    const tasksKey = pixlateKeys.tasks(jobId);
    // 지금 보이는 실패의 분석 시도 — 다시 받은 응답이 새 시도인지 이것과 비교한다
    const baselineAttemptKey = analysisAttemptKey(queryClient.getQueryData<ApiJobTaskStatus>(tasksKey));
    try {
      await queryClient.cancelQueries({ queryKey: tasksKey });
      let request: AnalyzeRetryRequestResult;
      try {
        await retryAnalyzeJob(jobId);
        request = 'accepted';
      } catch (error) {
        if (error instanceof AuthSessionChangedError) return;
        request = error instanceof AuthRecoveryError ? 'auth' : analyzeRetryRequestResultOf(httpStatusOf(error));
      }

      let outcome: AnalyzeRetryOutcome = { kind: 'unverified' };
      for (let attempt = 0; ; attempt += 1) {
        if (!mountedRef.current) return;
        await queryClient.cancelQueries({ queryKey: tasksKey });
        let recheck: AnalyzeRetryRecheck;
        try {
          const data = await getJobTasks(jobId);
          recheck = {
            kind: 'status',
            currentStep: data.currentStep,
            jobStatus: data.jobStatus,
            isCancelled: isCancelledJob(data),
            attemptKey: analysisAttemptKey(data),
          };
          outcome = resolveAnalyzeRetryOutcome(baselineAttemptKey, recheck);
          // 새 N2 실행 — tasks 를 넣어 화면이 다시 그려지기 전에 이전 실행의 표시 % 를 지우고 화면 key 를 바꾼다
          if (outcome.kind === 'restarted' || outcome.kind === 'failed-again') {
            clearDisplayedProgress(n2DisplayedProgressKey(jobId));
            setRunKey((k) => k + 1);
          }
          queryClient.setQueryData(tasksKey, data);
        } catch (error) {
          if (error instanceof AuthSessionChangedError) return;
          if (isJobNotFoundError(error)) {
            await queryClient.invalidateQueries({ queryKey: tasksKey });
            outcome = { kind: 'server-moved' };
          } else {
            // 기존 조회 재시도(retryTasksQuery)에 맡긴다 — 잠금은 안내와 함께 푼다
            void queryClient.invalidateQueries({ queryKey: tasksKey });
            outcome = { kind: 'unverified' };
          }
        }
        if (outcome.kind !== 'previous-failure' || !mayHaveStartedAnalysis(request) || attempt >= ANALYZE_RETRY_RECHECK_MAX) break;
        await new Promise((resolve) => setTimeout(resolve, ANALYZE_RETRY_RECHECK_INTERVAL_MS));
      }

      if (!mountedRef.current) return;
      if (outcome.kind === 'previous-failure') setNotice(analyzeRetryStayedNotice(request));
      else if (outcome.kind === 'unverified') setNotice(request === 'auth' ? ANALYZE_RETRY_NOTICE.auth : ANALYZE_RETRY_NOTICE.unverified);
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setPending(false);
    }
  }, [jobId, queryClient]);

  return { retry, pending, notice, runKey };
}

/**
 * N6 [중단] → N5 복귀 직전에 비우는 캐시. 남겨 두면 N5 가 확정 전 /blocks·/preview·섹션(번역문·layoutAdjust·포함·제외·revision·
 * 규칙 검사·미리보기 상태)을 서버 정본 대신 그릴 수 있고, 다시 확정했을 때 이전 최종 렌더의 산출물·규격 검사·실패 상태가 섞일 수 있다.
 * invalidate 가 아니라 remove 다 — 다시 받기 전 이전 값을 잠깐이라도 그리지 않는다. N5 편집 초안은 N5 화면 메모리에만 있어 N6 에 있는 동안 이미 없다.
 */
function clearCachesForN5Return(queryClient: QueryClient, jobId: string): void {
  for (const queryKey of [
    pixlateKeys.n5Blocks(jobId),
    pixlateKeys.n5Preview(jobId),
    pixlateKeys.n5SectionStatus(jobId),
    // 섹션 목록·상세(sectionDetail 은 sections 아래 key)
    pixlateKeys.sections(jobId),
    // N5 블록 재렌더 task 추적(n5Task(jobId, taskId) 전부)
    ['pixlate', 'job', jobId, 'n5-task'] as const,
    pixlateKeys.n6InterimPreview(jobId),
    pixlateKeys.deliverables(jobId),
    pixlateKeys.validation(jobId),
  ]) {
    queryClient.removeQueries({ queryKey });
  }
  void queryClient.invalidateQueries({ queryKey: pixlateKeys.job(jobId), exact: true });
  resetN6RenderStatusTracking(jobId);
}

// ─────────────────────────────────────────────
// N3 → N4 — 이대로 진행 (API-SEC-04, POST /jobs/:jobId/sections/proceed)
// ─────────────────────────────────────────────

export function useSectionProceedMutation(jobId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => proceedSections(jobId),
    onSuccess: () => {
      // 새 N4 실행 — 이전 실행이 남긴 표시 % 를 이어받지 않는다(displayed-progress-storage.ts)
      clearDisplayedProgress(n4DisplayedProgressKey(jobId));
      queryClient.invalidateQueries({ queryKey: pixlateKeys.tasks(jobId) });
    },
  });
}

// ─────────────────────────────────────────────
// N3 — 섹션 목록 조회
// ─────────────────────────────────────────────

export function useSectionsQuery(jobId: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: pixlateKeys.sections(jobId),
    queryFn: () => getSections(jobId),
    enabled: !!jobId && (options.enabled ?? true),
  });
}

/** 선택한 섹션 1개의 상세(판정 근거). 카드마다 호출하지 않는다(N+1 금지) — N3 가운데 패널 전용. */
export function useSectionDetailQuery(jobId: string, sectionId: number | null) {
  return useQuery({
    queryKey: pixlateKeys.sectionDetail(jobId, sectionId ?? -1),
    queryFn: () => getSectionDetail(jobId, sectionId!),
    enabled: !!jobId && sectionId != null,
  });
}

/**
 * N1 소스 이미지 목록 (x-screen: N1, N3 재사용 가능). 아직 어떤 화면에도
 * 연결하지 않았다 — fileUrl이 presigned(5분 만료)라 이 query 응답 범위
 * 안에서만 쓰고 별도로 영구 저장하지 않는다.
 */
export function useSourceImagesQuery(jobId: string) {
  return useQuery({
    queryKey: pixlateKeys.sourceImages(jobId),
    queryFn: () => getSourceImages(jobId),
    enabled: !!jobId,
  });
}

/**
 * 기존 작업의 N1 복원(N2 [중단] 복귀 등)에 쓰는 세 조회 — JOB-05(단계 확인) · JOB-03(N1 입력값) · SRC-01(원본 목록).
 * cache 가 새것으로 남아 있어도(staleTime) 화면을 열 때마다 서버에서 다시 받는다 — 복원 초기값은 중단 뒤의 서버 정본이어야 한다.
 * 같은 key 를 다른 화면과 함께 쓴다(polling 하지 않는다).
 */
export function useN1RestoreQueries(jobId: string) {
  return useQueries({
    queries: [
      { queryKey: pixlateKeys.tasks(jobId), queryFn: () => getJobTasks(jobId), retry: retryTasksQuery, refetchOnMount: 'always' as const },
      { queryKey: pixlateKeys.job(jobId), queryFn: () => getJob(jobId), refetchOnMount: 'always' as const },
      { queryKey: pixlateKeys.sourceImages(jobId), queryFn: () => getSourceImages(jobId), refetchOnMount: 'always' as const },
    ],
  });
}

// ─────────────────────────────────────────────
// N5 — 실제 계약(v3.4.2) 조회.
// ─────────────────────────────────────────────

/**
 * N3·N5 헤더(targetCountry/targetLanguage)와 N6 ✕ 의 저장 여부(isSaved)용 job 조회.
 * enabled=false 면 같은 key 의 cache 만 읽고 요청하지 않는다(페이지가 N6 에서만 켠다).
 */
export function useJobQuery(jobId: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: pixlateKeys.job(jobId),
    queryFn: () => getJob(jobId),
    enabled: !!jobId && (options.enabled ?? true),
  });
}

// /blocks·/preview 는 지문 A·B 를 맞춰 보는 한 쌍이다. 탭 복귀(focus)·재연결 때 두 query 가 따로 다시 받으면 새 /blocks 가 먼저 와
// 「새 blocks + 이전 preview」(A≠B) 중간 조합이 그려진다 — 재렌더 중이면 편집한 섹션이 수정 전 서버 이미지로 잠깐 바뀐다.
// 그래서 두 query 의 자동 focus·재연결 재조회는 끄고, useN5SnapshotFocusRefresh 가 한 쌍으로 다시 받는다(refreshN5Snapshot)
export function useN5BlocksQuery(jobId: string) {
  return useQuery({
    queryKey: pixlateKeys.n5Blocks(jobId),
    queryFn: () => getN5Blocks(jobId),
    enabled: !!jobId,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export function useN5PreviewQuery(jobId: string) {
  return useQuery({
    queryKey: pixlateKeys.n5Preview(jobId),
    queryFn: () => getN5Preview(jobId),
    enabled: !!jobId,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/**
 * N6 최종 렌더 진행·실패 중 좌측 뷰어 미리보기(BE 11-26 — 기존 GET /preview 를 N6 에서도 요청 가능, 신규 API 없음).
 * 최종 렌더가 끝나면 enabled=false 로 더 받지 않고, 화면도 이 값을 쓰지 않는다(늦게 온 응답이 최종 산출물을 덮지 않는다).
 * 진입 때마다 새로 받는다(presigned URL · N5 에서 바뀐 구성). 렌더 중 미리보기는 바뀌지 않으므로 polling 하지 않는다
 */
export function useN6InterimPreviewQuery(jobId: string, { enabled }: { enabled: boolean }) {
  return useQuery({
    queryKey: pixlateKeys.n6InterimPreview(jobId),
    queryFn: () => getN5Preview(jobId),
    enabled: !!jobId && enabled,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}

/**
 * 탭 복귀(focus)·재연결 때 /blocks·/preview 를 한 쌍으로 다시 받는다. 기존 자동 재조회와 같은 조건(기본 staleTime 이 지난 경우)에서만
 * 부르고, 받은 쌍은 publishN5Snapshot 이 한 번에 넣는다(그 사이 저장이 성공했으면 넣지 않는다).
 */
export function useN5SnapshotFocusRefresh(jobId: string) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!jobId) return;
    const refreshIfStale = () => {
      const staleTime = queryClient.getDefaultOptions().queries?.staleTime;
      const staleMs = typeof staleTime === 'number' ? staleTime : 0;
      const updatedAt = Math.min(
        queryClient.getQueryState(pixlateKeys.n5Blocks(jobId))?.dataUpdatedAt ?? 0,
        queryClient.getQueryState(pixlateKeys.n5Preview(jobId))?.dataUpdatedAt ?? 0,
      );
      if (updatedAt === 0 || Date.now() - updatedAt < staleMs) return;
      void refreshN5Snapshot(queryClient, jobId).catch(() => {
        // 실패하면 기존 자동 재조회처럼 다시 받는다(화면 캐시는 그대로 두고 다음 계기를 기다리지 않는다)
        void queryClient.invalidateQueries({ queryKey: pixlateKeys.n5Preview(jobId) });
        void queryClient.invalidateQueries({ queryKey: pixlateKeys.n5Blocks(jobId) });
      });
    };
    const offFocus = focusManager.subscribe((focused) => {
      if (focused) refreshIfStale();
    });
    const offOnline = onlineManager.subscribe((online) => {
      if (online) refreshIfStale();
    });
    return () => {
      offFocus();
      offOnline();
    };
  }, [jobId, queryClient]);
}

// ─────────────────────────────────────────────
// N5 — 번역문 수정 (실제 계약 v3.4.2, PATCH /jobs/:jobId/blocks/:blockId)
//
// 4단계: revision 낙관적 잠금 + 재렌더 task polling. 성공 시 서버가 반환한
// block(트랜스1·revision·charCount — overflow/autoAdjust는 재렌더 전이라
// 아직 이전 값)으로 n5Blocks 캐시를 갱신한다. 409는 여기서 처리하지 않는다 —
// mutateAsync가 그대로 던지는 에러(ApiRequestError)를 호출부(TranslationEditor)가
// 잡아 lib/n5/adapter.ts의 parseApiError/isRevisionConflict로 판별한다.
// ─────────────────────────────────────────────

export function usePatchN5BlockMutation(jobId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    // 요청 기록(lib/api/idempotent-patch.ts)의 대상 · 키 · 본문을 그대로 보낸다 — 결과 불명 뒤 재전송도 같은 기록이다
    mutationFn: ({ request }: { request: IdempotentPatchRequest<ApiBlockPatch> }) =>
      patchN5Block(jobId, request.targetId, request.body, { idempotencyKey: request.key, timeoutMs: IDEMPOTENT_PATCH_TIMEOUT_MS }),
    onSuccess: ({ data: response, replayed }) => {
      // 성공한 저장만 경계를 만든다(실패·409 는 onSuccess 가 아니다) — 이 저장 전에 시작한 snapshot 은 이 값을 덮지 못한다
      markN5SnapshotBoundary(jobId);
      // 재생 응답의 block 은 최초 요청 때 값이라 그 뒤 저장을 되돌릴 수 있다 — 캐시를 덮지 않고 호출부가 서버를 다시 조회한다
      const updated = response.block;
      if (!updated || replayed) return;
      queryClient.setQueryData<ApiTextBlock[]>(pixlateKeys.n5Blocks(jobId), (prev) =>
        prev ? prev.map((b) => (b.id === updated.id ? mergePatchedBlockIntoSnapshot(b, updated) : b)) : prev,
      );
    },
  });
}

/**
 * PATCH 응답 block 을 화면 /blocks 캐시에 넣는다 — 번역문·revision·signals·layoutAdjust 등 block 값은 응답 그대로 쓰고,
 * sectionInputFingerprint(지문 A)만 캐시에 있던 값을 둔다.
 * 응답의 A 는 그 저장 직후 섹션 입력이다. 이 한 block 에만 새 A 를 넣으면 같은 섹션의 다른 block(이전 A)과 섞여 섹션 A 가
 * inconsistent 가 되고, 화면이 local-typeset 에서 이전 서버 이미지로 바뀐다. 새 A 는 /blocks·/preview 를 함께 다시 받은 snapshot
 * (publishN5Snapshot)으로만 넘어간다. FE 가 지문을 계산하거나 만들지 않는다 — 서버가 준 이전 값을 화면 snapshot 동안 유지할 뿐이다.
 * 저장 장벽 판정은 이 캐시가 아니라 새로 받은 /blocks·/preview 와 PATCH 응답 block 을 쓴다(n5-panel.tsx).
 */
export function mergePatchedBlockIntoSnapshot(cached: ApiTextBlock, patched: ApiTextBlock): ApiTextBlock {
  if (!('sectionInputFingerprint' in cached)) return patched;
  return { ...patched, sectionInputFingerprint: cached.sectionInputFingerprint };
}

/** N5 화면 snapshot — 같은 시점에 받은 /blocks·/preview 한 쌍. seq 는 받기 시작한 순서(늦게 시작한 쌍이 더 새 값이다) */
export interface N5Snapshot {
  blocks: Awaited<ReturnType<typeof getN5Blocks>>;
  preview: Awaited<ReturnType<typeof getN5Preview>>;
  seq: number;
  /** 받기 시작할 때의 인증 세대 — 그 사이 계정·세션이 바뀌었으면 화면 캐시에 넣지 않는다 */
  epoch: number;
}

let n5SnapshotSeq = 0;
const publishedN5SnapshotSeq = new Map<string, number>();
/** 마지막으로 성공한 block 저장(PATCH)의 순번 — 같은 카운터를 쓴다 */
const n5SnapshotBoundarySeq = new Map<string, number>();

/**
 * 성공한 block 저장(번역문·번역문+배치·배치만 — 모두 usePatchN5BlockMutation)이 화면 /blocks 캐시를 바꾼 순간을 표시한다.
 * 이보다 먼저 시작한 snapshot 은 PATCH 전 서버 값이라 화면에 넣지 않는다(publishN5Snapshot). 뒤에 시작한 snapshot 은 그대로 넣는다.
 * revision 을 FE 가 계산하지 않는다 — 순서만 본다. 이 저장의 재렌더가 끝나면 use-n5-preview-sync 가 새 snapshot 을 받는다
 */
export function markN5SnapshotBoundary(jobId: string): void {
  n5SnapshotBoundarySeq.set(jobId, ++n5SnapshotSeq);
}

/** /blocks·/preview 를 함께 받는다(캐시는 바꾸지 않는다) */
export async function fetchN5Snapshot(jobId: string): Promise<N5Snapshot> {
  const seq = ++n5SnapshotSeq;
  const epoch = getAuthEpoch();
  const [blocks, preview] = await Promise.all([getN5Blocks(jobId), getN5Preview(jobId)]);
  return { blocks, preview, seq, epoch };
}

/**
 * 받은 한 쌍을 화면 캐시에 한 번에 넣는다 — 「새 blocks + 이전 preview」 같은 중간 조합을 화면이 그리지 않게 한 batch 로 알린다.
 * 동기로 끝난다(넣은 직후 캐시를 읽어도 이 값이다). 넣지 않는 경우(false) — 먼저 시작했지만 늦게 끝난 응답이 새 화면을 이전 값으로 되돌리지 않게 한다:
 * - 이미 더 늦게 시작한 쌍을 넣었다
 * - 이 쌍을 받기 시작한 뒤 block 저장이 성공했다(markN5SnapshotBoundary)
 * - 이 쌍을 받기 시작한 뒤 계정·세션이 바뀌었다 — 이전 계정 응답을 새 세션 캐시에 쓰지 않는다(F-ACC-01)
 * 화면에 넣지 않을 뿐이다 — 저장 장벽은 받은 쌍으로 판정을 그대로 한다(n5-panel.tsx).
 */
export function publishN5Snapshot(queryClient: QueryClient, jobId: string, snapshot: N5Snapshot): boolean {
  if (snapshot.epoch !== getAuthEpoch()) return false;
  const floor = Math.max(publishedN5SnapshotSeq.get(jobId) ?? 0, n5SnapshotBoundarySeq.get(jobId) ?? 0);
  if (snapshot.seq < floor) return false;
  publishedN5SnapshotSeq.set(jobId, snapshot.seq);
  notifyManager.batch(() => {
    queryClient.setQueryData(pixlateKeys.n5Blocks(jobId), snapshot.blocks);
    queryClient.setQueryData(pixlateKeys.n5Preview(jobId), snapshot.preview);
  });
  return true;
}

/** 재렌더 완료 등으로 화면 snapshot 을 새로 받는다 — /blocks·/preview 를 함께 받아 한 번에 넣는다. 화면에 넣었는지 돌려준다(publishN5Snapshot) */
export async function refreshN5Snapshot(queryClient: QueryClient, jobId: string): Promise<boolean> {
  return publishN5Snapshot(queryClient, jobId, await fetchN5Snapshot(jobId));
}

/**
 * rerenderTaskId를 2초 간격으로 polling한다. taskId가 null이면 비활성화된다
 * (요청 접수 전이거나 이미 종료됨). done/failed/cancelled에 도달하면 polling을
 * 멈춘다 — 호출부가 그 상태를 보고 blocks/preview invalidate 여부를 판단한다.
 */
export function n5TaskStatusQueryOptions(jobId: string, taskId: number | null) {
  return {
    queryKey: pixlateKeys.n5Task(jobId, taskId),
    queryFn: () => getJobTasks(jobId),
    enabled: taskId != null,
    retry: retryTasksQuery,
    refetchInterval: (query: { state: { data?: Awaited<ReturnType<typeof getJobTasks>>; error?: unknown } }) => {
      if (taskId == null) return false;
      if (isJobNotFoundError(query.state.error)) return false;
      const item = query.state.data?.items?.find((i) => i.taskId === taskId);
      if (!item) return 2000; // 아직 목록에 반영 전 — 계속 polling
      return item.status === 'done' || item.status === 'failed' || item.status === 'cancelled'
        ? false
        : 2000;
    },
  } as const;
}

/**
 * 같은 task 는 같은 query key 를 쓴다 — 저장 응답의 rerenderTaskId 와 /preview render.attempt.taskId 가 같은 번호면 polling 이
 * 하나로 합쳐진다(use-n5-preview-sync.ts 도 이 옵션을 쓴다).
 */
export function useN5TaskStatusQuery(jobId: string, taskId: number | null) {
  return useQuery(n5TaskStatusQueryOptions(jobId, taskId));
}

// ─────────────────────────────────────────────
// N5 — 검수 화면의 실패 상태(JOB-05)
//
// page.tsx와 같은 tasks 캐시를 본다. N5에서는 page 쪽 polling이 멈춰 있고, 캐시는 N4에서 넘어오는 순간의 응답일 수
// 있어 N5 진입 때 한 번 새로 읽는다.
// ─────────────────────────────────────────────

export function useN5ReviewTasksQuery(jobId: string) {
  return useQuery({
    queryKey: pixlateKeys.tasks(jobId),
    queryFn: () => getJobTasks(jobId),
    enabled: !!jobId,
    retry: retryTasksQuery,
    refetchOnMount: 'always',
  });
}

/**
 * N5 섹션 상태용 Section DTO(id별). 목록(SEC-01)의 포함 섹션은 verdicts가 비어 있어, 되살린 섹션만 상세(SEC-02)로
 * 판정 배지를 읽는다(모든 섹션 상세를 부르지 않는다). 받지 못해도 검수를 막지 않고 그 표시만 생략한다.
 */
export function useN5SectionStatusQuery(jobId: string): ReadonlyMap<number, ApiSection> {
  const list = useQuery({
    queryKey: pixlateKeys.n5SectionStatus(jobId),
    queryFn: () => getSections(jobId),
    enabled: !!jobId,
    staleTime: 0,
  });
  const restoredIds = useMemo(
    () =>
      [...(list.data?.include ?? []), ...(list.data?.exclude ?? [])].flatMap((s) =>
        s.id != null && s.exclusionReason === 'restored_by_user' ? [s.id] : [],
      ),
    [list.data],
  );
  const detailData = useQueries({
    queries: restoredIds.map((id) => ({
      queryKey: pixlateKeys.sectionDetail(jobId, id),
      queryFn: () => getSectionDetail(jobId, id),
    })),
    combine: (results) => results.map((r) => r.data),
  });
  return useMemo(() => {
    const map = new Map<number, ApiSection>();
    for (const s of [...(list.data?.include ?? []), ...(list.data?.exclude ?? [])]) {
      if (s.id != null) map.set(s.id, s);
    }
    for (const s of detailData) {
      if (s?.id != null) map.set(s.id, s);
    }
    return map;
  }, [list.data, detailData]);
}

// ─────────────────────────────────────────────
// N5 — 검수 확정 = N5→N6 (POST /jobs/:jobId/confirm)
//
// 200 본문은 실제 서버의 세 필드 { jobId, status, currentStep }(명세의 전체 Job 도 호환)이다 — lib/n5/confirm-response.ts.
// 이 값으로 전체 Job 캐시를 덮어쓰지 않고 JOB-03(job)·JOB-05(tasks)를 다시 받는다. page.tsx 가 재조회한 currentStep 으로
// N5/N6 화면을 고른다. 200 의 status 가 processing·failed 여도 여기서 완료·성공으로 보지 않는다(N6 화면이 JOB-05 로 정한다).
// 409(ALL_SECTIONS_EXCLUDED/INVALID_STATE)는 여기서 삼키지 않는다 — mutateAsync가 던지는 ApiRequestError를 호출부(N5Panel)가
// lib/n5/adapter.ts의 isAllSectionsExcludedError/isInvalidStateError로 판별한다.
// ─────────────────────────────────────────────

export function useConfirmN5Mutation(jobId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: ApiConfirmRequest) => confirmN5(jobId, payload),
    onSuccess: () => {
      // 새 최종 렌더 실행이다 — 이전 실행의 산출물·규격 검사·렌더 중 미리보기를 이번 결과처럼 다시 쓰지 않도록 버린다
      queryClient.removeQueries({ queryKey: pixlateKeys.deliverables(jobId) });
      queryClient.removeQueries({ queryKey: pixlateKeys.validation(jobId) });
      queryClient.removeQueries({ queryKey: pixlateKeys.n6InterimPreview(jobId) });
      // 이전 실행에서 센 「현재 렌더 확인 불가」 기준도 이어받지 않는다
      resetN6RenderStatusTracking(jobId);
      // JOB-03 은 다시 받는다(세 필드 응답을 Job 으로 넣지 않는다)
      void queryClient.invalidateQueries({ queryKey: pixlateKeys.job(jobId), exact: true });
      // 이전 tasks 응답(이전 최종 렌더 done·failed 포함)을 잠깐이라도 이번 결과로 보지 않게 비우고 다시 읽는다
      void queryClient.resetQueries({ queryKey: pixlateKeys.tasks(jobId) });
    },
  });
}

// ─────────────────────────────────────────────
// N6 — render 트리거 (API-FIN-01)
//
// N5 confirm이 최초 render task를 자동 등록하므로, 호출부(N6ResultView)는
// tasks 조회 결과에 진행 중/완료된 job 단위 render task가 이미 있으면 이
// mutation을 부르지 않는다 — task가 아예 없거나(도달 불가 상태) failed일
// 때만 (재)트리거한다. 성공(202) 후 tasks를 invalidate해 polling이 새
// renderTaskId를 바로 잡게 한다.
// ─────────────────────────────────────────────

export function useN6RenderMutation(jobId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => renderStart(jobId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: pixlateKeys.tasks(jobId) });
    },
  });
}

// ─────────────────────────────────────────────
// N6 — 산출물 목록 + 검증 상세 조회 (API-FIN-02/03)
//
// render task가 done이 되기 전에도 호출 자체는 막지 않는다(계약상 "렌더 전"
// 상태도 있을 수 있다 — renderedUrl=null만으로 실패를 확정하지 않는다는
// CLAUDE.md 원칙과 같은 축). 호출 시점 제어(=render 완료를 기다렸다가 조회)는
// 화면(N6ResultView)이 판단한다.
// ─────────────────────────────────────────────

export function useDeliverablesQuery(jobId: string, options: { enabled?: boolean } = {}) {
  const { enabled = true } = options;
  return useQuery({
    queryKey: pixlateKeys.deliverables(jobId),
    queryFn: () => getDeliverables(jobId),
    enabled: !!jobId && enabled,
  });
}

export function useValidationQuery(jobId: string, options: { enabled?: boolean } = {}) {
  const { enabled = true } = options;
  return useQuery({
    queryKey: pixlateKeys.validation(jobId),
    queryFn: () => getValidation(jobId),
    enabled: !!jobId && enabled,
  });
}

// ─────────────────────────────────────────────
// N6 — 산출물 묶음 생성 (API-FIN-04)
// ─────────────────────────────────────────────

/**
 * N6 다운로드 오류 — 어느 단계(export: POST /export · download: 다운로드 링크)에서 어떻게 끝났는지(lib/n6/first-download.ts).
 * 화면은 이 값으로만 안내를 고른다. 원래 오류는 cause 에 둔다.
 */
export class N6DownloadError extends Error {
  stage: 'export' | 'download';
  failure: N6DownloadFailure;
  /** 실패 뒤 작업 상태 재조회 결과 — 안내 문구가 「다시 확인했습니다」를 쓸 수 있는지 정한다(first-download.ts N6StatusRecheck) */
  recheck: N6StatusRecheck = null;
  constructor(stage: 'export' | 'download', failure: N6DownloadFailure, cause?: unknown) {
    super(`N6 download ${stage} failed: ${failure}`);
    this.name = 'N6DownloadError';
    this.stage = stage;
    this.failure = failure;
    this.cause = cause;
  }
}

function toN6DownloadError(stage: 'export' | 'download', error: unknown): N6DownloadError {
  if (error instanceof N6DownloadError) return error;
  return new N6DownloadError(
    stage,
    n6DownloadFailureOf({ sessionChanged: error instanceof AuthSessionChangedError, status: error instanceof ApiRequestError ? error.status : null }),
    error,
  );
}

/** 다운로드 진행 중 표시 — page.tsx 가 이 key 의 mutation 이 도는 동안 나가기(작업 취소)를 잡아 둔다 */
export const n6DownloadMutationKey = (jobId: string) => ['pixlate', 'job', jobId, 'n6-download'] as const;

// ─────────────────────────────────────────────
// N6 — 묶음 · 행별 다운로드 (API-FIN-04 POST /export → API-FIN-05 /exports/{artifactId}/download)
//
// 두 동선이 같은 흐름이다(행별은 components 하나). presigned URL(5분)은 클릭 때 받는 값이라 query 가 아니라 mutation 이다.
// - 첫 다운로드가 켜진 경우(lib/n6/release-scope.ts): 링크는 POST(완료 기록 · BE #160)로 받는다. 성공하면 JOB-03 · JOB-05 · 보관함을 다시 받는다 —
//   isSaved · savedAt 은 FE 가 만들지 않는다. 실패해도 GET 으로 대신하지 않고, 결과를 모르는 실패(응답 유실 · 5xx)는 같은 상태 재조회로 정한다.
//   다시 누르면 같은 묶음의 artifactId 로 POST 만 다시 보낸다(404 는 새로 내보낸다).
// - 꺼진 경우(실제 API 모드 · 스위치 꺼진 Mock): 기존대로 GET 으로 링크를 받고 job 만 다시 받는다.
// - 계정이 바뀌면(AuthSessionChangedError · mutation 세대 확인) 안내 · 재조회 없이 버린다.
// - 연속 클릭은 호출부가 inFlight ref 로 막는다. 진행 중에는 page 가 나가기(DELETE)를 잡아 둔다(n6DownloadMutationKey).
// ─────────────────────────────────────────────

export function useN6DownloadMutation(jobId: string) {
  const queryClient = useQueryClient();
  /** 결과를 모르는 실패 뒤 다시 쓸 산출물 — 같은 구성요소 묶음일 때만 */
  const reusableRef = useRef<{ key: string; artifactId: number } | null>(null);

  const recheckStatus = (withLibrary: boolean) => {
    void queryClient.invalidateQueries({ queryKey: pixlateKeys.job(jobId), exact: true });
    void queryClient.invalidateQueries({ queryKey: pixlateKeys.tasks(jobId), exact: true });
    if (withLibrary) void queryClient.invalidateQueries({ queryKey: pixlateKeys.library() });
  };
  /**
   * 실패 뒤 작업 상태를 실제로 다시 받고 그 결과를 돌려준다 — 하나라도 실패하면 'failed'(완료·취소 상태를 추정하지 않는다).
   * 안내는 이 결과로 고른다: 재조회가 실패했는데 「작업 상태를 다시 확인했습니다」라고 말하지 않는다
   */
  const recheckStatusAndWait = async (withLibrary: boolean): Promise<Exclude<N6StatusRecheck, null>> => {
    if (withLibrary) void queryClient.invalidateQueries({ queryKey: pixlateKeys.library() });
    try {
      await Promise.all([
        queryClient.refetchQueries({ queryKey: pixlateKeys.job(jobId), exact: true }, { throwOnError: true }),
        queryClient.refetchQueries({ queryKey: pixlateKeys.tasks(jobId), exact: true }, { throwOnError: true }),
      ]);
      return 'confirmed';
    } catch {
      return 'failed';
    }
  };

  return useMutation({
    mutationKey: n6DownloadMutationKey(jobId),
    mutationFn: async (components: string[]): Promise<ApiDownloadResponse & { firstDownload: boolean }> => {
      try {
        return await runDownload(components);
      } catch (error) {
        const failure = error instanceof N6DownloadError ? error : toN6DownloadError('download', error);
        // 실패도 서버 상태로 정한다 — 409(취소 등) · 404(접근 불가) · 결과 모름은 JOB-03 · JOB-05 재조회가 화면을 정한다.
        // 재조회가 끝난 뒤 오류를 내보내 안내가 재조회 결과와 맞게 한다(계정이 바뀐 경우는 재조회 없음)
        if (needsStatusRecheck(failure.failure)) {
          failure.recheck = await recheckStatusAndWait(isN6FirstDownloadEnabled() && mayHaveCompleted(failure.failure));
        }
        throw failure;
      }
    },
    onSuccess: (result) => recheckStatus(result.firstDownload),
  });

  async function runDownload(components: string[]): Promise<ApiDownloadResponse & { firstDownload: boolean }> {
      const firstDownload = isN6FirstDownloadEnabled();
      const key = artifactKeyOf(components);
      const reusable = firstDownload && reusableRef.current?.key === key ? reusableRef.current.artifactId : null;
      let artifactId = reusable;
      if (artifactId == null) {
        let created: Awaited<ReturnType<typeof createExport>>;
        try {
          created = await createExport(jobId, { components });
        } catch (error) {
          throw toN6DownloadError('export', error);
        }
        // 다운로드 링크(FIN-05)에 쓸 artifactId 가 없으면 내보내기가 끝난 것으로 보지 않는다
        if (created.artifactId == null) throw new N6DownloadError('export', 'server');
        artifactId = created.artifactId;
      }
      let download: ApiDownloadResponse;
      try {
        download = firstDownload ? await completeExportDownload(jobId, artifactId) : await getExportDownload(jobId, artifactId);
      } catch (error) {
        const failure = toN6DownloadError('download', error);
        reusableRef.current = firstDownload && canReuseArtifact(failure.failure) ? { key, artifactId } : null;
        throw failure;
      }
      // 주소 없는 응답으로 다운로드를 시작하지 않는다(서버 완료 기록은 되돌리지 않는다 — 재조회로 서버 값을 본다)
      if (!download.url) {
        reusableRef.current = firstDownload ? { key, artifactId } : null;
        throw new N6DownloadError('download', 'no-url');
      }
      reusableRef.current = null;
      return { ...download, firstDownload };
  }
}

// ─────────────────────────────────────────────
// N6 — 보관함 저장 (API-FIN-06). 응답은 LibraryCard — 저장 여부는 별도 조회
// 없이 이 mutation의 성공 여부(isSuccess)로 판단한다.
// ─────────────────────────────────────────────

export function useSaveJobMutation(jobId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => saveJob(jobId),
    onSuccess: () => {
      // 계약(API-FIN-06): 저장 성공 = done/N6 · is_saved=true. 이동한 보관함과 job 화면이 이 값을 바로 보도록 캐시에 반영하고, 서버 값으로 다시 받는다
      queryClient.setQueryData<ApiJob>(pixlateKeys.job(jobId), (job) => (job ? { ...job, isSaved: true } : job));
      void queryClient.invalidateQueries({ queryKey: pixlateKeys.job(jobId), exact: true });
      void queryClient.invalidateQueries({ queryKey: pixlateKeys.library() });
    },
  });
}

// ─────────────────────────────────────────────
// M1 — 보관함 카드 목록 (API-LIB-01, F-LST-02). DTO 해석은 lib/library/adapter.ts가
// 맡고 이 hook은 원본 LibraryCard[]만 캐시한다(N5의 blocks/preview query와 같은 방식).
// ─────────────────────────────────────────────

/**
 * A+ 결과 판 — 서버 응답(JSON)을 그대로 캐시한다. 슬롯 · 모듈 PATCH 응답으로 그 항목만 바꿔 끼우고(lib/aplus/live-review.ts),
 * 화면이 parseAplusPublicResult 로 읽는다(형식 문제는 issues 로 남는다).
 */
/** A+ 서버 측정 재조회 주기 — task 조회와 같은 2초 */
export const APLUS_RENDER_POLL_MS = 2000;

/**
 * GET /jobs/{jobId}/aplus. pollRender(실사용 N5) — 어느 모듈이든 render.attempt.status 가 pending · running 이거나
 * 포함 모듈의 칸 규칙 검사가 in_progress(aplusCheckPolling · Q-S-1)면 2초마다 다시 받는다
 * (lib/aplus/public-response.ts aplusRenderPolling). 끝난 상태 · 오류 · 화면 이탈(구독 해제)이면 멈춘다. 확정 판단에는 쓰지 않는다
 */
const needsAplusPoll = (r: ReturnType<typeof parseAplusPublicResult>) => aplusRenderPolling(r) || aplusCheckPolling(r);

export function useAplusResultQuery(jobId: string, enabled: boolean, options: { pollRender?: boolean } = {}) {
  return useQuery({
    queryKey: pixlateKeys.aplusResult(jobId),
    queryFn: () => getAplusResult(jobId),
    enabled,
    refetchInterval: options.pollRender
      ? (query: { state: { data?: unknown; error?: unknown } }) =>
          query.state.error == null && query.state.data !== undefined && needsAplusPoll(parseAplusPublicResult(query.state.data)) ? APLUS_RENDER_POLL_MS : false
      : false,
  });
}

export function useLibraryQuery(enabled = true, brandId: number | null = null) {
  return useQuery({
    queryKey: pixlateKeys.libraryList(brandId),
    queryFn: async () => assertLibraryBrandScope(await getLibrary(brandId), brandId),
    enabled,
  });
}

// ─────────────────────────────────────────────
// Master — 국가/언어 기준 목록. 세션 중 거의 바뀌지 않는 기준 데이터라
// staleTime을 길게 둔다(화면마다 반복 조회하지 않기 위함).
// ─────────────────────────────────────────────

export function useMasterCountriesQuery() {
  return useQuery({
    queryKey: pixlateKeys.masterCountries(),
    queryFn: getMasterCountries,
    staleTime: Infinity,
  });
}

export function useMasterLanguagesQuery() {
  return useQuery({
    queryKey: pixlateKeys.masterLanguages(),
    queryFn: getMasterLanguages,
    staleTime: Infinity,
  });
}

export function useMasterCategoriesQuery() {
  return useQuery({
    queryKey: pixlateKeys.masterCategories(),
    queryFn: getMasterCategories,
    staleTime: Infinity,
  });
}

/** N1 판매 사이트 목록 — 서버 지원(app/jobs/new/_lib/sales-site-release.ts)일 때만 부른다. 결과는 성공 · 실패를 그대로 담는다 */
export function useMasterSalesSitesQuery(enabled: boolean) {
  return useQuery({
    queryKey: pixlateKeys.masterSalesSites(),
    queryFn: getMasterSalesSites,
    enabled,
    staleTime: Infinity,
  });
}

/** 판매 채널 표시 이름용. 받지 못해도 화면을 막지 않는다(그 항목만 비운다) */
export function useMasterChannelSpecsQuery(enabled = true) {
  return useQuery({
    queryKey: pixlateKeys.masterChannelSpecs(),
    queryFn: getMasterChannelSpecs,
    staleTime: Infinity,
    enabled,
  });
}

// ─────────────────────────────────────────────
// N3 — 섹션 bucket 변경 (3단계: N3View가 이제 ApiSection/ApiSectionList를
// 직접 쓰므로 캐시 shape도 실제 {exclude, include}로 맞춘다)
//
// N3View는 여전히 {sectionId, bucket}으로 mutate를 부른다 — action 해석은
// 이 hook 내부에 남겨 UI가 계약을 중복 해석하지 않게 한다(bucket→action:
// include로 이동 = 'restore', exclude로 이동 = 'exclude').
//
// optimistic update는 대상 section을 원래 배열에서 빼서 목표 배열로 옮기고
// bucket 필드만 바꾼다 — exclusionReason/excludedStage는 서버가 파생하는
// 값이라 FE가 임의로 채워 넣지 않는다. 최신 값은 onSettled의 refetch로 받는다.
//
// N5도 같은 SEC-03(N3·N5 공용)이라 이 hook을 그대로 쓴다. N5 프리뷰(n5Preview)는
// 낙관적으로 바꾸지 않는다 — 저장 성공 응답의 bucket/excludedStage만 반영하고,
// 성공·실패 모두 n5Preview를 다시 받아 서버 정본(displayTop 등 서버 계산값 포함)에
// 맞춘다(계약: 프리뷰 재조회는 구성 변경 SEC-03·CFM-02 시). 섹션 bucket은 블록·job을
// 바꾸지 않으므로 n5Blocks/job은 건드리지 않는다.
// ─────────────────────────────────────────────

export function useUpdateSectionBucketMutation(jobId: string) {
  const queryClient = useQueryClient();

  return useMutation(
    sectionBucketMutationOptions({
      queryClient,
      sectionsKey: pixlateKeys.sections(jobId),
      previewKey: pixlateKeys.n5Preview(jobId),
      // N5 섹션 상태 배지 — 제외 · 복원 뒤 서버 판정(되살린 섹션 배지 · 제외 사유)을 다시 받는다
      relatedKeys: [pixlateKeys.n5SectionStatus(jobId)],
      update: (sectionId, payload, options) => updateSectionBucket(jobId, sectionId, payload, options),
    }),
  );
}

// ─────────────────────────────────────────────
// M2 — 브랜드 정보·로고. 404(없음·미소유)는 다시 시도해도 같아서 재시도하지 않는다.
// 로고 logoUrl 은 presigned(만료 5분)라 오래 캐시하지 않는다(staleTime 0 — 다시 볼 때 새 URL 을 받는다).
// ─────────────────────────────────────────────

const retryUnlessNotFound = (failureCount: number, error: unknown) =>
  !(error instanceof ApiRequestError && error.status === 404) && failureCount < 1;

export function useBrandsQuery(enabled: boolean) {
  return useQuery({ queryKey: pixlateKeys.brands(), queryFn: getBrands, enabled });
}

/**
 * 브랜드 등록(POST /brands). 재시도하지 않는다 — 중복 생성 방지. 응답 Brand.id 가 이후 흐름의 정본이고, id 가 없으면 실패로 본다.
 * 성공하면 응답을 brand(id) cache 에 쓰고, 새 브랜드의 로고는 아직 없으므로 빈 목록을 쓴 뒤 brands 목록을 다시 받는다.
 */
export function useCreateBrandMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: ApiBrandCreate) => {
      const created = await createBrand(payload);
      if (typeof created.id !== 'number') throw new Error('브랜드 등록 응답에 id 가 없습니다.');
      return created as ApiBrand & { id: number };
    },
    retry: false,
    onSuccess: (created) => {
      queryClient.setQueryData(pixlateKeys.brand(created.id), created);
      queryClient.setQueryData(pixlateKeys.brandLogos(created.id), []);
      void queryClient.invalidateQueries({ queryKey: pixlateKeys.brands(), exact: true });
    },
    onError: (error) => {
      // 409 — 서버 목록을 다시 받아 맞춘다(등록 화면은 목록을 구독하지 않아 invalidate 만으로는 다시 받지 않는다).
      // 받은 목록의 브랜드를 방금 만든 것으로 단정하지 않는다
      if (error instanceof ApiRequestError && error.status === 409) {
        void queryClient.fetchQuery({ queryKey: pixlateKeys.brands(), queryFn: getBrands, staleTime: 0 }).catch(() => undefined);
      }
    },
  });
}

export function useBrandQuery(brandId: number | null) {
  return useQuery({
    queryKey: pixlateKeys.brand(brandId ?? -1),
    queryFn: () => getBrand(brandId as number),
    enabled: brandId != null,
    retry: retryUnlessNotFound,
  });
}

export function useBrandLogosQuery(brandId: number | null) {
  return useQuery({
    queryKey: pixlateKeys.brandLogos(brandId ?? -1),
    queryFn: () => getBrandLogos(brandId as number),
    enabled: brandId != null,
    retry: retryUnlessNotFound,
    staleTime: 0,
  });
}

// ─────────────────────────────────────────────
// M1 보관함 다운로드(F-LST-06) — 작업 하나 · N6 와 같은 계약(POST /export → GET 다운로드 링크). lib/library/download.ts
// - 첫 다운로드 POST(완료 기록)는 쓰지 않는다 — 저장된 작업이라 saved_at 이 바뀌지 않는다. 성공해도 작업 · 보관함 상태는 그대로라 재조회하지 않는다.
// - presigned URL 은 이 mutation 결과로만 쓰고 저장하지 않는다. 다시 누르면 처음부터(새 내보내기 · 새 링크).
// - 계정이 바뀌면(AuthSessionChangedError) 결과를 버린다(안내 없음).
// ─────────────────────────────────────────────

export class LibraryDownloadError extends Error {
  failure: LibraryDownloadFailure;
  constructor(failure: LibraryDownloadFailure, cause?: unknown) {
    super(`library download ${failure.stage} failed: ${failure.kind}`);
    this.name = 'LibraryDownloadError';
    this.failure = failure;
    this.cause = cause;
  }
}

function toLibraryDownloadError(stage: 'export' | 'download', error: unknown): LibraryDownloadError {
  if (error instanceof LibraryDownloadError) return error;
  return new LibraryDownloadError(
    classifyLibraryDownloadFailure(stage, {
      sessionChanged: error instanceof AuthSessionChangedError,
      status: error instanceof ApiRequestError ? error.status : null,
      body: error instanceof ApiRequestError ? error.body : null,
    }),
    error,
  );
}

export function useLibraryDownloadMutation(jobId: number | null) {
  return useMutation({
    mutationKey: ['pixlate', 'library', 'download', jobId] as const,
    mutationFn: async (components: string[]): Promise<ApiDownloadResponse> => {
      if (jobId == null) throw new LibraryDownloadError({ stage: 'export', kind: 'not-found', retryable: false });
      let artifactId: number;
      try {
        const created = await createLibraryExport(jobId, components);
        if (created.artifactId == null) throw new LibraryDownloadError({ stage: 'export', kind: 'server', retryable: true });
        artifactId = created.artifactId;
      } catch (error) {
        throw toLibraryDownloadError('export', error);
      }
      let link: ApiDownloadResponse;
      try {
        link = await getLibraryExportDownload(jobId, artifactId);
      } catch (error) {
        throw toLibraryDownloadError('download', error);
      }
      if (!isUsableLibraryDownloadLink(link, Date.now())) {
        throw new LibraryDownloadError(classifyLibraryDownloadFailure('download', { expired: true }));
      }
      return link;
    },
  });
}

// ─────────────────────────────────────────────
// M1 결과물 카드 삭제(F-LST-04) — 카드마다 DELETE /library/{jobId}(계약 미확정 · lib/library/delete.ts 가 켤 때만).
// 한 장씩 차례로 보내 카드마다 결과를 모은다(원자성 · 부분 성공 형식 가정 없음). 끝나면 성공 · 실패와 관계없이 보관함을 다시 받는다 —
// 목록은 서버 정본으로만 바뀐다. 계정이 바뀌면(AuthSessionChangedError) 남은 요청을 보내지 않고 결과를 버린다.
// ─────────────────────────────────────────────

export class LibraryDeleteAbandonedError extends Error {
  constructor() {
    super('library delete abandoned (session changed)');
    this.name = 'LibraryDeleteAbandonedError';
  }
}

export function useLibraryDeleteMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['pixlate', 'library', 'delete'] as const,
    mutationFn: async (jobIds: number[]): Promise<LibraryDeleteResult[]> => {
      const results: LibraryDeleteResult[] = [];
      for (const jobId of jobIds) {
        try {
          await deleteLibraryCard(jobId);
          results.push({ jobId, ok: true });
        } catch (error) {
          if (error instanceof AuthSessionChangedError) throw new LibraryDeleteAbandonedError();
          results.push({ jobId, ok: false });
        }
      }
      return results;
    },
    onSettled: (_data, error) => {
      if (error instanceof LibraryDeleteAbandonedError) return;
      void queryClient.invalidateQueries({ queryKey: pixlateKeys.library() });
    },
  });
}
