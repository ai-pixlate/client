import { type Page, expect, test } from '@playwright/test';

import { MOCK_JOB_ID } from '@/lib/mock-api/fixtures';

// ─────────────────────────────────────────────────────────────────
// N4 작업 시작 전 표시(PM 12-07) — Chromium · Mock. 원본 규격과 A+ 규격(Mock A+ 작업 — specType site · aplus 고정 판) 모두 본다.
// - 서버 stages 에서 실제 시작(running · done · failed)을 관측하기 전: 표시 % · 막대 0, LOG 「작업 준비 중」, 모든 묶음 대기.
//   서버 progress · items(section task running)로 시작을 추정하지 않는다. 예전처럼 39 까지 먼저 오르지 않는다.
// - 시작을 관측하면 기존 표시대로 오른다.
// - 시작 뒤 다시 미관측인 응답 · 조회 실패 · 새로고침에서도 0% · 「작업 준비 중」으로 돌아가지 않는다.
// 폴링 응답(GET /jobs/{id}/tasks)의 currentStep · jobStatus · stages · progress · items 만 바꾼다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'N4 표시 검증은 Chromium 기준이다');
test.use({ viewport: { width: 1920, height: 1080 } });

const stage = (key: string, status: 'pending' | 'running' | 'done' | 'failed') => ({ key, label: key, status });
const KEYS = ['inpaint', 'translate', 'verify', 'render'];
const allPending = KEYS.map((key) => stage(key, 'pending'));
const sectionTask = { taskId: 9901, taskType: 'section', unitType: 'section', unitId: 501, status: 'running', uiStatus: 'running', retryCount: 0, maxRetry: 2, retryable: false, errorCode: null, revision: null };

type Patch = Record<string, unknown> | null;
const NOT_STARTED: Patch = { currentStep: 'N4', jobStatus: 'processing', progress: 0.6, stages: allPending, items: [sectionTask], failedCount: 0 };
const EMPTY_STAGES: Patch = { currentStep: 'N4', jobStatus: 'processing', progress: 0.9, stages: [], items: [], failedCount: 0 };
const INPAINT_RUNNING: Patch = { currentStep: 'N4', jobStatus: 'processing', progress: 0.1, stages: [stage('inpaint', 'running'), ...allPending.slice(1)], items: [], failedCount: 0 };

const SPECS = [
  { name: '원본 규격', keys: {} as Record<string, string>, aplus: false },
  { name: 'A+ 규격', keys: { 'pixlate:test:aplus-live': 'enabled' }, aplus: true },
] as const;

async function openN4(page: Page, keys: Record<string, string>, initial: Patch) {
  await page.addInitScript(
    ({ entries, patch, jobId }) => {
      for (const [k, v] of entries) window.sessionStorage.setItem(k, v);
      const w = window as unknown as { __patch: unknown; __failTasks: boolean };
      // 새로고침 뒤에도 마지막 패치를 쓴다(sessionStorage) — 처음 열 때만 initial
      const saved = window.sessionStorage.getItem('__n4StartPatch');
      w.__patch = saved ? JSON.parse(saved) : patch;
      w.__failTasks = false;
      const original = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const isTasks = new URL(url, location.href).pathname === `/jobs/${jobId}/tasks`;
        if (isTasks && w.__failTasks) return new Response(JSON.stringify({ error: { code: 'INTERNAL', message: 'x', retryable: true, traceId: 't' } }), { status: 503, headers: { 'content-type': 'application/json' } });
        const response = await original(input, init);
        if (!isTasks || !response.ok || !w.__patch) return response;
        const body = await response.json();
        return new Response(JSON.stringify({ ...body, ...(w.__patch as object) }), { status: 200, headers: { 'content-type': 'application/json' } });
      };
    },
    { entries: Object.entries(keys), patch: initial, jobId: MOCK_JOB_ID },
  );
  await page.goto(`/jobs/${MOCK_JOB_ID}`);
  await expect(page.getByRole('heading', { name: '번역 진행 중', level: 1 })).toBeVisible({ timeout: 15_000 });
}

const setPatch = (page: Page, patch: Patch) =>
  page.evaluate((next) => {
    (window as unknown as { __patch: unknown }).__patch = next;
    window.sessionStorage.setItem('__n4StartPatch', JSON.stringify(next));
  }, patch);
const failTasks = (page: Page, on: boolean) => page.evaluate((v) => ((window as unknown as { __failTasks: boolean }).__failTasks = v), on);

const percent = async (page: Page) => Number(await page.getByRole('progressbar').getAttribute('aria-valuenow'));
const barWidth = (page: Page) => page.getByRole('progressbar').locator('div').first().evaluate((el) => (el as HTMLElement).style.width);
const stepStatuses = (page: Page) => page.getByTestId('processing-step-status').allTextContents();
const logStatus = (page: Page) => page.getByTestId('processing-log-status');

for (const spec of SPECS) {
  test(`${spec.name} — 실제 시작 전에는 0% · 막대 0 · 「작업 준비 중」 · 모두 대기를 유지하고, 시작이 확인되면 오른다`, async ({ page }) => {
    test.setTimeout(60_000);
    const jobBodies: unknown[] = [];
    page.on('response', async (r) => {
      if (r.request().method() === 'GET' && new URL(r.url()).pathname === `/jobs/${MOCK_JOB_ID}`) jobBodies.push(await r.json().catch(() => null));
    });
    await openN4(page, spec.keys, NOT_STARTED);
    if (spec.aplus) await expect.poll(() => jobBodies.some((b) => (b as { aplus?: unknown } | null)?.aplus != null)).toBe(true);

    await expect(logStatus(page)).toHaveText('작업 준비 중');
    // 서버 progress 0.6 · section task running 이어도 시작으로 보지 않는다 — 폴링 여러 번 동안 0 에 머문다(예전 39 선행 증가 없음)
    for (let i = 0; i < 5; i += 1) {
      await page.waitForTimeout(1_000);
      expect(await percent(page)).toBe(0);
      expect(await barWidth(page)).toBe('0%');
      expect(await stepStatuses(page)).toEqual(['대기', '대기', '대기', '대기']);
    }
    await expect(page.getByText('완료되면 검수 화면으로 자동 이동합니다.')).toBeVisible();

    // stages 빈 배열(progress 0.9)도 시작이 아니다
    await setPatch(page, EMPTY_STAGES);
    await page.waitForTimeout(2_500);
    expect(await percent(page)).toBe(0);
    await expect(logStatus(page)).toHaveText('작업 준비 중');

    // 서버가 inpaint running 을 알리면 기존 표시가 시작된다
    await setPatch(page, INPAINT_RUNNING);
    await expect(logStatus(page)).toHaveText('원문 제거·배경 복원 중', { timeout: 6_000 });
    await expect.poll(() => percent(page), { timeout: 10_000 }).toBeGreaterThan(3);
    expect(await stepStatuses(page)).toEqual(['진행 중', '대기', '대기', '대기']);
    expect(await barWidth(page)).not.toBe('0%');
    expect(await percent(page)).toBeLessThanOrEqual(39);
  });

  test(`${spec.name} — 시작 뒤 미관측 응답 · 조회 실패 · 새로고침에도 0% · 「작업 준비 중」으로 돌아가지 않는다`, async ({ page }) => {
    test.setTimeout(60_000);
    await openN4(page, spec.keys, INPAINT_RUNNING);
    await expect(logStatus(page)).toHaveText('원문 제거·배경 복원 중');
    await expect.poll(() => percent(page), { timeout: 10_000 }).toBeGreaterThan(5);

    // 다시 미관측(모두 pending · 빈 stages) — 숫자는 내려가지 않고 묶음 · LOG 는 마지막 시작 상태 그대로
    for (const patch of [NOT_STARTED, EMPTY_STAGES]) {
      const before = await percent(page);
      await setPatch(page, patch);
      await page.waitForTimeout(2_500);
      expect(await percent(page)).toBeGreaterThanOrEqual(before);
      await expect(logStatus(page)).toHaveText('원문 제거·배경 복원 중');
      expect(await stepStatuses(page)).toEqual(['진행 중', '대기', '대기', '대기']);
    }

    // 일시 조회 실패(503) — 이전 표시 유지
    const beforeFail = await percent(page);
    await failTasks(page, true);
    await page.waitForTimeout(4_500);
    expect(await percent(page)).toBeGreaterThanOrEqual(beforeFail);
    await expect(logStatus(page)).not.toHaveText('작업 준비 중');
    await failTasks(page, false);

    // 새로고침 — 응답이 아직 미관측이어도 저장된 표시 %(0 초과)에서 이어 가고 「작업 준비 중」이 아니다
    const beforeReload = await percent(page);
    await page.reload();
    await expect(page.getByRole('heading', { name: '번역 진행 중', level: 1 })).toBeVisible({ timeout: 15_000 });
    await expect(logStatus(page)).toHaveText('번역 처리 중');
    expect(await percent(page)).toBeGreaterThanOrEqual(beforeReload);
    expect(await percent(page)).toBeGreaterThan(0);
  });
}

// ── 저장 키 v3(12-07 BE 지적) — v2 까지는 시작 전에도 표시 % 가 먼저 올랐으므로 v2 값은 읽지 않는다 ──
const storedProgress = (version: 'v2' | 'v3', value: number, ceiling: number) => ({
  [`pixlate:displayed-progress:n4:${version}:${MOCK_JOB_ID}`]: JSON.stringify({ value, ceiling, savedAt: Date.now() }),
});

for (const spec of SPECS) {
  test(`${spec.name} — 구버전 v2 에 35% 가 남아 있어도 서버 단계가 모두 대기면 0% · 「작업 준비 중」`, async ({ page }) => {
    test.setTimeout(40_000);
    await openN4(page, { ...spec.keys, ...storedProgress('v2', 35, 39) }, NOT_STARTED);
    await expect(logStatus(page)).toHaveText('작업 준비 중');
    for (let i = 0; i < 3; i += 1) {
      await page.waitForTimeout(1_000);
      expect(await percent(page)).toBe(0);
      expect(await barWidth(page)).toBe('0%');
      expect(await stepStatuses(page)).toEqual(['대기', '대기', '대기', '대기']);
    }
  });

  test(`${spec.name} — v2 값이 있어도 시작이 확인되면 v2 값과 무관하게 0 근처에서 정상 진행`, async ({ page }) => {
    test.setTimeout(40_000);
    await openN4(page, { ...spec.keys, ...storedProgress('v2', 35, 39) }, INPAINT_RUNNING);
    await expect(logStatus(page)).toHaveText('원문 제거·배경 복원 중');
    expect(await percent(page)).toBeLessThan(20);
    await expect.poll(() => percent(page), { timeout: 10_000 }).toBeGreaterThan(3);
    expect(await stepStatuses(page)).toEqual(['진행 중', '대기', '대기', '대기']);
  });

  test(`${spec.name} — v3 에 상한만 저장되고 시작 기록이 없으면 시작으로 보지 않고 표시 % 도 올리지 않는다`, async ({ page }) => {
    test.setTimeout(40_000);
    await openN4(page, { ...spec.keys, ...storedProgress('v3', 0, 39) }, NOT_STARTED);
    await expect(logStatus(page)).toHaveText('작업 준비 중');
    await page.waitForTimeout(2_500);
    expect(await percent(page)).toBe(0);
    expect(await barWidth(page)).toBe('0%');
  });

  test(`${spec.name} — 시작 관측 뒤 표시 % 가 0 인 채로 연속 새로고침해도 시작 기록이 남고(빈 stages 포함) 표시 % 를 임의로 올리지 않는다`, async ({ page }) => {
    test.setTimeout(60_000);
    const progressKey = `pixlate:displayed-progress:n4:v3:${MOCK_JOB_ID}`;
    // 표시 % 가 아직 0 이던 순간의 새로고침을 재현한다 — 앱이 뜨기 전에 표시 % 저장값만 지우고 시작 기록은 그대로 둔다
    // (새로고침 직전 tick 의 저장과 경합하지 않게 init script 에서 지운다)
    await page.addInitScript((key) => {
      if (window.sessionStorage.getItem('__dropN4Progress')) window.sessionStorage.removeItem(key);
    }, progressKey);
    await openN4(page, spec.keys, INPAINT_RUNNING);
    await expect(logStatus(page)).toHaveText('원문 제거·배경 복원 중');
    // 시작 기록이 남은 뒤 서버가 빈 stages 를 돌려준다 — 기록을 덮어쓰지 않는다
    await setPatch(page, EMPTY_STAGES);
    await page.waitForTimeout(2_500);
    await page.evaluate(() => window.sessionStorage.setItem('__dropN4Progress', '1'));
    for (let i = 0; i < 3; i += 1) {
      await page.reload();
      await expect(page.getByRole('heading', { name: '번역 진행 중', level: 1 })).toBeVisible({ timeout: 15_000 });
      await expect(logStatus(page)).toHaveText('번역 처리 중');
      // 미관측 동안 상한은 0 — 저장된 기록만으로 표시 % 가 오르지 않는다
      await page.waitForTimeout(1_500);
      expect(await percent(page)).toBe(0);
      await expect(logStatus(page)).not.toHaveText('작업 준비 중');
    }
    // 다시 시작이 관측되면 정상적으로 오른다
    await page.evaluate(() => window.sessionStorage.removeItem('__dropN4Progress'));
    await setPatch(page, INPAINT_RUNNING);
    await expect(logStatus(page)).toHaveText('원문 제거·배경 복원 중', { timeout: 6_000 });
    await expect.poll(() => percent(page), { timeout: 10_000 }).toBeGreaterThan(3);
  });
}
