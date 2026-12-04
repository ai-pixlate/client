import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { type Page, expect, test } from '@playwright/test';

import { aplusRenderText } from '@/lib/aplus/applied-layout';
import { APLUS_DESIGN_SOURCE, APLUS_RENDERER_VERSION } from '@/lib/aplus/design-source';
import type { AplusInternalRenderRequest, AplusInternalRenderResult } from '@/lib/aplus/internal-render';
import type { AplusMeasureRequest, AplusMeasureResponse, AplusMeasureTextResult, AplusMeasureTrial } from '@/lib/aplus/measure-contract';

// ─────────────────────────────────────────────────────────────────
// A+ 조판 측정 함수(window.__pixlateAplusMeasure.measure — 12/1 FE 측정 계약안 §3.3 · §3.4) 검증과 M6 경계 사례 FE 실측 — Chromium.
// 서버가 PIXLATE_INTERNAL_RENDER_TOKEN 을 갖고 떠 있어야 한다(없으면 건너뛴다). 문구 · ID 는 합성이다.
// PIXLATE_APLUS_M6_OUT 폴더를 주면 사례별 FE 입력 · 출력 JSON 을 남긴다(BE 서버 Chromium 하네스 대조용 — FE 실측일 뿐 공동 검증 완료가 아니다).
// PIXLATE_APLUS_PNG_OUT 폴더를 주면 고정 렌더 요청의 PNG 를 남긴다(렌더 결과 불변 비교용).
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', '내부 렌더러 · 측정은 BE headless Chromium 기준이다');
const TOKEN = process.env.PIXLATE_INTERNAL_RENDER_TOKEN ?? '';
const M6_OUT = process.env.PIXLATE_APLUS_M6_OUT ?? '';
const PNG_OUT = process.env.PIXLATE_APLUS_PNG_OUT ?? '';
test.skip(!TOKEN, 'PIXLATE_INTERNAL_RENDER_TOKEN 을 넣고 띄운 서버에서만 실행한다');
test.use({ viewport: { width: 1280, height: 900 } });

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const SPEC_SHA = sha256(readFileSync('lib/aplus/spec/aplus-spec-2026-11-24.3.json'));
const SPEC_VERSION = 'aplus-spec@2026-11-24.3';
const VERSIONS = {
  canvas: { width: 970, height: 300 },
  specVersion: SPEC_VERSION,
  specSha256: SPEC_SHA,
  designVersion: APLUS_DESIGN_SOURCE.version,
  designSha256: APLUS_DESIGN_SOURCE.sha256,
  rendererVersion: APLUS_RENDERER_VERSION,
};
const BUNDLE_ID = process.env.NEXT_PUBLIC_PIXLATE_FE_REVISION ? `fe-${process.env.NEXT_PUBLIC_PIXLATE_FE_REVISION}` : null;

type Head = Pick<AplusMeasureRequest, 'template' | 'layout' | 'mode' | 'mirror'>;
type T = [fieldPath: string, text: string, trial?: AplusMeasureTrial];
function mreq(head: Head, texts: T[], images: string[] = [], requestKey = 'rk'): AplusMeasureRequest {
  return {
    resultId: 7001,
    moduleId: 9001,
    requestKey,
    slot: 1,
    ...head,
    ...VERSIONS,
    bundleId: BUNDLE_ID,
    texts: texts.map(([fieldPath, text, trial], i) => ({ textSlotId: 100 + i, fieldPath, text, trial: trial ?? null })),
    images: images.map((fieldPath) => ({ fieldPath })),
  };
}

const H_1B: Head = { template: '1B', layout: 'default', mode: null, mirror: false };
const H_6A: Head = { template: '6A', layout: 'default', mode: null, mirror: false };
const TEXTS_1B: T[] = [
  ['headline', 'Soothing mineral care'],
  ['body', 'Lightweight zinc formula that layers cleanly under makeup, gentle for daily use.'],
];
const TEXTS_6A: T[] = [
  ['headline', 'How to use it every morning'],
  ['items[0].title', 'Cleanse gently'],
  ['items[0].body', 'Start with a mild cleanser'],
  ['items[1].title', 'Apply evenly'],
  ['items[1].body', 'Spread a pea-sized amount'],
  ['items[2].title', 'Reapply often'],
  ['items[2].body', 'Every two hours outdoors'],
];

async function open(page: Page) {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.route((u) => u.origin === origin && u.pathname.startsWith('/internal/'), (r) => r.continue({ headers: { ...r.request().headers(), 'x-pixlate-internal-render': TOKEN } }));
  expect((await page.goto('/internal/aplus-render'))?.status()).toBe(200);
  await expect(page.locator('html')).toHaveAttribute('data-internal-render', 'ready');
}
const measure = (page: Page, req: unknown): Promise<AplusMeasureResponse> => page.evaluate((r) => window.__pixlateAplusMeasure!.measure(r), req);
const render = (page: Page, req: unknown): Promise<AplusInternalRenderResult> => page.evaluate((r) => window.__pixlateAplusRender!.render(r), req);
function okOf(res: AplusMeasureResponse) {
  expect(res.ok, JSON.stringify(res)).toBe(true);
  if (!res.ok) throw new Error(res.detail);
  return res;
}
const field = (res: Extract<AplusMeasureResponse, { ok: true }>, path: string) => res.texts.find((t) => t.fieldPath === path)!;

/** 넘침은 판정 상자 대비 엄격 비교(허용 오차 0)여야 한다 — 응답 안에서 스스로 맞는지 */
function expectOverflowConsistent(t: AplusMeasureTextResult) {
  if (t.status !== 'measured' || !t.measure || !t.judgeBox || !t.measure.ink) return;
  const { ink, overflow } = t.measure;
  const b = t.judgeBox;
  expect(overflow, t.fieldPath).toEqual({
    left: ink.left < b.x,
    right: ink.right > b.x + b.w,
    top: ink.top < b.y,
    bottom: ink.bottom > b.y + b.h,
    any: ink.left < b.x || ink.right > b.x + b.w || ink.top < b.y || ink.bottom > b.y + b.h,
  });
}

// request = 그 사례에서 실제로 부른 입력 그대로(BE 하네스가 같은 입력으로 재현) · call = 부른 함수. 둘 이상 불렀으면 { base, trial } 로 짝지어 남긴다
const m6: { case: string; call: 'measure' | 'render'; note: string; request: unknown; response: unknown }[] = [];
function record(name: string, note: string, request: unknown, response: unknown, call: 'measure' | 'render' = 'measure') {
  m6.push({ case: name, call, note, request, response });
}
test.afterAll(() => {
  if (!M6_OUT || m6.length === 0) return;
  mkdirSync(M6_OUT, { recursive: true });
  writeFileSync(join(M6_OUT, 'm6-fe-measure.json'), `${JSON.stringify({ rendererVersion: APLUS_RENDERER_VERSION, designVersion: APLUS_DESIGN_SOURCE.version, bundleId: BUNDLE_ID, cases: m6 }, null, 2)}\n`);
});

test('계약 — 응답 모양 · 판 대조 · 렌더와 섞이지 않음 · 판정 상자 없음과 측정 실패 구분', async ({ page }) => {
  await open(page);
  const req = mreq(H_1B, TEXTS_1B, ['image'], 'contract-1B');
  const res = okOf(await measure(page, req));
  expect(Object.keys(res).sort()).toEqual(['fonts', 'graphics', 'moduleId', 'ms', 'ok', 'requestKey', 'texts', 'versions']);
  expect([res.requestKey, res.moduleId]).toEqual(['contract-1B', 9001]);
  expect(res.versions).toEqual({ ...VERSIONS, canvas: undefined, bundleId: BUNDLE_ID } as unknown as typeof res.versions);
  expect(res.fonts.weights.every((w) => w.ready)).toBe(true);
  // 1B — 사진은 장애물이 아니고(AI 규칙), 글 얹기 상자(text_area)가 있다
  expect(res.graphics.some((g) => g.kind === 'text_area')).toBe(true);
  expect(res.graphics.some((g) => g.kind === 'photo')).toBe(false);
  for (const t of res.texts) {
    expect(t.status).toBe('measured');
    expect(t.measure!.lines.length).toBeGreaterThan(0);
    expect(t.measure!.lines.every((l) => Number.isFinite(l.baselineY) && l.ink.right >= l.ink.left)).toBe(true);
    expect(t.appliedStyle!.fontScale).toBe(1);
    expectOverflowConsistent(t);
  }
  // 측정은 모듈을 그리지 않는다(촬영 대상 없음)
  await expect(page.locator('[data-render-module]')).toHaveCount(0);

  const bad = await measure(page, { ...req, rendererVersion: 'aplus-renderer@other' });
  expect(bad.ok === false && bad.reason).toBe('version-mismatch');
  const bad2 = await measure(page, { ...req, bundleId: 'fe-0000000000000000000000000000000000000000' });
  expect(bad2.ok === false && bad2.reason).toBe('version-mismatch');
  const bad3 = await measure(page, mreq(H_1B, [['headline', 'x', { style: { fontFamily: 'Pretendard', fontWeight: 400, fontSizePx: 10, fontScale: 1, fontColor: '#000', align: 'left', letterSpacingEm: 0, lineHeightRatio: 1 } }]]));
  expect(bad3.ok === false && bad3.reason).toBe('invalid-input');
  // 동시에 두 번 → 하나는 busy
  const both = await page.evaluate((r) => Promise.all([window.__pixlateAplusMeasure!.measure(r), window.__pixlateAplusMeasure!.measure(r)]), req);
  expect(both.filter((b) => !b.ok && b.reason === 'busy')).toHaveLength(1);

  // 1A 쌓는 글 칸 — 판정 상자 없음(excluded no-judge-box) · 넘침 없음으로 채우지 않는다. 잰 값은 unjudged 진단에만
  const flowReq = mreq({ template: '1A', layout: 'default', mode: null, mirror: false }, [['label', 'Our story'], ['headline', 'Gentle zinc care'], ['body', 'Daily mineral protection.']], ['image']);
  const flow = okOf(await measure(page, flowReq));
  for (const t of flow.texts) {
    expect([t.fieldPath, t.status, t.reason, t.measure, t.judgeBox]).toEqual([t.fieldPath, 'excluded', 'no-judge-box', null, null]);
    expect(t.unjudged!.lines.length).toBeGreaterThan(0);
  }
  // 1A 쌓는 칸의 상자 · 배율 시험은 적용하지 않는다(trial-unsupported)
  const flowTrialReq = mreq({ template: '1A', layout: 'default', mode: null, mirror: false }, [['headline', 'Gentle zinc care', { box: { x: 40, y: 40, w: 300, h: 60 } }]], ['image']);
  const flowTrial = okOf(await measure(page, flowTrialReq));
  expect([flowTrial.texts[0].status, flowTrial.texts[0].reason]).toEqual(['excluded', 'trial-unsupported']);
  record('A7-flow-no-judge-box', '1A 쌓는 글 칸 — excluded no-judge-box(넘침 판정 없음) · 상자 시험은 trial-unsupported', { base: flowReq, trial: flowTrialReq }, { base: flow, trial: flowTrial });

  // 4B 전후 라벨(알약) — 판정 상자 = 고정 슬롯 상자. 상자 · 배율 시험은 미합의라 적용하지 않는다
  const pillReq = mreq({ template: '4B', layout: 'default', mode: 'before_after', mirror: false }, [['headline', 'Before and after'], ['items[0].title', 'Before'], ['items[1].title', 'After']], ['items[0].image', 'items[1].image']);
  const pill = okOf(await measure(page, pillReq));
  const p0 = field(pill, 'items[0].title');
  expect([p0.placement, p0.status]).toEqual(['pill', 'measured']);
  expect(p0.judgeBox).toEqual(p0.appliedBox);
  const pillTrialReq = mreq(pillReq, [['headline', 'Before and after'], ['items[0].title', 'Before', { renderText: 'Before treatment' }], ['items[1].title', 'After', { box: { x: 500, y: 250, w: 200, h: 30 } }]], ['items[0].image', 'items[1].image']);
  const pillTrial = okOf(await measure(page, pillTrialReq));
  expect(field(pillTrial, 'items[0].title').status).toBe('measured'); // 렌더 문구 시험은 잰다
  expect([field(pillTrial, 'items[1].title').status, field(pillTrial, 'items[1].title').reason]).toEqual(['excluded', 'trial-unsupported']);
  record('pill-4B-before-after', '4B 전후 라벨 — judgeBox = 고정 슬롯 상자 · 렌더 문구 시험은 측정 · 상자 시험은 trial-unsupported', { base: pillReq, trial: pillTrialReq }, { base: pill, trial: pillTrial });

  // 빈 글 칸 · 지정 글꼴에 없는 글자(대체 글꼴로 그림 — 실패 아님, fallbackGraphemes 진단)
  const misc = okOf(await measure(page, mreq(H_6A, [['headline', ''], ['items[0].title', 'Zinc ✓'], ['items[1].title', 'B']])));
  expect([field(misc, 'headline').status, field(misc, 'headline').reason]).toEqual(['excluded', 'empty-text']);
});

test('M6 FE 실측 — 1B text_area · 6A 항목 경계 사례(서버 Chromium 대조 전)', async ({ page }) => {
  await open(page);
  const base1BReq = mreq(H_1B, TEXTS_1B, ['image'], 'm6-1B-base');
  const base1B = okOf(await measure(page, base1BReq));
  record('base-1B', '1B 기본 배치(셀러 · 자동값 없음)', base1BReq, base1B);
  const h = field(base1B, 'headline');
  const hb = h.appliedBox!;
  const hi = h.measure!.ink!;
  const style = h.appliedStyle!;
  const trialOf = async (name: string, note: string, trial: AplusMeasureTrial, path = 'headline', texts = TEXTS_1B) => {
    const req = mreq(H_1B, texts.map(([p, t]) => (p === path ? [p, t, trial] : [p, t])) as T[], ['image'], `m6-${name}`);
    const res = okOf(await measure(page, req));
    const t = field(res, path);
    expectOverflowConsistent(t);
    record(name, note, req, t);
    return t;
  };

  // A1 · A2 — ink 가 판정 상자 끝과 정확히 같으면 넘침 아님(엄격 비교) · 1px 모자라면 넘침. 상자는 소수 허용 — 아래 끝으로 맞춘다(줄은 그대로)
  const one: T[] = [['headline', 'gjpqy jumping'], TEXTS_1B[1]];
  const desc = await trialOf('A4-descender-base', '내림 글자 문구 기본 배치(한 줄)', {}, 'headline', one);
  const db = desc.appliedBox!;
  const dInk = desc.measure!.ink!;
  const a1 = await trialOf('A1-A4-ink-equals-bottom-edge', 'box.h = ink.bottom − box.y(소수 그대로) → 내림 글자 아래 끝 = 상자 아래 끝 → 넘침 아님', { box: { ...db, h: dInk.bottom - db.y } }, 'headline', one);
  expect(a1.measure!.ink!.bottom).toBe(a1.judgeBox!.y + a1.judgeBox!.h);
  expect(a1.measure!.overflow.any).toBe(false);
  const a2 = await trialOf('A2-A4-1px-overflow-bottom', 'box.h 를 1px 줄임 → 아래 넘침', { box: { ...db, h: dInk.bottom - db.y - 1 } }, 'headline', one);
  expect([a2.measure!.overflow.bottom, a2.measure!.overflow.right, a2.measure!.lines.length]).toEqual([true, false, 1]);
  // 오른쪽 끝 맞춤 시도 — 왼쪽 정렬은 상자 폭이 글자 진행 폭(advance)보다 좁아지면 줄이 바뀐다(ink 오른쪽 < advance). 결과를 그대로 남긴다
  await trialOf('A1b-right-edge-attempt-wraps', 'box.w = ceil(ink.right − box.x) — advance 폭보다 좁아 줄바꿈이 생길 수 있음(넘침 판정은 그 결과 기준)', { box: { ...hb, w: Math.ceil(hi.right - hb.x) } });
  // A3 — 정렬 칸의 왼쪽 끝: 디자인에 오른쪽 정렬 칸은 없다(align = left | center). 가운데 정렬 칸에 상자보다 긴 한 단어 —
  // Chromium 은 넘치는 줄을 왼쪽 끝에서 시작해 오른쪽으로만 넘친다(왼쪽 넘침 없음). 그 결과를 그대로 남긴다
  const center = okOf(await measure(page, mreq(H_6A, [['headline', 'x'], ['items[0].title', 'Supercalifragilistic'], ['items[1].title', 'B']])));
  const c0 = field(center, 'items[0].title');
  const narrowReq = mreq(H_6A, [['headline', 'x'], ['items[0].title', 'Supercalifragilistic', { box: { ...c0.appliedBox!, x: c0.appliedBox!.x + 40, w: 80 } }], ['items[1].title', 'B']], [], 'm6-A3');
  const narrow = field(okOf(await measure(page, narrowReq)), 'items[0].title');
  expectOverflowConsistent(narrow);
  record('A3-centered-left-edge', '6A 가운데 정렬 제목 · 한 단어가 폭 80 보다 김 → 오른쪽만 넘침(Chromium: 넘치는 줄은 왼쪽 끝 시작)', narrowReq, narrow);
  expect([narrow.measure!.overflow.left, narrow.measure!.overflow.right]).toEqual([narrow.measure!.ink!.left < narrow.judgeBox!.x, true]);
  // A5 — 글자 돌출(첫 글자 J · 기울임 없이도 왼쪽 side bearing)
  const a5 = await trialOf('A5-glyph-protrusion', '첫 글자 J — ink.left 와 box.x 차이를 그대로 남김(왼쪽 돌출이면 left 넘침)', {}, 'headline', [['headline', 'Jojoba jelly'], TEXTS_1B[1]]);
  expect(a5.measure!.overflow.left).toBe(a5.measure!.ink!.left < a5.judgeBox!.x);
  // A6 · N3 — 배율 적용(자동 0.9)
  const a6 = await trialOf('A6-N3-auto-scale-0.9', '자동 배율 0.9 → fontPx = 기준 × 0.9', { style: { ...style, fontScale: 0.9 } });
  expect(a6.measure!.fontPx).toBeCloseTo(h.measure!.fontPx * 0.9, 5);
  expect(a6.appliedStyle!.fontScale).toBe(0.9);
  // A8 — 6자리 배율
  const a8 = await trialOf('A8-scale-6-digits', 'fontScale 0.912345 → appliedStyle 에 그대로 · fontPx = 기준 × 0.912345', { style: { ...style, fontScale: 0.912345 } });
  expect(a8.appliedStyle!.fontScale).toBe(0.912345);
  expect(a8.measure!.fontPx).toBeCloseTo(h.measure!.fontPx * 0.912345, 4);
  // A9 — 경계값: 캔버스 오른쪽 끝에 붙은 상자(970) · 최소 배율 0.9 동시
  await trialOf('A9-canvas-edge-floor', '상자 오른쪽 = 캔버스 970 · fontScale 0.9(AI FLOOR)', { box: { x: 970 - hb.w, y: hb.y, w: hb.w, h: hb.h }, style: { ...style, fontScale: 0.9 } });
  const outside = await measure(page, mreq(H_1B, [['headline', 'x', { box: { x: 971 - hb.w, y: hb.y, w: hb.w, h: hb.h } }]], ['image']));
  expect(outside.ok === false && outside.reason).toBe('invalid-input');
  // N1 — 자동 상자 이동: ink 가 같은 만큼 옮겨진다
  const n1 = await trialOf('N1-auto-box-move', '상자 x +20 · y +10 → ink 도 같은 만큼', { box: { ...hb, x: hb.x + 20, y: hb.y + 10 } });
  expect(n1.measure!.ink!.left - hi.left).toBeCloseTo(20, 3);
  expect(n1.measure!.ink!.top - hi.top).toBeCloseTo(10, 3);
  // N2 — 자동 상자 폭: 폭을 절반으로 → 줄 수 증가
  const n2 = await trialOf('N2-auto-box-width', '폭 절반 → 줄 수 증가(넘침 판정은 같은 상자 기준)', { box: { ...hb, w: Math.round(hb.w / 2) } });
  expect(n2.measure!.lines.length).toBeGreaterThan(h.measure!.lines.length);
  // N4 — 줄바꿈 정리: 명시 개행이 있는 저장 문구 → 렌더 문구(AI 와 같은 규칙)
  const saved = 'Soothing\nmineral care';
  const nl = await trialOf('N4-explicit-break', '저장 문구에 명시 개행 — 줄 2개', {}, 'headline', [['headline', saved], TEXTS_1B[1]]);
  const collapsed = await trialOf('N4-line-break-collapsed', `renderText = aplusRenderText(저장 문구) = ${JSON.stringify(aplusRenderText(saved, true))}`, { renderText: aplusRenderText(saved, true) }, 'headline', [['headline', saved], TEXTS_1B[1]]);
  expect(nl.measure!.lines.length).toBeGreaterThan(collapsed.measure!.lines.length);
  expect(collapsed.renderedText).toBe('Soothing mineral care');

  // 6A 항목 — 기본 · 항목 제목 자동 배율 · 폭 축소
  const base6AReq = mreq(H_6A, TEXTS_6A, [], 'm6-6A-base');
  const base6A = okOf(await measure(page, base6AReq));
  record('base-6A', '6A 기본 배치', base6AReq, base6A);
  for (const t of base6A.texts) expectOverflowConsistent(t);
  const it = field(base6A, 'items[1].title');
  const req6 = mreq(H_6A, TEXTS_6A.map(([p, t]) => (p === 'items[1].title' ? [p, t, { box: { ...it.appliedBox!, w: Math.round(it.appliedBox!.w * 0.6) }, style: { ...it.appliedStyle!, fontScale: 0.95 } }] : [p, t])) as T[], [], 'm6-6A-item');
  const r6 = okOf(await measure(page, req6));
  const t6 = field(r6, 'items[1].title');
  expectOverflowConsistent(t6);
  record('6A-item-auto-box-width-scale', '6A items[1].title — 자동 상자 폭 60% + 배율 0.95 · 다른 칸은 기본', req6, t6);
  expect(t6.appliedStyle!.fontScale).toBe(0.95);
});

test('M6 FE 실측 — 내부 렌더: 셀러 값이 자동 값을 대체한 최종값(layoutAdjust) · 1f14e6e 글자 크기 응답', async ({ page }) => {
  await open(page);
  const realImage = (n: 501 | 502) => {
    const path = `/mock/n5/sections/${n}-original.png`;
    const bytes = readFileSync(`public${path}`);
    return { url: path, sha256: sha256(bytes), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  };
  const rreq = (layoutAdjust: AplusInternalRenderRequest['texts'][number]['layoutAdjust']): AplusInternalRenderRequest => ({
    moduleId: 9001,
    ...VERSIONS,
    ...H_1B,
    texts: [
      { textSlotId: 1, field: 'headline', itemIndex: null, text: TEXTS_1B[0][1], layoutAdjust },
      { textSlotId: 2, field: 'body', itemIndex: null, text: TEXTS_1B[1][1], layoutAdjust: null },
    ],
    images: [{ imageSlotId: 10, field: 'image', itemIndex: null, ...realImage(501), appliedFit: 'cover', cutout: 'none' }],
  });
  const font = async (name: string, note: string, adj: AplusInternalRenderRequest['texts'][number]['layoutAdjust']) => {
    const req = rreq(adj);
    const res = await render(page, req);
    expect(res.ok, JSON.stringify(res)).toBe(true);
    if (!res.ok) throw new Error(res.detail);
    const t = res.texts.find((x) => x.fieldPath === 'headline')!;
    record(name, note, req, { texts: res.texts }, 'render');
    return t as unknown as { baseFontSizePx: number; appliedFontSizePx: number; appliedBox: { x: number; y: number; w: number; h: number } };
  };
  const base = await font('A10-1f14e6e-base', '조정 없음 — baseFontSizePx = appliedFontSizePx', null);
  expect(base.appliedFontSizePx).toBe(base.baseFontSizePx);
  // N5 — 자동 0.9 · 셀러 1.1 → BE 가 합친 최종값 1.1 을 layoutAdjust 로 보낸다(곱하지 않음)
  const seller = await font('N5-seller-replaces-auto', '자동 0.9 · 셀러 1.1 → 최종 layoutAdjust.fontScale 1.1 → applied = base × 1.1(0.99 아님)', { box: null, fontScale: 1.1 });
  expect(seller.appliedFontSizePx).toBeCloseTo(base.baseFontSizePx * 1.1, 4);
  // N6 — 셀러 상자 + 자동 배율 → 최종값 {box: 셀러, fontScale: 자동 0.9}
  const sellerBox = { x: base.appliedBox.x + 10, y: base.appliedBox.y, w: base.appliedBox.w - 20, h: base.appliedBox.h };
  const mixed = await font('N6-seller-box-auto-scale', '셀러 상자 + 자동 배율 0.9 → 최종 {box: 셀러, fontScale: 0.9}', { box: sellerBox, fontScale: 0.9 });
  expect(mixed.appliedBox).toEqual(sellerBox);
  expect(mixed.appliedFontSizePx).toBeCloseTo(base.baseFontSizePx * 0.9, 4);
});

test('렌더 PNG — 고정 요청(측정 호출 전후 같은 결과)', async ({ page }) => {
  await open(page);
  const bytes = readFileSync('public/mock/n5/sections/501-original.png');
  const img = { url: '/mock/n5/sections/501-original.png', sha256: sha256(bytes), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  const reqs: [string, AplusInternalRenderRequest][] = [
    ['1B', { moduleId: 1, ...VERSIONS, ...H_1B, texts: TEXTS_1B.map(([f, t], i) => ({ textSlotId: i + 1, field: f, itemIndex: null, text: t, layoutAdjust: null })), images: [{ imageSlotId: 9, field: 'image', itemIndex: null, ...img, appliedFit: 'cover', cutout: 'none' }] }],
    [
      '6A',
      {
        moduleId: 2,
        ...VERSIONS,
        ...H_6A,
        texts: TEXTS_6A.map(([p, t], i) => {
          const m = /^items\[(\d)\]\.(\w+)$/.exec(p);
          return { textSlotId: i + 1, field: m ? m[2] : p, itemIndex: m ? Number(m[1]) : null, text: t, layoutAdjust: null };
        }),
        images: [],
      },
    ],
  ];
  for (const [name, req] of reqs) {
    const first = await render(page, req);
    expect(first.ok, JSON.stringify(first)).toBe(true);
    const a = await page.locator('[data-render-module]').screenshot();
    await measure(page, mreq(name === '1B' ? H_1B : H_6A, name === '1B' ? TEXTS_1B : TEXTS_6A, name === '1B' ? ['image'] : []));
    const again = await render(page, req);
    expect(again.ok).toBe(true);
    const b = await page.locator('[data-render-module]').screenshot();
    expect(sha256(b), `${name}: 측정 호출 뒤 렌더 PNG 가 달라짐`).toBe(sha256(a));
    if (PNG_OUT) {
      mkdirSync(PNG_OUT, { recursive: true });
      writeFileSync(join(PNG_OUT, `${name}.png`), a);
    }
  }
});
