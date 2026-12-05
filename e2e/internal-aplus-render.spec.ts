import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { type Page, expect, test } from '@playwright/test';

import { APLUS_DESIGN_SOURCE, APLUS_RENDERER_VERSION } from '@/lib/aplus/design-source';
import type { AplusInternalRenderRequest, AplusInternalRenderResult } from '@/lib/aplus/internal-render';
import { type AplusModuleValue, adaptAplusPlan } from '@/lib/aplus/plan-adapter';
import type { AplusSpec } from '@/lib/aplus/spec';

// ─────────────────────────────────────────────────────────────────
// A+ 내부 렌더(/internal/aplus-render) · 디자인 JSON 경로(/internal/aplus-design/{designVersion}.json) 개발 구현 검증 — Chromium.
// 요청·결과 형식과 window.__pixlateAplusRender 이름은 FE 제안이다(BE 통합 계약 4-3 제안 필드 기준 · BE 확인 전).
// 서버가 PIXLATE_INTERNAL_RENDER_TOKEN 을 갖고 떠 있어야 한다(없으면 건너뛴다). 이미지는 브라우저 안에서 만든 blob 이다(외부 요청 없음).
// 입력의 ID·URL·sha256 은 가상값이다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', '내부 렌더러는 BE headless Chromium 기준이다');

const TOKEN = process.env.PIXLATE_INTERNAL_RENDER_TOKEN ?? '';
const TOKEN_HEADER = 'x-pixlate-internal-render';
const ROUTE = '/internal/aplus-render';
test.skip(!TOKEN, 'PIXLATE_INTERNAL_RENDER_TOKEN 을 넣고 띄운 서버에서만 실행한다');
test.use({ viewport: { width: 1280, height: 900 } });

const SPEC_PATH = 'lib/aplus/spec/aplus-spec-2026-11-24.3.json';
const specBytes = readFileSync(SPEC_PATH);
const spec = JSON.parse(specBytes.toString('utf8')) as AplusSpec;
const SPEC_SHA = createHash('sha256').update(specBytes).digest('hex');
const plan = (file: string) => adaptAplusPlan(JSON.parse(readFileSync(file, 'utf8')), spec);
const GS02 = plan('lib/aplus/fixtures/gs-02-aplus-plan.json');
const GS01 = plan('lib/aplus/fixtures/gs-01-aplus-plan.json');
const moduleOf = (p: ReturnType<typeof plan>, slot: number) => p.slots.find((s) => s.slot === slot)!.module!;
const FAKE_SHA = '0'.repeat(64);

/** 렌더러 모듈 값 → 내부 렌더 요청. url 은 브라우저에서 만든 blob 으로 바꿔 끼운다 */
function toRequest(m: AplusModuleValue): AplusInternalRenderRequest {
  let n = 0;
  const texts: AplusInternalRenderRequest['texts'] = [];
  const images: AplusInternalRenderRequest['images'] = [];
  const img = (field: string, itemIndex: number | null, v: NonNullable<AplusModuleValue['image']>) =>
    images.push({ imageSlotId: `img-${++n}`, field, itemIndex, url: '', sha256: FAKE_SHA, width: Math.round(v.bbox.w), height: Math.round(v.bbox.h), appliedFit: v.fit, cutout: 'none' });
  for (const f of ['label', 'headline', 'subheadline', 'body'] as const) if (m[f]) texts.push({ textSlotId: `txt-${++n}`, field: f, itemIndex: null, text: m[f]!.text, layoutAdjust: null });
  if (m.image) img('image', null, m.image);
  if (m.mark) img('mark', null, m.mark);
  m.items.forEach((it, i) => {
    for (const f of ['title', 'body'] as const) if (it[f]) texts.push({ textSlotId: `txt-${++n}`, field: f, itemIndex: i, text: it[f]!.text, layoutAdjust: null });
    if (it.image) img('image', i, it.image);
  });
  return {
    moduleId: 'mod-1',
    canvas: { width: 970, height: 300 },
    specVersion: spec.version,
    specSha256: SPEC_SHA,
    designVersion: APLUS_DESIGN_SOURCE.version,
    designSha256: APLUS_DESIGN_SOURCE.sha256,
    rendererVersion: APLUS_RENDERER_VERSION,
    template: m.template,
    layout: m.layout,
    mode: m.mode,
    mirror: m.mirror,
    texts,
    images,
  };
}

async function openRenderer(page: Page) {
  // 글꼴 CDN·이미지 같은 다른 요청(외부의 /internal/ 경로 포함)에 토큰이 실리지 않게 이 서버의 내부 경로에만 붙인다
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.route((u) => u.origin === origin && u.pathname.startsWith('/internal/'), (r) => r.continue({ headers: { ...r.request().headers(), [TOKEN_HEADER]: TOKEN } }));
  const response = await page.goto(ROUTE);
  expect(response?.status()).toBe(200);
  await expect(page.locator('html')).toHaveAttribute('data-internal-render', 'ready');
}

/** 이미지 url 을 브라우저 안 blob 으로 채워 렌더한다. sizeOf 로 실제 이미지 크기를 바꿀 수 있다(크기 불일치 검증) */
async function render(page: Page, req: AplusInternalRenderRequest, opts: { sizeOf?: (w: number, h: number) => [number, number]; brokenUrl?: boolean } = {}): Promise<AplusInternalRenderResult> {
  const sizes = req.images.map((im) => (opts.sizeOf ? opts.sizeOf(im.width, im.height) : [im.width, im.height]));
  return page.evaluate(
    async ([r, s, broken]) => {
      const urls: string[] = [];
      for (const [w, h] of s) {
        if (broken) {
          urls.push(URL.createObjectURL(new Blob(['not an image'], { type: 'image/png' })));
          continue;
        }
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#c8d6e5';
        ctx.fillRect(0, 0, w, h);
        const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/png'));
        urls.push(URL.createObjectURL(blob));
      }
      const withUrls = { ...r, images: r.images.map((im, i) => ({ ...im, url: urls[i] })) };
      return window.__pixlateAplusRender!.render(withUrls);
    },
    [req, sizes, opts.brokenUrl ?? false] as const,
  );
}

test.describe('접근 제한 — 토큰 없음·틀림·ALB 경유는 404', () => {
  for (const path of [ROUTE, `/internal/aplus-design/${APLUS_DESIGN_SOURCE.version}.json`]) {
    test(path, async ({ request }) => {
      expect((await request.get(path)).status()).toBe(404);
      expect((await request.get(path, { headers: { [TOKEN_HEADER]: `${TOKEN}x` } })).status()).toBe(404);
      expect((await request.get(path, { headers: { [TOKEN_HEADER]: TOKEN, 'x-amzn-trace-id': 'Root=1-abc' } })).status()).toBe(404);
      expect((await request.get(path, { headers: { [TOKEN_HEADER]: TOKEN } })).status()).toBe(200);
    });
  }
});

test('디자인 JSON — 파일 바이트 그대로(sha256 일치), 지난 판 보존, 없는 판은 대체 없이 404', async ({ request }) => {
  const get = (v: string) => request.get(`/internal/aplus-design/${v}.json`, { headers: { [TOKEN_HEADER]: TOKEN } });
  const cur = await get(APLUS_DESIGN_SOURCE.version);
  const body = await cur.body();
  expect(createHash('sha256').update(body).digest('hex')).toBe(APLUS_DESIGN_SOURCE.sha256);
  expect(body.equals(readFileSync(APLUS_DESIGN_SOURCE.path))).toBe(true);
  expect(cur.headers()['x-pixlate-design-sha256']).toBe(APLUS_DESIGN_SOURCE.sha256);
  expect(cur.headers()['content-type']).toContain('application/json');
  const old = await get('aplus-design@2026-11-30.1');
  expect(old.status()).toBe(200);
  expect(createHash('sha256').update(await old.body()).digest('hex')).toBe('5bbdc5878404f410cd87bcb92dc6563b0c5c736cfed3ba446479b63e4c68f029');
  expect((await get('aplus-design@1999-01-01.1')).status()).toBe(404);
});

test('정상 모듈(GS-02 2A) — [data-render-module] 970×300 · 글꼴 400·600·700 · 이미지 decode · textSlotId 별 overflow · 판·bundleId 반환 · placeholder 없음', async ({ page }) => {
  await openRenderer(page);
  const req = toRequest(moduleOf(GS02, 2));
  const res = await render(page, req);
  expect(res.ok, JSON.stringify(res)).toBe(true);
  if (!res.ok) return;
  expect(res.moduleId).toBe('mod-1');
  expect(Object.keys(res.overflow).sort()).toEqual(req.texts.map((t) => String(t.textSlotId)).sort());
  expect(Object.values(res.overflow).every((v) => typeof v === 'boolean')).toBe(true);
  // GS-02 2A 압축 전 제목(85자)은 1줄 칸을 넘는다 — 개발 비교 화면과 같은 판정
  const head = req.texts.find((t) => t.field === 'headline')!;
  expect(res.overflow[String(head.textSlotId)]).toBe(true);
  expect(res.diagnostics.texts.find((t) => t.textSlotId === head.textSlotId)!.overflowPx.bottom).toBeGreaterThan(0);
  expect(res.fonts).toEqual({ family: 'Pretendard', weights: [400, 600, 700] });
  expect(res.images.map((i) => i.imageSlotId)).toEqual(req.images.map((i) => i.imageSlotId));
  expect([res.rendererVersion, res.designVersion]).toEqual([APLUS_RENDERER_VERSION, APLUS_DESIGN_SOURCE.version]);
  expect(res.bundleId).toBe(process.env.NEXT_PUBLIC_PIXLATE_FE_REVISION ? `fe-${process.env.NEXT_PUBLIC_PIXLATE_FE_REVISION}` : null);
  const mod = page.locator('[data-render-module="mod-1"]');
  await expect(mod).toHaveAttribute('data-render-state', 'ready');
  expect(await mod.evaluate((el) => [el.getBoundingClientRect().width, el.getBoundingClientRect().height])).toEqual([970, 300]);
  await expect(mod.locator('[data-placeholder]')).toHaveCount(0);
  await expect(mod.locator('[data-image-missing]')).toHaveCount(0);
  await expect(mod.locator('img[data-aplus-image]')).toHaveCount(req.images.length);
  // 촬영 대상(b) — 결과물만 있다: 검수 UI(번호 배지 · 선택 테두리 · 손잡이 · 버튼 · 입력 · 실패 안내 · 진단 표시)가 없고, 모듈 밖 페이지에도 다른 표시가 없다
  await expect(mod.locator('button, input, textarea, [role="alert"], [role="status"], [data-testid]')).toHaveCount(0);
  expect(await page.evaluate(() => document.body.innerText.trim() === (document.querySelector('[data-render-module]') as HTMLElement).innerText.trim())).toBe(true);
  // 배율 1 — 캡처 기준 CSS px(970×300)이 기기 배율과 무관하게 그대로다
  expect(await mod.evaluate((el) => getComputedStyle(el).transform)).toBe('none');
  await expect(page.locator('html')).toHaveAttribute('data-aplus-design-version', APLUS_DESIGN_SOURCE.version);
});

test('거절 — 판 불일치·이미지 decode 실패·크기 불일치·필수 이미지 누락은 실패하고 모듈을 남기지 않는다', async ({ page }) => {
  await openRenderer(page);
  const req = toRequest(moduleOf(GS02, 2));
  const expectFailed = async (res: AplusInternalRenderResult, reason: string) => {
    expect(res.ok, JSON.stringify(res)).toBe(false);
    if (!res.ok) expect(res.reason).toBe(reason);
    expect(res.rendererVersion).toBe(APLUS_RENDERER_VERSION);
    await expect(page.locator('[data-render-module]')).toHaveCount(0);
  };
  // 먼저 정상 렌더로 모듈을 그려 두고, 실패가 이전 모듈을 지우는지 본다
  expect((await render(page, req)).ok).toBe(true);
  await expectFailed(await render(page, { ...req, designVersion: 'aplus-design@2026-11-30.1' }), 'version-mismatch');
  await expectFailed(await render(page, { ...req, designSha256: FAKE_SHA }), 'version-mismatch');
  await expectFailed(await render(page, req, { brokenUrl: true }), 'image-failed');
  await expectFailed(await render(page, req, { sizeOf: (w, h) => [w + 1, h] }), 'image-failed');
  await expectFailed(await render(page, { ...req, images: req.images.filter((im) => !(im.field === 'image' && im.itemIndex === null)) }), 'spec-error');
});

test('선택 이미지 없는 정상 템플릿(GS-01 4A · 인증 마크 없음)은 실패하지 않고 그 자리를 비운다', async ({ page }) => {
  await openRenderer(page);
  const req = toRequest({ ...moduleOf(GS01, 4), mark: null });
  const res = await render(page, req);
  expect(res.ok, JSON.stringify(res)).toBe(true);
  await expect(page.locator('[data-render-module] [data-field="mark"]')).toHaveCount(0);
  await expect(page.locator('[data-render-module] [data-placeholder]')).toHaveCount(0);
});

test('GS-01~03·FE 개발 fixture 의 지원 모듈 전부(mirror 양쪽) — 글자 경계 측정이 렌더 DOM 과 맞아 성공한다', async ({ page }) => {
  test.setTimeout(180_000);
  await openRenderer(page);
  const files = ['gs-01-aplus-plan', 'gs-02-aplus-plan', 'gs-03-aplus-plan', 'dev/dev-1', 'dev/dev-2', 'dev/dev-3', 'dev/dev-4'];
  const modules = files.flatMap((f) => plan(`lib/aplus/fixtures/${f}.json`).slots.flatMap((s) => (s.module && s.state === 'module' ? [{ name: `${f}-${s.slot}`, m: s.module }] : [])));
  const failed: string[] = [];
  let ok = 0;
  let maxDelta = 0;
  for (const { name, m } of modules)
    for (const mirror of [false, true]) {
      const res = await render(page, toRequest({ ...m, mirror }));
      // 지원하지 않는 변형(5A · 4A/7A vcenter)의 거절은 정상이다
      if (!res.ok && res.reason !== 'unsupported-variant') failed.push(`${name} ${m.template}:${m.layout} mirror=${mirror} ${res.reason} ${res.fieldPath} ${res.detail}`);
      if (res.ok) {
        ok += 1;
        maxDelta = Math.max(maxDelta, ...res.texts.flatMap((t) => (t.domDelta ? Object.values(t.domDelta).map(Math.abs) : [])));
      }
    }
  console.log(`모듈 렌더 성공 ${ok} / 시도 ${modules.length * 2} · DOM 대조 최대 차이 ${maxDelta}px`);
  expect(failed).toEqual([]);
  expect(ok).toBeGreaterThan(20);
});

test('4B 전후 라벨 · 5A 항목(BE #201 회신 ③ · 5A items) — 조정 없는 알약 값은 기본 렌더와 PNG 가 같고, 5A 는 items 가 있을 때만 그린다', async ({ page }) => {
  await openRenderer(page);
  const shot = async (name: string) => {
    const png = await page.locator('[data-render-module]').screenshot();
    await test.info().attach(name, { body: png, contentType: 'image/png' });
    return png;
  };
  // 4B before_after(GS-03 4번 자리)
  const GS03 = plan('lib/aplus/fixtures/gs-03-aplus-plan.json');
  const base4b = toRequest(moduleOf(GS03, 4));
  const r0 = await render(page, base4b);
  expect(r0.ok, JSON.stringify(r0)).toBe(true);
  const png0 = await shot('4b-base.png');
  const label = base4b.texts.findIndex((t) => t.field === 'title' && t.itemIndex === 0);
  const pill = { x: 72, y: 228, w: 376, h: 28 };
  const withLabel = (layoutAdjust: AplusInternalRenderRequest['texts'][number]['layoutAdjust']) => ({ ...base4b, texts: base4b.texts.map((t, i) => (i === label ? { ...t, layoutAdjust } : t)) });
  for (const [name, adj] of [['4b-noop-null.png', { box: pill, fontScale: null }], ['4b-noop-1.png', { box: pill, fontScale: 1 }]] as const) {
    const r = await render(page, withLabel(adj));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await shot(name)).equals(png0)).toBe(true);
  }
  for (const adj of [{ box: { ...pill, x: 73 }, fontScale: null }, { box: pill, fontScale: 0.9 }]) {
    const r = await render(page, withLabel(adj));
    expect(!r.ok && r.reason === 'unsupported-input' && r.fieldPath === 'items[0].title', JSON.stringify(r)).toBe(true);
  }
  // 5A(DEV-2 chips 9개 · 8번은 이미지만)
  const five = moduleOf(plan('lib/aplus/fixtures/dev/dev-2.json'), 5);
  const req5 = toRequest(five);
  const none = await render(page, req5);
  expect(!none.ok && none.reason === 'unsupported-variant', JSON.stringify(none)).toBe(true);
  const r5 = await render(page, { ...req5, items: five.items.map((it, i) => ({ itemIndex: i, color: it.color })) });
  expect(r5.ok, JSON.stringify(r5)).toBe(true);
  await expect(page.locator('[data-render-module] [data-aplus-el="swatch:0"]')).toHaveAttribute('data-swatch-color', five.items[0].color!);
  await expect(page.locator('[data-render-module] img[data-aplus-image="items[8].image"]')).toHaveCount(1);
  await shot('5a-items.png');
});
