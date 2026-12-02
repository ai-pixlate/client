import { type Locator, type Page, expect } from '@playwright/test';

/**
 * N1 확인 모달 ①(PRD F-CH-12) — 판매 사이트를 고르지 않고 [다음]을 누르면 매번 뜬다(「다음부터 보지 않기」 없음 · PM 12-02).
 * 브라우저 저장값 · storageState 로 건너뛰지 않는다. N1 을 지나가는 spec 은 이 모달을 실제로 거쳐 [이대로 진행]한다.
 */
export const salesSiteConfirmDialog = (page: Page) => page.getByRole('dialog', { name: '판매 사이트를 고르지 않았어요' });

/** 판매 사이트를 고르지 않은 채 [다음] → 확인 모달 ① [이대로 진행]. next 를 주지 않으면 N1 [다음] 버튼 */
export async function submitN1WithoutSalesSite(page: Page, next: Locator = page.getByRole('button', { name: '다음', exact: true })) {
  await next.click();
  const dialog = salesSiteConfirmDialog(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '이대로 진행' }).click();
  await expect(dialog).toHaveCount(0);
}
