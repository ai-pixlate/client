// ─────────────────────────────────────────────────────────────────
// N5 검수 확정(API-CFM-04 POST /jobs/{jobId}/confirm) 200 응답 — React·브라우저 API 를 쓰지 않는 순수 로직.
//
// 명세(OpenAPI 3.5.10)는 200 본문을 전체 Job 으로 적었지만, 실제 서버 코드는 { jobId, status, currentStep } 세 필드만 준다.
// 두 모양을 모두 받아 같은 세 값으로 줄인다.
// - 이 값으로 전체 Job 캐시(JOB-03)를 덮어쓰지 않는다 — 세 필드 응답을 Job 으로 넣으면 다른 필드가 사라진다. JOB-03·JOB-05 는 다시 받는다.
// - 200 은 「확정 요청을 받았다」일 뿐이다. status 가 processing(렌더 중)·failed(렌더 입력 오류 등)일 수 있고,
//   렌더 완료·성공 여부는 이 응답이 아니라 JOB-05 재조회로 정한다.
// ─────────────────────────────────────────────────────────────────

/** 실제 서버 확정 응답(세 필드). 명세의 전체 Job 응답도 같은 이름의 값을 갖고 있어(id → jobId) 함께 받는다 */
export interface ApiConfirmResponse {
  jobId?: number | string | null;
  /** 전체 Job 응답의 작업 id — jobId 가 없을 때만 쓴다 */
  id?: number | string | null;
  status?: string | null;
  currentStep?: string | null;
}

/** 화면이 쓰는 확정 결과. 모르는 값은 null 로 둔다(추정해 채우지 않는다) */
export interface ConfirmResult {
  jobId: string | null;
  status: string | null;
  currentStep: string | null;
}

function textOrNull(value: unknown): string | null {
  if (typeof value === 'string') return value.length > 0 ? value : null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

export function toConfirmResult(body: unknown): ConfirmResult {
  if (body == null || typeof body !== 'object' || Array.isArray(body)) return { jobId: null, status: null, currentStep: null };
  const raw = body as Record<string, unknown>;
  return {
    jobId: textOrNull(raw.jobId) ?? textOrNull(raw.id),
    status: textOrNull(raw.status),
    currentStep: textOrNull(raw.currentStep),
  };
}

/**
 * 확정 응답이 N5 에 남았다고 분명히 말하는가 — currentStep 을 알고, 그 값이 N6 가 아닐 때만 true.
 * currentStep 이 없으면 판단하지 않는다(재조회한 JOB-05 가 화면을 정한다). status(processing·failed)는 여기서 보지 않는다.
 */
export function isUnexpectedConfirmStep(result: ConfirmResult): boolean {
  return result.currentStep != null && result.currentStep !== 'N6';
}
