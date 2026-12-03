import { type Page, expect, test } from '@playwright/test';

import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 미리보기 갱신 실패 [다시 시도] — PM 12-02: 서버에 마지막으로 저장된 번역문을 다시 렌더한다.
// 번역문 칸에 저장하지 않은 초안이 있는 동안(저장 중 포함)에는 누를 수 없다. 초안을 자동 저장 · PATCH 하지 않는다.
//
// | 상태                       | [확인]  | [다시 시도]                    |
// | 저장된 문장과 같음          | 비활성  | 재시도 가능한 실패면 활성        |
// | 미저장 초안                | 활성    | 비활성(「수정한 문장을 먼저 저장해 주세요.」) |
// | 초안 저장 중               | 저장 중 | 비활성                         |
// | [확인] 저장 성공 뒤         | 비활성  | 재시도 가능한 실패면 활성        |
// | [확인] 저장 실패           | 활성    | 비활성(초안 유지)               |
// | 초안을 저장된 문장으로 되돌림 | 비활성  | 재시도 가능한 실패면 활성        |
//
// 실패는 Mock 「실패유도」 규칙(이 칸 저장의 재렌더가 실패 · retryable=true)으로 만든다. 저장 실패 · 지연은 window.fetch 를 감싼다. Mock 이다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준이다');

const BLOCK = 9102;
const BLOCKED_REASON = '수정한 문장을 먼저 저장해 주세요.';

function trackWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;
    if (req.method() === 'PATCH' && /\/blocks\/\d+$/.test(path)) writes.push('PATCH');
    if (req.method() === 'POST' && /\/tasks\/\d+\/retry$/.test(path)) writes.push('RETRY');
  });
  return writes;
}

/** 저장해 둔 「실패유도」 문장의 재렌더가 실패한 상태까지 간다 */
async function reachPreviewFailure(page: Page, saved: string) {
  await reachN5(page);
  const editor = page.getByTestId(`n5-block-editor-${BLOCK}`);
  await editor.scrollIntoViewIfNeeded();
  await editor.fill(saved);
  await page.getByTestId(`n5-block-save-${BLOCK}`).click();
  await expect(page.getByTestId(`n5-block-row-${BLOCK}`).getByTestId('n5-cell-failure-preview')).toBeVisible({ timeout: 20_000 });
}

/** 블록 PATCH 를 바꾼다 — 'reject' 는 503 거절(서버 미적용), 'delay' 는 1.5초 뒤 원래 요청으로 보낸다 */
async function wrapBlockPatch(page: Page, mode: 'reject' | 'delay') {
  await page.evaluate((mode) => {
    const original = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (init?.method === 'PATCH' && /\/blocks\/\d+$/.test(url)) {
        if (mode === 'reject') {
          return Promise.resolve(
            new Response(JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'mock 거절', retryable: true, traceId: 't' } }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        return new Promise<Response>((resolve, reject) => setTimeout(() => original(input, init).then(resolve, reject), 1_500));
      }
      return original(input, init);
    };
  }, mode);
}

test('저장된 문장 → 다시 시도 가능 · 초안 입력 → 불가(사유 안내) · 저장된 문장으로 되돌림 → 다시 가능 · 누르면 재시도만 보낸다', async ({ page }) => {
  await reachPreviewFailure(page, '실패유도 문장');
  const writes = trackWrites(page);
  const retry = page.getByTestId(`n5-block-preview-retry-${BLOCK}`);
  const confirm = page.getByTestId(`n5-block-save-${BLOCK}`);
  const editor = page.getByTestId(`n5-block-editor-${BLOCK}`);

  // 저장된 문장과 같음 — [확인] 비활성 · [다시 시도] 활성(retryable=true)
  await expect(page.getByTestId(`n5-block-preview-stale-${BLOCK}`)).toHaveText('마지막으로 생성된 미리보기를 표시하고 있습니다.');
  await expect(confirm).toBeDisabled();
  await expect(retry).toBeEnabled();

  // 미저장 초안 — [확인] 활성 · [다시 시도] 비활성 + 사유
  await editor.fill('실패유도 문장 고침');
  await expect(confirm).toBeEnabled();
  await expect(retry).toBeDisabled();
  await expect(retry).toHaveAttribute('title', BLOCKED_REASON);
  await expect(retry).toHaveAttribute('data-retry-blocked', 'true');

  // 저장된 문장으로 되돌림 — 다시 판단
  await editor.fill('실패유도 문장');
  await expect(confirm).toBeDisabled();
  await expect(retry).toBeEnabled();
  await expect(retry).not.toHaveAttribute('data-retry-blocked', 'true');

  // 누르면 재시도 요청만 — 번역문 PATCH 없음
  await retry.click();
  await expect.poll(() => writes).toEqual(['RETRY']);
  await expect(page.getByTestId(`n5-block-row-${BLOCK}`).getByTestId('n5-cell-failure-preview')).toHaveCount(0, { timeout: 20_000 });
  await page.waitForTimeout(500);
  expect(writes).toEqual(['RETRY']);
});

test('[확인] 저장 중에는 다시 시도 불가 → 저장 성공 뒤 새 결과로 다시 판단', async ({ page }) => {
  await reachPreviewFailure(page, '실패유도 문장');
  const writes = trackWrites(page);
  const retry = page.getByTestId(`n5-block-preview-retry-${BLOCK}`);
  const confirm = page.getByTestId(`n5-block-save-${BLOCK}`);

  await wrapBlockPatch(page, 'delay');
  // 새 문장도 「실패유도」라 저장 뒤 재렌더가 다시 실패한다 — 그 새 실패의 retryable 로 다시 판단한다
  await page.getByTestId(`n5-block-editor-${BLOCK}`).fill('실패유도 새 문장');
  await confirm.click();
  await expect(confirm).toHaveText('저장 중…');
  await expect(retry).toBeDisabled();

  await expect(confirm).toHaveText('확인', { timeout: 10_000 });
  await expect(confirm).toBeDisabled(); // 저장된 문장과 같아졌다
  await expect(page.getByTestId(`n5-block-unsaved-${BLOCK}`)).toHaveCount(0);
  await expect(page.getByTestId(`n5-block-row-${BLOCK}`).getByTestId('n5-cell-failure-preview')).toBeVisible({ timeout: 20_000 });
  await expect(retry).toBeEnabled({ timeout: 20_000 });
  expect(writes.filter((w) => w === 'RETRY')).toEqual([]);
  expect(writes.filter((w) => w === 'PATCH')).toHaveLength(1);
});

test('[확인] 저장 실패 → 초안 유지 · 다시 시도 계속 불가 · 재시도 요청 없음', async ({ page }) => {
  await reachPreviewFailure(page, '실패유도 문장');
  const writes = trackWrites(page);
  const retry = page.getByTestId(`n5-block-preview-retry-${BLOCK}`);
  const editor = page.getByTestId(`n5-block-editor-${BLOCK}`);

  await wrapBlockPatch(page, 'reject');
  await editor.fill('저장 안 될 문장');
  await page.getByTestId(`n5-block-save-${BLOCK}`).click();
  await expect(page.getByTestId(`n5-block-save-${BLOCK}`)).toHaveText('확인');
  await expect(page.getByTestId(`n5-block-save-${BLOCK}`)).toBeEnabled();
  await expect(editor).toHaveValue('저장 안 될 문장');
  await expect(page.getByTestId(`n5-block-unsaved-${BLOCK}`)).toBeVisible();
  // 이전 실패(저장된 「실패유도 문장」의 렌더 실패)가 그대로 남고, 초안이 있어 다시 시도는 막힌다
  await expect(page.getByTestId(`n5-block-row-${BLOCK}`).getByTestId('n5-cell-failure-preview')).toBeVisible();
  await expect(retry).toBeDisabled();
  await expect(retry).toHaveAttribute('title', BLOCKED_REASON);
  await page.waitForTimeout(500);
  expect(writes.filter((w) => w === 'RETRY')).toEqual([]);
});
