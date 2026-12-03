import { test, expect, type Page } from '@playwright/test';

import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 미저장·저장 실패 번역문과 [저장하러 가기].
//
// 현행 정책(PRD v3.6.4 F-CFM-09 · f078916): [저장하러 가기]는 [확인]하지 않은 번역문 초안을 저장하지 않는다 — 저장에 실패한 초안도 같다.
// 그런 칸은 확인창 「저장되지 않은 번역문」(이전에 저장된 문장으로 들어갑니다.)으로 알리고, [돌아가서 확인하기]면 초안을 그대로 두고,
// [저장하러 가기](진행)면 서버에 저장된 이전 문장으로 확정한다. 초안을 결과물에 반영하려면 칸의 [확인]으로 저장한다.
// (이전 11-16 정책 「[저장하러 가기]가 초안을 먼저 PATCH 하고 하나라도 실패하면 확정하지 않는다」를 대체한다)
//
// 저장 실패 = 거절(503 SERVICE_UNAVAILABLE — 저장 공통 계약상 아무것도 적용하지 않음). 500·네트워크는 결과 불명(같은 키 재전송 ·
// 결과 확인 잠금 — 093744e)이라 거절과 다른 흐름이다(e2e/save-contract-alignment · n5-translation-save-failure).
//
// 블록 PATCH·confirm 실패는 MSW 가 응답하기 전에 window.fetch 를 감싸 만든다
// (page.route 는 MSW Service Worker 응답을 가로채지 못한다 — e2e/n5-confirm.spec.ts 참고).
// ─────────────────────────────────────────────────────────────────

const BLOCK_A = 9101; // 501/title
const BLOCK_B = 9102; // 501/body

type Calls = { blockPatch: number; confirm: number; order: string[] };

/** 가로채기를 켠다. failBlocks=true 면 블록 PATCH 를 503 SERVICE_UNAVAILABLE(거절), failConfirm=true 면 confirm 을 같은 응답으로 돌려준다 */
async function intercept(page: Page, opts: { failBlocks: boolean; failConfirm: boolean }) {
  await page.evaluate((opts) => {
    const w = window as unknown as { __calls: Calls; __opts: typeof opts };
    w.__opts = opts;
    if (w.__calls) return; // 이미 감쌌으면 설정만 바꾼다
    w.__calls = { blockPatch: 0, confirm: 0, order: [] };
    const originalFetch = window.fetch.bind(window);
    const fail = () =>
      Promise.resolve(
        new Response(JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'mock 거절', retryable: true, traceId: 't' } }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const block = url.match(/\/blocks\/(\d+)$/);
      if (init?.method === 'PATCH' && block) {
        w.__calls.blockPatch += 1;
        w.__calls.order.push(`PATCH ${block[1]}`);
        if (w.__opts.failBlocks) return fail();
      }
      if (init?.method === 'POST' && url.endsWith('/confirm')) {
        w.__calls.confirm += 1;
        w.__calls.order.push('POST confirm');
        if (w.__opts.failConfirm) return fail();
      }
      return originalFetch(input, init);
    };
  }, opts);
}

const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: Calls }).__calls);

async function failSave(page: Page, blockId: number, text: string) {
  const editor = page.getByTestId(`n5-block-editor-${blockId}`);
  const save = page.getByTestId(`n5-block-save-${blockId}`);
  await editor.scrollIntoViewIfNeeded();
  await editor.fill(text);
  await save.click();
  await expect(save).toHaveText('확인'); // 저장 중 → 실패로 끝남
  await expect(editor).toHaveValue(text);
}

/** [저장하러 가기] 뒤 확인창 「저장되지 않은 번역문」 n건 — 그 칸들을 PATCH 하지 않았다 */
async function expectUnsavedDialog(page: Page, count: number) {
  const dialog = page.getByTestId('n5-review-dialog');
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('n5-review-count-unsaved-translation')).toHaveText(`${count}건`);
  await expect(page.getByTestId('n5-review-group-unsaved-translation')).toContainText('이전에 저장된 문장으로 들어갑니다.');
  return dialog;
}

test.beforeEach(async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-clean' });
});

test('편집 중(저장 시도 전) 초안 → [저장하러 가기]는 PATCH 하지 않고 확인창 → 진행하면 이전 문장으로 확정 1회', async ({ page }) => {
  await intercept(page, { failBlocks: false, failConfirm: true });
  await page.getByTestId(`n5-block-editor-${BLOCK_A}`).fill('Not saved yet');

  await page.getByTestId('n5-confirm-button').click();
  const dialog = await expectUnsavedDialog(page, 1);
  expect((await calls(page)).order).toEqual([]);
  await dialog.getByRole('button', { name: '저장하러 가기' }).click();

  await expect.poll(async () => (await calls(page)).confirm, { timeout: 20_000 }).toBe(1);
  expect((await calls(page)).order).toEqual(['POST confirm']); // 초안 PATCH 없이 확정만
});

test('저장 실패한 칸 → 버튼은 막지 않는다 · [저장하러 가기]는 다시 저장하지 않고 확인창 · 돌아가면 확정 0건 · N5 유지 · 초안 유지', async ({ page }) => {
  await intercept(page, { failBlocks: true, failConfirm: false });
  await failSave(page, BLOCK_A, 'Failed draft A');
  const patchesBefore = (await calls(page)).blockPatch;

  const confirmButton = page.getByTestId('n5-confirm-button');
  await expect(confirmButton).toBeEnabled();
  await confirmButton.click();

  await expectUnsavedDialog(page, 1);
  expect((await calls(page)).blockPatch).toBe(patchesBefore); // 실패한 초안을 몰래 다시 저장하지 않는다
  await page.getByTestId('n5-review-cancel').click();
  await expect(page.getByTestId('n5-review-dialog')).toHaveCount(0);
  expect((await calls(page)).confirm).toBe(0);
  await expect(page.getByTestId('n5-panel')).toBeVisible();
  await expect(page.getByTestId(`n5-block-editor-${BLOCK_A}`)).toHaveValue('Failed draft A');
  await expect(page.getByTestId(`n5-block-save-${BLOCK_A}`)).toBeEnabled(); // 칸에서 다시 저장할 수 있다
});

test('두 칸 실패 → 확인창 2건 · 돌아가면 확정하지 않는다 · 둘 다 초안 유지', async ({ page }) => {
  await intercept(page, { failBlocks: true, failConfirm: false });
  await failSave(page, BLOCK_A, 'Failed draft A');
  await failSave(page, BLOCK_B, 'Failed draft B');
  const patchesBefore = (await calls(page)).blockPatch;

  await page.getByTestId('n5-confirm-button').click();

  await expectUnsavedDialog(page, 2);
  expect((await calls(page)).blockPatch).toBe(patchesBefore);
  await page.getByTestId('n5-review-cancel').click();
  expect((await calls(page)).confirm).toBe(0);
  await expect(page.getByTestId(`n5-block-editor-${BLOCK_A}`)).toHaveValue('Failed draft A');
  await expect(page.getByTestId(`n5-block-editor-${BLOCK_B}`)).toHaveValue('Failed draft B');
});

test('저장 실패 뒤 서버가 회복되면 칸의 [확인]으로 두 칸을 다시 저장하고 [저장하러 가기]는 확인창 없이 확정 1회', async ({ page }) => {
  await intercept(page, { failBlocks: true, failConfirm: true });
  await failSave(page, BLOCK_A, 'Recovered draft A');
  await failSave(page, BLOCK_B, 'Recovered draft B');
  await intercept(page, { failBlocks: false, failConfirm: true });
  const orderBefore = (await calls(page)).order.length;
  // 회복 뒤 같은 초안을 칸에서 다시 저장한다(초안이 그대로라 같은 내용)
  for (const id of [BLOCK_A, BLOCK_B]) {
    await page.getByTestId(`n5-block-save-${id}`).click();
    await expect(page.getByTestId(`n5-block-save-${id}`)).toBeDisabled();
  }

  await page.getByTestId('n5-confirm-button').click();

  await expect.poll(async () => (await calls(page)).confirm, { timeout: 30_000 }).toBe(1);
  expect((await calls(page)).order.slice(orderBefore)).toEqual([`PATCH ${BLOCK_A}`, `PATCH ${BLOCK_B}`, 'POST confirm']);
  await expect(page.getByTestId('n5-review-dialog')).toHaveCount(0); // 저장되지 않은 번역문이 없다
  // 확정 자체가 실패하면 N5 에 남고 안내한다
  await expect(page.getByTestId('n5-confirm-error')).toBeVisible();
  await expect(page.getByTestId('n5-panel')).toBeVisible();
});

test('초안을 서버값으로 되돌리면 저장할 것이 없어 바로 확정한다', async ({ page }) => {
  await intercept(page, { failBlocks: true, failConfirm: true });
  const editorA = page.getByTestId(`n5-block-editor-${BLOCK_A}`);
  await editorA.scrollIntoViewIfNeeded();
  const originalA = await editorA.inputValue();
  await failSave(page, BLOCK_A, 'Failed draft A');
  await editorA.fill(originalA);
  const patchesBefore = (await calls(page)).blockPatch;

  await page.getByTestId('n5-confirm-button').click();

  await expect.poll(async () => (await calls(page)).confirm, { timeout: 20_000 }).toBe(1);
  expect((await calls(page)).blockPatch).toBe(patchesBefore);
  await expect(page.getByTestId('n5-review-dialog')).toHaveCount(0);
});
