// ─────────────────────────────────────────────────────────────────
// N6 다운로드(묶음 · 행별) 결과 판단 — React·브라우저 API 를 쓰지 않는 순수 로직(scripts/verify-n6-first-download.mjs).
//
// 첫 다운로드 POST(BE PR #160 · 미병합 · dev 미확인)가 켜진 경우: POST /export → artifactId → POST /exports/{artifactId}/download.
// - 완료 여부는 FE 가 정하지 않는다 — 성공 · 실패 모두 JOB-03 · JOB-05 를 다시 받아 서버 값(isSaved 등)을 본다.
// - 오류 때 GET 으로 대신하지 않는다. 503 전용 · details.reason 은 합의 전이라 나누지 않는다.
// - 응답 유실 · 5xx 뒤 사용자가 다시 누르면 같은 artifactId 로 POST 만 다시 보낸다(서버가 작업 행을 잠근 채 실제 상태로 다시 판정 —
//   완료 전이는 한 번뿐). 404 는 그 산출물을 다시 쓰지 않는다(새로 내보낸다).
// ─────────────────────────────────────────────────────────────────

/** 다운로드가 어디서 어떻게 끝났는가 */
export type N6DownloadFailure =
  /** 계정·세션이 바뀌어 이전 요청 결과를 버렸다 — 안내 · 재조회 없음 */
  | 'session-changed'
  /** 404 — 산출물(또는 작업)이 없다 */
  | 'not-found'
  /** 409 — 지금 작업 상태에서 받을 수 없다(취소 · 렌더 중 · 오류 등 — 사유 값은 합의 전) */
  | 'conflict'
  /** 그 밖의 HTTP 오류(5xx 등) — 서버가 완료를 기록했는지 알 수 없다 */
  | 'server'
  /** 응답을 받지 못했다(네트워크 · 시간 초과) — 서버가 완료를 기록했는지 알 수 없다 */
  | 'unknown'
  /** 200 이었지만 다운로드 주소가 없다 — 서버 완료 기록은 되돌리지 않는다 */
  | 'no-url';

export function n6DownloadFailureOf(input: { sessionChanged: boolean; status: number | null; missingUrl?: boolean }): N6DownloadFailure {
  if (input.sessionChanged) return 'session-changed';
  if (input.missingUrl) return 'no-url';
  if (input.status == null) return 'unknown';
  if (input.status === 404) return 'not-found';
  if (input.status === 409) return 'conflict';
  return 'server';
}

/** 사용자가 다시 누를 때 같은 artifactId 를 다시 쓸 수 있는가(결과를 모르는 실패 · 주소만 못 받은 경우) */
export function canReuseArtifact(failure: N6DownloadFailure): boolean {
  return failure === 'unknown' || failure === 'server' || failure === 'no-url';
}

/** 실패 뒤 작업 상태(JOB-03 · JOB-05)를 다시 받아야 하는가 — 세션이 바뀐 경우만 빼고 모두 */
export function needsStatusRecheck(failure: N6DownloadFailure): boolean {
  return failure !== 'session-changed';
}

/** 실패 뒤 보관함 목록을 다시 받아야 하는가 — 서버가 완료를 기록했을 수 있는 경우 */
export function mayHaveCompleted(failure: N6DownloadFailure): boolean {
  return failure === 'unknown' || failure === 'server' || failure === 'no-url';
}

/** 기존 GET 흐름 안내(실제 API 모드 · 스위치 꺼진 Mock) — 기존 문구 그대로 */
export const N6_DOWNLOAD_LEGACY_ERROR = '다운로드 링크를 가져오지 못했습니다.';

export const N6_FIRST_DOWNLOAD_NOTICE: Record<Exclude<N6DownloadFailure, 'session-changed'>, string> = {
  'not-found': '내보낸 파일을 찾을 수 없습니다. 다시 내보내 주세요.',
  conflict: '지금 작업 상태에서는 다운로드할 수 없습니다. 작업 상태를 다시 확인했습니다.',
  server: '다운로드 링크를 가져오지 못했습니다. 다시 시도해 주세요.',
  unknown: '다운로드 결과를 확인하지 못했습니다. 작업 상태를 다시 확인했습니다. 다시 시도해 주세요.',
  'no-url': '다운로드 주소를 받지 못했습니다. 다시 시도해 주세요.',
};

/**
 * 실패 뒤 작업 상태(JOB-03 · JOB-05) 재조회 결과 — 「다시 확인했습니다」는 재조회가 실제로 성공했을 때만 쓴다.
 * confirmed = 재조회 성공(화면이 서버 값으로 바뀌었다) · failed = 재조회도 실패(상태를 모른다 — 완료·취소를 추정하지 않는다) · null = 재조회하지 않음
 */
export type N6StatusRecheck = 'confirmed' | 'failed' | null;

/** 재조회가 실패했을 때의 안내(FE 초안 — PM 문구 확인 전). 상태를 확인했다고 말하지 않는다 */
export const N6_FIRST_DOWNLOAD_NOTICE_RECHECK_FAILED: Partial<Record<Exclude<N6DownloadFailure, 'session-changed'>, string>> = {
  conflict: '지금 작업 상태에서는 다운로드할 수 없습니다. 작업 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  unknown: '다운로드 결과를 확인하지 못했습니다. 작업 상태도 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
};

/** 화면 안내 — 세션이 바뀐 경우는 안내하지 않는다(null). 재조회에 실패했으면 「다시 확인했습니다」를 쓰지 않는다 */
export function n6DownloadErrorText(failure: N6DownloadFailure, firstDownloadEnabled: boolean, recheck: N6StatusRecheck = null): string | null {
  if (failure === 'session-changed') return null;
  if (!firstDownloadEnabled) return N6_DOWNLOAD_LEGACY_ERROR;
  if (recheck === 'failed') return N6_FIRST_DOWNLOAD_NOTICE_RECHECK_FAILED[failure] ?? N6_FIRST_DOWNLOAD_NOTICE[failure];
  return N6_FIRST_DOWNLOAD_NOTICE[failure];
}

/** 묶음 다운로드 버튼 문구 — 첫 다운로드가 완료를 기록할 때만 Figma 문구(「저장하고 선택 항목 내보내기」)로 되돌린다 */
export function n6ExportButtonLabel(firstDownloadEnabled: boolean): string {
  return firstDownloadEnabled ? '저장하고 선택 항목 내보내기' : '선택 항목 내보내기';
}

/** 다시 시도할 때 같은 산출물을 쓸지 — 같은 구성요소 묶음일 때만(순서 무관) */
export function artifactKeyOf(components: readonly string[]): string {
  return [...components].sort().join(',');
}
