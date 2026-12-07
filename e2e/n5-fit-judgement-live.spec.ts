import { type Page, expect, test } from '@playwright/test';

import { enableN5OverlapJudgement } from './helpers/n5-overlap-switch';
import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 자리 맞춤 판정 운영 연결(PM 2026-12-01 · PRD v3.6.6 F-CFM-09 ⑪⑫) — Chromium · Mock.
// 진행 신호는 /preview render(attempt.status · isCurrent). ?mockRenderHold=<sectionId> 로 그 섹션의 새 시도를 running 에 붙잡는다.
// - 저장(새 입력) 뒤 그 섹션의 렌더 대상 블록 전체(경고가 없던 블록도)에 「확인 중」 · [저장하러 가기] 비활성 · 차단 안내 줄
// - 붙잡기를 풀어 채택 결과(isCurrent)가 오면 로딩이 끝나고 버튼이 다시 활성
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준');
// 겹침 판정은 v1.2.0 운영에서 꺼져 있다(lib/n5/overlap-release.ts) — 이 spec 은 겹침 경고 · 확인창 겹침 항목도 보므로 Mock 스위치를 켠다
test.beforeEach(({ page }) => enableN5OverlapJudgement(page));

// 이미지 경계 이탈 판정은 릴리스 범위에서 꺼져 있다(lib/n5/release-scope.ts · 12-08 오탐). 이 파일은 켠 상태의 동작을 검증한다
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => window.sessionStorage.setItem('pixlate:test:n5-image-boundary', 'enabled'));
});

const SECTION = 501;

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

test('저장한 블록의 섹션 전체가 판정 중 — 로딩 · 비활성 · 안내, 채택 결과가 오면 풀린다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-clean' });
  const confirm = page.getByTestId('n5-confirm-button');
  await expect(confirm).toBeEnabled({ timeout: 20_000 });
  // 같은 섹션(501)의 다른 블록 — 경고가 없어도 로딩 대상이다
  await expect(page.getByTestId('n5-block-fit-judging-9101')).toHaveCount(0);

  await setMockParams(page, { mockRenderHold: String(SECTION) });
  await page.getByTestId('n5-block-editor-9102').fill('판정 중 확인 문장');
  await page.getByTestId('n5-block-save-9102').click();

  await expect(page.getByTestId('n5-block-fit-judging-9101')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('n5-block-fit-judging-9101')).toHaveText('확인 중');
  await expect(confirm).toBeDisabled();
  await expect(confirm).toHaveAttribute('title', '확인이 끝나면 저장할 수 있습니다.');
  await expect(page.getByTestId('n5-confirm-fit-row-9101')).toContainText('확인 중');
  await expect(page.getByTestId('n5-confirm-fit-row-9101')).toContainText('끝나면 저장할 수 있습니다');

  // 붙잡기를 풀면 시도가 끝나고(채택 · isCurrent) 판정이 완료된다
  await setMockParams(page, { mockRenderHold: null });
  await expect(page.getByTestId('n5-block-fit-judging-9101')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('n5-confirm-fit-row-9101')).toHaveCount(0);
  await expect(confirm).toBeEnabled();
});

test('이미지 경계 이탈 — 첫 섹션의 글자가 다음 섹션 영역으로 넘어가면(최종 이미지 안이어도 섹션 촬영에서 잘림) 이탈 · 확정 불가, 고치면 풀린다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-clean' });
  const confirm = page.getByTestId('n5-confirm-button');
  await expect(confirm).toBeEnabled({ timeout: 20_000 });
  const editor = page.getByTestId('n5-block-editor-9102');
  const original = await editor.inputValue();

  // 섹션 501(첫 섹션) 블록을 아주 긴 문장으로 저장 — 저장 입력의 실제 ink 가 섹션 아래 경계를 넘는다
  await editor.fill(Array.from({ length: 40 }, () => 'A long translated sentence that keeps going down the section.').join(' '));
  await page.getByTestId('n5-block-save-9102').click();
  await expect(page.getByTestId('n5-cell-failure-imageBoundary')).toHaveText('글자가 이미지 밖으로 잘립니다', { timeout: 40_000 });
  await expect(page.getByTestId('n5-confirm-boundary-row-9102')).toContainText('이미지 밖으로 잘림');
  await expect(page.getByTestId('n5-confirm-boundary-row-9102')).toContainText('문장을 줄이거나 위치 · 크기를 조정해 주세요');
  await expect(confirm).toBeDisabled();
  await expect(confirm).toHaveAttribute('title', '이미지 밖으로 잘린 블록을 고치면 저장할 수 있습니다.');

  // 원래 문장으로 다시 저장 — 새 판정에서 이탈이 없어지면 풀린다
  await editor.fill(original);
  await page.getByTestId('n5-block-save-9102').click();
  await expect(page.getByTestId('n5-confirm-boundary-row-9102')).toHaveCount(0, { timeout: 40_000 });
  await expect(page.getByTestId('n5-cell-failure-imageBoundary')).toHaveCount(0);
  await expect(confirm).toBeEnabled({ timeout: 40_000 });
});

// ── PM 12-01 — 겹침 확인 항목 · 새로고침 뒤 판정 복원 ─────────────────────────────
// n5-overlap 시나리오: 9102(body)와 9111(caption) 저장 박스가 실제로 겹친다(자동 높이 판정 박스 기준)
test('겹침 — 양쪽 셀에 「다른 요소와 겹칩니다」 · 확인창에 한 번 · 막지 않고 확인하면 확정 · 경계 이탈과 다르다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-overlap' });
  const row = (id: number) => page.getByTestId(`n5-block-row-item-${id}`);
  // 메모리 기록 없이 들어와도(새로고침 직후와 같은 경로) 서버 최신 결과(isCurrent)로 판정이 완료된다 — Mock 은 새로고침하면 작업 상태가
  // 처음으로 돌아가 새로고침 자체는 재현하지 않는다
  await expect(row(9102)).toHaveAttribute('data-fit-state', 'completed', { timeout: 30_000 });
  for (const id of [9102, 9111]) await expect(row(id).getByTestId('n5-cell-failure-overlap')).toHaveText('다른 요소와 겹칩니다');
  // 겹침은 확정을 막지 않는다(이미지 경계 이탈과 다르다) — 차단 안내 줄 · 경계 이탈 셀이 없다
  await expect(page.getByTestId('n5-confirm-boundary-row-9102')).toHaveCount(0);
  await expect(page.getByTestId('n5-cell-failure-imageBoundary')).toHaveCount(0);
  const confirm = page.getByTestId('n5-confirm-button');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  const dialog = page.getByTestId('n5-review-dialog');
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  // 같은 겹침 관계는 한 번만 — 항목마다 「섹션 N -M」(위치) · 「겹친 곳: 섹션 N -K」(상대)를 쌍으로 모아 중복이 없는지 본다
  const groupText = await dialog.getByTestId('n5-review-group-overlap').innerText();
  expect(groupText).toContain('겹친 채 결과물에 들어갑니다(겹친 곳: 섹션 ');
  expect(groupText).not.toMatch(/-0\)/);
  const pairs = [...groupText.matchAll(/섹션 (\d+) -(\d+)[\s\S]*?겹친 곳: 섹션 (\d+) -(\d+)\)/g)].map((m) =>
    [`${m[1]}-${m[2]}`, `${m[3]}-${m[4]}`].sort().join('|'),
  );
  const count = Number((await dialog.getByTestId('n5-review-count-overlap').innerText()).replace('건', ''));
  console.log(`[overlap-pairs] ${JSON.stringify(pairs)} count=${count}`);
  expect(pairs.length).toBe(count);
  expect(new Set(pairs).size).toBe(pairs.length);
  await dialog.getByTestId('n5-review-continue').click();
  await expect(page.getByText('번역이 완료되었습니다.')).toBeVisible({ timeout: 40_000 });
});

// 채택 대기(PM 2026-12-03 · /preview 렌더 판정 d) — 저장 task 는 끝났지만 그 시도가 아직 결과가 아니다. 첫 응답을 그 상태로 바꾸고
// 계약대로 한 번 더 받는 응답은 붙잡아, 대기 중 화면과 끝난 뒤 화면을 시간 대기 없이 나눠 본다.
for (const outcome of ['success', 'rejected'] as const) {
  test(`채택 대기 — 판정 중 · 확정 차단, ${outcome === 'success' ? '채택 성공' : '채택 거절(마지막 판정 유지)'} 뒤 끝난다`, async ({ page }) => {
    await page.addInitScript(
      ({ section, outcome }) => {
        const w = window as unknown as { __adoption?: { seen: number; release?: () => void } };
        const original = window.fetch.bind(window);
        let gate: Promise<void> | null = null;
        window.fetch = async (input, init) => {
          const response = await original(input, init);
          const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
          const state = w.__adoption;
          if (!/^\/jobs\/[^/]+\/preview$/.test(url.pathname) || !response.ok || !state) return response;
          state.seen += 1;
          if (state.seen > 1) {
            gate ??= new Promise<void>((resolve) => (state.release = resolve));
            await gate;
            if (outcome === 'success') return response;
          }
          const body = await response.clone().json();
          for (const s of body.sections) {
            if (s.id !== section || !s.render) continue;
            s.render = { ...s.render, isCurrent: false, attempt: { taskId: 999999, status: 'done', errorCode: null, retryable: false, inputFingerprint: s.inputFingerprint } };
          }
          return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
        };
      },
      { section: SECTION, outcome },
    );
    await reachN5(page, { mockScenario: 'n5-clean' });
    const confirm = page.getByTestId('n5-confirm-button');
    const judging = page.locator('[data-testid^="n5-block-fit-judging-"]');
    await expect(confirm).toBeEnabled({ timeout: 20_000 });
    // 확정 버튼이 판정 중간에 잠깐 풀리는지 — 저장 뒤의 disabled 변화를 모두 기록한다
    await confirm.evaluate((el) => {
      const w = window as unknown as { __confirmLog: boolean[] };
      w.__confirmLog = [];
      new MutationObserver(() => w.__confirmLog.push((el as HTMLButtonElement).disabled)).observe(el, { attributes: true, attributeFilter: ['disabled'] });
    });
    await page.evaluate(() => ((window as unknown as { __adoption: { seen: number } }).__adoption = { seen: 0 }));
    await page.getByTestId('n5-block-editor-9102').fill('채택 대기 확인 문장');
    await page.getByTestId('n5-block-save-9102').click();

    const held = () => page.evaluate(() => typeof (window as unknown as { __adoption: { release?: () => void } }).__adoption.release === 'function');
    await expect.poll(held, { timeout: 30_000 }).toBe(true);
    await expect(page.getByTestId('n5-block-fit-judging-9101')).toHaveText('확인 중');
    await expect(confirm).toBeDisabled();
    await expect(page.getByTestId('n5-canvas').getByText('확인 중')).toHaveCount(0); // 왼쪽 미리보기에는 없다
    expect(await page.evaluate(() => (window as unknown as { __confirmLog: boolean[] }).__confirmLog)).not.toContain(false);

    await page.evaluate(() => (window as unknown as { __adoption: { release: () => void } }).__adoption.release());
    await expect(judging).toHaveCount(0, { timeout: 20_000 });
    await expect(confirm).toBeEnabled();
    await expect(page.getByTestId('n5-block-row-item-9101')).toHaveAttribute('data-fit-state', 'completed');
    // 다시 판정 중으로 돌아가지 않는다
    expect((await page.evaluate(() => (window as unknown as { __confirmLog: boolean[] }).__confirmLog)).filter((d) => !d)).toHaveLength(1);
  });
}

// ── 12-07 dev QA — 이미지 안 글자가 「이미지 밖으로 잘림」 · 확정 차단 ─────────────────────────────
// /preview 는 최신 채택 결과(isCurrent)인데 /blocks 지문 A 가 다르면(A ≠ B) 블록이 저장 입력(renderInput)에 연결되지 않는다.
// 이전에는 그때 역할 기본 style · 이전 박스로 재서 서버 자동 조판 배율(0.5)로 섹션 안에 그려진 글자를 섹션 밖으로 판정했다.
async function wrapPreviewAndBlocks(page: Page, opts: { staleBlocksFetches: number }) {
  await page.addInitScript((opts) => {
    const w = window as unknown as { __blocks501: number };
    w.__blocks501 = 0;
    const o = window.fetch.bind(window);
    window.fetch = async (i, n) => {
      const r = await o(i, n);
      const u = new URL(typeof i === 'string' ? i : i instanceof URL ? i.href : i.url, location.href);
      const method = (n?.method ?? (i instanceof Request ? i.method : 'GET')).toUpperCase();
      if (!r.ok || method !== 'GET') return r;
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      if (/\/preview$/.test(u.pathname)) {
        const body = await r.clone().json();
        // 저장 입력 — 섹션 501(높이 900) 아래쪽 박스 + 서버 자동 조판 배율 0.5. 서버 렌더에서는 섹션 안에 들어온다
        for (const s of body.sections ?? []) for (const b of s.renderInput?.blocks ?? []) if (b.blockId === 9111) {
          b.box = { ...b.box, y: 860, h: 40, w: 300 };
          b.style = { ...b.style, fontScale: 0.5 };
        }
        return json(body);
      }
      if (/\/blocks$/.test(u.pathname)) {
        const body = await r.clone().json();
        const list: { sectionId: number; id: number; sectionInputFingerprint?: string; bbox?: object }[] = Array.isArray(body) ? body : (body.blocks ?? []);
        if (!list.some((b) => b.sectionId === 501)) return r;
        w.__blocks501 += 1;
        for (const b of list) if (b.sectionId === 501) {
          if (b.id === 9111) b.bbox = { ...b.bbox, y: 860, h: 40 };
          if (w.__blocks501 <= opts.staleBlocksFetches) b.sectionInputFingerprint = 'stale-fingerprint-a';
        }
        return json(body);
      }
      return r;
    };
  }, opts);
}

test('표와 뷰어 입력 지문이 다르면(A ≠ B) 저장 입력이 아닌 값으로 경계 이탈을 판정하지 않는다 — 이미지 안 글자는 정상 · 확정 가능', async ({ page }) => {
  await wrapPreviewAndBlocks(page, { staleBlocksFetches: 1_000_000 });
  await reachN5(page, { mockScenario: 'n5-clean' });
  const confirm = page.getByTestId('n5-confirm-button');
  await expect(confirm).toBeEnabled({ timeout: 20_000 });
  // 측정기 준비(폰트) 뒤의 판정까지 기다린다 — 그동안 한 번도 이탈 줄이 생기지 않아야 한다
  const rows = page.locator('[data-testid^="n5-confirm-boundary-row-"]');
  for (let i = 0; i < 16; i++) {
    expect(await rows.count(), `${i * 0.5}s`).toBe(0);
    await page.waitForTimeout(500);
  }
  await expect(confirm).toBeEnabled();
});

test('저장 입력이 연결되면 다시 판정한다 — 같은 입력은 확대율 · 스크롤과 상관없이 같은 결과', async ({ page }) => {
  // 첫 /blocks 만 지문이 다르고, 다시 받으면 맞는다 — 연결된 뒤 판정(배율 0.5 · 섹션 안)이 남아야 한다
  await wrapPreviewAndBlocks(page, { staleBlocksFetches: 1 });
  await reachN5(page, { mockScenario: 'n5-clean' });
  const confirm = page.getByTestId('n5-confirm-button');
  await expect(confirm).toBeEnabled({ timeout: 20_000 });
  const rows = page.locator('[data-testid^="n5-confirm-boundary-row-"]');
  for (const zoom of ['182', '50', '100']) {
    await page.getByTestId('n5-zoom-value').fill(zoom);
    await page.getByTestId('n5-zoom-value').press('Enter');
    await expect(page.getByTestId('n5-zoom-value')).toHaveValue(zoom);
    // 뷰어 스크롤(휠 pan) — 화면 위치만 바뀐다
    const vp = (await page.getByTestId('n5-viewport').boundingBox())!;
    await page.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(500);
    await expect(rows, `zoom ${zoom}`).toHaveCount(0);
    await expect(confirm).toBeEnabled();
  }
});

test('실제 경계 이탈은 확대율 · 스크롤과 상관없이 확정을 막는다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-clean' });
  const confirm = page.getByTestId('n5-confirm-button');
  await expect(confirm).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId('n5-block-editor-9102').fill(Array.from({ length: 40 }, () => 'A long translated sentence that keeps going down the section.').join(' '));
  await page.getByTestId('n5-block-save-9102').click();
  const row = page.getByTestId('n5-confirm-boundary-row-9102');
  await expect(row).toBeVisible({ timeout: 40_000 });
  for (const zoom of ['182', '50', '100']) {
    await page.getByTestId('n5-zoom-value').fill(zoom);
    await page.getByTestId('n5-zoom-value').press('Enter');
    await expect(page.getByTestId('n5-zoom-value')).toHaveValue(zoom);
    // 뷰어 스크롤(휠 pan) — 화면 위치만 바뀐다
    const vp = (await page.getByTestId('n5-viewport').boundingBox())!;
    await page.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(500);
    await expect(row, `zoom ${zoom}`).toBeVisible();
    await expect(confirm).toBeDisabled();
  }
});
