import { type Page, type Request, expect, test } from '@playwright/test';

import { MOCK_JOB_ID } from '@/lib/mock-api/fixtures';
import { reachN6 } from './helpers/reach-n6';

// ─────────────────────────────────────────────────────────────────
// N6 첫 다운로드(완료 기록 POST · BE PR #160 4b1f18e · 미병합 · dev 미확인) · 자동 취소 안내(cancelReason · BE 제안 · 미배포) — Chromium · Mock.
// 실서버 동작 검증이 아니다. 첫 다운로드는 Mock 검증용 sessionStorage 스위치로만 켠다(lib/n6/release-scope.ts) —
// 스위치가 없으면 기존 GET 흐름(실제 API 모드와 같은 동작)이다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'N6 첫 다운로드 검증은 Chromium 기준이다');

// lib/n6/release-scope.ts · lib/msw/handlers.ts 의 같은 이름 상수와 같은 값
const FIRST_DOWNLOAD_FLAG_KEY = 'pixlate:test:n6-first-download';
const FIRST_DOWNLOAD_SCRIPT = '__pixlateMockFirstDownloadScript';
const COMPLETIONS = '__pixlateMockFirstDownloadCompletions';
const SERVER_CANCEL = '__pixlateMockServerCancel';

const JOB_PATH = `/jobs/${MOCK_JOB_ID}`;
const EXPORT_POST = `POST ${JOB_PATH}/export`;
const DOWNLOAD_POST = new RegExp(`^POST ${JOB_PATH}/exports/\\d+/download$`);
const DOWNLOAD_GET = new RegExp(`^GET ${JOB_PATH}/exports/\\d+/download$`);

async function enableFirstDownload(page: Page) {
  await page.addInitScript((key) => window.sessionStorage.setItem(key, 'enabled'), FIRST_DOWNLOAD_FLAG_KEY);
}

async function setMock(page: Page, flag: string, value: unknown) {
  await page.evaluate(({ name, data }) => {
    (globalThis as Record<string, unknown>)[name] = data;
  }, { name: flag, data: value });
}

const completions = (page: Page) => page.evaluate((flag) => Number((globalThis as Record<string, unknown>)[flag]) || 0, COMPLETIONS);

/** 이 작업 · 보관함 요청 기록(메서드 + 경로) */
function recordRequests(page: Page) {
  const log: { entry: string; body: string | null }[] = [];
  page.on('request', (r: Request) => {
    const { pathname } = new URL(r.url());
    if (pathname.startsWith(JOB_PATH) || pathname === '/library') log.push({ entry: `${r.method()} ${pathname}`, body: r.postData() });
  });
  return {
    entries: () => log.map((l) => l.entry),
    count: (match: string | RegExp) => log.filter((l) => (typeof match === 'string' ? l.entry === match : match.test(l.entry))).length,
    since: (mark: number) => log.slice(mark).map((l) => l.entry),
    bodies: (match: string) => log.filter((l) => l.entry === match).map((l) => (l.body ? JSON.parse(l.body) : null)),
    size: () => log.length,
  };
}

const exitState = (page: Page) => page.locator('[data-exit-state]').first();

test('1. 묶음 첫 다운로드 — POST /export → POST 다운로드(완료 기록) → 브라우저 다운로드 → JOB-03·JOB-05 재조회, 나가기는 완료 작업', async ({ page }) => {
  await enableFirstDownload(page);
  await reachN6(page);
  const net = recordRequests(page);
  await expect(page.getByTestId('n6-export-button')).toHaveText('저장하고 선택 항목 내보내기');
  await expect(exitState(page)).toHaveAttribute('data-exit-state', 'active');

  const browserDownload = page.waitForEvent('download', { timeout: 10_000 });
  await page.getByTestId('n6-export-button').click();
  const download = await browserDownload;
  expect(download.url()).toMatch(/mock-presigned/);

  await expect(exitState(page)).toHaveAttribute('data-exit-state', 'saved', { timeout: 10_000 });
  expect(net.count(EXPORT_POST)).toBe(1);
  expect(net.count(DOWNLOAD_POST)).toBe(1);
  expect(net.count(DOWNLOAD_GET)).toBe(0);
  // 저장 API 를 먼저 부르지 않는다
  expect(net.count(`POST ${JOB_PATH}/save`)).toBe(0);
  const after = net.since(net.entries().findIndex((e) => DOWNLOAD_POST.test(e)) + 1);
  // JOB-03 · JOB-05 를 다시 받는다. 보관함 캐시는 무효로만 표시된다(N6 에는 보관함 조회가 없어 M1 에 들어갈 때 다시 받는다)
  for (const entry of [`GET ${JOB_PATH}`, `GET ${JOB_PATH}/tasks`]) expect(after, entry).toContain(entry);
  expect(await completions(page)).toBe(1);
  await expect(page.getByTestId('n6-download-error')).toHaveCount(0);
});

test('2. 개별 다운로드 — 그 구성요소 하나만 내보내 POST 다운로드, 선택은 그대로 · 반복 다운로드는 다시 완료하지 않는다', async ({ page }) => {
  await enableFirstDownload(page);
  await reachN6(page);
  const net = recordRequests(page);
  const summaryBefore = await page.getByTestId('n6-selection-summary').textContent();

  await page.getByTestId('n6-download-row-csv').click();
  await expect(page.getByRole('link', { name: '다운로드' }).first()).toBeVisible({ timeout: 10_000 });
  expect(net.bodies(EXPORT_POST)).toEqual([{ components: ['csv'] }]);
  expect(net.count(DOWNLOAD_POST)).toBe(1);
  expect(net.count(DOWNLOAD_GET)).toBe(0);
  await expect(page.getByTestId('n6-selection-summary')).toHaveText(summaryBefore ?? '');
  await expect(exitState(page)).toHaveAttribute('data-exit-state', 'saved', { timeout: 10_000 });
  const savedAt = await page.evaluate(async (path) => (await (await fetch('/library')).json()).find((c: { jobId?: unknown }) => `/jobs/${c.jobId}` === path)?.savedAt, JOB_PATH);

  // 묶음 다운로드를 이어서 해도 완료 기록은 한 번 · savedAt 그대로
  const browserDownload = page.waitForEvent('download', { timeout: 10_000 });
  await page.getByTestId('n6-export-button').click();
  await browserDownload;
  expect(net.count(DOWNLOAD_POST)).toBe(2);
  expect(await completions(page)).toBe(1);
  const savedAtAfter = await page.evaluate(async (path) => (await (await fetch('/library')).json()).find((c: { jobId?: unknown }) => `/jobs/${c.jobId}` === path)?.savedAt, JOB_PATH);
  expect(savedAtAfter).toBe(savedAt);
});

test('3. 응답 유실 → 완료를 추정하지 않고 재조회(서버는 완료) · GET 우회 없음 · 다시 누르면 같은 artifactId 로 POST 만 · 409 는 상태 재조회', async ({ page }) => {
  await enableFirstDownload(page);
  await reachN6(page);
  const net = recordRequests(page);
  await setMock(page, FIRST_DOWNLOAD_SCRIPT, ['drop-after-commit', 'conflict']);

  await page.getByTestId('n6-export-button').click();
  await expect(page.getByTestId('n6-download-error')).toHaveText('다운로드 결과를 확인하지 못했습니다. 작업 상태를 다시 확인했습니다. 다시 시도해 주세요.');
  // 서버가 이미 완료를 기록했다 — 재조회한 서버 값으로 완료 작업이 된다(FE 가 만들지 않음)
  await expect(exitState(page)).toHaveAttribute('data-exit-state', 'saved', { timeout: 10_000 });
  expect(net.count(DOWNLOAD_GET)).toBe(0);
  expect(net.count(EXPORT_POST)).toBe(1);

  // 다시 누름 — 같은 artifactId 로 POST 만(새 내보내기 없음). 이번에는 409 → 상태 재조회 · 안내
  const mark = net.size();
  await page.getByTestId('n6-export-button').click();
  await expect(page.getByTestId('n6-download-error')).toHaveText('지금 작업 상태에서는 다운로드할 수 없습니다. 작업 상태를 다시 확인했습니다.');
  expect(net.count(EXPORT_POST)).toBe(1);
  expect(net.count(DOWNLOAD_POST)).toBe(2);
  expect(net.count(DOWNLOAD_GET)).toBe(0);
  expect(net.since(mark)).toContain(`GET ${JOB_PATH}/tasks`);
  expect(await completions(page)).toBe(1);
});

test('3-1. 409 뒤 작업 조회(재조회)가 실패하면 「다시 확인했습니다」라고 하지 않는다 — 완료·취소를 추정하지 않음', async ({ page }) => {
  // 재조회 중 작업 조회(GET /jobs/{id})만 실패시키는 fetch 감싸기 — 스위치를 켠 뒤에만 동작한다(MSW 는 앱 fetch 뒤에서 응답한다).
  // /tasks 까지 실패하면 N6 는 화면 전체를 「렌더 상태 확인 실패」로 바꿔 안내 줄 자체가 없다 — 패널이 남는 경우의 문구를 본다
  await page.addInitScript((path) => {
    const w = window as unknown as { __failStatusRecheck?: boolean };
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const { pathname } = new URL(url, location.href);
      if (w.__failStatusRecheck && (init?.method ?? 'GET') === 'GET' && pathname === path) {
        return new Response(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'x', retryable: true, traceId: 't' } }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      }
      return original(input, init);
    };
  }, JOB_PATH);
  await enableFirstDownload(page);
  await reachN6(page);
  await setMock(page, FIRST_DOWNLOAD_SCRIPT, ['conflict']);
  await page.evaluate(() => {
    (window as unknown as { __failStatusRecheck?: boolean }).__failStatusRecheck = true;
  });
  await page.getByTestId('n6-export-button').click();
  const error = page.getByTestId('n6-download-error');
  await expect(error).toHaveText('지금 작업 상태에서는 다운로드할 수 없습니다. 작업 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.', { timeout: 15_000 });
  await expect(error).not.toContainText('다시 확인했습니다');
  // 완료로 추정하지 않는다 — 나가기 상태가 「저장 완료」가 아니다
  await expect(exitState(page)).not.toHaveAttribute('data-exit-state', 'saved');
  expect(await completions(page)).toBe(0);
});

test('4. 자동 취소(inactive_24h) 안내 → 보관함 이동 · 사용자 취소·사유 없음은 일반 안내 · DELETE 없음', async ({ page }) => {
  const net = recordRequests(page);
  // cancelReason 은 JOB-03 에만 싣는다 — JOB-05 가 취소를 알리면 JOB-03 도 받아 사유를 본다
  await page.addInitScript(({ name }) => {
    (globalThis as Record<string, unknown>)[name] = { reason: 'inactive_24h', in: 'job' };
  }, { name: SERVER_CANCEL });
  await page.goto(JOB_PATH);
  await expect(page.getByTestId('job-archived-message')).toHaveText('24시간 동안 움직임이 없어 작업이 취소되었습니다.', { timeout: 15_000 });
  await expect(page.getByTestId('n5-panel')).toHaveCount(0);
  await page.getByTestId('job-archived-library').click();
  await expect(page).toHaveURL(/\/archive\?brandId=101$/);

  for (const cancel of [{ reason: 'user' }, {}]) {
    await page.addInitScript(({ name, data }) => {
      (globalThis as Record<string, unknown>)[name] = data;
    }, { name: SERVER_CANCEL, data: cancel });
    await page.goto(JOB_PATH);
    await expect(page.getByTestId('job-archived-message'), JSON.stringify(cancel)).toHaveText('취소된 작업입니다.', { timeout: 15_000 });
  }
  expect(net.entries().filter((e) => e.startsWith('DELETE'))).toEqual([]);
});

test('5. 서버 지원을 끈 상태(Mock 스위치 disabled = 상수를 되돌린 실제 API 모드와 같은 동작) — 기존 GET 다운로드 · 임시 문구 · 완료 기록 없음', async ({ page }) => {
  // 2026-11-30 서버 지원 상수를 켰다 — 꺼진 동작은 스위치로만 볼 수 있다(이전 판: 스위치 없음 = 꺼짐)
  await page.addInitScript((key) => window.sessionStorage.setItem(key, 'disabled'), FIRST_DOWNLOAD_FLAG_KEY);
  await reachN6(page);
  const net = recordRequests(page);
  await expect(page.getByTestId('n6-export-button')).toHaveText('선택 항목 내보내기');

  const browserDownload = page.waitForEvent('download', { timeout: 10_000 });
  await page.getByTestId('n6-export-button').click();
  await browserDownload;
  expect(net.count(DOWNLOAD_GET)).toBe(1);
  expect(net.count(DOWNLOAD_POST)).toBe(0);
  expect(await completions(page)).toBe(0);
  await page.waitForTimeout(1_000);
  await expect(exitState(page)).toHaveAttribute('data-exit-state', 'active');
});
