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

test('이미지 경계 이탈 — 첫 섹션의 글자가 다음 섹션 영역으로 넘어가면(최종 이미지 안이어도 섹션 촬영에서 잘림) 이탈 · 확정 불가, 고치면 풀린다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-clean' });
  const confirm = page.getByTestId('n5-confirm-button');
  await expect(confirm).toBeEnabled({ timeout: 20_000 });
  const editor = page.getByTestId('n5-block-editor-9102');
  const original = await editor.inputValue();

  // 섹션 501(첫 섹션) 블록을 아주 긴 문장으로 저장 — 저장 입력의 실제 ink 가 섹션 아래 경계를 넘는다
  await editor.fill(Array.from({ length: 40 }, () => 'A long translated sentence that keeps going down the section.').join(' '));
  await page.getByTestId('n5-block-save-9102').click();
  await expect(page.getByTestId('n5-cell-failure-imageBoundary')).toHaveText('글자가 이미지 밖으로 잘립니다', { timeout: 40_000 });
  await expect(page.getByTestId('n5-confirm-boundary-row-9102')).toContainText('이미지 밖으로 잘림');
  await expect(page.getByTestId('n5-confirm-boundary-row-9102')).toContainText('문장을 줄이거나 위치 · 크기를 조정해 주세요');
  await expect(confirm).toBeDisabled();
  await expect(confirm).toHaveAttribute('title', '이미지 밖으로 잘린 블록을 고치면 저장할 수 있습니다.');

  // 원래 문장으로 다시 저장 — 새 판정에서 이탈이 없어지면 풀린다
  await editor.fill(original);
  await page.getByTestId('n5-block-save-9102').click();
  await expect(page.getByTestId('n5-confirm-boundary-row-9102')).toHaveCount(0, { timeout: 40_000 });
  await expect(page.getByTestId('n5-cell-failure-imageBoundary')).toHaveCount(0);
  await expect(confirm).toBeEnabled({ timeout: 40_000 });
});

// ── PM 12-01 — 겹침 확인 항목 · 새로고침 뒤 판정 복원 ─────────────────────────────
// n5-overlap 시나리오: 9102(body)와 9111(caption) 저장 박스가 실제로 겹친다(자동 높이 판정 박스 기준)
test('겹침 — 양쪽 셀에 「다른 요소와 겹칩니다」 · 확인창에 한 번 · 막지 않고 확인하면 확정 · 경계 이탈과 다르다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-overlap' });
  const row = (id: number) => page.getByTestId(`n5-block-row-item-${id}`);
  // 메모리 기록 없이 들어와도(새로고침 직후와 같은 경로) 서버 최신 결과(isCurrent)로 판정이 완료된다 — Mock 은 새로고침하면 작업 상태가
  // 처음으로 돌아가 새로고침 자체는 재현하지 않는다
  await expect(row(9102)).toHaveAttribute('data-fit-state', 'completed', { timeout: 30_000 });
  for (const id of [9102, 9111]) await expect(row(id).getByTestId('n5-cell-failure-overlap')).toHaveText('다른 요소와 겹칩니다');
  // 겹침은 확정을 막지 않는다(이미지 경계 이탈과 다르다) — 차단 안내 줄 · 경계 이탈 셀이 없다
  await expect(page.getByTestId('n5-confirm-boundary-row-9102')).toHaveCount(0);
  await expect(page.getByTestId('n5-cell-failure-imageBoundary')).toHaveCount(0);
  const confirm = page.getByTestId('n5-confirm-button');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  const dialog = page.getByTestId('n5-review-dialog');
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  // 같은 겹침 관계는 한 번만 — 항목마다 「섹션 N -M」(위치) · 「겹친 곳: 섹션 N -K」(상대)를 쌍으로 모아 중복이 없는지 본다
  const groupText = await dialog.getByTestId('n5-review-group-overlap').innerText();
  expect(groupText).toContain('겹친 채 결과물에 들어갑니다(겹친 곳: 섹션 ');
  expect(groupText).not.toMatch(/-0\)/);
  const pairs = [...groupText.matchAll(/섹션 (\d+) -(\d+)[\s\S]*?겹친 곳: 섹션 (\d+) -(\d+)\)/g)].map((m) =>
    [`${m[1]}-${m[2]}`, `${m[3]}-${m[4]}`].sort().join('|'),
  );
  const count = Number((await dialog.getByTestId('n5-review-count-overlap').innerText()).replace('건', ''));
  console.log(`[overlap-pairs] ${JSON.stringify(pairs)} count=${count}`);
  expect(pairs.length).toBe(count);
  expect(new Set(pairs).size).toBe(pairs.length);
  await dialog.getByTestId('n5-review-continue').click();
  await expect(page.getByText('번역이 완료되었습니다.')).toBeVisible({ timeout: 40_000 });
});
