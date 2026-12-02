import { type Page, expect, test } from '@playwright/test';

import { MOCK_JOB_ID } from '@/lib/mock-api/fixtures';
import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 [저장하러 가기] 저장 장벽 — BE 계약(release 44e7164) 점검.
//
// confirm 은 「confirm 시점에 DB 에 저장 완료된 값」으로 최종 렌더 입력을 고정한다. PATCH 를 먼저 보냈다는 사실만으로
// PATCH 가 먼저 처리된다는 보장이 없고(같은 job row lock 을 먼저 잡는 쪽이 이긴다), 여러 block PATCH 는 한 transaction 이 아니다.
// 그래서 FE 는 저장이 필요한 모든 block PATCH 의 「성공 응답」을 받은 뒤에만 confirm 을 보낸다 — 서버 409 를 race 방지 수단으로 쓰지 않는다.
//
// 요청 시작·응답 도착 순서는 MSW 가 응답하기 전에 window.fetch 를 감싸 기록한다(page.route 는 Service Worker 응답을 가로채지 못한다).
// Mock 이다 — 실서버 lock 순서를 검증하지 않는다.
//
// PRD F-CFM-09(f078916 · PM 2026-12-01 확정): [저장하러 가기]는 [확인]하지 않은 번역문 초안을 저장하지 않는다(확인창 「저장되지 않은 번역문」).
// [저장하러 가기]가 저장하는 것은 배치(layoutAdjust) 초안뿐이라, 장벽(순서 · 지연 · 실패 · 충돌)은 배치 초안(moveBox)으로 재현한다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준이다');

const A = 9101;
const B = 9102;
const C = 9103;

type Opts = { holdBlock: number | null; failBlock: number | null };
type Barrier = { log: string[]; keys: string[]; bodies: string[]; opts: Opts; release: (() => void) | null };

/** fetch 를 감싸 「PATCH start/ok/fail」「POST confirm」「GET blocks」를 순서대로 남긴다. holdBlock 의 PATCH 응답은 release 전까지 붙잡는다 */
async function instrument(page: Page, opts: Opts) {
  await page.evaluate((opts) => {
    const w = window as unknown as { __barrier: Barrier };
    if (w.__barrier) {
      w.__barrier.opts = opts;
      return;
    }
    w.__barrier = { log: [], keys: [], bodies: [], opts, release: null };
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const { pathname } = new URL(url, location.href);
      const block = pathname.match(/\/blocks\/(\d+)$/);
      const method = (init?.method ?? 'GET').toUpperCase();
      const state = w.__barrier;
      if (method === 'PATCH' && block) {
        const id = Number(block[1]);
        state.log.push(`PATCH start ${id}`);
        state.keys.push(`${id}:${new Headers(init?.headers).get('Idempotency-Key')}`);
        state.bodies.push(String(init?.body ?? ''));
        if (state.opts.failBlock === id) {
          // 일반 500 — 저장 공통 계약상 결과 불명(같은 키·같은 본문 재확인 → 재확인도 실패하면 저장 실패 · PM 2026-12-01)
          state.log.push(`PATCH fail ${id}`);
          return new Response(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'mock 실패', retryable: true, traceId: 't' } }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const response = await original(input, init);
        if (state.opts.holdBlock === id) await new Promise<void>((resolve) => (state.release = resolve));
        state.log.push(`PATCH ${response.ok ? 'ok' : `fail(${response.status})`} ${id}`);
        return response;
      }
      if (method === 'POST' && pathname.endsWith('/confirm')) state.log.push('POST confirm');
      if (method === 'GET' && pathname.endsWith('/blocks')) state.log.push('GET blocks');
      return original(input, init);
    };
  }, opts);
}

const log = (page: Page) => page.evaluate(() => (window as unknown as { __barrier: Barrier }).__barrier.log);
const confirms = async (page: Page) => (await log(page)).filter((entry) => entry === 'POST confirm').length;

async function editDraft(page: Page, blockId: number, text: string) {
  const editor = page.getByTestId(`n5-block-editor-${blockId}`);
  await editor.scrollIntoViewIfNeeded();
  await editor.fill(text);
}

const overlayBox = async (page: Page, blockId: number) => (await page.getByTestId(`n5-block-overlay-${blockId}`).boundingBox())!;

/** 배치 초안 — 박스를 옮긴다(local 초안 · PATCH 없음). [저장하러 가기]가 이 초안을 저장한다. 옮기기 전 위치를 돌려준다 */
async function moveBox(page: Page, blockId: number, dx = 20, dy = 10) {
  const overlay = page.getByTestId(`n5-block-overlay-${blockId}`);
  // 선택된 block 의 번호는 pointer-events-none 이다 — 선택돼 있지 않을 때만 번호로 고른다
  if ((await overlay.getAttribute('aria-pressed')) !== 'true') await page.getByTestId(`n5-block-pin-${blockId}`).click();
  await expect(overlay).toHaveAttribute('aria-pressed', 'true');
  await overlay.scrollIntoViewIfNeeded();
  const before = await overlayBox(page, blockId);
  await page.mouse.move(before.x + before.width * 0.4, before.y + before.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width * 0.4 + dx, before.y + before.height * 0.6 + dy, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await overlayBox(page, blockId)).x - before.x)).not.toBe(0);
  return before;
}

const patchEntries = async (page: Page) => (await log(page)).filter((entry) => entry.startsWith('PATCH'));
const barrierState = (page: Page) => page.evaluate(() => (window as unknown as { __barrier: Barrier }).__barrier);
const serverBlock = (page: Page, blockId: number) =>
  page.evaluate(
    async ([jobId, blockId]) => {
      const blocks = (await (await fetch(`/jobs/${jobId}/blocks`)).json()) as { id: number; revision: number; trans1: string; layoutAdjust: { box?: unknown } | null }[];
      return blocks.find((block) => block.id === blockId)!;
    },
    [MOCK_JOB_ID, blockId] as const,
  );

test.beforeEach(async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-clean' });
});

test('Case 1 — 한 block 배치 저장: PATCH start → PATCH 성공 → GET blocks → confirm', async ({ page }) => {
  await instrument(page, { holdBlock: null, failBlock: null });
  await moveBox(page, A);
  await page.getByTestId('n5-confirm-button').click();

  await expect.poll(() => confirms(page), { timeout: 30_000 }).toBe(1);
  const entries = await log(page);
  const confirmAt = entries.indexOf('POST confirm');
  expect(entries.indexOf(`PATCH start ${A}`)).toBeLessThan(entries.indexOf(`PATCH ok ${A}`));
  expect(entries.indexOf(`PATCH ok ${A}`)).toBeLessThan(confirmAt);
  expect(entries.lastIndexOf('GET blocks', confirmAt)).toBeGreaterThan(entries.indexOf(`PATCH ok ${A}`));
  // 배치만 보낸다 — trans1 은 서버에 저장된 문장 그대로
  const { bodies } = await barrierState(page);
  expect(bodies).toHaveLength(1);
  expect(JSON.parse(bodies[0]).layoutAdjust?.box).toBeTruthy();
});

test('Case 2 — 세 block 배치 저장: 하나씩 순서대로, 세 PATCH 모두 성공 응답 뒤 confirm 1회', async ({ page }) => {
  await instrument(page, { holdBlock: null, failBlock: null });
  await moveBox(page, A);
  await moveBox(page, B);
  await moveBox(page, C);
  await page.getByTestId('n5-confirm-button').click();

  await expect.poll(() => confirms(page), { timeout: 30_000 }).toBe(1);
  const entries = await log(page);
  // 하나씩 저장한다 — 앞 PATCH 의 성공 응답을 받은 뒤 다음 PATCH 를 시작한다(중복 요청 없음)
  expect(await patchEntries(page)).toEqual([`PATCH start ${A}`, `PATCH ok ${A}`, `PATCH start ${B}`, `PATCH ok ${B}`, `PATCH start ${C}`, `PATCH ok ${C}`]);
  const confirmAt = entries.indexOf('POST confirm');
  for (const id of [A, B, C]) expect(entries.indexOf(`PATCH ok ${id}`)).toBeLessThan(confirmAt);
  expect(entries.lastIndexOf('GET blocks', confirmAt)).toBeGreaterThan(entries.indexOf(`PATCH ok ${C}`));
  await page.waitForTimeout(1_000);
  expect(await confirms(page)).toBe(1);
});

test('Case 3 — 마지막 배치 PATCH 지연: C 응답 전에는 confirm 0회(강제 클릭 포함) · C 성공 뒤에만 confirm', async ({ page }) => {
  await instrument(page, { holdBlock: C, failBlock: null });
  await moveBox(page, A);
  await moveBox(page, B);
  await moveBox(page, C);
  const button = page.getByTestId('n5-confirm-button');
  await button.click();

  await expect.poll(async () => (await log(page)).includes(`PATCH start ${C}`), { timeout: 20_000 }).toBe(true);
  expect(await log(page)).toEqual(expect.arrayContaining([`PATCH ok ${A}`, `PATCH ok ${B}`]));
  await expect(button).toBeDisabled();
  // 버튼 비활성만이 아니라 핸들러 ref guard 도 막는다 — 강제 클릭·DOM click 이벤트
  await button.click({ force: true });
  await button.evaluate((el) => (el as HTMLButtonElement).click());
  await page.waitForTimeout(2_000);
  expect(await confirms(page)).toBe(0);
  expect((await patchEntries(page)).filter((entry) => entry === `PATCH start ${C}`)).toHaveLength(1); // 강제 클릭이 저장을 다시 시작하지 않는다

  await page.evaluate(() => (window as unknown as { __barrier: Barrier }).__barrier.release?.());
  await expect.poll(() => confirms(page), { timeout: 30_000 }).toBe(1);
  const entries = await log(page);
  expect(entries.indexOf(`PATCH ok ${C}`)).toBeLessThan(entries.indexOf('POST confirm'));
  await page.waitForTimeout(1_000);
  expect(await confirms(page)).toBe(1);
});

test('Case 4 — A 성공 · B 500(결과 불명) → 같은 키 재확인도 실패 → confirm 0회 · N5 유지 · B 배치는 서버 값 · C 초안 유지 · B 선택', async ({ page }) => {
  await instrument(page, { holdBlock: null, failBlock: B });
  await moveBox(page, A);
  const bServer = await moveBox(page, B);
  await moveBox(page, C);
  const cMoved = await overlayBox(page, C);
  await page.getByTestId('n5-confirm-button').click();

  await expect(page.getByTestId('n5-confirm-error')).toContainText('저장하지 못한 수정');
  await page.waitForTimeout(1_000);
  // B 는 같은 기록으로 한 번 더 확인한다(새 키 아님). 실패한 뒤 C 는 저장하지 않는다
  expect(await patchEntries(page)).toEqual([`PATCH start ${A}`, `PATCH ok ${A}`, `PATCH start ${B}`, `PATCH fail ${B}`, `PATCH start ${B}`, `PATCH fail ${B}`]);
  const { keys, bodies } = await barrierState(page);
  expect(keys[1]).toBe(keys[2]);
  expect(bodies[1]).toBe(bodies[2]);
  expect(await confirms(page)).toBe(0);
  await expect(page.getByTestId('n5-panel')).toBeVisible();
  // 재확인 실패 — B 배치는 마지막 확인값(서버 값)으로 돌아간다(PM 2026-12-01). 저장하지 않은 C 초안은 그대로다
  await expect.poll(async () => Math.round((await overlayBox(page, B)).x - bServer.x)).toBe(0);
  await expect.poll(async () => Math.round((await overlayBox(page, C)).x - cMoved.x)).toBe(0);
  await expect(page.getByTestId(`n5-block-row-${B}`)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('n5-confirm-button')).toBeEnabled();
});

test('Case 5 — 배치 PATCH 409 REVISION_CONFLICT → confirm 0회 · N5 유지 · 충돌 표시 · 옮긴 박스 유지', async ({ page }) => {
  await instrument(page, { holdBlock: null, failBlock: null });
  await moveBox(page, B);
  const moved = await overlayBox(page, B);
  // 다른 클라이언트가 먼저 같은 block 을 저장해 서버 revision 을 올린다(화면 캐시를 거치지 않는 직접 요청)
  const setupStatus = await page.evaluate(
    async ([jobId, blockId]) => {
      const blocks = (await (await fetch(`/jobs/${jobId}/blocks`)).json()) as { id: number; revision: number }[];
      const current = blocks.find((block) => block.id === blockId)!;
      const res = await fetch(`/jobs/${jobId}/blocks/${blockId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trans1: 'Other client', revision: current.revision }),
      });
      return res.status;
    },
    [MOCK_JOB_ID, B] as const,
  );
  expect(setupStatus).toBe(200);
  const before = (await log(page)).length;

  await page.getByTestId('n5-confirm-button').click();

  await expect(page.getByTestId(`n5-block-conflict-${B}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('n5-confirm-error')).toContainText('저장하지 못한 수정');
  await page.waitForTimeout(1_000);
  const entries = (await log(page)).slice(before);
  expect(entries.filter((entry) => entry.startsWith('PATCH'))).toEqual([`PATCH start ${B}`, `PATCH fail(409) ${B}`]);
  expect(await confirms(page)).toBe(0);
  await expect(page.getByTestId('n5-panel')).toBeVisible();
  // 409 는 분명한 거절이다 — 옮긴 박스(local 초안)를 지키고 서버값으로 덮지 않는다
  const kept = await overlayBox(page, B);
  expect(Math.abs(kept.x - moved.x)).toBeLessThan(1);
  expect(Math.abs(kept.y - moved.y)).toBeLessThan(1);
  await expect(page.getByTestId(`n5-block-conflict-${B}`)).toBeVisible();
});

test('Case 7 — F-CFM-09: 배치 초안 + 미확인 번역 초안 → 배치만 저장(trans1 = 서버 문장) → 확인창 · 돌아가면 초안 유지 · 진행하면 서버 문장으로 confirm 1회', async ({ page }) => {
  await instrument(page, { holdBlock: null, failBlock: null });
  const savedB = (await serverBlock(page, B)).trans1;
  await moveBox(page, A);
  await editDraft(page, B, 'Unconfirmed B');
  await page.getByTestId('n5-confirm-button').click();

  // 배치 초안만 PATCH — 번역 초안은 자동 저장하지 않는다
  const dialog = page.getByTestId('n5-review-dialog');
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByTestId('n5-review-group-unsaved-translation')).toBeVisible();
  expect(await patchEntries(page)).toEqual([`PATCH start ${A}`, `PATCH ok ${A}`]);
  expect(JSON.parse((await barrierState(page)).bodies[0]).trans1).not.toBe('Unconfirmed B');
  expect(await confirms(page)).toBe(0);

  // 돌아가서 확인하기 — 창만 닫히고 초안은 그대로, 확정 0
  await page.getByTestId('n5-review-cancel').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId(`n5-block-editor-${B}`)).toHaveValue('Unconfirmed B');
  expect(await confirms(page)).toBe(0);

  // 다시 [저장하러 가기] → 저장할 배치가 없어 PATCH 없이 확인창 → 진행하면 서버 문장으로 확정 1회(A 를 다시 저장하지 않는다)
  await page.getByTestId('n5-confirm-button').click();
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('button', { name: '저장하러 가기' }).click();
  await expect.poll(() => confirms(page), { timeout: 30_000 }).toBe(1);
  expect(await patchEntries(page)).toEqual([`PATCH start ${A}`, `PATCH ok ${A}`]);
  expect((await serverBlock(page, B)).trans1).toBe(savedB);
  expect((await serverBlock(page, A)).layoutAdjust?.box).toBeTruthy();
});

test('Case 6 — 저장할 변경 없음 → PATCH 0회 · confirm 1회', async ({ page }) => {
  await instrument(page, { holdBlock: null, failBlock: null });
  await page.getByTestId('n5-confirm-button').click();

  await expect.poll(() => confirms(page), { timeout: 30_000 }).toBe(1);
  expect((await log(page)).filter((entry) => entry.startsWith('PATCH'))).toEqual([]);
});
