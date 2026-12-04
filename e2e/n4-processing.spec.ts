import { test, expect, type Page } from '@playwright/test';

import { MOCK_BRAND_ID, MOCK_JOB_ID } from '@/lib/mock-api/fixtures';

import {
  expectCompletionCopy,
  expectCompletionPresentation,
  expectSingleActive,
  expectSmoothProcessing,
  formatTimeline,
  onScreen,
  processingSnaps,
  recordProcessing,
  type DomSnap,
} from './helpers/processing-recorder';
import { pickRegulatoryClass } from './helpers/n1-regulatory-class';
import { submitN1WithoutSalesSite } from './helpers/n1-sales-site-confirm';

// ─────────────────────────────────────────────────────────────────
// N4 — "번역 진행 중" 화면(단계 표시는 「번역 중」) 묶음 표시 회귀 검증 (Figma 1821:48003 · 1821:48808).
//
// 세 가지를 따로 본다.
// - 서버에서 관측한 N4 상태(stages: inpaint→translate→verify→render) → 이번 poll 의 묶음·caption.
//   서버는 섹션별로 병렬이라 여러 stage 가 함께 running 일 수 있지만, 화면은 아직 완료되지 않은 가장 앞 묶음 하나만
//   진행 중이다(「진행 중」 최대 1개).
// - 화면의 묶음 4개 — 01 = inpaint+translate, 02 = verify, 03·04 = render(서버에 03/04 substage 가 없어 render 동안
//   03 진행 중 · 04 대기, 03 → 04 순서를 만들지 않는다)
// - 표시 progress 숫자 — 진행 중 묶음이 상한만 열고, 숫자는 점프·감소 없이 오르며 currentStep=N4 동안 100 이
//   되지 않는다
// N4 전체 완료는 서버 currentStep=N5 뿐이다. render=done·progress=1 만으로 완료로 보지 않는다. N5 응답을
// 받은 뒤에만 N4 화면이 100% 와 모든 묶음 완료를 잠깐 보여 주고 N5 로 넘어간다.
// 섹션마다 단계가 다른 응답은 lib/msw/handlers.ts __pixlateMockN4Script 로 poll 마다 지정한다.
// ─────────────────────────────────────────────────────────────────

async function selectFirstValidOption(page: Page, index: number) {
  const select = page.getByRole('combobox').nth(index);
  const firstRealOption = select.locator('option').nth(1);
  const value = await firstRealOption.getAttribute('value');
  if (!value) throw new Error(`combobox[${index}]에 선택 가능한 option이 없습니다`);
  await select.selectOption(value);
}

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

/** N1 진입부터 N4(「번역 진행 중」) 화면 도달까지 이동한다. */
async function reachN4(page: Page): Promise<void> {
  await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
  await page.getByPlaceholder('상품 이름을 입력해주세요').fill('N4 stage mapping 검증');
  await selectFirstValidOption(page, 0);
  await selectFirstValidOption(page, 1);
  await page.getByRole('button', { name: '선택하기' }).click();
  await page.getByRole('dialog', { name: '카테고리 선택' }).getByRole('button', { name: '선케어' }).click();
  await page.getByRole('dialog', { name: '카테고리 선택' }).getByRole('button', { name: '선크림' }).click();
  await page.getByRole('dialog', { name: '카테고리 선택' }).getByRole('button', { name: '확인' }).click(); // PRD F-SRC-04 — [확인]으로 확정
  await page.getByRole('checkbox', { name: /외부 AI 서비스로 전송됨을 확인했습니다/ }).check(); // F-ACC-04 책임 동의
  await pickRegulatoryClass(page, '화장품'); // 규제 분류 — 드롭다운(native select 아님)
  await page.getByLabel('파일 선택').setInputFiles({
    name: 'n4-processing.png',
    mimeType: 'image/png',
    buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
  });
  await submitN1WithoutSalesSite(page);
  await page.waitForURL(new RegExp(`/jobs/${MOCK_JOB_ID}$`));
  // 기본 mock N2 는 analyze → finalize → judge 를 poll 마다 보여 준 뒤 N3 로 간다(약 11초)
  await page.getByRole('button', { name: '이대로 진행' }).waitFor({ state: 'visible', timeout: 30_000 });
  await page.getByRole('button', { name: '이대로 진행' }).click();
}

async function readProgress(page: Page): Promise<number> {
  return Number(await page.getByRole('progressbar').getAttribute('aria-valuenow'));
}

const P = '대기';
const A = '진행 중';
const D = '완료';
const rowsOf = (...states: string[]) => Object.fromEntries(states.map((state, i) => [`0${i + 1}`, state]));
const RENDER_CAPTION = '번역 결과 이미지 적용 중';
const TRANSLATE_CAPTION = '번역·용어 맞춤 중';

type N4Snapshot = { rows: Record<string, string>; progress: number; caption: string };

/**
 * N4 화면의 단계 묶음(01~04)·표시 progress·GIF caption 을 DOM 변화마다 기록한다(연속 중복 제거).
 * N4 heading 이 보이는 동안만 기록한다 — N5 로 넘어간 뒤 값은 섞지 않는다.
 */
async function recordN4Snapshots(page: Page) {
  await page.addInitScript(
    ({ captions }) => {
      const w = window as unknown as { __n4Log: N4Snapshot[] };
      w.__n4Log = [];
      const snapshot = () => {
        const onN4 = Array.from(document.querySelectorAll('h1, h2, h3')).some((h) => h.textContent?.trim() === '번역 진행 중');
        const bar = document.querySelector('[role="progressbar"]');
        const groups = Array.from(document.querySelectorAll('[data-testid="processing-step"]'));
        if (!onN4 || !bar || groups.length !== 4) return;
        // 키는 사용자 단계 묶음 번호(Figma 1821:48015 — 01~04), 값은 그 묶음의 상태 글자 하나
        const rows: Record<string, string> = {};
        groups.forEach((g) => {
          const no = g.querySelector('[data-testid="processing-step-no"]')?.textContent?.trim() ?? '';
          rows[no] = g.querySelector('[data-testid="processing-step-status"]')?.textContent?.trim() ?? '';
        });
        const text = document.body.textContent ?? '';
        const caption = captions.find((c) => text.includes(c)) ?? '';
        const entry = { rows, progress: Number(bar.getAttribute('aria-valuenow')), caption };
        const last = w.__n4Log[w.__n4Log.length - 1];
        if (!last || JSON.stringify(last) !== JSON.stringify(entry)) w.__n4Log.push(entry);
      };
      const start = () =>
        new MutationObserver(snapshot).observe(document.documentElement, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['aria-valuenow'],
        });
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
      else start();
    },
    {
      captions: ['원문 제거·배경 복원 중', TRANSLATE_CAPTION, '규제 기준 확인 중', RENDER_CAPTION],
    },
  );
}

const n4Log = (page: Page) => page.evaluate(() => (window as unknown as { __n4Log: N4Snapshot[] }).__n4Log);
const allDone = (rows: Record<string, string>) => Object.values(rows).every((v) => v === D);

/** N4 동안 공통으로 지켜야 하는 것: 100% 없음 · 모든 묶음 완료 없음 · 진행 중 최대 1개 · 숫자 감소 없음 */
function expectN4Invariants(log: N4Snapshot[]) {
  const dump = JSON.stringify(log);
  expect(log.length, dump).toBeGreaterThan(0);
  for (const entry of log) {
    expect(entry.progress, `N4 동안 100% 금지: ${dump}`).toBeLessThan(100);
    expect(allDone(entry.rows), `N4 동안 모든 묶음 완료 금지: ${dump}`).toBe(false);
    expect(Object.values(entry.rows).filter((v) => v === A).length, `진행 중은 최대 1개: ${dump}`).toBeLessThanOrEqual(1);
  }
  for (let i = 1; i < log.length; i += 1) {
    expect(log[i].progress, `표시 progress 감소: ${log.map((e) => e.progress).join(' → ')}`).toBeGreaterThanOrEqual(log[i - 1].progress);
  }
}

const n4Stage = (key: string, status: 'pending' | 'running' | 'done' | 'failed') => ({ key, label: key, status });

/** 섹션마다 단계가 다른 응답 — A 섹션 render 완료, B 섹션은 아직 번역 중(render 시도 없음) */
const PARTIAL_RENDER_DONE = { progress: 0.65, stages: [n4Stage('translate', 'running'), n4Stage('render', 'done')] };
/** 그 다음 B 섹션 render 시도가 생겨 running — 서버 global progress 는 오히려 내려간다 */
const LATER_RENDER_RUNNING = { progress: 0.6, stages: [n4Stage('render', 'running')] };

async function setN4Script(page: Page, script: unknown[]) {
  await page.addInitScript((s) => {
    (globalThis as Record<string, unknown>).__pixlateMockN4Script = s;
  }, script);
}

test('N4 — stage 실패를 받으면 기존 실패 안내가 뜨고 표시 progress 는 시간이 지나도 오르지 않는다', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.clock.install();
  await reachN4(page);
  await expect(page.getByRole('heading', { name: '번역 진행 중' })).toBeVisible({ timeout: 5_000 });

  await page.evaluate(() => {
    (globalThis as Record<string, unknown>).__pixlateMockN4Fail = true;
  });
  // 부분 실패의 내부 진단 박스(unitType·errorCode)는 N4 에 내지 않는다 — 진행 표시가 멈추는 것으로 확인한다
  await page.clock.fastForward('00:10');
  await expect(page.getByText('일부 항목을 처리하지 못했습니다')).toHaveCount(0);
  const atFailure = await readProgress(page);

  await page.clock.fastForward('05:00');
  await page.clock.fastForward('00:05');
  expect(await readProgress(page)).toBe(atFailure);
  // 실패를 완료처럼 처리하지 않는다 — N4 화면에 그대로 남는다
  await expect(page.getByRole('heading', { name: '번역 진행 중' })).toBeVisible();
  expect(atFailure).toBeLessThan(100);
});

test('N4 A — 일부 섹션 render=done 이어도 translate 가 running 이면 완료가 아니고, 다음 render running 에서도 100% 가 아니다', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await setN4Script(page, [PARTIAL_RENDER_DONE, PARTIAL_RENDER_DONE, LATER_RENDER_RUNNING]);
  await recordN4Snapshots(page);
  await reachN4(page);
  await expect(page.getByRole('heading', { name: '번역 진행 중' })).toBeVisible({ timeout: 5_000 });

  // tick 1: 현재 관측 가능한 running 은 translate(01 묶음) — render=done 을 우선하지 않는다. 응답에 없는 inpaint 를 완료로
  // 보지 않으므로 01 묶음은 진행 중 그대로다
  await expect.poll(async () => (await n4Log(page)).at(-1)?.rows, { timeout: 10_000 }).toEqual(rowsOf(A, P, P, P));
  await expect(page.getByTestId('processing-log-status')).toHaveText(TRANSLATE_CAPTION);
  const atTranslate = await readProgress(page);
  expect(atTranslate).toBeLessThan(100);

  // tick 2: render running(서버 progress 0.65 → 0.60) — 여전히 N4, 100% 아님, render 표시(03 진행 중 · 04 대기)
  await expect.poll(async () => (await n4Log(page)).at(-1)?.rows, { timeout: 10_000 }).toEqual(rowsOf(D, D, A, P));
  await expect(page.getByTestId('processing-log-status')).toHaveText(RENDER_CAPTION);
  await expect(page.getByRole('heading', { name: '번역 진행 중' })).toBeVisible();
  const atRender = await readProgress(page);
  expect(atRender).toBeLessThan(100);
  // 숫자는 서버 progress 가 내려가도 tick 1 보다 내려가지 않는다(행 상태와 별개인 UX 규칙)
  expect(atRender).toBeGreaterThanOrEqual(atTranslate);

  const log = await n4Log(page);
  expectN4Invariants(log);
  await expect(page.locator('[data-testid="n5-panel"]')).toHaveCount(0);
});

test('N4 B — render=done 이 아니라 서버 currentStep=N5 가 와야 N5 로 이동한다', async ({ page }) => {
  test.setTimeout(60_000);
  const rec = await recordProcessing(page);
  await setN4Script(page, [
    PARTIAL_RENDER_DONE,
    PARTIAL_RENDER_DONE,
    LATER_RENDER_RUNNING,
    LATER_RENDER_RUNNING,
    { progress: 1, stages: [n4Stage('render', 'done')], advance: true },
  ]);
  await reachN4(page);
  await expect(page.getByRole('heading', { name: '번역 진행 중' })).toBeVisible({ timeout: 5_000 });

  await expect(page.locator('[data-testid="n5-panel"]')).toBeVisible({ timeout: 20_000 });
  // N5 응답 전까지 N4 화면은 100%·전부 완료를 그리지 않았다 — 그 뒤에만 완료 표시를 하고 넘어간다
  const timeline = formatTimeline(rec);
  const snaps = processingSnaps(rec, '번역 진행 중', 'N5');
  expectSmoothProcessing(snaps, timeline);
  expect(snaps.some((s) => s.rows === 'DDDD'), timeline).toBe(false);
  expect(snaps.some((s) => s.rows === 'APPP'), timeline).toBe(true);
  expect(snaps.some((s) => s.rows === 'DDAP'), timeline).toBe(true);
  rowSequence(snaps);
  expectCompletionPresentation(rec, '번역 진행 중', 'N5', timeline);
  const steps = rec.polls.map((p) => p.currentStep);
  expect(steps.filter((s) => s === 'N4').length, steps.join(',')).toBeGreaterThanOrEqual(4);
  expect(steps.at(-1)).toBe('N5');
});

test('N4 C — 첫 render 관측이 progress=0.9 여도 render 는 03 진행 중 · 04 대기이고, 시간이 지나도 04 로 넘어가지 않는다', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.clock.install();
  await setN4Script(page, [{ progress: 0.9, stages: [n4Stage('render', 'running')] }]);
  await recordN4Snapshots(page);
  await reachN4(page);
  await expect(page.getByRole('heading', { name: '번역 진행 중' })).toBeVisible({ timeout: 5_000 });

  await expect.poll(async () => (await n4Log(page)).at(-1)?.rows, { timeout: 10_000 }).toEqual(rowsOf(D, D, A, P));
  await expect(page.getByTestId('processing-log-status')).toHaveText(RENDER_CAPTION);
  // 시간이 지나도 03 → 04 로 넘어가는 최소 체류·자동 전환이 없다
  await page.clock.fastForward('05:00');
  await expect.poll(async () => (await n4Log(page)).at(-1)?.rows).toEqual(rowsOf(D, D, A, P));

  const log = await n4Log(page);
  expectN4Invariants(log);
  // render 하나를 03·04 가 함께 설명한다 — 서버가 준 적 없는 "04 진행 중"을 그리지 않는다
  for (const e of log) expect(e.rows['04'], JSON.stringify(log)).toBe(P);
  expect(log.every((e) => JSON.stringify(e.rows) === JSON.stringify(rowsOf(D, D, A, P))), JSON.stringify(log)).toBe(true);
});

test('N4 D — jobStatus=failed·render=done·progress=1 이어도 완료가 아니고 N4 오류 화면에 머문다', async ({ page }) => {
  test.setTimeout(60_000);
  await page.clock.install();
  await setN4Script(page, [
    {
      progress: 1,
      stages: [n4Stage('render', 'done')],
      items: [
        {
          taskId: 9301,
          taskType: 'render',
          unitType: 'section',
          unitId: 9301,
          status: 'failed',
          uiStatus: 'failed',
          retryCount: 3,
          maxRetry: 3,
          retryable: false,
          errorCode: 'RENDER_FAILED',
          revision: null,
        },
      ],
      fail: true,
    },
  ]);
  await reachN4(page);
  await expect(page.getByRole('heading', { name: '번역 진행 중' })).toBeVisible({ timeout: 5_000 });

  await expect(page.getByTestId('processing-error')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('번역을 완료하지 못했습니다')).toBeVisible();
  const atFailure = await readProgress(page);
  expect(atFailure).toBeLessThan(100);

  await page.clock.fastForward('05:00');
  await page.clock.fastForward('00:05');
  expect(await readProgress(page)).toBe(atFailure);
  await expect(page.getByRole('heading', { name: '번역 진행 중' })).toBeVisible();
  await expect(page.locator('[data-testid="n5-panel"]')).toHaveCount(0);
});

// ── 로딩 표현 안정화: 서버 관측 단계 · 표시 % · 실제 완료(N5) 를 분리 ──
const N4_TITLE = '번역 진행 중';
const INPAINT_CAPTION = '원문 제거·배경 복원 중';
const N4_COMPLETION_COPY = {
  heading: '번역 완료',
  line: '번역과 이미지 적용이 완료되었습니다.',
  hint: '검수 화면으로 이동합니다.',
};

/** 묶음 상태 시퀀스(연속 중복 제거). 모든 기록에서 진행 중 묶음·「진행 중」 글자가 최대 1개인지도 함께 확인한다 */
const rowSequence = (snaps: DomSnap[]) => {
  expectSingleActive(snaps, snaps.map((s) => `${s.rows} active=${s.activeTexts}`).join('\n'));
  return snaps.map((s) => s.rows).filter((r, i, arr) => r !== arr[i - 1]);
};

test('N4 E-1 — 빠른 서버(inpaint → render → N5)면 보지 않은 단계를 재생하지 않고, % 는 점프 없이 오르며 N5 응답 뒤에만 100 을 보여 준다', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const rec = await recordProcessing(page);
  await setN4Script(page, [
    { progress: 0.1, stages: [n4Stage('inpaint', 'running')] },
    { progress: 0.1, stages: [n4Stage('inpaint', 'running')] },
    { progress: 0.8, stages: [n4Stage('render', 'running')] },
    { progress: 0.8, stages: [n4Stage('render', 'running')] },
    { progress: 1, stages: [n4Stage('render', 'done')], advance: true },
  ]);
  await reachN4(page);
  await expect(page.locator('[data-testid="n5-panel"]')).toBeVisible({ timeout: 30_000 });

  const timeline = formatTimeline(rec);
  const snaps = processingSnaps(rec, N4_TITLE, 'N5');
  // 관측하지 않은 verify(02) 진행 중을 만들지 않는다
  expect(rowSequence(snaps), timeline).toEqual(['APPP', 'DDAP']);
  expectSmoothProcessing(snaps, timeline);
  expectCompletionPresentation(rec, N4_TITLE, 'N5', timeline);
});

test('N4 E-2 — 기본 순차 mock: 행은 서버 단계 순서대로, % 는 단계 전환 순간에도 점프·감소 없이, N5 응답 뒤 100 을 보고 N5 로 간다', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const rec = await recordProcessing(page);
  await reachN4(page);
  await expect(page.locator('[data-testid="n5-panel"]')).toBeVisible({ timeout: 40_000 });

  const timeline = formatTimeline(rec);
  const snaps = processingSnaps(rec, N4_TITLE, 'N5');
  const seq = rowSequence(snaps);
  // 2초 polling 이 놓친 단계는 건너뛸 수 있지만, 순서가 뒤로 가지 않는다
  // inpaint·translate 는 같은 01 묶음이라 그 사이에서는 묶음이 바뀌지 않는다
  const order = ['APPP', 'DAPP', 'DDAP'];
  for (let i = 1; i < seq.length; i += 1) expect(order.indexOf(seq[i]), timeline).toBeGreaterThan(order.indexOf(seq[i - 1]));
  expect(seq.at(-1), timeline).toBe('DDAP');
  // 03·04 는 render 하나를 함께 설명한다 — 처리 중 04 는 대기다
  for (const s of snaps) expect(s.rows[3], timeline).toBe('P');
  expectSmoothProcessing(snaps, timeline);
  expectCompletionPresentation(rec, N4_TITLE, 'N5', timeline);
});

test('N4 E-3 — 섹션 병렬: 네 단계가 함께 running 이어도 가장 앞 미완료 묶음(01) 하나만 진행 중이고 % 상한도 01 구간(39)이다', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const rec = await recordProcessing(page);
  // 실제 서버 stages 는 task_type 집계라(하나라도 running → running) 여러 단계가 함께 running 일 수 있다
  const parallel = (progress: number) => ({
    progress,
    stages: [n4Stage('inpaint', 'running'), n4Stage('translate', 'running'), n4Stage('verify', 'running'), n4Stage('render', 'running')],
  });
  await setN4Script(page, [{ progress: 0.02, stages: [n4Stage('inpaint', 'running')] }, parallel(0.3), parallel(0.5), parallel(0.7)]);
  await reachN4(page);
  await expect(page.getByRole('heading', { name: N4_TITLE })).toBeVisible({ timeout: 5_000 });
  await page.waitForTimeout(12_000);

  const timeline = formatTimeline(rec);
  const snaps = processingSnaps(rec, N4_TITLE, 'N5');
  // 서버 작업은 병렬 그대로지만 화면은 01 묶음 하나만 진행 중이다 — 뒤 묶음을 진행 중으로 올리지 않는다
  expect(rowSequence(snaps), timeline).toEqual(['APPP']);
  // caption 도 진행 중 묶음(01)의 running stage 를 설명한다 — 병렬 문구로 바꾸지 않는다
  expect(new Set(snaps.map((d) => d.cap)), timeline).toEqual(new Set([INPAINT_CAPTION]));
  expectSmoothProcessing(snaps, timeline);
  // 표시 % 상한은 진행 중 묶음(01) 기준이다 — 뒤쪽 running stage 로 80~90% 까지 열지 않는다
  for (const d of snaps) expect(d.pct!, `01 묶음 상한(39)\n${timeline}`).toBeLessThanOrEqual(39);
});

test('N4 E-4 — 같은 브라우저 context 에서 N1 → N5 를 두 번 실행해도 두 실행이 같은 정책으로 보인다', async ({ page }) => {
  test.setTimeout(150_000);
  const rec = await recordProcessing(page);
  const runs: { from: number; until: number }[] = [];
  for (let run = 0; run < 2; run += 1) {
    const from = Date.now();
    await reachN4(page);
    await expect(page.locator('[data-testid="n5-panel"]')).toBeVisible({ timeout: 40_000 });
    runs.push({ from, until: Date.now() });
  }

  const views = runs.map(({ from, until }) => {
    const polls = rec.polls.filter((p) => p.t >= from && p.t <= until && (p.currentStep === 'N4' || p.currentStep === 'N5'));
    const snaps = processingSnaps(rec, N4_TITLE, 'N5', from).filter((s) => s.t <= until);
    return { polls: polls.map((p) => `${p.currentStep} ${p.stages}`), snaps, timeline: formatTimeline(rec, from, until) };
  });
  const both = views.map((v, i) => `── run ${i + 1}\n${v.timeline}`).join('\n');
  for (const [i, v] of views.entries()) {
    // 매 실행은 처음(0 근처)에서 시작한다 — 이전 실행의 표시 % 를 이어받지 않는다
    expect(v.snaps[0].pct!, `run ${i + 1} 첫 표시 %\n${both}`).toBeLessThanOrEqual(5);
    expect(v.snaps[0].rows, `run ${i + 1} 첫 묶음\n${both}`).toBe('APPP');
    expectSmoothProcessing(v.snaps, both);
    expectCompletionPresentation(rec, N4_TITLE, 'N5', both, runs[i].from);
  }
  // 서버(mock) poll 순서와 화면 행 순서가 두 실행에서 같다
  expect(views[1].polls, both).toEqual(views[0].polls);
  expect(rowSequence(views[1].snaps), both).toEqual(rowSequence(views[0].snaps));
});

test('N4 E-5 — N4 도중 새로 시작(페이지 이동)한 다음 실행이 이전 실행의 표시 % 에서 시작하지 않는다', async ({ page }) => {
  test.setTimeout(150_000);
  const rec = await recordProcessing(page);
  await reachN4(page);
  // 첫 실행을 verify(02) 진행 중에 끊는다 — 화면 unmount 정리 없이 페이지가 바뀐다
  await expect.poll(() => onScreen(rec.dom, N4_TITLE).at(-1)?.rows, { timeout: 30_000 }).toBe('DAPP');
  // 이전 화면을 먼저 떠난 뒤에 두 번째 실행 시각을 잰다 — 그러지 않으면 아직 남아 있던 첫 실행 화면(DAPP)의 마지막 기록이
  // 두 번째 실행의 첫 표시로 섞인다(측정 경합). 정리 없이 페이지가 바뀌는 조건은 같다(전체 이동)
  await page.goto('about:blank');
  const secondFrom = Date.now();
  await reachN4(page);
  await expect(page.locator('[data-testid="n5-panel"]')).toBeVisible({ timeout: 40_000 });

  const timeline = formatTimeline(rec, secondFrom);
  const snaps = processingSnaps(rec, N4_TITLE, 'N5', secondFrom);
  expect(snaps[0].rows, timeline).toBe('APPP');
  expect(snaps[0].pct!, `두 번째 실행 첫 표시 %\n${timeline}`).toBeLessThanOrEqual(5);
  expectSmoothProcessing(snaps, timeline);
  expectCompletionPresentation(rec, N4_TITLE, 'N5', timeline, secondFrom);
});

test('N4 E-6 — N5 응답 뒤 완료 표시 동안 LOG·안내가 모두 완료를 말하고, 그 전에는 완료라고 하지 않는다', async ({ page }) => {
  test.setTimeout(90_000);
  const rec = await recordProcessing(page);
  await setN4Script(page, [
    { progress: 0.8, stages: [n4Stage('render', 'running')] },
    { progress: 0.8, stages: [n4Stage('render', 'running')] },
    { progress: 1, stages: [n4Stage('render', 'done')], advance: true },
  ]);
  await reachN4(page);
  await expect(page.locator('[data-testid="n5-panel"]')).toBeVisible({ timeout: 30_000 });

  const timeline = formatTimeline(rec);
  const { first100At, leftAt } = expectCompletionPresentation(rec, N4_TITLE, 'N5', timeline);
  expectCompletionCopy(rec, N4_TITLE, 'N5', N4_COMPLETION_COPY, timeline);
  const processing = processingSnaps(rec, N4_TITLE, 'N5');
  expect(new Set(processing.map((d) => d.heading)), timeline).toEqual(new Set(['지금 처리하는 일']));
  expect(new Set(processing.map((d) => d.hint)), timeline).toEqual(new Set(['완료되면 검수 화면으로 자동 이동합니다.']));
  console.log(`N4 100% 노출 ${leftAt - first100At}ms`);
});

test('N4 E-7 — 병렬 running 이어도 가장 앞 미완료 묶음 하나만 진행 중이고, render=done 은 완료·상한으로 쓰지 않으며, 상한·caption 은 진행 중 묶음 기준이다', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const rec = await recordProcessing(page);
  const A = { progress: 0.3, stages: [n4Stage('inpaint', 'running'), n4Stage('translate', 'running'), n4Stage('verify', 'running')] };
  const B = { progress: 0.65, stages: [n4Stage('translate', 'running'), n4Stage('render', 'done')] };
  const C = { progress: 0.6, stages: [n4Stage('render', 'running')] };
  await setN4Script(page, [A, A, A, B, B, C, C, { progress: 1, stages: [n4Stage('render', 'done')], advance: true }]);
  await reachN4(page);
  await expect(page.locator('[data-testid="n5-panel"]')).toBeVisible({ timeout: 40_000 });

  const timeline = formatTimeline(rec);
  const snaps = processingSnaps(rec, N4_TITLE, 'N5');
  // A(inpaint·translate·verify running)와 B(translate running · render done · inpaint key 없음)는 모두 01 묶음 진행 중이다.
  // verify running 이어도 02 를 진행 중으로 올리지 않고, render=done 으로 03·04 를 완료로 그리지 않는다
  expect(rowSequence(snaps), timeline).toEqual(['APPP', 'DDAP']);
  const a = snaps.filter((d) => d.rows === 'APPP' && d.cap === INPAINT_CAPTION);
  const b = snaps.filter((d) => d.rows === 'APPP' && d.cap === '번역·용어 맞춤 중');
  const c = snaps.filter((d) => d.rows === 'DDAP');
  expect(a.length, timeline).toBeGreaterThan(0);
  expect(b.length, timeline).toBeGreaterThan(0);
  // A·B: 진행 중 묶음(01) 상한 39 안에 머문다 — 뒤쪽 running(verify)·render=done 으로 상한을 열지 않는다
  for (const d of [...a, ...b]) expect(d.pct!, timeline).toBeLessThanOrEqual(39);
  // C: render running 에서 상한이 열려 계속 오르되, render 하한(60)으로 뛰지 않는다
  expect(c[0].pct!, timeline).toBeGreaterThanOrEqual(b.at(-1)!.pct!);
  expect(c[0].pct!, timeline).toBeLessThan(60);
  expect(c.at(-1)!.pct!, timeline).toBeGreaterThan(c[0].pct!);
  expectSmoothProcessing(snaps, timeline);
  // D: N5 응답 뒤에만 100 · 완료 표시
  expectCompletionPresentation(rec, N4_TITLE, 'N5', timeline);
  expectCompletionCopy(rec, N4_TITLE, 'N5', N4_COMPLETION_COPY, timeline);
});

test('N4 E-8 — translate running · render done(inpaint key 없음)이면 01 묶음은 진행 중 그대로이고, render=done 으로 상한을 열지 않는다(01 상한 39)', async ({ page }) => {
  test.setTimeout(90_000);
  const rec = await recordProcessing(page);
  await setN4Script(page, [PARTIAL_RENDER_DONE]);
  await reachN4(page);
  await expect(page.getByRole('heading', { name: N4_TITLE })).toBeVisible({ timeout: 5_000 });
  await page.waitForTimeout(12_000);

  const timeline = formatTimeline(rec);
  const snaps = processingSnaps(rec, N4_TITLE, 'N5');
  // inpaint key 가 응답에 없으므로 01 은 완료가 아니다. render=done 으로 03·04 완료도 아니다
  expect(new Set(snaps.map((d) => d.rows)), timeline).toEqual(new Set(['APPP']));
  rowSequence(snaps);
  for (const d of snaps) expect(d.pct!, timeline).toBeLessThanOrEqual(39);
  expectSmoothProcessing(snaps, timeline);
});

test('N4 E-9 — inpaint=done 이어도 translate 가 running 이면 01 묶음은 진행 중이다(묶음은 모든 stage 가 done 일 때만 완료)', async ({ page }) => {
  test.setTimeout(90_000);
  const rec = await recordProcessing(page);
  await setN4Script(page, [
    { progress: 0.65, stages: [n4Stage('inpaint', 'done'), n4Stage('translate', 'running'), n4Stage('render', 'done')] },
  ]);
  await reachN4(page);
  await expect(page.getByRole('heading', { name: N4_TITLE })).toBeVisible({ timeout: 5_000 });
  await page.waitForTimeout(4_000);

  const timeline = formatTimeline(rec);
  const snaps = processingSnaps(rec, N4_TITLE, 'N5');
  expect(new Set(snaps.map((d) => d.rows)), timeline).toEqual(new Set(['APPP']));
  expect(new Set(snaps.map((d) => d.cap)), timeline).toEqual(new Set(['번역·용어 맞춤 중']));
  for (const d of snaps) expect(d.pct!, timeline).toBeLessThanOrEqual(39);
  rowSequence(snaps);
});

test('N4 E-10 — 01 묶음 stage(inpaint·translate)가 모두 done 이고 verify running 이면 02 가 진행 중이다(뒤 render running 은 대기)', async ({ page }) => {
  test.setTimeout(90_000);
  const rec = await recordProcessing(page);
  await setN4Script(page, [
    {
      progress: 0.55,
      stages: [n4Stage('inpaint', 'done'), n4Stage('translate', 'done'), n4Stage('verify', 'running'), n4Stage('render', 'running')],
    },
  ]);
  await reachN4(page);
  await expect(page.getByRole('heading', { name: N4_TITLE })).toBeVisible({ timeout: 5_000 });
  await page.waitForTimeout(6_000);

  const timeline = formatTimeline(rec);
  const snaps = processingSnaps(rec, N4_TITLE, 'N5');
  expect(new Set(snaps.map((d) => d.rows)), timeline).toEqual(new Set(['DAPP']));
  expect(new Set(snaps.map((d) => d.cap)), timeline).toEqual(new Set(['규제 기준 확인 중']));
  // 상한은 02(59) — render running 으로 99 까지 열지 않는다
  for (const d of snaps) expect(d.pct!, timeline).toBeLessThanOrEqual(59);
  await expect(page.getByText('진행 중', { exact: true })).toHaveCount(1);
  rowSequence(snaps);
});

// ── 상세 단계 미관측(BE 12/3 확정 · 2f36a0d) — 특정 단계·제품 라벨 판단을 진행 중으로 추정하지 않는다 ──
const UNOBSERVED_CAPTION = '번역 처리 중';
const SCOPE_NOTICE = '번역 과정에서 제품 라벨과 브랜드 로고를 확인합니다.';
const allPending = ['inpaint', 'translate', 'verify', 'render'].map((key) => n4Stage(key, 'pending'));
const sectionTask = (status: string, errorCode: string | null = null) => ({ taskId: 9901, taskType: 'section', unitType: 'section', unitId: 501, status, uiStatus: status, retryCount: 0, maxRetry: 2, retryable: false, errorCode, revision: null });

for (const c of [
  { name: '네 stage 모두 pending', tick: { progress: 0, stages: allPending } },
  { name: '네 stage 모두 pending · progress 0.6', tick: { progress: 0.6, stages: allPending } },
  { name: 'stages 빈 배열 · progress 0.9', tick: { progress: 0.9, stages: [] } },
  { name: '모르는 stage 만 running', tick: { progress: 0.5, stages: [n4Stage('label', 'running')] } },
  { name: 'section task running', tick: { progress: 0, stages: allPending, items: [sectionTask('running')] } },
]) {
  test(`N4 F-1 — ${c.name}: 모든 묶음 대기 · 전체 처리 안내 · 정적 안내만 보인다`, async ({ page }) => {
    test.setTimeout(60_000);
    const rec = await recordProcessing(page);
    await setN4Script(page, [c.tick]);
    await reachN4(page);
    await expect(page.getByTestId('processing-log-status')).toHaveText(UNOBSERVED_CAPTION, { timeout: 10_000 });
    await expect(page.getByTestId('processing-scope-notice')).toHaveText(SCOPE_NOTICE);
    await page.waitForTimeout(4_000);

    const timeline = formatTimeline(rec);
    const snaps = processingSnaps(rec, N4_TITLE, 'N5');
    expect(new Set(snaps.map((d) => d.rows)), timeline).toEqual(new Set(['PPPP']));
    expect(new Set(snaps.map((d) => d.cap)), timeline).toEqual(new Set([UNOBSERVED_CAPTION]));
    for (const d of snaps) expect(d.pct!, timeline).toBeLessThanOrEqual(39);
    expectSmoothProcessing(snaps, timeline);
    await expect(page.getByText('진행 중', { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('processing-step')).toHaveCount(4);
    await expect(page.getByTestId('processing-abort')).toBeEnabled();
  });
}

test('N4 F-2 — 미관측 → inpaint running → translate · verify · render → N5 로 이어지고, 완료 표시에서는 정적 안내를 뺀다', async ({ page }) => {
  test.setTimeout(90_000);
  const rec = await recordProcessing(page);
  const pending = { progress: 0, stages: allPending };
  const at = (...statuses: ('pending' | 'running' | 'done')[]) => ({ progress: 0.3, stages: ['inpaint', 'translate', 'verify', 'render'].map((key, i) => n4Stage(key, statuses[i])) });
  await setN4Script(page, [
    pending,
    pending,
    at('running', 'pending', 'pending', 'pending'),
    at('done', 'running', 'pending', 'pending'),
    at('done', 'done', 'running', 'pending'),
    at('done', 'done', 'done', 'running'),
    { progress: 1, stages: at('done', 'done', 'done', 'done').stages, advance: true },
  ]);
  await reachN4(page);
  await expect(page.locator('[data-testid="n5-panel"]')).toBeVisible({ timeout: 40_000 });

  const timeline = formatTimeline(rec);
  const snaps = processingSnaps(rec, N4_TITLE, 'N5');
  expect(rowSequence(snaps), timeline).toEqual(['PPPP', 'APPP', 'DAPP', 'DDAP']);
  expect(snaps.map((d) => d.cap).filter((v, i, arr) => v !== arr[i - 1]), timeline).toEqual([UNOBSERVED_CAPTION, INPAINT_CAPTION, TRANSLATE_CAPTION, '규제 기준 확인 중', RENDER_CAPTION]);
  expectSmoothProcessing(snaps, timeline);
  expectCompletionPresentation(rec, N4_TITLE, 'N5', timeline);
});

test('N4 F-3 — inpaint 는 pending 인데 translate 만 끝나고 verify 가 running 이면 배경 복원 중이라고 하지 않는다', async ({ page }) => {
  test.setTimeout(60_000);
  const rec = await recordProcessing(page);
  await setN4Script(page, [{ progress: 0.5, stages: [n4Stage('inpaint', 'pending'), n4Stage('translate', 'done'), n4Stage('verify', 'running'), n4Stage('render', 'pending')] }]);
  await reachN4(page);
  await expect(page.getByTestId('processing-log-status')).toHaveText(UNOBSERVED_CAPTION, { timeout: 10_000 });
  // 앞 묶음이 일부 끝난 상태라 기존 정책(가장 앞 미완료 묶음)은 그대로다
  expect(rowSequence(processingSnaps(rec, N4_TITLE, 'N5'))).toEqual(['APPP']);
});

test('N4 F-4 — 시작 기록이 없는 앞 묶음은 대기이고 서버가 running 이라고 한 묶음만 진행 중이다', async ({ page }) => {
  test.setTimeout(60_000);
  const rec = await recordProcessing(page);
  await setN4Script(page, [{ progress: 0.5, stages: [n4Stage('inpaint', 'pending'), n4Stage('translate', 'pending'), n4Stage('verify', 'running'), n4Stage('render', 'pending')] }]);
  await reachN4(page);
  await expect(page.getByTestId('processing-log-status')).toHaveText('규제 기준 확인 중', { timeout: 10_000 });
  expect(rowSequence(processingSnaps(rec, N4_TITLE, 'N5'))).toEqual(['PAPP']);
});

test('N4 F-5 — 미관측 중 전체 실패는 기존 오류 화면이고 라벨 안내를 남기지 않는다', async ({ page }) => {
  test.setTimeout(60_000);
  await setN4Script(page, [{ progress: 0, stages: allPending }, { progress: 0, stages: allPending, items: [sectionTask('failed', 'LABEL_FAILED')], failedCount: 1, fail: true }]);
  await reachN4(page);
  await expect(page.getByTestId('processing-error')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('processing-error-description')).toHaveText('번역 처리 중 오류가 발생했습니다.');
  await expect(page.getByTestId('processing-scope-notice')).toHaveCount(0);
});

for (const viewport of [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }]) {
  test(`N4 F-6 — ${viewport.width} 정적 안내가 패널 안에 한 줄로 보인다`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setN4Script(page, [{ progress: 0, stages: allPending }]);
    await reachN4(page);
    const notice = page.getByTestId('processing-scope-notice');
    await expect(notice).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('processing-log-status')).toHaveText(UNOBSERVED_CAPTION);
    const n = (await notice.boundingBox())!;
    const panel = (await page.getByTestId('processing-panel').boundingBox())!;
    const log = (await page.getByTestId('processing-log').boundingBox())!;
    expect(n.y).toBeGreaterThanOrEqual(log.y + log.height);
    expect(n.y + n.height).toBeLessThanOrEqual(panel.y + panel.height);
    expect(n.x + n.width).toBeLessThanOrEqual(log.x + log.width);
    expect(await page.getByTestId('processing-panel').evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
    await page.screenshot({ path: test.info().outputPath(`n4-unobserved-${viewport.width}.png`) });
  });
}
