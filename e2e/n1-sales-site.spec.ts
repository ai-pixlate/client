import { type Page, expect, test } from '@playwright/test';

import { pickRegulatoryClass } from './helpers/n1-regulatory-class';

// ─────────────────────────────────────────────────────────────────
// N1 규격 선택(PRD v3.6.4 F-CH-02 · Figma 1093:10288 명칭 유지) · 판매 사이트(F-CH-12) · 확인 모달 ①.
// 이 파일은 확인 모달을 직접 보려고 「다음부터 보지 않기」 기억이 없는 빈 브라우저로 시작한다
// (playwright.config.ts 공통 storageState 는 기억이 있는 상태다).
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 1920, height: 1080 }, storageState: { cookies: [], origins: [] } });

const SKIP_KEY = 'pixlate:n1:skip-sales-site-confirm';
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const CONSENT = /외부 AI 서비스로 전송됨을 확인했습니다/;

const nextButton = (page: Page) => page.getByRole('button', { name: '다음', exact: true });
const salesSite = (page: Page) => page.getByRole('combobox', { name: '판매 사이트' });
const confirmDialog = (page: Page) => page.getByRole('dialog', { name: '판매 사이트를 고르지 않았어요' });

async function fillRequired(page: Page, { expectReady = true }: { expectReady?: boolean } = {}) {
  await page.getByPlaceholder('상품 이름을 입력해주세요').fill('N1 판매 사이트 상품');
  await page.getByRole('combobox').nth(0).selectOption('US');
  await page.getByRole('combobox').nth(1).selectOption('en');
  await pickRegulatoryClass(page, '잘 모름');
  await page.getByRole('button', { name: '선택하기' }).click();
  const modal = page.getByTestId('n1-category-modal');
  await modal.getByRole('button', { name: '선케어', exact: true }).click();
  await modal.getByRole('button', { name: '선크림', exact: true }).click();
  await modal.getByRole('button', { name: '확인' }).click();
  await page.getByRole('checkbox', { name: CONSENT }).check();
  await page.locator('#image-upload').setInputFiles({ name: 'n1.png', mimeType: 'image/png', buffer: TINY_PNG });
  if (expectReady) await expect(nextButton(page)).not.toHaveAttribute('aria-disabled', 'true');
}

/** 화면이 보내는 쓰기 요청(POST·PATCH 등)과 PATCH 본문을 모은다 */
function recordWrites(page: Page) {
  const writes: string[] = [];
  const patchBodies: Record<string, unknown>[] = [];
  page.on('request', (r) => {
    const { pathname } = new URL(r.url());
    if (r.method() === 'GET' || !pathname.startsWith('/jobs')) return;
    writes.push(`${r.method()} ${pathname}`);
    if (r.method() === 'PATCH' && /^\/jobs\/\d+$/.test(pathname)) patchBodies.push(r.postDataJSON());
  });
  return { writes, patchBodies };
}

test('1. 원본 유지가 기본이고, 사이즈 변경은 판매처 맞춤 · 아마존 A+만 고를 수 있다(작업 생성은 막힘)', async ({ page }) => {
  await page.goto('/jobs/new');
  const tabs = page.getByTestId('n1-size-tabs').getByRole('tab');
  await expect(tabs).toHaveText(['원본 유지', '사이즈 변경']);
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(
    page.getByText(
      '올린 이미지의 크기와 배치를 그대로 두고 글자만 번역해요. 판매 사이트 규격에 맞춘 이미지를 이미 준비했거나, 규격을 바꿀 필요가 없을 때 고르세요.',
      { exact: true },
    ),
  ).toBeVisible();

  await tabs.nth(1).click();
  await expect(page.getByText('판매 사이트 규격에 맞게 이미지를 다시 구성해요. 크기와 배치가 원본과 달라져요.', { exact: true })).toBeVisible();
  await expect(page.getByRole('radio', { name: '판매처 맞춤' })).toBeChecked();
  await expect(page.getByText('판매 사이트가 정한 규격에 맞춰요.', { exact: true })).toBeVisible();

  // 커스텀은 보이되 고를 수 없다
  const custom = page.getByRole('radio', { name: '커스텀' });
  await expect(custom).toBeVisible();
  await expect(custom).toBeDisabled();
  await custom.click({ force: true });
  await expect(custom).not.toBeChecked();
  await expect(page.getByRole('textbox', { name: '가로 크기(px)' })).toHaveCount(0);

  // 템플릿 없는 규격은 비활성, 아마존 A+(Basic A+)만 선택
  const specs = page.getByRole('radiogroup', { name: '판매처 규격' }).getByRole('radio');
  await expect(specs).toHaveText(['Premium A+(1464 x 600)', 'Basic A+(970 x 300)', 'Basic']);
  await expect(specs.nth(0)).toBeDisabled();
  await expect(specs.nth(2)).toBeDisabled();
  await expect(specs.nth(1)).toBeEnabled();
  await expect(specs.nth(1)).toHaveAttribute('aria-checked', 'true');
  await specs.nth(0).click({ force: true });
  await specs.nth(2).click({ force: true });
  await expect(specs.nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(specs.nth(0)).toHaveAttribute('aria-checked', 'false');

  // 아마존 A+를 골라도 실제 작업은 만들 수 없다 — [다음]은 기존 안내로 막힌다
  const { writes } = recordWrites(page);
  await fillRequired(page, { expectReady: false });
  await expect(nextButton(page)).toHaveAttribute('aria-disabled', 'true');
  await nextButton(page).hover();
  await expect(page.getByTestId('n1-next-tooltip')).toContainText('사이즈 변경 기능은 아직 작업에 반영할 수 없습니다.');
  await nextButton(page).click({ force: true });
  await expect(confirmDialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/jobs\/new$/);
  expect(writes).toEqual([]);

  // 다시 들어와도 판매처 맞춤
  await tabs.nth(0).click();
  await tabs.nth(1).click();
  await expect(page.getByRole('radio', { name: '판매처 맞춤' })).toBeChecked();
});

test('2. 판매 사이트는 규격과 독립이다 — 원본 유지에서도 보이고, 고르면 판매처 칸만 맞춰진다', async ({ page }) => {
  await page.goto('/jobs/new');
  // 원본 유지에서도 보이고 처음은 미선택
  await expect(page.getByTestId('n1-size-tabs').getByRole('tab').nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(salesSite(page)).toBeVisible();
  await expect(salesSite(page)).toHaveValue('');
  await expect(salesSite(page).locator('option')).toHaveText(['선택 안 함', '아마존']);
  await expect(page.getByTestId('n1-sales-site-unsaved')).toHaveCount(0);

  // 규격을 바꿔도 판매 사이트는 정해지지 않는다
  await page.getByRole('tab', { name: '사이즈 변경' }).click();
  await expect(salesSite(page)).toHaveValue('');
  await page.getByRole('tab', { name: '원본 유지' }).click();

  // 판매 사이트를 골라도 규격 탭은 그대로다. 저장되지 않는 동안 검사하지 않는다는 안내가 붙는다
  await salesSite(page).selectOption('amazon');
  await expect(page.getByRole('tab', { name: '원본 유지' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('n1-sales-site-unsaved')).toHaveText(
    '판매 사이트는 아직 작업에 저장되지 않아 이번 작업에서는 사이트 규칙을 검사하지 않아요.',
  );

  // 사이즈 변경으로 가면 판매처 칸이 고른 사이트다
  await page.getByRole('tab', { name: '사이즈 변경' }).click();
  await expect(page.getByRole('combobox', { name: '판매처', exact: true })).toHaveValue('amazon');
  await expect(salesSite(page)).toHaveValue('amazon');

  // 선택 해제할 수 있고, 규격 선택은 그대로 남는다
  await salesSite(page).selectOption('');
  await expect(salesSite(page)).toHaveValue('');
  await expect(page.getByTestId('n1-sales-site-unsaved')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: '사이즈 변경' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('combobox', { name: '판매처', exact: true })).toHaveValue('amazon');
});

test('3. 판매 사이트 미선택이면 [다음]에서 확인 모달 ① — [사이트 고르기]는 돌아가고 [이대로 진행]은 진행한다', async ({ page }) => {
  const { writes, patchBodies } = recordWrites(page);
  await page.goto('/jobs/new');

  // 다른 필수값이 비어 있으면 모달 없이 기존 오류만
  await nextButton(page).click({ force: true });
  await expect(confirmDialog(page)).toHaveCount(0);

  await fillRequired(page);
  const writesBefore = writes.length;
  await nextButton(page).click();
  const dialog = confirmDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('판매 사이트를 고르지 않았어요');
  await expect(dialog).toContainText('사이트 규칙은 검사하지 않고 국가 기준으로만 검사합니다. 이대로 진행할까요?');
  await expect(dialog.getByRole('checkbox', { name: '다음부터 보지 않기' })).not.toBeChecked();
  await expect(dialog.getByRole('button')).toHaveText(['사이트 고르기', '이대로 진행']);

  // [사이트 고르기] — 닫고 판매 사이트 칸으로. 작업을 만들지 않는다
  await dialog.getByRole('button', { name: '사이트 고르기' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(salesSite(page)).toBeFocused();
  await expect(page).toHaveURL(/\/jobs\/new$/);
  expect(writes.slice(writesBefore).filter((w) => w === 'POST /jobs')).toEqual([]);

  // [이대로 진행] — 기존 작업 생성 흐름. 체크하지 않았으니 기억하지 않는다
  await nextButton(page).click();
  await confirmDialog(page).getByRole('button', { name: '이대로 진행' }).click();
  await expect(page).toHaveURL(/\/jobs\/1$/, { timeout: 30_000 });
  expect(writes.filter((w) => w === 'POST /jobs')).toHaveLength(1);
  expect(await page.evaluate((key) => localStorage.getItem(key), SKIP_KEY)).toBeNull();
  // 판매 사이트 · 규격 사이트 값은 실제 API 에 싣지 않는다
  expect(patchBodies).toHaveLength(1);
  for (const key of ['salesSite', 'site', 'channelSpecId', 'siteSpec']) expect(patchBodies[0]).not.toHaveProperty(key);
});

test('4. 「다음부터 보지 않기」는 진행을 확정할 때만 브라우저에 기억되고, 다시 접속해도 유지된다', async ({ page, context }) => {
  await page.goto('/jobs/new');
  await fillRequired(page);

  // 체크만 하고 [사이트 고르기] — 저장하지 않는다
  await nextButton(page).click();
  await confirmDialog(page).getByRole('checkbox', { name: '다음부터 보지 않기' }).check();
  await confirmDialog(page).getByRole('button', { name: '사이트 고르기' }).click();
  expect(await page.evaluate((key) => localStorage.getItem(key), SKIP_KEY)).toBeNull();

  // 다시 열면 체크가 풀려 있다. 체크 후 [이대로 진행]이면 기억한다
  await nextButton(page).click();
  const checkbox = confirmDialog(page).getByRole('checkbox', { name: '다음부터 보지 않기' });
  await expect(checkbox).not.toBeChecked();
  await checkbox.check();
  await confirmDialog(page).getByRole('button', { name: '이대로 진행' }).click();
  await expect(page).toHaveURL(/\/jobs\/1$/, { timeout: 30_000 });
  expect(await page.evaluate((key) => localStorage.getItem(key), SKIP_KEY)).toBe('1');
  // 계정 정보는 담지 않는다 — 키 하나에 '1'뿐
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('sales-site')))).toEqual([SKIP_KEY]);

  // 창을 닫고 같은 브라우저로 다시 접속 — 모달 없이 진행한다
  await page.close();
  const again = await context.newPage();
  await again.goto('/jobs/new');
  await fillRequired(again);
  await nextButton(again).click();
  await expect(again).toHaveURL(/\/jobs\/1$/, { timeout: 30_000 });
  await expect(confirmDialog(again)).toHaveCount(0);
});
