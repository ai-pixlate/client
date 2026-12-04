import { type Page, expect, test } from '@playwright/test';

import { MOCK_BRAND_ID, MOCK_JOB_ID } from '@/lib/mock-api/fixtures';

import { pickRegulatoryClass } from './helpers/n1-regulatory-class';
import { submitN1WithoutSalesSite } from './helpers/n1-sales-site-confirm';

// ─────────────────────────────────────────────────────────────────
// N1 OTC 종류 저장 · 복원(BE 12-03 확정 otcMonograph · 실서버 미배포) — Chromium · Mock.
// 실제 API 모드는 N1_OTC_MONOGRAPH_SERVER_RELEASED(false)라 보내지 않는다(그 상태는 n1-prd-alignment.spec.ts 가 본다). 여기서는
// Mock 검증 스위치(sessionStorage pixlate:test:n1-otc-monograph)로 계약 흐름만 본다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준');

const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const otcGroup = (page: Page) => page.getByRole('radiogroup', { name: 'OTC 종류' });
const radio = (page: Page, name: string) => otcGroup(page).getByRole('radio', { name });
const nextButton = (page: Page) => page.getByRole('button', { name: '다음', exact: true });
const checked = (page: Page) => otcGroup(page).locator('[aria-checked="true"]');

async function start(page: Page, mode: 'enabled' | 'reject', regulatoryClass: string, country = 'US') {
  await page.addInitScript((value) => {
    window.sessionStorage.setItem('pixlate:test:n1-otc-monograph', value);
    (globalThis as Record<string, unknown>).__pixlateMockN2Script = [
      { progress: 0.34, stages: [{ key: 'ocr', label: 'ocr', status: 'done' }, { key: 'section', label: 'section', status: 'failed' }], fail: true },
    ];
  }, mode);
  const patches: Record<string, unknown>[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PATCH' && new URL(r.url()).pathname === `/jobs/${MOCK_JOB_ID}`) patches.push(r.postDataJSON());
  });
  await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
  await page.getByPlaceholder('상품 이름을 입력해주세요').fill('OTC 종류 저장');
  await page.getByRole('combobox').nth(0).selectOption(country);
  await page.getByRole('button', { name: '선택하기' }).click();
  const dialog = page.getByRole('dialog', { name: '카테고리 선택' });
  await dialog.getByRole('button', { name: '선케어' }).click();
  await dialog.getByRole('button', { name: '선크림' }).click();
  await dialog.getByRole('button', { name: '확인' }).click();
  await page.getByRole('checkbox', { name: /외부 AI 서비스로 전송됨을 확인했습니다/ }).check();
  await pickRegulatoryClass(page, regulatoryClass);
  await page.getByLabel('파일 선택').setInputFiles({ name: 'otc.png', mimeType: 'image/png', buffer: TINY_PNG });
  return patches;
}

async function submit(page: Page) {
  await submitN1WithoutSalesSite(page, nextButton(page));
  await page.waitForURL(new RegExp(`/jobs/${MOCK_JOB_ID}$`));
}

async function abortToN1(page: Page) {
  await expect(page.getByTestId('processing-error')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('processing-error-abort').click();
  await page.waitForURL(new RegExp(`/jobs/new\\?jobId=${MOCK_JOB_ID}$`), { timeout: 10_000 });
}

for (const [regulatoryClass, label, code] of [['OTC 의약품', '여드름 (Acne)', 'M006'], ['화장품+OTC 복합', '선크림 (Sunscreen)', 'M020']] as const) {
  test(`미국 ${regulatoryClass} — 고른 ${code} 저장 → N2 중단 뒤 N1 복원 → 바꿔서 다시 저장`, async ({ page }) => {
    test.setTimeout(90_000);
    const patches = await start(page, 'enabled', regulatoryClass);
    await expect(checked(page)).toHaveCount(0); // M020 자동 선택 없음
    await expect(nextButton(page)).toHaveAttribute('aria-disabled', 'true');
    await radio(page, label).click();
    await submit(page);
    expect(patches.at(-1)?.otcMonograph).toBe(code);
    await abortToN1(page);
    await expect(radio(page, label)).toHaveAttribute('aria-checked', 'true');
    await expect(checked(page)).toHaveCount(1);
    await radio(page, '피부보호제 (Skin Protectant)').click();
    await page.getByRole('checkbox', { name: /외부 AI 서비스로 전송됨을 확인했습니다/ }).check();
    await submit(page);
    expect(patches.at(-1)?.otcMonograph).toBe('M016');
  });
}

test('복원한 작업의 국가를 바꾸면 종류를 비우고 새 국가와 null 을 함께 보낸다', async ({ page }) => {
  test.setTimeout(90_000);
  const patches = await start(page, 'enabled', 'OTC 의약품');
  await radio(page, '선크림 (Sunscreen)').click();
  await submit(page);
  await abortToN1(page);
  await page.getByRole('combobox').nth(0).selectOption('JP');
  await pickRegulatoryClass(page, 'OTC 의약품');
  await expect(otcGroup(page)).toHaveCount(0);
  await page.getByRole('checkbox', { name: /외부 AI 서비스로 전송됨을 확인했습니다/ }).check();
  await submit(page);
  expect(patches.at(-1)).toMatchObject({ targetCountry: 'JP', regulatoryClass: 'otc', otcMonograph: null });
});

test('미국 외 국가의 복합 — 종류를 묻지 않고 null 로 진행한다', async ({ page }) => {
  const patches = await start(page, 'enabled', '화장품+OTC 복합', 'DE');
  await expect(otcGroup(page)).toHaveCount(0);
  await expect(nextButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await submit(page);
  expect(patches.at(-1)).toMatchObject({ targetCountry: 'DE', regulatoryClass: 'combination', otcMonograph: null });
});

test('복합에서 고른 뒤 잘 모름으로 바꾸면 null 을 보낸다', async ({ page }) => {
  const patches = await start(page, 'enabled', '화장품+OTC 복합');
  await radio(page, '여드름 (Acne)').click();
  await pickRegulatoryClass(page, '잘 모름');
  await submit(page);
  expect(patches.at(-1)).toMatchObject({ regulatoryClass: 'unknown', otcMonograph: null });
});

test('400 body.otcMonograph — 그 칸에 오류를 보이고 N1 에 머문다. 다시 고르면 오류가 사라진다', async ({ page }) => {
  const patches = await start(page, 'reject', 'OTC 의약품');
  await radio(page, '선크림 (Sunscreen)').click();
  await submitN1WithoutSalesSite(page, nextButton(page));
  await expect(page.locator('#n1-otc-type-error')).toBeVisible();
  await expect(otcGroup(page)).toHaveAttribute('aria-invalid', 'true');
  expect(new URL(page.url()).pathname).toBe('/jobs/new');
  expect(patches).toHaveLength(1);
  await radio(page, '여드름 (Acne)').click();
  await expect(page.locator('#n1-otc-type-error')).toHaveCount(0);
});
