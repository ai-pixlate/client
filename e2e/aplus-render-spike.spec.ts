import { type Page, expect, test } from '@playwright/test';

// ─────────────────────────────────────────────────────────────────
// A+ 렌더러 개발용 검증 화면(/spike/aplus-render, dev 전용).
// 실제 크롭·누끼 이미지가 없어 이미지 칸은 placeholder 다 — 픽셀 일치 검증이 아니라 구조·배치·진단만 본다.
// 템플릿마다 E2E 를 따로 두지 않고 한 화면의 여러 사례를 함께 본다.
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 1600, height: 1000 } });

const state = (page: Page, fixture: string, slot: number) => page.getByTestId(`aplus-state-${fixture}-${slot}`);
const render = (page: Page, fixture: string, slot: number) => page.getByTestId(`aplus-render-${fixture}-${slot}`);
const layoutSelect = (page: Page, fixture: string, slot: number) => page.getByTestId(`aplus-layout-${fixture}-${slot}`);

const GS_EMPTY: [string, number][] = [['GS-01', 6], ['GS-02', 5], ['GS-03', 5], ['GS-03', 7]];
const GS_MODULES: [string, number][] = [
  ['GS-01', 1], ['GS-01', 2], ['GS-01', 3], ['GS-01', 4], ['GS-01', 5], ['GS-01', 7],
  ['GS-02', 1], ['GS-02', 2], ['GS-02', 3], ['GS-02', 4], ['GS-02', 6], ['GS-02', 7],
  ['GS-03', 1], ['GS-03', 2], ['GS-03', 3], ['GS-03', 4], ['GS-03', 6],
];
const DEV_MODULES: [string, number][] = [
  ['DEV-1', 2], ['DEV-1', 4], ['DEV-1', 5], ['DEV-1', 6], ['DEV-1', 7],
  ['DEV-2', 2], ['DEV-2', 4], ['DEV-2', 5], ['DEV-2', 6], ['DEV-2', 7],
  ['DEV-3', 2], ['DEV-3', 6], ['DEV-4', 6],
];

async function codes(page: Page, fixture: string, slot: number) {
  return state(page, fixture, slot).locator('[data-diag]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-diag')}:${e.getAttribute('data-field')}`).sort());
}

async function captureAll(page: Page, list: [string, number][]) {
  for (const [f, s] of list) {
    const r = render(page, f, s);
    await expect(r).toHaveAttribute('data-measured', 'true');
    const b = (await r.locator('[data-aplus-render-root]').boundingBox())!;
    expect([Math.round(b.width), Math.round(b.height)], `${f}-${s}`).toEqual([970, 300]);
    // 그린 글이 하나 이상(텍스트 누락 여부는 순수 검증이 데이터 문구 전수로 확인)
    expect(await r.locator('[data-aplus-el^="text:"]').count(), `${f}-${s}`).toBeGreaterThan(0);
    const t = (await state(page, f, s).getAttribute('data-layout')) ?? '';
    await r.screenshot({ path: test.info().outputPath(`${f}-slot${s}-${t}.png`) });
  }
}

test('실제 GS fixture 의 유효 모듈 17개를 970×300 으로 모두 그리고, 빈 자리·이미지 누락을 구분해 보인다', async ({ page }) => {
  await page.goto('/spike/aplus-render');
  for (const [f, s] of GS_EMPTY) await expect(state(page, f, s)).toHaveAttribute('data-state', 'empty');
  for (const [f, s] of GS_MODULES) await expect(state(page, f, s)).toHaveAttribute('data-state', 'module');
  await expect(page.locator('[data-state="spec_error"]')).toHaveCount(0);
  await captureAll(page, GS_MODULES);

  // 실제 이미지가 없으면 placeholder 로 밝힌다
  await expect(render(page, 'GS-01', 2).locator('[data-placeholder="true"]').first()).toContainText('개발용 placeholder · 실제 이미지 없음');
  await expect(render(page, 'GS-03', 4).locator('[data-placeholder="true"]')).toHaveCount(2);
  // 4A mark 없음 → 인증 마크 없음, 3B 항목 이미지 없음 → 아이콘 없음
  await expect(render(page, 'GS-01', 4).locator('[data-field="mark"]')).toHaveCount(0);
  await expect(render(page, 'GS-01', 3).locator('[data-field^="items["][data-placeholder]')).toHaveCount(0);
  // 1A 브랜드명 없음 → 라벨 없음, 3A 라벨은 데이터 값
  await expect(render(page, 'GS-01', 1).locator('[data-field="label"]')).toHaveCount(0);
  await expect(render(page, 'GS-02', 3).locator('[data-field="label"]')).toHaveText('KEY INGREDIENT');
  // 6A 타임라인은 단계 사진을 그리지 않고 그 사실을 진단으로 남긴다(잠정)
  await expect(render(page, 'GS-03', 6).locator('[data-placeholder="true"]')).toHaveCount(0);
  await expect(state(page, 'GS-03', 6).locator('[data-diag="field_not_drawn"]')).toHaveCount(3);
});

test('mirror 는 배치만 반전한다 — 사진은 왼쪽으로 가고 그림 자체는 뒤집지 않는다', async ({ page }) => {
  await page.goto('/spike/aplus-render');
  const r = render(page, 'GS-01', 2);
  const x = async (loc: ReturnType<Page['locator']>, sel: string) => (await loc.locator(sel).boundingBox())!.x - (await loc.locator('[data-aplus-render-root]').boundingBox())!.x;
  expect(Math.round(await x(r, '[data-aplus-el="image:image"]'))).toBe(44);
  expect(Math.round(await x(r, '[data-aplus-el="text:headline"]'))).toBe(436);
  expect(await r.locator('[data-aplus-el="image:image"]').evaluate((e) => getComputedStyle(e).transform)).toBe('none');

  await page.getByLabel('mirror 해제해서 비교').check();
  await expect(render(page, 'GS-01', 2)).toHaveAttribute('data-measured', 'true');
  expect(Math.round(await x(render(page, 'GS-01', 2), '[data-aplus-el="image:image"]'))).toBe(626);
  expect(Math.round(await x(render(page, 'GS-01', 2), '[data-aplus-el="text:headline"]'))).toBe(48);
  await render(page, 'GS-01', 2).screenshot({ path: test.info().outputPath('GS-01-2A-mirror-off.png') });
  await render(page, 'GS-02', 7).screenshot({ path: test.info().outputPath('GS-02-7A-mirror-off.png') });
});

test('화면 배율을 바꿔도 렌더 좌표와 측정 진단은 같다 — 짧은 한 줄은 넘침이 아니고, 실제 여러 줄 넘침·겹침은 잡는다', async ({ page }) => {
  await page.goto('/spike/aplus-render');
  // 측정 대상: 실제 넘침·겹침(GS-03 2A 99자 제목) · 짧은 한 줄 제목(DEV-1 5A · DEV-2 5A) · 한 줄 단계 제목(DEV-3·4 6B)
  const cases: [string, number][] = [['GS-03', 2], ['DEV-1', 5], ['DEV-2', 5], ['DEV-3', 6], ['DEV-4', 6]];
  for (const [f, s] of cases) await expect(render(page, f, s)).toHaveAttribute('data-measured', 'true');
  const at100 = Object.fromEntries(await Promise.all(cases.map(async ([f, s]) => [`${f}-${s}`, await codes(page, f, s)] as const)));

  // 실제 여러 줄 넘침은 계속 잡고, 권장 글자 수 초과와 따로 보인다. 넘친 제목의 글↔글 · 글↔장식 겹침도 유지
  const gs = at100['GS-03-2'];
  expect(gs).toContain('text_overflow:headline');
  expect(gs).toContain('over_template_limit:headline');
  expect(gs).toContain('box_overlap:headline');
  expect(gs).toContain('element_overlap:headline');
  // 모듈 안에서 넘친 것은 모듈 경계 이탈이 아니다(경계 이탈 판정은 순수 검증이 측정값으로 확인)
  expect(gs.filter((c) => c.startsWith('module_boundary'))).toEqual([]);

  // 짧은 한 줄 제목·단계 제목은 넘침이 아니다(글꼴 content area 를 줄 높이 칸과 비교하던 오탐 해소)
  for (const key of ['DEV-1-5', 'DEV-2-5', 'DEV-3-6', 'DEV-4-6']) {
    expect(at100[key].filter((c) => c.startsWith('text_overflow')), key).toEqual([]);
  }

  // 50% 배율 — 바깥 크기만 바뀌고 같은 원본 좌표 기준 판정
  await page.getByRole('button', { name: '50%' }).click();
  await expect.poll(async () => Math.round((await render(page, 'GS-03', 2).locator('[data-aplus-module]').boundingBox())!.width)).toBe(485);
  for (const [f, s] of cases) await expect.poll(() => codes(page, f, s), `${f}-${s}`).toEqual(at100[`${f}-${s}`]);
  await render(page, 'GS-03', 2).screenshot({ path: test.info().outputPath('GS-03-2A-scale-50.png') });
});

test('개발용 fixture(AI 출력 아님)와 규격 허용 변형 — 맞지 않는 조합은 거절, 미구현은 따로 보인다', async ({ page }) => {
  await page.goto('/spike/aplus-render');
  await expect(page.getByTestId('aplus-dev-heading')).toContainText('AI 모델 출력이 아님');
  for (const [f, s] of DEV_MODULES) await expect(state(page, f, s)).toHaveAttribute('data-state', 'module');
  await captureAll(page, DEV_MODULES);
  // 5A 9개는 두 줄 · 데이터 색 그대로
  const sw = render(page, 'DEV-2', 5).locator('[data-aplus-el^="swatch:"]');
  await expect(sw).toHaveCount(9);
  await expect(render(page, 'DEV-1', 5).locator('[data-swatch-color="#F3E5D0"]')).toHaveCount(1);

  // 규격 허용 layout 바꾸기
  await layoutSelect(page, 'GS-03', 4).selectOption('cards');
  await expect(state(page, 'GS-03', 4)).toHaveAttribute('data-state', 'spec_error');
  await layoutSelect(page, 'GS-02', 6).selectOption('default');
  await expect(state(page, 'GS-02', 6)).toHaveAttribute('data-state', 'spec_error');
  await layoutSelect(page, 'GS-01', 4).selectOption('vcenter');
  await expect(state(page, 'GS-01', 4)).toHaveAttribute('data-state', 'not_implemented');
  for (const [f, s, l] of [['GS-01', 1, 'vcenter'], ['GS-02', 3, 'center'], ['GS-02', 7, 'center'], ['GS-01', 5, 'cards']] as const) {
    await layoutSelect(page, f, s).selectOption(l);
    await expect(state(page, f, s)).toHaveAttribute('data-layout', l);
    await expect(render(page, f, s)).toHaveAttribute('data-measured', 'true');
    await render(page, f, s).screenshot({ path: test.info().outputPath(`${f}-slot${s}-${l}.png`) });
  }
  await expect(render(page, 'GS-01', 5).locator('[data-aplus-el^="card:"]')).toHaveCount(3);
});
