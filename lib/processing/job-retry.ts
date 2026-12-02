// ─────────────────────────────────────────────────────────────────
// N4 오류 작업 단위 재시도 — JOB-05 jobRetry 해석 · JOB-08(POST /jobs/{jobId}/resume) 결과 판단 · 차단 사유 문구.
// React·브라우저 API 를 쓰지 않는 순수 로직(scripts/verify-n4-resume.mjs 로 Node 에서 검증).
//
// 계약: BE PR #157(9300950, server develop 병합) 의 docs/openapi.yaml — JobRetry · JobRetryBlockingItem · JobResumeAccepted.
// 공개 명세(3.5.10 게시본)에는 아직 없고 실서버 배포도 확인되지 않았다 — 화면에서 켜는 조건은 lib/processing/release-scope.ts.
//
// - 작업 단위 재시도 가능 여부는 jobRetry.available 뿐이다. items[].retryable(시도 하나의 JOB-06 가능 여부)이나
//   HTTP error.retryable 을 조합해 계산하지 않는다. jobRetry 가 없으면 가능·불가 어느 쪽으로도 정하지 않는다.
// - available=true 도 요청 성공을 보장하지 않는다(서버가 요청 때 다시 판정한다).
// - 화면 전환은 응답이 아니라 다시 받은 JOB-05 의 currentStep · jobStatus 로 한다(FE 가 단계를 만들지 않는다).
// ─────────────────────────────────────────────────────────────────

export type JobRetryStage = 'label' | 'logo' | 'translate';
export type JobRetryReason = 'retry_limit_exceeded' | 'not_retryable' | 'job_translation_zero';

export interface JobRetryBlockingItem {
  /** null = 작업 전체 판정(작업 전체 번역 성공 0) */
  sectionId: number | null;
  stage: JobRetryStage;
  reason: JobRetryReason;
}

const STAGES: ReadonlySet<string> = new Set<JobRetryStage>(['label', 'logo', 'translate']);
const REASONS: ReadonlySet<string> = new Set<JobRetryReason>(['retry_limit_exceeded', 'not_retryable', 'job_translation_zero']);

/**
 * 차단 항목 배열. 모르는 enum·형식 밖 항목이 하나라도 있으면 null — 일부만 골라 보이지 않고 기존 오류 안내로 둔다.
 * 빈 배열은 그대로 빈 배열이다.
 */
export function parseJobRetryBlocking(raw: unknown): JobRetryBlockingItem[] | null {
  if (!Array.isArray(raw)) return null;
  const out: JobRetryBlockingItem[] = [];
  for (const item of raw) {
    if (item == null || typeof item !== 'object') return null;
    const { sectionId, stage, reason } = item as Record<string, unknown>;
    const validSection = sectionId === null || (typeof sectionId === 'number' && Number.isInteger(sectionId));
    if (!validSection || typeof stage !== 'string' || !STAGES.has(stage) || typeof reason !== 'string' || !REASONS.has(reason)) return null;
    out.push({ sectionId: sectionId as number | null, stage: stage as JobRetryStage, reason: reason as JobRetryReason });
  }
  return out;
}

/**
 * JOB-05 jobRetry 해석.
 * - absent: 속성이 없다(또는 형식 밖) — 재시도 가능 여부를 정하지 않는다
 * - available: [다시 시도]를 보낼 수 있다
 * - blocked: 보낼 수 없다. blocking 이 null 이면 사유를 읽을 수 없다(모르는 값) — 기존 오류 안내만 둔다
 */
export type JobRetryState =
  | { kind: 'absent' }
  | { kind: 'available' }
  | { kind: 'blocked'; blocking: JobRetryBlockingItem[] | null };

export function parseJobRetry(status: unknown): JobRetryState {
  if (status == null || typeof status !== 'object') return { kind: 'absent' };
  const jobRetry = (status as { jobRetry?: unknown }).jobRetry;
  if (jobRetry == null || typeof jobRetry !== 'object') return { kind: 'absent' };
  const { available, blocking } = jobRetry as { available?: unknown; blocking?: unknown };
  if (available === true) return { kind: 'available' };
  if (available === false) return { kind: 'blocked', blocking: parseJobRetryBlocking(blocking) };
  return { kind: 'absent' };
}

/** 409 RETRY_NOT_ALLOWED 본문의 details.blocking. 읽을 수 없으면 null */
export function blockingFromErrorBody(body: unknown): JobRetryBlockingItem[] | null {
  const details = (body as { error?: { details?: { blocking?: unknown } } } | null)?.error?.details;
  return parseJobRetryBlocking(details?.blocking);
}

const STAGE_LABEL: Record<JobRetryStage, string> = { label: '라벨', logo: '로고', translate: '번역' };
const REASON_COPY: Record<JobRetryReason, string> = {
  retry_limit_exceeded: '다시 시도할 수 있는 횟수를 모두 사용했습니다.',
  not_retryable: '다시 시도할 수 없는 오류입니다.',
  job_translation_zero: '번역에 성공한 문장이 없어 다시 시도할 수 없습니다.',
};

/** 화면에 보이는 차단 사유 최대 줄 수 — 넘치면 마지막 줄에 남은 수를 알린다 */
export const BLOCKING_LINES_MAX = 4;

/**
 * 차단 사유 문구. 섹션은 작업의 섹션 순서(SEC-01 sectionOrder)로 보이고 내부 id 는 보이지 않는다.
 * - sectionId=null → 「작업 전체」
 * - 순서를 확인할 수 없는 섹션(목록에 없음·목록을 아직 못 받음) → 번호 없이 「일부 섹션」(임의 번호를 만들지 않는다)
 * 정렬: 작업 전체 → 섹션 순서 → 순서 모르는 섹션. 같은 문구는 한 번만.
 */
export function describeJobRetryBlocking(items: JobRetryBlockingItem[], sectionOrderById: ReadonlyMap<number, number> | null): string[] {
  const rows = items.map((item) => {
    const order = item.sectionId == null ? null : sectionOrderById?.get(item.sectionId) ?? null;
    const where = item.sectionId == null ? '작업 전체' : order != null ? `섹션 ${order}` : '일부 섹션';
    const rank = item.sectionId == null ? -1 : order ?? Number.MAX_SAFE_INTEGER;
    return { rank, text: `${where} · ${STAGE_LABEL[item.stage]}: ${REASON_COPY[item.reason]}` };
  });
  rows.sort((a, b) => a.rank - b.rank);
  const lines = [...new Set(rows.map((r) => r.text))];
  if (lines.length <= BLOCKING_LINES_MAX) return lines;
  return [...lines.slice(0, BLOCKING_LINES_MAX - 1), `그 밖에 ${lines.length - (BLOCKING_LINES_MAX - 1)}건이 더 있습니다.`];
}

/**
 * JOB-08 요청이 어떻게 끝났는가.
 * - accepted: 202
 * - invalid-state: 409 INVALID_STATE(이미 처리 중·실패 N4 가 아님 등)
 * - not-allowed: 409 RETRY_NOT_ALLOWED(차단 — 아무것도 바뀌지 않았다)
 * - not-found · server · auth · unknown: abort-outcome.ts 와 같은 뜻
 */
export type ResumeRequestResult = 'accepted' | 'invalid-state' | 'not-allowed' | 'not-found' | 'server' | 'auth' | 'unknown';

export function resumeRequestResultOf(status: number | null, errorCode: string | null): ResumeRequestResult {
  if (status == null) return 'unknown';
  if (status >= 200 && status < 300) return 'accepted';
  if (status === 409) {
    if (errorCode === 'RETRY_NOT_ALLOWED') return 'not-allowed';
    // INVALID_STATE 와 그 밖의 409 는 상태 충돌로 같이 다룬다(재조회한 서버 상태가 화면을 정한다)
    return 'invalid-state';
  }
  if (status === 404) return 'not-found';
  return 'server';
}

export type ResumeRecheck =
  | { kind: 'status'; currentStep: string | null | undefined; jobStatus: string | null | undefined; isCancelled: boolean }
  | { kind: 'not-found' }
  | { kind: 'failed' };

export const RESUME_NOTICE = {
  acceptedButStayed: '다시 시도 요청은 접수되었지만 아직 처리가 시작되지 않았습니다. 잠시 후 다시 확인해 주세요.',
  invalidState: '지금 작업 상태에서는 다시 시도할 수 없습니다.',
  notAllowed: '다시 시도할 수 없는 항목이 있어 요청이 거절되었습니다.',
  unknown: '다시 시도 요청 결과를 확인하지 못했습니다. 다시 시도해 주세요.',
  server: '다시 시도하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  auth: '로그인 상태를 확인하지 못해 다시 시도하지 못했습니다. 다시 로그인한 뒤 시도해 주세요.',
  unverified: '작업 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
} as const;

const STAYED_NOTICE: Record<ResumeRequestResult, string> = {
  accepted: RESUME_NOTICE.acceptedButStayed,
  'invalid-state': RESUME_NOTICE.invalidState,
  'not-allowed': RESUME_NOTICE.notAllowed,
  'not-found': RESUME_NOTICE.server,
  server: RESUME_NOTICE.server,
  auth: RESUME_NOTICE.auth,
  unknown: RESUME_NOTICE.unknown,
};

export type ResumeOutcome =
  /** 서버가 N4 처리 중이다 — 새 실행이므로 이전 실행의 표시 진행률·실패 상태를 버린다 */
  | { kind: 'restarted' }
  /** 서버가 다른 단계(N5 검수 등)·취소·없는 작업이다 — page 가 서버 상태를 그대로 그린다 */
  | { kind: 'server-moved' }
  /** 서버가 아직 실패 N4 다 — 오류 화면에 머물고 안내한다 */
  | { kind: 'stayed'; notice: string }
  /** 재조회 실패 — 서버 상태를 모른다(재시도가 시작됐다고 추정하지 않는다) */
  | { kind: 'unverified'; notice: string };

export function resolveResumeOutcome(request: ResumeRequestResult, recheck: ResumeRecheck): ResumeOutcome {
  if (recheck.kind === 'not-found') return { kind: 'server-moved' };
  if (recheck.kind === 'failed') return { kind: 'unverified', notice: RESUME_NOTICE.unverified };
  if (recheck.isCancelled) return { kind: 'server-moved' };
  if (recheck.currentStep === 'N4') {
    if (recheck.jobStatus === 'failed') return { kind: 'stayed', notice: STAYED_NOTICE[request] };
    // 값이 없으면 처리 중으로 추정하지 않는다
    if (recheck.jobStatus == null) return { kind: 'stayed', notice: STAYED_NOTICE[request] };
    return { kind: 'restarted' };
  }
  if (recheck.currentStep == null) return { kind: 'stayed', notice: STAYED_NOTICE[request] };
  return { kind: 'server-moved' };
}
