import { test, expect, type Page } from '@playwright/test';

import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 — 섹션 제외·되돌리기 서버 저장(SEC-03, PATCH /jobs/{jobId}/sections/{sectionId}).
//
// 제외 여부의 정본은 프리뷰 응답의 bucket/excludedStage다. 저장이 끝난 뒤에 화면이
// 바뀌고(낙관적 반영 없음), 실패하면 마지막 저장 상태 그대로 + PM 확정 안내 문구.
//
// mock(lib/mock-api/n5-fixtures.ts): 501·502·504·505 include, 503 exclude(excludedStage='N5').
// 실패·지연·N3 제외 응답은 MSW 가 만들기 전에 window.fetch 를 감싸 재현한다
// (page.route 는 MSW Service Worker 응답을 가로채지 못한다 — e2e/n5-confirm.spec.ts 참고).
// ─────────────────────────────────────────────────────────────────

const FAILURE_NOTICE = '변경 사항을 저장하지 못했습니다. 마지막으로 저장된 상태로 돌아갑니다.';

function trackSectionPatches(page: Page) {
  const patches: { sectionId: string; body: string }[] = [];
  page.on('request', (req) => {
    const match = req.method() === 'PATCH' ? req.url().match(/\/sections\/(\d+)$/) : null;
    if (match) patches.push({ sectionId: match[1], body: req.postData() ?? '' });
  });
  return patches;
}

function countPreviewGets(page: Page) {
  const counter = { count: 0 };
  page.on('request', (req) => {
    if (req.method() === 'GET' && req.url().endsWith('/preview')) counter.count += 1;
  });
  return counter;
}

/**
 * 섹션 PATCH 를 가로챈다 — mode='fail' 은 500, mode='delay' 는 ms 만큼 늦게 원래 요청을 보낸다.
 * mode='uncertain' 은 ms 뒤 500 INTERNAL_ERROR(결과 불명 — 503 거절과 다르다)이고, 보낸 Idempotency-Key·본문을 남기며 __restoreSectionFetch 로 풀 수 있다
 */
async function interceptSectionPatch(page: Page, mode: 'fail' | 'delay' | 'uncertain', ms = 0) {
  await page.evaluate(
    ({ mode, ms }) => {
      const w = window as unknown as { __sectionPatchCalls: number; __sectionAttempts: { key: string | null; body: string }[]; __restoreSectionFetch: () => void };
      w.__sectionPatchCalls = 0;
      w.__sectionAttempts = [];
      const originalFetch = window.fetch.bind(window);
      w.__restoreSectionFetch = () => {
        window.fetch = originalFetch;
      };
      window.fetch = (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (init?.method === 'PATCH' && /\/sections\/\d+$/.test(url)) {
          w.__sectionPatchCalls += 1;
          w.__sectionAttempts.push({ key: new Headers(init.headers).get('Idempotency-Key'), body: String(init.body ?? '') });
          if (mode === 'uncertain') {
            return new Promise<Response>((resolve) =>
              setTimeout(
                () =>
                  resolve(
                    new Response(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'mock 결과 불명', retryable: true, traceId: 't' } }), {
                      status: 500,
                      headers: { 'Content-Type': 'application/json' },
                    }),
                  ),
                ms,
              ),
            );
          }
          if (mode === 'fail') {
            return Promise.resolve(
              new Response(
                JSON.stringify({ error: { code: 'INTERNAL', message: 'mock 실패', retryable: true, traceId: 't' } }),
                { status: 500, headers: { 'Content-Type': 'application/json' } },
              ),
            );
          }
          return new Promise((resolve) => setTimeout(resolve, ms)).then(() => originalFetch(input, init));
        }
        return originalFetch(input, init);
      };
    },
    { mode, ms },
  );
}

test.beforeEach(async ({ page }) => {
  await reachN5(page);
  // 캔버스는 transform pan 이라 아래쪽 섹션 버튼을 누르려면 전체를 화면에 넣는다
  await page.getByTestId('n5-fit-height').click();
});

test.describe('N5 섹션 제외·되돌리기 — 서버 저장', () => {
  test('제외하기 → SEC-03 exclude 저장 → 프리뷰 재조회 → 제외 표시', async ({ page }) => {
    const patches = trackSectionPatches(page);
    const previewGets = countPreviewGets(page);

    await page.getByTestId('n5-section-exclude-501').click();

    await expect(page.getByTestId('n5-section-excluded-501')).toBeVisible();
    expect(patches).toEqual([{ sectionId: '501', body: JSON.stringify({ action: 'exclude', revision: 1 }) }]);
    await expect.poll(() => previewGets.count).toBeGreaterThan(0);
    // 재조회 뒤에도(서버 정본) 제외 상태가 유지되고 되돌리기를 낼 수 있다
    await expect(page.getByTestId('n5-section-restore-501')).toBeVisible();
  });

  test('제외 효과는 그 섹션에만 — 섹션 크기의 #707070 24% · 블러 4px, 다른 섹션·미리보기 전체에는 없음(Figma 1821:49608)', async ({ page }) => {
    await page.getByTestId('n5-section-exclude-501').click();
    const overlay = page.getByTestId('n5-section-excluded-501');
    await expect(overlay).toBeVisible();
    const style = await overlay.evaluate((el) => {
      const css = getComputedStyle(el);
      return { bg: css.backgroundColor, backdrop: css.backdropFilter, filter: css.filter, opacity: css.opacity };
    });
    expect(style).toEqual({ bg: 'rgba(112, 112, 112, 0.24)', backdrop: 'blur(4px)', filter: 'none', opacity: '1' });
    // 최신 Figma 되돌리기 모달(1898:45712)의 문구 — 요구 F-CFM-14 「저장 시 제외됩니다」
    await expect(overlay.getByText('저장 시 제외됩니다', { exact: true })).toBeVisible();
    // 크기·위치 = 제외된 섹션(slice) 그대로
    const slice = (await page.getByTestId('n5-slice-translated-501').boundingBox())!;
    const box = (await overlay.boundingBox())!;
    for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(box[key] - slice[key])).toBeLessThanOrEqual(1);
    // 포함 섹션(502)·미리보기 전체에는 흐림·불투명 처리가 없다
    await expect(page.getByTestId('n5-section-excluded-502')).toHaveCount(0);
    const others = await page.evaluate(() => {
      const ids = ['n5-slice-translated-502', 'n5-viewport'];
      return ids.map((id) => {
        let el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
        const found = el != null;
        const blurred: string[] = [];
        while (el) {
          const css = getComputedStyle(el);
          if (css.filter !== 'none' || css.backdropFilter !== 'none' || Number(css.opacity) < 1) blurred.push(el.dataset.testid ?? el.tagName);
          el = el.parentElement;
        }
        return { id, found, blurred };
      });
    });
    expect(others.find((o) => o.id === 'n5-slice-translated-502')).toEqual({ id: 'n5-slice-translated-502', found: true, blurred: [] });
  });

  test('N5 제외 섹션은 자리에 남고 제외 전 결과 이미지(renderedUrl)를 흐리게 그대로 보인다 — 이미지 opacity 는 낮추지 않는다', async ({ page }) => {
    const slice = page.getByTestId('n5-slice-translated-501');
    const sliceStyle = () =>
      slice.evaluate((el) => {
        const css = getComputedStyle(el);
        return { image: css.backgroundImage, opacity: css.opacity, filter: css.filter };
      });
    // 포함 상태 — 이미지가 있다
    expect((await sliceStyle()).image).not.toBe('none');

    const preview = page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith('/preview'));
    await page.getByTestId('n5-section-exclude-501').click();
    const body = (await (await preview).json()) as { sections: { id: number; excludedStage: string | null; renderedUrl: string | null }[] };
    const server = body.sections.find((s) => s.id === 501)!;
    expect(server.excludedStage).toBe('N5');
    expect(server.renderedUrl).not.toBeNull();

    const overlay = page.getByTestId('n5-section-excluded-501');
    await expect(overlay).toBeVisible();
    await expect(slice).toBeVisible();
    // 서버가 준 제외 전 결과 이미지 — presigned 쿼리는 조회마다 바뀔 수 있어 경로로 비교한다
    const renderedPath = new URL(server.renderedUrl!, page.url()).pathname;
    await expect.poll(async () => (await sliceStyle()).image).toContain(renderedPath);
    expect(await sliceStyle()).toMatchObject({ opacity: '1', filter: 'none' });
    // 안내 문구와 [되돌리기]는 F-CFM-14 · Figma 1898:45712 그대로다
    await expect(overlay.getByText('저장 시 제외됩니다', { exact: true })).toBeVisible();
    await expect(page.getByTestId('n5-section-restore-501')).toHaveText('되돌리기');

    // 되돌리기 → overlay 가 사라지고 포함 표시로 돌아온다
    await page.getByTestId('n5-section-restore-501').click();
    await expect(overlay).toHaveCount(0);
    await expect(page.getByTestId('n5-section-exclude-501')).toBeVisible();
    expect((await sliceStyle()).image).not.toBe('none');
  });

  test('N5 제외 섹션에 제외 전 결과 이미지가 없으면(renderedUrl=null) 원본 이미지를 흐리게 보인다', async ({ page }) => {
    await page.evaluate(() => {
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const res = await originalFetch(input, init);
        if (!new URL(url, location.href).pathname.endsWith('/preview')) return res;
        const body = (await res.json()) as { sections: { id: number; renderedUrl: string | null }[] };
        body.sections = body.sections.map((s) => (s.id === 501 ? { ...s, renderedUrl: null } : s));
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };
    });
    await page.getByTestId('n5-section-exclude-501').click();
    await expect(page.getByTestId('n5-section-excluded-501')).toBeVisible();
    await expect
      .poll(() => page.getByTestId('n5-slice-translated-501').evaluate((el) => getComputedStyle(el).backgroundImage))
      .toContain('/mock/n5/sections/501-original.png');
  });

  test('N5에서 제외된 섹션 되돌리기 → SEC-03 restore 저장 → 포함 상태 복구', async ({ page }) => {
    const patches = trackSectionPatches(page);

    await expect(page.getByTestId('n5-section-excluded-503')).toBeVisible();
    await page.getByTestId('n5-section-restore-503').click();

    await expect(page.getByTestId('n5-section-excluded-503')).toHaveCount(0);
    await expect(page.getByTestId('n5-section-exclude-503')).toBeVisible();
    expect(patches).toEqual([{ sectionId: '503', body: JSON.stringify({ action: 'restore', revision: 1 }) }]);
  });

  test('제외 → 되돌리기 왕복 후 다시 조회해도 서버 상태와 같다', async ({ page }) => {
    await page.getByTestId('n5-section-exclude-502').click();
    await expect(page.getByTestId('n5-section-excluded-502')).toBeVisible();
    await page.getByTestId('n5-section-restore-502').click();
    await expect(page.getByTestId('n5-section-excluded-502')).toHaveCount(0);

    const serverBuckets = await page.evaluate(async () => {
      const res = await fetch('/jobs/1/preview');
      const body = (await res.json()) as { sections: { id: number; bucket: string }[] };
      return Object.fromEntries(body.sections.map((s) => [s.id, s.bucket]));
    });
    expect(serverBuckets).toEqual({ 501: 'include', 502: 'include', 503: 'exclude', 504: 'include', 505: 'include' });
  });

  test('저장 실패 → 제외 상태로 바뀌지 않고 정확한 안내 문구', async ({ page }) => {
    await interceptSectionPatch(page, 'fail');

    await page.getByTestId('n5-section-exclude-501').click();

    const notice = page.getByTestId('n5-section-save-error-501');
    await expect(notice).toHaveText(FAILURE_NOTICE);
    await expect(notice).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('n5-section-excluded-501')).toHaveCount(0);
    await expect(page.getByTestId('n5-section-exclude-501')).toBeEnabled();
  });

  test('되돌리기 저장 실패 → 제외 상태 그대로 + 안내', async ({ page }) => {
    await interceptSectionPatch(page, 'fail');

    await page.getByTestId('n5-section-restore-503').click();

    await expect(page.getByTestId('n5-section-save-error-503')).toHaveText(FAILURE_NOTICE);
    await expect(page.getByTestId('n5-section-excluded-503')).toBeVisible();
  });

  // PM 2026-12-01 — 결과 불명(500 INTERNAL_ERROR · 연결 끊김)은 같은 키·같은 본문으로 한 번 재확인하고, 그동안 잠근다([저장하러 가기] 비활성).
  // 재확인도 결과 불명이면 저장 실패 — 섹션은 마지막 확인 상태(서버 /preview)로 두고 안내한다. 제외됐다고 단정하지 않는다
  for (const c of [
    { name: '제외', sectionId: 501, button: 'n5-section-exclude-501', action: 'exclude', excludedAfterFailure: false },
    { name: '되돌리기', sectionId: 503, button: 'n5-section-restore-503', action: 'restore', excludedAfterFailure: true },
  ] as const) {
    test(`${c.name} 결과 불명(500) → 같은 키 재확인 · 확인 중 잠금 → 재확인도 실패하면 마지막 확인 상태 · 안내 · 다시 요청 가능(새 키)`, async ({ page }) => {
      await interceptSectionPatch(page, 'uncertain', 1_500);
      await page.getByTestId(c.button).click();

      // 확인 중 — 저장 잠금 · [저장하러 가기] 비활성
      const notice = page.getByTestId('n5-uncertain-save-notice');
      await expect(notice).toBeVisible();
      await expect(notice).toHaveAttribute('data-status', 'checking');
      await expect(page.getByTestId('n5-confirm-button')).toBeDisabled();

      // 재확인도 결과 불명 → 저장 실패. 「확인하지 못함」 대기 · [서버 상태 다시 확인]은 없다
      await expect(page.getByTestId(`n5-section-save-error-${c.sectionId}`)).toHaveText(FAILURE_NOTICE, { timeout: 20_000 });
      await expect(notice).toHaveCount(0);
      await expect(page.getByTestId('n5-uncertain-save-retry')).toHaveCount(0);
      const attempts = await page.evaluate(() => (window as unknown as { __sectionAttempts: { key: string | null; body: string }[] }).__sectionAttempts);
      expect(attempts).toHaveLength(2); // 첫 전송 + 재확인 1회(500 은 503 거절과 달리 다시 보낸다)
      expect(new Set(attempts.map((a) => a.key)).size).toBe(1);
      expect(new Set(attempts.map((a) => a.body)).size).toBe(1);
      expect(JSON.parse(attempts[0].body).action).toBe(c.action);
      // 마지막 확인 상태 그대로(제외 성공으로 처리하지 않는다) · 잠금 해제
      await expect(page.getByTestId(`n5-section-excluded-${c.sectionId}`)).toHaveCount(c.excludedAfterFailure ? 1 : 0);
      await expect(page.getByTestId(c.button)).toBeEnabled();

      // 다시 요청 — 새 사용자 조작이라 새 키
      await page.evaluate(() => (window as unknown as { __restoreSectionFetch: () => void }).__restoreSectionFetch());
      const patches = trackSectionPatches(page);
      const keys: (string | null)[] = [];
      page.on('request', (req) => {
        if (req.method() === 'PATCH' && /\/sections\/\d+$/.test(req.url())) keys.push(req.headers()['idempotency-key'] ?? null);
      });
      await page.getByTestId(c.button).click();
      await expect.poll(() => patches.length).toBe(1);
      expect(keys[0]).not.toBe(attempts[0].key);
      await expect(page.getByTestId(`n5-section-excluded-${c.sectionId}`)).toHaveCount(c.excludedAfterFailure ? 0 : 1);
      await expect(page.getByTestId(`n5-section-save-error-${c.sectionId}`)).toHaveCount(0);
    });
  }

  test('저장 중에는 같은 섹션 추가 요청이 없고, 다른 섹션은 막지 않는다', async ({ page }) => {
    await interceptSectionPatch(page, 'delay', 1500);

    const button = page.getByTestId('n5-section-exclude-501');
    await button.click();
    await expect(button).toBeDisabled();
    await button.click({ force: true });
    await button.dispatchEvent('click');
    // 다른 섹션 버튼은 그대로 쓸 수 있다
    await expect(page.getByTestId('n5-section-exclude-502')).toBeEnabled();

    await expect(page.getByTestId('n5-section-excluded-501')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __sectionPatchCalls: number }).__sectionPatchCalls)).toBe(1);
  });

  test('N3에서 제외된 섹션은 N5에서 되돌리기 버튼이 없다', async ({ page }) => {
    // 계약상 N3 제외 섹션은 프리뷰에 오지 않는다 — 와도 막는지 보려고 503 을 N3 제외로 바꿔 돌려준다
    await page.evaluate(() => {
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const res = await originalFetch(input, init);
        if (!url.endsWith('/preview')) return res;
        const body = (await res.json()) as { sections: { id: number; excludedStage: string | null }[] };
        body.sections = body.sections.map((s) => (s.id === 503 ? { ...s, excludedStage: 'N3' } : s));
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };
    });
    // 다른 섹션 제외로 프리뷰 재조회를 일으킨다
    await page.getByTestId('n5-section-exclude-501').click();
    await expect(page.getByTestId('n5-section-excluded-501')).toBeVisible();

    await expect(page.getByTestId('n5-section-excluded-503')).toBeVisible();
    await expect(page.getByTestId('n5-section-restore-503')).toHaveCount(0);
    // N3 제외 섹션의 이미지는 되살리지 않는다 — 제외 전 이미지 유지는 N5 에서 사용자가 제외한 섹션에만 적용한다
    await expect.poll(() => page.getByTestId('n5-slice-translated-503').evaluate((el) => getComputedStyle(el).backgroundImage)).toBe('none');
    // N5 에서 제외한 501 은 그대로 되돌릴 수 있다
    await expect(page.getByTestId('n5-section-restore-501')).toBeVisible();
  });

  test('N3 제외 섹션(계약상 프리뷰에 오지 않음)은 이번 이미지 유지 처리로 N5 좌·우 어디에도 다시 나타나지 않는다', async ({ page }) => {
    // 504 를 N3 에서 제외된 것처럼 프리뷰·blocks 에서 뺀다(계약: 「N3 제외 제외 · N5 제외는 bucket=exclude 포함」)
    await page.evaluate(() => {
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const res = await originalFetch(input, init);
        const path = new URL(url, location.href).pathname;
        if (path.endsWith('/preview')) {
          const body = (await res.json()) as { sections: { id: number }[] };
          body.sections = body.sections.filter((s) => s.id !== 504);
          return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (path.endsWith('/blocks')) {
          const blocks = (await res.json()) as { sectionId: number }[];
          return new Response(JSON.stringify(blocks.filter((b) => b.sectionId !== 504)), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return res;
      };
    });
    await page.getByTestId('n5-section-exclude-501').click();
    await expect(page.getByTestId('n5-section-excluded-501')).toBeVisible();
    await expect(page.getByTestId('n5-slice-translated-504')).toHaveCount(0);
    await expect(page.getByTestId('n5-section-excluded-504')).toHaveCount(0);
    await expect(page.getByTestId('n5-section-exclude-504')).toHaveCount(0);
    await page.getByTestId('n5-view-mode-original').click();
    await expect(page.getByTestId('n5-slice-original-504')).toHaveCount(0);
  });

  test('선택된 블록이 있는 섹션을 제외하면 선택이 정리된다', async ({ page }) => {
    const row = page.getByTestId('n5-block-row-9101'); // 501/title
    await row.click();
    await expect(row).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId('n5-section-exclude-501').click();
    await expect(page.getByTestId('n5-section-excluded-501')).toBeVisible();
    await expect(row).toHaveAttribute('aria-pressed', 'false');
  });

  test('다른 섹션의 선택은 유지된다', async ({ page }) => {
    const row = page.getByTestId('n5-block-row-9103'); // 502/price
    await row.click();
    await expect(row).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId('n5-section-exclude-501').click();
    await expect(page.getByTestId('n5-section-excluded-501')).toBeVisible();
    await expect(row).toHaveAttribute('aria-pressed', 'true');
  });

  test('제외 전후 섹션 위치·캔버스 크기가 바뀌지 않는다', async ({ page }) => {
    const readLayout = () =>
      page.evaluate(() => {
        const canvas = document.querySelector('[data-testid="n5-canvas"]') as HTMLElement;
        const tops = [501, 502, 503, 504, 505].map(
          (id) => (document.querySelector(`[data-testid="n5-slice-translated-${id}"]`) as HTMLElement).offsetTop,
        );
        return { w: canvas.style.width, h: canvas.style.height, tops };
      });
    const before = await readLayout();

    await page.getByTestId('n5-section-exclude-502').click();
    await expect(page.getByTestId('n5-section-excluded-502')).toBeVisible();
    expect(await readLayout()).toEqual(before);

    await page.getByTestId('n5-section-restore-503').click();
    await expect(page.getByTestId('n5-section-excluded-503')).toHaveCount(0);
    expect(await readLayout()).toEqual(before);
  });

  test('포함 섹션을 모두 제외하면 서버 상태 기준으로 확정 버튼이 막힌다', async ({ page }) => {
    for (const id of [501, 502, 504, 505]) {
      await page.getByTestId(`n5-section-exclude-${id}`).click();
      await expect(page.getByTestId(`n5-section-excluded-${id}`)).toBeVisible();
    }
    await expect(page.getByTestId('n5-confirm-button')).toBeDisabled();

    await page.getByTestId('n5-section-restore-505').click();
    await expect(page.getByTestId('n5-confirm-button')).toBeEnabled();
  });

  test.describe('섹션 저장 중에는 [저장하러 가기]로 확정하지 않는다', () => {
    function trackConfirms(page: Page) {
      const confirms: string[] = [];
      page.on('request', (req) => {
        if (req.method() === 'POST' && req.url().endsWith('/confirm')) confirms.push(req.url());
      });
      return confirms;
    }

    /**
     * 확인창이 뜨면 [확인하고 저장]으로 넘긴다 — 확인 항목 유무는 Mock 블록 상태에 따른다.
     * [저장하러 가기]는 서버 상태를 맞춘 뒤(재조회) 확인창 또는 확정으로 이어지므로 둘 중 하나를 기다린다
     */
    async function confirmAndContinue(page: Page, confirms: string[]) {
      await page.getByTestId('n5-confirm-button').click();
      const dialog = page.getByTestId('n5-review-dialog');
      await expect.poll(async () => confirms.length > 0 || (await dialog.isVisible().catch(() => false)), { timeout: 15_000 }).toBe(true);
      if (await dialog.isVisible().catch(() => false)) await page.getByTestId('n5-review-continue').click();
    }

    for (const [label, sectionId, action] of [
      ['제외', 501, 'exclude'],
      ['되돌리기', 503, 'restore'],
    ] as const) {
      test(`${label} PATCH 진행 중 → 비활성·confirm 0건, 완료 후 다시 활성·정상 confirm`, async ({ page }) => {
        const confirms = trackConfirms(page);
        await interceptSectionPatch(page, 'delay', 1500);
        const confirmButton = page.getByTestId('n5-confirm-button');
        await expect(confirmButton).toBeEnabled();

        await page.getByTestId(`n5-section-${action}-${sectionId}`).click();
        await expect(confirmButton).toBeDisabled();
        // 비활성 버튼을 강제로 눌러도(클릭 이벤트 직접 발생) 확정 요청은 나가지 않는다
        await confirmButton.click({ force: true });
        await confirmButton.dispatchEvent('click');
        await page.waitForTimeout(300);
        expect(confirms).toEqual([]);

        // PATCH 완료 → 다시 활성
        if (action === 'exclude') await expect(page.getByTestId(`n5-section-excluded-${sectionId}`)).toBeVisible();
        else await expect(page.getByTestId(`n5-section-excluded-${sectionId}`)).toHaveCount(0);
        await expect(confirmButton).toBeEnabled();
        expect(confirms).toEqual([]);

        await confirmAndContinue(page, confirms);
        await expect.poll(() => confirms.length).toBe(1);
        await expect(page.getByText('번역이 완료되었습니다.')).toBeVisible({ timeout: 10_000 });
      });
    }
  });
});
