import { type Page, expect, test } from '@playwright/test';

// ─────────────────────────────────────────────────────────────────
// N5 A+ 모듈 검수 개발 화면(/spike/aplus-render?view=review, dev 전용 — Figma 1816:36057 · 1860:42908 · 1860:47056 · 1860:41897).
// 로컬 편집·배치 조정만 한다 — 저장·규제 재검사 API 를 부르지 않는다. 오류·근거 표시는 FE 개발용 데이터(DEV-3)로만 본다.
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 1920, height: 1080 } });

const open = (page: Page, fixture: string) => page.goto(`/spike/aplus-render?view=review&fixture=${fixture}`);
const hit = (page: Page, key: string) => page.getByTestId(`aplus-review-hit-${key}`);
const row = (page: Page, key: string) => page.getByTestId(`aplus-review-field-${key}`);
const editor = (page: Page, key: string) => page.getByTestId(`aplus-review-editor-${key}`);
const renderText = (page: Page, slot: number, field: string) =>
  page.getByTestId(`aplus-review-canvas-${slot}`).locator(`[data-aplus-render-root] [data-aplus-el="text:${field}"]`);

/** 렌더 좌표(970×300) — 글 요소의 style 값(화면 배율과 무관) */
async function renderBox(page: Page, slot: number, field: string) {
  return renderText(page, slot, field).evaluate((el) => {
    const s = (el as HTMLElement).style;
    return { x: parseFloat(s.left), y: parseFloat(s.top), w: parseFloat(s.width), h: parseFloat(s.height), font: parseFloat(s.fontSize) };
  });
}

async function dragBy(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 3 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 3 });
  await page.mouse.up();
}

function recordWrites(page: Page) {
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && r.resourceType() !== 'document') writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  return writes;
}

test('1. 실제 AI fixture(GS-01) 모듈 검수 화면 — 원본 규격 N5 헤더·패널 구조, 모듈 6개와 칸 목록', async ({ page }) => {
  await open(page, 'GS-01');
  await expect(page.getByTestId('job-header-title')).toHaveText('번역 결과 검수');
  await expect(page.getByRole('heading', { name: '번역문 확인 및 수정' })).toBeVisible();
  await expect(page.getByTestId('n5-view-mode-toggle')).toBeVisible();
  await expect(page.getByTestId('n5-zoom-controls')).toBeVisible();
  await expect(page.getByTestId('aplus-review-job-tags')).toContainText('작업 데이터 없음');
  for (const [slot, n] of [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [7, 6]]) {
    await expect(page.getByTestId(`aplus-review-module-tag-${slot}`)).toHaveText(`Module${n}`);
  }
  await expect(page.getByTestId('aplus-review-empty-slots')).toContainText('빈 구성 자리 6');
  await expect(page.getByTestId('aplus-review-group-2').locator('[data-testid^="aplus-review-field-"]')).toHaveCount(4);
  await expect(page.getByTestId('aplus-review-confirm-aplus-dev:slot2/headline')).toBeDisabled();
  await expect(page.getByTestId('aplus-review-save')).toBeDisabled();
  // 실행 취소·다시 실행은 노출하지 않는다(PM 보류)
  await expect(page.getByRole('button', { name: /실행 취소|되돌리기/ })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('N5-aplus-GS-01-default.png') });
});

test('2. 편집용 번호 배지는 결과물 밖 UI 레이어에 있고 템플릿 장식(체크 원·번호 원)과 겹치지 않는다', async ({ page }) => {
  for (const [fixture, slot, deco] of [['GS-01', 2, 'check'], ['DEV-3', 6, 'number']] as const) {
    await open(page, fixture);
    const canvas = page.getByTestId(`aplus-review-canvas-${slot}`);
    const root = canvas.locator('[data-aplus-render-root]');
    await expect(root).toBeVisible();
    // 결과물(렌더 루트)에는 배지·선택 테두리·손잡이가 없다
    await expect(root.locator('[data-testid^="aplus-review-badge-"], [data-testid="aplus-review-selection-frame"], [data-testid^="aplus-review-handle-"]')).toHaveCount(0);
    const decos = await root.locator(`[data-aplus-el^="${deco}:"]`).evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })));
    expect(decos.length).toBeGreaterThan(0);
    const badges = await page.getByTestId(`aplus-review-ui-layer-${slot}`).locator('[data-testid^="aplus-review-badge-"]').evaluateAll((els) =>
      els.map((e) => (e.firstElementChild as HTMLElement).getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })),
    );
    for (const b of badges) for (const d of decos) expect(b.x < d.x + d.w && d.x < b.x + b.w && b.y < d.y + d.h && d.y < b.y + b.h, `${fixture} 배지·장식 겹침`).toBe(false);
  }
  await page.screenshot({ path: test.info().outputPath('N5-aplus-DEV-3-badges.png') });
});

test('3. 슬롯 선택 연동 · 끌기 이동 · 손잡이 크기 조정 · [+] — 렌더 좌표(970×300)에 반영되고 배율과 무관하다', async ({ page }) => {
  const writes = recordWrites(page);
  await open(page, 'GS-01');
  const key = 'aplus-dev:slot2/items[1].title';
  await hit(page, key).click();
  await expect(row(page, key)).toHaveAttribute('data-selected', 'true');
  await expect(row(page, key)).toBeInViewport();
  await expect(page.getByTestId('aplus-review-selection-frame')).toBeVisible();
  await expect(page.getByTestId('aplus-review-handle-e')).toBeVisible();
  // 손잡이는 좌우 두 개(폭만)
  await expect(page.locator('[data-testid^="aplus-review-handle-"]')).toHaveCount(2);
  // 글 박스가 아닌 곳(캔버스 왼쪽 위 모서리)을 누르면 선택이 풀리고, 다시 고른다
  const canvas = (await page.getByTestId('aplus-review-canvas-2').boundingBox())!;
  await page.mouse.click(canvas.x + 2, canvas.y + 2);
  await expect(page.getByTestId('aplus-review-selection-frame')).toHaveCount(0);
  await hit(page, key).click();
  await expect(page.getByTestId('aplus-review-selection-frame')).toBeVisible();
  await expect(page.getByTestId('n5-font-scale-toolbar')).toBeVisible();
  // 오른쪽에서 고르면 왼쪽이 강조된다
  await editor(page, 'aplus-dev:slot7/body').focus();
  await expect(hit(page, 'aplus-dev:slot7/body')).toHaveAttribute('data-selected', 'true');
  await expect(page.getByTestId('aplus-review-module-tag-7')).toHaveAttribute('aria-pressed', 'true');

  // 100% — 끌어서 이동(+40, +10 화면 px = 렌더 px)
  await hit(page, key).click();
  const before = await renderBox(page, 2, 'items[1].title');
  const h = (await hit(page, key).boundingBox())!;
  await dragBy(page, { x: h.x + h.width / 2, y: h.y + h.height / 2 }, -40, 10);
  await expect.poll(() => renderBox(page, 2, 'items[1].title')).toMatchObject({ x: before.x - 40, y: before.y + 10, w: before.w });
  // 손잡이(e) — 폭만 줄고 글자 크기는 그대로
  const e = (await page.getByTestId('aplus-review-handle-e').boundingBox())!;
  await dragBy(page, { x: e.x + e.width / 2, y: e.y + e.height / 2 }, -60, 0);
  await expect.poll(async () => (await renderBox(page, 2, 'items[1].title')).w).toBe(before.w - 60);
  expect((await renderBox(page, 2, 'items[1].title')).font).toBe(before.font);
  // [+] — 영역과 글자가 같은 비율(1.05)
  await page.getByTestId('n5-font-scale-increase').click();
  await expect.poll(async () => (await renderBox(page, 2, 'items[1].title')).font).toBeCloseTo(before.font * 1.05, 5);
  await expect(page.getByTestId(`aplus-review-unsaved-${key}`)).toContainText('배치 조정');

  // 50% — 같은 화면 거리(−40px)는 렌더 좌표로 −80
  for (let i = 0; i < 5; i += 1) await page.getByTestId('n5-zoom-out').click();
  await expect(page.getByTestId('n5-zoom-value')).toHaveValue('50');
  const at50 = await renderBox(page, 2, 'items[1].title');
  const frame = (await page.getByTestId('aplus-review-selection-frame').boundingBox())!;
  const canvasRoot = (await page.getByTestId('aplus-review-canvas-2').locator('[data-aplus-render-root]').boundingBox())!;
  // 선택 테두리(화면) = 렌더 상자 × 0.5 + 여백 12
  expect(Math.round(frame.x - canvasRoot.x)).toBe(Math.round(at50.x * 0.5 - 12));
  const h2 = (await hit(page, key).boundingBox())!;
  await dragBy(page, { x: h2.x + h2.width / 2, y: h2.y + h2.height / 2 }, -40, 0);
  await expect.poll(async () => (await renderBox(page, 2, 'items[1].title')).x).toBeCloseTo(at50.x - 80, 5);
  expect(writes).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('N5-aplus-GS-01-adjust-50.png') });
});

test('4. 번역문 오류·원문 오류·번역 근거 표시(개발용 데이터) — 오류 위치 구분 · 다중 출처 · 근거 링크', async ({ page }) => {
  await open(page, 'DEV-3');
  const k = 'aplus-dev:slot6/items[0].body';
  await row(page, k).scrollIntoViewIfNeeded();
  // 번역문 쪽: 칩 · 사유 · 검사하지 못했습니다 · 개발용 표시
  await expect(page.getByTestId(`aplus-review-translation-signals-${k}`)).toContainText('금지 표현');
  await expect(page.getByTestId(`aplus-review-translation-signals-${k}`)).toContainText('조건부 규제');
  // 섹션 방식과 같은 SignalRows — 배지마다 한 줄 · 점 없음 · 회색 입력 칸 밖(위) · 금지=주황 / 조건부=회색
  const rows = page.locator(`[data-testid="aplus-review-signal-${k}-prohibited_expression"]`);
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator('span').first()).toHaveCSS('color', 'rgb(255, 106, 56)');
  await expect(rows.nth(0).locator('p')).toHaveCSS('color', 'rgb(255, 106, 56)');
  await expect(rows.nth(1).locator('span').first()).toHaveCSS('background-color', 'rgb(245, 245, 245)');
  await expect(rows.nth(1).locator('span').first()).toHaveCSS('color', 'rgb(23, 23, 23)');
  await expect(rows.nth(1).locator('p')).toHaveCSS('color', 'rgb(112, 112, 112)');
  await expect(rows.locator('.rounded-full')).toHaveCount(0);
  await expect(page.getByTestId(`aplus-review-translation-signals-${k}`)).not.toContainText('번역문:');
  const signalBox = (await page.getByTestId(`aplus-review-translation-signals-${k}`).boundingBox())!;
  const cardTop = await editor(page, k).evaluate((el) => el.parentElement!.getBoundingClientRect().top);
  expect(signalBox.y + signalBox.height).toBeLessThanOrEqual(cardTop);
  await expect(page.getByTestId(`aplus-review-verify-failed-${k}`)).toContainText('검사하지 못했습니다');
  await expect(page.getByTestId(`aplus-review-dev-annotation-${k}`)).toContainText('AI 판정·검사 결과 아님');
  // 원문 쪽: 출처 2개 · 카드마다 다른 칩(번역문 칩과 섞이지 않음)
  await expect(page.getByTestId(`aplus-review-source-signals-${k}-0`)).toHaveText('조건부 규제');
  await expect(page.getByTestId(`aplus-review-source-signals-${k}-1`)).toHaveText('OCR 신뢰도 낮음');
  await expect(page.getByTestId(`aplus-review-source-${k}-0`)).toContainText('[개발용 예시 원문 1]');
  await page.screenshot({ path: test.info().outputPath('N5-aplus-DEV-3-errors.png') });
  // 근거 펼치기 — 1차 번역 · 번역근거 · [보기](주소가 있을 때만)
  await page.getByTestId(`aplus-review-source-toggle-${k}-0`).click();
  await page.getByTestId(`aplus-review-source-toggle-${k}-1`).click();
  await expect(page.getByTestId(`aplus-review-source-detail-${k}-0`)).toContainText('1차 번역');
  await expect(page.getByTestId(`aplus-review-source-detail-${k}-0`)).toContainText('[개발용 예시 근거]');
  await expect(page.getByTestId(`aplus-review-evidence-link-${k}-0`)).toHaveAttribute('target', '_blank');
  await expect(page.getByTestId(`aplus-review-evidence-link-${k}-1`)).toHaveCount(0);
  await expect(page.getByTestId(`aplus-review-source-detail-${k}-1`)).toContainText('데이터 미확보');
  await expect(page.getByTestId(`aplus-review-source-toggle-${k}-0`)).toHaveText('원문만 보기 ⌃');
  await page.getByTestId(`aplus-review-source-${k}-1`).scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('N5-aplus-DEV-3-evidence.png') });
  // 실제 AI fixture 에는 표시 데이터를 붙이지 않는다
  await open(page, 'GS-01');
  await expect(page.locator('[data-testid^="aplus-review-translation-signals-"]')).toHaveCount(0);
  await expect(page.locator('[data-testid^="aplus-review-dev-annotation-"]')).toHaveCount(0);
});

test('5. 로컬 번역문 수정과 렌더 반영 · 번역 전 대조용 원본(스크롤 기억)', async ({ page }) => {
  const writes = recordWrites(page);
  await open(page, 'GS-01');
  const k = 'aplus-dev:slot2/items[1].title';
  await editor(page, k).fill('#SPF50+ PA++++ edited locally');
  await expect(renderText(page, 2, 'items[1].title')).toHaveText('#SPF50+ PA++++ edited locally');
  await expect(page.getByTestId(`aplus-review-chars-${k}`)).toContainText('29자');
  await editor(page, k).fill('A very long benefit line that keeps going well beyond the bullet row height to force a real visual overflow in the module');
  await expect(page.getByTestId(`aplus-review-overflow-${k}`)).toContainText('글자가 넘칩니다');
  expect(writes).toEqual([]);

  const translated = page.getByTestId('aplus-review-scroll-translated');
  await translated.evaluate((el) => (el.scrollTop = 600));
  await page.getByTestId('n5-view-mode-original').click();
  await expect(page.getByTestId('aplus-review-original-viewer')).toContainText('N3 포함 섹션 목록·원본 이미지 미확보');
  await expect(page.getByTestId('aplus-review-original-viewer')).toContainText('A+ 결과와 위치를 맞추지 않습니다');
  await page.screenshot({ path: test.info().outputPath('N5-aplus-GS-01-original.png') });
  await page.getByTestId('n5-view-mode-translated').click();
  expect(await translated.evaluate((el) => el.scrollTop)).toBe(600);
});

test('6. 모듈 선택 연동 — 왼쪽 모듈 ↔ 오른쪽 검수 묶음으로 옮기고, 다른 모듈의 칸 선택은 푼다 · 작업을 바꾸면 보기 위치 · 배율이 처음으로', async ({ page }) => {
  await open(page, 'GS-01');
  // 왼쪽 마지막 모듈 태그 → 오른쪽 그 묶음이 보인다
  await page.getByTestId('aplus-review-module-tag-7').scrollIntoViewIfNeeded();
  await page.getByTestId('aplus-review-module-tag-7').click();
  await expect(page.getByTestId('aplus-review-group-tag-7')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('aplus-review-group-7')).toBeInViewport();
  // 오른쪽 첫 묶음 태그 → 왼쪽 그 모듈이 보인다
  const firstSlot = await page.locator('[data-testid^="aplus-review-group-tag-"]').first().getAttribute('data-testid');
  const slot = Number(firstSlot!.replace('aplus-review-group-tag-', ''));
  await page.getByTestId(`aplus-review-group-tag-${slot}`).click();
  await expect(page.getByTestId(`aplus-review-module-${slot}`)).toBeInViewport();

  // 칸을 고른 뒤 다른 모듈을 고르면 칸 선택이 풀린다(같은 모듈이면 그대로)
  const key = 'aplus-dev:slot2/items[1].title';
  await hit(page, key).scrollIntoViewIfNeeded();
  await hit(page, key).click();
  await expect(row(page, key)).toHaveAttribute('data-selected', 'true');
  await page.getByTestId('aplus-review-group-tag-2').click();
  await expect(row(page, key)).toHaveAttribute('data-selected', 'true');
  await page.getByTestId('aplus-review-group-tag-7').click();
  await expect(row(page, key)).not.toHaveAttribute('data-selected', 'true');
  await expect(page.getByTestId('aplus-review-selection-frame')).toHaveCount(0);

  // 작업 변경 — 두 보기의 스크롤 · 배율이 이전 작업 값으로 남지 않는다
  const translated = page.getByTestId('aplus-review-scroll-translated');
  await translated.evaluate((el) => (el.scrollTop = 600));
  await page.getByTestId('n5-zoom-out').click();
  await expect(page.getByTestId('n5-zoom-value')).not.toHaveValue('100');
  const other = await page.getByTestId('aplus-review-fixture').locator('option').nth(1).getAttribute('value');
  await page.getByTestId('aplus-review-fixture').selectOption(other!);
  await expect(page.getByTestId('n5-zoom-value')).toHaveValue('100');
  expect(await page.getByTestId('aplus-review-scroll-translated').evaluate((el) => el.scrollTop)).toBe(0);
});

test('A+ 겹침(PM 12-02) — 같은 모듈 글 위로 옮기면 두 칸에 「다른 글자와 겹칩니다」, 다른 모듈 칸은 판정하지 않는다', async ({ page }) => {
  const writes = recordWrites(page);
  await open(page, 'GS-01');
  const moving = 'aplus-dev:slot2/items[1].title';
  const target = 'aplus-dev:slot2/items[0].title';
  await expect(row(page, moving)).toBeVisible();
  await expect(page.getByTestId(`aplus-review-overlap-${moving}`)).toHaveCount(0);
  await expect(page.getByTestId(`aplus-review-overlap-${target}`)).toHaveCount(0);
  const otherModuleOverlaps = page.getByTestId('aplus-review-group-3').locator('[data-testid^="aplus-review-overlap-"]');
  const otherBefore = await otherModuleOverlaps.count();

  // 끌어서 같은 모듈의 다른 글 자리로(100% — 화면 px = 렌더 px). 구역(regions) 밖이어도 970×300 안이면 옮겨진다
  await hit(page, moving).click();
  const from = await renderBox(page, 2, 'items[1].title');
  const to = await renderBox(page, 2, 'items[0].title');
  const h = (await hit(page, moving).boundingBox())!;
  await dragBy(page, { x: h.x + h.width / 2, y: h.y + h.height / 2 }, to.x - from.x, to.y - from.y);
  await expect.poll(() => renderBox(page, 2, 'items[1].title')).toMatchObject({ x: to.x, y: to.y });

  await expect(page.getByTestId(`aplus-review-overlap-${moving}`)).toHaveText('다른 글자와 겹칩니다');
  await expect(page.getByTestId(`aplus-review-overlap-${target}`)).toHaveText('다른 글자와 겹칩니다');
  // 원본 규격 겹침 문구는 쓰지 않는다 · 겹침은 넘침(경계)과 따로다
  await expect(row(page, moving)).not.toContainText('다른 요소와 겹칩니다');
  await expect(page.getByTestId(`aplus-review-overflow-${moving}`)).toHaveCount(0);
  // 다른 모듈(같은 렌더 좌표를 쓰는 slot 3)의 칸은 이 겹침으로 판정되지 않는다
  await expect(otherModuleOverlaps).toHaveCount(otherBefore);
  expect(writes).toEqual([]);
});

test('필수 칸 공란(F-CH-10 · F-CFM-09) — 규격의 필수 글 칸만 경고·차단하고, 채우면 풀린다', async ({ page }) => {
  const writes = recordWrites(page);
  await open(page, 'GS-01');
  const save = page.getByTestId('aplus-review-save');
  const key = 'aplus-dev:slot2/headline';
  const optional = page.locator('[data-testid^="aplus-review-editor-aplus-dev:slot3/"]');
  const warning = page.getByTestId(`aplus-review-required-empty-${key}`);
  await expect(page.locator('[data-testid^="aplus-review-required-empty-"]')).toHaveCount(0);
  await expect(save).not.toHaveAttribute('data-blocked', /.+/);

  // 비우면 칸 안 왼쪽 아래 경고([확인]과 같은 줄 · 확인 자리 그대로) + 하단 사유 + 차단
  const confirm = page.getByTestId(`aplus-review-confirm-${key}`);
  await editor(page, key).scrollIntoViewIfNeeded();
  const before = (await confirm.boundingBox())!;
  await editor(page, key).fill('   ');
  await expect(warning).toHaveText('필수 칸이 비어 있습니다');
  await expect(warning).toHaveAttribute('data-source', 'draft');
  await expect(warning.locator('p')).toHaveCSS('color', 'rgb(255, 106, 56)');
  const after = (await confirm.boundingBox())!;
  expect(after.x).toBe(before.x);
  const warn = (await warning.boundingBox())!;
  expect(warn.x).toBeLessThan(after.x);
  expect(Math.max(warn.y, after.y)).toBeLessThan(Math.min(warn.y + warn.height, after.y + after.height));
  await expect(save).toHaveAttribute('data-blocked', 'required-empty');
  await expect(page.getByTestId(`aplus-review-block-row-${key}`)).toContainText('모듈 2 -1');
  await expect(page.getByTestId(`aplus-review-block-row-${key}`)).toContainText('필수 번역문이 비어 있습니다.');
  await editor(page, key).fill('');
  await expect(editor(page, key)).toHaveAttribute('placeholder', '번역문을 입력해 주세요.');
  await page.screenshot({ path: test.info().outputPath('N5-aplus-required-empty.png') });

  // 선택 칸은 비어도 경고하지 않는다(3A label·subheadline·body)
  for (let i = 0; i < (await optional.count()); i++) {
    const id = (await optional.nth(i).getAttribute('data-testid'))!;
    if (id.endsWith('/headline')) continue;
    if (/items/.test(id)) continue;
    await optional.nth(i).fill('');
    await expect(page.getByTestId(id.replace('editor', 'required-empty'))).toHaveCount(0);
  }

  // 채우면 풀린다
  await editor(page, key).fill('Filled headline');
  await expect(warning).toHaveCount(0);
  await expect(page.getByTestId('aplus-review-block-notice')).toHaveCount(0);
  await expect(save).not.toHaveAttribute('data-blocked', /.+/);

  await expect(save).toBeDisabled();
  expect(writes).toEqual([]);
});
