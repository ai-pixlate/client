/**
 * N1 판매 사이트 선택(PRD v3.6.4 F-CH-12) — 화면 상태와 확인 모달 ①의 「다음부터 보지 않기」 기억.
 *
 * - 규격 선택(size-selection.ts)과 독립이다. 원본 유지에서도 보이고, 규격을 골라도 판매 사이트는 정해지지 않는다.
 * - 목록은 채널 정책 규칙 데이터가 있는 사이트만 둔다(12월 아마존). 처음은 미선택이고 다시 미선택으로 되돌릴 수 있다.
 * - 서버 저장 계약이 아직 없다(공개 OpenAPI 3.5.10 JobPatch에 판매 사이트 필드 없음). 그래서 실제 API로 보내지 않는다.
 *   channelSpecId(규격)로 대신 보내지도 않는다. 저장 계약이 생기면 buildSalesSitePatchFields 한 곳만 바꾼다.
 * - 저장되지 않은 동안에는 사이트 규칙 검사를 한 것처럼 보이지 않게 화면이 안내한다(isSalesSiteSaved).
 *
 * React를 쓰지 않는 순수 함수라 scripts/verify-n1-category-tree.mjs가 그대로 import한다.
 */

export const SALES_SITE_OPTIONS = [{ value: 'amazon', label: '아마존' }] as const;
export type SalesSite = (typeof SALES_SITE_OPTIONS)[number]['value'];

/** 판매 사이트를 작업에 저장하는 서버 계약이 배포됐는지. 확인 전까지 false — 값만 화면에 둔다 */
export const N1_SALES_SITE_SERVER_RELEASED = false;

export function isSalesSiteSaved(): boolean {
  return N1_SALES_SITE_SERVER_RELEASED;
}

/** select 값('' = 미선택) → 판매 사이트. 목록에 없는 값은 미선택으로 본다 */
export function parseSalesSite(value: string): SalesSite | null {
  return SALES_SITE_OPTIONS.find((o) => o.value === value)?.value ?? null;
}

/**
 * PATCH /jobs/{jobId}에 더할 판매 사이트 필드 — 저장 계약 확정 전에는 아무것도 보내지 않는다.
 * 필드 이름을 짐작해 실제 API에 싣지 않기 위한 경계다.
 */
export function buildSalesSitePatchFields(salesSite: SalesSite | null): Record<string, never> {
  void salesSite;
  return {};
}

/**
 * 확인 모달 ① — 「다음부터 보지 않기」(F-CH-12). 계정이 아니라 브라우저에 기억한다:
 * 창을 닫고 다시 접속해도 유지되고 같은 브라우저의 다른 계정에도 적용된다. 계정 정보는 담지 않는다.
 */
export const SALES_SITE_CONFIRM_SKIP_KEY = 'pixlate:n1:skip-sales-site-confirm';

/** localStorage를 쓸 수 없는 환경(차단·SSR)에서는 기억이 없는 것으로 본다 — 모달이 다시 뜨는 쪽이 안전하다 */
export function readSalesSiteConfirmSkipped(storage: Pick<Storage, 'getItem'> | null): boolean {
  try {
    return storage?.getItem(SALES_SITE_CONFIRM_SKIP_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeSalesSiteConfirmSkipped(storage: Pick<Storage, 'setItem'> | null): void {
  try {
    storage?.setItem(SALES_SITE_CONFIRM_SKIP_KEY, '1');
  } catch {
    // 저장하지 못하면 다음에 모달이 다시 뜰 뿐이다
  }
}

/** [다음] — 다른 필수 조건이 모두 충족된 뒤, 판매 사이트가 없고 기억도 없으면 모달 ①을 띄운다 */
export function needsSalesSiteConfirm(salesSite: string | null, skipped: boolean): boolean {
  return salesSite === null && !skipped;
}

/* ------------------------------------------------------------------ *
 * 저장 계약 준비(BE 제안 2026-12-01 — 공개 OpenAPI 미확정 · 생성 타입 미반영). 운영 전송은 N1_SALES_SITE_SERVER_RELEASED 가
 * true 가 되고(BE 배포 · OpenAPI 확정 확인 뒤) 화면이 이 함수들로 바뀔 때까지 하지 않는다. 채널 정책 검사 완료를 뜻하지 않는다.
 *   JobCreate · JobPatch · Job.salesSite: string | null · 코드 'amazon' · 목록 GET /master/sales-sites [{ code, name }]
 *   생성: 생략 · null = 미선택 / 수정: 생략 = 유지 · null = 해제 · 값 = 선택 / 오류: 400 VALIDATION_ERROR details.fields[].loc = ['body','salesSite']
 * ------------------------------------------------------------------ */

export interface SalesSiteMasterItem {
  code: string;
  name: string;
}

/** 목록 조회 상태 — 실패를 빈 목록으로 바꾸지 않는다. 서버 미지원(경로 없음)도 따로 둔다 */
export type SalesSiteListState =
  | { kind: 'loading' }
  | { kind: 'loaded'; items: readonly SalesSiteMasterItem[] }
  | { kind: 'empty' }
  | { kind: 'failed'; status: number | null }
  | { kind: 'unsupported' };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** GET /master/sales-sites 결과 → 목록 상태. 404 · 405 = 서버 미지원, 그 밖 실패 · 형식 밖 응답 = 실패(빈 목록 아님) */
export function toSalesSiteListState(result: { ok: true; body: unknown } | { ok: false; status: number | null }): SalesSiteListState {
  if (!result.ok) return result.status === 404 || result.status === 405 ? { kind: 'unsupported' } : { kind: 'failed', status: result.status };
  if (!Array.isArray(result.body)) return { kind: 'failed', status: null };
  const items: SalesSiteMasterItem[] = [];
  for (const raw of result.body) {
    if (!isObj(raw) || typeof raw.code !== 'string' || raw.code === '' || typeof raw.name !== 'string') return { kind: 'failed', status: null };
    items.push({ code: raw.code, name: raw.name });
  }
  return items.length === 0 ? { kind: 'empty' } : { kind: 'loaded', items };
}

/** Job 응답의 salesSite — 속성이 없으면 서버 미지원(null 과 다르다). 형식 밖 값은 추측하지 않는다 */
export type JobSalesSiteRead = { kind: 'unsupported' } | { kind: 'none' } | { kind: 'value'; code: string } | { kind: 'invalid' };

export function readJobSalesSite(job: object): JobSalesSiteRead {
  if (!('salesSite' in job)) return { kind: 'unsupported' };
  const raw = (job as { salesSite?: unknown }).salesSite;
  if (raw === null) return { kind: 'none' };
  return typeof raw === 'string' && raw !== '' ? { kind: 'value', code: raw } : { kind: 'invalid' };
}

/** POST /jobs(생성) 본문 — 서버가 지원하지 않으면 보내지 않는다. 미선택은 생략(= 미선택) */
export function buildSalesSiteCreateFields(selected: string | null, serverSupports: boolean): { salesSite?: string } {
  return serverSupports && selected !== null ? { salesSite: selected } : {};
}

/** PATCH /jobs/{jobId} 본문 — 바뀌지 않았으면 생략(= 유지), 해제는 null, 서버 미지원 · 응답에 속성이 없던 작업은 보내지 않는다 */
export function buildSalesSiteUpdateFields(saved: JobSalesSiteRead, selected: string | null, serverSupports: boolean): { salesSite?: string | null } {
  if (!serverSupports || saved.kind === 'unsupported') return {};
  const savedCode = saved.kind === 'value' ? saved.code : null;
  if (saved.kind !== 'invalid' && savedCode === selected) return {};
  return { salesSite: selected };
}

/** 복원한 판매 사이트를 화면에 어떻게 보일지 — 목록에 없거나 목록을 못 받은 값은 보이되 다시 고를 수 있는 활성 항목이 아니다 */
export interface RestoredSalesSite {
  /** 지금 선택값(서버 저장값 그대로 — 바꾸지 않으면 PATCH 에서 생략해 유지된다). 해제하면 null */
  selected: string | null;
  /** 선택값의 표시 — 이름을 모르면 코드 그대로(임의의 사이트 이름으로 바꾸지 않는다) */
  display: { code: string; label: string; selectable: boolean } | null;
  /** not-in-list = 목록을 받았는데 그 값이 없음(삭제 · 비활성) · list-unavailable = 목록 조회 중 · 실패 · 미지원 */
  listIssue: 'not-in-list' | 'list-unavailable' | null;
}

/**
 * N2 중단 뒤 N1 복원(PM 12-01 — FE 판단): 저장값을 그대로 선택값으로 둔다. 목록에 있으면 목록 이름으로, 목록에 없거나 목록을 못 받았으면
 * 코드 그대로 보이고 다시 고를 수 있는 항목으로 내놓지 않는다. 규격 선택과 독립이다.
 */
export function restoreSalesSite(saved: JobSalesSiteRead, list: SalesSiteListState): RestoredSalesSite {
  if (saved.kind !== 'value') return { selected: null, display: null, listIssue: null };
  if (list.kind === 'loaded' || list.kind === 'empty') {
    const item = list.kind === 'loaded' ? list.items.find((i) => i.code === saved.code) : undefined;
    return item
      ? { selected: saved.code, display: { code: saved.code, label: item.name, selectable: true }, listIssue: null }
      : { selected: saved.code, display: { code: saved.code, label: saved.code, selectable: false }, listIssue: 'not-in-list' };
  }
  return { selected: saved.code, display: { code: saved.code, label: saved.code, selectable: false }, listIssue: 'list-unavailable' };
}

/** select 항목 — 목록 항목은 활성, 목록 밖 저장값은 지금 선택으로만 보이는 비활성 항목(해제는 미선택 항목으로) */
export function salesSiteSelectOptions(list: SalesSiteListState, restored: RestoredSalesSite): { value: string; label: string; disabled: boolean }[] {
  const items = list.kind === 'loaded' ? list.items.map((i) => ({ value: i.code, label: i.name, disabled: false })) : [];
  const orphan = restored.display && !restored.display.selectable && restored.selected === restored.display.code ? [{ value: restored.display.code, label: restored.display.label, disabled: true }] : [];
  return [{ value: '', label: '선택 안 함', disabled: false }, ...orphan, ...items];
}

/** 판매 사이트 칸 아래 안내(서버 지원일 때만) — 목록 상태와 목록 밖 저장값을 구분한다. 채널 정책 판정 완료를 뜻하지 않는다 */
export type SalesSiteNote = { kind: 'loading' | 'list-failed' | 'list-empty' | 'not-in-list'; text: string };

export function salesSiteNoteOf(list: SalesSiteListState, restored: RestoredSalesSite, current: string | null): SalesSiteNote | null {
  const keepsSaved = restored.selected !== null && current === restored.selected;
  if (restored.listIssue === 'not-in-list' && keepsSaved) {
    return { kind: 'not-in-list', text: `저장된 판매 사이트(${restored.selected})는 지금 목록에 없어 다시 고를 수 없어요. 그대로 두면 저장된 값이 유지돼요.` };
  }
  if (list.kind === 'failed') {
    return {
      kind: 'list-failed',
      text: keepsSaved ? `판매 사이트 목록을 불러오지 못했어요. 저장된 값(${restored.selected})은 그대로 유지돼요.` : '판매 사이트 목록을 불러오지 못했어요.',
    };
  }
  if (list.kind === 'empty') return { kind: 'list-empty', text: '지금 고를 수 있는 판매 사이트가 없어요.' };
  if (list.kind === 'loading') return { kind: 'loading', text: '판매 사이트 목록을 불러오는 중이에요.' };
  return null;
}

/** 400 VALIDATION_ERROR 의 판매 사이트 입력 오류인지 — details.fields[].loc 로만 본다(msg 문자열로 분기하지 않는다) */
export function isSalesSiteFieldError(status: number, body: unknown): boolean {
  if (status !== 400 || !isObj(body) || !isObj(body.error) || body.error.code !== 'VALIDATION_ERROR') return false;
  const fields = isObj(body.error.details) ? body.error.details.fields : undefined;
  return (
    Array.isArray(fields) &&
    fields.some((f) => isObj(f) && Array.isArray(f.loc) && f.loc.length === 2 && f.loc[0] === 'body' && f.loc[1] === 'salesSite')
  );
}
