import { type Page, expect, test } from '@playwright/test';

import { MOCK_JOB_ID } from '@/lib/mock-api/fixtures';
import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N6 이미지 경계 이탈 오류(BE 확정 errorCode IMAGE_BOUNDARY_EXCEEDED · 서버 배포 대기) — Chromium · Mock. [다시 시도]는 서버 retryable 을 따른다(PR #65).
// 운영 상수는 true 다. 끈 상태와 다른 errorCode(일반 실패)는 Mock 검증 스위치
// (sessionStorage pixlate:test:n6-boundary-error — lib/n6/release-scope.ts) · 렌더 스크립트로 본다. 분기 규칙은 scripts/verify-n6-render-error.mjs.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준');

const RENDER = `/jobs/${MOCK_JOB_ID}/render`;
const errorDialog = (page: Page) => page.getByTestId('n6-render-error');

async function setup(page: Page, flag: string | null) {
  await page.addInitScript(({ key, value }) => {
    (globalThis as Record<string, unknown>).__pixlateMockN6RenderScript = ['boundary-exceeded'];
    if (value) window.sessionStorage.setItem(key, value);
  }, { key: 'pixlate:test:n6-boundary-error', value: flag });
}

function countRenderPosts(page: Page) {
  let count = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === RENDER) count += 1;
  });
  return () => count;
}

test('기본(운영 상수 true) — 경계 이탈 모달([다시 시도] 없음 · [중단]만) · 자동 재렌더 없음 · [중단] → N5 복귀', async ({ page }) => {
  await setup(page, null);
  await reachN5(page, { mockScenario: 'n5-clean' });
  const renders = countRenderPosts(page);
  await page.getByTestId('n5-confirm-button').click();

  await expect(errorDialog(page)).toBeVisible({ timeout: 15_000 });
  await expect(errorDialog(page)).toHaveAttribute('data-variant', 'boundary');
  await expect(errorDialog(page)).toContainText('글자가 이미지 밖으로 잘려');
  await expect(page.getByTestId('n6-render-retry')).toHaveCount(0);
  await expect(page.getByTestId('n6-render-retry-unavailable')).toHaveCount(0);
  await expect(page.getByText('IMAGE_BOUNDARY_EXCEEDED')).toHaveCount(0);

  await page.waitForTimeout(4_500);
  expect(renders()).toBe(0);

  await page.getByTestId('n6-render-abort').click();
  await expect(page.getByTestId('n5-panel')).toBeVisible({ timeout: 15_000 });
  await expect(errorDialog(page)).toHaveCount(0);
});

test('스위치 끔 — 같은 실패도 일반 실패 화면(retryable=false 안내)', async ({ page }) => {
  await setup(page, 'disabled');
  await reachN5(page, { mockScenario: 'n5-clean' });
  await page.getByTestId('n5-confirm-button').click();

  await expect(errorDialog(page)).toBeVisible({ timeout: 15_000 });
  await expect(errorDialog(page)).toHaveAttribute('data-variant', 'general');
  await expect(page.getByTestId('n6-render-retry')).toHaveCount(0);
  await expect(page.getByTestId('n6-render-retry-unavailable')).toBeVisible();
});

test('기본(운영 상수 true) — 다른 코드의 retryable=false 실패(RENDER_INPUT_INVALID · 구형 서버 포함)는 일반 실패 화면', async ({ page }) => {
  await setup(page, null);
  await page.addInitScript(() => {
    (globalThis as Record<string, unknown>).__pixlateMockN6RenderScript = ['input-invalid'];
  });
  await reachN5(page, { mockScenario: 'n5-clean' });
  await page.getByTestId('n5-confirm-button').click();
  await expect(errorDialog(page)).toBeVisible({ timeout: 15_000 });
  await expect(errorDialog(page)).toHaveAttribute('data-variant', 'general');
});

test('서버가 retryable=true 를 주면(BE 경계 실패 처리 비활성화 뒤 · PR #65) 경계 화면에도 [다시 시도] — 누르면 다시 렌더한다', async ({ page }) => {
  await setup(page, null);
  await page.addInitScript(() => {
    (globalThis as Record<string, unknown>).__pixlateMockN6RenderScript = ['boundary-exceeded-retryable'];
  });
  await reachN5(page, { mockScenario: 'n5-clean' });
  const renders = countRenderPosts(page);
  await page.getByTestId('n5-confirm-button').click();

  await expect(errorDialog(page)).toBeVisible({ timeout: 15_000 });
  await expect(errorDialog(page)).toHaveAttribute('data-variant', 'boundary');
  await expect(page.getByTestId('n6-render-abort')).toBeVisible();
  await expect(page.getByTestId('n6-render-retry-unavailable')).toHaveCount(0);

  await page.getByTestId('n6-render-retry').click();
  await expect.poll(renders).toBe(1);
  await expect(errorDialog(page)).toHaveCount(0, { timeout: 15_000 });
});
