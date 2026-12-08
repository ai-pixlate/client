import { type Page, expect, test } from '@playwright/test';

import { enableN5OverlapJudgement } from './helpers/n5-overlap-switch';
import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 저장 전 확인창(Figma 1313:12384 · F-CFM-09) · 렌더 안 된 section 선택 · 겹침 진단(Mock 전용).
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 1920, height: 1080 } });
// 겹침 판정은 v1.2.0 운영에서 꺼져 있다(lib/n5/overlap-release.ts) — 이 spec 은 겹침 경고 · 확인창 겹침 항목도 보므로 Mock 스위치를 켠다
test.beforeEach(({ page }) => enableN5OverlapJudgement(page));

const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!;

const confirmPosts = (page: Page) => {
  const list: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/confirm')) list.push(r.url());
  });
  return list;
};

test('확인 항목이 없으면 확인창 없이 바로 확정한다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-clean' });
  const posts = confirmPosts(page);
  await page.getByTestId('n5-confirm-button').click();
  await expect(page.getByTestId('n5-review-dialog')).toHaveCount(0);
  await expect.poll(() => posts.length).toBe(1);
});

test('확인창 — Figma 구조·실제 데이터 집계, 돌아가기는 요청 없음, 확인하고 저장은 confirm 1회', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-errors' });
  const posts = confirmPosts(page);
  const button = page.getByTestId('n5-confirm-button');
  await button.click();

  const dialog = page.getByTestId('n5-review-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(dialog.getByRole('heading', { name: '확인할 항목이 있습니다' })).toBeVisible();
  await expect(dialog).toContainText('해결되지 않은 항목이 남아 있습니다.');
  // Figma 1657:10490 문구 — 하단 안내 · [돌아가서 확인하기] · [저장하러 가기]
  await expect(dialog).toContainText('저장하러 가기를 누르면 그대로 최종 렌더링 단계로 이동합니다.');
  await expect(page.getByTestId('n5-review-cancel')).toHaveText('돌아가서 확인하기');
  await expect(page.getByTestId('n5-review-continue')).toHaveText('저장하러 가기');
  await expect(page.getByTestId('n5-review-group-verification-failed').locator('h3')).toHaveText('검사 실패');

  // 이 fixture 의 항목은 두 종류로 나눠 본다.
  // - 일반 확인 항목 9건(규제 · 검사 실패 · 번역 실패 · 실행 실패 — 769c332 · 2026-11-29 규제 경고를 블록 단위로 세면서 10 → 9)
  // - 실제 겹침 1건 — Section2 의 긴 caution(9104, 저장 박스 y150 h120)이 자동 높이 판정으로 5줄 ≈256px 이 되어 아래 9112(y300)와 겹친다.
  //   겹침 확인 항목(c62390e · PM 12-01) 도입 뒤 생긴 항목이며 글꼴(로컬 · CDN Pretendard)과 무관하게 같은 측정값이다. 아래 별도 테스트가 명시적으로 검증한다.
  const generalIssues = dialog.locator('[data-testid^="n5-review-group-"]:not([data-testid="n5-review-group-overlap"]) [data-review-issue]');
  const overlapIssues = page.getByTestId('n5-review-group-overlap').locator('[data-review-issue]');
  await expect(generalIssues).toHaveCount(9);
  await expect(overlapIssues).toHaveCount(1);
  // geometry — 6건 이상이다. 정책(a56dcca): 6건 이상이면 목록을 5번째 항목까지 보이는 높이로 제한하고 목록만 스크롤한다. 모달 높이는 내용에 맞추고(최대 710), 화면 가운데에 둔다.
  await expect(dialog.locator('[data-review-issue]')).toHaveCount(10);
  const d = await box(page, 'n5-review-dialog');
  const viewport = page.viewportSize()!;
  expect(Math.round(d.width)).toBe(518);
  expect(Math.round(d.x)).toBe(Math.round((viewport.width - 518) / 2));
  expect(d.height).toBeLessThanOrEqual(710);
  expect(Math.abs(d.y + d.height / 2 - viewport.height / 2)).toBeLessThanOrEqual(1);
  // 목록만 스크롤 — 모달 자체는 넘치지 않고, 6번째 항목부터 목록 아래로 가려진다
  const list = page.getByTestId('n5-review-list');
  const scroll = await list.evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
  expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight);
  expect(await dialog.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  const listBox = await box(page, 'n5-review-list');
  const issueBoxes = await dialog.locator('[data-review-issue]').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().bottom));
  expect(issueBoxes[4]).toBeLessThanOrEqual(listBox.y + listBox.height);
  expect(issueBoxes[5]).toBeGreaterThan(listBox.y + listBox.height);
  // 제목·버튼은 밀리지 않고 화면 안에 있다
  await expect(dialog.getByRole('heading', { name: '확인할 항목이 있습니다' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('n5-review-continue')).toBeInViewport({ ratio: 1 });
  const cancelBox = await box(page, 'n5-review-cancel');
  const continueBox = await box(page, 'n5-review-continue');
  expect(Math.round(cancelBox.height)).toBe(45);
  expect(Math.round(continueBox.x - (cancelBox.x + cancelBox.width))).toBe(12);
  expect(Math.round(cancelBox.width + continueBox.width + 12)).toBe(454);
  await page.screenshot({ path: test.info().outputPath('n5-review-dialog.png') });

  // 집계 — fixture: 규제 2(블록 단위 — 9101 금지·조건부 한 블록 + 기본 9112), 검사 실패 2(9111·9103), 번역 실패 2(9111 + 기본 9107), 실행 실패 3(501 렌더·인페인팅, 505 렌더). 강제 용어(9102)는 세지 않는다
  await expect(page.getByTestId('n5-review-count-regulatory-warning')).toHaveText('2건');
  await expect(page.getByTestId('n5-review-count-verification-failed')).toHaveText('2건');
  await expect(page.getByTestId('n5-review-count-empty-translation')).toHaveText('2건');
  await expect(page.getByTestId('n5-review-count-execution-failed')).toHaveText('3건');
  await expect(page.getByTestId('n5-review-count-overlap')).toHaveText('1건');
  // 총건수 = 일반 9 + 실제 겹침 1
  await expect(page.getByTestId('n5-review-total')).toHaveText('10건');
  const regulatory = page.getByTestId('n5-review-group-regulatory-warning');
  await expect(regulatory).toContainText('섹션 1 -1');
  await expect(regulatory).toContainText('번역문의 표현이 금지 표현 목록에 있습니다');
  await expect(regulatory.locator('h3')).toHaveCSS('color', 'rgb(255, 106, 56)');
  await expect(page.getByTestId('n5-review-group-empty-translation')).toContainText('섹션 1 -3');
  await expect(page.getByTestId('n5-review-group-execution-failed')).toContainText('섹션 1 렌더링');
  await expect(page.getByTestId('n5-review-group-execution-failed')).toContainText('섹션 5 렌더링');
  // 위치 표기(Figma 1657:10490) — 실제 dialog DOM 의 모든 위치 줄이 「섹션 N -M」 또는 「섹션 N 단계」 형식이다
  const locations = await dialog.locator('[data-review-issue] p:first-child').allTextContents();
  expect(locations).toHaveLength(10);
  for (const text of locations) expect(text).toMatch(/^섹션 \d+ (-[1-9]\d*|렌더링|인페인팅)$/);
  expect(locations.join(' ')).not.toMatch(/Section|Block| -0/);

  // 돌아가기
  await page.getByTestId('n5-review-cancel').click();
  await expect(dialog).toHaveCount(0);
  await expect(button).toBeFocused();
  expect(posts).toEqual([]);

  // 확인하고 저장
  await button.click();
  await page.getByTestId('n5-review-continue').click();
  await expect.poll(() => posts.length).toBe(1);
  await expect(page.getByText('번역이 완료되었습니다.')).toBeVisible({ timeout: 10_000 });
});

// 이 spec 은 section 상태 표시만 본다. 왼쪽 section 배경 클릭 뒤 우측 패널이 움직이지 않는 것(PM 확정)은
// e2e/n5-selection-chrome-panel-scroll.spec.ts 가 맡는다 — 여기서 패널 이동·viewport 진입을 기대하지 않는다.
test('n5-errors fixture 의 실제 겹침 — 9104 ↔ 9112 를 양쪽 칸 · 확인창 한 번으로 알리고, 확인하면 확정한다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-errors' });
  // 판정이 끝난 뒤 본다(판정 중에는 이전 표시를 유지한다)
  for (const id of [9104, 9112]) {
    await expect(page.getByTestId(`n5-block-row-item-${id}`)).toHaveAttribute('data-fit-state', 'completed', { timeout: 30_000 });
    await expect(page.getByTestId(`n5-block-row-item-${id}`).getByTestId('n5-cell-failure-overlap')).toHaveText('다른 요소와 겹칩니다');
  }
  // 저장 박스(9104 y150 h120 · 9112 y300)끼리는 떨어져 있다 — 자동 높이 판정 박스(9104 5줄)로만 겹친다
  const lines = await page
    .locator('[data-typeset-render="9104"]')
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    });
  expect(lines).toBeGreaterThan(2); // 120px 박스(2줄 높이)를 넘는다

  const posts = confirmPosts(page);
  await page.getByTestId('n5-confirm-button').click();
  const dialog = page.getByTestId('n5-review-dialog');
  await expect(dialog).toBeVisible();
  const group = page.getByTestId('n5-review-group-overlap');
  await expect(page.getByTestId('n5-review-count-overlap')).toHaveText('1건');
  await expect(group.locator('[data-review-issue]')).toHaveCount(1);
  await expect(group.locator('[data-review-issue] p:first-child')).toHaveText('섹션 2 -2');
  await expect(group).toContainText('겹친 채 결과물에 들어갑니다(겹친 곳: 섹션 2 -3).');
  // 겹침은 확정을 막지 않는다 — 확인하면 confirm 1회
  await page.getByTestId('n5-review-continue').click();
  await expect.poll(() => posts.length).toBe(1);
});

test('렌더 대기 section을 누르면 그 section이 선택되고, 우측 그 section의 상태가 렌더 대기다', async ({ page }) => {
  await reachN5(page);
  await page.getByTestId('n5-fit-height').click();
  const slice = await box(page, 'n5-slice-translated-504');
  await page.mouse.click(slice.x + slice.width * 0.8, slice.y + slice.height * 0.9);

  await expect(page.getByTestId('n5-section-selected-tag')).toHaveText('Section4');
  await expect(page.getByTestId('n5-section-tag-4')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-testid^="n5-block-row-"][aria-pressed="true"]')).toHaveCount(0);
  const progress = page.getByTestId('n5-section-status-4-progress');
  await expect(progress).toHaveText('렌더 대기 중');
  await expect(progress.locator('span')).toHaveCSS('color', 'rgb(23, 23, 23)'); // 오류 색이 아니다
  await expect(page.getByTestId('n5-section-header-4').getByTestId('n5-canvas-section-status-failed')).toHaveCount(0);
});

test('렌더 진행·실패·제외 section도 우측에 각자 상태가 보이고, 실패는 원본을 보인다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-errors' });
  await page.getByTestId('n5-fit-height').click();

  const click = async (id: number) => {
    const s = await box(page, `n5-slice-translated-${id}`);
    await page.mouse.click(s.x + s.width * 0.8, s.y + s.height * 0.95);
  };

  // 상태 표시만 본다 — 패널 이동은 selection 전용 spec 이 맡는다
  await click(504);
  await expect(page.getByTestId('n5-section-tag-4')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('n5-section-status-4-progress')).toHaveText('렌더링 중');

  await click(505);
  await expect(page.getByTestId('n5-section-tag-5')).toHaveAttribute('aria-pressed', 'true');
  const failed = page.getByTestId('n5-section-header-5').getByTestId('n5-canvas-section-status-failed');
  await expect(failed).toContainText('실행 실패');
  await expect(failed).toContainText('렌더링');
  await expect(page.getByTestId('n5-section-header-5').getByTestId('n5-canvas-section-status-render-retry')).toBeEnabled(); // retryable=true 실패 — API-JOB-06 으로 다시 시도할 수 있다
  await expect(page.getByTestId('n5-slice-translated-505')).toHaveCSS('background-image', /505-original/);

  await click(503);
  await expect(page.getByTestId('n5-section-tag-3')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('n5-section-status-3-progress')).toHaveText('제외된 섹션');
});

test('겹침 진단 — 어떤 block이 어디서 겹치는지 보이고 실제 선택은 바뀌지 않는다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-overlap' });
  const hud = page.getByTestId('n5-overlap-hud');
  await expect(hud).toContainText('block을 선택하세요');

  await page.getByTestId('n5-block-pin-9102').click();
  const label = page.getByTestId('n5-overlap-label-9111');
  await expect(label).toContainText('Block 2 ↔ Block 3');
  // 겹침은 화면 박스(Auto Height 표시 포함) 기준이다 — 폭은 fixture 그대로 300, 높이는 아래 area 검증이 화면 박스로 확인한다
  await expect(label).toContainText(/겹침 300 × \d+(\.\d+)? px/);
  await expect(page.getByTestId('n5-overlap-block-9111')).toHaveCSS('border-top-style', 'dashed');
  await expect(page.getByTestId('n5-overlap-block-9111')).toHaveCSS('pointer-events', 'none');

  // 겹침은 BE 와 같은 자동 높이 판정 박스(글 줄 상자 높이 · 0.5px 규칙 없음) 기준이다(2026-12-01 합의). 점선 상자가 상대 블록의 판정 박스다.
  // 위치 · 폭은 논리 박스와 같고 높이만 글 높이로 바뀐다 — 그래서 겹친 높이는 논리 박스(클릭 영역) 교차보다 작을 수 있다
  const area = await box(page, 'n5-overlap-area-9111');
  const selected = await box(page, 'n5-block-overlay-9102');
  const other = await box(page, 'n5-block-overlay-9111');
  const judged = await box(page, 'n5-overlap-block-9111');
  expect(Math.round(judged.x)).toBe(Math.round(other.x));
  expect(Math.round(judged.y)).toBe(Math.round(other.y));
  expect(Math.round(judged.width)).toBe(Math.round(other.width));
  expect(Math.round(area.x)).toBe(Math.round(Math.max(selected.x, judged.x)));
  expect(Math.round(area.y)).toBe(Math.round(Math.max(selected.y, judged.y)));
  expect(Math.round(area.width)).toBe(Math.round(judged.width));
  expect(area.height).toBeGreaterThan(0);
  expect(area.y + area.height).toBeLessThanOrEqual(judged.y + judged.height + 1);
  console.log(`[overlap] 논리 박스 높이 ${other.height.toFixed(2)} · 판정 박스 높이 ${judged.height.toFixed(2)} · 겹침 높이 ${area.height.toFixed(2)}(화면 px)`);
  await page.screenshot({ path: test.info().outputPath('n5-overlap.png') });

  // hit testing은 그대로 — 겹친 영역을 누르면 DOM 순서대로 위에 있는 block이 잡힌다
  await page.mouse.click(area.x + area.width / 2, area.y + area.height / 2);
  await expect(page.getByTestId('n5-block-row-9111')).toHaveAttribute('aria-pressed', 'true');
});

test('겹침 진단은 Mock 시나리오 없이는 보이지 않는다', async ({ page }) => {
  await reachN5(page);
  await page.getByTestId('n5-block-pin-9102').click();
  await expect(page.getByTestId('n5-overlap-hud')).toHaveCount(0);
});

// ── 확인창에서 돌아온 뒤 저장 버튼 위 안내(Figma 1702:11583 「저장 차단 안내」 · 2026-11-30 로컬 검수) ──────────
test('[돌아가서 확인하기] 뒤 — 남은 항목이 [저장하러 가기] 바로 위에 보이고, 해결하면 그 줄이 사라진다(버튼은 막지 않는다)', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-clean' });
  const posts = confirmPosts(page);
  const editor = page.getByTestId('n5-block-editor-9101');
  const saved = await editor.inputValue();
  await editor.fill('Unsaved draft — review notice');
  const notice = page.getByTestId('n5-confirm-check-notice');
  await expect(notice).toHaveCount(0); // 확인창을 거치기 전에는 없다

  await page.getByTestId('n5-confirm-button').click();
  await expect(page.getByTestId('n5-review-dialog')).toBeVisible();
  await page.getByTestId('n5-review-cancel').click();
  await expect(page.getByTestId('n5-review-dialog')).toHaveCount(0);

  const row = page.getByTestId('n5-confirm-issue-row-unsaved-translation-9101');
  await expect(row).toBeVisible();
  await expect(row).toContainText('섹션 1 -1');
  await expect(row).toContainText('저장되지 않은 번역문');
  await expect(row).toContainText('이전에 저장된 문장으로 들어갑니다.');
  // 안내는 버튼 바로 위(12)에 있고 버튼과 겹치지 않는다 · 버튼은 그대로 누를 수 있다(확인 후 진행할 수 있는 항목)
  const noticeBox = await box(page, 'n5-confirm-check-notice');
  const buttonBox = await box(page, 'n5-confirm-button');
  expect(Math.round(buttonBox.y - (noticeBox.y + noticeBox.height))).toBe(12);
  await expect(notice).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('n5-confirm-button')).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath('n5-review-returned-notice-1920x1080.png') });

  // 해결 — 초안을 서버 문장으로 되돌리면 항목이 사라지고 안내도 사라진다
  await editor.fill(saved);
  await expect(row).toHaveCount(0);
  await expect(notice).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('저장 버튼 위 안내가 길면 높이 68 안에서만 스크롤하고(마우스를 올린 동안 기존 얇은 스크롤바) 버튼·화면을 밀거나 가리지 않는다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-clean' });
  const buttonBefore = await box(page, 'n5-confirm-button');
  const editors = page.locator('[data-testid^="n5-block-editor-"]:not([readonly])');
  const count = Math.min(await editors.count(), 8);
  expect(count).toBeGreaterThanOrEqual(5);
  for (let i = 0; i < count; i++) await editors.nth(i).fill(`Unsaved draft ${i} — long notice`);
  await page.getByTestId('n5-confirm-button').click();
  await expect(page.getByTestId('n5-review-dialog')).toBeVisible();
  await page.getByTestId('n5-review-cancel').click();
  const notice = page.getByTestId('n5-confirm-check-notice');
  await expect(notice.locator('[data-testid^="n5-confirm-issue-row-"]')).toHaveCount(count);
  await expect(notice).toHaveClass(/pix-hover-scroll/);
  const size = await notice.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
  expect(size.client).toBeLessThanOrEqual(68);
  expect(size.scroll).toBeGreaterThan(size.client);
  // 버튼 자리는 그대로이고 안내와 겹치지 않는다
  const buttonAfter = await box(page, 'n5-confirm-button');
  const noticeBox = await box(page, 'n5-confirm-check-notice');
  expect(buttonAfter.y + buttonAfter.height).toBeCloseTo(buttonBefore.y + buttonBefore.height, 0);
  expect(noticeBox.y + noticeBox.height).toBeLessThanOrEqual(buttonAfter.y);
  // 마우스를 올리면 스크롤바가 보이고 휠로 안내만 스크롤된다
  const thumb = () => notice.evaluate((el) => getComputedStyle(el).getPropertyValue('--pix-hover-scrollbar-thumb').trim());
  await page.mouse.move(5, 5);
  expect(await thumb()).not.toBe('#999');
  await page.mouse.move(noticeBox.x + noticeBox.width / 2, noticeBox.y + noticeBox.height / 2);
  expect(await thumb()).toBe('#999');
  await page.mouse.wheel(0, 200);
  await expect.poll(() => notice.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.screenshot({ path: test.info().outputPath('n5-long-notice-1920x1080.png') });
});
