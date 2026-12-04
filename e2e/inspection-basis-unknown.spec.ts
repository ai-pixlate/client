import { type Page, expect, test } from '@playwright/test';

import { reachN3 } from './helpers/reach-n3';
import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N3·N5 상단 검사 기준 태그(PM 확정 11-30) — 규제 분류가 잘 모름(unknown)이면 「분류 미확인 — 화장품 기준으로 검사됨」.
// 표기만 바꾼다: GET /jobs/{id} 의 regulatoryClass 는 'unknown' 그대로이고, FE 가 화장품으로 바꿔 보내지 않는다.
// Mock 서버 job 은 N1 에서 고른 값을 쓰므로, GET /jobs/{id} 응답만 unknown 으로 바꿔 화면 표기를 본다(fetch 감싸기 — n3-card-variants 와 같은 방식).
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 1920, height: 1080 } });

const UNKNOWN_LABEL = '분류 미확인 — 화장품 기준으로 검사됨';

async function serveUnknownRegulatoryClass(page: Page, override: Record<string, unknown> = { regulatoryClass: 'unknown' }) {
  await page.addInitScript((patch) => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const { pathname } = new URL(url, location.href);
      const response = await original(input, init);
      if (/^\/jobs\/\d+$/.test(pathname) && (init?.method ?? 'GET') === 'GET' && response.ok) {
        const body = await response.json();
        return new Response(JSON.stringify({ ...body, ...patch }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return response;
    };
  }, override);
}

/** 작업을 바꾸는 요청 본문에 regulatoryClass 를 화장품으로 덮어 보내지 않는지 */
function recordRegulatoryWrites(page: Page) {
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'GET') return;
    const body = r.postData() ?? '';
    if (body.includes('regulatoryClass')) writes.push(`${r.method()} ${new URL(r.url()).pathname} ${body}`);
  });
  return writes;
}

test('N3 — 잘 모름이면 검사 기준 태그에 「분류 미확인 — 화장품 기준으로 검사됨」', async ({ page }) => {
  await serveUnknownRegulatoryClass(page);
  await reachN3(page);
  const writes = recordRegulatoryWrites(page);
  const meta = page.getByTestId('n3-job-meta');
  await expect(meta.locator('span').first()).toHaveText(UNKNOWN_LABEL);
  await expect(meta).not.toContainText('잘 모름');
  await page.screenshot({ path: test.info().outputPath('n3-inspection-basis-unknown.png') });
  expect(writes).toEqual([]);
});

test('N5 — 잘 모름이면 검사 기준 태그에 「분류 미확인 — 화장품 기준으로 검사됨」', async ({ page }) => {
  await serveUnknownRegulatoryClass(page);
  await reachN5(page);
  const writes = recordRegulatoryWrites(page);
  const meta = page.getByTestId('n5-job-meta');
  await expect(meta.locator('span').first()).toHaveText(UNKNOWN_LABEL);
  await expect(meta).not.toContainText('잘 모름');
  await page.screenshot({ path: test.info().outputPath('n5-inspection-basis-unknown.png') });
  expect(writes).toEqual([]);
});

// ── OTC 종류(PRD F-LNG-03 · PM 12-04) — 검사 기준 태그에 셀러가 고른 OTC 종류의 한국어 이름을 붙인다 ──
for (const [screen, reach, testId, regulatoryClass, code, label] of [
  ['N3', reachN3, 'n3-job-meta', 'combination', 'M020', '화장품+OTC 복합 — 선크림'],
  ['N5', reachN5, 'n5-job-meta', 'otc', 'M020', 'OTC 의약품 — 선크림'],
  ['N3', reachN3, 'n3-job-meta', 'otc', 'M032', 'OTC 의약품 — 비듬·지루성 피부염·건선'],
  ['N5', reachN5, 'n5-job-meta', 'combination', 'M032', '화장품+OTC 복합 — 비듬·지루성 피부염·건선'],
] as const) {
  test(`${screen} — ${regulatoryClass} · ${code} 이면 검사 기준 태그 「${label}」(1280 에서도 한 줄)`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await serveUnknownRegulatoryClass(page, { targetCountry: 'US', regulatoryClass, otcMonograph: code });
    await reach(page);
    const writes = recordRegulatoryWrites(page);
    const tag = page.getByTestId(testId).locator('span').first();
    await expect(tag).toHaveText(label);
    const box = (await tag.boundingBox())!;
    expect(box.height).toBe(28);
    expect(box.x + box.width).toBeLessThanOrEqual(1280);
    await page.screenshot({ path: test.info().outputPath(`${screen}-${code}-basis.png`) });
    expect(writes).toEqual([]);
  });
}

test('N5 — OTC 종류 미선택(null)이면 분류 이름만', async ({ page }) => {
  await serveUnknownRegulatoryClass(page, { targetCountry: 'US', regulatoryClass: 'otc', otcMonograph: null });
  await reachN5(page);
  await expect(page.getByTestId('n5-job-meta').locator('span').first()).toHaveText('OTC 의약품');
});
