import { type Page, expect, test } from '@playwright/test';

import { enableN5OverlapJudgement } from './helpers/n5-overlap-switch';
import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 상태 문구 — 각 문구의 trigger(서버 값)를 Mock 으로 직접 만들어 실제로 그려지는지 본다.
//   A 번역 실패  : 블록 signals[].code=translation_failed (?mockScenario=n5-errors · 9111)
//   B 검사 실패  : 블록 check.state=failed (BlockCheck — 계약 확정 FE 11-03). /blocks 응답의 check 를 바꿔 만든다
//   C 미리보기 실패 : 이 칸 저장의 재렌더 task failed (Mock 은 번역문에 「실패유도」가 있으면 재렌더가 실패한다)
//   D 일반 넘침  : 서버 overflow=true 여도 문구 없음(팀 QA 결정 — e2e/n5-overflow-server-source.spec.ts)
//   E 자동 조정  : 블록 autoAdjust 가 오면 표시(Mock fixture 9104 — 현재 서버는 2차에 이 값을 만들지 않는다)
// 다시 시도 버튼은 서버 retryable 이면 활성이다(재시도 흐름은 e2e/n5-task-retry.spec.ts). Mock 이다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준이다');
// 겹침 판정은 v1.2.0 운영에서 꺼져 있다(lib/n5/overlap-release.ts) — 이 spec 은 겹침 경고 · 확인창 겹침 항목도 보므로 Mock 스위치를 켠다
test.beforeEach(({ page }) => enableN5OverlapJudgement(page));

const row = (page: Page, id: number) => page.getByTestId(`n5-block-row-${id}`);

/** /blocks 응답에서 지정한 블록의 check 를 바꿔 돌려준다 */
async function overrideCheck(page: Page, blockId: number, state: string) {
  await page.addInitScript(
    ({ blockId, state }) => {
      const original = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await original(input, init);
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
        if ((init?.method ?? 'GET').toUpperCase() !== 'GET' || !/^\/jobs\/[^/]+\/blocks$/.test(url.pathname) || !response.ok) return response;
        const blocks = (await response.clone().json()) as { id: number; check?: unknown }[];
        const next = blocks.map((block) => (block.id === blockId ? { ...block, check: { inputKey: 'k', state } } : block));
        return new Response(JSON.stringify(next), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };
    },
    { blockId, state },
  );
}

test('A 번역 실패 — translation_failed signal 이면 「번역하지 못했습니다」·직접 입력 안내', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-errors' });
  await expect(row(page, 9111).getByTestId('n5-cell-failure-translate')).toHaveText('번역하지 못했습니다');
  await expect(page.getByTestId('n5-block-editor-9111')).toHaveAttribute('placeholder', '번역문을 직접 입력하세요');
  // 번역 실패 재시도는 이후 기능 — signal 의 retryable=true 여도 칸에 [다시 시도]가 없다
  await expect(page.getByTestId('n5-block-translate-retry-9111')).toHaveCount(0);
});

test('B 검사 실패 — 블록 check.state=failed 면 「검사하지 못했습니다」, settled 면 없음', async ({ page }) => {
  await overrideCheck(page, 9101, 'failed');
  await reachN5(page);
  await expect(row(page, 9101).getByTestId('n5-cell-failure-verify')).toHaveText('검사하지 못했습니다');
  // 다른 블록(check 없음)에는 없다
  await expect(row(page, 9102).getByTestId('n5-cell-failure-verify')).toHaveCount(0);
});

test('B 검사 정상 — check.state=settled 면 검사 실패 문구 없음', async ({ page }) => {
  await overrideCheck(page, 9101, 'settled');
  await reachN5(page);
  await expect(page.getByTestId('n5-block-editor-9101')).toBeVisible();
  await expect(row(page, 9101).getByTestId('n5-cell-failure-verify')).toHaveCount(0);
});

test('C 미리보기 실패 — 이 칸 저장의 재렌더가 실패하면 「미리보기를 갱신하지 못했습니다」·다시 시도', async ({ page }) => {
  await reachN5(page);
  const editor = page.getByTestId('n5-block-editor-9102');
  await editor.scrollIntoViewIfNeeded();
  await editor.fill('실패유도 문장');
  await page.getByTestId('n5-block-save-9102').click();
  await expect(row(page, 9102).getByTestId('n5-cell-failure-preview')).toHaveText('미리보기를 갱신하지 못했습니다', { timeout: 20_000 });
  // 마지막으로 성공한 미리보기를 유지하고 있음을 알린다 · [다시 시도]와 [확인]이 함께 남는다
  await expect(row(page, 9102).getByTestId('n5-block-preview-stale-9102')).toHaveText('마지막으로 생성된 미리보기를 표시하고 있습니다.');
  await expect(page.getByTestId('n5-block-preview-retry-9102')).toHaveText('다시 시도');
  await expect(page.getByTestId('n5-block-preview-retry-9102')).toBeEnabled(); // 재렌더 task 의 retryable=true
  await expect(page.getByTestId('n5-block-save-9102')).toBeVisible();
  // 저장하지 않은 수정이 있으면 [다시 시도]는 막힌다(PM 12-02 — 서버에 저장된 문장만 다시 렌더한다). 서버 저장(PATCH)·재시도 요청 모두 없다
  const writes: string[] = [];
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;
    if (req.method() === 'PATCH' && path.includes('/blocks/')) writes.push(`PATCH ${path}`);
    if (req.method() === 'POST' && /\/tasks\/\d+\/retry$/.test(path)) writes.push('RETRY');
  });
  await page.getByTestId('n5-block-editor-9102').fill('실패유도 문장 다시');
  await expect(page.getByTestId('n5-block-unsaved-9102')).toBeVisible();
  await expect(page.getByTestId('n5-block-preview-retry-9102')).toBeDisabled();
  await page.waitForTimeout(500);
  expect(writes).toEqual([]);
  // 입력은 그대로 남고 「저장하지 않은 수정」도 그대로다
  await expect(page.getByTestId('n5-block-editor-9102')).toHaveValue('실패유도 문장 다시');
  await expect(page.getByTestId('n5-block-unsaved-9102')).toBeVisible();
});

/** /blocks 응답에서 지정한 블록의 자동 조정 글자 배율을 바꿔 돌려준다 */
async function overrideFontScale(page: Page, blockIds: number[], fontScale: number) {
  await page.addInitScript(
    ({ blockIds, fontScale }) => {
      const original = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await original(input, init);
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
        if ((init?.method ?? 'GET').toUpperCase() !== 'GET' || !/^\/jobs\/[^/]+\/blocks$/.test(url.pathname) || !response.ok) return response;
        const blocks = (await response.clone().json()) as { id: number; autoAdjust?: unknown }[];
        const next = blocks.map((block) => (blockIds.includes(block.id) ? { ...block, autoAdjust: { font_scale: fontScale, fontScale, line_break_applied: false } } : block));
        return new Response(JSON.stringify(next), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };
    },
    { blockIds, fontScale },
  );
}

test('E 자동 조정 — 겹친 블록에는 「글자를 줄여 맞췄습니다」가 없고, 정상 블록에만 보인다', async ({ page }) => {
  await overrideFontScale(page, [9101, 9102], 0.9);
  await reachN5(page, { mockScenario: 'n5-overlap' });
  await expect(row(page, 9102).getByTestId('n5-cell-failure-overlap')).toBeVisible({ timeout: 20_000 });
  await expect(row(page, 9102).getByTestId('n5-cell-info-auto-adjust-9102')).toHaveCount(0);
  await expect(row(page, 9101).getByTestId('n5-cell-info-auto-adjust-9101')).toHaveText('글자를 줄여 맞췄습니다');
  await expect(row(page, 9101).getByTestId('n5-cell-failure-overlap')).toHaveCount(0);
});

test('D·E — 서버 overflow=true 여도 일반 넘침 셀 상태는 없고, 줄여 맞춰도 넘친 블록에 「글자를 줄여 맞췄습니다」를 보이지 않는다', async ({ page }) => {
  await reachN5(page);
  const r = row(page, 9104);
  await r.scrollIntoViewIfNeeded();
  // 팀 QA 결정 · PM 12-02 재확인 — 일반 넘침은 셀 상태로 보이지 않는다. 서버 autoAdjust 85% 이지만 넘침 true 라 축소 안내도 없다(넘침 값은 그대로 판단에 쓴다)
  await expect(r.getByTestId('n5-cell-failure-overflow')).toHaveCount(0);
  await expect(r.getByTestId('n5-cell-info-auto-adjust-9104')).toHaveCount(0);
  await expect(r).not.toContainText('글자가 넘칩니다');
  await expect(r).not.toContainText('짧은 표현이 필요합니다');
  await expect(r).not.toContainText('자동 글자 크기 조정');
  await expect(page.getByTestId('n5-block-save-9104')).toBeVisible();
});
