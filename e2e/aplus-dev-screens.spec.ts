import { expect, test } from '@playwright/test';

// 12-01 개발 전용 화면 선별 검증 — N5 자리 맞춤 판정 표시(/spike/n5-fit-judgement).
// 서버·Mock API 를 부르지 않는 화면이다.

test.describe('N5 자리 맞춤 판정 표시', () => {
  test('정책 시나리오 6건', async ({ page }) => {
    await page.goto('/spike/n5-fit-judgement');
    const s = (id: string) => page.getByTestId(`n5-fit-scenario-${id}`);
    await expect(s('no-warning-judging').getByTestId('n5-fit-judging-101')).toBeVisible();
    await expect(s('no-warning-judging').locator('[data-testid^="n5-cell-failure"], [data-testid^="n5-fit-issue"]')).toHaveCount(0);
    await expect(s('overflow-judging').getByTestId('n5-cell-failure-overflow')).toBeVisible();
    await expect(s('overflow-judging').getByTestId('n5-fit-judging-201')).toBeVisible();
    await expect(s('overlap-failed').getByTestId('n5-fit-issue-overlap')).toBeVisible();
    await expect(s('overlap-failed').getByTestId('n5-fit-judging-301')).toHaveCount(0);
    await expect(s('new-success').getByTestId('n5-fit-issue-image-boundary')).toBeVisible();
    await expect(s('new-success').getByTestId('n5-cell-failure-overflow')).toHaveCount(0);
    await expect(s('never-completed').getByTestId('n5-fit-judging-501')).toBeVisible();
    await expect(s('never-completed').locator('[data-testid^="n5-cell-failure"], [data-testid^="n5-fit-issue"]')).toHaveCount(0);
    const b602 = page.getByTestId('n5-fit-judgement-602');
    await expect(b602.getByTestId('n5-cell-failure-overflow')).toBeVisible();
    await expect(b602.getByTestId('n5-fit-issue-overlap')).toBeVisible();
    await expect(b602.getByTestId('n5-fit-judging-602')).toBeVisible();
    await expect(page.getByTestId('n5-fit-judgement-603')).toHaveAttribute('data-loading', 'false');
    await expect(page.getByTestId('n5-fit-judgement-601')).toHaveAttribute('data-loading', 'true');
  });
});
