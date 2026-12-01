import { expect, test, type Frame, type Page } from '@playwright/test';

// 12-01 개발 전용 화면 선별 검증 — A+ 디자인 판 비교(/spike/aplus-design) · A+ 조판 측정(/spike/aplus-typeset-measure) · N5 자리 맞춤 판정 표시(/spike/n5-fit-judgement).
// 서버·Mock API 를 부르지 않는 화면이다. 실제 누끼·상품 색이 없어 최종 A+ 디자인 품질 검증이 아니다.

async function frameOf(page: Page, key: 'active' | 'candidate'): Promise<Frame> {
  const handle = await page.getByTestId(`aplus-design-frame-${key}`).elementHandle();
  const frame = await handle!.contentFrame();
  await expect(frame!.getByTestId('aplus-design-body')).toBeVisible({ timeout: 30_000 });
  return frame!;
}

test.describe('A+ 디자인 판 비교', () => {
  test('활성 판과 B안 후보를 같은 fixture 로 각자 그린다', async ({ page }) => {
    await page.goto('/spike/aplus-design?fixture=DEV-4');
    const active = await frameOf(page, 'active');
    const cand = await frameOf(page, 'candidate');
    await expect(active.getByTestId('aplus-design-body')).toHaveAttribute('data-design-version', 'aplus-design@2026-11-30.2');
    await expect(active.getByTestId('aplus-design-body')).toHaveAttribute('data-probe', 'ok');
    await expect(cand.getByTestId('aplus-design-body')).toHaveAttribute('data-design-version', 'aplus-design@candidate-b');
    await expect(cand.getByTestId('aplus-design-body')).toHaveAttribute('data-probe', 'ok');
    await expect(cand.getByTestId('aplus-design-fonts')).toContainText('500 준비 · 700 준비');

    // 970×300 모듈 크기 유지(화면 배율 0.5)
    for (const f of [active, cand]) {
      const size = await f.locator('[data-aplus-module]').first().evaluate((el) => [el.clientWidth, el.clientHeight]);
      expect(size).toEqual([485, 150]);
    }

    // 6B timeline: 번호 원 24(후보) / 30(활성), 원 중심과 세로 선 중심이 같은 x
    const geo = (f: Frame) =>
      f.locator('[data-aplus-module="6B"]').first().evaluate((root) => {
        const nums = [...root.querySelectorAll<HTMLElement>('[data-aplus-el^="number:"]')].map((n) => n.getBoundingClientRect());
        const line = root.querySelector<HTMLElement>('[data-aplus-el="timeline"]')!.getBoundingClientRect();
        const bg = getComputedStyle(root.querySelector<HTMLElement>('[data-aplus-el^="number:"]')!).backgroundColor;
        return { w: nums.map((r) => r.width / 0.5), centers: nums.map((r) => r.left + r.width / 2), lineCenter: line.left + line.width / 2, bg };
      });
    const a = await geo(active);
    const c = await geo(cand);
    expect(a.w.every((w) => Math.abs(w - 30) < 0.01)).toBe(true);
    expect(c.w.every((w) => Math.abs(w - 24) < 0.01)).toBe(true);
    for (const g of [a, c]) for (const x of g.centers) expect(Math.abs(x - g.lineCenter)).toBeLessThan(0.02);
    expect(Math.abs(a.centers[0] - c.centers[0])).toBeLessThan(0.02); // 크기만 바뀌고 중심은 그대로
    expect(c.bg).toBe('rgb(102, 102, 102)'); // 무채색 후보 테마 accent #666666

    // 굵기 · 자간: 후보 본문 500 · 제목 자간 −2%, 활성 본문 400 · 자간 0
    const style = (f: Frame, id: string) =>
      f.locator(`[data-aplus-module="6B"] [data-aplus-el="${id}"]`).first().evaluate((el) => {
        const s = getComputedStyle(el);
        return { weight: s.fontWeight, spacing: s.letterSpacing };
      });
    expect((await style(cand, 'text:items[0].body')).weight).toBe('500');
    expect((await style(active, 'text:items[0].body')).weight).toBe('400');
    expect((await style(cand, 'text:headline')).spacing).not.toBe('normal');
    expect((await style(active, 'text:headline')).spacing).toBe('normal');
  });

  test('1B 글 얹기 상자는 후보 판에만 그린다', async ({ page }) => {
    await page.goto('/spike/aplus-design?fixture=GS-03');
    const active = await frameOf(page, 'active');
    const cand = await frameOf(page, 'candidate');
    await expect(active.locator('[data-aplus-module="1B"] [data-aplus-el="panel"]')).toHaveCount(0);
    const panel = cand.locator('[data-aplus-module="1B"] [data-aplus-el="panel"]');
    await expect(panel).toHaveCount(1);
    const box = await panel.evaluate((el) => [el.style.left, el.style.top, el.style.width, el.style.height]);
    expect(box).toEqual(['56px', '70px', '420px', '140px']);
  });
});

test.describe('A+ 조판 측정', () => {
  for (const [fixture, vcenter] of [
    ['GS-01', false],
    ['GS-02', false],
    ['GS-03', false],
    ['GS-02', true],
  ] as const) {
    test(`${fixture}${vcenter ? ' (1A·3A vcenter)' : ''}: 측정 위치가 렌더 DOM 과 같다`, async ({ page }) => {
      await page.goto(`/spike/aplus-typeset-measure?fixture=${fixture}${vcenter ? '&vcenter=1' : ''}`);
      await expect(page.getByTestId('aplus-typeset-measure')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
      const result = await page.evaluate(() => window.__aplusTypesetMeasure!);
      const texts = result.modules.flatMap((m) => m.texts.map((t) => ({ ...t, template: m.template, layout: m.layout })));
      const failed = texts.filter((t) => t.status === 'failed');
      expect(failed, JSON.stringify(failed)).toHaveLength(0);
      const measured = texts.filter((t) => t.status === 'measured');
      expect(measured.length).toBeGreaterThan(0);
      // Chromium 은 위치를 1/64px 단위로 반올림한다. 소수 상자(예: 2A 항목 y 220.67) 안 세로 가운데는 상자 위치와 가운데 간격을
      // 따로 반올림해 2단위(1/32px)까지 다를 수 있다 — 그보다 큰 차이는 계산 차이다
      const LU2 = 2 / 64;
      for (const t of measured) {
        expect(t.domDiff, `${t.template} ${t.field}`).not.toBeNull();
        expect(Math.abs(t.domDiff!.top), `${t.template} ${t.field} Δy`).toBeLessThanOrEqual(LU2);
        expect(Math.abs(t.domDiff!.height), `${t.template} ${t.field} Δh`).toBeLessThanOrEqual(LU2);
        expect(t.lines.length).toBeGreaterThan(0);
      }
      const flows = measured.filter((t) => t.placement === 'flow');
      if (fixture !== 'GS-03' || vcenter) expect(flows.length).toBeGreaterThan(0);
      if (vcenter) expect(texts.some((t) => t.layout === 'vcenter' && t.placement === 'flow')).toBe(true);
    });
  }
});

test.describe('N5 자리 맞춤 판정 표시', () => {
  test('정책 시나리오 6건', async ({ page }) => {
    await page.goto('/spike/n5-fit-judgement');
    const s = (id: string) => page.getByTestId(`n5-fit-scenario-${id}`);
    await expect(s('no-warning-judging').getByTestId('n5-fit-judging-101')).toBeVisible();
    await expect(s('no-warning-judging').locator('[data-testid^="n5-cell-failure"], [data-testid^="n5-fit-issue"]')).toHaveCount(0);
    await expect(s('overflow-judging').getByTestId('n5-cell-failure-overflow')).toBeVisible();
    await expect(s('overflow-judging').getByTestId('n5-fit-judging-201')).toBeVisible();
    await expect(s('overlap-failed').getByTestId('n5-fit-issue-overlap')).toBeVisible();
    await expect(s('overlap-failed').getByTestId('n5-fit-judging-301')).toHaveCount(0);
    await expect(s('new-success').getByTestId('n5-fit-issue-image-boundary')).toBeVisible();
    await expect(s('new-success').getByTestId('n5-cell-failure-overflow')).toHaveCount(0);
    await expect(s('never-completed').getByTestId('n5-fit-judging-501')).toBeVisible();
    await expect(s('never-completed').locator('[data-testid^="n5-cell-failure"], [data-testid^="n5-fit-issue"]')).toHaveCount(0);
    const b602 = page.getByTestId('n5-fit-judgement-602');
    await expect(b602.getByTestId('n5-cell-failure-overflow')).toBeVisible();
    await expect(b602.getByTestId('n5-fit-issue-overlap')).toBeVisible();
    await expect(b602.getByTestId('n5-fit-judging-602')).toBeVisible();
    await expect(page.getByTestId('n5-fit-judgement-603')).toHaveAttribute('data-loading', 'false');
    await expect(page.getByTestId('n5-fit-judgement-601')).toHaveAttribute('data-loading', 'true');
  });
});
