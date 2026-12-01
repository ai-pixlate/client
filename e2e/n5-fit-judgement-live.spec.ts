import { type Page, expect, test } from '@playwright/test';

import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 자리 맞춤 판정 운영 연결(PM 2026-12-01 · PRD v3.6.6 F-CFM-09 ⑪⑫) — Chromium · Mock.
// 진행 신호는 /preview render(attempt.status · isCurrent). ?mockRenderHold=<sectionId> 로 그 섹션의 새 시도를 running 에 붙잡는다.
// - 저장(새 입력) 뒤 그 섹션의 렌더 대상 블록 전체(경고가 없던 블록도)에 「확인 중」 · [저장하러 가기] 비활성 · 차단 안내 줄
// - 붙잡기를 풀어 채택 결과(isCurrent)가 오면 로딩이 끝나고 버튼이 다시 활성
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준');

const SECTION = 501;

async function setMockParams(page: Page, params: Record<string, string | null>) {
  await page.evaluate((params) => {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(params)) {
      if (value == null) url.searchParams.delete(key);
      else url.searchParams.set(key, value);
    }
    history.replaceState(history.state, '', url);
  }, params);
}

test('저장한 블록의 섹션 전체가 판정 중 — 로딩 · 비활성 · 안내, 채택 결과가 오면 풀린다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-clean' });
  const confirm = page.getByTestId('n5-confirm-button');
  await expect(confirm).toBeEnabled({ timeout: 20_000 });
  // 같은 섹션(501)의 다른 블록 — 경고가 없어도 로딩 대상이다
  await expect(page.getByTestId('n5-block-fit-judging-9101')).toHaveCount(0);

  await setMockParams(page, { mockRenderHold: String(SECTION) });
  await page.getByTestId('n5-block-editor-9102').fill('판정 중 확인 문장');
  await page.getByTestId('n5-block-save-9102').click();

  await expect(page.getByTestId('n5-block-fit-judging-9101')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('n5-block-fit-judging-9101')).toHaveText('확인 중');
  await expect(confirm).toBeDisabled();
  await expect(confirm).toHaveAttribute('title', '확인이 끝나면 저장할 수 있습니다.');
  await expect(page.getByTestId('n5-confirm-fit-row-9101')).toContainText('확인 중');
  await expect(page.getByTestId('n5-confirm-fit-row-9101')).toContainText('끝나면 저장할 수 있습니다');

  // 붙잡기를 풀면 시도가 끝나고(채택 · isCurrent) 판정이 완료된다
  await setMockParams(page, { mockRenderHold: null });
  await expect(page.getByTestId('n5-block-fit-judging-9101')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('n5-confirm-fit-row-9101')).toHaveCount(0);
  await expect(confirm).toBeEnabled();
});
