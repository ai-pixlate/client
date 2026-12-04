import { test, expect } from '@playwright/test';

// ─────────────────────────────────────────────────────────────────
// M1 보관함 (Figma 719:7428) — MSW mock(GET /library, GET /master/*) 기준.
//
// lib/mock-api/library-fixtures.ts:
//   9001 비타민C 세럼 / US·en / original / 2026-10-07 02:45Z
//   9002 비타민C 세럼 / JP·ja / original / 2026-10-07 08:10Z
//   9003 비타민C 세럼 / US·en / site     / 2026-10-12
//   9004 히알루론산 토너 / AE·ar / original / 2026-09-19 / thumbnailUrl 있음
//
// 삭제·다운로드·다른 버전 만들기는 계약 미확정이라 실제 결과를 검증하지 않는다 —
// 삭제·다른 버전 만들기는 비활성, 다운로드는 선택이 있을 때 모달만 열고 모달 안 다운로드는 비활성인지 본다.
// master 실패/빈 배열 시 code fallback은 MSW(Service Worker) 응답을 e2e에서 바꿀 수 없어
// scripts/verify-library-view.mjs의 getCodeLabel 검증으로 확인한다.
// ─────────────────────────────────────────────────────────────────

const card = (page: import('@playwright/test').Page, jobId: number) => page.getByTestId(`library-card-${jobId}`);

async function cardOrder(page: import('@playwright/test').Page) {
  return page
    .getByTestId('library-grid')
    .locator('article[data-testid^="library-card-"]')
    .evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-testid')!.replace('library-card-', ''))));
}

const ORANGE_BORDER = 'rgb(255, 106, 56)';
const GRAY_BORDER = 'rgb(234, 234, 234)';

test.use({ viewport: { width: 1920, height: 1080 } });

// M1 은 /archive 다('/' 는 공개 랜딩 · lib/routes.ts). ?brandId 없는 전체 보관함 — 브랜드 보관함은 아래 「브랜드 보관함」 테스트가 본다
test.beforeEach(async ({ page }) => {
  await page.goto('/archive');
  await expect(page.getByRole('heading', { name: '보관함' })).toBeVisible();
  await expect(card(page, 9001)).toBeVisible();
});

test('GET /library 카드 4건 + 추가 생성 카드, 같은 상품도 국가·언어·규격이 다르면 별도 카드', async ({ page }) => {
  expect(await cardOrder(page)).toHaveLength(4);
  await expect(page.getByTestId('library-add-card')).toBeVisible();
  await expect(page.getByTestId('library-grid').getByText('비타민C 세럼')).toHaveCount(3);
});

test('카드에는 상품명 · 규격 · 저장일 · 완료 · 국가 · 언어가 보이고 선택해도 그대로다(PM 12-03 · Figma 2111:48308)', async ({ page }) => {
  await expect(page.getByTestId('library-card-title-9002')).toHaveText('비타민C 세럼');
  await expect(page.getByTestId('library-card-status-9002')).toHaveText('완료');
  await expect(page.getByTestId('library-card-status-9002')).toHaveCSS('color', 'rgb(153, 153, 153)');
  await expect(page.getByTestId('library-card-status-9002')).toHaveCSS('font-size', '12px');
  await expect(page.getByTestId('library-card-title-9002')).toHaveCSS('font-size', '14px');
  await expect(page.getByTestId('library-card-title-9002')).toHaveCSS('font-weight', '500');
  const expectMeta = async () => {
    await expect(page.getByTestId('library-card-spec-9002')).toHaveText(/^(원본 유지|판매처 맞춤|커스텀)$/);
    await expect(page.getByTestId('library-card-date-9002')).toHaveText(/^\d{4}\.\d{2}\.\d{2}$/);
    await expect(page.getByTestId('library-card-locale-9002')).toHaveText('일본 일본어');
  };
  await expectMeta();
  await page.getByTestId('library-card-select-9002').check();
  await expectMeta();
  // (+) 다른 버전 만들기는 역할 미확정이라 없다
  await expect(page.getByTestId('library-card-version-9002')).toHaveCount(0);
});

test('카드 — 값이 없으면 국가 · 언어 · 규격 · 저장일을 만들지 않고 자리를 비운다', async ({ page }) => {
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
      return new URL(url, window.location.href).pathname === '/library'
        ? Promise.resolve(new Response(JSON.stringify([{ jobId: 1000, productName: '값 없는 상품', targetCountry: null, targetLanguage: null, thumbnailUrl: null, savedAt: null }]), { status: 200, headers: { 'Content-Type': 'application/json' } }))
        : original(input, init);
    };
  });
  await page.goto('/archive');
  await expect(page.getByTestId('library-card-title-1000')).toHaveText('값 없는 상품');
  for (const key of ['spec', 'date', 'locale']) await expect(page.getByTestId(`library-card-${key}-1000`)).toHaveCount(0);
  await expect(page.getByTestId('library-card-status-1000')).toHaveText('완료');
});

test('thumbnailUrl null이면 #F5F5F5 placeholder, 값이 있으면 이미지', async ({ page }) => {
  const placeholder = page.getByTestId('library-card-thumbnail-placeholder-9001');
  await expect(placeholder).toBeVisible();
  await expect(placeholder).toHaveCSS('background-color', 'rgb(245, 245, 245)');
  await expect(page.getByTestId('library-card-thumbnail-9001')).toHaveCount(0);

  const img = page.getByTestId('library-card-thumbnail-9004');
  await expect(img).toHaveAttribute('src', '/mock/n5/sections/501-translated.png');
  await expect(page.getByTestId('library-card-thumbnail-placeholder-9004')).toHaveCount(0);
});

test('기본 정렬은 최신순(savedAt 내림차순)', async ({ page }) => {
  await expect(page.getByTestId('library-sort')).toHaveValue('newest');
  expect(await cardOrder(page)).toEqual([9003, 9002, 9001, 9004]);
});

test('상품명 검색 + 국가 필터(동시 적용)', async ({ page }) => {
  await page.getByTestId('library-search').fill('토너');
  expect(await cardOrder(page)).toEqual([9004]);

  await page.getByTestId('library-search').fill('세럼');
  expect(await cardOrder(page)).toEqual([9003, 9002, 9001]);

  await page.getByTestId('library-country-filter').selectOption('US');
  expect(await cardOrder(page)).toEqual([9003, 9001]);

  await page.getByTestId('library-search').fill('');
  await page.getByTestId('library-country-filter').selectOption('');
  expect(await cardOrder(page)).toHaveLength(4);
});

test('카드 내부 — padding 12 · 머리 24 · Slot 374×176 · 정보 줄 14, 각 gap 12(Figma 2111:48308)', async ({ page }) => {
  const c = await box(card(page, 9003));
  const slot = await box(page.getByTestId('library-card-slot-9003'));
  const checkbox = await box(page.getByTestId('library-card-select-9003'));
  const title = await box(page.getByTestId('library-card-title-9003'));
  const status = await box(page.getByTestId('library-card-status-9003'));
  const locale = await box(page.getByTestId('library-card-locale-9003'));
  near(slot.x - c.x, 13);
  near(slot.y - c.y, 49);
  near(slot.width, 374);
  near(slot.height, 176);
  near(status.y - (slot.y + slot.height), 12);
  near(status.y + status.height, c.y + c.height - 13);
  near(locale.x + locale.width, c.x + c.width - 13);
  near(checkbox.y + checkbox.height / 2, title.y + title.height / 2);
  expect(title.x - (checkbox.x + checkbox.width)).toBe(8);
});

test('검색·필터 결과 0건이면 Empty State, "+" 카드는 숨김 — 조건을 되돌리면 목록 복귀', async ({ page }) => {
  const empty = page.getByTestId('library-filtered-empty');
  await expect(empty).toHaveCount(0);

  // 검색 0건
  await page.getByTestId('library-search').fill('없는상품');
  await expect(empty).toBeVisible();
  await expect(empty.getByText('검색 결과가 없습니다.')).toBeVisible();
  await expect(empty.getByText('검색어나 필터 조건을 변경해 보세요.')).toBeVisible();
  await expect(page.getByTestId('library-grid')).toHaveCount(0);
  await expect(page.getByTestId('library-add-card')).toHaveCount(0);
  await page.getByTestId('library-search').fill('');
  await expect(empty).toHaveCount(0);
  expect(await cardOrder(page)).toHaveLength(4);

  // 필터 조합 0건(토너는 AE만 있다)
  await page.getByTestId('library-search').fill('토너');
  await page.getByTestId('library-country-filter').selectOption('US');
  await expect(empty).toBeVisible();
  await expect(page.getByTestId('library-add-card')).toHaveCount(0);
  await page.getByTestId('library-country-filter').selectOption('AE');
  await expect(empty).toHaveCount(0);
  expect(await cardOrder(page)).toEqual([9004]);
  await expect(page.getByTestId('library-add-card')).toBeVisible();
});

test('국가 필터 옵션은 실제 카드의 국가만, 표시 이름으로', async ({ page }) => {
  // master 응답 전에는 code가 먼저 보일 수 있어 재시도되는 단언을 쓴다
  await expect(page.getByTestId('library-country-filter').locator('option')).toHaveText(['국가', '미국', '일본', '아랍에미리트']);
});

test('개별·복수 선택, 전체선택/해제 — 다운로드는 선택 1건 이상이면 활성, 삭제는 계약 확정 전까지 비활성', async ({ page }) => {
  const download = page.getByTestId('library-download');
  const del = page.getByTestId('library-delete');
  const count = page.getByTestId('library-selected-count');
  await expect(download).toBeDisabled();
  await expect(del).toBeDisabled();
  await expect(count).toHaveText('선택된 카드: 0개');

  await page.getByTestId('library-card-select-9001').check();
  await expect(count).toHaveText('선택된 카드: 1개');
  await expect(page.getByTestId('library-card-select-9001')).toBeChecked();
  await expect(download).toBeEnabled();
  await expect(del).toBeDisabled();

  await page.getByTestId('library-card-select-9002').check();
  await expect(page.getByTestId('library-card-select-9001')).toBeChecked();
  await expect(page.getByTestId('library-card-select-9002')).toBeChecked();
  await expect(page.getByTestId('library-select-all')).not.toBeChecked();
  await expect(count).toHaveText('선택된 카드: 2개');

  await page.getByTestId('library-card-select-9001').uncheck();
  await expect(count).toHaveText('선택된 카드: 1개');
  await page.getByTestId('library-card-select-9001').check();

  await page.getByTestId('library-select-all').check();
  for (const id of [9001, 9002, 9003, 9004]) {
    await expect(page.getByTestId(`library-card-select-${id}`)).toBeChecked();
  }
  await expect(count).toHaveText('선택된 카드: 4개');
  await expect(download).toBeEnabled();
  await expect(del).toBeDisabled();

  await page.getByTestId('library-select-all').uncheck();
  for (const id of [9001, 9002, 9003, 9004]) {
    await expect(page.getByTestId(`library-card-select-${id}`)).not.toBeChecked();
  }
  await expect(count).toHaveText('선택된 카드: 0개');
  await expect(download).toBeDisabled();
});

test('전체선택은 현재 검색·필터 결과에만 적용되고, 선택 개수와 전체선택 상태가 일치한다', async ({ page }) => {
  const count = page.getByTestId('library-selected-count');
  const selectAll = page.getByTestId('library-select-all');

  await page.getByTestId('library-country-filter').selectOption('US');
  expect(await cardOrder(page)).toEqual([9003, 9001]);
  await selectAll.check();
  await expect(count).toHaveText('선택된 카드: 2개');
  await expect(selectAll).toBeChecked();

  // 필터를 풀면 결과 밖(9002·9004)은 선택되지 않았고, 전체선택은 해제 상태로 보인다
  await page.getByTestId('library-country-filter').selectOption('');
  for (const id of [9001, 9003]) await expect(page.getByTestId(`library-card-select-${id}`)).toBeChecked();
  for (const id of [9002, 9004]) await expect(page.getByTestId(`library-card-select-${id}`)).not.toBeChecked();
  await expect(count).toHaveText('선택된 카드: 2개');
  await expect(selectAll).not.toBeChecked();
});

test('다른 버전 만들기 버튼은 최신 카드에 자리가 없어 렌더하지 않는다(계약도 12월 미확정)', async ({ page }) => {
  await expect(page.getByRole('button', { name: /다른 버전 만들기/ })).toHaveCount(0);
});

test('검색·국가·정렬 glyph(14) — Select / Dropdown(28:142) border 1 + px 14: 오른쪽 끝이 테두리 바깥에서 15px, 세로 중앙', async ({ page }) => {
  for (const [testId, src] of [
    ['library-search', '/library/icons/search-14.svg'],
    ['library-country-filter', '/library/icons/chevron-down-14.svg'],
    ['library-sort', '/library/icons/chevron-down-14.svg'],
  ] as const) {
    const control = await box(page.getByTestId(testId));
    const glyph = await box(page.getByTestId(testId).locator('xpath=..').locator(`img[src="${src}"]`).locator('xpath=../../..'));
    expect([glyph.width, glyph.height]).toEqual([14, 14]);
    expect(control.x + control.width - (glyph.x + glyph.width)).toBe(15);
    near(glyph.y + glyph.height / 2, control.y + control.height / 2);
  }
});

test('좌측 상단 뒤로가기 버튼은 보이지 않고 키보드 포커스도 받지 않는다', async ({ page }) => {
  await expect(page.getByRole('button', { name: '뒤로 가기' })).toHaveCount(0);
  // 검색창에 닿을 때까지 Tab 순서를 따라가도 뒤로가기 버튼은 없다(dev 도구 버튼이 먼저 올 수 있어 몇 번 허용)
  const visited: string[] = [];
  // 공통 헤더(홈·브랜드 관리·내 계정·로그아웃)를 지난 뒤 검색창에 닿는다
  for (let i = 0; i < 10; i += 1) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return { testId: el?.dataset.testid ?? '', label: el?.getAttribute('aria-label') ?? '' };
    });
    visited.push(focused.label);
    if (focused.testId === 'library-search') break;
  }
  await expect(page.getByTestId('library-search')).toBeFocused();
  expect(visited).not.toContain('뒤로 가기');
});

test('이미지 추가 생성 카드 → 브랜드 1개면 N1(/jobs/new?brandId=)', async ({ page }) => {
  // brandId 는 GET /brands 로 정한다(Mock 브랜드 101). 0개·2개 이상은 e2e/m2-brand-create.spec.ts
  await expect(page.getByTestId('library-add-card-link')).toHaveAttribute('href', '/jobs/new?brandId=101');
  await page.getByTestId('library-add-card-link').click();
  await expect(page).toHaveURL(/\/jobs\/new\?brandId=101$/);
});

// ── 2차 정책(PM 확정): 로그인 후 M1 에서 다음 기능으로 진입하는 활성 액션은 "새 작업 → N1" 하나다.
// 검색·필터·선택·pagination 은 화면 안 조작이라 범위에 넣지 않는다. 다운로드 모달은 기존 2차 검증 항목이라 그대로 둔다.
const MUTATING = /^(POST|PUT|PATCH|DELETE)$/;

test('2차 범위 — 다른 화면으로 가는 링크는 새 작업(N1) 하나이고, 후속 범위 버튼은 비활성이다', async ({ page }) => {
  const main = page.locator('main');
  await expect(main.locator('a')).toHaveCount(1);
  await expect(main.locator('a').first()).toHaveAttribute('href', '/jobs/new?brandId=101');
  await expect(main.locator('a[href="#"], [role="link"]:not(a)')).toHaveCount(0);

  // 후속 범위 — 삭제는 native disabled, 다른 버전 만들기·뒤로가기는 렌더하지 않는다
  await expect(page.getByTestId('library-delete')).toBeDisabled();
  await expect(page.getByTestId('library-card-version-9001')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '뒤로 가기' })).toHaveCount(0);
  // "+" 원형 아이콘은 장식이고, 카드 본문은 상세로 가는 버튼·링크가 아니다
  await expect(page.getByTestId('library-add-card').getByRole('button')).toHaveCount(0);
  await expect(card(page, 9001).locator('a, [role="button"]')).toHaveCount(0);
});

test('2차 범위 — 화면 안 조작과 후속 범위 버튼은 이동·쓰기 요청을 만들지 않는다', async ({ page }) => {
  const writes: string[] = [];
  page.on('request', (r) => {
    if (MUTATING.test(r.method())) writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });

  await card(page, 9001).click({ position: { x: 200, y: 140 } });
  await page.getByTestId('library-card-select-9001').check();
  await page.getByTestId('library-select-all').check();
  await page.getByTestId('library-search').fill('세럼');
  await page.getByTestId('library-search').fill('');
  await page.getByTestId('library-delete').click({ force: true });
  await page.getByTestId('library-download').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // 모달 안 실제 다운로드 버튼들은 계약 대기라 비활성이다
  for (const button of await dialog.getByRole('button', { name: /다운로드/ }).all()) {
    await expect(button).toBeDisabled();
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(300);

  expect(new URL(page.url()).pathname).toBe('/archive');
  expect(writes).toEqual([]);
});

test('2차 범위 — 새 작업은 기존 N1 경로로 가고, 브랜드·작업을 자동으로 만들지 않는다', async ({ page }) => {
  const writes: string[] = [];
  page.on('request', (r) => {
    if (MUTATING.test(r.method())) writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  await page.getByTestId('library-add-card-link').click();
  await expect(page).toHaveURL(/\/jobs\/new\?brandId=101$/);
  await expect(page.getByTestId('job-header-title')).toHaveText('이미지 정보 입력');
  // brandId 는 GET /brands 응답(브랜드 1개)의 id 다 — FE 가 임의 값을 만들지 않고, 브랜드·작업을 자동으로 만들지 않는다
  expect(new URL(page.url()).searchParams.get('brandId')).toBe('101');
  await page.waitForTimeout(500);
  expect(writes).toEqual([]);
});

type Box = { x: number; y: number; width: number; height: number };
const box = async (locator: import('@playwright/test').Locator): Promise<Box> => (await locator.boundingBox())!;
/** 글자 폭이 렌더러마다 소수점 단위로 달라지는 값은 ±1px 안에서 비교한다. */
const near = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1);

test('Figma 719:7428(2026-11) — 1920×1080 위치·크기(헤더/필터/action/grid/카드)', async ({ page }) => {
  // 공통 헤더(1806:32280) 72 · 화면명 「보관함」 · [브랜드 관리](1539, 24) — 이전 큰 제목·설명은 없다
  const header = await box(page.getByTestId('app-header'));
  expect([header.x, header.y, header.width, header.height]).toEqual([0, 0, 1920, 72]);
  await expect(page.getByTestId('app-header-title')).toHaveText('보관함');
  const brand = await box(page.getByTestId('app-header-brand'));
  expect([brand.x, brand.y, brand.width, brand.height]).toEqual([1539, 24, 72, 24]);
  await expect(page.getByText('저장한 결과물과 진행 중인 작업을 한곳에서 관리합니다.')).toHaveCount(0);

  // 필터1(1069:11738): y96 높이 39, 검색 404 · 국가 124 · 정렬 124, gap 16
  const search = await box(page.getByTestId('library-search'));
  const country = await box(page.getByTestId('library-country-filter'));
  const sort = await box(page.getByTestId('library-sort'));
  expect([search.x, search.y, search.width, search.height]).toEqual([120, 96, 404, 39]);
  expect([country.x, country.width, country.height]).toEqual([540, 124, 39]);
  expect([sort.x, sort.width, sort.height]).toEqual([680, 124, 39]);

  // 우측 action: 전체선택 · 다운로드(Tertiary/SM 81×30) · 삭제(Danger/XS 45×24), gap 12, 우측 끝 1801
  const selectAllLabel = await box(page.getByText('전체선택', { exact: true }));
  const download = await box(page.getByTestId('library-download'));
  const del = await box(page.getByTestId('library-delete'));
  near(download.width, 81);
  expect(download.height).toBe(30);
  near(del.width, 45);
  expect(del.height).toBe(24);
  near(download.x - (selectAllLabel.x + selectAllLabel.width), 12);
  near(del.x - (download.x + download.width), 12);
  near(del.x + del.width, 1801);
  await expect(page.getByTestId('library-download')).toHaveCSS('font-size', '12px');

  // 카드 grid(1843:30258): y147, 폭 1681, 4열 400, column gap 27, row gap 40 — 추가 생성 카드가 첫 칸
  const grid = await box(page.getByTestId('library-grid'));
  expect([grid.x, grid.y, grid.width]).toEqual([120, 147, 1681]);
  const add = await box(page.getByTestId('library-add-card'));
  expect([add.x, add.y, add.width, add.height]).toEqual([120, 147, 400, 264]);
  const addBtn = await box(page.getByTestId('library-add-card-link'));
  expect([addBtn.width, addBtn.height]).toEqual([400, 264]);
  await expect(page.getByTestId('library-add-card')).toContainText('새 이미지 생성');
  const first = await box(card(page, 9003));
  expect([first.x, first.y, first.width, first.height]).toEqual([120 + 427, 147, 400, 264]);
  const fifth = await box(card(page, 9004));
  expect([fifth.x, fifth.y]).toEqual([120, 147 + 264 + 40]);

  // 카드 내부: Slot x+13 y+13 폭 374 · 상태 「완료」 아래 끝 = 카드 아래 − 13
  const placeholder = await box(page.getByTestId('library-card-thumbnail-placeholder-9003'));
  expect([placeholder.x, placeholder.y, placeholder.width]).toEqual([120 + 427 + 13, 147 + 49, 374]);
  const status = await box(page.getByTestId('library-card-status-9003'));
  expect([status.y + status.height, status.height]).toEqual([147 + 264 - 13, 14]);
});

for (const [width, height] of [
  [1920, 1080],
  [1600, 900],
  [1536, 864],
] as const) {
  test(`${width}×${height} — 가로 넘침 없음, 4열 전체·우측 action이 viewport 안`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await expect(card(page, 9004)).toBeVisible();

    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(width);

    // 첫 줄 4칸(추가 생성 카드 + 결과 3장)이 서로 다른 열에 있고 모두 viewport 안에 들어온다
    const row = [await box(page.getByTestId('library-add-card')), ...(await Promise.all([9003, 9002, 9001].map((id) => box(card(page, id)))))];
    expect(new Set(row.map((b) => b.y)).size).toBe(1);
    for (let i = 1; i < row.length; i += 1) expect(row[i].x).toBeGreaterThan(row[i - 1].x + row[i - 1].width);
    for (const b of row) expect(b.x + b.width).toBeLessThanOrEqual(width);

    for (const id of ['library-delete', 'library-download', 'library-select-all']) {
      const b = await box(page.getByTestId(id));
      expect(b.x + b.width).toBeLessThanOrEqual(width);
    }

    // 카드 내부가 카드 밖으로 넘치지 않는다
    const overflowing = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="library-grid"] > *')].filter((el) => el.scrollWidth > el.clientWidth).length,
    );
    expect(overflowing).toBe(0);

    // 4건(1페이지)은 pagination 없음. 여러 페이지일 때 pagination도 가로로 viewport 안, 중앙 정렬
    await expect(page.getByTestId('library-pagination')).toHaveCount(0);
    await openWithLibraryCards(page, 19 * 7);
    const pag = await box(page.getByTestId('library-pagination'));
    expect(pag.x).toBeGreaterThanOrEqual(0);
    expect(pag.x + pag.width).toBeLessThanOrEqual(width);
    near(pag.x + pag.width / 2, width / 2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('긴 상품명은 카드 안에서 말줄임되고 checkbox 를 밀어내지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 864 });
  const name = page.getByTestId('library-card-title-9003');
  // 표시 검증 전용 — 렌더된 텍스트만 길게 바꿔 레이아웃을 확인한다(데이터는 바꾸지 않는다)
  await name.evaluate((el) => {
    el.textContent = '[케데헌 한정기획] 마스크팩 5매 8종 (+1매 추가 증정) 아주 긴 상품명 테스트 문자열';
  });
  const truncated = await name.evaluate((el) => el.scrollWidth > el.clientWidth);
  expect(truncated).toBe(true);
  await expect(name).toHaveAttribute('title', '비타민C 세럼');
  const c = await box(card(page, 9003));
  const n = await box(name);
  const cb = await box(page.getByTestId('library-card-select-9003'));
  expect(cb.width).toBe(20);
  expect(n.x + n.width).toBeLessThanOrEqual(c.x + c.width - 13);
});

// ─────────────────────────────────────────────────────────────────
// Pagination — Figma Frame 477(832:6472). GET /library에 page 계약이 없어 FE에서 나눈다:
// 한 페이지 = 결과 카드 19장(PM 12-03) + 추가 생성 카드. 2페이지 이상일 때만 보인다.
//
// 기본 mock은 4건이라 여러 페이지 상황은 이 테스트 안에서만 만든다 — MSW(Service Worker)는
// page.route로 가로챌 수 없어(e2e/n5-confirm.spec.ts 참고) 페이지 스크립트보다 먼저 window.fetch를
// 감싸 GET /library 응답만 N건으로 바꾼다. 실제 mock fixture는 늘리지 않는다.
// ─────────────────────────────────────────────────────────────────

/** jobId 1000부터, savedAt이 1시간씩 과거로 — 최신순 = jobId 오름차순. 짝수 US, 홀수 JP. */
async function openWithLibraryCards(page: import('@playwright/test').Page, count: number) {
  await page.addInitScript((n) => {
    const cards = Array.from({ length: n }, (_, i) => ({
      jobId: 1000 + i,
      productName: `테스트 상품 ${i + 1}`,
      brandName: null,
      targetCountry: i % 2 === 0 ? 'US' : 'JP',
      targetLanguage: i % 2 === 0 ? 'en' : 'ja',
      specType: 'original',
      thumbnailUrl: null,
      savedAt: new Date(Date.UTC(2026, 9, 1) - i * 3_600_000).toISOString(),
    }));
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
      if (new URL(url, window.location.href).pathname === '/library') {
        return Promise.resolve(new Response(JSON.stringify(cards), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return originalFetch(input, init);
    };
  }, count);
  await page.goto('/archive');
  if (count > 0) await expect(card(page, 1000)).toBeVisible();
}

const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => 1000 + from + i);
const pageButtons = (page: import('@playwright/test').Page) =>
  page.getByTestId('library-pagination').locator('[data-testid^="library-page-"]:not([data-testid="library-page-prev"]):not([data-testid="library-page-next"])');
const pageLabels = async (page: import('@playwright/test').Page) =>
  (await pageButtons(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')!.replace('library-page-', ''))));

test('카드 4건(1페이지)이면 pagination을 숨기고, 아래에 빈 자리를 남기지 않는다', async ({ page }) => {
  await expect(page.getByTestId('library-pagination')).toHaveCount(0);
  expect(await cardOrder(page)).toHaveLength(4);
  await expect(page.getByTestId('library-add-card')).toBeVisible();
  // 1080 높이에 내용이 들어가 세로 스크롤이 생기지 않는다(숨긴 pagination 자리 없음)
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(1080);
});

test('0 · 1 · 18 · 19건은 pagination 숨김, 20 · 38건은 2페이지, 39건은 3페이지 — 추가 생성 카드는 매 페이지 첫 칸', async ({ page }) => {
  for (const [count, pages] of [[0, 0], [1, 1], [18, 1], [19, 1], [20, 2], [38, 2], [39, 3]] as const) {
    // 같은 탭에서 다시 연다 — 나중에 추가한 fetch 대체가 바깥에서 먼저 응답한다
    await openWithLibraryCards(page, count);
    await expect(page.getByTestId('library-add-card')).toBeVisible();
    await expect(page.getByTestId('library-grid').locator(':scope > *').first()).toHaveAttribute('data-testid', 'library-add-card');
    expect(await cardOrder(page)).toHaveLength(Math.min(count, 19));
    if (pages <= 1) {
      await expect(page.getByTestId('library-pagination')).toHaveCount(0);
      continue;
    }
    expect(await pageLabels(page)).toEqual(Array.from({ length: pages }, (_, i) => String(i + 1)));
    await page.getByTestId(`library-page-${pages}`).click();
    expect(await cardOrder(page)).toEqual(ids((pages - 1) * 19, count - 1));
    await expect(page.getByTestId('library-grid').locator(':scope > *').first()).toHaveAttribute('data-testid', 'library-add-card');
  }
});

test('페이지 이동 — 번호·이전·다음, 현재 페이지 표시, 처음/끝에서 이전/다음은 Disabled(116:982)', async ({ page }) => {
  await openWithLibraryCards(page, 43); // 19 + 19 + 5 → 3페이지
  const prev = page.getByTestId('library-page-prev');
  const next = page.getByTestId('library-page-next');
  expect(await pageLabels(page)).toEqual(['1', '2', '3']);
  await expect(page.getByTestId('library-page-1')).toHaveAttribute('aria-current', 'page');
  await expect(prev).toBeDisabled();
  await expect(prev).toHaveCSS('background-color', 'rgb(245, 245, 245)');
  await expect(prev).toHaveCSS('color', 'rgb(153, 153, 153)');
  await expect(next).toBeEnabled();
  await expect(next).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(next).toHaveCSS('color', 'rgb(23, 23, 23)');

  await next.click();
  await expect(page.getByTestId('library-page-2')).toHaveAttribute('aria-current', 'page');
  expect(await cardOrder(page)).toEqual(ids(19, 37));
  await page.getByTestId('library-page-3').click();
  expect(await cardOrder(page)).toEqual(ids(38, 42));
  await expect(next).toBeDisabled();
  await prev.click();
  expect(await cardOrder(page)).toEqual(ids(19, 37));
  await page.getByTestId('library-page-1').click();
  expect(await cardOrder(page)).toEqual(ids(0, 18));
});

test('pagination 상태 색 — 현재 #171717 배경 + 흰 glyph, 나머지 white + #171717 glyph, Hover는 #F5F5F5(116:980)', async ({ page }) => {
  await openWithLibraryCards(page, 43);
  const one = page.getByTestId('library-page-1');
  const two = page.getByTestId('library-page-2');
  await expect(one).toHaveCSS('background-color', 'rgb(23, 23, 23)');
  await expect(one.locator('[data-glyph-src="/library/icons/number-1-12.svg"]')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(two).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(two.locator('[data-glyph-src="/library/icons/number-2-12.svg"]')).toHaveCSS('background-color', 'rgb(23, 23, 23)');
  await two.hover();
  await expect(two).toHaveCSS('background-color', 'rgb(245, 245, 245)');
  // opacity로 흐리게 하지 않는다(이전 visual shell의 opacity-40 제거)
  await expect(page.getByTestId('library-pagination')).toHaveCSS('opacity', '1');
});

test('페이지가 많으면 번호 칸 5개 — 1 2 3 … N / 1 … 현재 … N / 1 … N−2 N−1 N', async ({ page }) => {
  await openWithLibraryCards(page, 19 * 7 + 1); // 8페이지
  expect(await pageLabels(page)).toEqual(['1', '2', '3', 'more', '8']);
  await page.getByTestId('library-page-3').click();
  await page.getByTestId('library-page-next').click(); // 4
  expect(await pageLabels(page)).toEqual(['1', 'more', '4', 'more', '8']);
  await expect(page.getByTestId('library-page-4')).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('library-page-8').click();
  expect(await pageLabels(page)).toEqual(['1', 'more', '6', '7', '8']);
  expect(await cardOrder(page)).toEqual([1133]);
});

test('pagination — 1920×1080에서 가로 중앙 · 카드 5줄 아래 · 문서 하단 60과 크기(7페이지 = Frame 477 구성)', async ({ page }) => {
  await openWithLibraryCards(page, 19 * 7);
  expect(await pageLabels(page)).toEqual(['1', '2', '3', 'more', '7']);
  const pag = await box(page.getByTestId('library-pagination'));
  const grid = await box(page.getByTestId('library-grid'));
  expect([pag.x, pag.width, pag.height, grid.height]).toEqual([838, 244, 28, 264 * 5 + 40 * 4]);
  expect(pag.y - (grid.y + grid.height)).toBe(40);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(pag.y + 28 + 60);
  const one = await box(page.getByTestId('library-page-1'));
  const two = await box(page.getByTestId('library-page-2'));
  expect([one.width, one.height]).toEqual([28, 28]);
  expect(two.x - one.x).toBe(36); // 28 + gap 8
  // 12px glyph가 28 버튼 가운데
  const glyph = await box(page.getByTestId('library-page-2').locator('span').first());
  expect([glyph.width, glyph.height]).toEqual([12, 12]);
  expect([glyph.x - two.x, glyph.y - two.y]).toEqual([8, 8]);
});

test('검색·필터를 바꾸면 페이지 수를 다시 계산하고, 사라진 페이지에 있었다면 마지막 페이지로 이동', async ({ page }) => {
  await openWithLibraryCards(page, 43); // US 22건(짝수), JP 21건
  await page.getByTestId('library-page-3').click();
  expect(await cardOrder(page)).toEqual(ids(38, 42));

  // US만 22건 → 2페이지. 3페이지는 없어졌으므로 2페이지(마지막)를 보여준다
  await page.getByTestId('library-country-filter').selectOption('US');
  expect(await pageLabels(page)).toEqual(['1', '2']);
  await expect(page.getByTestId('library-page-2')).toHaveAttribute('aria-current', 'page');
  expect(await cardOrder(page)).toEqual([1038, 1040, 1042]);

  // 검색으로 19건 이하 → 숨김("상품 1" = 상품 1·10~19, 그중 US는 1·11·13·15·17·19)
  await page.getByTestId('library-search').fill('상품 1');
  await expect(page.getByTestId('library-pagination')).toHaveCount(0);
  expect(await cardOrder(page)).toEqual([1000, 1010, 1012, 1014, 1016, 1018]);

  // 0건 → 숨김 + Empty State
  await page.getByTestId('library-search').fill('없는상품');
  await expect(page.getByTestId('library-filtered-empty')).toBeVisible();
  await expect(page.getByTestId('library-pagination')).toHaveCount(0);

  // 조건을 풀면 다시 3페이지
  await page.getByTestId('library-search').fill('');
  await page.getByTestId('library-country-filter').selectOption('');
  expect(await pageLabels(page)).toEqual(['1', '2', '3']);
});

test('pagination이 있어도 전체선택은 검색·필터 결과 전체, 페이지를 옮겨도 선택 유지', async ({ page }) => {
  await openWithLibraryCards(page, 43);
  const count = page.getByTestId('library-selected-count');

  await page.getByTestId('library-card-select-1001').check();
  await page.getByTestId('library-page-2').click();
  await page.getByTestId('library-card-select-1020').check();
  await expect(count).toHaveText('선택된 카드: 2개');
  await page.getByTestId('library-page-1').click();
  await expect(page.getByTestId('library-card-select-1001')).toBeChecked();

  // 전체선택 = 결과 43건 전체(현재 페이지 19건만이 아님)
  await page.getByTestId('library-select-all').check();
  await expect(count).toHaveText('선택된 카드: 43개');
  await page.getByTestId('library-page-3').click();
  for (const id of ids(38, 42)) await expect(page.getByTestId(`library-card-select-${id}`)).toBeChecked();
  await expect(page.getByTestId('library-select-all')).toBeChecked();

  // 필터 결과(JP 21건) 기준 개수·전체선택 상태. 전체해제는 필터 결과에만 적용 — 가려진 US 22건은 선택 유지.
  await page.getByTestId('library-country-filter').selectOption('JP');
  await expect(count).toHaveText('선택된 카드: 21개 · 다른 조건에서 22개 선택됨');
  await expect(page.getByTestId('library-select-all')).toBeChecked();
  await page.getByTestId('library-select-all').uncheck();
  await expect(count).toHaveText('다른 조건에서 22개 선택됨');
  await expect(page.getByTestId('library-download')).toBeDisabled();
  await page.getByTestId('library-country-filter').selectOption('');
  await expect(count).toHaveText('선택된 카드: 22개');
  await expect(page.getByTestId('library-select-all')).not.toBeChecked();
  await page.getByTestId('library-page-1').click();
  await expect(page.getByTestId('library-card-select-1000')).toBeChecked();
  await expect(page.getByTestId('library-card-select-1001')).not.toBeChecked();
});

test('전체선택·전체해제는 현재 검색·필터 결과에만 적용되고, 결과 밖 선택은 유지된다', async ({ page }) => {
  await openWithLibraryCards(page, 17);
  const count = page.getByTestId('library-selected-count');
  const download = page.getByTestId('library-download');
  const selectAll = page.getByTestId('library-select-all');

  // 결과 밖이 될 US 카드 1건(1000)을 먼저 선택
  await page.getByTestId('library-card-select-1000').check();
  await expect(count).toHaveText('선택된 카드: 1개');

  // JP 결과(8건)로 바꾸면 1000은 가려져 개수·다운로드에서 빠진다(선택 자체는 유지)
  await page.getByTestId('library-country-filter').selectOption('JP');
  await expect(count).toHaveText('다른 조건에서 1개 선택됨');
  await expect(download).toBeDisabled();
  await expect(selectAll).not.toBeChecked();

  // JP 전체선택 → 8건만 더해진다
  await selectAll.check();
  await expect(count).toHaveText('선택된 카드: 8개 · 다른 조건에서 1개 선택됨');
  await expect(download).toBeEnabled();

  // 조건을 풀면 가려졌던 1000까지 9건, 전체(17건)가 아니라 전체선택은 꺼져 있다
  await page.getByTestId('library-country-filter').selectOption('');
  await expect(count).toHaveText('선택된 카드: 9개');
  await expect(selectAll).not.toBeChecked();
  await expect(page.getByTestId('library-card-select-1000')).toBeChecked();

  // 검색 결과(상품 1x — 1·10~17, 9건) 안에서 전체해제 → 결과 9건만 해제
  await page.getByTestId('library-search').fill('상품 1');
  await expect(count).toHaveText('선택된 카드: 5개 · 다른 조건에서 4개 선택됨'); // 1000·1009·1011·1013·1015 / 1001·1003·1005·1007
  await selectAll.check();
  await expect(count).toHaveText('선택된 카드: 9개 · 다른 조건에서 4개 선택됨');
  await selectAll.uncheck();
  await expect(count).toHaveText('다른 조건에서 4개 선택됨');
  await expect(download).toBeDisabled();

  // 검색을 지우면 결과 밖이던 JP 1001·1003·1005·1007 4건은 그대로 선택돼 있다
  await page.getByTestId('library-search').fill('');
  await expect(count).toHaveText('선택된 카드: 4개');
  for (const id of [1001, 1003, 1005]) await expect(page.getByTestId(`library-card-select-${id}`)).toBeChecked();
  await expect(page.getByTestId('library-card-select-1000')).not.toBeChecked();
  await expect(page.getByTestId('library-card-select-1007')).toBeChecked();
  await expect(download).toBeEnabled();
});

test('선택 개수 — 현재 결과 선택과 다른 조건의 선택을 나눠 표시하고, 선택이 없으면 0개로 보인다', async ({ page }) => {
  const count = page.getByTestId('library-selected-count');
  const visible = page.getByTestId('library-selected-count-visible');
  const hidden = page.getByTestId('library-selected-count-hidden');
  const download = page.getByTestId('library-download');

  // 4. 선택 없음 → 0개(12/3 최종 시안)
  await expect(count).toHaveText('선택된 카드: 0개');
  await expect(hidden).toHaveCount(0);

  // 1. 현재 결과에서만 선택 → "선택 N개"(#707070, Label/LM_pt_rg_12 = 12 Regular −0.24)
  await page.getByTestId('library-card-select-9001').check();
  await page.getByTestId('library-card-select-9002').check();
  await page.getByTestId('library-card-select-9004').check();
  await expect(count).toHaveText('선택된 카드: 3개');
  await expect(hidden).toHaveCount(0);
  await expect(visible).toHaveCSS('color', 'rgb(112, 112, 112)');
  await expect(visible).toHaveCSS('font-size', '12px');
  await expect(visible).toHaveCSS('font-weight', '300');
  await expect(visible).toHaveCSS('letter-spacing', '-0.48px');

  // 2. 미국(9003·9001) 결과 — 9001 1개 + 다른 조건 2개(9002·9004). 보조 문구도 text/secondary #707070
  //    (흰 배경 4.95:1, #999는 2.85:1로 AA 미달), 같은 Caption 12 Light
  await page.getByTestId('library-country-filter').selectOption('US');
  await expect(count).toHaveText('선택된 카드: 1개 · 다른 조건에서 2개 선택됨');
  await expect(visible).toHaveText('선택된 카드: 1개');
  await expect(hidden).toHaveText('다른 조건에서 2개 선택됨');
  await expect(hidden).toHaveCSS('color', 'rgb(112, 112, 112)');
  await expect(hidden).toHaveCSS('font-size', '12px');
  await expect(hidden).toHaveCSS('font-weight', '300');
  await expect(hidden).toHaveCSS('letter-spacing', '-0.48px');
  await expect(visible).toHaveCSS('font-weight', '300'); // 함께 보일 때도 현재 결과 선택 수는 Light(12/3 최종 시안)
  await expect(download).toBeEnabled();

  // 3. 현재 결과 선택 0 → 보조 문구만, 다운로드는 기존 정책대로 비활성
  await page.getByTestId('library-card-select-9001').uncheck();
  await expect(count).toHaveText('다른 조건에서 2개 선택됨');
  await expect(visible).toHaveCount(0);
  await expect(download).toBeDisabled();

  // 검색까지 겹쳐도 정확 — 결과 0건이면 전부 다른 조건
  await page.getByTestId('library-search').fill('없는 상품');
  await expect(page.getByTestId('library-filtered-empty')).toBeVisible();
  await expect(count).toHaveText('다른 조건에서 2개 선택됨');

  // 조건을 풀면 다시 현재 결과 2개, 보조 문구 사라짐
  await page.getByTestId('library-search').fill('');
  await page.getByTestId('library-country-filter').selectOption('');
  await expect(count).toHaveText('선택된 카드: 2개');
  await expect(hidden).toHaveCount(0);
  await expect(download).toBeEnabled();
});

test('검색·필터 결과 0건이면 전체선택은 Disabled(Checkbox 28:74) — 클릭·키보드로 바뀌지 않고, 결과 밖 선택은 유지된다', async ({ page }) => {
  const selectAll = page.getByTestId('library-select-all');
  const selectAllLabel = page.getByTestId('library-select-all-label');
  const visual = page.locator('[data-testid="library-select-all"] + [data-checkbox-visual]');
  const count = page.getByTestId('library-selected-count');
  const download = page.getByTestId('library-download');

  await page.getByTestId('library-card-select-9002').check();
  await page.getByTestId('library-card-select-9004').check();
  await expect(selectAll).toBeEnabled();
  await expect(selectAllLabel).toHaveCSS('color', 'rgb(23, 23, 23)');

  // 결과 0건 → Disabled: box #F5F5F5 · border #EAEAEA, label #999
  await page.getByTestId('library-search').fill('없는 상품');
  await expect(page.getByTestId('library-filtered-empty')).toBeVisible();
  await expect(selectAll).toBeDisabled();
  await expect(selectAll).not.toBeChecked();
  await expect(visual).toHaveCSS('background-color', 'rgb(245, 245, 245)');
  await expect(visual).toHaveCSS('border-top-color', 'rgb(234, 234, 234)');
  await expect(selectAllLabel).toHaveCSS('color', 'rgb(153, 153, 153)');
  await expect(count).toHaveText('다른 조건에서 2개 선택됨');
  await expect(download).toBeDisabled();

  // 클릭(체크박스·label)과 키보드로 바뀌지 않는다 — disabled라 Tab 순서에서도 빠진다
  await selectAll.click({ force: true });
  await selectAllLabel.click({ force: true });
  await expect(selectAll).not.toBeChecked();
  await page.getByTestId('library-search').focus();
  await page.keyboard.press('Space');
  await expect(selectAll).not.toBeFocused();
  await expect(selectAll).not.toBeChecked();
  await expect(count).toHaveText('다른 조건에서 2개 선택됨');

  // 조건을 풀면 전체선택은 다시 활성, 기존 선택이 그대로 보이고 선택 개수 = 다운로드 대상
  await page.getByTestId('library-search').fill('');
  await expect(selectAll).toBeEnabled();
  await expect(selectAllLabel).toHaveCSS('color', 'rgb(23, 23, 23)');
  await expect(page.getByTestId('library-card-select-9002')).toBeChecked();
  await expect(page.getByTestId('library-card-select-9004')).toBeChecked();
  await expect(page.getByTestId('library-card-select-9001')).not.toBeChecked();
  await expect(count).toHaveText('선택된 카드: 2개');
  await expect(download).toBeEnabled();

  // 결과가 1건 이상이면 기존 전체선택·전체해제 그대로(현재 결과 전체 대상)
  await selectAll.check();
  await expect(count).toHaveText('선택된 카드: 4개');
  await selectAll.uncheck();
  await expect(count).toHaveText('선택된 카드: 0개');
});

test('선택 개수에 다른 조건 문구가 붙어도 우측 action 위치와 필터 높이는 그대로다', async ({ page }) => {
  const actions = async () =>
    Promise.all(['library-select-all', 'library-download', 'library-delete'].map((id) => box(page.getByTestId(id))));
  const before = await actions();
  const searchBefore = await box(page.getByTestId('library-search'));

  await page.getByTestId('library-card-select-9002').check();
  await page.getByTestId('library-card-select-9004').check();
  await page.getByTestId('library-card-select-9001').check();
  await page.getByTestId('library-country-filter').selectOption('US');
  await expect(page.getByTestId('library-selected-count')).toHaveText('선택된 카드: 1개 · 다른 조건에서 2개 선택됨');

  const after = await actions();
  for (let i = 0; i < before.length; i++) {
    near(after[i].x, before[i].x);
    near(after[i].y, before[i].y);
  }
  const searchAfter = await box(page.getByTestId('library-search'));
  expect(searchAfter.width).toBe(searchBefore.width); // 1920에서는 검색 폭도 줄지 않는다
  expect(searchAfter.height).toBe(searchBefore.height);
  const status = await box(page.getByTestId('library-selected-count'));
  expect(status.x + status.width).toBeLessThan(after[0].x); // 전체선택과 겹치지 않는다
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1920);
});

test('10페이지 이상이면 두 자리 번호를 이어 붙여도 pagination이 한 줄로 유지된다', async ({ page }) => {
  await openWithLibraryCards(page, 19 * 12 - 3); // 225건 → 12페이지
  const pag = page.getByTestId('library-pagination');
  expect(await pageLabels(page)).toEqual(['1', '2', '3', 'more', '12']);

  const layout = async () => {
    const nav = await box(pag);
    const buttons = await pag.locator('button, [data-testid="library-page-more"]').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { y: r.y, h: r.height, w: r.width, sw: el.scrollWidth, cw: el.clientWidth };
      }),
    );
    return { nav, buttons };
  };
  const check = async () => {
    const { nav, buttons } = await layout();
    expect(nav.height).toBe(28); // 한 줄
    for (const b of buttons) {
      expect(b.y).toBe(buttons[0].y);
      expect(b.h).toBe(28);
      expect(b.w).toBeGreaterThanOrEqual(28);
      expect(b.sw).toBeLessThanOrEqual(b.cw); // 숫자가 버튼 밖으로 넘치지 않는다
    }
    near(nav.x + nav.width / 2, 1920 / 2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1920);
  };
  await check();
  // 두 자리 번호 버튼은 Glyph 2개(12×2) — 폭 28 안에 들어간다
  const twelve = await box(page.getByTestId('library-page-12'));
  expect(twelve.width).toBe(28);
  await expect(page.getByTestId('library-page-12').locator('[data-glyph-src]')).toHaveCount(2);

  // 가운데(1 … 10 … 12)와 마지막(1 … 10 11 12)
  await page.getByTestId('library-page-12').click();
  expect(await pageLabels(page)).toEqual(['1', 'more', '10', '11', '12']);
  await expect(page.getByTestId('library-page-12')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('library-page-next')).toBeDisabled();
  expect(await cardOrder(page)).toEqual(ids(209, 224));
  await check();
  await page.getByTestId('library-page-10').click();
  await page.getByTestId('library-page-prev').click();
  expect(await pageLabels(page)).toEqual(['1', 'more', '9', 'more', '12']);
  await check();
});

// ─────────────────────────────────────────────────────────────────
// Checkbox/Compact(1063:5156) 실측 — 20×20 frame, 18×18 visual, 1px border, radius 4, check 16×16.
// 평상시에는 outline·shadow가 없고, 포커스 링은 키보드 포커스에서만 켜진다.
// ─────────────────────────────────────────────────────────────────

async function expectCheckboxGeometry(page: import('@playwright/test').Page, testId: string, color: string) {
  const input = page.getByTestId(testId);
  const visual = input.locator('xpath=following-sibling::span[1]');
  const frame = await box(input.locator('xpath=parent::span'));
  const inner = await box(visual);
  expect([frame.width, frame.height]).toEqual([20, 20]);
  expect([inner.width, inner.height]).toEqual([18, 18]);
  expect([inner.x - frame.x, inner.y - frame.y]).toEqual([1, 1]);
  await expect(input).toHaveCSS('opacity', '0');
  await expect(visual).toHaveCSS('border-top-width', '1px');
  await expect(visual).toHaveCSS('border-top-color', color);
  await expect(visual).toHaveCSS('border-top-left-radius', '4px');
  await expect(visual).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(visual).toHaveCSS('outline-style', 'none');
  await expect(visual).toHaveCSS('box-shadow', 'none');
}

async function mouseClick(page: import('@playwright/test').Page, testId: string) {
  const target = await box(page.getByTestId(testId));
  await page.mouse.click(target.x + target.width / 2, target.y + target.height / 2);
}

test('카드·전체선택 checkbox는 같은 Figma 값을 쓴다 — unchecked / checked', async ({ page }) => {
  await expectCheckboxGeometry(page, 'library-card-select-9003', GRAY_BORDER);
  await expectCheckboxGeometry(page, 'library-select-all', GRAY_BORDER);
  await expect(card(page, 9003)).toHaveCSS('border-top-width', '1px');

  await mouseClick(page, 'library-card-select-9003');
  await expectCheckboxGeometry(page, 'library-card-select-9003', ORANGE_BORDER);
  await expect(card(page, 9003)).toHaveCSS('border-top-width', '1px');
  await expect(card(page, 9003)).toHaveCSS('border-top-color', ORANGE_BORDER);
  await expect(card(page, 9003)).toHaveCSS('outline-style', 'none');
  await expect(card(page, 9003)).toHaveCSS('box-shadow', 'none');

  const glyph = await box(page.getByTestId('library-card-select-9003').locator('xpath=following-sibling::span[1]').getByTestId('checkbox-check-glyph'));
  expect([glyph.width, glyph.height]).toEqual([16, 16]);

  await mouseClick(page, 'library-select-all');
  await expectCheckboxGeometry(page, 'library-select-all', ORANGE_BORDER);
});

test('마우스로 고른 뒤 modifier 키를 눌러도 포커스 링이 켜지지 않는다 — checkbox·label 클릭 모두', async ({ page }) => {
  await mouseClick(page, 'library-card-select-9003');
  await page.keyboard.press('Shift');
  await page.keyboard.press('Meta');
  await expectCheckboxGeometry(page, 'library-card-select-9003', ORANGE_BORDER);

  await mouseClick(page, 'library-select-all-label');
  await expect(page.getByTestId('library-select-all')).toBeChecked();
  await page.keyboard.press('Shift');
  await expectCheckboxGeometry(page, 'library-select-all', ORANGE_BORDER);
});

test('키보드 포커스에서는 링이 보이고 Space로 토글되며, visual 크기는 그대로다', async ({ page }) => {
  const input = page.getByTestId('library-card-select-9003');
  const visual = input.locator('xpath=following-sibling::span[1]');
  await input.focus();
  await expect(visual).toHaveCSS('outline-style', 'solid');

  await page.keyboard.press('Space');
  await expect(input).toBeChecked();
  await expect(input).toBeFocused();
  await expect(visual).toHaveCSS('outline-style', 'solid');
  const inner = await box(visual);
  expect([inner.width, inner.height]).toEqual([18, 18]);

  await page.keyboard.press('Space');
  await expect(input).not.toBeChecked();
  await page.keyboard.press('Tab');
  await expect(visual).toHaveCSS('outline-style', 'none');
});

test('마우스 선택 흐름 — 선택·해제·다중 선택·전체선택·전체해제와 선택 수', async ({ page }) => {
  const count = page.getByTestId('library-selected-count');

  await mouseClick(page, 'library-card-select-9001');
  await expect(page.getByTestId('library-card-select-9001')).toBeChecked();
  await expect(count).toContainText('1');

  await mouseClick(page, 'library-card-select-9003');
  await expect(count).toContainText('2');
  await expect(card(page, 9001)).toHaveCSS('border-top-color', ORANGE_BORDER);
  await expect(card(page, 9003)).toHaveCSS('border-top-color', ORANGE_BORDER);

  await mouseClick(page, 'library-card-select-9001');
  await expect(page.getByTestId('library-card-select-9001')).not.toBeChecked();
  await expect(count).toContainText('1');
  await expect(card(page, 9001)).toHaveCSS('border-top-color', GRAY_BORDER);

  await mouseClick(page, 'library-select-all');
  await expect(count).toContainText('4');
  for (const id of [9001, 9002, 9003, 9004]) await expect(page.getByTestId(`library-card-select-${id}`)).toBeChecked();

  await mouseClick(page, 'library-select-all');
  await expect(page.getByTestId('library-select-all')).not.toBeChecked();
  for (const id of [9001, 9002, 9003, 9004]) await expect(page.getByTestId(`library-card-select-${id}`)).not.toBeChecked();
});

// ─────────────────────────────────────────────────────────────────
// 선택 visual — Checkbox/Compact Checked(1063:5146) + 선택된 카드 stroke(1056:9759)
// ─────────────────────────────────────────────────────────────────

const ORANGE = 'rgb(255, 106, 56)';
const GRAY = 'rgb(234, 234, 234)';
const checkboxVisual = (page: import('@playwright/test').Page, testId: string) =>
  page.getByTestId(testId).locator('xpath=following-sibling::span[1]');

test('카드 선택 시 checkbox와 카드 border가 #FF6A38, check glyph 표시 — 해제하면 #EAEAEA로 복귀', async ({ page }) => {
  const visual = checkboxVisual(page, 'library-card-select-9003');
  await expect(visual).toHaveCSS('border-top-color', GRAY);
  await expect(card(page, 9003)).toHaveCSS('border-top-color', GRAY);
  await expect(visual.getByTestId('checkbox-check-glyph')).toHaveCount(0);

  await page.getByTestId('library-card-select-9003').check();
  await expect(visual).toHaveCSS('border-top-color', ORANGE);
  await expect(visual.getByTestId('checkbox-check-glyph')).toBeVisible();
  const glyph = await box(visual.getByTestId('checkbox-check-glyph'));
  expect([glyph.width, glyph.height]).toEqual([16, 16]);
  await expect(card(page, 9003)).toHaveCSS('border-top-color', ORANGE);
  await expect(card(page, 9002)).toHaveCSS('border-top-color', GRAY);

  await page.getByTestId('library-card-select-9003').uncheck();
  await expect(visual).toHaveCSS('border-top-color', GRAY);
  await expect(card(page, 9003)).toHaveCSS('border-top-color', GRAY);
});

test('전체선택 시 전체선택 checkbox와 대상 카드 전부 #FF6A38', async ({ page }) => {
  await page.getByTestId('library-select-all').check();
  await expect(checkboxVisual(page, 'library-select-all')).toHaveCSS('border-top-color', ORANGE);
  await expect(checkboxVisual(page, 'library-select-all').getByTestId('checkbox-check-glyph')).toBeVisible();
  for (const id of [9001, 9002, 9003, 9004]) {
    await expect(card(page, id)).toHaveCSS('border-top-color', ORANGE);
  }
});

// ─────────────────────────────────────────────────────────────────
// 다운로드 모달 — Figma 1056:9744 / Modal 1069:11251. 작업 하나: GET /deliverables 활성 구성요소만 고르고
// POST /export → GET 다운로드 링크(F-LST-06). 여러 작업 묶음은 계약이 없어 받지 않는다. HTML · PSD 정책 비활성.
// ─────────────────────────────────────────────────────────────────

test('다운로드 모달 — 열기, dim, 크기, 문구, 산출물 4행과 초기 선택, 토글, 취소/Escape 닫기, 선택 유지', async ({ page }) => {
  const download = page.getByTestId('library-download');
  await expect(download).toBeDisabled();
  await page.getByTestId('library-card-select-9003').check();
  await expect(download).toBeEnabled();

  await download.click();
  const modal = page.getByRole('dialog', { name: '해당 작업을 다운로드할까요?' });
  await expect(modal).toBeVisible();
  await expect(page.getByTestId('library-download-dim')).toHaveCSS('background-color', 'rgba(23, 23, 23, 0.4)');
  const m = await box(modal);
  expect([m.width, m.height]).toEqual([420, 505]);
  await expect(modal.getByText('선택된 산출물을 다운로드합니다.')).toBeVisible();

  const rows = [
    ['images', 'images/', true],
    // HTML — 서버 내보내기 미지원(OpenAPI export 1.0.0)이라 N6 와 같이 비활성 · 처음 선택 없음(PM 12-01)
    ['html', 'HTML', false],
    ['csv', 'content.csv', true], // 기본 선택(PM 12-03)
    ['psd', 'PSD', false],
  ] as const;
  // PSD · HTML 은 N6와 같이 비활성 — 선택할 수 없다
  await expect(page.getByTestId('library-download-output-psd')).toBeDisabled();
  await expect(page.getByTestId('library-download-output-html')).toBeDisabled();
  await page.getByTestId('library-download-output-psd').click({ force: true });
  await expect(page.getByTestId('library-download-output-psd')).not.toBeChecked();
  await page.getByTestId('library-download-row-psd').getByText('PSD', { exact: true }).click({ force: true });
  await expect(page.getByTestId('library-download-output-psd')).not.toBeChecked();
  await expect(page.getByTestId('library-download-row-psd').getByText('PSD', { exact: true })).toHaveCSS('color', 'rgb(153, 153, 153)');
  for (const [key, name, initiallyChecked] of rows) {
    await expect(page.getByTestId(`library-download-row-${key}`)).toContainText(name);
    const input = page.getByTestId(`library-download-output-${key}`);
    if (initiallyChecked) await expect(input).toBeChecked();
    else await expect(input).not.toBeChecked();
    // 개별 다운로드 — 서버가 활성이라 한 images · csv 만(HTML · PSD 정책 비활성)
    if (key === 'images' || key === 'csv') await expect(page.getByTestId(`library-download-single-${key}`)).toBeEnabled();
    else {
      await expect(page.getByTestId(`library-download-single-${key}`)).toHaveCount(0);
      await expect(page.getByTestId(`library-download-coming-soon-${key}`)).toHaveText('준비 중');
    }
  }
  await expect(page.getByTestId('library-download-confirm')).toBeEnabled();

  // 산출물 체크는 FE local state로 토글된다
  await page.getByTestId('library-download-output-csv').uncheck();
  await page.getByTestId('library-download-output-csv').check();
  await expect(page.getByTestId('library-download-output-csv')).toBeChecked();
  await expect(checkboxVisual(page, 'library-download-output-csv')).toHaveCSS('border-top-color', ORANGE);
  await page.getByTestId('library-download-output-images').uncheck();
  await expect(page.getByTestId('library-download-output-images')).not.toBeChecked();

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1920);

  // 취소 → 닫힘, 카드 선택 유지
  await page.getByTestId('library-download-cancel').click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByTestId('library-card-select-9003')).toBeChecked();
  await expect(card(page, 9003)).toHaveCSS('border-top-color', ORANGE);

  // Escape → 닫힘
  await download.click();
  await expect(modal).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(page.getByTestId('library-card-select-9003')).toBeChecked();
});

test('다운로드 모달 — 1920은 Figma 위치(750, 287), 1600에서도 중앙이고 viewport 안', async ({ page }) => {
  await page.getByTestId('library-card-select-9003').check();
  await page.getByTestId('library-download').click();
  const m1920 = await box(page.getByTestId('library-download-modal'));
  near(m1920.x, 750);
  near(m1920.y, 287);

  await page.setViewportSize({ width: 1600, height: 900 });
  const m = await box(page.getByTestId('library-download-modal'));
  near(m.x + m.width / 2, 800);
  near(m.y + m.height / 2, 450);
  expect(m.y).toBeGreaterThanOrEqual(0);
  expect(m.y + m.height).toBeLessThanOrEqual(900);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1600);
});

test('다운로드 모달 접근성 — dialog 의미, 이름·설명, 열릴 때 포커스, Tab/Shift+Tab trap, 닫힌 뒤 포커스 복귀', async ({ page }) => {
  await page.getByTestId('library-card-select-9003').check();
  const download = page.getByTestId('library-download');
  await download.click();

  const dialog = page.getByRole('dialog', { name: '해당 작업을 다운로드할까요?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(dialog).toHaveAccessibleDescription('선택된 산출물을 다운로드합니다.');

  const focusInsideDialog = () =>
    page.evaluate(() => {
      const d = document.querySelector('[role="dialog"]');
      return !!d && d.contains(document.activeElement);
    });
  expect(await focusInsideDialog()).toBe(true);

  // 활성 control(체크 4개 + 취소)을 넘어서 여러 번 Tab/Shift+Tab 해도 배경으로 빠지지 않는다
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press('Tab');
    expect(await focusInsideDialog()).toBe(true);
  }
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press('Shift+Tab');
    expect(await focusInsideDialog()).toBe(true);
  }

  // Escape → 닫힘 → 상단 다운로드로 포커스 복귀
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(download).toBeFocused();

  // 취소 → 닫힘 → 상단 다운로드로 포커스 복귀
  await download.click();
  await expect(dialog).toBeVisible();
  await page.getByTestId('library-download-cancel').click();
  await expect(dialog).toHaveCount(0);
  await expect(download).toBeFocused();
});

test('다운로드 모달 키보드 — 브라우저 기본 Tab과 무관하게 같은 순서로 순환(PSD·HTML 등 비활성 제외), 배경 inert, 반복 열기/닫기', async ({ page }) => {
  await page.getByTestId('library-card-select-9003').check();
  const download = page.getByTestId('library-download');
  const dialog = page.getByRole('dialog', { name: '해당 작업을 다운로드할까요?' });
  const active = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName);
  // 활성 control = 서버가 활성이라 한 images/·content.csv 의 체크 · 개별 다운로드 + 취소 · 다운로드. PSD·HTML 은 disabled라 빠진다.
  const order = [
    'library-download-output-images',
    'library-download-single-images',
    'library-download-output-csv',
    'library-download-single-csv',
    'library-download-cancel',
    'library-download-confirm',
  ];

  for (let round = 0; round < 3; round += 1) {
    await download.click();
    await expect(dialog).toBeVisible();
    // 산출물 상태(GET /deliverables)를 받은 뒤의 순서다
    await expect(page.getByTestId('library-download-confirm')).toBeEnabled();

    // 배경은 inert — 검색·필터·카드·전체선택이 inert 영역 안, 모달은 밖
    for (const id of ['library-search', 'library-country-filter', 'library-select-all', 'library-card-select-9003', 'library-download']) {
      expect(await page.getByTestId(id).evaluate((el) => !!el.closest('[inert]'))).toBe(true);
    }
    expect(await page.getByTestId('library-download-modal').evaluate((el) => !!el.closest('[inert]'))).toBe(false);

    // Tab: 첫 control부터 끝까지, 마지막에서 처음으로
    const forward: (string | undefined)[] = [];
    for (let i = 0; i < order.length * 2; i += 1) {
      await page.keyboard.press('Tab');
      forward.push(await active());
    }
    expect(forward).toEqual([...order, ...order]);

    // Shift+Tab: 처음(images/)에서 마지막(다운로드)으로, 역순
    await page.getByTestId(order[0]).focus();
    const backward: (string | undefined)[] = [];
    for (let i = 0; i < order.length; i += 1) {
      await page.keyboard.press('Shift+Tab');
      backward.push(await active());
    }
    expect(backward).toEqual([...order].reverse());
    expect(backward).not.toContain('library-download-output-psd');

    // 닫기: 홀수 회차는 Escape, 짝수 회차는 취소 — 어느 쪽이든 다운로드 버튼으로 복귀, inert 해제
    if (round % 2 === 0) await page.keyboard.press('Escape');
    else await page.getByTestId('library-download-cancel').click();
    await expect(dialog).toHaveCount(0);
    await expect(download).toBeFocused();
    expect(await page.locator('[inert]').count()).toBe(0);
  }

  // 닫힌 뒤 배경 키보드 조작 복구 — 검색에 입력하고, 카드 checkbox를 Space로 토글
  await page.getByTestId('library-search').focus();
  await page.keyboard.type('토너');
  await expect(page.getByTestId('library-search')).toHaveValue('토너');
  await page.getByTestId('library-card-select-9004').focus();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('library-card-select-9004')).toBeChecked();
  // 선택 상태·선택 개수는 모달 열기/닫기 전후로 그대로(9003은 결과 밖으로 가려졌을 뿐 유지)
  await expect(page.getByTestId('library-selected-count')).toHaveText('선택된 카드: 1개 · 다른 조건에서 1개 선택됨');
});

test('다운로드 모달 — 연 버튼이 닫힐 때 비활성이면 화면 제목으로 포커스가 간다', async ({ page }) => {
  await page.getByTestId('library-card-select-9003').check();
  const download = page.getByTestId('library-download');
  await download.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  // 정상 UI로는 모달이 열린 동안 선택을 바꿀 수 없어(배경 inert) DOM에서 직접 비활성으로 만든다
  await download.evaluate((el) => el.setAttribute('disabled', ''));
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '보관함' })).toBeFocused();
});

test('다운로드 모달 — 열린 동안 배경 스크롤 잠금, 닫으면 원래 overflow 복구, dim 클릭으로는 닫히지 않음', async ({ page }) => {
  // 1600×700은 내용(카드 2줄 + 아래 여백)이 viewport보다 길어 실제로 세로 스크롤이 생긴다
  // (4건은 pagination이 없어 1600×900에서는 스크롤이 생기지 않는다)
  await page.setViewportSize({ width: 1600, height: 700 });
  await page.getByTestId('library-card-select-9003').check();
  const before = await page.evaluate(() => document.body.style.overflow);

  await page.getByTestId('library-download').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
  const scrollBefore = await page.evaluate(() => window.scrollY);
  await page.mouse.move(100, 800);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);

  // dim(모달 바깥) 클릭 — Figma에 닫기 동작이 없어 그대로 열려 있다
  await page.mouse.click(40, 450);
  await expect(page.getByRole('dialog')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => document.body.style.overflow)).toBe(before);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore);
});

/** GET /library 응답을 바꿔 연다 — page.route 는 Service Worker 응답을 가로채지 못해 window.fetch 를 감싼다 */
async function reloadWithLibrary(page: import('@playwright/test').Page, href: string, reply: { status: number; body: unknown; delayMs?: number }) {
  await page.addInitScript((r) => {
    const original = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url, location.href).pathname === '/library') {
        if (r.delayMs) await new Promise((done) => setTimeout(done, r.delayMs));
        return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
      }
      return original(input, init);
    };
  }, reply);
  await page.goto(href);
}

// ── 브랜드 보관함(/archive?brandId=) — F-ACC-02 현재 브랜드 맥락. GET /library?brandId=(서버 8cf2529)로 그 브랜드 카드만 받는다.
// Mock: 9001~9003 = 브랜드 101, 9004 = 브랜드 102.
test.describe('브랜드 보관함', () => {
  test('그 브랜드 카드만 보이고 모든 요청에 brandId 를 싣는다 · 새로고침 유지 · 선택하면 다운로드 활성', async ({ page }) => {
    const searches: string[] = [];
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (url.pathname === '/library') searches.push(url.search);
    });
    await page.goto('/archive?brandId=101');
    await expect(page.getByTestId('app-header-title')).toHaveText('픽슬레이트 / 보관함');
    for (const id of [9001, 9002, 9003]) await expect(card(page, id)).toBeVisible();
    await expect(card(page, 9004)).toHaveCount(0);
    await expect(page.getByTestId('library-add-card-link')).toHaveAttribute('href', '/jobs/new?brandId=101');
    await page.getByTestId('library-card-select-9003').check();
    await expect(page.getByTestId('library-download')).toBeEnabled();
    await page.reload();
    await expect(card(page, 9001)).toBeVisible();
    expect(searches.length).toBeGreaterThan(0);
    expect(new Set(searches)).toEqual(new Set(['?brandId=101']));
  });

  test('저장 작업이 없는 브랜드 — 추가 생성 카드만', async ({ page }) => {
    await reloadWithLibrary(page, '/archive?brandId=101', { status: 200, body: [] });
    await expect(page.getByTestId('library-add-card-link')).toBeVisible();
    await expect(page.locator('[data-testid^="library-card-"]:not([data-testid^="library-card-select"])')).toHaveCount(0);
  });

  test('서버 404(brand_not_found) — 브랜드를 찾을 수 없습니다', async ({ page }) => {
    await reloadWithLibrary(page, '/archive?brandId=101', { status: 404, body: { error: { code: 'NOT_FOUND', message: 'brand not found', retryable: false, details: { reason: 'brand_not_found' } } } });
    await expect(page.getByTestId('library-brand-scope-unavailable')).toContainText('브랜드를 찾을 수 없습니다.');
    await expect(page.getByTestId('library-add-card')).toHaveCount(0);
  });

  test('다른 브랜드 카드가 섞인 응답(조건을 모르는 서버)은 카드로 보이지 않고 실패로 안내한다', async ({ page }) => {
    await reloadWithLibrary(page, '/archive?brandId=101', { status: 200, body: [{ jobId: 9001, brandId: 101 }, { jobId: 9004, brandId: 102 }] });
    await expect(page.getByText('보관함을 불러오지 못했습니다.')).toBeVisible();
    await expect(card(page, 9001)).toHaveCount(0);
    await expect(page.getByTestId('library-select-all')).toBeDisabled();
  });

  test('조회 실패(500)와 조회 중을 빈 목록과 구분한다', async ({ page }) => {
    await reloadWithLibrary(page, '/archive?brandId=101', { status: 500, body: { error: { code: 'INTERNAL', message: 'x', retryable: true } }, delayMs: 1_500 });
    await expect(page.getByTestId('library-loading')).toBeVisible();
    await expect(page.getByText('보관함을 불러오지 못했습니다.')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('library-add-card')).toHaveCount(0);
  });

  test('브랜드 사이를 앱 안에서 옮기면 각 브랜드 카드만 보이고 이전 선택 · 검색을 이어받지 않는다', async ({ page }) => {
    await page.goto('/archive?brandId=101&mockScenario=m2-multi-brand');
    await expect(card(page, 9001)).toBeVisible();
    await page.getByTestId('library-card-select-9001').check();
    await page.getByTestId('library-search').fill('세럼');
    await pushRoute(page, '/archive?brandId=102&mockScenario=m2-multi-brand');
    await expect(card(page, 9004)).toBeVisible();
    await expect(card(page, 9001)).toHaveCount(0);
    await expect(page.getByTestId('library-search')).toHaveValue('');
    await expect(page.getByTestId('library-download')).toBeDisabled();
    await pushRoute(page, '/archive');
    for (const id of [9001, 9004]) await expect(card(page, id)).toBeVisible();
    await expect(page.getByTestId('library-card-select-9001')).not.toBeChecked();
  });

  test('내 브랜드 목록에 없는 brandId — 「브랜드를 찾을 수 없습니다」, 새 작업 카드·카드 목록 없음', async ({ page }) => {
    await page.goto('/archive?brandId=999999');
    await expect(page.getByTestId('library-brand-scope-unavailable')).toContainText('브랜드를 찾을 수 없습니다.');
    await expect(page.getByTestId('app-header-title')).toHaveText('보관함');
    await expect(page.getByTestId('library-add-card')).toHaveCount(0);
    await expect(page.locator('[data-testid^="library-card-"]:not([data-testid^="library-card-select"])')).toHaveCount(0);
  });

  test('탭마다 브랜드 맥락이 독립 — 한 탭의 브랜드 보관함이 다른 탭의 전체 보관함을 바꾸지 않는다', async ({ page, context }) => {
    const other = await context.newPage();
    await other.goto('/archive?brandId=101');
    await expect(other.getByTestId('app-header-title')).toHaveText('픽슬레이트 / 보관함');
    await page.reload();
    await expect(page.getByTestId('app-header-title')).toHaveText('보관함');
    await expect(card(page, 9001)).toBeVisible();
    await other.close();
  });
});

test('브랜드 보관함 [브랜드 정보] → 그 브랜드의 M2 · 전체 보관함에는 없다', async ({ page }) => {
  await expect(page.getByTestId('library-brand-info')).toHaveCount(0);
  await page.goto('/archive?brandId=101');
  // 03_화면정의서 M1 [브랜드 정보] — 브랜드 이름 오른쪽, 12/3 최종 시안: 테두리 없는 회색 글자 + 화살표(h24) · 그 브랜드의 M2 링크
  await expect(page.getByTestId('library-grid')).toHaveAttribute('data-scope', 'brand');
  const info = page.getByTestId('library-brand-info');
  await expect(info).toHaveText('브랜드 정보');
  await expect(info).toHaveAttribute('href', '/brand?brandId=101');
  const titleBox = (await page.getByTestId('app-header-title').boundingBox())!;
  const infoBox = (await info.boundingBox())!;
  expect(Math.round(infoBox.x - (titleBox.x + titleBox.width))).toBe(25);
  expect(infoBox.height).toBe(24);
  await expect(info).toHaveCSS('border-top-width', '0px');
  await expect(info).toHaveCSS('color', 'rgb(112, 112, 112)');
  await info.click();
  await expect(page).toHaveURL(/\/brand\?brandId=101$/);
  await expect(page.getByTestId('m2-name-ko')).toHaveValue('픽슬레이트');
});

// ─────────────────────────────────────────────────────────────────
// 다운로드 동작(F-LST-06) — Mock. 실서버 쓰기(POST /export)는 하지 않았다.
// ─────────────────────────────────────────────────────────────────

type Req = { method: string; path: string; body: unknown };
function recordJobRequests(page: import('@playwright/test').Page) {
  const list: Req[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (/^\/jobs\/\d+\/(export|exports|deliverables)/.test(path)) list.push({ method: r.method(), path, body: r.postDataJSON() });
  });
  return list;
}

test('다운로드 — 작업 하나: 고른 산출물 POST /export → GET 링크 → 브라우저 다운로드 · 첫 다운로드 POST 없음 · 행별 개별 다운로드', async ({ page }) => {
  const requests = recordJobRequests(page);
  await page.getByTestId('library-card-select-9003').check();
  await page.getByTestId('library-download').click();
  await expect(page.getByTestId('library-download-confirm')).toBeEnabled();

  // 기본 선택 그대로 — images · csv 만 보내고 HTML · PSD · manifest 는 보내지 않는다
  const bulk = page.waitForEvent('download');
  await page.getByTestId('library-download-confirm').click();
  expect((await bulk).suggestedFilename()).toBe('export.zip');
  const exportsAfterBulk = requests.filter((r) => r.method === 'POST' && r.path === '/jobs/9003/export');
  expect(exportsAfterBulk).toHaveLength(1);
  expect(exportsAfterBulk[0].body).toEqual({ components: ['images', 'csv'] });
  expect(requests.some((r) => r.method === 'GET' && /^\/jobs\/9003\/exports\/\d+\/download$/.test(r.path))).toBe(true);
  // 저장된 작업의 재다운로드 — 완료 기록 POST 를 쓰지 않는다(최초 저장 시각 불변)
  expect(requests.filter((r) => r.method === 'POST' && r.path.includes('/download'))).toEqual([]);
  await expect(page.getByTestId('library-download-error')).toHaveCount(0);

  // 행별 개별 다운로드 — 그 산출물 하나
  const row = page.waitForEvent('download');
  await page.getByTestId('library-download-single-csv').click();
  expect((await row).suggestedFilename()).toBe('export.csv');
  const exports = requests.filter((r) => r.method === 'POST' && r.path === '/jobs/9003/export');
  expect(exports.at(-1)!.body).toEqual({ components: ['csv'] });
  // 다른 작업 · 다른 브랜드 카드의 요청이 섞이지 않는다
  expect(requests.every((r) => r.path.startsWith('/jobs/9003/'))).toBe(true);
});

test('다운로드 — 생성 실패는 성공처럼 보이지 않고 다시 누르면 처음부터 다시 · 여러 작업은 받지 않는다', async ({ page }) => {
  const requests = recordJobRequests(page);
  await page.getByTestId('library-card-select-9003').check();
  await page.getByTestId('library-download').click();
  await expect(page.getByTestId('library-download-confirm')).toBeEnabled();
  await page.evaluate(() => {
    (globalThis as Record<string, unknown>).__pixlateMockExportFailOnce = true;
  });
  await page.getByTestId('library-download-confirm').click();
  await expect(page.getByTestId('library-download-error')).toHaveText('파일을 만들지 못했습니다. 다시 시도해 주세요.');
  // 생성이 실패하면 링크를 받으러 가지 않는다
  expect(requests.filter((r) => r.method === 'GET' && r.path.includes('/exports/'))).toEqual([]);
  const retry = page.waitForEvent('download');
  await page.getByTestId('library-download-confirm').click();
  await retry;
  await expect(page.getByTestId('library-download-error')).toHaveCount(0);
  await page.getByTestId('library-download-cancel').click();

  // 두 작업 — 묶음 계약이 없어 받지 않는다(요청 없음)
  const before = requests.length;
  await page.getByTestId('library-card-select-9001').check();
  await page.getByTestId('library-download').click();
  await expect(page.getByTestId('library-download-multiple-notice')).toHaveText('여러 작업을 한 번에 내려받는 기능은 준비 중입니다. 작업을 하나만 선택해 주세요.');
  await expect(page.getByTestId('library-download-confirm')).toBeDisabled();
  for (const key of ['images', 'csv']) await expect(page.getByTestId(`library-download-single-${key}`)).toBeDisabled();
  for (const key of ['html', 'psd']) await expect(page.getByTestId(`library-download-single-${key}`)).toHaveCount(0);
  expect(requests.length).toBe(before);
});

// ─────────────────────────────────────────────────────────────────
// 결과물 카드 삭제(F-LST-04 · Figma 2085:41396) — 서버 계약 · 구현이 없어 실서버는 비활성. 켠 흐름은 Mock 검증 스위치로만 본다.
// ─────────────────────────────────────────────────────────────────

test('삭제 — 기본(실서버와 같음)은 선택해도 비활성', async ({ page }) => {
  await page.getByTestId('library-card-select-9003').check();
  await expect(page.getByTestId('library-download')).toBeEnabled();
  await expect(page.getByTestId('library-delete')).toBeDisabled();
});

test('삭제(Mock 스위치) — 확인창 · 취소는 선택 유지 · 카드별 요청 · 성공만 목록에서 빠지고 실패는 선택된 채 다시 시도', async ({ page }) => {
  await page.evaluate(() => window.sessionStorage.setItem('pixlate:test:library-delete', 'enabled'));
  await page.reload();
  await expect(card(page, 9001)).toBeVisible();
  const deletes: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'DELETE') deletes.push(new URL(r.url()).pathname);
  });
  const del = page.getByTestId('library-delete');
  await expect(del).toBeDisabled();
  await page.getByTestId('library-card-select-9001').check();
  await page.getByTestId('library-card-select-9003').check();
  await expect(del).toBeEnabled();

  await del.click();
  const modal = page.getByRole('alertdialog', { name: '선택한 카드 2개를 삭제할까요?' });
  await expect(modal).toBeVisible();
  const m = await box(modal);
  expect([m.width, m.height]).toEqual([360, 193]);
  await expect(modal.locator('#library-delete-description p')).toHaveText(['결과물(이미지 · content.csv)이 함께 지워지며', '되살릴 수 없습니다.']);
  const lines = await modal.locator('#library-delete-description p').evaluateAll((els) => els.map((el) => [el.getBoundingClientRect().height, el.scrollWidth - el.clientWidth]));
  expect(lines).toEqual([[17, 0], [17, 0]]);
  await page.getByTestId('library-delete-cancel').click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByTestId('library-card-select-9001')).toBeChecked();
  expect(deletes).toEqual([]);

  // 9001 만 서버 실패
  await page.evaluate(() => {
    (globalThis as Record<string, unknown>).__pixlateMockLibraryDeleteFailIds = [9001];
  });
  await del.click();
  await page.getByTestId('library-delete-confirm').click();
  await expect(page.getByTestId('library-delete-error')).toHaveText('1개를 삭제하지 못했습니다. 다시 시도해 주세요.');
  await expect(card(page, 9003)).toHaveCount(0);
  await expect(card(page, 9001)).toBeVisible();
  await expect(page.getByTestId('library-card-select-9001')).toBeChecked();
  await expect(page.getByRole('alertdialog', { name: '선택한 카드 1개를 삭제할까요?' })).toBeVisible();

  await page.evaluate(() => {
    (globalThis as Record<string, unknown>).__pixlateMockLibraryDeleteFailIds = [];
  });
  await page.getByTestId('library-delete-confirm').click();
  await expect(page.getByTestId('library-delete-modal')).toHaveCount(0);
  await expect(card(page, 9001)).toHaveCount(0);
  await expect(del).toBeDisabled();
  // 카드 삭제 경로만 — 작업 취소(DELETE /jobs/{id})를 쓰지 않는다
  expect([...deletes].sort()).toEqual(['/library/9001', '/library/9001', '/library/9003']);
});

test('브랜드 보관함으로 앱 안에서 옮기면 캐시에 남은 전체 목록이 선택 · 전체선택 · 다운로드 · 삭제 대상으로 섞이지 않는다', async ({ page }) => {
  await page.getByTestId('library-card-select-9004').check();
  await expect(page.getByTestId('library-download')).toBeEnabled();
  // 새로고침 없이(같은 query cache) 브랜드 보관함으로 — Next 개발 라우터로 이동한다
  await page.evaluate(() => (window as unknown as { next: { router: { push: (href: string) => void } } }).next.router.push('/archive?brandId=101'));
  await expect(page.getByTestId('library-grid')).toHaveAttribute('data-scope', 'brand');
  await expect(page.getByTestId('library-download')).toBeDisabled();
  await expect(page.getByTestId('library-delete')).toBeDisabled();
  await expect(card(page, 9004)).toHaveCount(0);
  await expect(page.getByTestId('library-selected-count-visible')).toHaveText('선택된 카드: 0개');
  await page.getByTestId('library-select-all').check();
  await expect(page.getByTestId('library-selected-count-visible')).toHaveText('선택된 카드: 3개');
});

// ─────────────────────────────────────────────────────────────────
// 비동기 격리 — 진행 중 요청의 결과가 닫힌 창 · 바뀐 브랜드 맥락에 쓰이지 않는다. 창 하나에서 export 는 한 번에 하나다.
// 요청을 늦추려고 window.fetch 를 감싼다(page.route 는 Service Worker 응답을 가로채지 못한다).
// ─────────────────────────────────────────────────────────────────

async function slowExport(page: import('@playwright/test').Page, ms: number) {
  await page.evaluate((delay) => {
    const original = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if ((init?.method ?? 'GET').toUpperCase() === 'POST' && /\/jobs\/\d+\/export$/.test(new URL(url, location.href).pathname)) {
        await new Promise((r) => setTimeout(r, delay));
      }
      return original(input, init);
    };
  }, ms);
}
const pushRoute = (page: import('@playwright/test').Page, href: string) =>
  page.evaluate((h) => (window as unknown as { next: { router: { push: (href: string) => void } } }).next.router.push(h), href);

test('비동기 격리 — 요청 중 창을 닫거나 브랜드 맥락이 바뀌면 이전 요청으로 내려받지 않고 창도 남지 않는다', async ({ page }) => {
  let downloads = 0;
  page.on('download', () => {
    downloads += 1;
  });
  await slowExport(page, 1_500);
  await page.getByTestId('library-card-select-9003').check();

  // 1) 요청 중 창 닫기(Escape)
  await page.getByTestId('library-download').click();
  await expect(page.getByTestId('library-download-confirm')).toBeEnabled();
  await page.getByTestId('library-download-confirm').click();
  await expect(page.getByTestId('library-download-confirm')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('library-download-modal')).toHaveCount(0);
  await page.waitForTimeout(2_500);
  expect(downloads).toBe(0);

  // 2) 요청 중 브랜드 맥락 변경(같은 화면이 남는 앱 안 이동)
  await page.getByTestId('library-download').click();
  await expect(page.getByTestId('library-download-single-csv')).toBeEnabled();
  await page.getByTestId('library-download-single-csv').click();
  await pushRoute(page, '/archive?brandId=101');
  await expect(page.getByTestId('library-grid')).toHaveAttribute('data-scope', 'brand');
  await expect(page.getByTestId('library-download-modal')).toHaveCount(0);
  await page.waitForTimeout(2_500);
  expect(downloads).toBe(0);
  await expect(page.getByTestId('library-download')).toBeDisabled();
});

test('비동기 격리 — 묶음 · 행별 다운로드는 창 하나에서 한 번에 하나(같은 작업에 겹친 export 없음)', async ({ page }) => {
  await slowExport(page, 1_200);
  const exportsPosted: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/jobs\/\d+\/export$/.test(new URL(r.url()).pathname)) exportsPosted.push(new URL(r.url()).pathname);
  });
  await page.getByTestId('library-card-select-9003').check();
  await page.getByTestId('library-download').click();
  await expect(page.getByTestId('library-download-confirm')).toBeEnabled();
  const done = page.waitForEvent('download');
  await page.getByTestId('library-download-confirm').click();
  // 진행 중에는 행별 버튼 · 다운로드가 모두 잠긴다
  for (const id of ['library-download-confirm', 'library-download-single-images', 'library-download-single-csv']) await expect(page.getByTestId(id)).toBeDisabled();
  await page.getByTestId('library-download-single-csv').click({ force: true });
  await done;
  await expect(page.getByTestId('library-download-single-csv')).toBeEnabled();
  expect(exportsPosted).toEqual(['/jobs/9003/export']);
});

test('비동기 격리 — 브랜드 맥락이 바뀌면 열린 삭제 창이 닫히고 이전 대상이 남지 않는다(Mock 스위치)', async ({ page }) => {
  await page.evaluate(() => window.sessionStorage.setItem('pixlate:test:library-delete', 'enabled'));
  await page.reload();
  await expect(card(page, 9003)).toBeVisible();
  await page.getByTestId('library-card-select-9003').check();
  await page.getByTestId('library-delete').click();
  await expect(page.getByTestId('library-delete-modal')).toBeVisible();
  await pushRoute(page, '/archive?brandId=101');
  await expect(page.getByTestId('library-grid')).toHaveAttribute('data-scope', 'brand');
  await expect(page.getByTestId('library-delete-modal')).toHaveCount(0);
  await expect(page.getByTestId('library-delete')).toBeDisabled();
});
