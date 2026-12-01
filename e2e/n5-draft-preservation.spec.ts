import { test, expect, type Page } from '@playwright/test';

import { reachN5 } from './helpers/reach-n5';
import { MOCK_JOB_ID } from '@/lib/mock-api/fixtures';

// ─────────────────────────────────────────────────────────────────
// N5 미저장 번역문 초안 보존 — 원문 보기로 바꾸면 TranslationEditor 가 unmount 된다. 초안은 N5Panel 이
// 들고 있으므로(N5 화면 안의 메모리 상태) 번역문 보기로 돌아와도 입력한 문장·실패 상태가 그대로여야 한다.
//
// 블록 PATCH·confirm 실패는 MSW 가 응답하기 전에 window.fetch 를 감싸 만든다
// (page.route 는 MSW Service Worker 응답을 가로채지 못한다 — e2e/n5-confirm.spec.ts 참고).
//
// 저장 실패 = 거절(503 SERVICE_UNAVAILABLE — 저장 공통 계약상 아무것도 적용하지 않음). 500·네트워크는 결과 불명이라
// 같은 키 재전송·결과 확인 잠금(093744e)이 따로 동작한다(e2e/save-contract-alignment · n5-translation-save-failure).
// [저장하러 가기]는 [확인]하지 않은 번역문 초안(저장 실패한 초안 포함)을 저장하지 않는다(PRD F-CFM-09 · f078916) —
// 확인창 「저장되지 않은 번역문」으로 알리고, 진행하면 서버에 저장된 이전 문장으로 확정한다.
// ─────────────────────────────────────────────────────────────────

const BLOCK_A = 9101; // 501/title
const BLOCK_B = 9102; // 501/body

type Calls = { blockPatch: number; confirm: number };

async function intercept(page: Page, opts: { failBlocks: boolean; failConfirm: boolean }) {
  await page.evaluate((opts) => {
    const w = window as unknown as { __calls: Calls; __opts: typeof opts };
    w.__opts = opts;
    if (w.__calls) return;
    w.__calls = { blockPatch: 0, confirm: 0 };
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
      if (init?.method === 'PATCH' && /\/blocks\/\d+$/.test(url)) {
        w.__calls.blockPatch += 1;
        if (w.__opts.failBlocks) return fail();
      }
      if (init?.method === 'POST' && url.endsWith('/confirm')) {
        w.__calls.confirm += 1;
        if (w.__opts.failConfirm) return fail();
      }
      return originalFetch(input, init);
    };
  }, opts);
}

const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: Calls }).__calls);
const editorOf = (page: Page, id: number) => page.getByTestId(`n5-block-editor-${id}`);
const saveOf = (page: Page, id: number) => page.getByTestId(`n5-block-save-${id}`);

async function failSave(page: Page, blockId: number, text: string) {
  await editorOf(page, blockId).scrollIntoViewIfNeeded();
  await editorOf(page, blockId).fill(text);
  await saveOf(page, blockId).click();
  await expect(saveOf(page, blockId)).toHaveText('확인'); // 저장 중 → 실패로 끝남
  await expect(editorOf(page, blockId)).toHaveValue(text);
}

/** 원문 보기 → 번역문 보기 왕복. 원문 보기에서는 편집기가 실제로 사라진다(unmount) */
async function roundTripViewMode(page: Page) {
  await page.getByTestId('n5-view-mode-original').click();
  await expect(page.locator('[data-testid^="n5-block-editor-"]')).toHaveCount(0);
  await page.getByTestId('n5-view-mode-translated').click();
  await expect(editorOf(page, BLOCK_A)).toBeVisible();
}

/**
 * [저장하러 가기] = N5 최종 저장. 번역문 초안은 저장하지 않는다(PRD F-CFM-09).
 * 결과: 'unsaved-dialog' = PATCH 없이 확인창 「저장되지 않은 번역문」 · confirm 0건 / 'confirmed' = confirm 요청 1건(확정 응답 성공 여부와 무관)
 */
async function confirmOutcome(page: Page): Promise<'unsaved-dialog' | 'confirmed'> {
  const before = await calls(page);
  await page.getByTestId('n5-confirm-button').click();
  let outcome: 'unsaved-dialog' | 'confirmed' | null = null;
  await expect
    .poll(async () => {
      if ((await calls(page)).confirm > before.confirm) outcome = 'confirmed';
      else if (await page.getByTestId('n5-review-group-unsaved-translation').count()) outcome = 'unsaved-dialog';
      return outcome;
    }, { timeout: 20_000 })
    .not.toBeNull();
  // 번역문 초안을 [저장하러 가기]가 몰래 저장하지 않는다
  expect((await calls(page)).blockPatch).toBe(before.blockPatch);
  if (outcome === 'unsaved-dialog') expect((await calls(page)).confirm).toBe(before.confirm);
  return outcome!;
}

/** 확인창에서 「돌아가서 확인하기」 — 창만 닫히고 초안은 그대로 */
async function backFromDialog(page: Page) {
  await page.getByTestId('n5-review-cancel').click();
  await expect(page.getByTestId('n5-review-dialog')).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-clean' });
});

test('A. 저장 실패 → 원문 보기 왕복 → 초안·실패 상태·N 그대로', async ({ page }) => {
  await intercept(page, { failBlocks: true, failConfirm: false });
  await failSave(page, BLOCK_A, 'Failed draft A');

  await roundTripViewMode(page);

  await expect(editorOf(page, BLOCK_A)).toHaveValue('Failed draft A');
  await expect(saveOf(page, BLOCK_A)).toBeEnabled(); // 편집 중(미저장) 상태 그대로 — 다시 저장 가능
  expect(await confirmOutcome(page)).toBe('unsaved-dialog'); // 저장 실패한 초안도 「저장되지 않은 번역문」이다
  await expect(page.getByTestId('n5-review-count-unsaved-translation')).toHaveText('1건');
  await backFromDialog(page);
  expect((await calls(page)).confirm).toBe(0);
  await expect(editorOf(page, BLOCK_A)).toHaveValue('Failed draft A');
});

test('저장 시도 전 편집 중 초안도 왕복 후 남고, [저장하러 가기]는 저장하지 않고 확인창 → 진행하면 이전 문장으로 확정 요청', async ({ page }) => {
  await intercept(page, { failBlocks: false, failConfirm: true });
  await editorOf(page, BLOCK_A).fill('Typing, not saved yet');

  await roundTripViewMode(page);

  await expect(editorOf(page, BLOCK_A)).toHaveValue('Typing, not saved yet');
  const patchesBefore = (await calls(page)).blockPatch;
  expect(await confirmOutcome(page)).toBe('unsaved-dialog');
  // 진행 — 초안은 저장하지 않고 확정 요청(확정 응답은 실패로 두어 N5 에 남는다)
  await page.getByTestId('n5-review-dialog').getByRole('button', { name: '저장하러 가기' }).click();
  await expect.poll(async () => (await calls(page)).confirm, { timeout: 20_000 }).toBe(1);
  expect((await calls(page)).blockPatch).toBe(patchesBefore);
  // 확정이 실패해 N5 에 남아도 초안은 그대로다
  await expect(editorOf(page, BLOCK_A)).toHaveValue('Typing, not saved yet');
});

test('B. 저장 성공 → 왕복 → 서버 저장값 · 실패 칸 없음', async ({ page }) => {
  await intercept(page, { failBlocks: false, failConfirm: true });
  await editorOf(page, BLOCK_A).scrollIntoViewIfNeeded();
  await editorOf(page, BLOCK_A).fill('Saved text A');
  await saveOf(page, BLOCK_A).click();
  await expect(saveOf(page, BLOCK_A)).toBeDisabled();

  await roundTripViewMode(page);

  await expect(editorOf(page, BLOCK_A)).toHaveValue('Saved text A');
  await expect(saveOf(page, BLOCK_A)).toBeDisabled(); // 미저장 변경 없음
  const serverText = await page.evaluate(async (jobId) => {
    const res = await fetch(`/jobs/${jobId}/blocks`);
    const blocks = (await res.json()) as { id: number; trans1: string }[];
    return blocks.find((b) => b.id === 9101)?.trans1;
  }, MOCK_JOB_ID);
  expect(serverText).toBe('Saved text A');
  expect(await confirmOutcome(page)).toBe('confirmed');
});

test('C. 실패 초안을 서버값으로 직접 되돌림 → 실패 칸 제거 → 왕복 후에도 서버값', async ({ page }) => {
  await intercept(page, { failBlocks: true, failConfirm: true });
  await editorOf(page, BLOCK_A).scrollIntoViewIfNeeded();
  const original = await editorOf(page, BLOCK_A).inputValue();
  await failSave(page, BLOCK_A, 'Failed draft A');

  await editorOf(page, BLOCK_A).fill(original);
  await expect(saveOf(page, BLOCK_A)).toBeDisabled();

  await roundTripViewMode(page);

  await expect(editorOf(page, BLOCK_A)).toHaveValue(original);
  expect(await confirmOutcome(page)).toBe('confirmed'); // 서버값과 같아 저장할 초안이 없다
});

test('D. 두 칸 실패 → 왕복 → 둘 다 초안 유지 · 확정하지 않는다', async ({ page }) => {
  await intercept(page, { failBlocks: true, failConfirm: false });
  await failSave(page, BLOCK_A, 'Failed draft A');
  await failSave(page, BLOCK_B, 'Failed draft B');

  await roundTripViewMode(page);

  await expect(editorOf(page, BLOCK_A)).toHaveValue('Failed draft A');
  await expect(editorOf(page, BLOCK_B)).toHaveValue('Failed draft B');
  expect(await confirmOutcome(page)).toBe('unsaved-dialog');
  await expect(page.getByTestId('n5-review-count-unsaved-translation')).toHaveText('2건');
  await backFromDialog(page);
  expect((await calls(page)).confirm).toBe(0);
  await expect(editorOf(page, BLOCK_A)).toHaveValue('Failed draft A');
  await expect(editorOf(page, BLOCK_B)).toHaveValue('Failed draft B');
});

test('E. 실패 초안 → [저장하러 가기]는 다시 저장하지 않고 확인창 → 돌아가면 확정 0건 · N5 유지 · 왕복해도 초안 그대로', async ({ page }) => {
  await intercept(page, { failBlocks: true, failConfirm: true });
  await failSave(page, BLOCK_A, 'Failed draft A');
  const patchesBefore = (await calls(page)).blockPatch;

  expect(await confirmOutcome(page)).toBe('unsaved-dialog');
  expect((await calls(page)).blockPatch).toBe(patchesBefore); // [확인]하지 않은(실패한) 초안을 몰래 다시 저장하지 않는다
  await backFromDialog(page);
  expect((await calls(page)).confirm).toBe(0);
  await expect(editorOf(page, BLOCK_A)).toHaveValue('Failed draft A');

  await roundTripViewMode(page);
  await expect(editorOf(page, BLOCK_A)).toHaveValue('Failed draft A');
});

test('F. 409 → 초안 유지 · 왕복해도 유지 · [최신 값 불러오기]를 고를 때만 서버값으로', async ({ page }) => {
  await intercept(page, { failBlocks: false, failConfirm: true }); // 확정 요청 수만 센다(확정 응답은 실패로 두어 N5 에 남는다)
  const editor = editorOf(page, 9103);
  await page.getByTestId('n5-block-row-9103').click();
  await editor.fill('$99.99 (내 초안)');
  // 다른 클라이언트가 먼저 revision 을 올린다(캐시를 거치지 않는 직접 fetch)
  const status = await page.evaluate(async (jobId) => {
    const res = await fetch(`/jobs/${jobId}/blocks/9103`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trans1: '$50.00 (다른 클라이언트)', revision: 1 }),
    });
    return res.status;
  }, MOCK_JOB_ID);
  expect(status).toBe(200);

  await saveOf(page, 9103).click();
  await expect(page.getByTestId('n5-block-conflict-9103')).toBeVisible();
  await expect(editor).toHaveValue('$99.99 (내 초안)');

  await roundTripViewMode(page);
  await expect(editor).toHaveValue('$99.99 (내 초안)'); // 409 뒤에도 초안은 자동으로 사라지지 않는다
  expect(await confirmOutcome(page)).toBe('unsaved-dialog'); // 충돌한 초안도 저장되지 않은 번역문 — 다시 저장 시도하지 않는다
  await backFromDialog(page);
  await expect(editor).toHaveValue('$99.99 (내 초안)');

  // 충돌 안내는 편집기 표시 상태라 왕복 뒤 다시 저장하면 다시 뜬다 → 사용자가 최신 값을 고른다
  await saveOf(page, 9103).click();
  await page.getByTestId('n5-block-conflict-load-9103').click();
  await expect(editor).toHaveValue('$50.00 (다른 클라이언트)');
  await roundTripViewMode(page);
  await expect(editor).toHaveValue('$50.00 (다른 클라이언트)');
  expect(await confirmOutcome(page)).toBe('confirmed');
});
