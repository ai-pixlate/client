import { test, expect } from '@playwright/test';

test('M1 보관함(/archive)이 정상 렌더링된다', async ({ page }) => {
  await page.goto('/archive');
  await expect(page).toHaveTitle('pix/ate');
  await expect(page.getByRole('heading', { name: '보관함' })).toBeVisible();
});

test('로그인 유지 중 서비스 첫 주소(/)에 오면 H0(/home)로 간다', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByTestId('home-workspace')).toBeVisible();
});
