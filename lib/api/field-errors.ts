/**
 * 공통 오류 본문 { error: { code, message, retryable, details?, traceId } } 의 필드 오류(details.fields[].loc) 파서 — 작은 순수 함수.
 *
 * - status · error.code 로만 유효성 오류를 고른다(message · msg 문자열로 분기하지 않는다).
 * - loc 첫 칸이 요청 위치(body · query · path · header · cookie)면 따로 떼어 둔다. 접두어가 없는 loc 은 location=null 그대로 —
 *   어느 쪽인지 추정하지 않고, 쓰는 쪽이 접두어 없음을 받아들일지 정한다.
 * - 정상 필드 오류(fields)와 형식이 틀린 응답(malformed)을 구분한다. 형식이 틀린 항목은 버리고 개수만 남긴다.
 * - 400 · 422 중 무엇을 받을지는 쓰는 쪽이 정한다 — BE 공통 오류 계약 변경안이 확정되지 않아 기존 화면 분기는 바꾸지 않는다.
 *
 * React · 경로 별칭 없이 Node 에서 검증한다(scripts/verify-api-field-errors.mjs).
 */

export type ApiFieldLocation = 'body' | 'query' | 'path' | 'header' | 'cookie';

export interface ApiFieldError {
  /** 서버가 준 loc 그대로 */
  loc: (string | number)[];
  /** 요청 위치 접두어. 없으면 null(접두어 없는 loc) */
  location: ApiFieldLocation | null;
  /** 위치 접두어를 뗀 필드 경로 */
  path: (string | number)[];
  msg: string | null;
}

export type ApiFieldErrorParse =
  /** 유효성 오류가 아니다(다른 status · code · 본문 형식) */
  | { kind: 'not-validation' }
  /** VALIDATION_ERROR 지만 details.fields 가 없거나 읽을 수 있는 항목이 없다 */
  | { kind: 'malformed'; status: number }
  | { kind: 'fields'; status: number; fields: ApiFieldError[]; malformedEntries: number };

const LOCATIONS: readonly ApiFieldLocation[] = ['body', 'query', 'path', 'header', 'cookie'];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function apiErrorCodeOf(body: unknown): string | null {
  const error = isObj(body) && isObj(body.error) ? body.error : null;
  return typeof error?.code === 'string' ? error.code : null;
}

/** acceptStatuses — 유효성 오류로 받을 HTTP status(쓰는 쪽 계약 그대로) */
export function parseApiFieldErrors(status: number, body: unknown, acceptStatuses: readonly number[]): ApiFieldErrorParse {
  if (!acceptStatuses.includes(status) || apiErrorCodeOf(body) !== 'VALIDATION_ERROR') return { kind: 'not-validation' };
  const details = (body as { error: Record<string, unknown> }).error.details;
  const rawFields = isObj(details) ? details.fields : undefined;
  if (!Array.isArray(rawFields)) return { kind: 'malformed', status };
  const fields: ApiFieldError[] = [];
  let malformedEntries = 0;
  for (const entry of rawFields) {
    const loc = isObj(entry) ? entry.loc : undefined;
    if (!Array.isArray(loc) || loc.length === 0 || !loc.every((p) => (typeof p === 'string' && p !== '') || (typeof p === 'number' && Number.isInteger(p)))) {
      malformedEntries += 1;
      continue;
    }
    const head = loc[0];
    const location = typeof head === 'string' && (LOCATIONS as readonly string[]).includes(head) ? (head as ApiFieldLocation) : null;
    const path = location ? loc.slice(1) : [...loc];
    if (path.length === 0) {
      malformedEntries += 1;
      continue;
    }
    const msg = isObj(entry) && typeof entry.msg === 'string' ? entry.msg : null;
    fields.push({ loc: [...loc], location, path, msg });
  }
  return fields.length === 0 ? { kind: 'malformed', status } : { kind: 'fields', status, fields, malformedEntries };
}

/**
 * 최상위 본문 필드(path 길이 1) 오류가 있는가. allowUnprefixed=false 면 loc = ['body', field] 만,
 * true 면 접두어 없는 [field] 도 같은 필드로 본다(쓰는 쪽 계약이 정한다).
 */
export function hasBodyFieldError(parse: ApiFieldErrorParse, field: string, allowUnprefixed: boolean): boolean {
  if (parse.kind !== 'fields') return false;
  return parse.fields.some(
    (f) => f.path.length === 1 && f.path[0] === field && (f.location === 'body' || (allowUnprefixed && f.location === null)),
  );
}
