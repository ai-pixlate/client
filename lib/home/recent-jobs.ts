/**
 * H0 최근 작업 — GET /jobs(jobList · BE aec69a1 openapi `jobList` · `RecentJob`) 응답을 화면 행으로 바꾼다.
 * React 없이 Node 에서 검증할 수 있는 순수 함수만 둔다(scripts/verify-home-recent-jobs.mjs).
 *
 * 계약: 로그인한 셀러의 모든 브랜드 작업 중 취소 · 카드 삭제 작업을 뺀 「마지막으로 바뀐 때」 최신순 최대 4건(매개변수 없음) — `{ items: RecentJob[] }`.
 * - 순서는 서버가 정한다. FE 는 다시 정렬하지 않고 앞에서 4건까지만 쓴다.
 * - 상태는 userFacingStatus(사용자 노출 상태)다. DB status · currentStep 과 다르다. 한글은 PRD v3.6.7 05_상태_정책 이름이다.
 * - 12월에는 보기만 한다(줄 이동 · 「이어서 할 작업」 없음 — RecentJob 설명).
 * 응답 형식이 계약과 다르면(구형 서버의 빈 stub 등) 0건으로 보지 않고 오류로 던진다 — 최근 작업 0건과 구분한다.
 */
import { HOME_RECENT_LIMIT, formatRecentChangedAt, type HomeRecentRow } from './view.ts';

export interface ApiRecentJob {
  jobId: number;
  brandId: number;
  brandNameKo: string;
  brandNameEn: string;
  productName: string | null;
  targetCountry: string | null;
  targetLanguage: string | null;
  userFacingStatus: string;
  lastChangedAt: string;
}

/** PRD v3.6.7 05_상태_정책 — 사용자 노출 상태 10종. 구 서버의 취소 값 `archived` 도 「취소」다(lib/api/job-status.ts) */
export const RECENT_JOB_STATUS_LABEL: Readonly<Record<string, string>> = {
  draft: '생성됨',
  analyzing: '분석 중',
  section_review: '섹션 확인',
  translating: '번역 중',
  reviewing: '검수',
  rendering: '최종 렌더 중',
  awaiting_save: '저장 대기',
  done: '완료',
  failed: '오류',
  cancelled: '취소',
  archived: '취소',
};

/** 모르는 상태 값은 다른 상태로 짐작하지 않고 「—」로 둔다 */
export function recentJobStatusLabel(status: string): string {
  return RECENT_JOB_STATUS_LABEL[status] ?? '—';
}

export class RecentJobsFormatError extends Error {
  constructor() {
    super('최근 작업 응답 형식이 계약과 다릅니다.');
    this.name = 'RecentJobsFormatError';
  }
}

const isNullableString = (value: unknown) => value === null || typeof value === 'string';

function isRecentJob(value: unknown): value is ApiRecentJob {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    Number.isInteger(v.jobId) &&
    Number.isInteger(v.brandId) &&
    typeof v.brandNameKo === 'string' &&
    typeof v.brandNameEn === 'string' &&
    isNullableString(v.productName) &&
    isNullableString(v.targetCountry) &&
    isNullableString(v.targetLanguage) &&
    typeof v.userFacingStatus === 'string' &&
    typeof v.lastChangedAt === 'string'
  );
}

/** `{ items: RecentJob[] }` 만 받는다. items 가 없거나 항목 하나라도 형식이 다르면 RecentJobsFormatError */
export function parseRecentJobsResponse(body: unknown): ApiRecentJob[] {
  const items = typeof body === 'object' && body !== null ? (body as { items?: unknown }).items : undefined;
  if (!Array.isArray(items) || !items.every(isRecentJob)) throw new RecentJobsFormatError();
  return items;
}

/**
 * 브랜드명 — Figma Home / scroll(1776:4171) 최근 작업 예시가 한글 브랜드명이라 한글명을 쓴다(PM 확인 대상).
 * 한글명이 비어 있으면 영문명(필수 값)
 */
export function recentJobBrandName(job: ApiRecentJob): string {
  return job.brandNameKo.trim() || job.brandNameEn.trim();
}

/** 서버 순서 그대로 앞에서 limit 건 */
export function toHomeRecentRowsFromJobs(jobs: readonly ApiRecentJob[], limit: number = HOME_RECENT_LIMIT): HomeRecentRow[] {
  return jobs.slice(0, limit).map((job) => ({
    jobId: job.jobId,
    productName: job.productName ?? '',
    brandName: recentJobBrandName(job),
    targetCountry: job.targetCountry,
    targetLanguage: job.targetLanguage,
    statusLabel: recentJobStatusLabel(job.userFacingStatus),
    changedAt: formatRecentChangedAt(job.lastChangedAt),
  }));
}
