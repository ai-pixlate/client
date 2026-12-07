import { expect, test } from '@playwright/test';

import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 이미지 경계 이탈 판정 꺼짐(기본 · lib/n5/release-scope.ts N5_IMAGE_BOUNDARY_RELEASED=false · 12-08 오탐) — Chromium · Mock.
// 섹션 경계를 넘는 문장을 저장해도 「이미지 밖으로 잘림」 안내 · 확정 차단이 없다. 켠 상태는 n5-fit-judgement-live · n5-layout-save-deadlock 이 검증한다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준');

test('경계 이탈 판정 꺼짐 — 섹션 경계를 넘는 문장을 저장해도 안내 · 확정 차단이 없다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-clean' });
  const confirm = page.getByTestId('n5-confirm-button');
  await expect(confirm).toBeEnabled({ timeout: 20_000 });

  // n5-fit-judgement-live 의 경계 이탈 사례와 같은 입력 — 켜져 있으면 이탈 · 확정 불가가 된다
  await page.getByTestId('n5-block-editor-9102').fill(Array.from({ length: 40 }, () => 'A long translated sentence that keeps going down the section.').join(' '));
  await page.getByTestId('n5-block-save-9102').click();

  // 재렌더 · 판정이 끝나면 버튼이 다시 켜진다(판정 중 잠금은 그대로)
  await expect(page.getByTestId('n5-block-fit-judging-9102')).toHaveCount(0, { timeout: 40_000 });
  await expect(confirm).toBeEnabled({ timeout: 40_000 });
  await expect(page.getByTestId('n5-cell-failure-imageBoundary')).toHaveCount(0);
  await expect(page.locator('[data-testid^="n5-confirm-boundary-row-"]')).toHaveCount(0);
});

test('경계 이탈 판정 꺼짐 — Job 107 사례(서버 저장값이 섹션 경계를 넘음)도 진입부터 확정할 수 있다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-boundary-deadlock' });
  await expect(page.getByTestId('n5-confirm-button')).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator('[data-testid^="n5-confirm-boundary-row-"]')).toHaveCount(0);
});
