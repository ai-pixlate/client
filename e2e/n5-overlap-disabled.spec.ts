import { type Page, expect, test } from '@playwright/test';

import { MOCK_BRAND_ID } from '@/lib/mock-api/fixtures';
import { pickRegulatoryClass } from './helpers/n1-regulatory-class';
import { submitN1WithoutSalesSite } from './helpers/n1-sales-site-confirm';
import { enableN5OverlapJudgement } from './helpers/n5-overlap-switch';
import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// v1.2.0 실서버 QA(12-08) — N5 겹침 판정 임시 비활성(lib/n5/overlap-release.ts · 운영 상수 false). Chromium · Mock.
// 스위치가 없으면(운영과 같은 상태) 원본 규격 · A+ 모두 겹침 경고 · 확정 확인창 겹침 항목이 없다.
// 같은 입력에서 Mock 스위치를 켜면 기존대로 겹침이 잡힌다 — 입력이 실제로 겹치는 상태임을 함께 확인한다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준');
test.use({ viewport: { width: 1920, height: 1080 } });

const row = (page: Page, id: number) => page.getByTestId(`n5-block-row-item-${id}`);

for (const enabled of [false, true]) {
  test(`원본 규격 — 겹치는 두 블록(n5-overlap) · 스위치 ${enabled ? '켬: 겹침 경고' : '없음(운영): 겹침 경고 · 확인창 항목 없음, 확정은 그대로'}`, async ({ page }) => {
    if (enabled) await enableN5OverlapJudgement(page);
    await reachN5(page, { mockScenario: 'n5-overlap' });
    await expect(row(page, 9102)).toHaveAttribute('data-fit-state', 'completed', { timeout: 30_000 });
    for (const id of [9102, 9111]) {
      await expect(row(page, id).getByTestId('n5-cell-failure-overlap')).toHaveCount(enabled ? 1 : 0);
    }
    if (enabled) return;
    await expect(page.getByTestId('n5-cell-failure-overlap')).toHaveCount(0);
    const confirm = page.getByTestId('n5-confirm-button');
    await expect(confirm).toBeEnabled();
    await confirm.click();
    // 확인할 항목이 남아 있으면 확인창이 뜬다 — 떠도 겹침 묶음은 없다
    const dialog = page.getByTestId('n5-review-dialog');
    const done = page.getByText('번역이 완료되었습니다.');
    await expect(dialog.or(done)).toBeVisible({ timeout: 30_000 });
    if (await dialog.isVisible()) {
      await expect(dialog.getByTestId('n5-review-group-overlap')).toHaveCount(0);
      await dialog.getByTestId('n5-review-continue').click();
    }
    await expect(done).toBeVisible({ timeout: 40_000 });
  });
}

const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

/** aplus-live.spec.ts openLiveN5 와 같은 경로 — N1 A+ 선택 → N5 A+ 검수 */
async function openAplusLiveN5(page: Page) {
  await page.addInitScript(() => window.sessionStorage.setItem('pixlate:test:aplus-live', 'enabled'));
  await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
  await page.getByPlaceholder('상품 이름을 입력해주세요').fill('A+ 겹침 비활성');
  await page.getByRole('combobox').nth(0).selectOption('US');
  await page.getByRole('combobox').nth(1).selectOption('en');
  await pickRegulatoryClass(page, '화장품');
  await page.getByRole('button', { name: '선택하기' }).click();
  const modal = page.getByRole('dialog', { name: '카테고리 선택' });
  await modal.getByRole('button', { name: '선케어', exact: true }).click();
  await modal.getByRole('button', { name: '선크림', exact: true }).click();
  await modal.getByRole('button', { name: '확인' }).click();
  await page.getByRole('checkbox', { name: /외부 AI 서비스로 전송됨을 확인했습니다/ }).check();
  await page.locator('#image-upload').setInputFiles({ name: 'aplus.png', mimeType: 'image/png', buffer: TINY_PNG });
  await expect(page.locator('img[alt="aplus.png"]')).toBeVisible();
  await page.getByTestId('n1-size-tabs').getByRole('tab', { name: '사이즈 변경' }).click();
  await submitN1WithoutSalesSite(page);
  await expect(page.getByRole('button', { name: '이대로 진행' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: '이대로 진행' }).click();
  await expect(page.getByTestId('aplus-live-review')).toBeVisible({ timeout: 30_000 });
}

for (const enabled of [false, true]) {
  test(`A+ 규격 — 2A 제목 칸을 같은 모듈의 다른 제목 위로 옮김 · 스위치 ${enabled ? '켬: 두 칸에 겹침 경고' : '없음(운영): 겹침 경고 없음'}`, async ({ page }) => {
    test.setTimeout(120_000);
    if (enabled) await enableN5OverlapJudgement(page);
    await openAplusLiveN5(page);
    const moving = 'aplus:m7101/t7203';
    const target = 'aplus:m7101/t7202';
    const hit = (key: string) => page.getByTestId(`aplus-review-hit-${key}`);
    await expect(hit(moving)).toBeVisible();
    // 스위치가 없으면 처음부터 겹침 경고가 없다(켜면 Mock 결과 판의 기본 배치에서도 겹침이 잡힌다)
    if (!enabled) await expect(page.locator('[data-testid^="aplus-review-overlap-"]')).toHaveCount(0);

    await hit(moving).click();
    const from = (await hit(moving).boundingBox())!;
    const to = (await hit(target).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    // 실제로 옮겨져 겹치는 위치가 됐는지(화면 상자 기준)
    await expect.poll(async () => {
      const a = (await hit(moving).boundingBox())!;
      const b = (await hit(target).boundingBox())!;
      return Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
    }, { timeout: 10_000 }).toBe(true);

    if (enabled) {
      await expect(page.getByTestId(`aplus-review-overlap-${moving}`)).toHaveText('다른 글자와 겹칩니다', { timeout: 10_000 });
      await expect(page.getByTestId(`aplus-review-overlap-${target}`)).toHaveText('다른 글자와 겹칩니다');
    } else {
      await page.waitForTimeout(2_000);
      await expect(page.locator('[data-testid^="aplus-review-overlap-"]')).toHaveCount(0);
    }
  });
}
