import { type Page, type Request, expect, test } from '@playwright/test';

import { MOCK_JOB_ID } from '@/lib/mock-api/fixtures';

// ─────────────────────────────────────────────────────────────────
// N2 전체 분석 실패 [다시 시도] = 분석 시작(API-ANL-01 POST /analyze · 요청 본문 없음) — Chromium · Mock.
//
// 공개 명세 3.5.10 JobTasksN2Failed: N2 시도는 JOB-06 재시도 대상이 아니다(retryable=false). 다시 하려면 ANL-01.
// Mock(lib/msw/handlers.ts __pixlateMockAnalyzeScript)으로만 검증한다 — 실서버 동작 검증이 아니다.
// - retryable=false 여도 누를 수 있다 · JOB-06(/tasks/{id}/retry)을 보내지 않는다 · 결과 화면은 다시 받은 JOB-05 가 정한다.
// - 이전 실패와 새 시도는 분석 시도 행(ocr · job)의 taskId 로 구분한다(9013 → 새 시도 9014).
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'N2 재시도 흐름 검증은 Chromium 기준이다');

const JOB_PATH = `/jobs/${MOCK_JOB_ID}`;
const ANALYZE = `POST ${JOB_PATH}/analyze`;

const errorPanel = (page: Page) => page.getByTestId('processing-error');
const retryButton = (page: Page) => page.getByTestId('processing-error-retry');
const abortButton = (page: Page) => page.getByTestId('processing-error-abort');
const retryNotice = (page: Page) => page.getByTestId('processing-error-retry-notice');
const headerTitle = (page: Page) => page.getByTestId('job-header-title');

const stages = (ocr: string) => [
  { key: 'ocr', label: 'ocr', status: ocr },
  { key: 'section', label: 'section', status: 'pending' },
  { key: 'verify', label: 'verify', status: 'pending' },
];

/** 공개 명세 JobTasksN2Failed 와 같은 실패 — 분석 시도 행 9013 · retryable=false */
const N2_FAILED_TICK = {
  progress: 0,
  stages: stages('failed'),
  items: [{ taskId: 9013, taskType: 'ocr', unitType: 'job', unitId: 501, status: 'failed', uiStatus: 'failed', retryCount: 2, maxRetry: 2, retryable: false, errorCode: 'OCR_FAILED', revision: null }],
  analysisProgress: { phase: 'analyze', status: 'failed', sourceTotal: 2, activity: null, current: null, regions: null, judge: null },
  fail: true,
};

async function setScript(page: Page, flag: string, value: unknown) {
  await page.addInitScript(({ name, data }) => {
    (globalThis as Record<string, unknown>)[name] = data;
  }, { name: flag, data: value });
}

async function setMockNow(page: Page, flag: string, value: unknown) {
  await page.evaluate(({ name, data }) => {
    (globalThis as Record<string, unknown>)[name] = data;
  }, { name: flag, data: value });
}

function recordRequests(page: Page) {
  const writes: string[] = [];
  let tasksGets = 0;
  page.on('request', (r: Request) => {
    const path = new URL(r.url()).pathname;
    if (r.method() === 'GET' && path === `${JOB_PATH}/tasks`) tasksGets += 1;
    else if (r.method() !== 'GET' && r.method() !== 'HEAD') writes.push(`${r.method()} ${path}`);
  });
  return {
    writes,
    tasksGets: () => tasksGets,
    count: (entry: string) => writes.filter((w) => w === entry).length,
    /** N2 오류 화면에서 보내면 안 되는 요청 — 개별 재시도(JOB-06) · 작업 단위 재시도(JOB-08) · 작업 취소 */
    forbidden: () => writes.filter((w) => /\/tasks\/\d+\/retry$/.test(w) || w.endsWith('/resume') || w.startsWith('DELETE')),
  };
}

/** N2 처리 중 한 번 → 전체 실패 화면 */
async function reachN2Failure(page: Page) {
  await setScript(page, '__pixlateMockN2Script', [
    { progress: 0, stages: stages('running'), items: [{ ...N2_FAILED_TICK.items[0], status: 'running', uiStatus: 'running', retryCount: 0 }] },
    N2_FAILED_TICK,
  ]);
  await page.goto(JOB_PATH);
  await expect(errorPanel(page)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('분석을 완료하지 못했습니다')).toBeVisible();
}

const analyzeBodies = (page: Page) => page.evaluate(() => (globalThis as Record<string, unknown>).__pixlateMockAnalyzeBodies as string[] | undefined);

test('1. retryable=false 실패 N2 → [다시 시도] 누를 수 있음 → ANL-01 1건(본문 없음) → 새 분석 진행 → N3', async ({ page }) => {
  test.setTimeout(60_000);
  const log = recordRequests(page);
  await reachN2Failure(page);

  await expect(retryButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await retryButton(page).click();

  // 새 분석 진행 화면 — 실패 화면이 사라지고 진행 % 는 이전 실행 값을 이어받지 않는다
  await expect(errorPanel(page)).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByRole('heading', { name: '이미지 분석' })).toBeVisible();
  expect(log.count(ANALYZE)).toBe(1);
  expect(await analyzeBodies(page)).toEqual(['']);
  expect(log.forbidden()).toEqual([]);

  await expect(headerTitle(page)).toHaveText('섹션 확인', { timeout: 30_000 });
  expect(log.count(ANALYZE)).toBe(1);
});

test('2. 클릭 · Enter · Space 연속 입력과 202 뒤 이전 실패가 남은 동안에도 요청 1건 · 잠금 유지 → 새 실행이 보이면 풀림', async ({ page }) => {
  test.setTimeout(60_000);
  const log = recordRequests(page);
  await reachN2Failure(page);
  // 접수 뒤 3번의 조회 동안 이전 실패(9013)가 그대로 보인다(큐 지연)
  await setMockNow(page, '__pixlateMockAnalyzeScript', [{ queuedPolls: 3 }]);

  await retryButton(page).focus();
  // 같은 틱 안의 연속 입력 — React 가 다시 그리기 전에 들어오는 입력도 처리기 안 잠금이 막는다
  await page.evaluate(() => {
    const button = document.querySelector<HTMLButtonElement>('[data-testid="processing-error-retry"]');
    button?.click();
    button?.click();
    button?.click();
  });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await retryButton(page).click({ force: true });

  await expect(retryButton(page)).toHaveAttribute('aria-busy', 'true');
  await expect(retryButton(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(retryButton(page)).toContainText('다시 시도하는 중');
  // 요청 중에는 [중단]도 누를 수 없다
  await expect(abortButton(page)).toHaveAttribute('aria-disabled', 'true');

  // 이전 실패 화면이 남은 동안(202 뒤 재조회) 계속 잠겨 있다
  await page.waitForTimeout(2_500);
  await expect(errorPanel(page)).toBeVisible();
  await expect(retryButton(page)).toHaveAttribute('aria-busy', 'true');
  for (let i = 0; i < 3; i += 1) {
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
  }
  await retryButton(page).click({ force: true });

  await expect(errorPanel(page)).toHaveCount(0, { timeout: 15_000 });
  expect(log.count(ANALYZE)).toBe(1);
  expect(log.count(`POST ${JOB_PATH}/abort`)).toBe(0);
  expect(log.forbidden()).toEqual([]);
});

test('3. 새 시도가 곧바로 다시 실패 → 새 실패 화면 · 잠금 풀림 · 안내 없음 → 사용자가 다시 누르면 새 요청', async ({ page }) => {
  test.setTimeout(60_000);
  const log = recordRequests(page);
  await reachN2Failure(page);
  await setMockNow(page, '__pixlateMockAnalyzeScript', ['refail', 'restart']);

  await retryButton(page).click();
  await expect(retryButton(page)).not.toHaveAttribute('aria-busy', 'true', { timeout: 10_000 });
  await expect(errorPanel(page)).toBeVisible();
  await expect(retryButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(retryNotice(page)).toHaveCount(0);
  expect(log.count(ANALYZE)).toBe(1);

  // failed 를 받았다고 ANL-01 을 스스로 다시 보내지 않는다
  await page.waitForTimeout(4_500);
  expect(log.count(ANALYZE)).toBe(1);

  await retryButton(page).click();
  await expect(errorPanel(page)).toHaveCount(0, { timeout: 10_000 });
  expect(log.count(ANALYZE)).toBe(2);
});

test('4. 다른 단계 전환 → 그 화면 · 작업 취소 → 취소 화면', async ({ page }) => {
  test.setTimeout(60_000);
  const log = recordRequests(page);
  await reachN2Failure(page);
  await setMockNow(page, '__pixlateMockAnalyzeScript', ['advance']);
  await retryButton(page).click();
  await expect(headerTitle(page)).toHaveText('섹션 확인', { timeout: 10_000 });
  expect(log.count(ANALYZE)).toBe(1);

  // 취소: 409 뒤 재조회한 JOB-05 가 cancelled
  const page2 = await page.context().newPage();
  const log2 = recordRequests(page2);
  await reachN2Failure(page2);
  await setMockNow(page2, '__pixlateMockAnalyzeScript', ['invalid-state']);
  await setMockNow(page2, '__pixlateMockServerCancel', {});
  await retryButton(page2).click();
  await expect(page2.getByTestId('job-archived-library')).toBeVisible({ timeout: 10_000 });
  await expect(errorPanel(page2)).toHaveCount(0);
  expect(log2.count(ANALYZE)).toBe(1);
});

test('5. 400 · 409 → 서버 거절 안내 · 상태 재조회 · 잠금 풀림(요청 각 1건)', async ({ page }) => {
  test.setTimeout(60_000);
  const log = recordRequests(page);
  await reachN2Failure(page);
  await setMockNow(page, '__pixlateMockAnalyzeScript', ['validation', 'invalid-state']);

  let gets = log.tasksGets();
  await retryButton(page).click();
  await expect(retryNotice(page)).toHaveText('분석을 다시 시작하지 못했습니다. 입력한 작업 정보를 확인해 주세요.', { timeout: 10_000 });
  await expect(retryButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  expect(log.tasksGets()).toBeGreaterThan(gets);
  expect(log.count(ANALYZE)).toBe(1);

  gets = log.tasksGets();
  await retryButton(page).click();
  await expect(retryNotice(page)).toHaveText('지금 작업 상태에서는 다시 시도할 수 없습니다.', { timeout: 10_000 });
  await expect(retryButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  expect(log.tasksGets()).toBeGreaterThan(gets);
  expect(log.count(ANALYZE)).toBe(2);
  await expect(errorPanel(page)).toBeVisible();
});

test('6. 응답 유실 · 5xx → ANL-01 재전송 없이 상태부터 조회(접수됐으면 진행 화면 · 아니면 기다린 뒤 안내와 함께 풀림)', async ({ page }) => {
  test.setTimeout(90_000);
  const log = recordRequests(page);
  await reachN2Failure(page);

  // 처리 후 응답 유실 → 재조회가 새 실행을 본다
  await setMockNow(page, '__pixlateMockAnalyzeScript', ['drop-after-commit']);
  await retryButton(page).click();
  await expect(errorPanel(page)).toHaveCount(0, { timeout: 10_000 });
  expect(log.count(ANALYZE)).toBe(1);

  // 처리 전 500 → 이전 실패 그대로 → 잠금 유지하며 다시 조회 → 안내와 함께 풀림 · 재전송 없음
  const page2 = await page.context().newPage();
  const log2 = recordRequests(page2);
  await reachN2Failure(page2);
  await setMockNow(page2, '__pixlateMockAnalyzeScript', ['server-error']);
  await retryButton(page2).click();
  await expect(retryButton(page2)).toHaveAttribute('aria-busy', 'true');
  await expect(retryNotice(page2)).toHaveText('다시 시도 요청 결과를 아직 확인하지 못했습니다. 잠시 후 다시 확인해 주세요.', { timeout: 30_000 });
  await expect(retryButton(page2)).not.toHaveAttribute('aria-disabled', 'true');
  expect(log2.count(ANALYZE)).toBe(1);

  // 처리 후 500 → 재조회가 새 실행을 본다
  await setMockNow(page2, '__pixlateMockAnalyzeScript', ['server-error-after-commit']);
  await retryButton(page2).click();
  await expect(errorPanel(page2)).toHaveCount(0, { timeout: 10_000 });
  expect(log2.count(ANALYZE)).toBe(2);
});

test('7. 상태 재조회까지 실패 → 안내 · 잠금 풀림 → 기존 조회 재시도로 복구 → 다시 시도 정상', async ({ page }) => {
  test.setTimeout(60_000);
  const log = recordRequests(page);
  // GET /tasks 를 끊을 수 있게 fetch 를 앱보다 먼저 감싼다(MSW 는 page 안 fetch 에서 돌아 page.route 로 가로챌 수 없다 ·
  // 앱이 불러올 때 잡은 fetch 를 쓰므로 load 전에 감싸야 한다). __failTasks 만큼만 네트워크 오류로 끊는다
  await page.addInitScript(() => {
    const w = window as unknown as { __failTasks: number; fetch: typeof fetch };
    w.__failTasks = 0;
    const original = w.fetch.bind(window);
    w.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      if (method === 'GET' && /\/tasks$/.test(new URL(url, location.href).pathname) && w.__failTasks > 0) {
        w.__failTasks -= 1;
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      return original(input, init);
    };
  });
  await reachN2Failure(page);
  // 409 는 공통 취소 재조회(useJobCancellationRecheck)가 JOB-05 를 한 번 더 받으므로, 그 영향이 없는 400 으로 본다
  await setMockNow(page, '__pixlateMockAnalyzeScript', ['validation', 'restart']);
  await setMockNow(page, '__failTasks', 1);

  await retryButton(page).click();
  await expect(retryNotice(page)).toHaveText('작업 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.', { timeout: 10_000 });
  await expect(retryButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(errorPanel(page)).toBeVisible();
  expect(log.count(ANALYZE)).toBe(1);

  await retryButton(page).click();
  await expect(errorPanel(page)).toHaveCount(0, { timeout: 10_000 });
  expect(log.count(ANALYZE)).toBe(2);
});
