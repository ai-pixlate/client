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
      // 4B 전후 라벨 알약(GS-03) — 측정에서 빼지 않고, 안쪽 여백을 뺀 글 자리가 렌더 DOM 알약과 가로 · 세로 모두 같다
      const pills = texts.filter((t) => t.placement === 'pill');
      if (fixture === 'GS-03') {
        expect(pills.length, JSON.stringify(pills)).toBeGreaterThanOrEqual(2);
        for (const p of pills) {
          expect(p.status, `${p.field} ${p.detail ?? ''}`).toBe('measured');
          expect(Math.abs(p.domDiff!.left!), `${p.field} Δx`).toBeLessThanOrEqual(LU2);
          expect(Math.abs(p.domDiff!.width!), `${p.field} Δw`).toBeLessThanOrEqual(LU2);
          // 넘침은 고정 슬롯 상자(376×28) 기준 네 방향
          expect(p.box).toMatchObject({ w: 376, h: 28 });
        }
        console.log(`[pill] ${JSON.stringify(pills.map((p) => ({ field: p.field, lines: p.lines.map((l) => l.text), ink: p.ink, overflow: p.overflow, domDiff: p.domDiff })))}`);
      }
      const flows = measured.filter((t) => t.placement === 'flow');
      if (fixture !== 'GS-03' || vcenter) expect(flows.length).toBeGreaterThan(0);
      if (vcenter) expect(texts.some((t) => t.layout === 'vcenter' && t.placement === 'flow')).toBe(true);
    });
  }
});

test.describe('A+ 4A·7A vcenter(개발 경로)', () => {
  // DOM 좌표 대조만 2/64px(Chromium 1/64px 반올림 2회) 허용 — ink 넘침 판정의 허용 오차 0 은 바꾸지 않는다
  const LU2 = 2 / 64;
  test('측정 경로: 묶음 가운데 150 · 여백 24 · 줄 수 · mirror · 인증 마크 제외 · 252 초과 · DOM 일치', async ({ page }) => {
    await page.goto('/spike/aplus-typeset-measure?fixture=VCENTER');
    await expect(page.getByTestId('aplus-typeset-measure')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    const r = await page.evaluate(() => window.__aplusTypesetMeasure!);
    const mod = (label: string) => r.modules.find((m) => m.label === label)!;
    const field = (label: string, f: string) => mod(label).texts.find((t) => t.field === f)!;
    for (const m of r.modules) {
      for (const t of m.texts.filter((x) => x.status === 'measured')) {
        expect(Math.abs(t.domDiff!.top), `${m.label} ${t.field} Δy`).toBeLessThanOrEqual(LU2);
        expect(Math.abs(t.domDiff!.height), `${m.label} ${t.field} Δh`).toBeLessThanOrEqual(LU2);
      }
      expect(m.texts.filter((x) => x.status === 'failed'), m.label).toHaveLength(0);
      const status = await page.getByTestId(`aplus-measure-module-${m.label}`).locator('[data-aplus-module]').getAttribute('data-vcenter');
      expect(status, m.label).toBe(m.vcenter!.status);
      const inks = m.texts.filter((x) => m.vcenterMembers.includes(`text:${x.field}`) && x.ink).map((x) => x.ink!);
      const top = Math.min(...inks.map((i) => i.top));
      const bottom = Math.max(...inks.map((i) => i.bottom));
      if (m.label === '7A-too-tall') {
        expect(m.vcenter!.status).toBe('too_tall');
        continue;
      }
      expect(m.vcenter!.status, m.label).toBe('ok');
      // 이동 뒤 최종 좌표에서 잰 ink 묶음 — 가운데 150, 위·아래 여백 24 이상
      expect(Math.abs((top + bottom) / 2 - 150), `${m.label} 가운데`).toBeLessThanOrEqual(LU2);
      expect(top, `${m.label} 위 여백`).toBeGreaterThanOrEqual(24 - LU2);
      expect(bottom, `${m.label} 아래 여백`).toBeLessThanOrEqual(276 + LU2);
    }
    expect(field('4A-1line', 'headline').lines).toHaveLength(1);
    expect(field('4A-2line', 'headline').lines).toHaveLength(2);
    expect(field('4A-many', 'headline').lines.length).toBeGreaterThanOrEqual(3);
    expect(mod('7A').vcenterMembers).toEqual(['text:label', 'text:headline', 'text:body']);
    // mirror: 가로만 485 이동, 세로 이동값은 같다
    expect(field('4A-1line-mirror', 'headline').box.x).toBe(field('4A-1line', 'headline').box.x + 485);
    expect(Math.abs((mod('4A-1line-mirror').vcenter as { deltaY: number }).deltaY - (mod('4A-1line').vcenter as { deltaY: number }).deltaY)).toBeLessThanOrEqual(LU2);
    // 인증 마크: 묶음에 없고 규격 자리(y 48) 그대로
    expect(mod('4A-mark').vcenterMembers).not.toContain('image:mark');
    const markTop = await page
      .getByTestId('aplus-measure-module-4A-mark')
      .locator('[data-aplus-el="image:mark"]')
      .evaluate((el) => (el.closest('[data-aplus-vgroup-member]') ? 'moved' : getComputedStyle(el).top));
    expect(markTop).toBe('48px');
    await expect(page.getByTestId('aplus-measure-vcenter-7A-too-tall')).toHaveAttribute('data-status', 'too_tall');
  });

  test('디자인 판 비교: 후보 판만 그리고, 측정 뒤 화면이 안정된다', async ({ page }) => {
    await page.goto('/spike/aplus-design?fixture=VCENTER');
    const cand = await frameOf(page, 'candidate');
    const active = await frameOf(page, 'active');
    await expect(cand.getByTestId('aplus-design-vcenter-1')).toHaveAttribute('data-status', 'ok', { timeout: 30_000 });
    await expect(cand.getByTestId('aplus-design-vcenter-6')).toHaveAttribute('data-status', 'ok');
    await expect(cand.getByTestId('aplus-design-vcenter-8')).toHaveAttribute('data-status', 'too_tall');
    // 활성 판은 운영과 같이 미구현 — 그리지 않는다
    await expect(active.locator('[data-aplus-module]')).toHaveCount(0);
    await expect(active.getByText('not_implemented').first()).toBeVisible();
    const rect = () => cand.locator('[data-aplus-module]').first().locator('[data-aplus-el="text:headline"]').evaluate((el) => JSON.stringify(el.getBoundingClientRect()));
    const first = await rect();
    await page.waitForTimeout(500);
    expect(await rect()).toBe(first);
  });

  test('실제 fixture(GS-02) 4A·7A 를 vcenter 로: DOM 과 측정 일치', async ({ page }) => {
    await page.goto('/spike/aplus-typeset-measure?fixture=GS-02&vcenter=1');
    await expect(page.getByTestId('aplus-typeset-measure')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    const r = await page.evaluate(() => window.__aplusTypesetMeasure!);
    const vc = r.modules.filter((m) => ['4A', '7A'].includes(m.template));
    expect(vc).toHaveLength(2);
    for (const m of vc) {
      expect(m.vcenter?.status, m.label).toBe('ok');
      for (const t of m.texts.filter((x) => x.status === 'measured')) {
        expect(Math.abs(t.domDiff!.top), `${m.label} ${t.field}`).toBeLessThanOrEqual(LU2);
      }
    }
  });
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
