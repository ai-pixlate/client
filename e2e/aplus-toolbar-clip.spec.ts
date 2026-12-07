import { type Page, expect, test } from '@playwright/test';

import { MOCK_BRAND_ID } from '@/lib/mock-api/fixtures';
import { pickRegulatoryClass } from './helpers/n1-regulatory-class';
import { submitN1WithoutSalesSite } from './helpers/n1-sales-site-confirm';

// ─────────────────────────────────────────────────────────────────
// A+ 「글자크기」 툴바가 스크롤 영역 위에서 잘리지 않는지 — 개발 검수 화면(/spike/aplus-render?view=review)과 A+ N5(Mock).
// 맨 위 모듈의 맨 위 글 칸을 고르고, 툴바 전체가 스크롤 영역 안에 보이는지 본다. 선택 테두리 · 모듈 · 판정 좌표는 바꾸지 않는다.
// PIXLATE_TOOLBAR_CAPTURE 폴더를 주면 캡처를 남긴다(수정 전후 비교용).
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 1440, height: 900 } });
const CAPTURE = process.env.PIXLATE_TOOLBAR_CAPTURE ?? '';
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

/** 스크롤 영역 맨 위의 글 칸을 고르고 툴바 · 스크롤 영역 상자를 돌려준다 */
async function selectTopField(page: Page) {
  const scroll = page.getByTestId('aplus-review-scroll-translated');
  const hits = scroll.locator('[data-testid^="aplus-review-hit-"]');
  await expect(hits.first()).toBeVisible({ timeout: 60_000 });
  const ids = await hits.evaluateAll((els) => els.map((e) => ({ id: (e as HTMLElement).dataset.testid!, y: e.getBoundingClientRect().top })).sort((a, b) => a.y - b.y));
  const hit = page.getByTestId(ids[0].id);
  await hit.click();
  const toolbar = page.getByTestId('n5-font-scale-toolbar').first();
  await expect(toolbar).toBeVisible();
  return { id: ids[0].id, toolbar: (await toolbar.boundingBox())!, scroll: (await scroll.boundingBox())!, field: (await hit.boundingBox())! };
}

/** 툴바가 화면에 실제로 그려지는지 — 툴바 가운데 위쪽 점에서 맨 위 요소가 툴바 안쪽인지(스크롤 영역이 잘라 내면 다른 요소가 나온다) */
async function toolbarTopIsPainted(page: Page) {
  return page.getByTestId('n5-font-scale-toolbar').first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    let scroller: HTMLElement | null = el.parentElement;
    while (scroller && getComputedStyle(scroller).overflowY === 'visible') scroller = scroller.parentElement;
    const clip = scroller?.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, clipTop: clip?.top ?? 0, inside: !clip || r.top >= clip.top - 0.5 };
  });
}

async function check(page: Page, name: string) {
  const s = await selectTopField(page);
  const painted = await toolbarTopIsPainted(page);
  if (CAPTURE) await page.screenshot({ path: `${CAPTURE}/${name}.png` });
  test.info().annotations.push({ type: 'toolbar', description: `${name} ${s.id} toolbar.y=${s.toolbar.y} field.y=${s.field.y} clipTop=${painted.clipTop}` });
  expect(painted.inside, `${name}: 툴바 위쪽(${painted.top})이 스크롤 영역 위(${painted.clipTop})보다 위 — 잘림`).toBe(true);
  // 툴바와 글 칸이 겹치지 않는다(툴바는 선택 테두리 위 또는 아래에 붙는다)
  const overlap = s.toolbar.y < s.field.y + s.field.height && s.toolbar.y + s.toolbar.height > s.field.y;
  expect(overlap, `${name}: 툴바가 글 칸을 가린다`).toBe(false);
}

test('개발 검수 화면 — 모든 fixture 의 맨 위 글 칸 툴바가 잘리지 않는다(맨 위로 스크롤한 상태)', async ({ page }) => {
  for (const fixture of ['GS-01', 'GS-02', 'GS-03', 'dev-1', 'dev-2']) {
    await page.goto(`/spike/aplus-render?view=review&fixture=${fixture}`);
    await check(page, `dev-${fixture}`);
  }
});

test('개발 검수 화면 — 둘째 모듈 제목을 스크롤 영역 위 끝에 붙여 고르면 툴바가 보이도록 스크롤만 올라간다', async ({ page }) => {
  await page.goto('/spike/aplus-render?view=review&fixture=GS-01');
  const scroll = page.getByTestId('aplus-review-scroll-translated');
  const hits = scroll.locator('[data-testid^="aplus-review-hit-"]');
  await expect(hits.first()).toBeVisible({ timeout: 60_000 });
  const key = 'aplus-review-hit-aplus-dev:slot2/headline';
  const top = await scroll.evaluate((el) => el.getBoundingClientRect().top);
  const y0 = (await page.getByTestId(key).boundingBox())!.y;
  // 제목 윗변을 스크롤 영역 위 끝 8px 아래에 둔다 — 툴바(테두리 위 46px)는 스크롤 영역 밖이다
  await scroll.evaluate((el, d) => {
    el.scrollTop += d;
  }, y0 - top - 8);
  const before = await scroll.evaluate((el) => el.scrollTop);
  const field = (await page.getByTestId(key).boundingBox())!;
  // 자동 스크롤이 없는 실제 누름(locator.click 은 스스로 보이게 스크롤한다)
  await page.mouse.click(field.x + 10, field.y + field.height / 2);
  await expect(page.getByTestId('n5-font-scale-toolbar').first()).toBeVisible();
  const painted = await toolbarTopIsPainted(page);
  if (CAPTURE) await page.screenshot({ path: `${CAPTURE}/dev-scrolled.png` });
  expect(painted.inside, `툴바 위쪽(${painted.top})이 스크롤 영역 위(${painted.clipTop})보다 위 — 잘림`).toBe(true);
  // 스크롤만 움직였고(위로) 제목 칸은 그대로 선택돼 있다
  expect(await scroll.evaluate((el) => el.scrollTop)).toBeLessThan(before);
  await expect(page.locator('[data-testid^="aplus-review-handle-"]').first()).toBeVisible();
});

test('A+ N5(Mock) — 맨 위 글 칸 툴바가 잘리지 않는다', async ({ page }) => {
  test.info().setTimeout(test.info().timeout + 60_000);
  await page.addInitScript(() => window.sessionStorage.setItem('pixlate:test:aplus-live', 'enabled'));
  await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
  await page.getByPlaceholder('상품 이름을 입력해주세요').fill('A+ 툴바 확인');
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
  await page.getByTestId('n1-size-tabs').getByRole('tab', { name: '사이즈 변경' }).click();
  await submitN1WithoutSalesSite(page);
  await expect(page.getByRole('button', { name: '이대로 진행' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: '이대로 진행' }).click();
  await expect(page.getByTestId('aplus-live-review')).toBeVisible({ timeout: 30_000 });
  await check(page, 'live-n5');
});
