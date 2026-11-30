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
export function needsSalesSiteConfirm(salesSite: SalesSite | null, skipped: boolean): boolean {
  return salesSite === null && !skipped;
}
