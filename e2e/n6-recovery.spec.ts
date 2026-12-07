import { type Page, type Request, type Response, expect, test } from '@playwright/test';

import { MOCK_JOB_ID } from '@/lib/mock-api/fixtures';
import { enableN5OverlapJudgement } from './helpers/n5-overlap-switch';
import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 확정 응답 정합 · N6 최종 렌더 실패 [중단] → N5 복귀 — Chromium · Mock.
//
// - 확정 200 본문은 실서버 코드의 세 필드 { jobId, status, currentStep } 다(Mock 도 같다). 화면은 다시 받은 JOB-05 로 정한다.
// - 렌더 입력 오류(RENDER_INPUT_INVALID · retryable=false)와 N6 [중단]은 BE 11/28 제안 계약이다 — 실서버에는 아직 없고,
//   Mock(lib/msw/handlers.ts __pixlateMockN6RenderScript · __pixlateMockAbortScript)으로만 검증한다. 실서버 동작 검증이 아니다.
// - 실제 API 모드에서 [중단]이 꺼지는 조건은 scripts/verify-n6-recovery.mjs 가 본다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'N6 복귀 흐름 검증은 Chromium 기준이다');
// 겹침 판정은 v1.2.0 운영에서 꺼져 있다(lib/n5/overlap-release.ts) — 이 spec 은 겹침 경고 · 확인창 겹침 항목도 보므로 Mock 스위치를 켠다
test.beforeEach(({ page }) => enableN5OverlapJudgement(page));

const JOB_PATH = `/jobs/${MOCK_JOB_ID}`;
const CONFIRM = `POST ${JOB_PATH}/confirm`;
const ABORT = `POST ${JOB_PATH}/abort`;
const RENDER = `POST ${JOB_PATH}/render`;

const errorDialog = (page: Page) => page.getByTestId('n6-render-error');
const abortButton = (page: Page) => page.getByTestId('n6-render-abort');
const editor = (page: Page, id: number) => page.getByTestId(`n5-block-editor-${id}`);
const saveButton = (page: Page, id: number) => page.getByTestId(`n5-block-save-${id}`);

async function setScript(page: Page, flag: string, value: unknown) {
  await page.addInitScript(({ name, data }) => {
    (globalThis as Record<string, unknown>)[name] = data;
  }, { name: flag, data: value });
}

/** 이 작업의 요청 기록(메서드 + 경로). 쓰기 요청 횟수와 다시 받은 조회를 본다 */
function recordRequests(page: Page) {
  const log: string[] = [];
  page.on('request', (r: Request) => {
    const { pathname } = new URL(r.url());
    if (pathname.startsWith(JOB_PATH)) log.push(`${r.method()} ${pathname}`);
  });
  return {
    log,
    count: (entry: string) => log.filter((e) => e === entry).length,
    since: (mark: number) => log.slice(mark),
  };
}

/** 화면에 한 번이라도 나타났는지 기록한다(잠깐 보였다 사라진 진행·오류 표시까지) */
async function watchAppearance(page: Page, testIds: string[]) {
  await page.evaluate((ids) => {
    const w = window as unknown as { __seen: Record<string, boolean> };
    w.__seen = Object.fromEntries(ids.map((id) => [id, false]));
    const scan = () => {
      for (const id of ids) if (document.querySelector(`[data-testid="${id}"]`)) w.__seen[id] = true;
    };
    scan();
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  }, testIds);
}

const seen = (page: Page, id: string) => page.evaluate((key) => (window as unknown as { __seen: Record<string, boolean> }).__seen[key], id);

/** /tasks 응답에서 본 최종 렌더(job 단위) task — taskId → 마지막 status */
function recordFinalRenderTasks(page: Page) {
  const tasks = new Map<number, string>();
  page.on('response', async (res: Response) => {
    if (res.request().method() !== 'GET' || new URL(res.url()).pathname !== `${JOB_PATH}/tasks`) return;
    const body = (await res.json().catch(() => null)) as { items?: { taskId: number; taskType: string; unitType: string; status: string }[] } | null;
    for (const item of body?.items ?? []) {
      if (item.taskType === 'render' && item.unitType === 'job') tasks.set(item.taskId, item.status);
    }
  });
  return tasks;
}

/** 번역문을 바꿔 저장하고 미리보기 재렌더가 끝날 때까지 기다린다 */
async function editAndSave(page: Page, blockId: number, text: string) {
  await editor(page, blockId).fill(text);
  await saveButton(page, blockId).click();
  await expect(saveButton(page, blockId)).toBeDisabled();
  await expect(page.getByText('재렌더링 중…')).toHaveCount(0, { timeout: 15_000 });
}

test('1. 확정 200 세 필드 응답 → JOB-03·JOB-05 를 다시 받고 N6 최종 렌더를 끝까지 추적한다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-clean' });
  const net = recordRequests(page);

  const confirmResponse = page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === `${JOB_PATH}/confirm`);
  await page.getByTestId('n5-confirm-button').click();
  const body = (await (await confirmResponse).json()) as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(['currentStep', 'jobId', 'status']);
  expect(body.currentStep).toBe('N6');

  await expect(page.getByText('번역이 완료되었습니다.')).toBeVisible({ timeout: 20_000 });
  // 세 필드 응답을 Job 으로 넣지 않고 JOB-03 · JOB-05 를 다시 받았다
  const after = net.since(net.log.indexOf(CONFIRM) + 1);
  expect(after).toContain(`GET ${JOB_PATH}`);
  expect(after).toContain(`GET ${JOB_PATH}/tasks`);
  expect(net.count(CONFIRM)).toBe(1);
  expect(net.count(RENDER)).toBe(0);
  await expect(page.getByText('확정은 됐지만 예상과 다른 응답입니다.', { exact: false })).toHaveCount(0);
});

test('2. 확정 200 이 failed · N6(RENDER_INPUT_INVALID · retryable=false) → 진행 화면 없이 N6 오류 모달, 자동 재렌더 없음', async ({ page }) => {
  await setScript(page, '__pixlateMockN6RenderScript', ['input-invalid']);
  await reachN5(page, { mockScenario: 'n5-clean' });
  const net = recordRequests(page);
  await watchAppearance(page, ['n6-render-progress']);

  const confirmResponse = page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === `${JOB_PATH}/confirm`);
  await page.getByTestId('n5-confirm-button').click();
  const body = (await (await confirmResponse).json()) as Record<string, unknown>;
  expect(body.status).toBe('failed');
  expect(body.currentStep).toBe('N6');

  await expect(errorDialog(page)).toBeVisible({ timeout: 15_000 });
  // 렌더 입력 오류는 일반 실패다 — 이미지 경계 이탈 안내로 바꾸지 않는다
  await expect(errorDialog(page)).toHaveAttribute('data-variant', 'general');
  await expect(page.getByTestId('n6-render-retry')).toHaveCount(0);
  await expect(page.getByTestId('n6-render-retry-unavailable')).toBeVisible();
  await expect(page.getByText('RENDER_INPUT_INVALID')).toHaveCount(0);
  // Mock 모드에서는 [중단]이 연결돼 있다(실제 API 모드의 비활성은 scripts/verify-n6-recovery.mjs)
  await expect(abortButton(page)).toBeEnabled();
  await expect(page.locator('#n6-render-abort-note')).toHaveCount(0);

  // 몇 번의 polling 주기 동안 진행 표시도, 렌더 재요청도 없다
  await page.waitForTimeout(4_500);
  expect(await seen(page, 'n6-render-progress')).toBe(false);
  expect(net.count(RENDER)).toBe(0);
  expect(net.count(CONFIRM)).toBe(1);
  await expect(errorDialog(page)).toBeVisible();
});

test('3. N6 실패 → [중단](요청 중 잠금·중복 클릭 1건) → N5 복귀, 서버 정본을 다시 받고 저장한 번역문이 남는다', async ({ page }) => {
  await setScript(page, '__pixlateMockN6RenderScript', ['input-invalid']);
  // 중단 요청은 1.2초 걸린다 — 요청 중 상태와 중복 클릭을 본다
  await setScript(page, '__pixlateMockAbortScript', [{ delayMs: 1_200 }]);
  await reachN5(page, { mockScenario: 'n5-clean' });
  const EDITED = 'Recovered Title After Abort';
  await editAndSave(page, 9101, EDITED);

  const net = recordRequests(page);
  await page.getByTestId('n5-confirm-button').click();
  // 수정한 제목이 아래 블록과 겹치면 확정 전 확인창이 열린다(PM 12-01 — 겹침은 확인 후 진행). 겹침을 숨기지 않고 확인한 뒤 진행한다
  const review = page.getByTestId('n5-review-dialog');
  await expect.poll(async () => (await review.isVisible()) || (await errorDialog(page).isVisible()), { timeout: 40_000 }).toBe(true);
  if (await review.isVisible()) {
    await expect(review.getByTestId('n5-review-group-overlap')).toBeVisible();
    await review.getByTestId('n5-review-continue').click();
  }
  await expect(errorDialog(page)).toBeVisible({ timeout: 15_000 });

  const mark = net.log.length;
  await abortButton(page).click();
  await expect(abortButton(page)).toHaveText('중단하는 중');
  await expect(abortButton(page)).toHaveAttribute('aria-disabled', 'true');
  await abortButton(page).click({ force: true });

  await expect(page.getByTestId('n5-panel')).toBeVisible({ timeout: 15_000 });
  await expect(errorDialog(page)).toHaveCount(0);
  await expect(editor(page, 9101)).toHaveValue(EDITED);

  const after = net.since(mark);
  expect(net.count(ABORT)).toBe(1);
  // 복귀한 N5 가 서버 정본을 새로 받는다 — JOB-05 · /blocks · /preview · 섹션
  for (const entry of [`GET ${JOB_PATH}/tasks`, `GET ${JOB_PATH}/blocks`, `GET ${JOB_PATH}/preview`, `GET ${JOB_PATH}/sections`]) {
    expect(after, entry).toContain(entry);
  }
  // 작업 취소(DELETE)·렌더 재요청을 대신 쓰지 않는다
  expect(net.log.filter((e) => e.startsWith('DELETE'))).toEqual([]);
  expect(net.count(RENDER)).toBe(0);
});

test('4. N6 복귀 후 다시 확정 → 새 최종 렌더 실행을 추적해 완료, 이전 실패가 섞이지 않는다', async ({ page }) => {
  await setScript(page, '__pixlateMockN6RenderScript', ['input-invalid', 'ok']);
  await reachN5(page, { mockScenario: 'n5-clean' });
  const net = recordRequests(page);
  const finalRenders = recordFinalRenderTasks(page);

  await page.getByTestId('n5-confirm-button').click();
  await expect(errorDialog(page)).toBeVisible({ timeout: 15_000 });
  const failedIds = [...finalRenders].filter(([, status]) => status === 'failed').map(([id]) => id);
  expect(failedIds).toHaveLength(1);

  await abortButton(page).click();
  await expect(page.getByTestId('n5-panel')).toBeVisible({ timeout: 15_000 });
  const NEXT = 'Second Confirm Title';
  await editAndSave(page, 9101, NEXT);

  await watchAppearance(page, ['n6-render-error']);
  await page.getByTestId('n5-confirm-button').click();
  await expect(page.getByText('번역이 완료되었습니다.')).toBeVisible({ timeout: 20_000 });
  // 새 실행이 진행하는 동안 이전 실행의 실패 모달을 잠깐이라도 그리지 않았다
  expect(await seen(page, 'n6-render-error')).toBe(false);

  const doneIds = [...finalRenders].filter(([, status]) => status === 'done').map(([id]) => id);
  expect(doneIds).toHaveLength(1);
  expect(doneIds[0]).not.toBe(failedIds[0]);
  expect(net.count(CONFIRM)).toBe(2);
  expect(net.count(RENDER)).toBe(0);
  // 결과물은 다시 확정한 시점의 번역문으로 만든다(Mock 산출물 SVG 안 문장)
  const srcs = await page.getByAltText('번역 결과 이미지').evaluateAll((els) => els.map((el) => decodeURIComponent((el as HTMLImageElement).src)));
  expect(srcs.join('\n')).toContain(NEXT);
});

test('5. 중단 409 → 안내 · 자동 재전송 없음 → 다시 눌러 응답 유실 → JOB-05 재조회로 N5 복귀', async ({ page }) => {
  await setScript(page, '__pixlateMockN6RenderScript', ['input-invalid']);
  await setScript(page, '__pixlateMockAbortScript', ['invalid-state', 'drop-after-commit']);
  await reachN5(page, { mockScenario: 'n5-clean' });
  const net = recordRequests(page);

  await page.getByTestId('n5-confirm-button').click();
  await expect(errorDialog(page)).toBeVisible({ timeout: 15_000 });

  await abortButton(page).click();
  await expect(page.getByTestId('n6-render-abort-notice')).toHaveText('지금 작업 상태에서는 중단할 수 없습니다.');
  // 서버가 아직 실패 상태라고 다시 알려 줬다 — 오류 모달에 머물고, 같은 요청을 스스로 다시 보내지 않는다
  await expect(errorDialog(page)).toBeVisible();
  await expect(abortButton(page)).toHaveText('중단');
  await page.waitForTimeout(3_000);
  expect(net.count(ABORT)).toBe(1);

  // 두 번째는 서버가 처리했지만 응답을 잃는다 — 실패로 단정하지 않고 다시 받은 currentStep(N5)으로 복귀한다
  const mark = net.log.length;
  await abortButton(page).click();
  await expect(page.getByTestId('n5-panel')).toBeVisible({ timeout: 15_000 });
  expect(net.count(ABORT)).toBe(2);
  expect(net.since(mark)).toContain(`GET ${JOB_PATH}/tasks`);
  expect(net.log.filter((e) => e.startsWith('DELETE'))).toEqual([]);
  expect(net.count(RENDER)).toBe(0);
});
