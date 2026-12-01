import { test, expect, type Page } from '@playwright/test';

import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 번역문 저장 실패 회귀 — PM 확정(10/29): 번역문 저장이 실패하면 입력한 초안과 편집 중
// 상태를 그대로 둔다(박스·섹션과 달리 마지막 저장 상태로 되돌리지 않는다). 같은 내용으로
// 다시 저장할 수 있어야 한다. 저장 공통 계약(093744e)에 따라 거절(503)과 결과 불명(network)을 나눠 본다.
//
// TranslationEditor 동작은 이번에 바꾸지 않았다 — 기존 동작이 이 정책과 맞는지만 고정한다.
// 실패는 MSW 가 응답하기 전에 window.fetch 를 감싸 만든다(e2e/n5-confirm.spec.ts 참고).
// ─────────────────────────────────────────────────────────────────

const BLOCK = 9101;
const ROLLBACK_NOTICE = '변경 사항을 저장하지 못했습니다. 마지막으로 저장된 상태로 돌아갑니다.';

/**
 * 블록 PATCH 를 실패시킨다. 저장 공통 계약(093744e · lib/api/idempotent-patch.ts)에서 두 실패는 뜻이 다르다:
 * - 'rejected' — 503 SERVICE_UNAVAILABLE: 서버가 아무것도 적용하지 않았다(거절). 칸은 바로 다시 저장할 수 있다
 * - 'network'  — 응답 없이 reject: 서버가 반영했는지 알 수 없다(결과 불명). 같은 키·같은 본문으로 다시 보내 확인할 때까지 잠근다
 * 가로챈 요청의 Idempotency-Key 와 본문을 남긴다. 해제 함수를 window 에 둔다
 */
async function failBlockPatch(page: Page, mode: 'rejected' | 'network') {
  await page.evaluate((mode) => {
    const w = window as unknown as { __restoreFetch: () => void; __attempts: { key: string | null; body: string }[] };
    w.__attempts = [];
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (init?.method === 'PATCH' && /\/blocks\/\d+$/.test(url)) {
        w.__attempts.push({ key: new Headers(init.headers).get('Idempotency-Key'), body: String(init.body ?? '') });
        if (mode === 'network') return Promise.reject(new TypeError('Failed to fetch'));
        return Promise.resolve(
          new Response(JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'mock 거절', retryable: true, traceId: 't' } }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return originalFetch(input, init);
    };
    w.__restoreFetch = () => {
      window.fetch = originalFetch;
    };
  }, mode);
}

const attempts = (page: Page) => page.evaluate(() => (window as unknown as { __attempts: { key: string | null; body: string }[] }).__attempts);

test('번역문 저장 거절(503 SERVICE_UNAVAILABLE) → 초안 유지 · 되돌림 안내 없음 · 결과 확인 잠금 없음 · 같은 내용으로 다시 저장', async ({ page }) => {
  await reachN5(page);
  const editor = page.getByTestId(`n5-block-editor-${BLOCK}`);
  const save = page.getByTestId(`n5-block-save-${BLOCK}`);
  await editor.scrollIntoViewIfNeeded();
  const original = await editor.inputValue();

  await failBlockPatch(page, 'rejected');
  await editor.fill('Draft that failed to save');
  await save.click();

  // 저장 중 → 거절로 끝난 뒤에도 입력한 초안이 그대로다
  await expect(save).toHaveText('확인');
  await expect(editor).toHaveValue('Draft that failed to save');
  expect(await editor.inputValue()).not.toBe(original);
  // 거절은 결과 불명이 아니다 — 같은 키 재전송·결과 확인 안내가 없다
  expect(await attempts(page)).toHaveLength(1);
  await expect(page.getByTestId('n5-uncertain-save-notice')).toHaveCount(0);
  // 저장 안 된 초안이라 다시 저장할 수 있다(편집 중 상태 유지)
  await expect(save).toBeEnabled();
  // 박스·섹션용 "마지막으로 저장된 상태로" 안내는 번역문에 쓰지 않는다
  await expect(page.getByText(ROLLBACK_NOTICE)).toHaveCount(0);

  // 같은 내용으로 다시 저장 → 성공(새 사용자 조작 = 새 키)
  const patches: { body: string; key: string | null }[] = [];
  page.on('request', (req) => {
    if (req.method() === 'PATCH' && req.url().endsWith(`/blocks/${BLOCK}`)) patches.push({ body: req.postData() ?? '', key: req.headers()['idempotency-key'] ?? null });
  });
  const rejectedKey = (await attempts(page))[0].key;
  await page.evaluate(() => (window as unknown as { __restoreFetch: () => void }).__restoreFetch());
  await save.click();
  await expect.poll(() => patches.length).toBe(1);
  expect(JSON.parse(patches[0].body).trans1).toBe('Draft that failed to save');
  expect(patches[0].key).not.toBe(rejectedKey);
  await expect(save).toBeDisabled(); // 저장됨 → dirty 아님
  await expect(editor).toHaveValue('Draft that failed to save');
});

test('번역문 저장 결과 불명(network) → 같은 키·같은 본문으로 다시 보내 확인 · 확인 전 잠금 · [서버 상태 다시 확인]으로 같은 요청을 재전송해 저장 확인', async ({ page }) => {
  await reachN5(page);
  const editor = page.getByTestId(`n5-block-editor-${BLOCK}`);
  const save = page.getByTestId(`n5-block-save-${BLOCK}`);
  await editor.scrollIntoViewIfNeeded();

  await failBlockPatch(page, 'network');
  await editor.fill('Draft with unknown result');
  await save.click();

  // 결과를 알 수 없다 — 저장 중 잠금이 유지되고 결과 확인 안내가 뜬다(저장 성공·실패로 단정하지 않는다)
  const notice = page.getByTestId('n5-uncertain-save-notice');
  await expect(notice).toBeVisible({ timeout: 20_000 });
  await expect(save).toHaveText('저장 중…');
  await expect(page.getByTestId('n5-confirm-button')).toBeDisabled(); // 확정도 시작하지 않는다
  await expect(editor).toHaveValue('Draft with unknown result');
  await expect(page.getByText(ROLLBACK_NOTICE)).toHaveCount(0);
  // 재조회·재전송으로도 확인하지 못하면 「확인하지 못함」 + [서버 상태 다시 확인]
  await expect(notice).toHaveAttribute('data-status', 'unconfirmed', { timeout: 40_000 });
  const tried = await attempts(page);
  expect(tried.length).toBeGreaterThanOrEqual(2); // 같은 요청을 다시 보냈다
  expect(new Set(tried.map((t) => t.key)).size).toBe(1); // 새 키를 만들지 않는다
  expect(tried[0].key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(new Set(tried.map((t) => t.body)).size).toBe(1); // 같은 본문(revision 포함)
  expect(JSON.parse(tried[0].body).trans1).toBe('Draft with unknown result');

  // 연결이 돌아온 뒤 [서버 상태 다시 확인] — 같은 키·같은 본문으로 다시 보내 저장을 확인하고 잠금이 풀린다
  const sent: { body: string; key: string | null }[] = [];
  page.on('request', (req) => {
    if (req.method() === 'PATCH' && req.url().endsWith(`/blocks/${BLOCK}`)) sent.push({ body: req.postData() ?? '', key: req.headers()['idempotency-key'] ?? null });
  });
  await page.evaluate(() => (window as unknown as { __restoreFetch: () => void }).__restoreFetch());
  await page.getByTestId('n5-uncertain-save-retry').click();
  await expect.poll(() => sent.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
  expect(sent[0].key).toBe(tried[0].key);
  expect(sent[0].body).toBe(tried[0].body);
  await expect(notice).toHaveCount(0, { timeout: 20_000 });
  await expect(save).toBeDisabled(); // 저장 확인 → dirty 아님
  await expect(editor).toHaveValue('Draft with unknown result');
  await expect(page.getByTestId('n5-confirm-button')).toBeEnabled();
});
