/**
 * M1 보관함 다운로드(PRD F-LST-06) — 화면 판단만 담은 순수 함수(scripts/verify-library-download.mjs).
 *
 * 계약(BE develop bf0a90c · OpenAPI 3.5.10): 작업 하나씩 — GET /jobs/{jobId}/deliverables(구성요소 상태) →
 * POST /jobs/{jobId}/export {components} → GET /jobs/{jobId}/exports/{artifactId}/download(presigned 5분).
 * - 여러 작업을 한 번에 받는 계약은 없다 — 2건 이상 선택이면 내려받지 않고 알린다(반복 자동 다운로드 · 브라우저 ZIP 으로 대신하지 않는다).
 * - 지원 산출물은 서버 응답(components[].isActive)으로만 정한다. HTML(이후) · PSD(비활성)는 정책상 끈다. manifest 는 서버 전용이라 목록에 없다.
 * - 완료 작업 재다운로드는 GET 링크만 쓴다 — 첫 다운로드 POST(완료 기록)와 섞지 않는다(최초 저장 시각을 바꾸지 않는다).
 * - presigned URL 은 누를 때마다 새로 받고 저장하지 않는다. 이미 만료된 링크는 쓰지 않는다.
 * 한계(docs/m1-download-delete-integration-2026-12-02.md): BE 는 일부 이미지를 읽지 못해도 성공분만 ZIP 으로 묶고 실패 정보를 응답에 주지 않는다 —
 * FE 는 받은 파일이 완전하다고 표시하거나 추정하지 않는다(부분 실패 · 무결성 계약 회신 대기).
 */

export type LibraryOutputKey = 'images' | 'html' | 'csv' | 'psd';

/** 정책상 끄는 산출물 — HTML 은 이후(PM 12-01) · PSD 비활성. 서버가 활성이라 해도 켜지 않는다 */
export const LIBRARY_POLICY_DISABLED: ReadonlySet<LibraryOutputKey> = new Set(['html', 'psd']);

export type LibraryDownloadTarget = { kind: 'none' } | { kind: 'single'; jobId: number } | { kind: 'multiple'; count: number };

/** 현재 검색 · 필터 결과 안에서 고른 카드(순서 무관) → 다운로드 대상 */
export function libraryDownloadTarget(selectedVisibleIds: readonly number[]): LibraryDownloadTarget {
  const ids = [...new Set(selectedVisibleIds)];
  if (ids.length === 0) return { kind: 'none' };
  if (ids.length === 1) return { kind: 'single', jobId: ids[0] };
  return { kind: 'multiple', count: ids.length };
}

export type LibraryComponentsState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'loaded'; components: readonly { type?: string | null; isActive?: boolean | null }[] };

export type LibraryOutputAvailability = 'available' | 'policy-disabled' | 'unavailable' | 'loading' | 'failed';

/** 한 산출물을 지금 고르거나 받을 수 있는지 — 정책 비활성이 먼저, 그다음 서버 구성요소 상태(없거나 비활성이면 받을 수 없음) */
export function libraryOutputAvailability(key: LibraryOutputKey, state: LibraryComponentsState): LibraryOutputAvailability {
  if (LIBRARY_POLICY_DISABLED.has(key)) return 'policy-disabled';
  if (state.kind !== 'loaded') return state.kind;
  return state.components.some((c) => c.type === key && c.isActive === true) ? 'available' : 'unavailable';
}

/** 묶음 다운로드에 보낼 구성요소 — 고른 것 중 지금 받을 수 있는 것만(표시 순서) */
export function libraryExportComponents(order: readonly LibraryOutputKey[], checked: ReadonlySet<LibraryOutputKey>, state: LibraryComponentsState): LibraryOutputKey[] {
  return order.filter((key) => checked.has(key) && libraryOutputAvailability(key, state) === 'available');
}

/** 받은 다운로드 링크를 쓸 수 있는가 — url 이 있어야 하고, expiresAt 이 읽히면 아직 지나지 않아야 한다 */
export function isUsableLibraryDownloadLink(link: { url?: string | null; expiresAt?: string | null } | null | undefined, now: number): boolean {
  if (!link || typeof link.url !== 'string' || link.url === '') return false;
  if (link.expiresAt == null) return true;
  const t = Date.parse(link.expiresAt);
  return Number.isNaN(t) || t > now;
}

export type LibraryDownloadFailure =
  | { stage: 'export' | 'download'; kind: 'unsupported' | 'not-found' | 'state' | 'server' | 'network' | 'expired'; retryable: boolean }
  | { stage: 'export' | 'download'; kind: 'session-changed'; retryable: false };

/**
 * 실패 분류 — status · 서버 retryable 로만 정한다(문구로 분기하지 않는다).
 * status 가 없으면(연결 끊김 · 응답 유실) 다시 누를 수 있다. 다시 누르면 처음부터(새 내보내기 · 새 링크) 다시 한다.
 */
export function classifyLibraryDownloadFailure(
  stage: 'export' | 'download',
  error: { status?: number | null; body?: unknown; sessionChanged?: boolean; expired?: boolean },
): LibraryDownloadFailure {
  if (error.sessionChanged) return { stage, kind: 'session-changed', retryable: false };
  if (error.expired) return { stage, kind: 'expired', retryable: true };
  const status = error.status ?? null;
  const body = error.body as { error?: { retryable?: unknown } } | null | undefined;
  const serverRetryable = typeof body?.error?.retryable === 'boolean' ? body.error.retryable : null;
  if (status == null) return { stage, kind: 'network', retryable: true };
  if (status === 400) return { stage, kind: 'unsupported', retryable: false };
  if (status === 404) return { stage, kind: 'not-found', retryable: stage === 'download' };
  if (status === 409) return { stage, kind: 'state', retryable: false };
  return { stage, kind: 'server', retryable: serverRetryable ?? status >= 500 };
}

/** 안내 문구 — 성공처럼 보이지 않게, 다시 누를 수 있을 때만 「다시 시도」를 말한다. 계정이 바뀐 경우는 안내하지 않는다(null) */
export function libraryDownloadFailureText(failure: LibraryDownloadFailure): string | null {
  switch (failure.kind) {
    case 'session-changed':
      return null;
    case 'unsupported':
      return '선택한 산출물은 지금 내려받을 수 없습니다.';
    case 'not-found':
      return failure.stage === 'export'
        ? '작업을 찾을 수 없거나 접근할 수 없습니다.'
        : '다운로드 링크를 받지 못했습니다. 다시 시도해 주세요.';
    case 'state':
      return '이 작업은 지금 내려받을 수 없습니다.';
    case 'expired':
      return '다운로드 링크가 만료되었습니다. 다시 시도해 주세요.';
    case 'network':
    case 'server':
      return failure.retryable
        ? `${failure.stage === 'export' ? '파일을 만들지' : '다운로드 링크를 받지'} 못했습니다. 다시 시도해 주세요.`
        : `${failure.stage === 'export' ? '파일을 만들지' : '다운로드 링크를 받지'} 못했습니다.`;
  }
}
