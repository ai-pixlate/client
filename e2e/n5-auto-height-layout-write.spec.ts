import { type Page, type Request, expect, test } from '@playwright/test';

import { MOCK_JOB_ID } from '@/lib/mock-api/fixtures';
import { enableN5GeneralHistoryForTest } from './helpers/n5-general-history';

// 보존한 일반 실행 취소·다시 실행 검증 — 12월 화면에서는 숨겼으므로 Mock 전용 스위치를 켠다(e2e/helpers/n5-general-history.ts)
test.beforeEach(async ({ page }) => {
  await enableN5GeneralHistoryForTest(page);
});

// ─────────────────────────────────────────────────────────────────
// 기본 Mock 에서의 최초 진입 Auto Height(배치는 [저장하러 가기]에서만 저장한다).
// Auto Height 표시 박스는 사용자 배치가 아니다: 진입만으로 PATCH·이력이 생기지 않고, 첫 사용자 조작의 「조작 전」은 서버 박스다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', '조판 검증은 Chromium 기준이다');
test.use({ viewport: { width: 1920, height: 1080 } });

const QA_URL = `/jobs/${MOCK_JOB_ID}?qaTypeset=1`;
const ORIGINAL_9112 = { x: 40, y: 300, w: 500, h: 80 };
type Box = { left: number; top: number; width: number; height: number };

/** Auto Height 표시 박스(조판 글 박스) — section-local 표시 px. 선택 테두리(overlay)는 서버 박스라 여기서 읽지 않는다 */
const boxOf = (page: Page, id: number) =>
  page.locator(`[data-typeset-render="${id}"]`).evaluate((el): Box => {
    const node = el as HTMLElement;
    const scale = Number(/scale\(([^)]+)\)/.exec(node.parentElement?.style.transform ?? '')?.[1] ?? 1);
    const { left, top, width, height } = node.style;
    return { left: parseFloat(left) * scale, top: parseFloat(top) * scale, width: parseFloat(width) * scale, height: parseFloat(height) * scale };
  });
const textHeight = (page: Page, id: number) =>
  page.locator(`[data-typeset-render="${id}"]`).evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().height;
  });
const lineCount = (page: Page, id: number) =>
  page.locator(`[data-typeset-render="${id}"]`).evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  });
const bottoms = (page: Page, id: number) =>
  page.evaluate((blockId) => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector(`[data-typeset-render="${blockId}"]`)!);
    const overlay = document.querySelector(`[data-typeset-render="${blockId}"]`)!; // Auto Height 표시 박스
    return { text: range.getBoundingClientRect().bottom, box: overlay.getBoundingClientRect().bottom };
  }, id);

async function expectWrapsText(page: Page, id: number) {
  await expect.poll(async () => Math.abs((await boxOf(page, id)).height - (await textHeight(page, id))), { timeout: 10_000 }).toBeLessThanOrEqual(1);
  const b = await bottoms(page, id);
  expect(b.text, `block ${id} 글 아래 끝 ≤ 박스 아래 끝`).toBeLessThanOrEqual(b.box + 1);
}

type Patch = { blockId: number; body: { trans1: string; revision: number; layoutAdjust?: { box?: { x: number; y: number; w: number; h: number } | null; fontScale?: number | null } | null }; request: Request };
function trackPatches(page: Page) {
  const list: Patch[] = [];
  page.on('request', (req) => {
    const match = new URL(req.url()).pathname.match(/\/blocks\/(\d+)$/);
    if (req.method() === 'PATCH' && match) list.push({ blockId: Number(match[1]), body: req.postDataJSON(), request: req });
  });
  return list;
}
const responseLayout = async (patch: Patch) => ((await (await patch.request.response())!.json()) as { block: { layoutAdjust: unknown } }).block.layoutAdjust;

async function open(page: Page) {
  await page.goto(QA_URL);
  await expect(page.getByTestId('n5-qa-badge')).toBeVisible({ timeout: 20_000 });
  // 서버 style(renderInput) 조판 화면
  await expect(page.getByTestId('n5-slice-translated-501')).toHaveAttribute('data-preview-display', 'local-typeset');
  await expect(page.getByTestId('n5-slice-translated-502')).toHaveAttribute('data-preview-display', 'local-typeset');
}
async function dragBody(page: Page, id: number, dx: number, dy: number) {
  const b = (await page.getByTestId(`n5-block-overlay-${id}`).boundingBox())!;
  const x = b.x + b.width * 0.4;
  const y = b.y + b.height * 0.6;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}
async function dragHandle(page: Page, key: string, dx: number) {
  const h = (await page.getByTestId(`n5-block-handle-${key}`).boundingBox())!;
  const x = h.x + h.width / 2 + (key.includes('e') ? 6.5 : 0);
  const y = h.y + h.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 6 });
  await page.mouse.up();
}
const settled = (page: Page) => expect(page.getByTestId('n5-undo')).toBeEnabled();
/** [저장하러 가기] — 배치 미저장 블록이 이때 처음 PATCH 된다(조작 직후에는 0회). 확인창(기본 fixture)·오류가 뜰 때까지 */
async function saveAll(page: Page) {
  await page.getByTestId('n5-confirm-button').click();
  await expect(page.getByTestId('n5-review-dialog').or(page.getByTestId('n5-confirm-error'))).toBeVisible({ timeout: 20_000 });
}

test('G·H·A·B·D. 기본 Mock 진입만으로 긴·짧은·서버 style 번역문이 박스 안에 들어오고 PATCH·이력이 없다', async ({ page }) => {
  const patches = trackPatches(page);
  await open(page);
  // 9104 = Section2 의 긴 caution 문장(여러 줄) · 9103 가격 · 9112 짧은 caution · 9101 제목 · 9102 본문
  for (const id of [9104, 9103, 9112, 9101, 9102]) await expectWrapsText(page, id);
  expect(await lineCount(page, 9104)).toBeGreaterThan(1);
  expect(await lineCount(page, 9112)).toBe(1);
  // 서버 h=80 그대로가 아니다(Auto Height 가 실제로 보인다)
  const shortBox = await boxOf(page, 9112);
  expect(Math.abs(shortBox.height - (shortBox.width * ORIGINAL_9112.h) / ORIGINAL_9112.w)).toBeGreaterThan(1);
  await page.waitForTimeout(800);
  expect(patches).toEqual([]);
  await expect(page.getByTestId('n5-undo')).toBeDisabled();
  await expect(page.getByTestId('n5-redo')).toBeDisabled();
});

test('I·J. move·Undo·Redo 는 local 만 바꾸고(PATCH 0) Undo 화면은 다시 Auto Height · [저장하러 가기]는 옮긴 박스(서버 높이)를 저장하고 Auto Height 높이는 저장하지 않는다', async ({ page }) => {
  const patches = trackPatches(page);
  await open(page);
  await expectWrapsText(page, 9112);
  await page.getByTestId('n5-block-pin-9112').click();
  const shown = await boxOf(page, 9112);
  await dragBody(page, 9112, 30, 20);
  await settled(page);
  expect(patches).toEqual([]);

  await page.getByTestId('n5-undo').click();
  await expect(page.getByTestId('n5-redo')).toBeEnabled();
  await expect(page.getByTestId('n5-undo')).toBeDisabled();
  // 화면은 서버 박스(h=80)가 아니라 다시 Auto Height 표시
  await expectWrapsText(page, 9112);
  const back = await boxOf(page, 9112);
  expect(Math.abs(back.left - shown.left)).toBeLessThan(0.02);
  expect(Math.abs(back.top - shown.top)).toBeLessThan(0.02);
  await page.getByTestId('n5-redo').click();
  await settled(page);
  await page.waitForTimeout(800);
  expect(patches).toEqual([]);

  await saveAll(page);
  expect(patches).toHaveLength(1);
  const moved = patches[0].body.layoutAdjust!.box!;
  expect(moved.w).toBe(ORIGINAL_9112.w);
  // 높이는 옮긴 박스(서버 h=80) 그대로 — 화면의 Auto Height 표시 높이(shown)는 저장하지 않는다
  expect(moved.h).toBe(ORIGINAL_9112.h);
  expect(Math.abs(moved.h - (shown.height * ORIGINAL_9112.w) / shown.width)).toBeGreaterThan(1);
  expect(moved.x).toBeGreaterThan(ORIGINAL_9112.x);
  expect(await responseLayout(patches[0])).toEqual({ box: moved, fontScale: null });
});

test('I. resize·글자 배율 — 조작 직후 PATCH 0, [저장하러 가기]에서 마지막 화면 값(사용자 폭 + 그 배율의 Auto Height)을 한 번 저장한다', async ({ page }) => {
  const patches = trackPatches(page);
  await open(page);
  await expectWrapsText(page, 9104);
  await page.getByTestId('n5-block-pin-9104').click();
  const start = await boxOf(page, 9104);
  await dragHandle(page, 'e', -150);
  await settled(page);
  const afterResize = await boxOf(page, 9104);
  expect(afterResize.width).toBeLessThan(start.width);
  expect(afterResize.height).toBeGreaterThan(start.height); // 폭이 줄어 줄이 늘었다
  await expectWrapsText(page, 9104);

  await page.getByTestId('n5-font-scale-increase').click();
  await settled(page);
  await expectWrapsText(page, 9104);
  const afterFont = await boxOf(page, 9104);
  await page.waitForTimeout(500);
  expect(patches).toEqual([]);

  await saveAll(page);
  expect(patches).toHaveLength(1);
  expect(patches[0].blockId).toBe(9104);
  const layout = patches[0].body.layoutAdjust!;
  expect(layout.fontScale).toBeGreaterThan(1);
  const box = layout.box!;
  expect(Math.abs(box.h - (afterFont.height * box.w) / afterFont.width)).toBeLessThan(0.05);
});

// PRD v3.6.5 F-CFM-15(PM 11-30 N5 9차) — 손잡이는 폭만 바꾸고 높이는 Auto Height 다. 사용자가 높이를 정해 저장하는 경로는 없다
test('위아래 끌기 — 손잡이를 위아래로만 끌면 박스·이력·배치 초안이 없고 [저장하러 가기]도 PATCH 를 만들지 않는다', async ({ page }) => {
  const patches = trackPatches(page);
  await open(page);
  await expectWrapsText(page, 9112);
  await page.getByTestId('n5-block-pin-9112').click();
  const shown = await boxOf(page, 9112);
  const h = (await page.getByTestId('n5-block-handle-w').boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2 + 30, { steps: 6 });
  await page.mouse.up();
  // 이력이 생기지 않으므로 settled(실행 취소 활성 대기)를 쓰지 않는다 — 렌더가 끝날 시간만 둔다
  await page.waitForTimeout(500);
  const after = await boxOf(page, 9112);
  for (const key of ['left', 'top', 'width', 'height'] as const) expect(Math.abs(after[key] - shown[key]), key).toBeLessThan(0.05);
  await expect(page.getByTestId('n5-undo')).toBeDisabled(); // 이력도 없다
  // 바뀐 배치가 없으니 [저장하러 가기]도 PATCH 를 만들지 않는다
  await saveAll(page);
  expect(patches).toEqual([]);
});

test('폭 조절 저장 — 저장 높이는 새 폭의 Auto Height(사용자가 정한 높이가 아님)이고 저장·재조회 뒤에도 글을 감싼다', async ({ page }) => {
  const patches = trackPatches(page);
  await open(page);
  await expectWrapsText(page, 9112);
  await page.getByTestId('n5-block-pin-9112').click();
  const shown = await boxOf(page, 9112);
  await dragHandle(page, 'e', -200);
  await settled(page);
  const narrow = await boxOf(page, 9112);
  expect(narrow.width).toBeLessThan(shown.width);
  await expectWrapsText(page, 9112);

  await saveAll(page);
  expect(patches).toHaveLength(1);
  const box = patches[0].body.layoutAdjust!.box!;
  // 저장 높이 = 화면 Auto Height 높이(표시 배율만 원본 px 로 되돌린 값)
  expect(Math.abs(box.h - (narrow.height * box.w) / narrow.width)).toBeLessThan(0.05);
  // 저장·재조회 뒤에도 박스가 글을 감싼다(높이를 고정하지 않는다)
  await page.waitForTimeout(1_000);
  await expectWrapsText(page, 9112);
});
