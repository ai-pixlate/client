import { type Page, expect, test } from '@playwright/test';

import { MOCK_JOB_ID } from '@/lib/mock-api/fixtures';
import { reachN5 } from './helpers/reach-n5';
import { enableN5GeneralHistoryForTest } from './helpers/n5-general-history';

// 보존한 일반 실행 취소·다시 실행 검증 — 12월 화면에서는 숨겼으므로 Mock 전용 스위치를 켠다(e2e/helpers/n5-general-history.ts)
test.beforeEach(async ({ page }) => {
  await enableN5GeneralHistoryForTest(page);
});

// ─────────────────────────────────────────────────────────────────
// N5 Auto Height(Figma Text의 Auto height)와 Mock 조판 미리보기(?qaTypeset=1).
// 폭을 바꾸면 조판 규칙대로 다시 줄바꿈되고, 그 줄 수에 맞춰 박스 높이가 따라온다. 글자를 줄이거나 자르지 않는다.
// 값 비교는 조판 글 박스(Auto Height 표시 박스)의 section-local 표시 px 로 한다. zoom 1 이라 화면 글 높이와 바로 비교할 수 있다.
// 선택 테두리·클릭 영역(overlay)은 Auto Height 를 따르지 않고 서버 박스(사용자 배치 초안이 있으면 그 박스)를 그린다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', '조판 검증은 Chromium 기준이다');
test.use({ viewport: { width: 1920, height: 1080 } });

// 박스·배율 조작은 N5 에서 local 초안만 바꾼다(PATCH 없음) — 이 spec 은 화면 계산만 본다. [저장하러 가기]의 저장 흐름은 n5-layout-adjust.spec.ts

const QA_URL = `/jobs/${MOCK_JOB_ID}?qaTypeset=1`;
const BLOCK = 9102; // 501 body, 폭 900 × 높이 200
type Box = { left: number; top: number; width: number; height: number };

/** Auto Height 표시 박스(조판 글 박스) — section-local 표시 px. 선택 테두리(overlay)는 서버 박스라 여기서 읽지 않는다 */
const boxOf = (page: Page, id = BLOCK) =>
  page.locator(`[data-typeset-render="${id}"]`).evaluate((el): Box => {
    const node = el as HTMLElement;
    const scale = Number(/scale\(([^)]+)\)/.exec(node.parentElement?.style.transform ?? '')?.[1] ?? 1);
    const { left, top, width, height } = node.style;
    return { left: parseFloat(left) * scale, top: parseFloat(top) * scale, width: parseFloat(width) * scale, height: parseFloat(height) * scale };
  });

/** 선택 테두리·클릭 영역(overlay) — 서버 박스(사용자 배치 초안이 있으면 그 박스). Auto Height 를 따르지 않는다 */
const overlayBoxOf = (page: Page, id = BLOCK) =>
  page.getByTestId(`n5-block-overlay-${id}`).evaluate((el): Box => {
    const { left, top, width, height } = (el as HTMLElement).style;
    return { left: parseFloat(left), top: parseFloat(top), width: parseFloat(width), height: parseFloat(height) };
  });

/** 실제로 그려진 조판 블록의 줄 수 — 브라우저가 줄바꿈한 결과를 Range 로 읽는다 */
const lineCount = (page: Page, id = BLOCK) =>
  page.locator(`[data-typeset-render="${id}"]`).evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  });

/** 조판 블록의 실제 글 높이(화면 px) */
const textHeight = (page: Page, id = BLOCK) =>
  page.locator(`[data-typeset-render="${id}"]`).evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().height;
  });

async function dragHandle(page: Page, key: string, dx: number, dy: number, hold?: () => Promise<void>) {
  const h = (await page.getByTestId(`n5-block-handle-${key}`).boundingBox())!;
  const x = h.x + h.width / 2;
  const y = h.y + h.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  await hold?.();
  await page.mouse.up();
}

const near = (a: number, b: number, label = '', tolerance = 0.6) => expect(Math.abs(a - b), `${label} ${a} ≈ ${b}`).toBeLessThanOrEqual(tolerance);
const sameBox = (a: Box, b: Box) => {
  for (const key of ['left', 'top', 'width', 'height'] as const) near(a[key], b[key], key, 0.02);
};

function recordWrites(page: Page) {
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && new URL(r.url()).pathname.startsWith('/jobs')) writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  return writes;
}

async function openQa(page: Page) {
  await page.goto(QA_URL);
  await expect(page.getByTestId('n5-qa-badge')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId(`n5-block-pin-${BLOCK}`).click();
  await expect(page.getByTestId('n5-block-selection')).toHaveAttribute('data-auto-height', 'true');
}

test.describe('Auto Height', () => {
  test('가로 손잡이 — 끄는 동안 줄바꿈과 높이가 따라오고 위쪽·왼쪽은 그대로이며, 한 번이 한 단계다', async ({ page }) => {
    const writes = recordWrites(page);
    await openQa(page);
    const start = await boxOf(page);
    const undo = page.getByTestId('n5-undo');
    const redo = page.getByTestId('n5-redo');

    // 좁히면 줄이 늘고 높이가 늘어난다. 손을 놓기 전에 이미 바뀌어 있어야 한다
    let during: Box | null = null;
    let duringLines = 0;
    await dragHandle(page, 'e', -180, 25, async () => {
      during = await boxOf(page);
      duringLines = await lineCount(page);
    });
    const narrow = await boxOf(page);
    const narrowLines = await lineCount(page);
    expect(during!.width).toBeLessThan(start.width);
    sameBox(during!, narrow);
    expect(duringLines).toBe(narrowLines);
    near(narrow.left, start.left);
    near(narrow.top, start.top); // 세로 이동은 쓰지 않는다
    // 높이 = 실제 줄 높이 합(글자 수 추정이 아니다)
    near(narrow.height, await textHeight(page), 'height', 1);
    await page.screenshot({ path: test.info().outputPath('auto-height-narrow.png') });

    // 넓히면 줄이 줄고 높이도 준다
    await dragHandle(page, 'e', 120, 0);
    const wider = await boxOf(page);
    const widerLines = await lineCount(page);
    expect(widerLines).toBeLessThan(narrowLines);
    expect(wider.height).toBeLessThan(narrow.height);
    near(wider.top, start.top);
    await page.screenshot({ path: test.info().outputPath('auto-height-wide.png') });

    // Undo·Redo 는 폭과 높이를 그대로 되돌린다
    await undo.click();
    sameBox(await boxOf(page), narrow);
    await undo.click();
    sameBox(await boxOf(page), start);
    await expect(undo).toBeDisabled();
    await redo.click();
    sameBox(await boxOf(page), narrow);
    await redo.click();
    sameBox(await boxOf(page), wider);
    expect(writes).toEqual([]);
  });

  test('한 줄로 낮아져도 오른쪽 손잡이를 다시 잡아 넓힐 수 있고 글자크기 손잡이도 눌린다', async ({ page }) => {
    await page.goto(QA_URL);
    await expect(page.getByTestId('n5-qa-badge')).toBeVisible({ timeout: 20_000 });
    const short = 9103; // 가격 한 줄, 폭 300
    await page.getByTestId(`n5-block-pin-${short}`).click();
    await dragHandle(page, 'e', 40, 0);
    const low = await boxOf(page, short);
    expect(await lineCount(page, short)).toBe(1);
    expect(low.height).toBeLessThan(68);
    await dragHandle(page, 'e', 20, 0);
    near((await boxOf(page, short)).width, low.width + 20, 'width', 1);
    await expect(page.getByTestId('n5-font-scale-toolbar')).toBeVisible();
  });

  test('왼쪽 손잡이 — 오른쪽 변과 위쪽이 고정되고 높이가 다시 맞는다', async ({ page }) => {
    await openQa(page);
    const start = await boxOf(page);
    await dragHandle(page, 'w', 150, 0);
    const now = await boxOf(page);
    near(now.left + now.width, start.left + start.width);
    near(now.top, start.top);
    near(now.height, await textHeight(page), 'height', 1);
  });

  // PRD v3.6.5 F-CFM-15(PM 11-30 N5 9차) — 손잡이는 박스 폭만 바꾼다. 높이는 줄바꿈·조판 결과(Auto Height)가 정하고, 사용자가 높이를 정하는 경로는 없다
  test('좌우 손잡이 — 가로 성분만 반영하고 높이는 줄바꿈 결과이며, 세로로만 끌면 아무것도 바뀌지 않는다', async ({ page }) => {
    await openQa(page);
    const start = await boxOf(page);
    const selection = page.getByTestId('n5-block-selection');

    // 왼쪽 손잡이를 쓴다 — 낮은 Auto Height block 의 오른쪽 손잡이는 compact 오른쪽 영역이 받는다
    await dragHandle(page, 'w', 120, 0);
    const widthOnly = await boxOf(page);
    expect(widthOnly.width).toBeLessThan(start.width);
    near(widthOnly.height, await textHeight(page), 'auto height', 1);
    await expect(selection).toHaveAttribute('data-auto-height', 'true');

    // 대각선 — 가로 40 만 반영(왼쪽 변이 오른쪽으로 40) · 세로 50 은 버린다 · 높이는 새 폭의 줄바꿈 결과 · 위쪽 그대로
    await dragHandle(page, 'w', 40, 50);
    const corner = await boxOf(page);
    near(corner.width, widthOnly.width - 40, 'corner width', 1);
    near(corner.left, widthOnly.left + 40, 'corner left', 1);
    near(corner.height, await textHeight(page), 'corner auto height', 1);
    expect(Math.abs(corner.height - (widthOnly.height + 50))).toBeGreaterThan(1); // 세로로 끈 만큼 늘지 않는다
    near(corner.top, start.top, 'top');
    await expect(selection).toHaveAttribute('data-auto-height', 'true');

    // 세로로만 끈 손잡이 — 박스가 바뀌지 않는다
    await dragHandle(page, 'w', 0, 60);
    sameBox(await boxOf(page), corner);
  });

  // PRD F-CFM-15 ⑮ — 폭은 가장 긴 단어 폭보다 좁힐 수 없다(손잡이가 거기서 멈춘다). 하한은 브라우저 min-content(측정기)다
  test('폭 하한 — 가장 긴 단어 폭에서 손잡이가 멈추고 더 끌어도 그대로다', async ({ page }) => {
    await openQa(page);
    const start = await boxOf(page);
    await dragHandle(page, 'w', 2000, 0);
    const stopped = await boxOf(page);
    expect(stopped.width).toBeLessThan(start.width);
    expect(stopped.width).toBeGreaterThan(1);
    near(stopped.left + stopped.width, start.left + start.width, 'right edge fixed', 1);
    near(stopped.height, await textHeight(page), 'auto height', 1);
    await dragHandle(page, 'w', 60, 0);
    sameBox(await boxOf(page), stopped);
  });

  test('위아래 끌기 — 손잡이를 위아래로 끌어도 박스·이력·요청이 없고, 폭을 줄이면 줄·높이가 늘고 넓히면 줄며, 이동·Undo 뒤에도 Auto Height', async ({ page }) => {
    const writes = recordWrites(page);
    await openQa(page);
    const start = await boxOf(page);
    const startLines = await lineCount(page);
    const selection = page.getByTestId('n5-block-selection');
    const undo = page.getByTestId('n5-undo');

    // 위아래 손잡이는 없다(Figma 1512:23496) — 좌우 손잡이를 위아래로 끌어도 높이를 바꾸지 않고 이력도 만들지 않는다
    await expect(page.locator('[data-testid^="n5-block-handle-"]')).toHaveCount(2);
    await dragHandle(page, 'w', 0, 40);
    sameBox(await boxOf(page), start);
    await dragHandle(page, 'w', 0, -20);
    sameBox(await boxOf(page), start);
    await expect(undo).toBeDisabled();
    await expect(selection).toHaveAttribute('data-auto-height', 'true');

    // 폭 감소 — 다시 줄바꿈해 줄 수와 높이가 늘어난다(높이 = 실제 글 높이)
    await dragHandle(page, 'e', -500, 0);
    const narrow = await boxOf(page);
    expect(narrow.width).toBeLessThan(start.width);
    const narrowLines = await lineCount(page);
    expect(narrowLines).toBeGreaterThan(startLines);
    expect(narrow.height).toBeGreaterThan(start.height);
    near(narrow.height, await textHeight(page), 'narrow auto height', 1);
    near(narrow.top, start.top, 'narrow top');
    near(narrow.left, start.left, 'narrow left');

    // 폭 증가 — 줄 수와 높이가 다시 줄어든다. 좁힘은 가장 긴 단어 폭에서 멈추므로(F-CFM-15 ⑮) 섹션 끝까지 닿지 않게 조금만 넓혀 이동할 자리를 남긴다
    await dragHandle(page, 'e', 150, 0);
    expect((await boxOf(page)).left + (await boxOf(page)).width).toBeLessThan(start.left + start.width);
    const wider = await boxOf(page);
    expect(wider.width).toBeGreaterThan(narrow.width);
    expect(await lineCount(page)).toBeLessThan(narrowLines);
    expect(wider.height).toBeLessThan(narrow.height);
    near(wider.height, await textHeight(page), 'wider auto height', 1);

    // 이동 — 높이 그대로(위치만)
    const b = (await page.getByTestId(`n5-block-overlay-${BLOCK}`).boundingBox())!;
    await page.mouse.move(b.x + b.width * 0.4, b.y + b.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.4 + 30, b.y + b.height * 0.6 + 10, { steps: 6 });
    await page.mouse.up();
    const moved = await boxOf(page);
    expect(moved.left).toBeGreaterThan(wider.left);
    near(moved.height, wider.height, 'moved height');

    // Undo 세 번(이동·넓힘·좁힘) → 처음 Auto Height 상태
    for (let i = 0; i < 3; i += 1) {
      await expect(undo).toBeEnabled();
      await undo.click();
    }
    await expect(undo).toBeDisabled();
    sameBox(await boxOf(page), start);
    await expect(selection).toHaveAttribute('data-auto-height', 'true');
    expect(writes).toEqual([]); // 배치 조작은 local 초안만 바꾼다 — [저장하러 가기] 전에는 서버 요청 없음
  });

  test('글자 크기 — 같은 폭에서 다시 줄바꿈한 높이가 되고, Undo 로 박스와 배율이 함께 돌아간다', async ({ page }) => {
    await openQa(page);
    await dragHandle(page, 'e', -180, 0);
    const before = await boxOf(page);
    await page.getByTestId('n5-font-scale-increase').click();
    const after = await boxOf(page);
    near(after.width, before.width * 1.05, 'width');
    // [+][−] 는 영역 중심 기준(PRD v3.6.4 F-CFM-15 · f078916 2026-11-26) — 이 단언의 이전 판(11-05)은 왼쪽 위 고정 규칙이었다
    near(after.left + after.width / 2, before.left + before.width / 2, 'center x', 1);
    near(after.top + after.height / 2, before.top + before.height / 2, 'center y', 1);
    near(after.height, await textHeight(page), 'height', 1);
    await page.screenshot({ path: test.info().outputPath('auto-height-font.png') });
    await page.getByTestId('n5-undo').click();
    sameBox(await boxOf(page), before);
    await expect(page.getByTestId(`n5-block-overlay-${BLOCK}`)).toHaveAttribute('data-font-scale', '1');
  });

  test('번역문 저장 — 다시 줄바꿈해 높이가 바뀌고 서버에는 글만 가며, Undo 로 글과 박스가 함께 돌아간다', async ({ page }) => {
    const bodies: unknown[] = [];
    page.on('request', (r) => {
      if (r.method() === 'PATCH' && /\/blocks\/\d+$/.test(r.url())) bodies.push(r.postDataJSON());
    });
    await openQa(page);
    await dragHandle(page, 'e', -100, 0);
    const before = await boxOf(page);
    const editor = page.getByTestId(`n5-block-editor-${BLOCK}`);
    const original = await editor.inputValue();
    const long = `${original} ${original} ${original}`;
    await editor.fill(long);
    await page.getByTestId(`n5-block-save-${BLOCK}`).click();
    await expect.poll(async () => (await boxOf(page)).height).toBeGreaterThan(before.height);
    const after = await boxOf(page);
    near(after.width, before.width);
    near(after.top, before.top);
    expect(Object.keys(bodies[0] as object).sort()).toEqual(['revision', 'trans1']);

    await page.getByTestId('n5-undo').click();
    await expect(editor).toHaveValue(original);
    sameBox(await boxOf(page), before);
    await page.getByTestId('n5-redo').click();
    await expect(editor).toHaveValue(long);
    sameBox(await boxOf(page), after);
  });

  test('section 아래로 넘치면 박스는 경계까지만 늘고 글은 그대로 보이며 넘침을 알린다', async ({ page }) => {
    await openQa(page);
    const editor = page.getByTestId(`n5-block-editor-${BLOCK}`);
    await editor.fill(Array.from({ length: 60 }, () => 'A long translated sentence for overflow check.').join(' '));
    await page.getByTestId(`n5-block-save-${BLOCK}`).click();
    await expect(page.getByTestId('n5-block-selection')).toHaveAttribute('data-auto-height-overflow', 'true');
    await expect(page.getByTestId('n5-qa-overflow')).toBeVisible();
    const now = await boxOf(page);
    const sectionHeight = (await page.getByTestId('n5-slice-translated-501').boundingBox())!.height;
    near(now.top + now.height, sectionHeight, 'bottom', 1);
    expect(await textHeight(page)).toBeGreaterThan(now.height);
    // 넘친 글이 다음 section 면에 가리지 않는다
    await expect(page.getByTestId('n5-text-layer-501')).toHaveCSS('z-index', '1');
    await page.screenshot({ path: test.info().outputPath('auto-height-overflow.png') });
  });

  // 잴 수 없는 block 도 같은 규칙 — 손잡이는 폭만 바꾸고, 높이는 잴 수 없으니 그대로 둔다(사용자가 높이를 정하지 않는다)
  test('글이 비어 재지 못하는 block — 위아래로 끌면 바꾸지 않고 가로로 끌면 폭만 바꾼다', async ({ page }) => {
    await page.goto(QA_URL);
    await expect(page.getByTestId('n5-qa-badge')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('n5-fit-height').click();
    const editor = page.getByTestId(`n5-block-editor-${BLOCK}`);
    await editor.fill(''); // 입력칸을 고르면 그 block이 선택된다
    await expect(page.getByTestId('n5-block-selection')).toHaveAttribute('data-auto-height', 'false');
    const start = await overlayBoxOf(page);
    await dragHandle(page, 'w', 0, -20);
    expect(await overlayBoxOf(page)).toEqual(start);
    await dragHandle(page, 'e', -100, 0);
    const narrow = await overlayBoxOf(page);
    expect(narrow.width).toBeLessThan(start.width);
    expect(narrow.height).toBe(start.height);
    expect(narrow.top).toBe(start.top);
  });
});

// ─────────────────────────────────────────────────────────────────
// 최초 진입 Auto Height — 선택·편집·resize·글자 배율 없이도 진입 직후 박스가 번역문 높이를 감싼다.
// 사용자 편집이 아니라 화면 표시 정상화다: 실행 취소 이력·서버 쓰기·저장 안내가 없다(use-n5-edit-session.ts).
// ─────────────────────────────────────────────────────────────────

/** 조판 글 아래 끝과 overlay 아래 끝(화면 px) */
const bottoms = (page: Page, id = BLOCK) =>
  page.evaluate((blockId) => {
    const text = document.querySelector(`[data-typeset-render="${blockId}"]`)!;
    const range = document.createRange();
    range.selectNodeContents(text);
    const overlay = document.querySelector(`[data-typeset-render="${blockId}"]`)!; // Auto Height 표시 박스
    return { text: range.getBoundingClientRect().bottom, box: overlay.getBoundingClientRect().bottom };
  }, id);

/** 박스 높이가 실제 조판 글 높이와 같아질 때까지 기다리고, 글이 박스 밖으로 나가지 않는지 본다 */
async function expectWrapsText(page: Page, id = BLOCK) {
  await expect.poll(async () => Math.abs((await boxOf(page, id)).height - (await textHeight(page, id))), { timeout: 10_000 }).toBeLessThanOrEqual(1);
  const b = await bottoms(page, id);
  expect(b.text, `block ${id} 글 아래 끝 ≤ 박스 아래 끝`).toBeLessThanOrEqual(b.box + 1);
}

const LONG = 'A high-concentration vitamin C serum that brightens skin tone, protects against daily stress and keeps moisture all day long.';

/** 화면을 거치지 않고 Mock 서버의 번역문만 바꾼다 — 그 block 에는 세션 초안이 생기지 않는다 */
async function setServerText(page: Page, id: number, trans1: string) {
  const status = await page.evaluate(
    async ([path, text]) => {
      const res = await fetch(path, { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-pixlate-api-proxy': '1' }, body: JSON.stringify({ trans1: text, revision: 1 }) });
      return res.status;
    },
    [`/jobs/${MOCK_JOB_ID}/blocks/${id}`, trans1] as const,
  );
  expect(status).toBe(200);
}

/** 다른 block(9101) 저장으로 blocks 를 재조회시킨다 */
async function refetchBlocksViaOtherSave(page: Page) {
  const editor = page.getByTestId('n5-block-editor-9101');
  await editor.fill(`${await editor.inputValue()}!`);
  await page.getByTestId('n5-block-save-9101').click();
}

test.describe('최초 진입 Auto Height', () => {
  test('A·B. QA 화면 진입만으로 박스가 글 높이를 감싸고, 위쪽·왼쪽·폭은 서버 박스 그대로이며 이력·쓰기가 없다', async ({ page }) => {
    const writes = recordWrites(page);
    await page.goto(QA_URL);
    await expect(page.getByTestId('n5-qa-badge')).toBeVisible({ timeout: 20_000 });
    for (const id of [9101, BLOCK, 9103]) await expectWrapsText(page, id);
    const normalized = await boxOf(page);

    // 선택 테두리·클릭 영역은 Auto Height 를 따르지 않고 서버 박스 그대로다
    const frame = await overlayBoxOf(page);
    expect(frame.height).not.toBeCloseTo(normalized.height, 0);

    // 「번역 전」(원본 bbox)과 비교 — Auto Height 는 높이만 바꾼다
    await page.getByTestId('n5-view-mode-original').click();
    const original = await overlayBoxOf(page);
    sameBox(frame, original);
    near(normalized.left, original.left, 'left', 0.02);
    near(normalized.top, original.top, 'top', 0.02);
    near(normalized.width, original.width, 'width', 0.02);
    expect(normalized.height).not.toBeCloseTo(original.height, 0);
    await page.getByTestId('n5-view-mode-translated').click();
    sameBox(await boxOf(page), normalized);

    await expect(page.getByTestId('n5-undo')).toBeDisabled();
    await expect(page.getByTestId('n5-redo')).toBeDisabled();
    expect(writes).toEqual([]);
  });

  test('C·D. 사용자 resize 박스는 보기 전환·재조회 뒤에도 덮어쓰지 않고, 번역문 저장 뒤 Auto Height 는 그대로 동작한다', async ({ page }) => {
    await page.goto(QA_URL);
    await expect(page.getByTestId('n5-qa-badge')).toBeVisible({ timeout: 20_000 });
    await expectWrapsText(page);
    await page.getByTestId(`n5-block-pin-${BLOCK}`).click();
    await dragHandle(page, 'e', -120, 0);
    const resized = await boxOf(page);

    await page.getByTestId('n5-view-mode-original').click();
    await page.getByTestId('n5-view-mode-translated').click();
    await refetchBlocksViaOtherSave(page);
    await expect(page.getByText('재렌더링 중…')).toHaveCount(0, { timeout: 15_000 });
    sameBox(await boxOf(page), resized);

    // 번역문 저장 — 사용자 폭 그대로 다시 줄바꿈해 높이를 맞춘다
    const editor = page.getByTestId(`n5-block-editor-${BLOCK}`);
    await editor.fill(LONG);
    await page.getByTestId(`n5-block-save-${BLOCK}`).click();
    await expect.poll(async () => (await boxOf(page)).height).toBeGreaterThan(resized.height);
    const saved = await boxOf(page);
    near(saved.width, resized.width);
    near(saved.top, resized.top);
    await expectWrapsText(page);
  });

  test('E. 편집하지 않은 block 의 글자 배율 — 진입 높이에서 다시 재서 글을 감싼다', async ({ page }) => {
    await page.goto(QA_URL);
    await expect(page.getByTestId('n5-qa-badge')).toBeVisible({ timeout: 20_000 });
    await expectWrapsText(page);
    const start = await boxOf(page);
    await page.getByTestId(`n5-block-pin-${BLOCK}`).click();
    await page.getByTestId('n5-font-scale-increase').click();
    await expect.poll(async () => (await boxOf(page)).height).toBeGreaterThan(start.height);
    await expectWrapsText(page);
  });

  test('좁은 폭·넓은 폭 — 서버 번역문이 길어지면 편집하지 않은 block 도 폭에 맞춰 다시 줄바꿈한 높이가 된다', async ({ page }) => {
    const WIDE = 9104; // caution, 폭 900
    const NARROW = 9112; // caution, 폭 500
    await page.goto(QA_URL);
    await expect(page.getByTestId('n5-qa-badge')).toBeVisible({ timeout: 20_000 });
    await expectWrapsText(page, WIDE);
    await expectWrapsText(page, NARROW);
    await setServerText(page, WIDE, LONG);
    await setServerText(page, NARROW, LONG);
    await refetchBlocksViaOtherSave(page);
    for (const id of [WIDE, NARROW]) {
      await expect(page.locator(`[data-typeset-render="${id}"]`)).toContainText('moisture all day long', { timeout: 15_000 });
      await expectWrapsText(page, id);
    }
    // 같은 글·같은 역할 — 좁은 폭이 줄이 더 많고 박스도 더 높다
    expect(await lineCount(page, NARROW)).toBeGreaterThan(await lineCount(page, WIDE));
    expect((await boxOf(page, NARROW)).height).toBeGreaterThan((await boxOf(page, WIDE)).height);
    await expect(page.getByTestId('n5-undo')).toBeEnabled(); // 9101 저장 1단계뿐
    await page.getByTestId('n5-undo').click();
    await expect(page.getByTestId('n5-undo')).toBeDisabled();
  });

  test('F. section 아래 공간이 모자라면 경계까지만 늘리고 넘침을 알린다', async ({ page }) => {
    await page.goto(QA_URL);
    await expect(page.getByTestId('n5-qa-badge')).toBeVisible({ timeout: 20_000 });
    await expectWrapsText(page);
    await setServerText(page, BLOCK, Array.from({ length: 60 }, () => 'A long translated sentence for overflow check.').join(' '));
    await refetchBlocksViaOtherSave(page);
    const sectionHeight = (await page.getByTestId('n5-slice-translated-501').boundingBox())!.height;
    await expect.poll(async () => {
      const now = await boxOf(page);
      return Math.abs(now.top + now.height - sectionHeight);
    }, { timeout: 15_000 }).toBeLessThanOrEqual(1);
    expect(await textHeight(page)).toBeGreaterThan((await boxOf(page)).height);
    await page.getByTestId(`n5-block-pin-${BLOCK}`).click();
    await expect(page.getByTestId('n5-block-selection')).toHaveAttribute('data-auto-height-overflow', 'true');
    await expect(page.getByTestId('n5-qa-overflow')).toBeVisible();
  });

  test('G. 일반 N5(renderInput serverStyle) — 진입 직후 글을 감싸고 이력·쓰기가 없다', async ({ page }) => {
    const writes = recordWrites(page);
    await reachN5(page); // N1~N4 를 거치며 생기는 요청은 이 검증 대상이 아니다
    await expect(page.getByTestId('n5-slice-translated-501')).toHaveAttribute('data-preview-display', 'local-typeset');
    await expectWrapsText(page);
    await expect(page.getByTestId('n5-undo')).toBeDisabled();
    expect(writes.filter((w) => w.includes('/blocks'))).toEqual([]);
  });

  test('글꼴 로딩 지연 — 준비 전에는 서버 박스를 두고, 준비되면 정확한 높이를 적용한다', async ({ page, context }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    // Pretendard CSS 는 local() 을 먼저 써서 설치된 기기에서는 파일 요청이 없다 — local() 을 빼고 글꼴 파일 주소를
    // 별도 host 로 바꿔, 그 파일 응답만 gate 가 풀릴 때까지 늦춘다(CSS 자체는 바로 보내 화면 진입은 막지 않는다)
    const FONT_HOST = 'https://font-delay.pixlate.test/';
    const FONT_BASE = 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/';
    await context.route(/pretendard\.css/, async (route) => {
      const response = await route.fetch();
      const css = (await response.text()).replace(/local\('[^']*'\),\s*/g, '').replace(/url\(\.\.\/\.\.\/\.\.\//g, `url(${FONT_HOST}`);
      await route.fulfill({ response, body: css });
    });
    await context.route(`${FONT_HOST}**`, async (route) => {
      await gate;
      const real = await route.fetch({ url: route.request().url().replace(FONT_HOST, FONT_BASE) });
      await route.fulfill({ response: real, headers: { ...real.headers(), 'access-control-allow-origin': '*' } });
    });
    await page.goto(QA_URL, { waitUntil: 'commit' }); // 늦춘 글꼴 요청이 load 를 붙잡는다
    await expect(page.getByTestId(`n5-block-overlay-${BLOCK}`)).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1000);
    // 서버 박스(900×200) 비율 그대로 — 대체 글꼴로 먼저 확정하지 않는다
    const waiting = await boxOf(page);
    near(waiting.height, (waiting.width * 200) / 900, 'server height', 0.5);

    release();
    await expectWrapsText(page);
    expect((await boxOf(page)).height).not.toBeCloseTo(waiting.height, 0);
    await expect(page.getByTestId('n5-undo')).toBeDisabled();
  });
});

test.describe('낮은 block의 오른쪽 손잡이', () => {
  const center = async (page: Page, testId: string) => {
    const b = (await page.getByTestId(testId).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const hitAt = (page: Page, x: number, y: number) =>
    page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.closest('[data-testid]')?.getAttribute('data-testid') ?? null, [x, y]);

  test('어떤 높이에서도 오른쪽 손잡이는 선택 테두리(글자 바깥 12) 오른쪽 변 가운데이고, 끌어 폭을 바꾼다', async ({ page }) => {
    await page.goto(QA_URL);
    await expect(page.getByTestId('n5-qa-badge')).toBeVisible({ timeout: 20_000 });
    // 글이 비어 잴 수 없는 block — 높이는 서버 박스 그대로다. 손잡이로 높이를 바꾸는 경로가 없어(PRD v3.6.5 F-CFM-15)
    // 화면 배율(zoom)로 보이는 높이를 만든다(화면 px 높이 = 서버 박스 높이 × scale × zoom)
    await page.getByTestId(`n5-block-editor-${BLOCK}`).fill('');
    const base = (await page.getByTestId(`n5-block-overlay-${BLOCK}`).boundingBox())!;
    const baseZoom = Number(await page.getByTestId('n5-canvas').getAttribute('data-zoom'));
    for (const target of [60, 50, 36, 24, 14]) {
      const percent = Math.round((baseZoom * target * 100) / base.height);
      await page.getByTestId('n5-zoom-value').fill(String(percent));
      await page.getByTestId('n5-zoom-value').press('Enter');
      await expect(page.getByTestId('n5-zoom-value')).toHaveValue(String(percent));
      const overlay = (await page.getByTestId(`n5-block-overlay-${BLOCK}`).boundingBox())!;
      near(overlay.height, target, `height ${target}`, 1);
      const right = overlay.x + overlay.width + 12;

      const e = await center(page, 'n5-block-handle-e');
      near(e.x, right, 'e x', 0.6);
      near(e.y, overlay.y + overlay.height / 2, 'e y', 0.6);
      expect(await hitAt(page, e.x, e.y), `e hit ${target}`).toBe('n5-block-handle-e');
      // 글자크기 툴바는 선택 즉시 보인다
      await expect(page.getByTestId('n5-font-scale-toolbar')).toBeVisible();

      // 실제 조작 — 좁혔다가 되돌린다
      const width = overlay.width;
      await page.mouse.move(e.x, e.y);
      await page.mouse.down();
      await page.mouse.move(e.x - 30, e.y, { steps: 3 });
      await page.mouse.up();
      near((await page.getByTestId(`n5-block-overlay-${BLOCK}`).boundingBox())!.width, width - 30, `drag ${target}`, 1);
      await page.getByTestId('n5-undo').click();
    }
  });

  test('높은 block은 누르는 영역을 바꾸지 않는다', async ({ page }) => {
    await page.goto(QA_URL);
    await expect(page.getByTestId('n5-qa-badge')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId(`n5-block-pin-${BLOCK}`).click();
    // 최초 진입부터 Auto Height 가 적용돼 한 줄 높이다 — 폭을 좁혀 여러 줄(손잡이 기준 48 이상)로 만든다
    await dragHandle(page, 'e', -560, 0);
    const overlay = (await page.getByTestId(`n5-block-overlay-${BLOCK}`).boundingBox())!;
    expect(overlay.height).toBeGreaterThanOrEqual(48);
    const e = await center(page, 'n5-block-handle-e');
    expect(await hitAt(page, e.x + 6.5, e.y)).toBe('n5-block-handle-e');
    expect(await hitAt(page, e.x + 10, e.y)).not.toBe('n5-block-handle-e');
  });
});

test.describe('일반 N5(renderInput 조판 화면)', () => {
  test('최신 renderInput 섹션은 배경 위 HTML 조판이고, Auto Height 가 QA와 같은 값으로 동작하며 이력이 그대로다', async ({ page, browser }) => {
    await reachN5(page);
    const writes = recordWrites(page);
    await expect(page.getByTestId('n5-qa-badge')).toHaveCount(0);
    // QA 주소가 아니어도 서버 renderInput 으로 그린다 — 글자가 구워진 renderedUrl 이 아니라 글자 없는 배경 위다
    const slice = page.getByTestId('n5-slice-translated-501');
    await expect(slice).toHaveAttribute('data-preview-display', 'local-typeset');
    await expect(slice).toHaveCSS('background-image', /501-background/);
    await expect(page.locator(`[data-typeset-render="${BLOCK}"]`)).toContainText('high-concentration');
    await page.getByTestId(`n5-block-pin-${BLOCK}`).click();
    await expect(page.getByTestId('n5-block-selection')).toHaveAttribute('data-auto-height', 'true');
    const start = await boxOf(page);
    const undo = page.getByTestId('n5-undo');
    const redo = page.getByTestId('n5-redo');

    await dragHandle(page, 'e', -180, 0);
    const narrow = await boxOf(page);
    expect(narrow.width).toBeLessThan(start.width);
    near(narrow.top, start.top);
    await dragHandle(page, 'e', 120, 0);
    const wider = await boxOf(page);
    expect(wider.height).toBeLessThan(narrow.height);
    await dragHandle(page, 'w', 40, 0);
    const fromLeft = await boxOf(page);
    expect(fromLeft.height).toBeGreaterThanOrEqual(wider.height);

    // 같은 조작을 QA 화면에서 하면 값이 같다
    const qa = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await openQa(qa);
    await dragHandle(qa, 'e', -180, 0);
    sameBox(await boxOf(qa), narrow);
    await dragHandle(qa, 'e', 120, 0);
    sameBox(await boxOf(qa), wider);
    await dragHandle(qa, 'w', 40, 0);
    sameBox(await boxOf(qa), fromLeft);
    await qa.close();

    // Undo·Redo 는 값을 그대로 되돌린다
    await undo.click();
    sameBox(await boxOf(page), wider);
    await undo.click();
    sameBox(await boxOf(page), narrow);
    await undo.click();
    sameBox(await boxOf(page), start);
    await redo.click();
    await redo.click();
    await redo.click();
    sameBox(await boxOf(page), fromLeft);

    // 글자 크기 — 다시 재서 높이가 바뀌고 서버 요청이 없다
    await page.getByTestId('n5-font-scale-increase').click();
    const scaled = await boxOf(page);
    expect(scaled.height).toBeGreaterThan(fromLeft.height);
    // 영역 중심 기준(PRD v3.6.4 F-CFM-15 · f078916) — 이전 판(11-05)은 위 끝 고정이었다
    near(scaled.top + scaled.height / 2, fromLeft.top + fromLeft.height / 2, 'center y', 1);
    expect(writes).toEqual([]);

    // 번역 저장 — 다시 재서 높이가 바뀌고 서버에는 글만 간다
    const editor = page.getByTestId(`n5-block-editor-${BLOCK}`);
    await editor.fill(`${await editor.inputValue()} ${await editor.inputValue()}`);
    await page.getByTestId(`n5-block-save-${BLOCK}`).click();
    await expect.poll(async () => (await boxOf(page)).height).toBeGreaterThan(scaled.height);
    expect(writes).toEqual([`PATCH /jobs/${MOCK_JOB_ID}/blocks/${BLOCK}`]);
    // 저장한 글로 서버 미리보기가 다시 만들어지면 다시 조판 화면이 된다(그동안은 이전 결과·최신 아님)
    await expect(slice).toHaveAttribute('data-preview-display', 'local-typeset', { timeout: 15_000 });
    await page.screenshot({ path: test.info().outputPath('normal-n5-auto-height.png') });
  });
});

test.describe('조판 진단(QA)', () => {
  test('글자 없는 면 위에 실제 조판 블록을 그리고 조작을 막지 않으며, 작성 중 초안을 보여 준다', async ({ page }) => {
    await page.goto(QA_URL);
    await expect(page.getByTestId('n5-qa-badge')).toContainText('조판 진단(Mock)');
    // 렌더 이미지(글자가 구워진 renderedUrl)를 쓰지 않는다 — renderInput 배경 위에 그린다(이중 글자 방지)
    const slice = page.getByTestId('n5-slice-translated-501');
    await expect(slice).toHaveCSS('background-image', /501-background/);
    await expect(slice).not.toHaveCSS('background-image', /501-translated/);
    const block = page.locator(`[data-typeset-render="${BLOCK}"]`);
    await expect(block).toContainText('high-concentration');
    const font = await block.evaluate((el) => ({ family: getComputedStyle(el).fontFamily, lineHeight: (el as HTMLElement).style.lineHeight, whiteSpace: getComputedStyle(el).whiteSpace }));
    expect(font.family).toContain('Pretendard');
    expect(font.lineHeight).toBe('1.2');
    expect(font.whiteSpace).toBe('pre-line');
    // 글자는 이벤트를 받지 않는다
    await expect(page.getByTestId('n5-text-layer-501')).toHaveCSS('pointer-events', 'none');
    await page.getByTestId(`n5-block-pin-${BLOCK}`).click();
    await expect(page.getByTestId(`n5-block-row-${BLOCK}`)).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId(`n5-block-editor-${BLOCK}`).fill('Draft text only');
    await expect(block).toHaveText('Draft text only');
    await page.screenshot({ path: test.info().outputPath('qa-preview.png') });
  });

  test('「번역 전」에는 조판 글자를 그리지 않는다', async ({ page }) => {
    await page.goto(QA_URL);
    await expect(page.getByTestId('n5-qa-badge')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('n5-view-mode-original').click();
    await expect(page.getByTestId('n5-qa-badge')).toHaveCount(0);
    await expect(page.locator('[data-typeset-render]')).toHaveCount(0);
  });

  test('주소에 값이 없으면 진단 표시가 없다', async ({ page }) => {
    await page.goto(`/jobs/${MOCK_JOB_ID}?qaTypeset=1`);
    await expect(page.getByTestId('n5-qa-badge')).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => history.replaceState(history.state, '', location.pathname));
    await page.reload();
    await expect(page.locator('[data-typeset-render]')).toHaveCount(0);
    await expect(page.getByTestId('n5-qa-badge')).toHaveCount(0);
  });
});
