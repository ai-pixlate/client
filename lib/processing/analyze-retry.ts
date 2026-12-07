// ─────────────────────────────────────────────────────────────────
// N2 전체 분석 실패 [다시 시도] = 분석 시작(API-ANL-01 POST /jobs/{jobId}/analyze · 요청 본문 없음).
//
// 공개 명세(3.5.10) JobTasksN2Failed 예시: N2 시도는 JOB-06 재시도 대상이 아니다(retryable=false). 다시 하려면 ANL-01 또는 중단(JOB-07).
// - 누를 수 있는 조건은 currentStep=N2 · jobStatus=failed 뿐이다. items[].retryable 은 보지 않는다.
// - 서버의 상태·입력 검증(400 · 409)을 그대로 따른다. FE 가 따로 막거나 허용하지 않는다.
// - 결과 화면은 요청 뒤 다시 받은 JOB-05 가 정한다. 응답을 잃거나 5xx 여도 ANL-01 을 다시 보내지 않는다.
//
// 이전 실패와 새 시도의 구분: JOB-05 items 의 taskId 묶음(분석 시도 행 taskType=ocr · unitType=job 이 있으면 그 행).
// 새 분석 실행은 새 시도 행을 만든다 — 같은 묶음이 보이면 아직 이전 실패가 남아 있는 것이다.
// ─────────────────────────────────────────────────────────────────

import type { ApiJobTaskStatus } from '@/lib/api/n5-schema';

/**
 * ANL-01 요청이 어떻게 끝났는가.
 * - accepted: 202 · rejected: 400(입력 검증) · invalid-state: 409(실패 N2 가 아님 등)
 * - server: 5xx 등 · unknown: 응답 없음(네트워크·타임아웃) — 둘 다 접수 여부를 모른다
 * - auth: 로그인 복구 실패 · not-found: 404
 */
export type AnalyzeRetryRequestResult = 'accepted' | 'rejected' | 'invalid-state' | 'not-found' | 'server' | 'auth' | 'unknown';

export function analyzeRetryRequestResultOf(status: number | null): AnalyzeRetryRequestResult {
  if (status == null) return 'unknown';
  if (status >= 200 && status < 300) return 'accepted';
  if (status === 400) return 'rejected';
  if (status === 409) return 'invalid-state';
  if (status === 404) return 'not-found';
  return 'server';
}

/** 서버가 받았을 수 있는 결과 — 이전 실패가 그대로 보여도 잠시 다시 조회하며 잠금을 유지한다 */
export function mayHaveStartedAnalysis(request: AnalyzeRetryRequestResult): boolean {
  return request === 'accepted' || request === 'unknown' || request === 'server';
}

/** 분석 시도 식별 — 분석 시도 행(ocr · job)이 있으면 그 taskId 들, 없으면 items 전체 taskId. 비어 있으면 구분할 수 없다('') */
export function analysisAttemptKey(status: Pick<ApiJobTaskStatus, 'items'> | null | undefined): string {
  const items = status?.items ?? [];
  const attempts = items.filter((i) => i.taskType === 'ocr' && i.unitType === 'job');
  const source = attempts.length > 0 ? attempts : items;
  return source
    .map((i) => i.taskId)
    .filter((id): id is number => typeof id === 'number')
    .sort((a, b) => a - b)
    .join(',');
}

export type AnalyzeRetryRecheck =
  | { kind: 'status'; currentStep: string | null | undefined; jobStatus: string | null | undefined; isCancelled: boolean; attemptKey: string }
  | { kind: 'not-found' }
  | { kind: 'failed' };

export type AnalyzeRetryOutcome =
  /** 새 분석이 진행 중 — 이전 실행의 표시 진행률을 버리고 진행 화면으로 */
  | { kind: 'restarted' }
  /** 새 시도가 이미 다시 실패했다 — 새 실패 화면(이전 실패 안내는 지운다) */
  | { kind: 'failed-again' }
  /** 다른 단계 · 취소 · 없는 작업 — page 가 서버 상태를 그대로 그린다 */
  | { kind: 'server-moved' }
  /** 아직 이전 실패가 보인다(같은 시도) — 서버가 받았을 수 있으면 잠금을 유지하고 다시 조회한다 */
  | { kind: 'previous-failure' }
  /** 재조회 실패 — 서버 상태를 모른다 */
  | { kind: 'unverified' };

export function resolveAnalyzeRetryOutcome(baselineAttemptKey: string, recheck: AnalyzeRetryRecheck): AnalyzeRetryOutcome {
  if (recheck.kind === 'not-found') return { kind: 'server-moved' };
  if (recheck.kind === 'failed') return { kind: 'unverified' };
  if (recheck.isCancelled) return { kind: 'server-moved' };
  if (recheck.currentStep === 'N2') {
    if (recheck.jobStatus === 'failed') {
      // 식별할 수 없으면(둘 중 하나라도 빈 값) 새 실패라고 추정하지 않는다
      if (baselineAttemptKey !== '' && recheck.attemptKey !== '' && recheck.attemptKey !== baselineAttemptKey) return { kind: 'failed-again' };
      return { kind: 'previous-failure' };
    }
    // 값이 없으면 진행 중으로 추정하지 않는다
    if (recheck.jobStatus == null) return { kind: 'previous-failure' };
    return { kind: 'restarted' };
  }
  if (recheck.currentStep == null) return { kind: 'previous-failure' };
  return { kind: 'server-moved' };
}

export const ANALYZE_RETRY_NOTICE = {
  /** 서버가 받았을 수 있는데 잠시 기다려도 이전 실패만 보인다 */
  notStarted: '다시 시도 요청 결과를 아직 확인하지 못했습니다. 잠시 후 다시 확인해 주세요.',
  rejected: '분석을 다시 시작하지 못했습니다. 입력한 작업 정보를 확인해 주세요.',
  invalidState: '지금 작업 상태에서는 다시 시도할 수 없습니다.',
  auth: '로그인 상태를 확인하지 못해 다시 시도하지 못했습니다. 다시 로그인한 뒤 시도해 주세요.',
  unverified: '작업 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
} as const;

/** 이전 실패가 그대로일 때(기다림 뒤 포함) 보일 안내 */
export function analyzeRetryStayedNotice(request: AnalyzeRetryRequestResult): string {
  if (request === 'rejected') return ANALYZE_RETRY_NOTICE.rejected;
  if (request === 'invalid-state') return ANALYZE_RETRY_NOTICE.invalidState;
  if (request === 'auth') return ANALYZE_RETRY_NOTICE.auth;
  return ANALYZE_RETRY_NOTICE.notStarted;
}

/** 서버가 받았을 수 있을 때 이전 실패가 남아 있는 동안 다시 조회하는 간격·횟수(기존 2초 폴링과 같은 간격) */
export const ANALYZE_RETRY_RECHECK_INTERVAL_MS = 2_000;
export const ANALYZE_RETRY_RECHECK_MAX = 8;
