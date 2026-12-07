import { expect, test } from '@playwright/test';

// ─────────────────────────────────────────────────────────────────
// 브랜드별 M1 이동(PM 12-02 #52 리뷰 3 · 5) — Chromium · Mock.
//   M0 카드 본문 → 그 브랜드 M1(/archive?brandId= · 카드의 brandId) · [정보 수정]은 M2 그대로 · 새 브랜드 등록 완료 → 그 브랜드 M1.
// 운영 상수 BRAND_ARCHIVE_SERVER_RELEASED(true) 기본 상태로 본다. M1 목록은 e2e/m1-library.spec.ts 가 본다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준');
test.use({ viewport: { width: 1920, height: 1080 } });

const MULTI = '/brand/select?mockScenario=m2-multi-brand';

test('M0 카드 본문 클릭 · 키보드 → 그 브랜드 M1, [정보 수정]은 카드 이동 없이 M2', async ({ page }) => {
  await page.goto(MULTI);
  const link = page.getByTestId('brand-card-link-102');
  await expect(link).toHaveAttribute('href', '/archive?brandId=102');
  await expect(link).toHaveAccessibleName('두 번째 브랜드 보관함으로 이동');

  // 본문(이미지 칸) 클릭 — 카드 전체로 넓힌 링크가 그 위를 덮어 받는다(사용자가 누르는 좌표 그대로)
  const slot = (await page.getByTestId('brand-card-slot-102').boundingBox())!;
  await page.mouse.click(slot.x + slot.width / 2, slot.y + slot.height / 2);
  await expect(page).toHaveURL(/\/archive\?brandId=102$/);

  // 키보드 — 카드 링크와 [정보 수정]이 따로 Tab 대상이다
  await page.goto(MULTI);
  await page.getByTestId('brand-card-link-101').focus();
  await expect(page.getByTestId('brand-card-link-101')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('brand-card-edit-101')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/archive\?brandId=101$/);

  // [정보 수정] 클릭은 M2 — 카드 이동이 함께 일어나지 않는다
  await page.goto(MULTI);
  await page.getByTestId('brand-card-edit-101').click();
  await expect(page).toHaveURL(/\/brand\?brandId=101$/);
});

test('새 브랜드 등록 완료 → 서버 응답 brandId 의 M1 · 등록 실패면 이동하지 않는다', async ({ page }) => {
  await page.goto('/brand?mode=create&from=brands&mockScenario=m2-no-brand');
  await expect(page.getByTestId('m2-brand')).toHaveAttribute('data-m2-status', 'create');
  await page.getByTestId('m2-name-ko').fill('보관함 이동 브랜드');
  await page.getByTestId('m2-name-en').fill('Archive Move');
  const created = page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/brands');
  await page.getByTestId('m2-create').click();
  const body = (await (await created).json()) as { id: number };
  await expect(page).toHaveURL(new RegExp(`/archive\\?brandId=${body.id}$`));

  // 등록 실패(500) — 등록 화면에 남는다
  await page.goto('/brand?mode=create&from=brands&mockScenario=m2-create-fail');
  await expect(page.getByTestId('m2-brand')).toHaveAttribute('data-m2-status', 'create');
  await page.getByTestId('m2-name-ko').fill('실패 브랜드');
  await page.getByTestId('m2-name-en').fill('Fail Brand');
  await page.getByTestId('m2-create').click();
  await page.waitForTimeout(1_000);
  await expect(page).toHaveURL(/\/brand\?mode=create/);
});
