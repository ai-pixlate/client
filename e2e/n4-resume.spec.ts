import { type Page, type Request, expect, test } from '@playwright/test';

import { MOCK_JOB_ID } from '@/lib/mock-api/fixtures';
import { reachN3 } from './helpers/reach-n3';

// ─────────────────────────────────────────────────────────────────
// N4 오류 [다시 시도] = 작업 단위 재시도(JOB-08 POST /resume · JOB-05 jobRetry) — Chromium · Mock.
//
// 계약은 BE PR #157(9300950)에서 합의·구현됐지만 dev 배포는 확인되지 않았다 — Mock(lib/msw/handlers.ts __pixlateMockN4JobRetry ·
// __pixlateMockResumeScript)으로만 검증한다. 실서버 동작 검증이 아니다. 실제 API 모드의 기존 정책 유지는 scripts/verify-n4-resume.mjs 가 본다.
// - 가능 여부는 jobRetry.available 뿐이다(없으면 누를 수 없음). 결과 화면은 다시 받은 JOB-05 가 정한다.
// - N4 오류 화면에서 개별 재시도(JOB-06 POST /tasks/{taskId}/retry)를 보내지 않는다. 작업 취소(DELETE)와 섞지 않는다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'N4 재시도 흐름 검증은 Chromium 기준이다');

const JOB_PATH = `/jobs/${MOCK_JOB_ID}`;
const RESUME = `POST ${JOB_PATH}/resume`;
const ABORT = `POST ${JOB_PATH}/abort`;

const errorPanel = (page: Page) => page.getByTestId('processing-error');
const retryButton = (page: Page) => page.getByTestId('processing-error-retry');
const abortButton = (page: Page) => page.getByTestId('processing-error-abort');
const headerTitle = (page: Page) => page.getByTestId('job-header-title');
const n4Stage = (key: string, status: string) => ({ key, label: key, status });

async function setScript(page: Page, flag: string, value: unknown) {
  await page.addInitScript(({ name, data }) => {
    (globalThis as Record<string, unknown>)[name] = data;
  }, { name: flag, data: value });
}

/** 지금 page 의 Mock 값을 바꾼다(MSW 는 page 안에서 돈다) — 다음 서버 조회부터 반영된다 */
async function setMockNow(page: Page, flag: string, value: unknown) {
  await page.evaluate(({ name, data }) => {
    (globalThis as Record<string, unknown>)[name] = data;
  }, { name: flag, data: value });
}

function recordWrites(page: Page) {
  const writes: string[] = [];
  page.on('request', (r: Request) => {
    if (r.method() !== 'GET' && r.method() !== 'HEAD') writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  return {
    writes,
    count: (entry: string) => writes.filter((w) => w === entry).length,
    /** N4 오류 화면에서 보내면 안 되는 요청 — 개별 재시도(JOB-06) · 작업 취소 */
    forbidden: () => writes.filter((w) => /\/tasks\/\d+\/retry$/.test(w) || w.startsWith('DELETE')),
  };
}

/** N1 → N3 → [이대로 진행] → N4 전체 실패 화면. failAfterRunningTicks 만큼 처리 중을 보인 뒤 실패한다(표시 % 를 올려 두기 위해) */
async function reachN4Failure(page: Page, failAfterRunningTicks = 0) {
  await setScript(page, '__pixlateMockN4Script', [
    ...Array.from({ length: failAfterRunningTicks }, () => ({ progress: 0.2, stages: [n4Stage('inpaint', 'running')] })),
    { progress: 0.3, stages: [n4Stage('inpaint', 'done'), n4Stage('translate', 'failed')], fail: true },
  ]);
  await reachN3(page);
  await page.getByRole('button', { name: '이대로 진행' }).click();
  await expect(errorPanel(page)).toBeVisible({ timeout: 30_000 });
}

test('1. jobRetry 미제공 → [다시 시도] 누를 수 없음 · 요청 없음 → 재조회한 jobRetry.available=true → 누를 수 있음', async ({ page }) => {
  // [중단] 409 로 JOB-05 를 한 번 다시 받게 한다(실패 N4 에서는 2초 polling 이 멈춰 있다)
  await setScript(page, '__pixlateMockAbortScript', ['invalid-state']);
  const log = recordWrites(page);
  await reachN4Failure(page);

  // 속성이 없으면 가능 여부를 정하지 않는다 — items[].retryable 을 조합하지 않고 누를 수 없게 둔다
  await expect(retryButton(page)).toHaveAttribute('aria-disabled', 'true');
  await retryButton(page).click({ force: true });
  await page.waitForTimeout(1_000);
  expect(log.count(RESUME)).toBe(0);
  await expect(page.getByTestId('processing-error-retry-blocking')).toHaveCount(0);

  await setMockNow(page, '__pixlateMockN4JobRetry', { available: true, blocking: [] });
  await abortButton(page).click();
  await expect(page.getByTestId('processing-error-abort-notice')).toBeVisible({ timeout: 10_000 });
  await expect(retryButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(retryButton(page)).toHaveText('다시 시도');
  expect(log.count(ABORT)).toBe(1);
  expect(log.count(RESUME)).toBe(0);
});

test('2. 재시도 202 → 재조회 N4 처리 중 → 새 실행의 진행 화면(이전 표시 % 미사용) → N5', async ({ page }) => {
  test.setTimeout(150_000);
  await setScript(page, '__pixlateMockN4JobRetry', { available: true, blocking: [] });
  await setScript(page, '__pixlateMockResumeScript', ['retry']);
  const log = recordWrites(page);
  await reachN4Failure(page, 3);
  const failedPercent = Number((await page.getByTestId('processing-error-progress').textContent())?.replace(/\D/g, ''));
  expect(failedPercent, '실패 전 표시 % 가 올라 있어야 새 실행과 구분된다').toBeGreaterThan(8);

  // 빠른 연속 클릭(React 가 다시 그리기 전에 두 번) — 요청은 한 번
  await retryButton(page).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(errorPanel(page)).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByTestId('processing-panel')).toBeVisible();
  await expect(headerTitle(page)).toHaveText('번역 진행 중');
  const restartedPercent = Number(await page.getByRole('progressbar').first().getAttribute('aria-valuenow'));
  expect(restartedPercent).toBeLessThan(failedPercent);

  await expect(headerTitle(page)).toHaveText('번역 결과 검수', { timeout: 40_000 });
  expect(log.count(RESUME)).toBe(1);
  expect(log.forbidden()).toEqual([]);
});

test('3. 대체 진행 202 → 같은 요청에서 N5 → 진행 화면 없이 검수 화면', async ({ page }) => {
  await setScript(page, '__pixlateMockN4JobRetry', { available: true, blocking: [] });
  await setScript(page, '__pixlateMockResumeScript', ['fallback']);
  const log = recordWrites(page);
  await reachN4Failure(page);

  await page.evaluate(() => {
    const w = window as unknown as { __sawPanel: boolean };
    w.__sawPanel = false;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="processing-panel"]')) w.__sawPanel = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await retryButton(page).click();
  await expect(page.getByTestId('n5-panel')).toBeVisible({ timeout: 20_000 });
  await expect(headerTitle(page)).toHaveText('번역 결과 검수');
  // 처리 화면(완료 표시 포함)을 거치지 않았다
  expect(await page.evaluate(() => (window as unknown as { __sawPanel: boolean }).__sawPanel)).toBe(false);
  expect(log.count(RESUME)).toBe(1);
  expect(log.forbidden()).toEqual([]);
});

test('4. 409 RETRY_NOT_ALLOWED → JOB-05 재조회 → 차단 사유(섹션 순서 · 순서 모르는 섹션은 번호 없이) · 버튼 비활성', async ({ page }) => {
  // 조회 때는 가능했지만 요청 때 서버가 다시 판정해 막았다(available=true 가 성공을 보장하지 않는다)
  await setScript(page, '__pixlateMockN4JobRetry', { available: true, blocking: [] });
  const blocking = [
    { sectionId: 999, stage: 'logo', reason: 'not_retryable' },
    { sectionId: 3, stage: 'label', reason: 'retry_limit_exceeded' },
  ];
  await setScript(page, '__pixlateMockResumeScript', [{ blocking }]);
  const log = recordWrites(page);
  await reachN4Failure(page);

  // 재조회한 JOB-05 도 같은 차단을 알린다
  await setMockNow(page, '__pixlateMockN4JobRetry', { available: false, blocking });
  await retryButton(page).click();

  const list = page.getByTestId('processing-error-retry-blocking');
  await expect(list).toBeVisible({ timeout: 10_000 });
  await expect(list.getByRole('listitem')).toHaveText([
    '섹션 3 · 라벨: 다시 시도할 수 있는 횟수를 모두 사용했습니다.',
    '일부 섹션 · 로고: 다시 시도할 수 없는 오류입니다.',
  ]);
  await expect(list).not.toContainText('999');
  await expect(page.getByTestId('processing-error-retry-notice')).toHaveText('다시 시도할 수 없는 항목이 있어 요청이 거절되었습니다.');
  await expect(retryButton(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(errorPanel(page)).toBeVisible();
  expect(log.count(RESUME)).toBe(1);
  expect(log.forbidden()).toEqual([]);
});

test('5. 409 INVALID_STATE → 안내 · 자동 재전송 없음 → 다시 눌러 응답 유실 → 재조회 N4 처리 중', async ({ page }) => {
  await setScript(page, '__pixlateMockN4JobRetry', { available: true, blocking: [] });
  await setScript(page, '__pixlateMockResumeScript', ['invalid-state', 'drop-after-commit']);
  const log = recordWrites(page);
  await reachN4Failure(page);

  await retryButton(page).click();
  await expect(page.getByTestId('processing-error-retry-notice')).toHaveText('지금 작업 상태에서는 다시 시도할 수 없습니다.', { timeout: 10_000 });
  await expect(errorPanel(page)).toBeVisible();
  await page.waitForTimeout(3_000);
  expect(log.count(RESUME)).toBe(1);

  // 서버는 처리했지만 응답을 잃는다 — 실패로 단정하지 않고 다시 받은 JOB-05(N4 처리 중)로 진행 화면이 된다
  await retryButton(page).click();
  await expect(errorPanel(page)).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByTestId('processing-panel')).toBeVisible();
  await expect(headerTitle(page)).toHaveText('번역 진행 중');
  expect(log.count(RESUME)).toBe(2);
  expect(log.forbidden()).toEqual([]);
});
