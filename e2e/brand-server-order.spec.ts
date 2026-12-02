import { type Page, expect, test } from '@playwright/test';

// ─────────────────────────────────────────────────────────────────
// H0 · M0 브랜드 서버 정렬(PM 12-02 확정 · BE 제안 계약 · 실서버 미배포) — Chromium · Mock.
//   m2-brand-server-order: 서버 순서 101(작업 최근) · 102(정보 최근 수정) · 103(작업 없음 · lastJobChangedAt null)
//                          updatedAt 최신순이면 102 · 103 · 101 이 된다.
// 실제 API 모드는 BRANDS_SERVER_ORDER_RELEASED(false)라 기존 updatedAt 정렬이다. 여기서는 Mock 검증 스위치
// (sessionStorage pixlate:test:brand-server-order — lib/brand/brand-order-release.ts)로 전환만 본다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준');
test.use({ viewport: { width: 1920, height: 1080 } });

const FLAG_KEY = 'pixlate:test:brand-server-order';
const SCENARIO = 'mockScenario=m2-brand-server-order';

async function setFlag(page: Page, value: string) {
  await page.addInitScript(({ key, v }) => window.sessionStorage.setItem(key, v), { key: FLAG_KEY, v: value });
}

/** 화면에 그려진 브랜드 카드 id 순서 */
async function cardOrder(page: Page, scope: string): Promise<string[]> {
  const ids = await page.locator(`${scope} [data-testid^="brand-card-name-"]`).evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')!.replace('brand-card-name-', '')));
  return ids;
}

test('스위치 켬 — H0 · M0 가 서버 순서를 그대로 쓴다(다시 정렬하지 않음 · 작업 없는 브랜드 자리도 서버)', async ({ page }) => {
  await setFlag(page, 'enabled');
  await page.goto(`/home?${SCENARIO}`);
  await expect(page.getByTestId('brand-card-name-103')).toBeVisible();
  expect(await cardOrder(page, '[data-testid="home-brands"]')).toEqual(['101', '102', '103']);

  await page.goto(`/brand/select?${SCENARIO}`);
  await expect(page.getByTestId('brand-card-name-103')).toBeVisible();
  expect(await cardOrder(page, 'main')).toEqual(['101', '102', '103']);
});

test('스위치 없음(실서버와 같음) — 같은 응답이어도 기존 updatedAt 최신순 · H0 · M0 동일', async ({ page }) => {
  await page.goto(`/home?${SCENARIO}`);
  await expect(page.getByTestId('brand-card-name-103')).toBeVisible();
  expect(await cardOrder(page, '[data-testid="home-brands"]')).toEqual(['102', '103', '101']);

  await page.goto(`/brand/select?${SCENARIO}`);
  await expect(page.getByTestId('brand-card-name-103')).toBeVisible();
  expect(await cardOrder(page, 'main')).toEqual(['102', '103', '101']);
});
