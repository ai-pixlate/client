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
const UNCONFIRMED_MESSAGE = '저장 결과를 확인하지 못했습니다';
const ROLLBACK_NOTICE = '변경 사항을 저장하지 못했습니다. 마지막으로 저장된 상태로 돌아갑니다.';

/**
 * 블록 PATCH 를 실패시킨다. 저장 공통 계약(093744e · lib/api/idempotent-patch.ts)에서 두 실패는 뜻이 다르다:
 * - 'rejected' — 503 SERVICE_UNAVAILABLE: 서버가 아무것도 적용하지 않았다(거절). 칸은 바로 다시 저장할 수 있다
 * - 'network'  — 응답 없이 reject: 서버가 반영했는지 알 수 없다(결과 불명). 같은 키·같은 본문으로 한 번 다시 보내 확인하는 동안 잠근다.
 *   재확인도 결과 불명이면 저장 실패로 끝낸다(PM 2026-12-01). 확인 중 화면을 볼 수 있게 실패를 NETWORK_FAIL_DELAY_MS 뒤에 낸다
 * - 'http500'  — 500 INTERNAL_ERROR: network 와 같은 결과 불명이다(503 거절로 바꿔 보지 않는다)
 * 가로챈 요청의 Idempotency-Key 와 본문을 남긴다. 해제 함수를 window 에 둔다
 */
async function failBlockPatch(page: Page, mode: 'rejected' | 'network' | 'http500') {
  await page.evaluate((mode) => {
    const w = window as unknown as { __restoreFetch: () => void; __attempts: { key: string | null; body: string }[] };
    w.__attempts = [];
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (init?.method === 'PATCH' && /\/blocks\/\d+$/.test(url)) {
        w.__attempts.push({ key: new Headers(init.headers).get('Idempotency-Key'), body: String(init.body ?? '') });
        if (mode === 'network') {
          return new Promise<Response>((_, reject) => setTimeout(() => reject(new TypeError('Failed to fetch')), 1_500));
        }
        if (mode === 'http500') {
          // 일반 500 — 커밋 여부를 알 수 없다(결과 불명). 503 SERVICE_UNAVAILABLE 거절과 다르다
          const body = JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'mock 결과 불명', retryable: true, traceId: 't' } });
          return new Promise<Response>((resolve) =>
            setTimeout(() => resolve(new Response(body, { status: 500, headers: { 'Content-Type': 'application/json' } })), 1_500),
          );
        }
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

test('번역문 저장 결과 불명(network) → 같은 키·같은 본문으로 한 번 재확인 · 확인 중 잠금 · 재확인도 실패하면 저장 실패(입력 유지) → [확인]을 다시 눌러 새 키로 저장', async ({ page }) => {
  // PM 2026-12-01: 확인 중에는 다음 저장 보류 · [저장하러 가기] 비활성. 재확인마저 실패하면 저장 실패 — 번역문은 입력값을 유지한
  // 「저장하지 않은 수정」이고 [확인]을 다시 누를 수 있다. 재확인 실패는 저장하지 않았다는 증명이 아니다(다음 저장은 새 키 · 서버 revision 검사)
  await reachN5(page);
  const editor = page.getByTestId(`n5-block-editor-${BLOCK}`);
  const save = page.getByTestId(`n5-block-save-${BLOCK}`);
  await editor.scrollIntoViewIfNeeded();

  await failBlockPatch(page, 'network');
  await editor.fill('Draft with unknown result');
  await save.click();

  // 확인 중 — 잠금 유지(첫 결과 불명만으로 풀지 않는다) · [저장하러 가기] 비활성 · 다음 저장 보류
  const notice = page.getByTestId('n5-uncertain-save-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toHaveAttribute('data-status', 'checking');
  await expect(save).toHaveText('저장 중…');
  await expect(page.getByTestId('n5-confirm-button')).toBeDisabled();
  await expect(editor).toHaveValue('Draft with unknown result');

  // 재확인(같은 기록 재전송)도 결과 불명 → 저장 실패로 끝난다. 「확인하지 못함」 대기 · [서버 상태 다시 확인]은 없다
  await expect(notice).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId('n5-uncertain-save-retry')).toHaveCount(0);
  const tried = await attempts(page);
  expect(tried).toHaveLength(2); // 첫 전송 + 재확인 1회
  expect(new Set(tried.map((t) => t.key)).size).toBe(1); // 재확인은 새 키를 만들지 않는다
  expect(tried[0].key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(new Set(tried.map((t) => t.body)).size).toBe(1); // 같은 본문(revision 포함)
  expect(JSON.parse(tried[0].body).trans1).toBe('Draft with unknown result');
  // 입력값 유지 · 저장 실패 안내 · [확인]을 다시 누를 수 있다 · 되돌림 안내 없음
  await expect(editor).toHaveValue('Draft with unknown result');
  await expect(page.getByTestId(`n5-block-row-${BLOCK}`)).toContainText(UNCONFIRMED_MESSAGE);
  await expect(save).toHaveText('확인');
  await expect(save).toBeEnabled();
  await expect(page.getByText(ROLLBACK_NOTICE)).toHaveCount(0);
  await expect(page.getByTestId('n5-confirm-button')).toBeEnabled();

  // 연결이 돌아온 뒤 [확인] — 새 사용자 조작이라 새 키, revision 은 그때 서버 값(앞 요청이 늦게 반영됐다면 409 로 멈춘다)
  const sent: { body: string; key: string | null }[] = [];
  page.on('request', (req) => {
    if (req.method() === 'PATCH' && req.url().endsWith(`/blocks/${BLOCK}`)) sent.push({ body: req.postData() ?? '', key: req.headers()['idempotency-key'] ?? null });
  });
  await page.evaluate(() => (window as unknown as { __restoreFetch: () => void }).__restoreFetch());
  await save.click();
  await expect.poll(() => sent.length, { timeout: 20_000 }).toBe(1);
  expect(sent[0].key).not.toBe(tried[0].key);
  expect(JSON.parse(sent[0].body).trans1).toBe('Draft with unknown result');
  expect(JSON.parse(sent[0].body).revision).toBe(JSON.parse(tried[0].body).revision); // 서버에 닿지 않았다 — 서버 revision 그대로
  await expect(save).toBeDisabled(); // 저장 확인 → dirty 아님
  await expect(editor).toHaveValue('Draft with unknown result');
});

test('배치 저장 결과 불명(network) → 재확인도 실패하면 확정하지 않고 박스를 마지막 확인값(서버 값)으로 되돌린다', async ({ page }) => {
  await reachN5(page);
  await page.getByTestId(`n5-block-pin-${BLOCK}`).click();
  const overlay = page.getByTestId(`n5-block-overlay-${BLOCK}`);
  await expect(overlay).toHaveAttribute('aria-pressed', 'true');
  await overlay.scrollIntoViewIfNeeded();
  const server = (await overlay.boundingBox())!;
  await page.mouse.move(server.x + server.width * 0.4, server.y + server.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(server.x + server.width * 0.4 + 30, server.y + server.height * 0.6 + 20, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await overlay.boundingBox())!.x - server.x)).not.toBe(0);

  const confirms: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/confirm$/.test(req.url())) confirms.push(req.url());
  });
  await failBlockPatch(page, 'network');
  await page.getByTestId('n5-confirm-button').click();
  const dialog = page.getByTestId('n5-review-dialog');
  await expect.poll(async () => (await dialog.isVisible()) || (await attempts(page)).length > 0, { timeout: 20_000 }).toBe(true);
  if (await dialog.isVisible()) await dialog.getByRole('button', { name: '저장하러 가기' }).click();

  await expect(page.getByTestId('n5-confirm-error')).toBeVisible({ timeout: 20_000 });
  const tried = await attempts(page);
  expect(tried).toHaveLength(2);
  expect(new Set(tried.map((t) => t.key + t.body)).size).toBe(1);
  expect(JSON.parse(tried[0].body).layoutAdjust?.box).toBeTruthy();
  expect(confirms).toHaveLength(0);
  await expect(page.getByTestId('n5-panel')).toBeVisible();
  // 박스는 마지막 확인값(서버 값)으로 돌아왔다
  await expect.poll(async () => Math.round((await overlay.boundingBox())!.x - server.x)).toBe(0);
  await expect.poll(async () => Math.round((await overlay.boundingBox())!.y - server.y)).toBe(0);
  await expect(page.getByTestId('n5-uncertain-save-notice')).toHaveCount(0);
});

test('번역문 저장 500 INTERNAL_ERROR → 결과 불명(503 거절과 다름) · 같은 키·본문 재확인 · 확인 중 잠금 → 재확인도 실패하면 저장 실패 · 입력 유지 · 다시 저장 가능', async ({ page }) => {
  await reachN5(page);
  const editor = page.getByTestId(`n5-block-editor-${BLOCK}`);
  const save = page.getByTestId(`n5-block-save-${BLOCK}`);
  await editor.scrollIntoViewIfNeeded();

  await failBlockPatch(page, 'http500');
  await editor.fill('Draft with 500');
  await save.click();

  const notice = page.getByTestId('n5-uncertain-save-notice');
  await expect(notice).toHaveAttribute('data-status', 'checking');
  await expect(save).toHaveText('저장 중…');
  await expect(page.getByTestId('n5-confirm-button')).toBeDisabled();

  await expect(notice).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId('n5-uncertain-save-retry')).toHaveCount(0);
  const tried = await attempts(page);
  expect(tried).toHaveLength(2); // 503 거절은 1회로 끝나지만 500 은 같은 기록으로 한 번 더 확인한다
  expect(new Set(tried.map((t) => t.key)).size).toBe(1);
  expect(new Set(tried.map((t) => t.body)).size).toBe(1);
  await expect(editor).toHaveValue('Draft with 500');
  await expect(page.getByTestId(`n5-block-row-${BLOCK}`)).toContainText(UNCONFIRMED_MESSAGE);
  await expect(save).toBeEnabled();
  await expect(page.getByText(ROLLBACK_NOTICE)).toHaveCount(0);

  const sent: { body: string; key: string | null }[] = [];
  page.on('request', (req) => {
    if (req.method() === 'PATCH' && req.url().endsWith(`/blocks/${BLOCK}`)) sent.push({ body: req.postData() ?? '', key: req.headers()['idempotency-key'] ?? null });
  });
  await page.evaluate(() => (window as unknown as { __restoreFetch: () => void }).__restoreFetch());
  await save.click();
  await expect.poll(() => sent.length, { timeout: 20_000 }).toBe(1);
  expect(sent[0].key).not.toBe(tried[0].key);
  expect(JSON.parse(sent[0].body).trans1).toBe('Draft with 500');
  await expect(save).toBeDisabled();
});
