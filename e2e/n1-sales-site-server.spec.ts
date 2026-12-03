import { type Page, expect, test } from '@playwright/test';

import { MOCK_BRAND_ID, MOCK_JOB_ID } from '@/lib/mock-api/fixtures';

import { pickRegulatoryClass } from './helpers/n1-regulatory-class';
import { submitN1WithoutSalesSite } from './helpers/n1-sales-site-confirm';

// ─────────────────────────────────────────────────────────────────
// N1 판매 사이트 서버 저장 연결(BE 12-01 제안 계약 · 실서버 미배포) — Chromium · Mock.
// 실제 API 모드는 N1_SALES_SITE_SERVER_RELEASED(false)라 목록 · 저장을 하지 않는다. 여기서는 Mock 검증 스위치
// (sessionStorage pixlate:test:n1-sales-site — app/jobs/new/_lib/sales-site-release.ts)로 계약 흐름만 본다.
// - 목록 GET /master/sales-sites · 최초 생성 POST /jobs salesSite(미선택 · 미지원은 생략) · 수정 PATCH salesSite
//   (바꾸지 않으면 생략 = 유지 · 해제는 null) · N2 중단 뒤 N1 복원(같은 값)
// - 목록 조회 실패는 빈 목록과 다르게 안내하고 저장값이 없으면 보내지 않는다
// 목록 밖 저장값 안내는 순수 검증(scripts/verify-n1-sales-site.mjs)이 본다 — Mock 은 새로고침하면 작업이 처음으로 돌아가 만들 수 없다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준');

const FLAG_KEY = 'pixlate:test:n1-sales-site';
const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const salesSite = (page: Page) => page.getByRole('combobox', { name: '판매 사이트' });

async function setMode(page: Page, mode: string) {
  await page.addInitScript(({ key, value }) => window.sessionStorage.setItem(key, value), { key: FLAG_KEY, value: mode });
}

/** PATCH /jobs/{id} 본문 기록 */
function recordPatches(page: Page) {
  const bodies: Record<string, unknown>[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PATCH' && new URL(r.url()).pathname === `/jobs/${MOCK_JOB_ID}`) bodies.push(r.postDataJSON());
  });
  return bodies;
}

/** POST /jobs(생성) 본문 기록 */
function recordCreates(page: Page) {
  const bodies: Record<string, unknown>[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/jobs') bodies.push(r.postDataJSON());
  });
  return bodies;
}

async function fillN1(page: Page) {
  await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
  await page.getByPlaceholder('상품 이름을 입력해주세요').fill('판매 사이트 저장');
  const country = page.getByRole('combobox').nth(0);
  const language = page.getByRole('combobox').nth(1);
  await country.selectOption((await country.locator('option').nth(1).getAttribute('value'))!);
  await language.selectOption((await language.locator('option').nth(1).getAttribute('value'))!);
  await page.getByRole('button', { name: '선택하기' }).click();
  const dialog = page.getByRole('dialog', { name: '카테고리 선택' });
  await dialog.getByRole('button', { name: '선케어' }).click();
  await dialog.getByRole('button', { name: '선크림' }).click();
  await dialog.getByRole('button', { name: '확인' }).click();
  await page.getByRole('checkbox', { name: /외부 AI 서비스로 전송됨을 확인했습니다/ }).check();
  await pickRegulatoryClass(page, '화장품');
  await page.getByLabel('파일 선택').setInputFiles({ name: 'site.png', mimeType: 'image/png', buffer: Buffer.from(TINY_PNG_BASE64, 'base64') });
}

/** 아마존을 골라 저장 → N2 오류 → [중단] → 같은 작업 N1 복원까지 */
async function saveAndReturnToN1(page: Page, patches: Record<string, unknown>[]) {
  const creates = recordCreates(page);
  await setMode(page, 'enabled');
  await page.addInitScript(() => {
    (globalThis as Record<string, unknown>).__pixlateMockN2Script = [
      { progress: 0.34, stages: [{ key: 'ocr', label: 'ocr', status: 'done' }, { key: 'section', label: 'section', status: 'failed' }], fail: true },
    ];
  });
  await fillN1(page);
  // 서버 목록 — 미선택 + 목록 항목. 서버에 저장되므로 「저장되지 않아요」 안내가 없다
  await expect(salesSite(page).locator('option')).toHaveText(['선택 안 함', '아마존']);
  await salesSite(page).selectOption('amazon');
  await expect(page.getByTestId('n1-sales-site-unsaved')).toHaveCount(0);
  await page.getByRole('button', { name: '다음' }).click();
  await page.waitForURL(new RegExp(`/jobs/${MOCK_JOB_ID}$`));
  // 최초 생성에 싣고, 생성 응답에 이미 저장됐으므로 이어지는 PATCH 에서는 생략한다
  expect(creates).toHaveLength(1);
  expect(creates[0].salesSite).toBe('amazon');
  expect(Object.hasOwn(patches.at(-1)!, 'salesSite')).toBe(false);
  await expect(page.getByTestId('processing-error')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('processing-error-abort').click();
  await page.waitForURL(new RegExp(`/jobs/new\\?jobId=${MOCK_JOB_ID}$`), { timeout: 10_000 });
  // 저장값 복원
  await expect(salesSite(page)).toHaveValue('amazon');
  await page.getByRole('checkbox', { name: /외부 AI 서비스로 전송됨을 확인했습니다/ }).check();
}

test('목록에서 고른 값 저장 → N2 중단 뒤 복원 → 바꾸지 않으면 PATCH 에서 생략(유지)', async ({ page }) => {
  test.setTimeout(90_000);
  const patches = recordPatches(page);
  await saveAndReturnToN1(page, patches);
  const before = patches.length;
  await page.getByRole('button', { name: '다음' }).click();
  await page.waitForURL(new RegExp(`/jobs/${MOCK_JOB_ID}$`));
  expect(patches.length).toBe(before + 1);
  expect(Object.hasOwn(patches.at(-1)!, 'salesSite')).toBe(false);
});

test('N2 중단 뒤 복원한 값을 해제하면 PATCH salesSite: null', async ({ page }) => {
  test.setTimeout(90_000);
  const patches = recordPatches(page);
  await saveAndReturnToN1(page, patches);
  await salesSite(page).selectOption('');
  // 해제하면 미선택 — 확인 모달 ①을 실제로 거쳐 진행한다
  await submitN1WithoutSalesSite(page);
  await page.waitForURL(new RegExp(`/jobs/${MOCK_JOB_ID}$`));
  expect(patches.at(-1)?.salesSite).toBeNull();
});

test('목록 조회 실패는 빈 목록과 다르게 안내하고 다시 불러올 수 있다 · 고르지 않으면 보내지 않는다', async ({ page }) => {
  await setMode(page, 'list-failed');
  const patches = recordPatches(page);
  const creates = recordCreates(page);
  await fillN1(page);
  await expect(page.getByTestId('n1-sales-site-note-list-failed')).toContainText('판매 사이트 목록을 불러오지 못했어요.');
  await expect(page.getByTestId('n1-sales-site-note-list-empty')).toHaveCount(0);
  await expect(salesSite(page).locator('option')).toHaveText(['선택 안 함']);
  await expect(page.getByTestId('n1-sales-site-retry')).toBeVisible();
  // 고르지 않았으므로 확인 모달 ①을 실제로 거쳐 진행한다
  await submitN1WithoutSalesSite(page);
  await page.waitForURL(new RegExp(`/jobs/${MOCK_JOB_ID}$`));
  expect(Object.hasOwn(creates[0], 'salesSite')).toBe(false);
  expect(Object.hasOwn(patches.at(-1)!, 'salesSite')).toBe(false);
});

test('스위치가 없으면(실서버와 같음) 목록을 부르지 않고 고정 항목 · 저장 안 함 안내 · POST · PATCH 에 보내지 않는다', async ({ page }) => {
  const listCalls: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/master/sales-sites') listCalls.push(r.url());
  });
  const patches = recordPatches(page);
  const creates = recordCreates(page);
  await fillN1(page);
  await salesSite(page).selectOption('amazon');
  await expect(page.getByTestId('n1-sales-site-unsaved')).toBeVisible();
  await page.getByRole('button', { name: '다음' }).click();
  await page.waitForURL(new RegExp(`/jobs/${MOCK_JOB_ID}$`));
  expect(listCalls).toEqual([]);
  expect(Object.hasOwn(creates[0], 'salesSite')).toBe(false);
  expect(Object.hasOwn(patches.at(-1)!, 'salesSite')).toBe(false);
});
