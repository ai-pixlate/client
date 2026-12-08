import { type Page, type Request, expect, test } from '@playwright/test';

import { APLUS_SLOT_C1_RELEASED } from '@/lib/aplus/live-release';
import { MOCK_BRAND_ID, MOCK_JOB_ID } from '@/lib/mock-api/fixtures';
import { pickRegulatoryClass } from './helpers/n1-regulatory-class';
import { submitN1WithoutSalesSite } from './helpers/n1-sales-site-confirm';
import { enableN5OverlapJudgement } from './helpers/n5-overlap-switch';

// ─────────────────────────────────────────────────────────────────
// A+ 1.2.0 실사용 연결 — Mock 검증(실서버 동작을 보증하지 않는다).
// sessionStorage pixlate:test:aplus-live 로 Mock A+ 채널 · 결과 판을 켠다(lib/aplus/live-release.ts · lib/msw/aplus-live-handlers.ts).
// 운영 상수 APLUS_LIVE_SERVER_RELEASED 는 false — 스위치가 없으면 N1 사이즈 변경은 지금처럼 막히고 N5 는 원본 규격 화면이다.
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 1920, height: 1080 } });
// 겹침 판정은 v1.2.0 운영에서 꺼져 있다(lib/n5/overlap-release.ts) — 이 spec 은 A+ 확정 확인창의 겹침 항목도 보므로 Mock 스위치를 켠다
test.beforeEach(({ page }) => enableN5OverlapJudgement(page));

const LIVE_KEY = 'pixlate:test:aplus-live';
const CONFIRM_KEY = 'pixlate:test:aplus-live-confirm';
const CHANNEL_KEY = 'pixlate:test:aplus-live-channel';
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const BLOCKED_TOOLTIP = '사이즈 변경 기능은 아직 작업에 반영할 수 없습니다.';

const nextButton = (page: Page) => page.getByRole('button', { name: '다음', exact: true });

async function withKeys(page: Page, keys: Record<string, string>) {
  await page.addInitScript((entries) => {
    for (const [k, v] of entries) window.sessionStorage.setItem(k, v);
  }, Object.entries(keys));
}

/** N1 필수 입력 + 사이즈 변경(판매처 맞춤 · Basic A+) */
async function fillN1WithAplus(page: Page) {
  await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
  await page.getByPlaceholder('상품 이름을 입력해주세요').fill('A+ 실사용 상품');
  await page.getByRole('combobox').nth(0).selectOption('US');
  await page.getByRole('combobox').nth(1).selectOption('en');
  await pickRegulatoryClass(page, '화장품');
  await page.getByRole('button', { name: '선택하기' }).click();
  const modal = page.getByRole('dialog', { name: '카테고리 선택' });
  await modal.getByRole('button', { name: '선케어', exact: true }).click();
  await modal.getByRole('button', { name: '선크림', exact: true }).click();
  await modal.getByRole('button', { name: '확인' }).click();
  await page.getByRole('checkbox', { name: /외부 AI 서비스로 전송됨을 확인했습니다/ }).check();
  await page.locator('#image-upload').setInputFiles({ name: 'aplus.png', mimeType: 'image/png', buffer: TINY_PNG });
  await expect(page.locator('img[alt="aplus.png"]')).toBeVisible();
  await page.getByTestId('n1-size-tabs').getByRole('tab', { name: '사이즈 변경' }).click();
  const specs = page.getByRole('radiogroup', { name: '판매처 규격' }).getByRole('radio');
  await expect(specs.nth(1)).toHaveAttribute('aria-checked', 'true');
  // 넓히지 않는다 — Premium A+ · Basic 은 그대로 고를 수 없다
  await expect(specs.nth(0)).toBeDisabled();
  await expect(specs.nth(2)).toBeDisabled();
}

/** N1 A+ 선택 → N5 A+ 검수까지 */
async function openAplusReview(page: Page) {
  await fillN1WithAplus(page);
  await submitN1WithoutSalesSite(page);
  await expect(page.getByRole('button', { name: '이대로 진행' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: '이대로 진행' }).click();
  await expect(page.getByTestId('aplus-live-review')).toBeVisible({ timeout: 30_000 });
}

function recordJobPatches(page: Page) {
  const bodies: Record<string, unknown>[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PATCH' && new URL(r.url()).pathname === `/jobs/${MOCK_JOB_ID}`) bodies.push(r.postDataJSON());
  });
  return bodies;
}

test('1. 스위치가 없거나 A+ 채널이 비활성 · 없으면 사이즈 변경은 지금처럼 막힌다', async ({ page }) => {
  for (const mode of [null, 'inactive', 'missing'] as const) {
    if (mode) await withKeys(page, { [LIVE_KEY]: mode });
    const patches = recordJobPatches(page);
    await fillN1WithAplus(page);
    await expect(nextButton(page), `mode=${mode}`).toHaveAttribute('aria-disabled', 'true');
    await nextButton(page).hover();
    await expect(page.getByTestId('n1-next-tooltip')).toContainText(BLOCKED_TOOLTIP);
    await nextButton(page).click({ force: true });
    await expect(page).toHaveURL(/\/jobs\/new/);
    expect(patches.filter((b) => 'channelSpecId' in b || b.specType === 'site')).toEqual([]);
  }
});

test('2. 채널이 그 사이 비활성이 되어 400(channelSpecId)이면 기존 오류 자리에 알리고 넘어가지 않는다', async ({ page }) => {
  await withKeys(page, { [LIVE_KEY]: 'enabled', [CHANNEL_KEY]: 'reject' });
  await fillN1WithAplus(page);
  await expect(nextButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await submitN1WithoutSalesSite(page);
  await expect(page.locator('#n1-channel-spec-error')).toHaveText('선택한 규격을 지금 사용할 수 없습니다. 원본 유지를 선택하거나 잠시 뒤 다시 시도해 주세요.');
  await expect(page).toHaveURL(/\/jobs\/new/);
});

test('3. N1 A+ 선택 → N5 A+ 모듈 검수: 조회 · 문구 저장 · 모듈 제외/되돌리기 · 필수 칸 · 전체 제외 · 확정 409', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await withKeys(page, { [LIVE_KEY]: 'enabled' });
  const patches = recordJobPatches(page);
  await fillN1WithAplus(page);
  await expect(nextButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await submitN1WithoutSalesSite(page);
  await expect(page).toHaveURL(new RegExp(`/jobs/${MOCK_JOB_ID}$`));
  // 서버 값 그대로 — specType site + A+ 채널 id(Mock 9 · 코드는 code 로 찾는다)
  expect(patches.some((b) => b.specType === 'site' && b.channelSpecId === 9)).toBe(true);

  await expect(page.getByRole('button', { name: '이대로 진행' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: '이대로 진행' }).click();
  await expect(page.getByTestId('aplus-live-review')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('n5-panel')).toHaveCount(0);

  // 모듈 3개(만들지 않은 자리 5 는 모듈로 보이지 않는다) · error 모듈도 그대로 보인다
  for (const slot of [2, 3, 7]) await expect(page.getByTestId(`aplus-review-canvas-${slot}`)).toBeVisible();
  await expect(page.getByTestId('aplus-review-canvas-5')).toHaveCount(0);
  await expect(page.getByTestId('aplus-live-module-images-missing-7')).toBeVisible();

  // 필수 칸 공란(7A headline) — 입력 왼쪽 아래 경고 · 저장 막힘
  const emptyKey = 'aplus:m7103/t7222';
  await expect(page.getByTestId(`aplus-review-required-empty-${emptyKey}`)).toContainText('필수 칸이 비어 있습니다');
  await expect(page.getByTestId('aplus-review-save')).toHaveAttribute('data-blocked', /required-empty/);

  // 문구 저장 — PATCH text-slots { text, revision } + Idempotency-Key
  const slotPatch = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().endsWith('/aplus/text-slots/7222'));
  await page.getByTestId(`aplus-review-editor-${emptyKey}`).fill('Our Story');
  // 필수 칸 판단은 서버 저장값 — 초안이 채웠어도 [확인] 전에는 막힌다
  await expect(page.getByTestId('aplus-review-save')).toHaveAttribute('data-blocked', /required-empty/);
  await page.getByTestId(`aplus-review-confirm-${emptyKey}`).click();
  const sent: Request = await slotPatch;
  expect(sent.postDataJSON()).toEqual({ text: 'Our Story', revision: 1 });
  expect(sent.headers()['idempotency-key']).toBeTruthy();
  await expect(page.getByTestId(`aplus-review-unsaved-${emptyKey}`)).toHaveCount(0);
  await expect(page.getByTestId(`aplus-review-required-empty-${emptyKey}`)).toHaveCount(0);
  await expect(page.getByTestId('aplus-review-save')).not.toHaveAttribute('data-blocked', /.+/);

  // 다시 비우면 경고 · 차단, 모듈을 제외하면 그 모듈은 검사하지 않는다
  await page.getByTestId(`aplus-review-editor-${emptyKey}`).fill('  ');
  await expect(page.getByTestId(`aplus-review-required-empty-${emptyKey}`)).toBeVisible();
  await page.getByTestId(`aplus-review-editor-${emptyKey}`).fill('Our Story');

  // 모듈 제외 — PATCH modules { action, revision }. 회색 덮개 · 「저장 시 제외됩니다」 · 편집 UI 없음
  const modPatch = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().endsWith('/aplus/modules/7101'));
  await page.getByTestId('aplus-review-canvas-2').hover();
  await page.getByTestId('aplus-live-module-exclude-2').click();
  expect((await modPatch).postDataJSON()).toEqual({ action: 'exclude', revision: 0 });
  await expect(page.getByTestId('aplus-live-module-excluded-2')).toContainText('저장 시 제외됩니다');
  // 원본 규격 N5 와 같은 되돌리기 모달(Figma 2132:144865) — 제목 Medium 18 −0.54
  const excludedTitle = page.getByTestId('aplus-live-module-excluded-2').getByText('저장 시 제외됩니다', { exact: true });
  await expect(excludedTitle).toHaveCSS('font-size', '18px');
  await expect(excludedTitle).toHaveCSS('font-weight', '500');
  await expect(page.getByTestId('aplus-review-ui-layer-2')).toHaveCount(0);
  await expect(page.getByTestId('aplus-review-group-2')).toHaveAttribute('data-excluded', 'true');
  // 되돌리기
  await page.getByTestId('aplus-live-module-restore-2').click();
  await expect(page.getByTestId('aplus-live-module-excluded-2')).toHaveCount(0);
  await expect(page.getByTestId('aplus-review-ui-layer-2')).toHaveCount(1);

  // 전체 제외 → 저장 막힘(이유 표시)
  for (const slot of [2, 3, 7]) {
    await page.getByTestId(`aplus-review-canvas-${slot}`).hover();
    await page.getByTestId(`aplus-live-module-exclude-${slot}`).click();
    await expect(page.getByTestId(`aplus-live-module-excluded-${slot}`)).toBeVisible();
  }
  // 초안(공백 아닌 'Our Story' — 이미 저장값과 같다)은 남지 않는다
  await expect(page.getByTestId('aplus-review-save')).toHaveAttribute('data-blocked', 'all-excluded');
  // 막힌 버튼(aria-disabled)도 눌러 이유를 볼 수 있다
  await page.getByTestId('aplus-review-save').click({ force: true });
  await expect(page.getByTestId('aplus-live-block-all-excluded')).toBeVisible();
  for (const slot of [2, 3, 7]) {
    await page.getByTestId(`aplus-live-module-restore-${slot}`).click();
    await expect(page.getByTestId(`aplus-live-module-excluded-${slot}`)).toHaveCount(0);
  }

  // 확정 409 INVALID_STATE → 결과 판 다시 조회 · 안내
  await page.evaluate((k) => window.sessionStorage.setItem(k, 'invalid-state'), CONFIRM_KEY);
  await expect(page.getByTestId('aplus-review-save')).not.toHaveAttribute('data-blocked', /.+/);
  const confirmReq = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/jobs/${MOCK_JOB_ID}/confirm`));
  const refetch = page.waitForRequest((r) => r.method() === 'GET' && r.url().endsWith(`/jobs/${MOCK_JOB_ID}/aplus`));
  await page.getByTestId('aplus-review-save').click();
  // Mock 2A 의 두 칸은 겹친다 — 막지 않고 확인창 항목(원본 규격과 같은 문구 · 위치는 「모듈 N -m」)
  await expect(page.getByRole('dialog')).toContainText('겹친 채 결과물에 들어갑니다(겹친 곳: 모듈 1 -2)');
  await page.getByTestId('n5-review-continue').click();
  await confirmReq;
  await refetch;
  await expect(page.getByTestId('aplus-live-confirm-error')).toContainText('최신 내용을 다시 불러왔으니');
});

test('5. 배치 조정 저장 · 미저장 번역문 확인창 · 확정 → A+ 결과 화면(원본 N6 흐름 · 모듈 PNG · csv/images 내보내기)', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await withKeys(page, { [LIVE_KEY]: 'enabled' });
  const calls: string[] = [];
  page.on('request', (r) => calls.push(`${r.method()} ${new URL(r.url()).pathname}`));
  await fillN1WithAplus(page);
  await submitN1WithoutSalesSite(page);
  await expect(page.getByRole('button', { name: '이대로 진행' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: '이대로 진행' }).click();
  await expect(page.getByTestId('aplus-live-review')).toBeVisible({ timeout: 30_000 });

  // 필수 칸을 먼저 저장해 둔다
  const emptyKey = 'aplus:m7103/t7222';
  await page.getByTestId(`aplus-review-editor-${emptyKey}`).fill('Our Story');
  await page.getByTestId(`aplus-review-confirm-${emptyKey}`).click();
  await expect(page.getByTestId(`aplus-review-required-empty-${emptyKey}`)).toHaveCount(0);

  // 1A·3A 쌓는 글 칸은 조정 도구가 없다
  await page.getByTestId('aplus-review-hit-aplus:m7102/t7212').click();
  await expect(page.getByTestId('aplus-review-selection-frame')).toBeVisible();
  await expect(page.getByTestId('n5-font-scale-toolbar')).toHaveCount(0);
  await expect(page.locator('[data-testid^="aplus-review-handle-"]')).toHaveCount(0);

  // 2A 칸 — 글자 크게 → [확인] = PATCH { layoutAdjust: { fontScale }, revision } (바뀐 것만, 글 없음)
  const key = 'aplus:m7101/t7201';
  await page.getByTestId(`aplus-review-hit-${key}`).click();
  await expect(page.getByTestId('n5-font-scale-toolbar')).toBeVisible();
  await page.getByTestId('n5-font-scale-increase').click();
  await expect(page.getByTestId(`aplus-review-unsaved-${key}`)).toBeVisible();
  const layoutPatch = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().endsWith('/aplus/text-slots/7201'));
  await page.getByTestId(`aplus-review-confirm-${key}`).click();
  const body = (await layoutPatch).postDataJSON();
  expect(Object.keys(body).sort()).toEqual(['layoutAdjust', 'revision']);
  // 글자 크게는 원본 규격과 같이 상자도 같은 배율로 키운다 — 배율과 상자가 함께 간다
  expect(body.layoutAdjust.fontScale).toBeGreaterThan(1);
  expect(body.layoutAdjust.box).toEqual(expect.objectContaining({ x: expect.any(Number), w: expect.any(Number) }));
  await expect(page.getByTestId(`aplus-review-unsaved-${key}`)).toHaveCount(0);

  // 저장하지 않은 번역문은 막지 않고 확인창 항목 — 이전에 저장된 문장으로 들어간다
  await page.getByTestId('aplus-review-editor-aplus:m7102/t7211').fill('KEY INGREDIENT DRAFT');
  await expect(page.getByTestId('aplus-review-save')).not.toHaveAttribute('data-blocked', /.+/);
  await page.getByTestId('aplus-review-save').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('이전에 저장된 문장으로 들어갑니다');
  await expect(dialog).toContainText(/모듈 \d+ -1/);
  expect(calls.filter((c) => c.endsWith('/text-slots/7211'))).toHaveLength(0);
  const confirmReq = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/jobs/${MOCK_JOB_ID}/confirm`));
  await page.getByTestId('n5-review-continue').click();
  await confirmReq;

  // N6 — 원본 N6 의 요청 · 상태 처리 그대로(BE #201 ④). 렌더 중에는 FE 렌더러 미리보기(최종 결과물 아님) · /preview 는 부르지 않는다
  await expect(page.getByTestId('aplus-live-result')).toBeVisible({ timeout: 30_000 });
  const n6From = calls.length;
  await expect(page.getByTestId('n6-render-preview')).toHaveAttribute('data-preview-state', 'aplus');
  await expect(page.getByTestId('aplus-result-interim-notice')).toContainText('최종 결과물이 아닌 미리보기');
  for (const slot of [2, 3, 7]) await expect(page.getByTestId(`aplus-result-module-${slot}`)).toBeVisible();
  await expect(page.getByTestId('n6-pending-export')).toBeDisabled();
  // 렌더 완료 → 포함 모듈당 970×300 PNG 한 장 · 서버 순서
  const finalPreview = page.getByTestId('n6-final-preview');
  await expect(finalPreview).toBeVisible({ timeout: 30_000 });
  const pngs = finalPreview.locator('img');
  await expect(pngs).toHaveCount(3);
  expect(await pngs.evaluateAll((els) => els.map((el) => el.getAttribute('alt')))).toEqual(['A+ 모듈 1 결과 이미지', 'A+ 모듈 2 결과 이미지', 'A+ 모듈 3 결과 이미지']);
  expect(await pngs.first().evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(970);
  // 산출물 행 — 서버 components(csv · images). images 는 baked/ · images/ 를 담은 묶음(요청 값 아님) · HTML · PSD 는 준비 중
  const panel = page.getByTestId('n6-export-panel');
  await expect(panel).toContainText('baked/');
  await expect(panel).toContainText('준비 중');
  const exportReq = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/jobs/${MOCK_JOB_ID}/export`));
  await page.getByTestId('n6-export-button').click();
  expect(new Set((await exportReq).postDataJSON().components)).toEqual(new Set(['images', 'csv']));
  expect(calls.slice(n6From).filter((c) => /\/preview(\/|$)/.test(c) && c.startsWith('GET'))).toEqual([]);
  // FE 가 CSV · 파일 경로를 만들지 않는다 — 요청 경로는 원본 N6 계약 그대로
  expect(calls.filter((c) => /\/(html|psd)(\/|$)/.test(c))).toEqual([]);
});

test('12. A11 렌더 상태 — pending · running 이면 2초마다 다시 받고 끝나면 멈춘다 · 이전 결과로 확정을 막지 않는다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await withKeys(page, { [LIVE_KEY]: 'enabled', 'pixlate:test:aplus-render': 'running' });
  const gets: number[] = [];
  page.on('request', (r) => {
    if (r.method() === 'GET' && new URL(r.url()).pathname === `/jobs/${MOCK_JOB_ID}/aplus`) gets.push(Date.now());
  });
  await openAplusReview(page);
  // Mock: 처음 두 번은 running → 세 번째에 끝남. 그 뒤로는 받지 않는다
  await expect.poll(() => gets.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
  const settled = gets.length;
  await page.waitForTimeout(4500);
  expect(gets.length).toBe(settled);
  // 측정 진행 중 · 이전 결과만으로는 확정을 막지 않는다(막는 이유에 없음) — 7A 필수 칸만 막는다
  await expect(page.getByTestId('aplus-review-save')).toHaveAttribute('data-blocked', 'required-empty');
  // A11 이미지 — 서버 url 로 그린다(placeholder 아님)
  await expect(page.getByTestId('aplus-review-canvas-2').locator('img[data-aplus-image="image"]')).toHaveAttribute('src', /^data:image\/svg\+xml/);
});

test('13. 5A(Mock 스위치) — items 색 · 이미지만 있는 항목 · 순서 그대로 그린다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await withKeys(page, { [LIVE_KEY]: 'enabled', 'pixlate:test:aplus-5a': 'on' });
  await openAplusReview(page);
  const canvas = page.getByTestId('aplus-review-canvas-5');
  await expect(canvas).toBeVisible();
  const titles = await canvas.locator('[data-aplus-render-root] [data-aplus-el^="text:items["]').allTextContents();
  expect(titles.map((t) => t.trim())).toEqual(['Rose', 'Ivory', 'Mocha']);
  await expect(canvas.locator('[data-aplus-render-root] [data-aplus-el="swatch:0"]')).toHaveAttribute('data-swatch-color', '#C9637A');
  await expect(canvas.locator('img[data-aplus-image="items[1].image"]')).toHaveCount(1);
});

test('4. 스위치가 꺼져 있으면(disabled) A+ 응답을 부르지 않고 원본 규격 N5 다 — 사이즈 변경도 막힌다', async ({ page }) => {
  await withKeys(page, { [LIVE_KEY]: 'disabled' });
  const aplusCalls: string[] = [];
  page.on('request', (r) => {
    if (/\/aplus(\/|$)/.test(new URL(r.url()).pathname)) aplusCalls.push(r.url());
  });
  await fillN1WithAplus(page);
  await expect(nextButton(page)).toHaveAttribute('aria-disabled', 'true');
  expect(aplusCalls).toEqual([]);
});

// 자동 조판값(autoAdjust)은 공개 계약 미게시라 Mock 스위치(pixlate:test:aplus-auto)로만 싣는다. C-1 저장 의미도 Mock 스위치(pixlate:test:aplus-c1)로만.
const AUTO_KEY = 'pixlate:test:aplus-auto';
const C1_KEY = 'pixlate:test:aplus-c1';
const headlineFontPx = (page: Page) =>
  page
    .getByTestId('aplus-review-canvas-2')
    .locator('[data-aplus-render-root] [data-field="headline"]')
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

async function openLiveN5(page: Page, keys: Record<string, string>) {
  await withKeys(page, { [LIVE_KEY]: 'enabled', ...keys });
  await fillN1WithAplus(page);
  await submitN1WithoutSalesSite(page);
  await expect(page.getByRole('button', { name: '이대로 진행' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: '이대로 진행' }).click();
  await expect(page.getByTestId('aplus-live-review')).toBeVisible({ timeout: 30_000 });
}

/** 2A 제목(자동 배율 0.9)을 [+] 두 번(0.05 씩 → 1.0) → [확인] 의 PATCH 본문 */
async function stepHeadlineUp(page: Page) {
  const key = 'aplus:m7101/t7201';
  await page.getByTestId(`aplus-review-hit-${key}`).click();
  await page.getByTestId('n5-font-scale-increase').click();
  await page.getByTestId('n5-font-scale-increase').click();
  const patch = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().endsWith('/aplus/text-slots/7201'));
  await page.getByTestId(`aplus-review-confirm-${key}`).click();
  return (await patch).postDataJSON();
}

test('6. 자동 조판값(Mock) — 셀러 → 자동 → 템플릿 적용 · 현행 저장은 1.0 = null · C-1 스위치면 1.0 을 그대로 보낸다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  // 스위치 없음 — 자동값을 읽지 않는다(기본 크기)
  await openLiveN5(page, {});
  const basePx = await headlineFontPx(page);

  // 자동값 켬 · 현행 저장 의미 — 제목은 자동 0.9 로 그린다. [+] 로 1.0 이 되어도 현행 정규화(1.0 = null)라 저장값(null)과 같아
  // fontScale 은 보내지 않는다(상자만) → 저장 뒤 다시 자동 0.9 로 그린다. 셀러가 1.0 으로 고정할 수 없는 현행 한계(C-1 이 푼다)
  // dev QA 후보(integration/aplus-dev-qa)는 C-1 상수가 true 라 현행 의미 경로가 없다 — 그 경우 이 단계만 건너뛴다
  if (!APLUS_SLOT_C1_RELEASED) {
    const auto = await page.context().newPage();
    await openLiveN5(auto, { [AUTO_KEY]: 'on' });
    expect(await headlineFontPx(auto)).toBeCloseTo(basePx * 0.9, 1);
    const legacy = await stepHeadlineUp(auto);
    expect('fontScale' in legacy.layoutAdjust).toBe(false);
    await expect.poll(() => headlineFontPx(auto)).toBeCloseTo(basePx * 0.9, 1);
    await auto.close();
  }

  // 자동값 + C-1 — 같은 조작이 fontScale 1.0(셀러 고정값)으로 간다. null(해제 = 자동 0.9 로 돌아감)과 다르다
  const c1 = await page.context().newPage();
  await openLiveN5(c1, { [AUTO_KEY]: 'on', [C1_KEY]: 'on' });
  const sent = await stepHeadlineUp(c1);
  expect(sent.layoutAdjust.fontScale).toBe(1);
  // 저장 뒤에도 1.0(기본 크기)로 그린다 — 자동 0.9 로 돌아가지 않는다
  await expect.poll(() => headlineFontPx(c1)).toBeCloseTo(basePx, 1);
  await c1.close();
});

const slotPatch = (page: Page, id: number) => page.waitForRequest((r) => r.method() === 'PATCH' && r.url().endsWith(`/aplus/text-slots/${id}`));
const modulePatch = (page: Page, id: number) => page.waitForRequest((r) => r.method() === 'PATCH' && r.url().endsWith(`/aplus/modules/${id}`));

test('7. 실행 취소 · 다시 실행 — 번역문 · 모듈 제외/되돌리기 · 배치가 각각 한 단계(원본 규격 N5 와 같은 버튼 · 단축키)', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await openLiveN5(page, {});
  const undo = page.getByTestId('n5-undo');
  const redo = page.getByTestId('n5-redo');
  await expect(page.getByTestId('n5-undo-redo-wrap')).toBeVisible();
  await expect(undo).toBeDisabled();

  // 번역문 [확인] = 한 단계 → 실행 취소는 원래 문구를 다시 PATCH(새 키 · 최신 revision)
  const key = 'aplus:m7101/t7202';
  await page.getByTestId(`aplus-review-editor-${key}`).fill('+ Pore care');
  const save = slotPatch(page, 7202);
  await page.getByTestId(`aplus-review-confirm-${key}`).click();
  const saved = await save;
  expect(saved.postDataJSON()).toEqual({ revision: 1, text: '+ Pore care' });
  await expect(undo).toBeEnabled();
  const undone = slotPatch(page, 7202);
  await undo.click();
  const undoReq = await undone;
  expect(undoReq.postDataJSON()).toEqual({ revision: 2, text: '+ Pores' });
  expect(undoReq.headers()['idempotency-key']).not.toBe(saved.headers()['idempotency-key']);
  await expect(page.getByTestId(`aplus-review-editor-${key}`)).toHaveValue('+ Pores');
  const redone = slotPatch(page, 7202);
  await redo.click();
  expect((await redone).postDataJSON()).toEqual({ revision: 3, text: '+ Pore care' });
  await expect(page.getByTestId(`aplus-review-editor-${key}`)).toHaveValue('+ Pore care');

  // 저장하지 않은 번역문이 있는 칸은 실행 취소하지 않는다(초안 보호 · 안내)
  await page.getByTestId(`aplus-review-editor-${key}`).fill('+ unsaved draft');
  await page.getByTestId('aplus-live-review').click({ position: { x: 5, y: 5 } });
  const before = await page.evaluate(() => performance.getEntriesByType('resource').length);
  await undo.click();
  await expect(page.getByTestId('n5-history-notice')).toContainText('실행 취소를 하지 못했습니다');
  await expect(page.getByTestId(`aplus-review-editor-${key}`)).toHaveValue('+ unsaved draft');
  expect(await page.evaluate(() => performance.getEntriesByType('resource').length)).toBe(before);
  await page.getByTestId(`aplus-review-editor-${key}`).fill('+ Pore care');

  // 모듈 제외 · [되돌리기] — 각각 한 단계
  const ex = modulePatch(page, 7102);
  await page.getByTestId('aplus-live-module-exclude-3').click();
  expect((await ex).postDataJSON()).toMatchObject({ action: 'exclude' });
  await expect(page.getByTestId('aplus-live-module-excluded-3')).toBeVisible();
  const undoEx = modulePatch(page, 7102);
  await undo.click();
  expect((await undoEx).postDataJSON()).toMatchObject({ action: 'restore' });
  await expect(page.getByTestId('aplus-live-module-excluded-3')).toHaveCount(0);
  const redoEx = modulePatch(page, 7102);
  await redo.click();
  expect((await redoEx).postDataJSON()).toMatchObject({ action: 'exclude' });
  await expect(page.getByTestId('aplus-live-module-excluded-3')).toBeVisible();
  // 단축키(칸 밖) — 되돌리기도 한 단계
  const undoKey = modulePatch(page, 7102);
  await page.getByTestId('aplus-live-review').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('ControlOrMeta+z');
  expect((await undoKey).postDataJSON()).toMatchObject({ action: 'restore' });
  await expect(page.getByTestId('aplus-live-module-excluded-3')).toHaveCount(0);

  // 배치 [+] 한 번 = 한 단계 — 실행 취소 · 다시 실행은 화면 초안만(PATCH 없음). 서버 저장은 칸 [확인]
  const head = 'aplus:m7101/t7201';
  await page.getByTestId(`aplus-review-hit-${head}`).click();
  await page.getByTestId('n5-font-scale-increase').click();
  await expect(page.getByTestId(`aplus-review-unsaved-${head}`)).toBeVisible();
  let patches = 0;
  page.on('request', (r) => {
    if (r.method() === 'PATCH' && r.url().includes('/aplus/')) patches += 1;
  });
  await undo.click();
  await expect(page.getByTestId(`aplus-review-unsaved-${head}`)).toHaveCount(0);
  await redo.click();
  await expect(page.getByTestId(`aplus-review-unsaved-${head}`)).toBeVisible();
  expect(patches).toBe(0);
});

test('8. 실행 취소(C-1 · 자동값 Mock) — 1.0 으로 저장한 뒤 되돌리면 null 로 보내고, 1.0 · 1.1 · null 을 합치지 않는다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await openLiveN5(page, { [AUTO_KEY]: 'on', [C1_KEY]: 'on' });
  const key = 'aplus:m7101/t7201';
  const autoPx = await headlineFontPx(page);
  // 자동 0.9 → [+][+] = 셀러 1.0(두 단계) → [확인] 저장
  const first = await stepHeadlineUp(page);
  expect(first.layoutAdjust.fontScale).toBe(1);
  // [+] 한 번 더 = 1.05 → [확인]
  await page.getByTestId('n5-font-scale-increase').click();
  const p105 = slotPatch(page, 7201);
  await page.getByTestId(`aplus-review-confirm-${key}`).click();
  expect((await p105).postDataJSON().layoutAdjust.fontScale).toBeCloseTo(1.05, 6);
  // 실행 취소 한 번 → 셀러 1.0(저장값 1.05 와 다름 → 미저장) → [확인] 은 1.0 을 그대로 보낸다
  await page.getByTestId('n5-undo').click();
  await expect(page.getByTestId(`aplus-review-unsaved-${key}`)).toBeVisible();
  const back10 = slotPatch(page, 7201);
  await page.getByTestId(`aplus-review-confirm-${key}`).click();
  expect((await back10).postDataJSON().layoutAdjust.fontScale).toBe(1);
  // 두 번 더 실행 취소 → 처음(셀러 값 없음 — box null · fontScale null) → [확인] 은 null 로 해제(1.0 아님)
  await page.getByTestId('n5-undo').click();
  await page.getByTestId('n5-undo').click();
  const cleared = slotPatch(page, 7201);
  await page.getByTestId(`aplus-review-confirm-${key}`).click();
  const body = (await cleared).postDataJSON();
  expect(body.layoutAdjust).toEqual({ box: null, fontScale: null });
  // 해제하면 자동 0.9 로 그린다
  await expect.poll(() => headlineFontPx(page)).toBeCloseTo(autoPx, 1);
});

const SAVE_KEY = 'pixlate:test:aplus-live-save';

test('9. 확정 409 aplus_required_slots_empty(A7) — 결과 판을 다시 받고 그 필수 칸을 빈 칸으로 막는다 · 저장하면 풀린다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await openLiveN5(page, {});
  // FE 기준 빈 필수 칸(7222)을 채워 막힘을 없앤다
  const empty = 'aplus:m7103/t7222';
  await page.getByTestId(`aplus-review-editor-${empty}`).fill('Our Story');
  const filled = slotPatch(page, 7222);
  await page.getByTestId(`aplus-review-confirm-${empty}`).click();
  await filled;
  await expect(page.getByTestId('aplus-review-save')).not.toHaveAttribute('data-blocked', /.+/);

  // 서버만 아는 빈 필수 칸(7212 — FE 화면에는 문구가 있다)으로 확정을 거절한다
  const flagged = 'aplus:m7102/t7212';
  await page.evaluate((k) => window.sessionStorage.setItem(k, 'required-empty:7212'), CONFIRM_KEY);
  const confirmReq = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/jobs/${MOCK_JOB_ID}/confirm`));
  const refetch = page.waitForRequest((r) => r.method() === 'GET' && r.url().endsWith(`/jobs/${MOCK_JOB_ID}/aplus`));
  await page.getByTestId('aplus-review-save').click();
  await page.getByTestId('n5-review-continue').click();
  await confirmReq;
  await refetch;
  // 필수 칸 공란은 기존 「공란」 목록(모듈 N -m)과 칸 경고로 보인다(차단 이유 줄에는 따로 싣지 않는 기존 구조 그대로)
  await expect(page.getByTestId('aplus-review-block-row-aplus:m7102/t7212')).toContainText('모듈 2 -2');
  await expect(page.getByTestId(`aplus-review-required-empty-${flagged}`)).toBeVisible();
  await expect(page.getByTestId('aplus-review-save')).toHaveAttribute('data-blocked', /required-empty/);
  // 일반 INVALID_STATE 안내로 바꾸지 않는다
  await expect(page.getByTestId('aplus-live-confirm-error')).toHaveCount(0);

  // 그 칸을 저장하면(revision 이 바뀌면) 서버가 다시 판단할 몫 — 막힘이 풀린다
  await page.getByTestId(`aplus-review-editor-${flagged}`).fill('Pinhole Spicule');
  const fixed = slotPatch(page, 7212);
  await page.getByTestId(`aplus-review-confirm-${flagged}`).click();
  await fixed;
  await expect(page.getByTestId(`aplus-review-required-empty-${flagged}`)).toHaveCount(0);
  await expect(page.getByTestId('aplus-review-save')).not.toHaveAttribute('data-blocked', /.+/);
});

/** 7202 PATCH 를 모두 기록한다 */
function recordSlotPatches(page: Page, id: number) {
  const sent: { key: string | undefined; body: unknown }[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PATCH' && r.url().endsWith(`/aplus/text-slots/${id}`)) sent.push({ key: r.headers()['idempotency-key'], body: r.postDataJSON() });
  });
  return sent;
}

test('10. 저장 응답 유실 — 같은 키 · 같은 본문으로 다시 보내 확인하고, 확인된 저장만 이력 한 단계로 남긴다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await openLiveN5(page, { [SAVE_KEY]: 'drop-1' });
  const key = 'aplus:m7101/t7202';
  const sent = recordSlotPatches(page, 7202);
  await page.getByTestId(`aplus-review-editor-${key}`).fill('+ Pore care');
  await page.getByTestId(`aplus-review-confirm-${key}`).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[0].body).toEqual({ revision: 1, text: '+ Pore care' });
  await expect(page.getByTestId(`aplus-review-unsaved-${key}`)).toHaveCount(0);
  await expect(page.getByTestId(`aplus-review-save-error-${key}`)).toHaveCount(0);
  await expect(page.getByTestId('aplus-live-uncertain-save-notice')).toHaveCount(0);
  // 이력은 한 단계 — 실행 취소 한 번이면 더 되돌릴 것이 없다(새 키 · 최신 revision)
  await expect(page.getByTestId('n5-undo')).toBeEnabled();
  await page.getByTestId('n5-undo').click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2].key).not.toBe(sent[0].key);
  expect(sent[2].body).toEqual({ revision: 2, text: '+ Pores' });
  await expect(page.getByTestId(`aplus-review-editor-${key}`)).toHaveValue('+ Pores');
  await expect(page.getByTestId('n5-undo')).toBeDisabled();
});

test('11. 재확인마저 결과 불명 — 저장 실패로 끝내고 이력에 남기지 않는다 · 다음 저장은 새 키 · 서버 최신 revision', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await openLiveN5(page, { [SAVE_KEY]: 'drop-2' });
  const key = 'aplus:m7101/t7202';
  const sent = recordSlotPatches(page, 7202);
  await page.getByTestId(`aplus-review-editor-${key}`).fill('+ Pore care');
  await page.getByTestId(`aplus-review-confirm-${key}`).click();
  await expect(page.getByTestId(`aplus-review-save-error-${key}`)).toContainText('저장됐는지 확인하지 못했습니다');
  expect(sent.length).toBe(2);
  expect(sent[1]).toEqual(sent[0]);
  await expect(page.getByTestId('aplus-live-uncertain-save-notice')).toHaveCount(0);
  await expect(page.getByTestId('n5-undo')).toBeDisabled();
  // 입력값은 그대로(Mock 서버에는 반영돼 다시 받은 값과 같다)
  await expect(page.getByTestId(`aplus-review-editor-${key}`)).toHaveValue('+ Pore care');
  await page.getByTestId(`aplus-review-editor-${key}`).fill('+ Pore care 2');
  await page.getByTestId(`aplus-review-confirm-${key}`).click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2].key).not.toBe(sent[0].key);
  expect(sent[2].body).toEqual({ revision: 2, text: '+ Pore care 2' });
  await expect(page.getByTestId(`aplus-review-save-error-${key}`)).toHaveCount(0);
});

// ── Q-S-1 칸 규칙 검사 · 서명 URL (Mock) ──
const CHECK_KEY = 'pixlate:test:aplus-check';
const confirmUrl = `/jobs/${MOCK_JOB_ID}/confirm`;

/** 7A 빈 필수 칸을 채워 FE 막힘을 없앤다 */
async function fillRequired(page: Page) {
  const empty = 'aplus:m7103/t7222';
  await page.getByTestId(`aplus-review-editor-${empty}`).fill('Our Story');
  const filled = slotPatch(page, 7222);
  await page.getByTestId(`aplus-review-confirm-${empty}`).click();
  await filled;
}

/** [저장하러 가기] → 확인창이 뜨면 계속 */
async function pressConfirm(page: Page) {
  await page.getByTestId('aplus-review-save').click();
  const cont = page.getByTestId('n5-review-continue');
  if (await cont.isVisible({ timeout: 3000 }).catch(() => false)) await cont.click();
}

test('14. Q-S-1 미등록(missing) — 버튼은 열려 있고 확정 409 check_not_settled → 재조회로 진행 중 차단 → 끝나면 풀려 확정된다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  const confirms: number[] = [];
  page.on('response', (r) => {
    if (r.request().method() === 'POST' && new URL(r.url()).pathname === confirmUrl) confirms.push(r.status());
  });
  await openLiveN5(page, { [CHECK_KEY]: 'missing' });
  await fillRequired(page);
  // 미등록만으로는 FE 가 막지 않는다(확정 요청이 서버 등록 경로)
  await expect(page.getByTestId('aplus-review-save')).not.toHaveAttribute('data-blocked', /.+/);
  await pressConfirm(page);
  // 409 → 결과 판 재조회 → in_progress 칸이 확정을 막는다 · 오류 안내 없음
  await expect(page.getByTestId('aplus-review-save')).toHaveAttribute('data-blocked', /judging/, { timeout: 10_000 });
  expect(confirms).toEqual([409]);
  await expect(page.getByTestId('aplus-live-confirm-error')).toHaveCount(0);
  // 2초 재조회로 settled 가 되면 풀린다
  await expect(page.getByTestId('aplus-review-save')).not.toHaveAttribute('data-blocked', /.+/, { timeout: 15_000 });
  await pressConfirm(page);
  await expect(page.getByTestId('aplus-live-result')).toBeVisible({ timeout: 30_000 });
  expect(confirms).toEqual([409, 200]);
});

test('15. Q-S-1 409 check_not_settled 의 blocks · registeredBlockIds 가 빈 배열 — 재조회만 하고 막거나 오류를 지어내지 않는다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  const gets: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'GET' && new URL(r.url()).pathname === `/jobs/${MOCK_JOB_ID}/aplus`) gets.push(r.url());
  });
  await openLiveN5(page, { [CHECK_KEY]: 'empty' });
  await fillRequired(page);
  const before = gets.length;
  const rejected = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === confirmUrl && r.status() === 409);
  await pressConfirm(page);
  await rejected;
  await expect.poll(() => gets.length).toBeGreaterThan(before);
  // check null(미연결) 그대로 — 검사 진행 중으로 막지 않고 통과로도 단정하지 않는다
  await expect(page.getByTestId('aplus-review-save')).not.toHaveAttribute('data-blocked', /.+/);
  await expect(page.getByTestId('aplus-live-confirm-error')).toHaveCount(0);
  await pressConfirm(page);
  await expect(page.getByTestId('aplus-live-result')).toBeVisible({ timeout: 30_000 });
});

test('16. Q-S-1 검사 실패(failed) — 확정을 막지 않는다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await openLiveN5(page, { [CHECK_KEY]: 'failed' });
  await fillRequired(page);
  await expect(page.getByTestId('aplus-review-save')).not.toHaveAttribute('data-blocked', /.+/);
  await pressConfirm(page);
  await expect(page.getByTestId('aplus-live-result')).toBeVisible({ timeout: 30_000 });
});

test('17. 서명 URL — 만료(403)되면 다시 받아 같은 imageSlotId 의 새 URL 을 쓰고, 그 뒤로는 재조회를 반복하지 않는다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  const gets: number[] = [];
  page.on('request', (r) => {
    if (r.method() === 'GET' && new URL(r.url()).pathname === `/jobs/${MOCK_JOB_ID}/aplus`) gets.push(Date.now());
  });
  await openLiveN5(page, { 'pixlate:test:aplus-signed': 'rotate' });
  const img = page.getByTestId('aplus-review-canvas-2').locator('img[data-aplus-image="image"]');
  await expect(img).toHaveAttribute('src', /\/__mock-signed\/aplus-7301\.svg\?sig=([2-9]|\d{2,})$/, { timeout: 20_000 });
  expect(await img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(1200);
  const settled = gets.length;
  await page.waitForTimeout(12_000);
  expect(gets.length).toBe(settled);
});

test('18. 서명 URL — 서버가 계속 만료된 URL 을 주어도 무한 재조회하지 않는다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  const gets: number[] = [];
  page.on('request', (r) => {
    if (r.method() === 'GET' && new URL(r.url()).pathname === `/jobs/${MOCK_JOB_ID}/aplus`) gets.push(Date.now());
  });
  await openLiveN5(page, { 'pixlate:test:aplus-signed': 'expired' });
  await page.waitForTimeout(3000);
  const early = gets.length;
  await page.waitForTimeout(22_000);
  // 이미지 오류 한 번에 다시 받기 한 번(10초 간격 제한) — 새 URL 도 실패하면 거기서 멈춘다
  expect(gets.length - early).toBeLessThanOrEqual(1);
});

test('19. A+ N6 최종 렌더 실패(retryable=false) — 부분 산출물 · [다시 시도] 없음 · [중단] → A+ N5 복귀', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  // 원본 N6 Mock 스크립트 그대로(e2e/n6-recovery.spec.ts) — 확정 200 이 failed · RENDER_INPUT_INVALID · retryable=false
  await page.addInitScript(() => {
    (globalThis as Record<string, unknown>).__pixlateMockN6RenderScript = ['input-invalid'];
  });
  await openLiveN5(page, {});
  await fillRequired(page);
  await pressConfirm(page);
  await expect(page.getByTestId('aplus-live-result')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('n6-render-error')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('n6-render-retry')).toHaveCount(0);
  await expect(page.getByTestId('n6-render-retry-unavailable')).toBeVisible();
  // 최종 실패 뒤 부분 산출물을 보이지 않는다
  await expect(page.getByTestId('n6-final-preview')).toHaveCount(0);
  await page.getByTestId('n6-render-abort').click();
  await expect(page.getByTestId('aplus-live-review')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('n6-render-error')).toHaveCount(0);
});

// ─────────────────────────────────────────────────────────────────
// Release 1.2.0 — 필수 칸 행 누락 오류 모듈(dev 작업 101 모양 · Mock 스위치 pixlate:test:aplus-missing-slot).
// 1A · state=error · bucket=include · 규격 필수 headline 의 textSlot 행이 없다. 실서버 동작을 보증하지 않는다.
// ─────────────────────────────────────────────────────────────────
const MISSING_SLOT_KEY = 'pixlate:test:aplus-missing-slot';

function recordConfirms(page: Page) {
  const sent: Request[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === confirmUrl) sent.push(r);
  });
  return sent;
}

test('20. 필수 칸 행 누락 오류 모듈 — 그리지 못해도 헤더 · 사유 · 제외가 남고, 포함이면 확정 요청을 보내지 않는다 · 제외하면 확정 · 되돌리면 다시 막힌다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  const confirms = recordConfirms(page);
  await openLiveN5(page, { [MISSING_SLOT_KEY]: 'on' });
  // 표시 — 모듈 헤더 · 번호 · 기존 오류 안내 · 누락 사유 · 오른쪽 패널 묶음
  await expect(page.getByTestId('aplus-review-module-tag-1')).toHaveText('Module1');
  await expect(page.getByTestId('aplus-review-unrendered-1')).toBeVisible();
  await expect(page.getByTestId('aplus-review-unrenderable-1')).toContainText('그리지 않는 모듈');
  await expect(page.getByTestId('aplus-live-module-required-missing-1')).toHaveAttribute('data-field', 'headline');
  await expect(page.getByTestId('aplus-review-group-1')).toBeVisible();
  await expect(page.getByTestId('aplus-review-block-row-missing-1')).toBeVisible();
  // 저장 버튼 위 안내 — 원본 규격 N5 와 같이 높이 68 안에서만 스크롤하고 마우스를 올린 동안 기존 얇은 스크롤바(pix-hover-scroll)
  const blockNotice = page.getByTestId('aplus-review-block-notice');
  await expect(blockNotice).toHaveClass(/pix-hover-scroll/);
  await expect(blockNotice).toHaveCSS('max-height', '68px');
  expect((await blockNotice.boundingBox())!.y + (await blockNotice.boundingBox())!.height).toBeLessThanOrEqual((await page.getByTestId('aplus-review-save').boundingBox())!.y);
  await expect(page.getByTestId('aplus-review-invalid-1')).toHaveCount(0);
  // 정상 모듈은 그대로 그린다
  await expect(page.getByTestId('aplus-review-canvas-2').locator('[data-aplus-render-root]')).toBeVisible();
  await expect(page.getByTestId('aplus-review-canvas-3').locator('[data-aplus-render-root]')).toBeVisible();

  // 행이 있는 빈 필수 칸(7A)은 채운다 — 남는 막힘은 오류 모듈 하나
  await fillRequired(page);
  const save = page.getByTestId('aplus-review-save');
  await expect(save).toHaveAttribute('data-blocked', /required-missing/);
  await save.click({ force: true });
  await expect(page.getByTestId('aplus-live-block-required-missing')).toBeVisible();
  await expect(page.getByTestId('aplus-live-block-not-drawn')).toBeVisible();
  expect(confirms).toHaveLength(0);

  // 제외 — 기존 모듈 ID · revision 으로 bucket 만 바꾼다. 없는 슬롯을 PATCH 하지 않는다
  const slotPatches: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PATCH' && r.url().includes('/aplus/text-slots/')) slotPatches.push(r.url());
  });
  let patch = modulePatch(page, 7105);
  await page.getByTestId('aplus-review-module-1').hover();
  await page.getByTestId('aplus-live-module-exclude-1').click();
  expect((await patch).postDataJSON()).toEqual({ action: 'exclude', revision: 0 });
  await expect(page.getByTestId('aplus-live-module-excluded-1')).toBeVisible();
  await expect(page.getByTestId('aplus-review-group-1')).toHaveAttribute('data-excluded', 'true');
  await expect(page.getByTestId('aplus-review-block-row-missing-1')).toHaveCount(0);
  await expect(save).not.toHaveAttribute('data-blocked', /.+/);

  // 되돌리기 — 다시 검사해 막힌다
  patch = modulePatch(page, 7105);
  await page.getByTestId('aplus-live-module-restore-1').click();
  expect((await patch).postDataJSON()).toMatchObject({ action: 'restore' });
  await expect(page.getByTestId('aplus-live-module-required-missing-1')).toBeVisible();
  await expect(save).toHaveAttribute('data-blocked', /required-missing/);
  await save.click({ force: true });
  expect(confirms).toHaveLength(0);

  // 다시 제외 → 정상 모듈만으로 확정
  patch = modulePatch(page, 7105);
  await page.getByTestId('aplus-review-module-1').hover();
  await page.getByTestId('aplus-live-module-exclude-1').click();
  await patch;
  await expect(save).not.toHaveAttribute('data-blocked', /.+/);
  await pressConfirm(page);
  await expect(page.getByTestId('aplus-live-result')).toBeVisible({ timeout: 30_000 });
  expect(confirms).toHaveLength(1);
  expect(slotPatches.filter((u) => /\/aplus\/text-slots\/(7241|7242)$/.test(u))).toHaveLength(0);
});

test('21. 필수 칸 행 누락 — N6 최종 렌더 실패 [중단] 뒤 A+ N5 에서 오류 모듈을 되돌리고 다시 제외할 수 있다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await page.addInitScript(() => {
    (globalThis as Record<string, unknown>).__pixlateMockN6RenderScript = ['input-invalid'];
  });
  await openLiveN5(page, { [MISSING_SLOT_KEY]: 'on' });
  await fillRequired(page);
  let patch = modulePatch(page, 7105);
  await page.getByTestId('aplus-review-module-1').hover();
  await page.getByTestId('aplus-live-module-exclude-1').click();
  await patch;
  await pressConfirm(page);
  await expect(page.getByTestId('n6-render-error')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('n6-render-abort').click();
  await expect(page.getByTestId('aplus-live-review')).toBeVisible({ timeout: 15_000 });
  // 복귀 뒤에도 오류 모듈이 남아 있고(제외 상태 그대로) 조작할 수 있다
  await expect(page.getByTestId('aplus-live-module-excluded-1')).toBeVisible();
  patch = modulePatch(page, 7105);
  await page.getByTestId('aplus-live-module-restore-1').click();
  await patch;
  const save = page.getByTestId('aplus-review-save');
  await expect(save).toHaveAttribute('data-blocked', /required-missing/);
  patch = modulePatch(page, 7105);
  await page.getByTestId('aplus-review-module-1').hover();
  await page.getByTestId('aplus-live-module-exclude-1').click();
  await patch;
  await expect(save).not.toHaveAttribute('data-blocked', /.+/);
});

// ─────────────────────────────────────────────────────────────────
// Release 1.2.0 — N3 · N5 검사 기준: 출력 규격(specType=site 채널)과 판매 사이트 규칙 검사 안내를 구분한다(BE 요청).
// 판매 사이트 안내는 서버가 salesSite 를 명시적으로 null 로 줄 때만(Mock 판매 사이트 스위치) — 키가 없으면 표시하지 않는다.
// ─────────────────────────────────────────────────────────────────
const SALES_SITE_KEY = 'pixlate:test:n1-sales-site';

/** 한 줄 · 잘림 없음 · 화면 안 */
async function expectMetaFits(page: Page, testId: string) {
  const meta = page.getByTestId(testId);
  const fit = await meta.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const clipped = [...el.querySelectorAll('p, span')].some((c) => (c as HTMLElement).scrollWidth > (c as HTMLElement).clientWidth + 1);
    return { h: r.height, right: r.right, vw: window.innerWidth, clipped };
  });
  expect(fit.h).toBeLessThanOrEqual(29);
  expect(fit.clipped).toBe(false);
  expect(fit.right).toBeLessThan(fit.vw);
}

test('22. N3 · N5 검사 기준 — 「출력 규격: 아마존 A+」 · 판매 사이트 null 이면 「판매 사이트 규칙 검사 미적용」(한 줄 · 잘림 없음)', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await withKeys(page, { [LIVE_KEY]: 'enabled', [SALES_SITE_KEY]: 'enabled' });
  // Mock 은 N1 뒤 작업 응답에 salesSite 를 싣지 않는다 — 실서버(BE c81bf2f)처럼 판매 사이트 미선택을 명시적 null 로 준다(키가 이미 있으면 그대로)
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const response = await original(input, init);
      if (/^\/jobs\/\d+$/.test(new URL(url, location.href).pathname) && (init?.method ?? 'GET') === 'GET' && response.ok && (response.headers.get('content-type') ?? '').includes('application/json')) {
        const body = await response.json();
        return new Response(JSON.stringify('salesSite' in body ? body : { ...body, salesSite: null }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return response;
    };
  });
  await fillN1WithAplus(page);
  await submitN1WithoutSalesSite(page);
  await expect(page.getByRole('button', { name: '이대로 진행' })).toBeVisible({ timeout: 30_000 });
  for (const testId of ['n3-job-meta', 'aplus-live-job-meta']) {
    if (testId === 'aplus-live-job-meta') {
      await page.getByRole('button', { name: '이대로 진행' }).click();
      await expect(page.getByTestId('aplus-live-review')).toBeVisible({ timeout: 30_000 });
    }
    const meta = page.getByTestId(testId);
    await expect(meta).toContainText('출력 규격: 아마존 A+');
    await expect(page.getByTestId(`${testId}-sales-site-unset`)).toHaveText('판매 사이트 규칙 검사 미적용');
    await expect(meta).not.toContainText('사이트 규칙 미검사');
    await expectMetaFits(page, testId);
    await page.screenshot({ path: test.info().outputPath(`${testId}.png`) });
  }
});

test('23. N3 · N5 검사 기준 — 응답에 salesSite 키가 없으면 판매 사이트 안내를 내지 않는다(출력 규격은 그대로)', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await openLiveN5(page, {});
  await expect(page.getByTestId('aplus-live-job-meta')).toContainText('출력 규격: 아마존 A+');
  await expect(page.getByTestId('aplus-live-job-meta-sales-site-unset')).toHaveCount(0);
});
