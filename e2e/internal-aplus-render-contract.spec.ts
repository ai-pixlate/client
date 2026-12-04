import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { type Page, expect, test } from '@playwright/test';

import { APLUS_DESIGN_SOURCE, APLUS_RENDERER_VERSION } from '@/lib/aplus/design-source';
import type { AplusInternalRenderRequest, AplusInternalRenderResult } from '@/lib/aplus/internal-render';
import type { AplusModuleValue } from '@/lib/aplus/plan-adapter';

// ─────────────────────────────────────────────────────────────────
// A+ 내부 렌더 응답 확장(글자 경계 · 이미지 슬롯 · 판 · 실패 칸 · 셀러 배치 조정) 검증과 7B 12조합 실측 — Chromium.
// 서버가 PIXLATE_INTERNAL_RENDER_TOKEN 을 갖고 떠 있어야 한다(없으면 건너뛴다).
// 이미지는 저장소의 실제 파일(public/mock/n5/sections)을 그 서버가 내려주는 주소로 쓰고 sha256·크기는 파일에서 계산한다.
// 문구·ID 는 합성이다. PIXLATE_APLUS_MEASURE_OUT 폴더를 주면 실측 JSON·대표 캡처를 남긴다(BE 전달 자료용).
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', '내부 렌더러는 BE headless Chromium 기준이다');
const TOKEN = process.env.PIXLATE_INTERNAL_RENDER_TOKEN ?? '';
const OUT = process.env.PIXLATE_APLUS_MEASURE_OUT ?? '';
test.skip(!TOKEN, 'PIXLATE_INTERNAL_RENDER_TOKEN 을 넣고 띄운 서버에서만 실행한다');
test.use({ viewport: { width: 1280, height: 900 } });

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const specBytes = readFileSync('lib/aplus/spec/aplus-spec-2026-11-24.3.json');
const SPEC_SHA = sha256(specBytes);
const SPEC_VERSION = 'aplus-spec@2026-11-24.3';

/** 실제 PNG 파일 → 이미지 입력(크기는 PNG 머리말, sha256 은 파일 바이트) */
function realImage(n: 501 | 502 | 503 | 504) {
  const path = `/mock/n5/sections/${n}-original.png`;
  const bytes = readFileSync(`public${path}`);
  return { url: path, sha256: sha256(bytes), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}
const IMAGES = [realImage(501), realImage(502), realImage(503), realImage(504)];

type Text = AplusInternalRenderRequest['texts'][number];
const text = (id: number, field: string, itemIndex: number | null, value: string, layoutAdjust: Text['layoutAdjust'] = null): Text => ({ textSlotId: id, field, itemIndex, text: value, layoutAdjust });
const image = (id: number, field: string, itemIndex: number | null, k: number, appliedFit: 'contain' | 'cover' = 'cover'): AplusInternalRenderRequest['images'][number] => ({
  imageSlotId: id,
  field,
  itemIndex,
  ...IMAGES[k],
  appliedFit,
  cutout: 'none',
});

function request(m: Pick<AplusModuleValue, 'template' | 'layout' | 'mode' | 'mirror'>, texts: Text[], images: AplusInternalRenderRequest['images']): AplusInternalRenderRequest {
  return {
    moduleId: 9001,
    canvas: { width: 970, height: 300 },
    specVersion: SPEC_VERSION,
    specSha256: SPEC_SHA,
    designVersion: APLUS_DESIGN_SOURCE.version,
    designSha256: APLUS_DESIGN_SOURCE.sha256,
    rendererVersion: APLUS_RENDERER_VERSION,
    ...m,
    texts,
    images,
  };
}

// 7B 문구 — FE 개발 fixture dev-1·dev-2 의 7B 문구 + 넷째 항목만 합성
const ITEMS_7B = [
  ['Clean ingredients', 'Formulated without unnecessary additives'],
  ['Thoughtful packaging', 'Recyclable materials where possible'],
  ['Honest testing', 'Results shared with conditions'],
  ['Made with care', 'Small batches, checked by hand'],
] as const;

function request7B(layout: string, items: number, mirror: boolean, withImages = true): AplusInternalRenderRequest {
  const rows = ITEMS_7B.slice(0, items);
  return request(
    { template: '7B', layout, mode: null, mirror },
    [text(1, 'headline', null, 'What we believe'), ...rows.flatMap(([t, b], i) => [text(10 + i * 2, 'title', i, t), text(11 + i * 2, 'body', i, b)])],
    withImages ? rows.map((_, i) => image(100 + i, 'image', i, i, i % 2 === 0 ? 'contain' : 'cover')) : [],
  );
}

const REQ_2A = (patch: { head?: Text['layoutAdjust']; bullet?: Text['layoutAdjust']; headText?: string } = {}) =>
  request(
    { template: '2A', layout: 'default', mode: null, mirror: false },
    [
      text(1, 'headline', null, patch.headText ?? 'Firmer-looking skin', patch.head ?? null),
      text(2, 'title', 0, 'Pores', patch.bullet ?? null),
      text(3, 'title', 1, 'Elasticity'),
      text(4, 'title', 2, 'Hydration'),
    ],
    [image(100, 'image', null, 0)],
  );

async function open(page: Page, before?: () => Promise<void>) {
  // 글꼴 CDN·이미지 같은 다른 요청(외부의 /internal/ 경로 포함)에 토큰이 실리지 않게 이 서버의 내부 경로에만 붙인다
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.route((u) => u.origin === origin && u.pathname.startsWith('/internal/'), (r) => r.continue({ headers: { ...r.request().headers(), 'x-pixlate-internal-render': TOKEN } }));
  await before?.();
  expect((await page.goto('/internal/aplus-render'))?.status()).toBe(200);
  await expect(page.locator('html')).toHaveAttribute('data-internal-render', 'ready');
}
const render = (page: Page, req: unknown): Promise<AplusInternalRenderResult> => page.evaluate((r) => window.__pixlateAplusRender!.render(r), req);

async function expectFailed(page: Page, req: unknown, reason: string, fieldPath: string | null) {
  const res = await render(page, req);
  expect(res.ok, JSON.stringify(res)).toBe(false);
  if (res.ok) return res;
  expect([res.reason, res.fieldPath], res.detail).toEqual([reason, fieldPath]);
  expect([res.specVersion, res.specSha256, res.designVersion, res.designSha256, res.rendererVersion]).toEqual([SPEC_VERSION, SPEC_SHA, APLUS_DESIGN_SOURCE.version, APLUS_DESIGN_SOURCE.sha256, APLUS_RENDERER_VERSION]);
  await expect(page.locator('[data-render-module]')).toHaveCount(0);
  return res;
}
function okOf(res: AplusInternalRenderResult) {
  expect(res.ok, JSON.stringify(res)).toBe(true);
  if (!res.ok) throw new Error(res.detail);
  return res;
}
const save = (name: string, data: unknown) => {
  if (!OUT) return;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, name), typeof data === 'string' || Buffer.isBuffer(data) ? data : `${JSON.stringify(data, null, 2)}\n`);
};

test('정상 2A — 글자 경계는 DOM 글 상자와 다른 값이고 적용 상자 안, 판 6개·캔버스·이미지 슬롯, 호출 준비와 모듈 완료가 나뉜다', async ({ page }) => {
  await open(page);
  const html = page.locator('html');
  for (const [k, v] of [['spec-version', SPEC_VERSION], ['spec-sha256', SPEC_SHA], ['design-version', APLUS_DESIGN_SOURCE.version], ['design-sha256', APLUS_DESIGN_SOURCE.sha256], ['renderer-version', APLUS_RENDERER_VERSION]] as const) {
    await expect(html).toHaveAttribute(`data-aplus-${k}`, v);
  }
  await expect(page.locator('[data-render-module]')).toHaveCount(0); // 호출 준비 ≠ 모듈 완료
  const req = REQ_2A();
  const res = okOf(await render(page, req));
  expect(res.canvas).toEqual({ width: 970, height: 300, scale: 1 });
  expect([res.specVersion, res.specSha256, res.designVersion, res.designSha256, res.rendererVersion]).toEqual([SPEC_VERSION, SPEC_SHA, APLUS_DESIGN_SOURCE.version, APLUS_DESIGN_SOURCE.sha256, APLUS_RENDERER_VERSION]);
  const rev = process.env.NEXT_PUBLIC_PIXLATE_FE_REVISION;
  expect(res.bundleId).toBe(rev ? `fe-${rev}` : null);
  if (rev) await expect(html).toHaveAttribute('data-aplus-bundle-id', `fe-${rev}`);
  else expect(await html.getAttribute('data-aplus-bundle-id')).toBeNull();

  expect(res.texts.map((t) => t.fieldPath)).toEqual(['headline', 'items[0].title', 'items[1].title', 'items[2].title']);
  for (const t of res.texts) {
    const d = res.diagnostics.texts.find((x) => x.textSlotId === t.textSlotId)!;
    expect(t.status).toBe('measured');
    expect(t.appliedBox).toEqual(d.box);
    expect(t.judgeBox).toEqual(t.appliedBox);
    expect(t.inkOverflow!.any).toBe(false);
    expect(t.ink!.top).toBeGreaterThan(d.measured.y); // 줄 높이 상자보다 글자 경계가 안쪽
    expect(t.ink!.bottom).toBeLessThan(d.measured.y + d.measured.h);
  }
  expect(res.images).toEqual([{ imageSlotId: 100, fieldPath: 'image', status: 'drawn', box: expect.any(Object), appliedFit: 'cover', reason: null, naturalWidth: IMAGES[0].width, naturalHeight: IMAGES[0].height }]);
  // 픽셀 대조 — 실제로 그려진 제목 글자의 경계가 ink 와 1px 안에서 같다(안티앨리어싱 1px)
  const head = res.texts[0].ink!;
  const shot = await page.locator('[data-render-module]').screenshot();
  const px = await page.evaluate(
    async ([b64, box]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const x0 = Math.floor(box.left) - 6, y0 = Math.floor(box.top) - 6, w = Math.ceil(box.right) + 6 - x0, h = Math.ceil(box.bottom) + 6 - y0;
      const d = g.getImageData(x0, y0, w, h).data;
      let l = 1e9, t = 1e9, r = -1, b = -1;
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        if (d[i] + d[i + 1] + d[i + 2] < 600) { l = Math.min(l, x); t = Math.min(t, y); r = Math.max(r, x + 1); b = Math.max(b, y + 1); }
      }
      return { left: x0 + l, top: y0 + t, right: x0 + r, bottom: y0 + b };
    },
    [shot.toString('base64'), head] as const,
  );
  for (const k of ['left', 'top', 'right', 'bottom'] as const) expect(Math.abs(px[k] - head[k]), `${k} 픽셀 ${px[k]} ink ${head[k]}`).toBeLessThanOrEqual(1.5);
  await expect(page.locator('[data-render-module]')).toHaveAttribute('data-render-state', 'ready');
});

test('실패 — 한 칸 실패는 fieldPath, 칸으로 정할 수 없으면 null, 모듈을 남기지 않는다', async ({ page }) => {
  await open(page);
  const req = REQ_2A();
  okOf(await render(page, req));
  await expectFailed(page, { ...req, designVersion: 'aplus-design@2026-11-30.1' }, 'version-mismatch', null);
  await expectFailed(page, { ...req, specSha256: '0'.repeat(64) }, 'version-mismatch', null);
  await expectFailed(page, { ...req, images: [] }, 'spec-error', 'image');
  await expectFailed(page, { ...req, texts: req.texts.map((t) => (t.field === 'headline' ? { ...t, text: ' ' } : t)) }, 'spec-error', 'headline');
  await expectFailed(page, { ...req, texts: req.texts.slice(1) }, 'spec-error', 'headline');
  await expectFailed(page, { ...req, images: [{ ...req.images[0], url: '/icon-does-not-exist.png' }] }, 'image-failed', 'image');
  await expectFailed(page, { ...req, images: [{ ...req.images[0], width: req.images[0].width + 1 }] }, 'image-failed', 'image');
  // 어떤 글꼴도 그리지 못하는 글자 — ink 를 null 로 두지 않고 모듈 실패
  const glyph = await expectFailed(page, REQ_2A({ headText: 'Firmer ͸ skin' }), 'measure-failed', 'headline');
  save('failure-ink-measure.json', glyph);
  if (OUT) save('failure-ink-measure-page.png', await page.screenshot());
  await expectFailed(page, { ...req, template: '4A', layout: 'vcenter', texts: [req.texts[0]] }, 'unsupported-variant', null);
});

test('글꼴 준비 실패 — FontFace 가 로드되지 않으면 font-not-ready(fieldPath null), 다른 글꼴로 그리지 않는다', async ({ page }) => {
  // 이 기기는 설치된 Pretendard(local)를 쓸 수 있어 파일 차단으로는 실패를 만들 수 없다 — FontFace 상태를 로드 실패로 바꾼다
  await open(page, async () => {
    await page.addInitScript(() => Object.defineProperty(FontFace.prototype, 'status', { get: () => 'error' }));
  });
  await expectFailed(page, REQ_2A(), 'font-not-ready', null);
});

test('요청 충돌 — 진행 중 두 번째 요청은 busy, 첫 요청은 정상 완료. 성공 응답 전에는 모듈이 ready 가 아니다', async ({ page }) => {
  await open(page);
  const got = await page.evaluate(async (req) => {
    const state = () => document.querySelector<HTMLElement>('[data-render-module]')?.dataset.renderState ?? 'none';
    // 이미지 decode 를 붙잡아 「그렸지만 끝나지 않은」 시점을 만든다
    const decode = HTMLImageElement.prototype.decode;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    HTMLImageElement.prototype.decode = async function () {
      await gate;
      return decode.call(this);
    };
    const first = window.__pixlateAplusRender!.render(req);
    while (state() === 'none') await new Promise((r) => setTimeout(r, 5));
    const second = await window.__pixlateAplusRender!.render(req);
    await new Promise((r) => setTimeout(r, 100));
    const during = state();
    release();
    const done = await first;
    HTMLImageElement.prototype.decode = decode;
    return { second, during, done, after: state() };
  }, REQ_2A());
  expect(got.second.ok).toBe(false);
  if (!got.second.ok) expect([got.second.reason, got.second.fieldPath]).toEqual(['busy', null]);
  expect([got.during, got.after]).toEqual(['drawing', 'ready']);
  okOf(got.done);
});

test('빈 선택 칸 — 그리지 않고 ink null, 상자를 지어내지 않는다', async ({ page }) => {
  await open(page);
  const req = request7B('default', 2, false, false);
  const res = okOf(await render(page, { ...req, texts: req.texts.map((t) => (t.textSlotId === 11 ? { ...t, text: '' } : t)) }));
  expect(res.texts.find((t) => t.textSlotId === 11)).toEqual({ textSlotId: 11, fieldPath: 'items[0].body', status: 'empty', ink: null, appliedBox: null, judgeBox: null, inkOverflow: null, lineCount: 0, domDelta: null, baseFontSizePx: null, appliedFontSizePx: null });
  expect(res.overflow['11']).toBe(false);
  await expect(page.locator('[data-render-module] [data-field="items[0].body"]')).toHaveCount(0);
  expect(res.texts.filter((t) => t.status === 'measured').every((t) => t.ink !== null)).toBe(true);
});

test('이미지 — 6A timeline 은 omitted(상자 없음), 6A default 는 drawn. 번호·화살표·배경은 이미지 슬롯이 아니다', async ({ page }) => {
  await open(page);
  const req = (layout: string) =>
    request(
      { template: '6A', layout, mode: null, mirror: false },
      [text(1, 'headline', null, 'How to use'), ...['Cleanse', 'Apply', 'Finish'].flatMap((t, i) => [text(10 + i * 2, 'title', i, t), text(11 + i * 2, 'body', i, 'Gently pat in')])],
      [0, 1, 2].map((i) => image(100 + i, 'image', i, i)),
    );
  const drawn = okOf(await render(page, req('default')));
  expect(drawn.images.map((i) => [i.status, i.appliedFit, i.reason])).toEqual([0, 1, 2].map(() => ['drawn', 'cover', null]));
  const tl = okOf(await render(page, req('timeline')));
  expect(tl.images.map((i) => [i.fieldPath, i.status, i.box, i.appliedFit, i.naturalWidth])).toEqual([0, 1, 2].map((i) => [`items[${i}].image`, 'omitted', null, null, null]));
  expect(tl.images.every((i) => !!i.reason)).toBe(true);
});

test('셀러 배치 조정 — 상자·배율이 실제 렌더에 적용되고, 해제(null)면 기본으로 돌아간다. 미합의 칸·값은 거절', async ({ page }) => {
  await open(page);
  const base = okOf(await render(page, REQ_2A()));
  const box = { x: 60.5, y: 30, w: 400, h: 70 };
  const moved = okOf(await render(page, REQ_2A({ head: { box, fontScale: 0.5 } })));
  const [h0, h1] = [base.texts[0], moved.texts[0]];
  expect(h1.appliedBox).toEqual(box);
  const width = (t: typeof h0) => t.ink!.right - t.ink!.left;
  expect(width(h1) / width(h0)).toBeCloseTo(0.5, 1);
  const el = page.locator('[data-render-module] [data-field="headline"]');
  expect(await el.evaluate((e) => [getComputedStyle(e).left, getComputedStyle(e).width, getComputedStyle(e).top])).toEqual(['60.5px', '400px', '30px']);
  expect(moved.texts.slice(1)).toEqual(base.texts.slice(1)); // 다른 칸은 그대로
  // 세로 가운데 칸(2A 불릿)은 셀러 상자 안에서 세로 가운데
  const bulletBox = { x: 300, y: 200, w: 200, h: 60 };
  const b = okOf(await render(page, REQ_2A({ bullet: { box: bulletBox, fontScale: null } }))).texts[1];
  expect(b.appliedBox).toEqual(bulletBox);
  expect(Math.abs((b.ink!.top + b.ink!.bottom) / 2 - 230)).toBeLessThan(4);
  // 해제 = 기본 디자인 값
  for (const v of [null, { box: null, fontScale: null }, { box: null, fontScale: 1 }]) expect(okOf(await render(page, REQ_2A({ head: v }))).texts[0]).toEqual(h0);
  // 상자가 작아 글자가 넘치면 줄이지 않고 넘침으로 알린다
  const tight = okOf(await render(page, REQ_2A({ head: { box: { x: 48, y: 20, w: 120, h: 20 }, fontScale: null } })));
  expect(tight.texts[0].inkOverflow!.bottom).toBe(true);
  // 거절
  const bad = (head: unknown) => ({ ...REQ_2A(), texts: REQ_2A().texts.map((t, i) => (i === 0 ? { ...t, layoutAdjust: head } : t)) });
  await expectFailed(page, bad({ box: { x: 900, y: 0, w: 100, h: 40 }, fontScale: null }), 'invalid-input', 'headline');
  await expectFailed(page, bad({ box: null, fontScale: 0 }), 'invalid-input', 'headline');
  await expectFailed(page, bad({ fontScale: 0.9 }), 'invalid-input', 'headline');
  await expectFailed(page, bad({ box: null, fontScale: 0.9, system: { fontScale: 0.9 } }), 'unsupported-input', 'headline');
  const r1a = request({ template: '1A', layout: 'default', mode: null, mirror: false }, [text(1, 'headline', null, 'Glow daily', { box: null, fontScale: 0.9 })], [image(100, 'image', null, 0)]);
  await expectFailed(page, r1a, 'unsupported-input', 'headline');
});

test('1A·3A 쌓는 글 칸 — 실제 쌓인 자리를 적용 상자로 주고 판정 상자는 미합의라 null', async ({ page }) => {
  await open(page);
  for (const layout of ['default', 'vcenter', 'center']) {
    const res = okOf(
      await render(page, request({ template: '3A', layout, mode: null, mirror: false }, [text(1, 'headline', null, 'A headline long enough to wrap onto the second line'), text(2, 'subheadline', null, 'One line'), text(3, 'body', null, 'Body copy.')], [image(100, 'image', null, 0)])),
    );
    expect(res.texts.map((t) => [t.judgeBox, t.inkOverflow])).toEqual([[null, null], [null, null], [null, null]]);
    expect(res.texts.every((t, i) => i === 0 || t.appliedBox!.y > res.texts[i - 1].appliedBox!.y)).toBe(true);
  }
});

test('7B 12조합(layout 2 × 항목 3 × mirror 2) + 이미지 없는 12조합 실측', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await open(page);
  const rows: unknown[] = [];
  const shots = new Map<string, Buffer>();
  for (const withImages of [true, false])
    for (const layout of ['default', 'cards'])
      for (const items of [2, 3, 4])
        for (const mirror of [false, true]) {
          const name = `7B-${layout}-${items}-${mirror ? 'mirror' : 'normal'}-${withImages ? 'images' : 'no-images'}`;
          const req = request7B(layout, items, mirror, withImages);
          const res = okOf(await render(page, req));
          await expect(page.locator('[data-render-module]'), name).toHaveAttribute('data-render-state', 'ready');
          expect(res.texts, name).toHaveLength(1 + items * 2);
          expect(res.images.map((i) => i.status), name).toEqual(Array(withImages ? items : 0).fill('drawn'));
          await expect(page.locator('[data-render-module] img')).toHaveCount(withImages ? items : 0);
          // 항목 순서는 왼쪽 → 오른쪽 그대로, 이미지는 뒤집지 않는다
          const xs = Array.from({ length: items }, (_, i) => res.texts.find((t) => t.fieldPath === `items[${i}].title`)!.appliedBox!.x);
          expect([...xs].sort((a, b) => a - b), name).toEqual(xs);
          const dom = await page.locator('[data-render-module]').evaluate((m) => ({
            titles: [...m.querySelectorAll('[data-field$=".title"]')].map((e) => e.textContent),
            images: [...m.querySelectorAll('img')].map((e) => [e.getAttribute('src'), getComputedStyle(e).transform, getComputedStyle(e).objectFit]),
          }));
          expect(dom.titles, name).toEqual(ITEMS_7B.slice(0, items).map(([t]) => t));
          expect(dom.images, name).toEqual(req.images.map((im) => [im.url, 'none', im.appliedFit]));
          const shot = await page.locator('[data-render-module]').screenshot();
          shots.set(name, shot);
          if (withImages) save(`${name}.png`, shot);
          const codes = res.diagnostics.findings.map((f) => `${f.code}:${f.field}`);
          const inCanvas = res.texts.every((t) => t.ink!.left >= 0 && t.ink!.top >= 0 && t.ink!.right <= 970 && t.ink!.bottom <= 300) && res.images.every((i) => i.box!.x >= 0 && i.box!.y >= 0 && i.box!.x + i.box!.w <= 970 && i.box!.y + i.box!.h <= 300);
          const maxDomDelta = Math.max(...res.texts.flatMap((t) => Object.values(t.domDelta!).map(Math.abs)));
          rows.push({ name, layout, items, mirror, mode: null, withImages, ok: res.ok, inCanvas, findings: codes, inkOverflow: res.texts.filter((t) => t.inkOverflow!.any).map((t) => t.fieldPath), domOverflow: Object.keys(res.overflow).filter((k) => res.overflow[k]), maxDomDelta, texts: res.texts, images: res.images });
          if (name === '7B-cards-3-normal-images') {
            save('render-request.json', req);
            save('render-response.json', res);
          }
        }
  // 7B 는 좌우 대칭 배치라 mirror 가 결과를 바꾸지 않는다
  for (const [name, shot] of shots) if (name.includes('-mirror-')) expect(shot.equals(shots.get(name.replace('-mirror-', '-normal-'))!), name).toBe(true);
  save('7b-measurements.json', { chromium: browser.version(), specVersion: SPEC_VERSION, specSha256: SPEC_SHA, designVersion: APLUS_DESIGN_SOURCE.version, designSha256: APLUS_DESIGN_SOURCE.sha256, rendererVersion: APLUS_RENDERER_VERSION, feRevision: process.env.NEXT_PUBLIC_PIXLATE_FE_REVISION ?? null, rows });
  expect(rows).toHaveLength(24);
});

test('7B 긴 문구 — 글을 줄이지 않고 넘침을 칸별로 알린다(대표 넘침 사례)', async ({ page }) => {
  await open(page);
  const req = request7B('cards', 4, false);
  const res = okOf(await render(page, { ...req, texts: req.texts.map((t) => (t.textSlotId === 11 ? { ...t, text: 'Formulated without unnecessary additives, and every batch is checked by hand before it leaves our facility' } : t)) }));
  expect(res.texts.find((t) => t.textSlotId === 11)!.inkOverflow!.bottom).toBe(true);
  expect(res.overflow['11']).toBe(true);
  save('overflow-7B-cards-4-long-body.json', res);
  save('overflow-7B-cards-4-long-body.png', await page.locator('[data-render-module]').screenshot());
});

// ---------------------------------------------------------------- 글자 크기(baseFontSizePx · appliedFontSizePx)

const REQ_2A_SINGLE = (head: Text['layoutAdjust'] = null) =>
  request(
    { template: '2A', layout: 'single', mode: null, mirror: false },
    [text(1, 'headline', null, 'Firmer-looking skin', head), text(2, 'body', null, 'A single supporting line of copy.')],
    [image(100, 'image', null, 0)],
  );
const REQ_4B = (label: Text['layoutAdjust'] = null) =>
  request(
    { template: '4B', layout: 'default', mode: 'before_after', mirror: false },
    [text(1, 'headline', null, 'See the change'), text(2, 'title', 0, 'Before', label), text(3, 'title', 1, 'After')],
    [image(100, 'image', 0, 0), image(101, 'image', 1, 1)],
  );
const REQ_FLOW = (template: '1A' | '3A', head: Text['layoutAdjust'] = null) =>
  request({ template, layout: 'default', mode: null, mirror: false }, [text(1, 'headline', null, 'Glow daily', head), text(2, 'subheadline', null, 'One line'), text(3, 'body', null, 'Body copy.')], [image(100, 'image', null, 0)]);
const scaled = (fontScale: number) => ({ box: null, fontScale });

test('글자 크기 — 실제 선택한 기본 크기와 DOM 에 적용된 크기를 칸별로 준다. 그림은 측정 필드와 무관하다', async ({ page, browser }) => {
  await open(page);
  const cases: [string, AplusInternalRenderRequest, number | null][] = [
    ['2A-list-unset', REQ_2A(), null],
    ['2A-list-scale-1', REQ_2A({ head: scaled(1) }), 1],
    ['2A-list-scale-up-1.25', REQ_2A({ head: scaled(1.25) }), 1.25],
    ['2A-list-scale-down-0.8', REQ_2A({ head: scaled(0.8) }), 0.8],
    ['2A-list-scale-1.1', REQ_2A({ head: scaled(1.1) }), 1.1],
    ['2A-list-scale-long-1.2345678', REQ_2A({ head: scaled(1.2345678) }), 1.2345678],
    ['2A-list-scale-long-0.7654321', REQ_2A({ head: scaled(0.7654321) }), 0.7654321],
    ['2A-single-unset', REQ_2A_SINGLE(), null],
    ['2A-single-scale-up-1.25', REQ_2A_SINGLE(scaled(1.25)), 1.25],
    ['4B-before-after-unset', REQ_4B(), null],
    ['1A-flow-unset', REQ_FLOW('1A'), null],
    ['3A-flow-unset', REQ_FLOW('3A'), null],
    ['7B-cards-unset', request7B('cards', 3, false), null],
  ];
  type FontRow = { name: string; fontScale: number | null; pngSha256: string; texts: { fieldPath: string; fontScale: number; baseFontSizePx: number | null; expectedFontSizePx: number; appliedFontSizePx: number | null; domFontSizePx: number; absError: number; relError: number }[] };
  const rows: FontRow[] = [];
  for (const [name, req, scale] of cases) {
    const res = okOf(await render(page, req));
    const shot = await page.locator('[data-render-module]').screenshot();
    save(`font-${name}.png`, shot);
    // DOM 값은 응답과 따로 다시 읽는다
    const dom = await page.locator('[data-render-module]').evaluate((m) => Object.fromEntries([...m.querySelectorAll<HTMLElement>('[data-aplus-text]')].map((e) => [e.parentElement!.dataset.field!, Number.parseFloat(getComputedStyle(e).fontSize)])));
    rows.push({
      name,
      fontScale: scale,
      pngSha256: sha256(shot),
      texts: res.texts.map((t) => {
        const own = req.texts.find((x) => x.textSlotId === t.textSlotId)!.layoutAdjust?.fontScale ?? 1;
        const expected = (t.baseFontSizePx as number) * own;
        const abs = Math.abs((t.appliedFontSizePx as number) - expected);
        return { fieldPath: t.fieldPath, fontScale: own, baseFontSizePx: t.baseFontSizePx, expectedFontSizePx: expected, appliedFontSizePx: t.appliedFontSizePx, domFontSizePx: dom[t.fieldPath], absError: abs, relError: abs / expected };
      }),
    });
    if (name === '2A-list-scale-up-1.25') {
      save('font-size-request.json', req);
      save('font-size-response.json', res);
    }
  }
  save('font-size-measurements.json', { chromium: browser.version(), rendererVersion: APLUS_RENDERER_VERSION, feRevision: process.env.NEXT_PUBLIC_PIXLATE_FE_REVISION ?? null, rows });

  const row = (name: string) => rows.find((r) => r.name === name)!;
  for (const r of rows)
    for (const t of r.texts) {
      expect(t.baseFontSizePx, `${r.name} ${t.fieldPath}`).toBeGreaterThan(0);
      expect(t.appliedFontSizePx, `${r.name} ${t.fieldPath}`).toBe(t.domFontSizePx);
      // getComputedStyle 은 유효 숫자 6자리로 직렬화한다 — BE 허용 차는 여기서 정하지 않고 값이 어긋나지 않았는지만 본다
      expect(t.relError, `${r.name} ${t.fieldPath}`).toBeLessThan(5e-6);
    }
  // 기본 크기는 셀러 배율과 무관하다
  const base = (name: string) => row(name).texts[0].baseFontSizePx;
  for (const r of rows.filter((x) => x.name.startsWith('2A-list'))) expect(r.texts[0].baseFontSizePx).toBe(base('2A-list-unset'));
  expect(base('2A-single-scale-up-1.25')).toBe(base('2A-single-unset'));
  // 같은 칸 이름이라도 배치(layout)에 따라 기본 크기가 다르다
  expect(base('2A-single-unset')).not.toBe(base('2A-list-unset'));
  expect(row('2A-list-scale-1').pngSha256).toBe(row('2A-list-unset').pngSha256);
});

test('글자 크기 — 빈 칸은 둘 다 null, 못 재면 measure-failed, 배율 미지원 칸은 조정을 요청했을 때만 거절', async ({ page }) => {
  await open(page);
  const req7 = request7B('default', 2, false, false);
  const emptied = okOf(await render(page, { ...req7, texts: req7.texts.map((t) => (t.textSlotId === 11 ? { ...t, text: ' ' } : t)) }));
  for (const t of emptied.texts) {
    if (t.textSlotId === 11) expect([t.status, t.baseFontSizePx, t.appliedFontSizePx]).toEqual(['empty', null, null]);
    else expect([typeof t.baseFontSizePx, typeof t.appliedFontSizePx]).toEqual(['number', 'number']);
  }
  await expectFailed(page, REQ_FLOW('1A', scaled(1.2)), 'unsupported-input', 'headline');
  await expectFailed(page, REQ_FLOW('3A', scaled(1.2)), 'unsupported-input', 'headline');
  await expectFailed(page, REQ_4B(scaled(1.2)), 'unsupported-input', 'items[0].title');
  // 글자 크기를 읽지 못하면 null 성공으로 바꾸지 않는다
  await page.evaluate(() => {
    const real = window.getComputedStyle;
    window.getComputedStyle = (el, pseudo) => {
      const style = real.call(window, el, pseudo);
      if (!(el as HTMLElement).matches?.('[data-aplus-el="text:headline"] [data-aplus-text]')) return style;
      return new Proxy(style, { get: (t, k) => (k === 'fontSize' ? '' : Reflect.get(t, k, t)) });
    };
  });
  await expectFailed(page, REQ_2A(), 'measure-failed', 'headline');
});
