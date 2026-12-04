import { type Page, expect, test } from '@playwright/test';

// ─────────────────────────────────────────────────────────────────
// H0 최근 작업 — GET /jobs(BE aec69a1 jobList) 서버 연결 · Chromium · Mock.
// 실제 API 모드는 RECENT_JOBS_SERVER_RELEASED(false)라 지금처럼 보관함 카드(GET /library)로 만든다(그 화면은 home.spec.ts 가 본다).
// 여기서는 Mock 검증 스위치(sessionStorage pixlate:test:recent-jobs)로 서버 연결 흐름만 본다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준');
test.use({ viewport: { width: 1920, height: 1612 } });

const rows = (page: Page) => page.locator('[data-testid^="home-recent-row-"]');

async function openHome(page: Page, mode: string | null) {
  await page.addInitScript((value) => {
    if (value) window.sessionStorage.setItem('pixlate:test:recent-jobs', value);
  }, mode);
  const requests: string[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (r.method() === 'GET' && (path === '/jobs' || path === '/library')) requests.push(path);
  });
  await page.goto('/home');
  return requests;
}

test('스위치 켬 — GET /jobs 서버 순서 그대로 4건까지, 한글 브랜드명 · 상태 · 국가 · 언어 · 날짜, 표시 전용', async ({ page }) => {
  const requests = await openHome(page, 'enabled');
  const table = page.getByTestId('home-recent-table');
  await expect(table.getByRole('columnheader')).toHaveText(['상품명', '브랜드명', '국가', '언어', '상태', '최근 변경']);
  await expect(rows(page)).toHaveCount(4);
  // Mock 은 시각순이 아닌 서버 순서 5건 — FE 는 다시 정렬하지 않고 앞 4건만 쓴다
  expect(await rows(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))).toEqual([
    'home-recent-row-7104',
    'home-recent-row-7101',
    'home-recent-row-7103',
    'home-recent-row-7102',
  ]);
  await expect(page.getByTestId('home-recent-row-7104').getByRole('cell')).toHaveText(['AQUA RELIEF SERUM', '아누아', '미국', '영어', '검수', /^2026\.11\.16  \d{2}:\d{2}$/]);
  await expect(page.getByTestId('home-recent-row-7101').getByRole('cell')).toHaveText(['CICA REPAIR CREAM', '셀리맥스', '일본', '일본어', '번역 중', /^2026\.11\.17  \d{2}:\d{2}$/]);
  // N1 입력 전 draft — 상품명 · 국가 · 언어 없음, 한글명이 비어 영문명
  await expect(page.getByTestId('home-recent-row-7103').getByRole('cell')).toHaveText(['', 'GOODAL', '', '', '생성됨', /^2026\.11\.15  \d{2}:\d{2}$/]);
  await expect(page.getByTestId('home-recent-row-7102').getByRole('cell').nth(4)).toHaveText('저장 대기');
  await expect(page.getByTestId('home-recent-row-7100')).toHaveCount(0);
  await expect(page.getByTestId('home-recent-row-7104')).toHaveCSS('height', '70px');
  // 12월에는 보기만 — 줄 이동 · 버튼 없음
  await expect(table.locator('a, button')).toHaveCount(0);
  expect(requests).toContain('/jobs');
  expect(requests).not.toContain('/library');
});

test('스위치 켬 · 0건 — 기존 「최근 작업이 없습니다.」', async ({ page }) => {
  await openHome(page, 'empty');
  await expect(page.getByTestId('home-recent-empty')).toContainText('최근 작업이 없습니다.');
  await expect(page.getByTestId('home-recent-table')).toHaveCount(0);
});

test('스위치 켬 · 구형 서버 stub — 0건으로 보지 않고 오류', async ({ page }) => {
  await openHome(page, 'legacy');
  await expect(page.getByTestId('home-recent-error')).toHaveText('최근 작업을 불러오지 못했습니다.');
  await expect(page.getByTestId('home-recent-empty')).toHaveCount(0);
});

test('스위치 끔(운영 기본) — GET /jobs 를 부르지 않고 기존 보관함 카드 목록', async ({ page }) => {
  const requests = await openHome(page, null);
  await expect(rows(page)).toHaveCount(4);
  await expect(page.getByTestId('home-recent-row-9003')).toBeVisible();
  expect(requests).not.toContain('/jobs');
});
