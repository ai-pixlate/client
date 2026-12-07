import { isReplayedResponse } from '@/lib/api/idempotent-patch';
import { ensureBackendSession } from '@/lib/api/session';
import { reportJobStateConflict } from '@/lib/api/job-state-conflict';
import { fetchWithSessionRecovery } from '@/lib/auth/authorized-request';
import { getAuthMode } from '@/lib/auth/capability';
import { getAccessToken, setAccessToken } from '@/lib/auth/session-store';
import type { ApiBlockPatch, ApiBlockPatchResponse, ApiConfirmRequest, ApiJob, ApiJobAsyncTaskItem, ApiJobTaskStatus, ApiReviewPreview, ApiTextBlock } from '@/lib/api/n5-schema';
import type { ApiAbortResponse, ApiAcceptedTask, ApiJobPatch, ApiJobResumeAccepted, ApiSourceImageUploadResult } from '@/lib/api/job-schema';
import { toConfirmResult, type ConfirmResult } from '@/lib/n5/confirm-response';
import type { ApiSection, ApiSectionList, ApiSectionPatch, ApiSourceImage } from '@/lib/api/n3-schema';
import type {
  ApiRenderResponse,
  ApiDeliverableList,
  ApiValidationDetail,
  ApiExportRequest,
  ApiExportResponse,
  ApiDownloadResponse,
  ApiSaveRequest,
  ApiLibraryCard,
  ApiExportArtifactType,
} from '@/lib/api/n6-schema';
import type { ApiCategory, ApiChannelSpec, ApiCountry, ApiLanguage } from '@/lib/api/master-schema';
import type { ApiBrand, ApiBrandCreate, ApiBrandLogo, ApiBrandUpdate } from '@/lib/api/brand-schema';

// ─────────────────────────────────────────────
// 공통 fetch 헬퍼
//
// FE 페이지 라우트(app/jobs/[jobId]/page.tsx)와 백엔드 API가 `/jobs/{jobId}`
// 같은 완전히 같은 경로를 공유한다 — Next.js rewrite는 경로만 보고는 이
// 요청이 "페이지 navigation"인지 "API fetch"인지 구분할 수 없다(조사 결과,
// afterFiles rewrite가 동적 페이지 라우트보다 먼저 매칭돼 실제 페이지까지
// 백엔드로 프록시되어 버림). 그래서 이 앱이 보내는 API 요청에만 내부 식별
// 헤더를 붙이고, next.config.ts의 backend rewrite가 그 헤더가 있을 때만
// 매칭되게 한다 — 페이지 navigation(브라우저가 직접 보내는 문서 요청)에는
// 이 헤더가 붙을 수 없으므로 rewrite를 타지 않는다.
//
// OpenAPI 계약의 일부가 아니다(백엔드가 값을 해석하지 않는다) — 순수
// FE↔Next 프록시 식별용이라 이름에 그 의도를 그대로 담았다.
// ─────────────────────────────────────────────

const API_PROXY_HEADER = 'x-pixlate-api-proxy';

/** 기존 headers(있다면)를 보존한 채 프록시 식별 헤더만 추가한다. */
function withProxyHeader(init?: RequestInit): RequestInit {
  const headers = new Headers(init?.headers);
  headers.set(API_PROXY_HEADER, '1');
  // access 는 메모리(lib/auth/session-store.ts)에만 있다. Mock 에서도 같은 헤더를 실어 refresh 흐름을 MSW 로 검증한다
  const token = getAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return { ...init, headers };
}

function errorMessageFromBody(body: unknown, status: number): string {
  if (body && typeof body === 'object') {
    const rec = body as { message?: unknown; error?: { message?: unknown; code?: unknown } };
    if (typeof rec.error?.message === 'string') return rec.error.message;
    if (typeof rec.error?.code === 'string') return rec.error.code;
    if (typeof rec.message === 'string') return rec.message;
  }
  return `API error: ${status}`;
}

/**
 * 모든 API 요청의 공통 입구. 작업 변경 요청이 409 INVALID_STATE · RETRY_NOT_ALLOWED 로 끝나면 상태 재확인 신호를 낸다
 * (lib/api/job-state-conflict.ts — 취소 여부는 받는 쪽이 재조회로만 정한다). 응답과 오류 처리는 바꾸지 않는다.
 */
async function authorizedFetch(url: string, init?: RequestInit): Promise<Response> {
  const res = await authorizedFetchInner(url, init);
  reportJobStateConflict(url, init?.method, res);
  return res;
}

async function authorizedFetchInner(url: string, init?: RequestInit): Promise<Response> {
  if (getAuthMode() === 'dev-login') {
    await ensureBackendSession();
    let res = await fetch(url, withProxyHeader(init));
    if (res.status === 401) {
      setAccessToken(null);
      await ensureBackendSession();
      res = await fetch(url, withProxyHeader(init));
    }
    return res;
  }

  // 'session' 모드 — 401 이면 refresh → /auth/me 로 같은 계정임을 확인한 뒤에만 원 요청을 다시 보낸다(최대 1회).
  // signal = 보낼 때 인증 세대의 AbortSignal. 계정 전환·로그아웃으로 세대가 바뀌면 이 요청이 끊긴다(lib/auth/authorized-request.ts)
  return fetchWithSessionRecovery((signal) =>
    fetch(url, withProxyHeader({ ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal })),
  );
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await authorizedFetch(url, init);
  if (!res.ok) {
    let message = `API error: ${res.status}`;
    try {
      message = errorMessageFromBody(await res.json(), res.status);
    } catch {
      // body가 JSON이 아닌 경우 status 기반 메시지를 그대로 사용
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

/**
 * 공통 apiFetch는 실패 시 body를 버리고 문자열 message만 남긴다 — N1~N6의
 * 다른 엔드포인트는 그걸로 충분했지만, N5 PATCH block의 409
 * REVISION_CONFLICT는 error.details.current(최신 block)를 꺼내 써야 한다.
 * apiFetch 자체를 공통으로 바꾸지 않고, 이 호출 하나에서만 raw body를
 * 보존하는 에러를 던진다(lib/n5/adapter.ts의 parseApiError가 이 body를 받는다).
 */
export class ApiRequestError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown, message?: string) {
    super(message ?? `API error: ${status}`);
    this.name = 'ApiRequestError';
    this.status = status;
    this.body = body;
  }
}

// ─────────────────────────────────────────────
// N1 — draft-first (OpenAPI jobCreate 설명 그대로):
// POST /jobs(draft) → POST source-images(원본 업로드) → PATCH /jobs/{jobId}(N1 값)
// → (필요 시) source-images/reorder → analyze. N1 필수값 검증은 analyze 게이트다.
// ─────────────────────────────────────────────

/**
 * draft 생성 (API-JOB-02). body는 JobCreate의 brandId — N1 값은 PATCH로 세팅한다.
 * 판매 사이트(BE 12-01 제안 JobCreate.salesSite · 공개 OpenAPI 미반영)는 호출부가 릴리스 범위를 확인해 넘길 때만 싣는다(extraBody).
 * 응답은 Job이고 식별자는 Job.id(number)다. 이후 router/API path가 문자열 jobId를 쓰므로
 * 이 경계에서 String(id)로 바꾼다. 생성 응답(job)은 판매 사이트 저장값 확인용으로 함께 돌려준다.
 * idempotencyKey는 같은 생성 재요청(네트워크 중복)에서만 재사용한다 — 파일 업로드 재시도와는 무관하다.
 */
export async function createJob(
  brandId: string,
  options: { idempotencyKey?: string; extraBody?: { salesSite?: string } } = {},
): Promise<{ jobId: string; job: ApiJob }> {
  const brandIdNum = Number(brandId);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  const res = await authorizedFetch('/jobs', {
    method: 'POST',
    headers,
    // brandId는 int64 계약이다. mock brand id(문자열)는 숫자로 바꿀 수 없어 그대로 보낸다.
    body: JSON.stringify({ brandId: Number.isFinite(brandIdNum) ? brandIdNum : brandId, ...options.extraBody }),
  });
  // 실패 본문을 보존한다(patchJob 과 같은 방식 · 문구는 apiFetch 와 같다) — 생성 본문의 판매 사이트 입력 오류를 그 칸에 알리기 위해서다
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    throw new ApiRequestError(res.status, body, body != null ? errorMessageFromBody(body, res.status) : `API error: ${res.status}`);
  }
  const created = (await res.json()) as ApiJob;
  if (created.id == null) throw new Error('작업 생성 응답에 id가 없습니다.');
  return { jobId: String(created.id), job: created };
}

/** 4xx/5xx 응답에서 공통 Error의 error.code를 꺼낸다 (없으면 null) */
export function apiErrorCode(error: unknown): string | null {
  if (!(error instanceof ApiRequestError)) return null;
  const body = error.body as { error?: { code?: unknown } } | null;
  return typeof body?.error?.code === 'string' ? body.error.code : null;
}

/**
 * 원본 이미지 업로드 (API-SRC-02, multipart 다중). field 이름은 계약대로 `files`이고,
 * 전달한 순서대로 append한다. Content-Type은 직접 넣지 않는다 — 브라우저가
 * multipart boundary를 포함해 설정한다. 파일별 성공/실패는 200 응답의 results[]로
 * 오고, 요청 자체가 실패(413/415/네트워크 등)하면 ApiRequestError로 던진다.
 */
export async function uploadSourceImages(jobId: string, files: File[]): Promise<ApiSourceImageUploadResult> {
  const formData = new FormData();
  files.forEach((file) => {
    formData.append('files', file);
  });
  const res = await authorizedFetch(`/jobs/${jobId}/source-images`, { method: 'POST', body: formData });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiRequestError(res.status, body);
  return body as ApiSourceImageUploadResult;
}

/** 업로드된 원본 삭제 (API-SRC-04, 204 본문 없음) */
export async function deleteSourceImage(jobId: string, sourceImageId: number): Promise<void> {
  const res = await authorizedFetch(`/jobs/${jobId}/source-images/${sourceImageId}`, { method: 'DELETE' });
  if (!res.ok) throw new ApiRequestError(res.status, await res.json().catch(() => null));
}

/**
 * 작업 취소 (API-JOB-04, DELETE /jobs/{jobId}). 서버가 status 를 취소(구 서버 archived · 새 서버 cancelled)로 바꾸고 종속 리소스를
 * 정리한다. 진입점은 S0 ✕(F-JOB-07)이며 N1 draft · N2~N6 에서 같은 흐름으로 쓴다.
 */
export async function cancelJob(jobId: string): Promise<void> {
  const res = await authorizedFetch(`/jobs/${jobId}`, { method: 'DELETE' });
  if (!res.ok) throw new ApiRequestError(res.status, await res.json().catch(() => null));
}

/**
 * 처리 중단·직전 화면 복귀 (API-JOB-07, POST /jobs/{jobId}/abort). 본문·Idempotency-Key 없음. N2 → draft/N1 · N4 → review/N3,
 * 진행 중 task 는 cancelled. 그 밖의 상태는 409 INVALID_STATE(작업 상태 재확인 신호도 함께 난다 — job-state-conflict.ts).
 * 작업 취소(DELETE /jobs/{jobId}, archived + 종속 리소스 정리)와 다르다 — 이 요청은 작업을 남긴 채 이전 단계로 돌린다.
 * 멱등성이 계약에 없어 자동 재전송하지 않는다. 409·응답 유실의 판단은 호출부가 JOB-05 재조회로 한다(raw body 보존).
 */
export async function abortJob(jobId: string): Promise<ApiAbortResponse> {
  const res = await authorizedFetch(`/jobs/${jobId}/abort`, { method: 'POST' });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ApiRequestError(res.status, body);
  return (body ?? {}) as ApiAbortResponse;
}

/**
 * N4 오류 작업 단위 재시도 (API-JOB-08, POST /jobs/{jobId}/resume) — BE PR #157(9300950) 합의 계약 · 실서버 배포 미확인.
 * 본문 없음. 202 { jobId, status, currentStep, retriedTaskIds, fallbackSectionIds }. 409 INVALID_STATE · RETRY_NOT_ALLOWED(details.blocking).
 * 멱등성이 계약에 없어 자동 재전송하지 않는다. 화면 전환은 호출부가 JOB-05 재조회로 한다(응답 본문은 근거로 쓰지 않는다 — raw body 보존).
 */
export async function resumeJob(jobId: string): Promise<ApiJobResumeAccepted> {
  const res = await authorizedFetch(`/jobs/${jobId}/resume`, { method: 'POST' });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ApiRequestError(res.status, body);
  return (body ?? {}) as ApiJobResumeAccepted;
}

/** 원본 순서 재정렬 (API-SRC-03). order는 sourceImageId 배열이다. */
export function reorderSourceImages(jobId: string, order: number[]): Promise<ApiSourceImage[]> {
  return apiFetch<ApiSourceImage[]>(`/jobs/${jobId}/source-images/reorder`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ order }),
  });
}

/** N1 입력값 세팅 (JobPatch 부분 갱신). draft/N1 단계가 아니면 409 INVALID_STATE. */
/**
 * N1 값 저장 (API-JOB-03 PATCH). 실패하면 화면 문구는 공통 apiFetch 와 같게 두고, 입력 칸별 오류(400 VALIDATION_ERROR
 * details.fields[].loc — 판매 사이트 등)를 가릴 수 있도록 status · body 를 보존한 ApiRequestError 로 던진다.
 */
export async function patchJob(jobId: string, payload: ApiJobPatch): Promise<ApiJob> {
  const res = await authorizedFetch(`/jobs/${jobId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    let message = `API error: ${res.status}`;
    try {
      if (body != null) message = errorMessageFromBody(body, res.status);
    } catch {
      // 형식 밖 본문이면 status 기반 문구를 그대로 쓴다
    }
    throw new ApiRequestError(res.status, body, message);
  }
  return res.json() as Promise<ApiJob>;
}

// ─────────────────────────────────────────────
// N1 → N2 — 분석 시작
// ─────────────────────────────────────────────

/** 분석 시작 = N1 완료 → N2 진입 (API-ANL-01). draft 생성만으로 자동 시작되지 않는다 — 이 호출이 게이트다. */
export function analyzeJob(jobId: string): Promise<ApiAcceptedTask> {
  return apiFetch<ApiAcceptedTask>(`/jobs/${jobId}/analyze`, { method: 'POST' });
}

/**
 * N2 전체 분석 실패 [다시 시도] — 같은 ANL-01(POST /analyze · 본문 없음)이지만 HTTP 상태를 보존한다(400 · 409 · 5xx 를 구분해 안내).
 * N1 첫 분석 시작은 위 analyzeJob 그대로 둔다(그 화면의 오류 문구 처리를 바꾸지 않는다). 자동 재전송하지 않는다.
 */
export async function retryAnalyzeJob(jobId: string): Promise<ApiAcceptedTask> {
  const res = await authorizedFetch(`/jobs/${jobId}/analyze`, { method: 'POST' });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ApiRequestError(res.status, body);
  return (body ?? {}) as ApiAcceptedTask;
}

// ─────────────────────────────────────────────
// N3 — 섹션 (3단계: N3 UI가 ApiSection을 직접 소비하도록 전환 — 2단계에서
// 쓰던 legacy SectionsResponse 변환 adapter는 제거했다)
// ─────────────────────────────────────────────

export function getSections(jobId: string): Promise<ApiSectionList> {
  return apiFetch<ApiSectionList>(`/jobs/${jobId}/sections`);
}

/** 섹션 상세(판정 근거 전체, API-SEC-02). 목록은 포함 섹션의 verdicts를 빈 배열로 준다. */
export function getSectionDetail(jobId: string, sectionId: number): Promise<ApiSection> {
  return apiFetch<ApiSection>(`/jobs/${jobId}/sections/${sectionId}`);
}

/**
 * N3(버튼)·N5(휴지통) 공용 PATCH. body는 실제 계약대로 { action, revision }이다 —
 * bucket 값을 그대로 보내지 않는다. exclude→include 이동은 action='restore',
 * include→exclude 이동은 action='exclude'. excludedStage는 서버가 현재
 * currentStep 기준으로 기록하므로 FE가 보내지 않는다. 응답은 갱신된 전체
 * Section이다.
 *
 * sectionPatch 「저장 공통」 — Idempotency-Key 를 보내면 revision 이 필수다(lib/api/idempotent-patch.ts).
 * 409(REVISION_CONFLICT details.current · DUPLICATE · INVALID_STATE)를 호출부가 error.code 로 가르도록 raw body 를 보존하는
 * ApiRequestError 를 던지고, 성공 응답은 재생 헤더(Idempotent-Replayed) 여부와 함께 돌려준다.
 */
export async function updateSectionBucket(
  jobId: string,
  sectionId: number,
  payload: ApiSectionPatch,
  options: IdempotentPatchOptions = {},
): Promise<IdempotentPatchResponse<ApiSection>> {
  return sendIdempotentPatch<ApiSection>(`/jobs/${jobId}/sections/${sectionId}`, payload, options);
}

/**
 * 이대로 진행 = N3 → N4 (API-SEC-04). 전 섹션 제외면 409 ALL_SECTIONS_EXCLUDED —
 * N3가 error.code로 분기하도록 confirmN5와 같이 raw body를 보존하는 ApiRequestError를 던진다.
 */
export async function proceedSections(jobId: string): Promise<ApiAcceptedTask> {
  const res = await authorizedFetch(`/jobs/${jobId}/sections/proceed`, { method: 'POST' });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiRequestError(res.status, body);
  return body as ApiAcceptedTask;
}

/**
 * N1 소스 이미지 목록 조회 (x-screen: N1, N3에서도 재사용 가능). fileUrl은
 * presigned(5분 만료)라 응답을 그대로 로컬 캐시에 복제해 오래 쓰지 않는다 —
 * React Query 응답 범위 안에서만 사용한다. 이번 단계에서는 UI에 연결하지
 * 않는다.
 */
export function getSourceImages(jobId: string): Promise<ApiSourceImage[]> {
  return apiFetch<ApiSourceImage[]>(`/jobs/${jobId}/source-images`);
}

// ─────────────────────────────────────────────
// N5 — 실제 계약(v3.4.2) 조회. 경로는 실제 backend 상대경로를 그대로 쓴다 —
// mock 전용 `/api/...` 프리픽스를 추가하지 않는다(CLAUDE.md 엔드포인트 규칙).
//
// 5단계: 구 /api/jobs/:jobId/review·preview(getReview/getPreview, v3.4.1
// 계약)와 구 번역 수정(updateTranslation, /api/text-blocks/:blockId/translation)은
// 실제 호출부가 전혀 남아있지 않음을 확인하고 제거했다 — N5는 이제 아래
// 함수들만 쓴다.
// ─────────────────────────────────────────────

/** N5 헤더(targetCountry/targetLanguage)용 job 조회 (API-JOB-03) */
export function getJob(jobId: string): Promise<ApiJob> {
  return apiFetch<ApiJob>(`/jobs/${jobId}`);
}

/** 섹션 단위 lazy-load. sectionId 생략 시 job 전체 블록을 받는다 (API-CFM-01) */
export function getN5Blocks(jobId: string, sectionId?: number): Promise<ApiTextBlock[]> {
  const url =
    sectionId != null
      ? `/jobs/${jobId}/blocks?sectionId=${sectionId}`
      : `/jobs/${jobId}/blocks`;
  return apiFetch<ApiTextBlock[]>(url);
}

/** N5 좌측 뷰어 다폭 프리뷰 조회 (API-CFM-03, v3.4.2) */
export function getN5Preview(jobId: string): Promise<ApiReviewPreview> {
  return apiFetch<ApiReviewPreview>(`/jobs/${jobId}/preview`);
}

/**
 * 번역문 수정 (API-CFM-02, v3.4.2). revision 낙관적 잠금 — 불일치 시 409
 * REVISION_CONFLICT(ApiRequestError로 던짐, body에 원본 Error 응답 보존).
 * idempotencyKey — blockPatch 「저장 공통」의 Idempotency-Key. 사용자 조작마다 새 키이고,
 * 같은 키는 같은 조작의 같은 본문 재전송에만 쓴다(lib/api/idempotent-patch.ts). 성공 응답은 재생 여부와 함께 돌려준다 —
 * 재생 응답의 block 은 최초 요청 때 값이라 화면 캐시를 덮지 않는다(lib/queries/pixlate.ts usePatchN5BlockMutation).
 */
export async function patchN5Block(
  jobId: string,
  blockId: number,
  payload: ApiBlockPatch,
  options: IdempotentPatchOptions = {},
): Promise<IdempotentPatchResponse<ApiBlockPatchResponse>> {
  return sendIdempotentPatch<ApiBlockPatchResponse>(`/jobs/${jobId}/blocks/${blockId}`, payload, options);
}

export interface IdempotentPatchOptions {
  idempotencyKey?: string | null;
  /** 응답 대기 상한(ms). 넘으면 요청을 끊고 TimeoutError — 서버 커밋 여부를 알 수 없는 결과 불명이다 */
  timeoutMs?: number;
}

export interface IdempotentPatchResponse<T> {
  data: T;
  /** 응답 헤더 Idempotent-Replayed: true — 같은 키·같은 요청의 최초 응답 재생 */
  replayed: boolean;
}

// ─────────────────────────────────────────────
// A+ 결과 판(BE openapi 7b009f2 — aplusGet · aplusTextSlotPatch · aplusModulePatch). 호출은 A+ 실사용 릴리스 범위
// (lib/aplus/live-release.ts)가 켜졌고 작업이 A+ 작업일 때만이다. 응답 형식 확인은 lib/aplus/public-response.ts 가 한다.
// 두 PATCH 는 블록 PATCH 와 같은 「저장 공통」(Idempotency-Key · Idempotent-Replayed · 409 REVISION_CONFLICT details.current · 503)이다.
// ─────────────────────────────────────────────

/** GET /jobs/{jobId}/aplus — 결과 판이 없으면 200 + resultId null · 빈 배열 */
export function getAplusResult(jobId: string): Promise<unknown> {
  return apiFetch<unknown>(`/jobs/${jobId}/aplus`);
}

/** PATCH /jobs/{jobId}/aplus/text-slots/{textSlotId} — 본문은 바꾼 필드만(text · layoutAdjust) + revision. 응답 { textSlot, rerenderTaskId } */
export function patchAplusTextSlot(
  jobId: string,
  textSlotId: number,
  payload: { text?: string; revision: number; layoutAdjust?: { box?: { x: number; y: number; w: number; h: number } | null; fontScale?: number | null } | null },
  options: IdempotentPatchOptions = {},
): Promise<IdempotentPatchResponse<{ textSlot: unknown; rerenderTaskId: number | null }>> {
  return sendIdempotentPatch(`/jobs/${jobId}/aplus/text-slots/${textSlotId}`, payload, options);
}

/** PATCH /jobs/{jobId}/aplus/modules/{moduleId} — { action: exclude | restore, revision }. 응답은 갱신된 모듈 전체 */
export function patchAplusModule(
  jobId: string,
  moduleId: number,
  payload: { action: 'exclude' | 'restore'; revision: number },
  options: IdempotentPatchOptions = {},
): Promise<IdempotentPatchResponse<unknown>> {
  return sendIdempotentPatch(`/jobs/${jobId}/aplus/modules/${moduleId}`, payload, options);
}

/** 블록·섹션 PATCH 공통 전송. 같은 본문 객체는 같은 JSON 으로 직렬화된다(요청 기록의 본문은 freeze 돼 바뀌지 않는다) */
async function sendIdempotentPatch<T>(url: string, payload: unknown, options: IdempotentPatchOptions): Promise<IdempotentPatchResponse<T>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  const res = await authorizedFetch(url, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(payload),
    signal: options.timeoutMs != null ? AbortSignal.timeout(options.timeoutMs) : undefined,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiRequestError(res.status, body);
  return { data: body as T, replayed: isReplayedResponse(res.headers) };
}

/**
 * job 비동기 큐 상태 조회 (API-JOB-05, x-screen: N2·N4·N6). N5의
 * rerenderTaskId polling(items[]에서 찾음)과 N2/N4/N6 페이지 레벨 진행 polling
 * (currentStep/userFacingStatus)이 이 하나의 엔드포인트를 공유한다 — 오늘(N1→N6
 * happy path) 작업에서 job 전체 공용으로 승격했다.
 */
/**
 * 실패 작업 재시도 (API-JOB-06). translate·render 의 failed 만 받는다(그 밖 409 RETRY_NOT_ALLOWED). 응답은 새 시도의 JobAsyncTaskItem —
 * 서버는 재시도를 새 시도 행으로 만들어 응답 taskId 가 새 시도다. 그 taskId 를 /tasks 로 추적한다.
 */
export function retryJobTask(jobId: string, taskId: number): Promise<ApiJobAsyncTaskItem> {
  return apiFetch<ApiJobAsyncTaskItem>(`/jobs/${jobId}/tasks/${taskId}/retry`, { method: 'POST' });
}

export async function getJobTasks(jobId: string): Promise<ApiJobTaskStatus> {
  // HTTP status 를 보존한다 — 미소유·없는 작업의 404 는 query 재시도·polling 을 멈추는 근거다(lib/queries/pixlate.ts). 문구는 기존과 같다
  const res = await authorizedFetch(`/jobs/${jobId}/tasks`);
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = new ApiRequestError(res.status, body);
    error.message = errorMessageFromBody(body, res.status);
    throw error;
  }
  return body as ApiJobTaskStatus;
}

/** 작업이 없거나 이 계정이 접근할 수 없음(계약: 미소유도 404 NOT_FOUND — 둘을 구분하지 않는다) */
export function isJobNotFoundError(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404;
}

/**
 * N5 검수 확정 = N5→N6 (API-CFM-04, v3.4.2). 전 섹션 제외면 409
 * ALL_SECTIONS_EXCLUDED, acknowledgedWarnings가 서버의 현재 미해결 경고
 * 집합과 다르면 409 INVALID_STATE(+현재 경고 목록) — 둘 다 ApiRequestError로
 * 던져 error.code로 분기할 수 있게 한다(patchN5Block과 같은 패턴).
 * 200 본문은 실제 서버의 세 필드({ jobId, status, currentStep })와 명세의 전체 Job 을 함께 받아 같은 세 값으로 줄인다
 * (lib/n5/confirm-response.ts). 전체 Job 으로 다루지 않는다.
 */
export async function confirmN5(jobId: string, payload: ApiConfirmRequest): Promise<ConfirmResult> {
  const res = await authorizedFetch(`/jobs/${jobId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiRequestError(res.status, body);
  return toConfirmResult(body);
}

// ─────────────────────────────────────────────
// N6 — 저장 및 내보내기. 실제 계약(OpenAPI, N6 Save & Export)으로 맞췄다 —
// mock 전용 /api 프리픽스를 쓰지 않는다.
//
// happy path: render → tasks polling(job 단위 taskType=render) → deliverables
// → validation → export → exports/{artifactId}/download → save.
// ─────────────────────────────────────────────

/**
 * 최종 이미지 (재)렌더링 트리거 (API-FIN-01). 최초 렌더는 N5 confirm(CFM-04)이
 * 자동 등록하므로, N6 진입 시 무조건 이 함수를 호출하지 않는다 — 현재
 * task 상태(getJobTasks)에 진행 중인 render task가 없을 때만(또는 재렌더가
 * 필요할 때만) 호출한다. 렌더 진행/실패는 이 응답이 아니라 renderTaskId로
 * GET /jobs/:jobId/tasks를 폴링해 판별한다(taskType=render).
 */
export function renderStart(jobId: string): Promise<ApiRenderResponse> {
  return apiFetch<ApiRenderResponse>(`/jobs/${jobId}/render`, { method: 'POST' });
}

/** 산출물 목록 + 검증 요약 + 구성요소 상태 조회 (API-FIN-02) */
export function getDeliverables(jobId: string): Promise<ApiDeliverableList> {
  return apiFetch<ApiDeliverableList>(`/jobs/${jobId}/deliverables`);
}

/** 규격 검증 상세 조회 (API-FIN-03) */
export function getValidation(jobId: string): Promise<ApiValidationDetail[]> {
  return apiFetch<ApiValidationDetail[]>(`/jobs/${jobId}/validation`);
}

/** 선택한 구성요소를 묶어 export.zip 생성 (API-FIN-04) */
export function createExport(jobId: string, payload: ApiExportRequest): Promise<ApiExportResponse> {
  return apiFetch<ApiExportResponse>(`/jobs/${jobId}/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/** 생성된 산출물의 presigned 다운로드 정보 조회 (API-FIN-05, 5분 만료) */
export function getExportDownload(jobId: string, artifactId: number): Promise<ApiDownloadResponse> {
  return apiFetch<ApiDownloadResponse>(`/jobs/${jobId}/exports/${artifactId}/download`);
}

/**
 * 첫 다운로드 = 다운로드 링크 + 완료 기록 (API-FIN-05 POST, exportDownloadComplete) — BE PR #160(4b1f18e) 계약 · 미병합 · dev 미확인.
 * 본문 없음. 저장 대기면 서버가 완료(done/N6 · is_saved · saved_at)를 기록한 뒤 링크를 주고, 이미 완료면 savedAt 을 바꾸지 않고 링크만 준다.
 * 404(산출물·작업 없음) · 409 INVALID_STATE(취소·완료할 수 없는 상태, 사유 없음)는 raw body 를 보존해 던진다 — 호출부가 GET 으로 대신하지 않는다.
 * 켜는 조건은 lib/n6/release-scope.ts(isN6FirstDownloadEnabled).
 */
export async function completeExportDownload(jobId: string, artifactId: number): Promise<ApiDownloadResponse> {
  const res = await authorizedFetch(`/jobs/${jobId}/exports/${artifactId}/download`, { method: 'POST' });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ApiRequestError(res.status, body);
  return (body ?? {}) as ApiDownloadResponse;
}

/**
 * N6 행별 개별 다운로드 — 타입별 presigned (API-FIN-05, exportDownloadByType).
 * export 묶음 생성(POST /export) 없이 구성요소 하나만 바로 받는다. artifactType
 * 생략 시 서버 기본값은 zip이지만, 이 화면에서는 항상 images|csv|html 중
 * 하나를 명시해서 부른다 — psd는 호출하지 않는다(12월 예정, 항상 비활성).
 */
export function getExportDownloadByType(
  jobId: string,
  artifactType: ApiExportArtifactType,
): Promise<ApiDownloadResponse> {
  return apiFetch<ApiDownloadResponse>(
    `/jobs/${jobId}/export/download?artifactType=${encodeURIComponent(artifactType ?? 'zip')}`,
  );
}

/**
 * M1 보관함 재다운로드(F-LST-06) — N6 와 같은 계약(API-FIN-04 POST /export → API-FIN-05 GET /exports/{artifactId}/download)을 쓰되,
 * 실패 status · 본문을 보존한다(ApiRequestError · 문구는 apiFetch 와 같다). 첫 다운로드 POST(완료 기록)는 쓰지 않는다 —
 * 이미 저장된 작업이라 saved_at 을 다시 쓰지 않는다(BE finalize.py: GET 은 상태를 바꾸지 않는다). N6 경로(createExport · getExportDownload)는 그대로다.
 */
async function libraryFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await authorizedFetch(url, init);
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    throw new ApiRequestError(res.status, body, body != null ? errorMessageFromBody(body, res.status) : `API error: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export function createLibraryExport(jobId: number, components: string[]): Promise<ApiExportResponse> {
  return libraryFetch<ApiExportResponse>(`/jobs/${jobId}/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ components } satisfies ApiExportRequest),
  });
}

export function getLibraryExportDownload(jobId: number, artifactId: number): Promise<ApiDownloadResponse> {
  return libraryFetch<ApiDownloadResponse>(`/jobs/${jobId}/exports/${artifactId}/download`);
}

/**
 * M1 결과물 카드 삭제(F-LST-04) — DELETE /library/{jobId}. OpenAPI 자리만 있고 상세 계약 · 서버 구현이 없다(lib/library/delete.ts 가 켤 때만 부른다).
 * 2xx 면 삭제로 보고 본문은 읽지 않는다(형식 미확정). 실패는 status · 본문을 보존한다.
 */
export async function deleteLibraryCard(jobId: number): Promise<void> {
  const res = await authorizedFetch(`/library/${jobId}`, { method: 'DELETE' });
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    throw new ApiRequestError(res.status, body, body != null ? errorMessageFromBody(body, res.status) : `API error: ${res.status}`);
  }
}

/** 저장 = 보관함 카드 생성 (API-FIN-06). 응답은 { saved: boolean }이 아니라 LibraryCard다. */
export function saveJob(jobId: string, payload?: ApiSaveRequest): Promise<ApiLibraryCard> {
  return apiFetch<ApiLibraryCard>(`/jobs/${jobId}/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  });
}

/**
 * M1 보관함 카드 목록 (API-LIB-01). job(is_saved=true) 투영 — 페이지네이션 파라미터 없음.
 * brandId 를 주면 그 브랜드만(서버 8cf2529 — 남의 · 없는 브랜드 404 brand_not_found, 형식 오류 422). null 이면 전체(기존 동작).
 */
export async function getLibrary(brandId: number | null = null): Promise<ApiLibraryCard[]> {
  if (brandId == null) return apiFetch<ApiLibraryCard[]>('/library');
  const res = await authorizedFetch(`/library?brandId=${brandId}`);
  if (!res.ok) throw new ApiRequestError(res.status, await res.json().catch(() => null));
  return (await res.json()) as ApiLibraryCard[];
}

// ─────────────────────────────────────────────
// Master — 국가/언어 기준 목록 (API-MST-01/02). 코드값 → 표시 이름의 정본이다.
// ─────────────────────────────────────────────

export function getMasterCountries(): Promise<ApiCountry[]> {
  return apiFetch<ApiCountry[]>('/master/countries');
}

export function getMasterLanguages(): Promise<ApiLanguage[]> {
  return apiFetch<ApiLanguage[]>('/master/languages');
}

/** 규격(판매 채널) 목록 (masterChannelSpecs). Job.channelSpecId 의 표시 이름을 찾는 데 쓴다 */
export function getMasterChannelSpecs(): Promise<ApiChannelSpec[]> {
  return apiFetch<ApiChannelSpec[]>('/master/channel-specs');
}

/** N1 카테고리 트리 (API-MST-04). 평면 노드 배열 — 트리 구성은 app/jobs/new/_lib/category-tree.ts */
export function getMasterCategories(): Promise<ApiCategory[]> {
  return apiFetch<ApiCategory[]>('/master/categories');
}

/**
 * 판매 사이트 목록 (GET /master/sales-sites — BE 12-01 제안 계약 · OpenAPI 미반영). 실패를 빈 목록으로 바꾸지 않도록 결과를 그대로 돌려준다
 * (app/jobs/new/_lib/sales-site.ts toSalesSiteListState 가 미지원 · 실패 · 빈 목록 · 정상으로 나눈다). 네트워크 실패는 status null.
 */
export async function getMasterSalesSites(): Promise<{ ok: true; body: unknown } | { ok: false; status: number | null }> {
  try {
    const res = await authorizedFetch('/master/sales-sites');
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, body: await res.json().catch(() => null) };
  } catch {
    return { ok: false, status: null };
  }
}

// ─────────────────────────────────────────────
// M2 — 브랜드 정보·로고 (brandList/brandCreate/brandGet/brandUpdate/brandLogoList/brandLogoCreate/brandLogoDelete).
// 404(미소유 포함)를 화면에서 구분해야 해서 실패 시 status·body 를 보존하는 ApiRequestError 를 던진다.
// ─────────────────────────────────────────────

async function brandFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await authorizedFetch(url, init);
  if (!res.ok) throw new ApiRequestError(res.status, await res.json().catch(() => null));
  return res.json() as Promise<T>;
}

export function getBrands(): Promise<ApiBrand[]> {
  return brandFetch<ApiBrand[]>('/brands');
}

/**
 * 브랜드 등록(brandCreate) — 201 Brand. 400 VALIDATION_ERROR · 409 CONFLICT 는 ApiRequestError 로 던진다.
 * 같은 인증 계층(authorizedFetch)을 탄다. 자동 재시도하지 않는다(중복 생성 방지 — 한 사용자 동작에 POST 1회).
 */
export function createBrand(payload: ApiBrandCreate): Promise<ApiBrand> {
  return brandFetch<ApiBrand>('/brands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function getBrand(brandId: number): Promise<ApiBrand> {
  return brandFetch<ApiBrand>(`/brands/${brandId}`);
}

/** 부분 수정 — 바뀐 항목만 보낸다. 응답 Brand 가 화면 정본이다 */
export function updateBrand(brandId: number, payload: ApiBrandUpdate): Promise<ApiBrand> {
  return brandFetch<ApiBrand>(`/brands/${brandId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/** order_no ASC 그대로 온다 */
export function getBrandLogos(brandId: number): Promise<ApiBrandLogo[]> {
  return brandFetch<ApiBrandLogo[]>(`/brands/${brandId}/logos`);
}

/** 로고 1개 multipart(field `file`). 포맷 검증·SVG sanitize 는 서버 책임(415) — Content-Type 은 브라우저가 boundary 와 함께 정한다 */
export function uploadBrandLogo(brandId: number, file: File): Promise<ApiBrandLogo> {
  const formData = new FormData();
  formData.append('file', file);
  return brandFetch<ApiBrandLogo>(`/brands/${brandId}/logos`, { method: 'POST', body: formData });
}

export async function deleteBrandLogo(brandId: number, logoId: number): Promise<void> {
  const res = await authorizedFetch(`/brands/${brandId}/logos/${logoId}`, { method: 'DELETE' });
  if (!res.ok) throw new ApiRequestError(res.status, await res.json().catch(() => null));
}
