import { expect, test } from '@playwright/test';

import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 규제 근거 [보기] — 서버 ReviewSignal.evidenceUrl 이 있을 때만 새 탭 링크(Figma 1860:41892 근거 줄 [보기]). Chromium · Mock.
// 기존 사유 · 「(조문)」 표시는 그대로이고, 주소가 없으면 가짜 링크를 두지 않는다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'N5 근거 링크 검증은 Chromium 기준이다');

test('evidenceUrl 이 있는 규제 신호 → 사유·조문 뒤 [보기] 새 탭 링크, 눌러도 블록 선택이 바뀌지 않는다', async ({ page, context }) => {
  await reachN5(page);
  const row = page.getByTestId('n5-block-signal-9112-prohibited_expression');
  await expect(row).toContainText("'즉시 효과' 표현은 과장광고에 해당합니다 (표시광고법 제3조)");
  const link = row.getByTestId('n5-signal-evidence-link');
  await expect(link).toHaveText('[보기]');
  await expect(link).toHaveAttribute('href', 'https://example.com/evidence/prohibited-01');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(link).toHaveAttribute('aria-label', '표시광고법 제3조 근거 보기(새 창)');

  // 외부 주소는 열지 않고 새 탭이 열리는지만 본다
  await context.route('https://example.com/**', (route) => route.fulfill({ status: 200, body: 'evidence' }));
  const selectedBefore = await page.getByTestId('n5-block-row-9112').getAttribute('aria-pressed');
  const [popup] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await expect(popup).toHaveURL('https://example.com/evidence/prohibited-01');
  await popup.close();
  await expect(page.getByTestId('n5-block-row-9112')).toHaveAttribute('aria-pressed', selectedBefore ?? 'false');
});

test('evidenceUrl 이 없는 규제 신호 → [보기] 없이 사유·조문만 그대로', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-errors' });
  const rows = page.getByTestId('n5-block-signal-9101-prohibited_expression');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('번역문의 표현이 금지 표현 목록에 있습니다 (화장품법 제13조)');
  await expect(rows.getByTestId('n5-signal-evidence-link')).toHaveCount(0);
});
