import { type Page, type Request, expect, test } from '@playwright/test';

import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// 12-07 Job 107(원본 규격 · 섹션 324 · 블록 3384/3385) 배치 저장 교착 — Mock 고정 사례 ?mockScenario=n5-boundary-deadlock.
// 서버 저장값 기준 두 블록(9102 · 9111)이 섹션 501 아래 경계를 넘어(ink 약 56px · 13.8px) [저장하러 가기]가 꺼져 있다.
// 이전에는 배치(위치 · 폭 · 글자 크기) 저장이 [저장하러 가기](확정) 안에서만 일어나 고쳐도 저장할 수 없었다.
// 이제 칸의 [확인]이 배치만 바뀌어도 켜지고, [저장하러 가기]의 배치 저장과 같은 PATCH { trans1: 서버 값, revision, layoutAdjust } 를 보낸다.
// 확정(confirm)은 사용자가 [저장하러 가기]를 누를 때만 보낸다. Mock 은 계약 모양으로 응답하지만 실서버 검증이 아니다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준');
test.use({ viewport: { width: 1920, height: 1080 } });

// 이미지 경계 이탈 판정은 릴리스 범위에서 꺼져 있다(lib/n5/release-scope.ts · 12-08 오탐). 이 파일은 켠 상태의 동작을 검증한다
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => window.sessionStorage.setItem('pixlate:test:n5-image-boundary', 'enabled'));
});

const SCENARIO = 'n5-boundary-deadlock';
type Body = { trans1: string; revision: number; layoutAdjust?: { box?: { x: number; y: number; w: number; h: number } | null; fontScale?: number | null } | null };

function trackRequests(page: Page) {
  const patches: { blockId: number; body: Body; request: Request }[] = [];
  const confirms: string[] = [];
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;
    const match = path.match(/\/blocks\/(\d+)$/);
    if (req.method() === 'PATCH' && match) patches.push({ blockId: Number(match[1]), body: req.postDataJSON(), request: req });
    if (req.method() === 'POST' && path.endsWith('/confirm')) confirms.push(req.url());
  });
  return { patches, confirms };
}

async function setMockParams(page: Page, params: Record<string, string | null>) {
  await page.evaluate((params) => {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(params)) {
      if (value == null) url.searchParams.delete(key);
      else url.searchParams.set(key, value);
    }
    history.replaceState(history.state, '', url);
  }, params);
}

/** 화면 px ↔ 원본 px — 섹션 501(원본 높이 900)의 화면 높이로 잰다 */
async function screenPerOriginal(page: Page) {
  const slice = (await page.getByTestId('n5-slice-translated-501').boundingBox())!;
  return slice.height / 900;
}

/** 블록을 선택하고 본문을 위로 끈다(원본 px) — 로컬 배치 초안만 바뀐다 */
async function moveUp(page: Page, id: number, originalPx: number) {
  await page.getByTestId(`n5-block-pin-${id}`).click();
  await expect(page.getByTestId('n5-block-selection')).toBeVisible();
  const k = await screenPerOriginal(page);
  const b = (await page.getByTestId(`n5-block-overlay-${id}`).boundingBox())!;
  const x = b.x + b.width * 0.4;
  const y = b.y + b.height * 0.5;
  const dy = -originalPx * k;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (const f of [1 / 3, 2 / 3, 1]) await page.mouse.move(x, y + dy * f, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByTestId('n5-undo')).toBeEnabled();
}

const boundaryRow = (page: Page, id: number) => page.getByTestId(`n5-confirm-boundary-row-${id}`);

async function reachDeadlock(page: Page) {
  await reachN5(page, { mockScenario: SCENARIO });
  // 초기 — 서버 저장값 기준 두 블록 모두 경계 이탈 · 확정 차단
  await expect(boundaryRow(page, 9102)).toBeVisible({ timeout: 30_000 });
  await expect(boundaryRow(page, 9111)).toBeVisible();
  await expect(page.getByTestId('n5-confirm-button')).toBeDisabled();
}

test('Job 107 — 두 블록을 차례로 배치 수정 · [확인] 저장 · 최신 판정으로 풀리고, 확정은 [저장하러 가기]를 눌렀을 때만', async ({ page }) => {
  const { patches, confirms } = trackRequests(page);
  await reachDeadlock(page);
  const confirm = page.getByTestId('n5-confirm-button');
  const editor9102 = page.getByTestId('n5-block-editor-9102');
  const save9102 = page.getByTestId('n5-block-save-9102');
  const serverText9102 = await editor9102.inputValue();
  await expect(save9102).toBeDisabled(); // 바꾼 것이 없으면 꺼져 있다

  // 2~3. 첫 블록 배치 수정 — 번역문은 그대로인데 [확인]이 켜진다. 조작만으로는 PATCH 가 없다
  await moveUp(page, 9102, 320);
  await expect(save9102).toBeEnabled();
  await expect(editor9102).toHaveValue(serverText9102);
  expect(patches).toEqual([]);
  await expect(confirm).toBeDisabled(); // 로컬 초안이 정상처럼 보여도 확정은 막혀 있다

  // 4. [확인] → 기존 블록 PATCH 1회(layoutAdjust · 서버 번역문 · 최신 revision) · confirm 없음
  await save9102.click();
  await expect.poll(() => patches.length).toBe(1);
  const [first] = patches;
  expect(first.blockId).toBe(9102);
  expect(first.body.trans1).toBe(serverText9102);
  expect(first.body.layoutAdjust?.box?.y).toBeLessThan(855 - 56);
  const firstResponse = (await (await first.request.response())!.json()) as { block: { revision: number }; rerenderTaskId: number | null };
  expect(firstResponse.block.revision).toBe(first.body.revision + 1);
  expect(firstResponse.rerenderTaskId).not.toBeNull();
  await expect(save9102).toBeDisabled();

  // 5~6. 최신 판정 — 첫 블록 이탈이 풀리고, 두 번째 블록 때문에 확정은 계속 막힌다
  await expect(boundaryRow(page, 9102)).toHaveCount(0, { timeout: 40_000 });
  await expect(boundaryRow(page, 9111)).toBeVisible();
  await expect(confirm).toBeDisabled();

  // 7~8. 두 번째 블록도 같은 방법으로 — 두 블록 모두 정상
  await moveUp(page, 9111, 50);
  await expect(page.getByTestId('n5-block-save-9111')).toBeEnabled();
  await page.getByTestId('n5-block-save-9111').click();
  await expect.poll(() => patches.length).toBe(2);
  expect(patches[1].blockId).toBe(9111);
  expect(patches[1].body.layoutAdjust?.box).toBeTruthy();
  await expect(boundaryRow(page, 9111)).toHaveCount(0, { timeout: 40_000 });

  // 9. 다른 차단 조건이 없으면 확정 가능 — 아직 confirm 은 한 번도 보내지 않았다
  await expect(confirm).toBeEnabled({ timeout: 40_000 });
  expect(confirms).toEqual([]);

  // 10. 사용자가 [저장하러 가기]를 누를 때만 confirm(확인창이 뜨면 진행)
  await confirm.click();
  // 겹침 등 확인 항목이 있으면 확인창이 뜬다 — [계속]을 누른 뒤에만 confirm
  const proceed = page.getByTestId('n5-review-continue');
  await expect.poll(async () => confirms.length > 0 || (await proceed.isVisible()), { timeout: 20_000 }).toBe(true);
  if (confirms.length === 0) {
    expect(confirms).toEqual([]);
    await proceed.click();
  }
  await expect.poll(() => confirms.length, { timeout: 20_000 }).toBe(1);
  // 확정 때 다시 보낸 배치 PATCH 는 없다(이미 저장했다)
  expect(patches.filter((p) => 'layoutAdjust' in p.body)).toHaveLength(2);
});

test('저장 · 재판정 중에는 이전 입력의 판정으로 확정하지 않는다 — 새 렌더가 끝나 최신 판정이 올 때까지 「확인 중」', async ({ page }) => {
  await reachDeadlock(page);
  const confirm = page.getByTestId('n5-confirm-button');
  // 9111 을 먼저 고쳐 둔다(남은 차단이 9102 하나가 되게)
  await moveUp(page, 9111, 50);
  await page.getByTestId('n5-block-save-9111').click();
  await expect(boundaryRow(page, 9111)).toHaveCount(0, { timeout: 40_000 });

  await setMockParams(page, { mockRenderHold: '501' });
  await moveUp(page, 9102, 320);
  await page.getByTestId('n5-block-save-9102').click();
  // 서버 반영 뒤 새 렌더가 끝나지 않았다 — 이전 판정(경계 이탈)도 「문제 없음」도 아닌 판정 중 · 확정 차단
  await expect(page.getByTestId('n5-block-fit-judging-9102')).toBeVisible({ timeout: 15_000 });
  await expect(confirm).toBeDisabled();
  await page.waitForTimeout(2000);
  await expect(confirm).toBeDisabled();

  await setMockParams(page, { mockRenderHold: null });
  await expect(page.getByTestId('n5-block-fit-judging-9102')).toHaveCount(0, { timeout: 40_000 });
  await expect(boundaryRow(page, 9102)).toHaveCount(0);
  await expect(confirm).toBeEnabled({ timeout: 40_000 });
});

test('고쳐도 여전히 경계를 넘는 배치는 저장 뒤에도 확정을 막는다(실제 경계 이탈 차단 유지)', async ({ page }) => {
  await reachDeadlock(page);
  await moveUp(page, 9102, 20); // 56px 넘는 블록을 20px 만 올린다 — 여전히 이탈
  await page.getByTestId('n5-block-save-9102').click();
  await expect(page.getByTestId('n5-block-save-9102')).toBeDisabled({ timeout: 15_000 });
  await expect(page.getByTestId('n5-block-fit-judging-9102')).toHaveCount(0, { timeout: 40_000 });
  await expect(boundaryRow(page, 9102)).toBeVisible();
  await expect(page.getByTestId('n5-confirm-button')).toBeDisabled();
});

/** 블록 PATCH 실패 주입(e2e/n5-translation-save-failure.spec.ts 와 같은 방법) — 시도마다 Idempotency-Key · 본문을 남긴다 */
async function failBlockPatch(page: Page, mode: 'rejected' | 'network') {
  await page.evaluate((mode) => {
    const w = window as unknown as { __restoreFetch: () => void; __attempts: { key: string | null; body: string }[] };
    w.__attempts = [];
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (init?.method === 'PATCH' && /\/blocks\/\d+$/.test(url)) {
        w.__attempts.push({ key: new Headers(init.headers).get('Idempotency-Key'), body: String(init.body ?? '') });
        if (mode === 'network') return new Promise<Response>((_, reject) => setTimeout(() => reject(new TypeError('Failed to fetch')), 1_000));
        return Promise.resolve(
          new Response(JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'mock 거절', retryable: true, traceId: 't' } }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return originalFetch(input, init);
    };
    w.__restoreFetch = () => {
      window.fetch = originalFetch;
    };
  }, mode);
}
const attempts = (page: Page) => page.evaluate(() => (window as unknown as { __attempts: { key: string | null; body: string }[] }).__attempts);
const localTop = (page: Page, id: number) => page.getByTestId(`n5-block-overlay-${id}`).evaluate((el) => parseFloat((el as HTMLElement).style.top));

test('배치 저장 거절(503) — 배치 초안 · [확인] 유지, 확정 차단 유지, 다시 [확인]하면 저장된다', async ({ page }) => {
  await reachDeadlock(page);
  await moveUp(page, 9102, 320);
  const movedTop = await localTop(page, 9102);
  await failBlockPatch(page, 'rejected');
  await page.getByTestId('n5-block-save-9102').click();
  await expect(page.getByTestId('n5-block-save-9102')).toHaveText('확인');
  expect(await attempts(page)).toHaveLength(1);
  // 초안을 버리지 않는다 — 옮긴 자리 그대로 · 다시 누를 수 있다 · 서버 판정은 그대로(확정 차단)
  expect(await localTop(page, 9102)).toBeCloseTo(movedTop, 1);
  await expect(page.getByTestId('n5-block-save-9102')).toBeEnabled();
  await expect(boundaryRow(page, 9102)).toBeVisible();
  await expect(page.getByTestId('n5-confirm-button')).toBeDisabled();

  await page.evaluate(() => (window as unknown as { __restoreFetch: () => void }).__restoreFetch());
  await page.getByTestId('n5-block-save-9102').click();
  await expect(boundaryRow(page, 9102)).toHaveCount(0, { timeout: 40_000 });
});

test('배치 저장 결과 불명 — 같은 멱등 키 · 같은 본문으로 다시 확인한다(응답만 잃은 경우 서버 반영을 확인하고 판정이 풀린다)', async ({ page }) => {
  const { patches } = trackRequests(page);
  await reachDeadlock(page);
  // ?mockSave=drop-first — 첫 블록 PATCH 를 서버에 반영한 뒤 응답만 잃는다(기존 저장 복구 Mock)
  await setMockParams(page, { mockSave: 'drop-first' });
  await moveUp(page, 9102, 320);
  await page.getByTestId('n5-block-save-9102').click();
  await expect.poll(() => patches.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  const [a, b] = patches;
  expect(a.request.headers()['idempotency-key']).toBeTruthy();
  expect(b.request.headers()['idempotency-key']).toBe(a.request.headers()['idempotency-key']);
  expect(b.body).toEqual(a.body);
  await expect(boundaryRow(page, 9102)).toHaveCount(0, { timeout: 40_000 });
  await expect(page.getByTestId('n5-block-save-9102')).toBeDisabled();
});

test('배치 저장 재확인도 실패 — 기존 정책(PM 12-01) 그대로 서버 값으로 돌아가고 확정은 계속 막힌다', async ({ page }) => {
  await reachDeadlock(page);
  await moveUp(page, 9102, 320);
  await failBlockPatch(page, 'network');
  await page.getByTestId('n5-block-save-9102').click();
  // 같은 키로 한 번 다시 확인한다
  await expect.poll(async () => (await attempts(page)).length, { timeout: 20_000 }).toBe(2);
  const [x, y] = await attempts(page);
  expect(y.key).toBe(x.key);
  expect(y.body).toBe(x.body);
  await expect(page.getByTestId('n5-block-save-9102')).toHaveText('확인', { timeout: 20_000 });
  // 서버에 반영됐는지 모르는 배치로 확정이 열리지 않는다
  await expect(boundaryRow(page, 9102)).toBeVisible();
  await expect(page.getByTestId('n5-confirm-button')).toBeDisabled();
});

test('배치만 저장해도 다른 칸의 미저장 번역문은 보내지도 지우지도 않고, 실행 취소 · 다시 실행과 [확인] 상태가 맞는다', async ({ page }) => {
  const { patches } = trackRequests(page);
  await reachDeadlock(page);
  const otherEditor = page.getByTestId('n5-block-editor-9101');
  await otherEditor.fill('Unsaved draft in another cell');

  await moveUp(page, 9102, 320);
  const serverText = await page.getByTestId('n5-block-editor-9102').inputValue();
  await page.getByTestId('n5-block-save-9102').click();
  await expect.poll(() => patches.length).toBe(1);
  expect(patches[0].blockId).toBe(9102);
  expect(patches[0].body.trans1).toBe(serverText);
  await expect(page.getByTestId('n5-block-save-9102')).toBeDisabled();
  await expect(otherEditor).toHaveValue('Unsaved draft in another cell');
  await expect(page.getByTestId('n5-block-save-9101')).toBeEnabled();

  // 실행 취소 — 배치가 저장 전 자리로 돌아간 로컬 초안이 되고 [확인]이 다시 켜진다(서버에는 아직 보내지 않는다)
  await expect(page.getByTestId('n5-block-fit-judging-9102')).toHaveCount(0, { timeout: 40_000 });
  await page.getByTestId('n5-undo').click();
  await expect(page.getByTestId('n5-block-save-9102')).toBeEnabled();
  expect(patches).toHaveLength(1);
  // 다시 실행 — 저장한 자리와 같으면 보낼 배치가 없다
  await page.getByTestId('n5-redo').click();
  await expect(page.getByTestId('n5-block-save-9102')).toBeDisabled();
  expect(patches).toHaveLength(1);
});
