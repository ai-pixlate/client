/**
 * A+ 렌더러 1차 순수 검증 — lib/aplus(spec · plan-adapter · layout · diagnostics).
 * 고정 규격 사본과 AI 7칸 구성 fixture(GS-01~03)를 그대로 읽는다.
 *
 * 실행: npm run verify:aplus
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { aplusCharCounts, aplusCharDiagnostics, aplusImageDiagnostics, aplusVisualDiagnostics } from '../lib/aplus/diagnostics.ts';
import { APLUS_CANVAS, NO_APLUS_IMAGES, aplusTextElements, buildAplusModule, fitAplusRect, resolveAplusImageFit } from '../lib/aplus/layout.ts';
import { adaptAplusPlan, checkAplusModuleAgainstSpec } from '../lib/aplus/plan-adapter.ts';
import {
  aplusBadgeObstacles,
  aplusDirtyKeys,
  aplusRequiredEmptyFields,
  aplusReviewKey,
  isAplusRequiredTextField,
  applyAplusLayoutAdjusts,
  applyAplusTextEdits,
  buildAplusReviewModel,
  canStepAplusSlotFont,
  moveAplusSlot,
  parseAplusReviewKey,
  placeAplusBadge,
  resizeAplusSlot,
  startAplusLayoutAdjust,
  stepAplusSlotFont,
} from '../lib/aplus/review.ts';
import { aplusEvidenceHref, parseAplusDevAnnotations } from '../lib/aplus/review-annotations.ts';
import { APLUS_SPEC_VERSION, countAplusChars, getAplusTemplate, resolveAplusCharLimits } from '../lib/aplus/spec.ts';
import { resolveAplusDesignText } from '../lib/aplus/design.ts';
import { APLUS_DESIGN, APLUS_DESIGN_SOURCE, APLUS_DESIGN_VERSION, APLUS_RENDERER_VERSION, findAplusDesignFile } from '../lib/aplus/design-source.ts';
import { APLUS_DESIGN_FILES } from '../lib/aplus/design/design-files.generated.ts';
import { aplusBaseFontSizes, aplusBundleId, aplusLayoutAdjustUnsupported, aplusSpecIssueField, applyAplusSellerLayouts, collectAplusImageResults, collectAplusInternalRenderResult, collectAplusTextMeasures, parseAplusFontSizePx, prepareAplusInternalRender } from '../lib/aplus/internal-render.ts';
import { aplusCheckBlocksConfirm, aplusCheckCurrent, aplusCheckPolling, aplusRenderPolling, checkAplusRenderCompatibility, parseAplusPublicResult, readAplusJobVersions, aplusPublicRenderInput } from '../lib/aplus/public-response.ts';
import { aplusPublicReviewKey, aplusReviewKeyOf, buildAplusPublicReviewModel, parseAplusApiMock } from '../lib/aplus/public-review.ts';
import { APLUS_PLACEHOLDER, APLUS_PROVISIONAL_LINE_HEIGHT, APLUS_PROVISIONAL_THEME, APLUS_PROVISIONAL_WEIGHT } from '../lib/aplus/provisional-style.ts';

let pass = 0;
let fail = 0;
function check(name, condition, detail = '') {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${name}  ${detail}`);
  }
}

const read = (p) => readFileSync(new URL(p, import.meta.url));
const sha = (p) => createHash('sha256').update(read(p)).digest('hex');
const SPEC_PATH = '../lib/aplus/spec/aplus-spec-2026-11-24.3.json';
const spec = JSON.parse(read(SPEC_PATH).toString('utf8'));
const fixtures = ['01', '02', '03'].map((n) => ({ id: `GS-${n}`, path: `../lib/aplus/fixtures/gs-${n}-aplus-plan.json` }));
const plans = Object.fromEntries(fixtures.map((f) => [f.id, adaptAplusPlan(JSON.parse(read(f.path).toString('utf8')), spec)]));
const mod = (id, slot) => plans[id].slots.find((s) => s.slot === slot).module;
const build = (m, resolve) => {
  const r = buildAplusModule(spec, m, resolve);
  if (r.status !== 'ok') throw new Error(`${m.template} build ${r.status}: ${r.reason}`);
  return r.model;
};
const el = (model, id) => model.elements.find((e) => e.id === id);
const box = (model, id) => {
  const b = el(model, id)?.box;
  return b ? [b.x, b.y, b.w, b.h].map((v) => Math.round(v * 100) / 100).join(',') : 'none';
};
const clone = (v) => JSON.parse(JSON.stringify(v));

console.log('\n[0] 고정 규격 사본');
check('규격 해시가 기록값과 같다', sha(SPEC_PATH) === '7bc20776c082eceb0cb2bbfa8d779ab9f1412ab2cff7cd0dca549bbf97c84014');
check('규격 버전 aplus-spec@2026-11-24.3', spec.version === APLUS_SPEC_VERSION);
check('규격 캔버스 970×300', spec.canvas.width === 970 && spec.canvas.height === 300 && APLUS_CANVAS.width === 970 && APLUS_CANVAS.height === 300);

console.log('\n[1] adapter — 구성 자리 · 빈 자리 · 규격 오류');
const all = Object.values(plans).flatMap((p) => p.slots);
check('세 fixture 모두 문서 문제 없음', Object.values(plans).every((p) => p.issues.length === 0), JSON.stringify(Object.values(plans).map((p) => p.issues)));
check('모듈 17개 · 빈 자리 4개 · 규격 오류 0개', all.filter((s) => s.state === 'module').length === 17 && all.filter((s) => s.state === 'empty').length === 4 && all.filter((s) => s.state === 'spec_error').length === 0, all.map((s) => `${s.slot}:${s.state}:${s.issues}`).join(' | '));
check('템플릿 11종', new Set(all.filter((s) => s.module).map((s) => s.template)).size === 11);
check('빈 자리는 module 없이 남는다(가짜 모듈 없음)', all.filter((s) => s.state === 'empty').every((s) => s.module === null && s.template === null));
check('구성 자리 순서 1~7 유지', Object.values(plans).every((p) => p.slots.map((s) => s.slot).join() === '1,2,3,4,5,6,7'));
check('origin_block_keys 보존', mod('GS-01', 2).headline.originBlockKeys[0] === 'sec_1_06/blk_008');
check('cutout 은 요청값으로만 읽는다', mod('GS-03', 2).image.cutoutRequested === true && mod('GS-03', 2).image.fit === 'contain');

const base = JSON.parse(read(fixtures[2].path).toString('utf8'));
const variant = (fn) => {
  const raw = clone(base);
  fn(raw);
  return adaptAplusPlan(raw, spec).slots;
};
check('template 있고 module 없음 → 규격 오류(빈 자리 아님)', variant((r) => { r.slots[4].template = '5A'; })[4].state === 'spec_error');
check('AI errors 가 있으면 규격 오류', variant((r) => { r.slots[1].errors = ['headline 누락']; })[1].state === 'spec_error');
check('허용되지 않은 layout → 규격 오류', variant((r) => { r.slots[1].module.layout = 'zigzag'; })[1].issues.some((i) => i.startsWith('layout zigzag')));
check('허용되지 않은 mode → 규격 오류', variant((r) => { r.slots[5].module.mode = 'before_after'; })[5].state === 'spec_error');
check('4B 전후 모드 항목 3개 → 규격 오류', variant((r) => { r.slots[3].module.items.push(clone(r.slots[3].module.items[0])); })[3].issues.some((i) => i.startsWith('items: 3개')));
check('다른 구성 자리의 템플릿 → 규격 오류', checkAplusModuleAgainstSpec(spec, 3, mod('GS-03', 2)).some((i) => i.includes('구성 자리 3')));
check('필수 이미지 비어 있음 → 규격 오류', variant((r) => { r.slots[1].module.image = null; })[1].issues.includes('image: 필수 칸 비어 있음'));
check('spec_version 이 다르면 문서 문제로 알린다', adaptAplusPlan({ ...clone(base), checked: { spec_version: 'aplus-spec@old' } }, spec).issues.some((i) => i.includes('aplus-spec@old')));

console.log('\n[2] 970×300 좌표계 — 구현한 모든 fixture 모듈');
const implemented = all.filter((s) => s.module && buildAplusModule(spec, s.module).status === 'ok');
check('fixture 의 유효 모듈 17개 모두 렌더(2차 확장)', implemented.length === 17, implemented.map((s) => s.template).join());
for (const s of implemented) {
  const model = build(s.module);
  const inside = model.elements.every((e) => e.box.x >= 0 - 1e-9 && e.box.y >= 0 && e.box.x + e.box.w <= 970 + 1e-9 && e.box.y + e.box.h <= 300 + 1e-9);
  check(`${s.template}(slot ${s.slot}, mirror ${s.module.mirror}) 요소 상자가 모두 970×300 안`, inside && model.canvas.width === 970 && model.canvas.height === 300);
}

console.log('\n[3] mirror — 배치 반전(이미지 자체는 뒤집지 않음)');
const m2A = mod('GS-01', 2);
const mirrored = build(m2A);
const plain = build({ ...m2A, mirror: false });
check('mirror=false: 사진 구역 오른쪽(582) · 사진 626 · 제목 48', box(plain, 'zone') === '582,0,388,300' && box(plain, 'image:image') === '626,0,300,300' && box(plain, 'text:headline').startsWith('48,28,'));
check('mirror=true: 사진 구역 왼쪽(0) · 사진 44(=970−626−300)', box(mirrored, 'zone') === '0,0,388,300' && box(mirrored, 'image:image') === '44,0,300,300');
check('mirror=true: 글 묶음은 사진 구역 너비(388)만큼 통째로 이동', box(mirrored, 'text:headline') === '436,28,500,40' && el(mirrored, 'check:0').box.x === el(plain, 'check:0').box.x + 388);
check('mirror=true: 체크 원은 여전히 글 왼쪽(묶음 안 순서 유지)', el(mirrored, 'check:0').box.x < el(mirrored, 'text:items[0].title').box.x);
check('mirror 여부와 관계없이 items 순서(위→아래) 유지', [mirrored, plain].every((mm) => el(mm, 'text:items[0].title').box.y < el(mm, 'text:items[1].title').box.y && el(mm, 'text:items[0].title').text === '#Low-Irritation Gentle Sunscreen'));
check('이미지 요소에 반전 정보가 없다(배치만 바뀜)', JSON.stringify(el(mirrored, 'image:image').image) === JSON.stringify(el(plain, 'image:image').image));
const m4B = mod('GS-03', 4);
const ba = build(m4B);
const baMirror = build({ ...m4B, mirror: true });
check('사진 구역 없는 템플릿(4B) mirror: 전/후 순서는 그대로(왼쪽 전)', el(baMirror, 'image:items[0].image').box.x < el(baMirror, 'image:items[1].image').box.x && box(baMirror, 'image:items[0].image') === box(ba, 'image:items[0].image'));

console.log('\n[4] 2A 반복 2·3·4개');
for (const [id, n, rowH, limit] of [['GS-03', 2, 80, 45], ['GS-01', 3, 160 / 3, 45], ['GS-02', 4, 40, 40]]) {
  const m = mod(id, 2);
  const model = build(m);
  const titles = model.elements.filter((e) => e.kind === 'text' && e.field.startsWith('items['));
  const checks = model.elements.filter((e) => e.kind === 'check');
  check(`${id} 2A 항목 ${n}개 → 글 ${n}칸 · 체크 원 ${n}개`, titles.length === n && checks.length === n);
  check(`${id} 2A 칸 높이 = 160 ÷ ${n}`, titles.every((t) => Math.abs(t.box.h - rowH) < 1e-9), titles.map((t) => t.box.h).join());
  check(`${id} 2A 칸들이 불릿 구역(y 114~274) 안에 연속 배치`, Math.abs(titles[0].box.y - 114) < 1e-9 && Math.abs(titles[n - 1].box.y + titles[n - 1].box.h - 274) < 1e-9);
  const counts = aplusCharCounts(spec, m, model);
  check(`${id} 2A items.title 권장 한도 = ${limit}(항목 ${n}개 조건)`, counts.filter((c) => c.field.startsWith('items[')).every((c) => c.templateLimit === limit));
}
const longHead = aplusCharDiagnostics(aplusCharCounts(spec, mod('GS-03', 2), build(mod('GS-03', 2))));
check('2A 제목 99자 > 권장 28 — 권장 초과만(가이드 상한 160 이내라 over_guide_limit 없음)', longHead.some((d) => d.code === 'over_template_limit' && d.field === 'headline') && !longHead.some((d) => d.code === 'over_guide_limit'), JSON.stringify(longHead));
const overGuide = aplusCharDiagnostics([{ field: 'headline', chars: 161, templateLimit: 28, guideLimit: 160 }]);
check('가이드 상한(160)을 넘으면 권장 초과와 따로 over_guide_limit', overGuide.map((d) => d.code).join() === 'over_template_limit,over_guide_limit');
check('2A 글은 자르지 않는다(원문 그대로)', el(build(mod('GS-03', 2)), 'text:headline').text === mod('GS-03', 2).headline.text);

console.log('\n[5] 6B prose');
const m6B = mod('GS-02', 6);
const prose = build(m6B);
check('줄글 상자 = 48,104 ~ 552,280', box(prose, 'text:body') === '48,104,504,176');
check('번호 원·단계 칸 없음', !prose.elements.some((e) => e.kind === 'number' || (e.kind === 'text' && e.field.startsWith('items['))));
check('사진 구역·사진은 규격 자리(mirror false)', box(prose, 'zone') === '582,0,388,300' && box(prose, 'image:image') === '626,0,300,300');
const proseLimit = aplusCharCounts(spec, m6B, prose).find((c) => c.field === 'body');
check('줄글 본문 권장 250자(layout prose 조건) · 가이드 상한 있음', proseLimit.templateLimit === 250 && typeof proseLimit.guideLimit === 'number', JSON.stringify(proseLimit));

console.log('\n[6] 4B before_after');
check('전후 이미지 2칸 400×172 — 왼쪽 60 · 오른쪽 510', box(ba, 'image:items[0].image') === '60,96,400,172' && box(ba, 'image:items[1].image') === '510,96,400,172');
check('라벨은 각 이미지 왼쪽 아래 알약(대문자)', el(ba, 'text:items[0].title').style.tone === 'pill' && el(ba, 'text:items[0].title').style.uppercase && box(ba, 'text:items[0].title') === '72,228,376,28');
check('모듈 제목 가운데(135,24,700,40)', box(ba, 'text:headline') === '135,24,700,40' && el(ba, 'text:headline').style.align === 'center');
const baCounts = aplusCharCounts(spec, m4B, ba);
check('전후 라벨 권장 12자(mode 조건) · 제목 38자', baCounts.find((c) => c.field === 'items[0].title').templateLimit === 12 && baCounts.find((c) => c.field === 'headline').templateLimit === 38);
check('전후 이미지는 AI fit(contain) 그대로', el(ba, 'image:items[0].image').objectFit === 'contain');
check('4B 기본(layout default · mode 없음)도 렌더(2차)', buildAplusModule(spec, { ...m4B, mode: null }).status === 'ok');

console.log('\n[7] 6A timeline');
const m6A = mod('GS-03', 6);
const tl = build(m6A);
check('번호 점 3개 · 타임라인 선 1개', tl.elements.filter((e) => e.kind === 'number').length === 3 && tl.elements.filter((e) => e.kind === 'line').length === 1);
check('번호 1·2·3 이 왼쪽→오른쪽 순서', tl.elements.filter((e) => e.kind === 'number').every((e, i, arr) => e.n === i + 1 && (i === 0 || e.box.x > arr[i - 1].box.x)));
check('단계 사진은 그리지 않고(참고 렌더러 기준) 누락을 숨기지 않는다', !tl.elements.some((e) => e.kind === 'image') && tl.omitted.length === 3);
check('그리지 않은 사진은 field_not_drawn 으로 보인다', aplusImageDiagnostics(tl, NO_APLUS_IMAGES).filter((d) => d.code === 'field_not_drawn').length === 3);
check('단계 칸 = Add Image 1~3 구역(90~880) ÷ 3', Math.abs(el(tl, 'text:items[0].title').box.x - 96) < 1e-9 && Math.abs(el(tl, 'text:items[0].title').box.w - (790 / 3 - 12)) < 1e-9);
check('6A 기본(layout default)도 렌더(2차)', buildAplusModule(spec, { ...m6A, layout: 'default' }).status === 'ok');

console.log('\n[8] 빈 모듈 · 미구현 템플릿');
check('빈 구성 자리는 그릴 모듈이 없다', all.filter((s) => s.state === 'empty').every((s) => s.module === null));
check('4A·7A vcenter 는 미구현(측정 의존 공식)', buildAplusModule(spec, { ...mod('GS-01', 4), layout: 'vcenter' }).status === 'not_implemented' && buildAplusModule(spec, { ...mod('GS-01', 7), layout: 'vcenter' }).status === 'not_implemented');
check('규격에 없는 템플릿은 spec_missing', buildAplusModule(spec, { ...m2A, template: '9Z' }).status === 'spec_missing');

console.log('\n[9] 이미지 리소스 누락 · 누끼');
const imgDiag = aplusImageDiagnostics(build(mod('GS-03', 2)), NO_APLUS_IMAGES);
check('리소스 없음 → image_resource_missing', imgDiag.some((d) => d.code === 'image_resource_missing' && d.field === 'image'));
check('누끼 요청만 있음 → cutout_requested_no_result(성공 추정 안 함)', imgDiag.some((d) => d.code === 'cutout_requested_no_result' && d.field === 'image'));
const coverImg = mod('GS-01', 2).image;
check('일반 크롭은 AI fit 유지(cover)', resolveAplusImageFit(coverImg, { kind: 'resolved', url: 'x', cutout: 'none' }) === 'cover');
check('누끼 요청 + 결과 없음은 AI fit 유지', resolveAplusImageFit({ ...coverImg, cutoutRequested: true }, { kind: 'missing' }) === 'cover');
check('누끼 성공 PNG 는 contain', resolveAplusImageFit(coverImg, { kind: 'resolved', url: 'x', cutout: 'succeeded' }) === 'contain');
const okResolver = () => ({ kind: 'resolved', url: '/x.png', cutout: 'succeeded' });
const withCut = aplusImageDiagnostics(build(mod('GS-03', 2), okResolver), okResolver);
check('누끼 성공 리소스가 있으면 누락·요청 진단 없음', withCut.length === 0 && el(build(mod('GS-03', 2), okResolver), 'image:image').objectFit === 'contain');
check('contain: 1000×500 을 400×200 칸에 → 400×200', JSON.stringify(fitAplusRect({ x: 0, y: 0, w: 400, h: 200 }, 1000, 500, 'contain')) === JSON.stringify({ x: 0, y: 0, w: 400, h: 200 }));
const cov = fitAplusRect({ x: 0, y: 0, w: 300, h: 300 }, 1000, 1573, 'cover');
check('cover: 칸을 꽉 채우고 가운데 기준으로 넘침', cov.w === 300 && cov.h > 300 && Math.abs(cov.y + cov.h / 2 - 150) < 1e-9);

console.log('\n[10] 시각 진단 구분(측정값 입력)');
const vm = build(mod('GS-01', 2));
const hb = el(vm, 'text:headline').box;
const measured = Object.fromEntries(vm.elements.filter((e) => e.kind === 'text').map((e) => [e.id, { x: e.box.x, y: e.box.y + 1, w: Math.min(100, e.box.w), h: 10 }]));
check('측정값이 칸 안이면 진단 없음', aplusVisualDiagnostics(vm, measured).length === 0, JSON.stringify(aplusVisualDiagnostics(vm, measured)));
const two = { ...measured, 'text:headline': { x: hb.x, y: hb.y, w: 400, h: 100 } };
const twoDiag = aplusVisualDiagnostics(vm, two);
check('제목이 2줄로 칸 아래를 넘으면 text_overflow(bottom)', twoDiag.some((d) => d.code === 'text_overflow' && d.field === 'headline' && d.message.includes('bottom')));
check('넘친 제목이 본문·불릿과 겹치면 box_overlap', twoDiag.some((d) => d.code === 'box_overlap' && d.field === 'headline'));
check('모듈 안에서 넘친 것은 module_boundary 아님', !twoDiag.some((d) => d.code === 'module_boundary'));
const out = aplusVisualDiagnostics(vm, { ...measured, 'text:items[2].title': { x: 488, y: 260, w: 100, h: 60 } });
check('970×300 밖으로 나가면 module_boundary', out.some((d) => d.code === 'module_boundary' && d.field === 'items[2].title'));
check('못 잰 글은 not_measured(진단을 지어내지 않음)', aplusVisualDiagnostics(vm, { ...measured, 'text:body': null }).every((d) => d.code !== 'text_overflow') && aplusVisualDiagnostics(vm, { ...measured, 'text:headline': null }).some((d) => d.code === 'not_measured'));
check('4B 전후 라벨은 사진 위에 얹는 디자인이라 사진과의 겹침을 보지 않음', aplusVisualDiagnostics(ba, Object.fromEntries(ba.elements.filter((e) => e.kind === 'text').map((e) => [e.id, { ...e.box, w: 50 }]))).length === 0);

console.log('\n[11] 글자 수 · 한도 규칙');
check('글자 수는 공백 포함 코드 포인트(AI count_chars 와 같음)', countAplusChars('a b') === 3 && countAplusChars('👍👍') === 2);
const t6B = getAplusTemplate(spec, '6B');
check('조건이 가장 많이 맞는 한도 행을 고른다(6B items.body 항목 2개 150)', resolveAplusCharLimits(spec, t6B, 'items.body', { items: 2, layout: 'default', mode: null }).template === 150);
check('자료에 없는 조합은 null(미정) — 0 으로 만들지 않음', resolveAplusCharLimits(spec, t6B, 'body', { items: 0, layout: 'default', mode: null }).template === null);


// ──────────────────────────────── 2차 확장 ────────────────────────────────
const devRaw = Object.fromEntries(['1', '2', '3', '4'].map((n) => [`DEV-${n}`, JSON.parse(read(`../lib/aplus/fixtures/dev/dev-${n}.json`).toString('utf8'))]));
const devPlans = Object.fromEntries(Object.entries(devRaw).map(([k, v]) => [k, adaptAplusPlan(v, spec)]));
const dmod = (id, slot) => devPlans[id].slots.find((s) => s.slot === slot).module;
const texts = (model) => aplusTextElements(model);
const tx = (model, field) => texts(model).find((t) => t.field === field);
const kinds = (model, kind) => model.elements.filter((e) => e.kind === kind);

console.log('\n[12] 텍스트 누락 없는 렌더 — 실제 GS 모듈 17개');
for (const s of all.filter((x) => x.module)) {
  const m = s.module;
  const want = [m.label, m.headline, m.subheadline, m.body, ...m.items.flatMap((it) => [it.title, it.body])].filter(Boolean).map((t) => t.text);
  const got = texts(build(m)).map((t) => t.text);
  check(`${s.template}(slot ${s.slot}) 데이터 문구 ${want.length}개가 모두 그려짐`, want.every((w) => got.includes(w)), want.filter((w) => !got.includes(w)).join(' | '));
}

console.log('\n[13] 1A · 3A — 쌓는 글 칸(flow)');
const s1 = build(mod('GS-01', 1));
const flow = s1.elements.find((e) => e.kind === 'flow');
check('1A flow 자리 = 56,60,380,188(라벨 위 ~ 본문 아래 끝)', box(s1, 'flow') === '56,60,380,188');
check('1A 칸 순서 label → headline → subheadline → body, 간격은 규격 좌표(10·12·12)', flow.slots.map((x) => x.key).join() === 'label,headline,subheadline,body' && flow.slots.map((x) => x.marginTop).join() === '0,10,12,12');
check('1A 브랜드명 없음 → 라벨 비움(임의 브랜드명 없음)', flow.slots[0].text === null && s1.notes.some((n) => n.includes('#94')));
check('1A 빈 칸도 자리는 남김(라벨 높이 16)', flow.slots[0].height === 16);
const s3 = build(mod('GS-02', 3));
check('3A 라벨은 데이터 값(KEY INGREDIENT)', tx(s3, 'label').text === 'KEY INGREDIENT' && !tx(s3, 'label').fromSpec);
const s3NoLabel = build({ ...mod('GS-02', 3), label: null });
check('3A 라벨이 없으면 규격 default_label(fixed) — 규격 값임을 표시', tx(s3NoLabel, 'label').text === 'KEY INGREDIENT' && tx(s3NoLabel, 'label').fromSpec);
check('3A 한도는 1A 와 다름(제목 20 vs 40)', aplusCharCounts(spec, mod('GS-02', 3), s3).find((c) => c.field === 'headline').templateLimit === 20 && aplusCharCounts(spec, mod('GS-01', 1), s1).find((c) => c.field === 'headline').templateLimit === 40);
check('1A vcenter · center 렌더(flow 세로 가운데 · 가운데 정렬)', build({ ...mod('GS-01', 1), layout: 'vcenter' }).elements.find((e) => e.kind === 'flow').vcenter && tx(build({ ...mod('GS-01', 1), layout: 'center' }), 'headline').style.align === 'center');
check('1A mirror: 사진 구역 0 · flow 는 485 만큼 이동', box(build({ ...mod('GS-01', 1), mirror: true }), 'zone') === '0,0,485,300' && box(build({ ...mod('GS-01', 1), mirror: true }), 'flow').startsWith('541,60,'));

console.log('\n[14] 1B — 통짜 사진, mirror 는 글 상자만');
const b1 = build(mod('GS-03', 1));
const b1m = build({ ...mod('GS-03', 1), mirror: true });
check('사진 970×300 전체', box(b1, 'image:image') === '0,0,970,300' && box(b1m, 'image:image') === '0,0,970,300');
check('mirror=true: 제목 상자 80 → 518(=970−80−372)', box(b1, 'text:headline') === '80,92,372,44' && box(b1m, 'text:headline') === '518,92,372,44');
check('1B 글은 사진 위 overlay(사진 겹침 진단 제외)', tx(b1, 'headline').overlay && aplusVisualDiagnostics(b1, { 'text:headline': { x: 80, y: 92, w: 300, h: 40 } }).every((d) => d.code !== 'element_overlap'));

console.log('\n[15] 3B · 4A · 5B · 7A');
const b3 = build(mod('GS-01', 3));
check('3B 항목 3개 순서 유지 · 칸 너비 520÷3', ['Zinc Oxide', 'Zinc Gluconate', 'Zinc Lactate'].every((t, i) => tx(b3, `items[${i}].title`).text === t) && Math.abs(tx(b3, 'items[1].title').box.x - (40 + 520 / 3 + 6)) < 1e-9);
check('3B 항목 이미지 없음 → 아이콘 자리 비움(가짜 아이콘 없음)', !b3.elements.some((e) => e.kind === 'image' && e.field.startsWith('items[')));
check('3B mirror: 항목 칸이 388 만큼 이동', Math.abs(tx(build({ ...mod('GS-01', 3), mirror: true }), 'items[0].title').box.x - tx(b3, 'items[0].title').box.x - 388) < 1e-9);
const a4 = build(mod('GS-01', 4));
check('4A mark 없음 → 인증 마크 그리지 않음', !a4.elements.some((e) => e.field === 'mark'));
const a4mark = build({ ...mod('GS-01', 4), mirror: false, mark: { sectionKey: 'x', bbox: { x: 0, y: 0, w: 100, h: 100 }, fit: 'contain', cutoutRequested: false } });
check('4A mark 있으면 원형 96 at 56,48', box(a4mark, 'image:mark') === '56,48,96,96' && el(a4mark, 'image:mark').shape === 'circle');
check('4A center: 글만 가운데, 상자 그대로', tx(build({ ...mod('GS-01', 4), layout: 'center' }), 'headline').style.align === 'center' && box(build({ ...mod('GS-01', 4), layout: 'center' }), 'text:headline') === box(a4, 'text:headline'));
const b5 = build(mod('GS-01', 5));
check('5B 항목 3개 이미지 140×140 · AI fit(contain) · 누끼 요청은 성공 아님', kinds(b5, 'image').length === 3 && kinds(b5, 'image').every((e) => e.box.w === 140 && e.objectFit === 'contain') && aplusImageDiagnostics(b5, NO_APLUS_IMAGES).filter((d) => d.code === 'cutout_requested_no_result').length === 3);
check('5B default 는 카드 없음 · cards 는 칸마다 카드', kinds(b5, 'card').length === 0 && kinds(build({ ...mod('GS-01', 5), layout: 'cards' }), 'card').length === 3);
const a7 = build(mod('GS-02', 7));
check('7A mirror(GS-02): 사진 구역 0 · 글 56+485', box(a7, 'zone') === '0,0,485,300' && box(a7, 'text:headline') === '541,70,380,44');
check('7A 긴 본문은 자르지 않음(원문 그대로) · 권장 330', tx(a7, 'body').text === mod('GS-02', 7).body.text && aplusCharCounts(spec, mod('GS-02', 7), a7).find((c) => c.field === 'body').templateLimit === 330);

console.log('\n[16] 개발용 fixture — 2B · 5A · 7B');
check('개발용 fixture 는 AI 출력이 아님을 표시(_dev_fixture · llm_called false)', Object.values(devRaw).every((r) => typeof r._dev_fixture === 'string' && r.checked.llm_called === false));
check('개발용 fixture 4개 모두 문서 문제 없음 · 규격 오류 0', Object.values(devPlans).every((p) => p.issues.length === 0 && p.slots.every((x) => x.state !== 'spec_error')), JSON.stringify(Object.values(devPlans).flatMap((p) => p.slots.flatMap((x) => x.issues))));
const devModules = Object.values(devPlans).flatMap((p) => p.slots.filter((x) => x.module).map((x) => x.module));
check(`개발용 모듈 ${devModules.length}개 모두 렌더 · 요소 상자 970×300 안`, devModules.every((m) => build(m).elements.every((e) => e.box.x >= -1e-9 && e.box.y >= -1e-9 && e.box.x + e.box.w <= 970 + 1e-9 && e.box.y + e.box.h <= 300 + 1e-9)));
const d2b = build(dmod('DEV-1', 2));
check('2B default 항목 3 · 이미지 있는 2개만 원형 아이콘', kinds(d2b, 'image').filter((e) => e.field.startsWith('items[')).length === 2 && kinds(d2b, 'image').filter((e) => e.field.startsWith('items[')).every((e) => e.shape === 'circle'));
const d2bz = build(dmod('DEV-2', 2));
check('2B zigzag: 2·4번째 줄만 48 들여씀(mirror 에서도)', [0, 1, 2, 3].map((i) => Math.round(tx(d2bz, `items[${i}].title`).box.x)).join() === '498,546,498,546');
check('2B zigzag mirror: 사진 구역 왼쪽', box(d2bz, 'zone') === '0,0,388,300');
const d5 = build(dmod('DEV-1', 5));
check('5A 5개: 지름 96 한 줄 · 데이터 색 그대로', kinds(d5, 'swatch').length === 5 && kinds(d5, 'swatch').every((e) => e.box.w === 96 && e.box.y === 124) && kinds(d5, 'swatch')[0].color === '#F3E5D0');
const d5c = build(dmod('DEV-2', 5));
const sw = kinds(d5c, 'swatch');
check('5A 9개: 지름 64 두 줄(5 + 4), 둘째 줄 가운데', sw.length === 9 && sw.every((e) => e.box.w === 64) && new Set(sw.slice(0, 5).map((e) => e.box.y)).size === 1 && sw[5].box.y > sw[0].box.y && sw[5].box.x > sw[0].box.x);
check('5A chips · image 스와치는 image 로', sw.every((e) => e.chip) && sw[8].image !== null && sw[8].color === null);
check('5A 순서 유지(01 → 09)', sw.map((_, i) => tx(d5c, `items[${i}].title`).text).join() === '01,02,03,04,05,06,07,08,09');
check('5A 스와치 이미지 누락도 image_resource_missing', aplusImageDiagnostics(d5c, NO_APLUS_IMAGES).some((d) => d.code === 'image_resource_missing' && d.field === 'items[8].image'));
check('5A 색 출처 미확정 메모', d5.notes.some((n) => n.includes('출처') && n.includes('미확정')));
const d7 = build(dmod('DEV-1', 7));
check('7B default 항목 3 · 아이콘 80 · 카드 없음', kinds(d7, 'image').length === 3 && kinds(d7, 'image').every((e) => e.box.w === 80) && kinds(d7, 'card').length === 0);
check('7B cards 항목 2 · 카드 2 · 이미지 없음 → 비움', kinds(build(dmod('DEV-2', 7)), 'card').length === 2 && kinds(build(dmod('DEV-2', 7)), 'image').length === 0);

console.log('\n[17] 기존 템플릿 남은 변형');
const s2a = build(dmod('DEV-3', 2));
check('2A single: 체크·불릿 없음 · 제목 48,58,500,80', kinds(s2a, 'check').length === 0 && box(s2a, 'text:headline') === '48,58,500,80');
check('2A single 권장 제목 40 · 본문 160(layout 조건)', aplusCharCounts(spec, dmod('DEV-3', 2), s2a).find((c) => c.field === 'body').templateLimit === 160);
const b4d = build(dmod('DEV-1', 4));
check('4B default 4칸: 이미지 120 가운데 · 순서 유지', kinds(b4d, 'image').length === 4 && kinds(b4d, 'image').every((e, i, a) => e.box.w === 120 && (i === 0 || e.box.x > a[i - 1].box.x)) && Math.abs(kinds(b4d, 'image')[0].box.x - (60 + (212.5 - 120) / 2)) < 1e-9);
check('4B cards 3칸 → 카드 3', kinds(build(dmod('DEV-2', 4)), 'card').length === 3);
const a6d = build(dmod('DEV-1', 6));
check('6A default: 사진 3 · 번호 3 · 화살표 2', kinds(a6d, 'image').length === 3 && kinds(a6d, 'number').length === 3 && kinds(a6d, 'arrow').length === 2);
const a6z = build(dmod('DEV-2', 6));
check('6A zigzag: 위아래 번갈아 ±20 · 사진 없는 단계는 비움', kinds(a6z, 'number').map((e) => e.box.y).join() === '60,100,60,100' && kinds(a6z, 'image').length === 3 && kinds(a6z, 'arrow').length === 3);
const b6d = build(dmod('DEV-3', 6));
check('6B default: 번호 3 · 단계 제목·설명 · 선 없음', kinds(b6d, 'number').length === 3 && kinds(b6d, 'line').length === 0 && tx(b6d, 'items[2].body') !== undefined);
const b6t = build(dmod('DEV-4', 6));
check('6B timeline mirror: 번호 원 x = 970−48−30+... (반전 이동) · 세로 선', kinds(b6t, 'number').every((e) => Math.round(e.box.x) === 48 + 388) && kinds(b6t, 'line').length === 1 && kinds(b6t, 'line')[0].box.w === 2);

console.log('\n[18] 규격과 양립하지 않는 조합은 거절');
const rejected = (m) => buildAplusModule(spec, m).status === 'spec_error';
check('4B before_after + cards → 거절', rejected({ ...m4B, layout: 'cards' }));
check('2A single + 반복 항목 → 거절', rejected({ ...m2A, layout: 'single' }));
check('6B prose + 반복 항목 → 거절', rejected({ ...dmod('DEV-3', 6), layout: 'prose', body: { text: 'x', originBlockKeys: [] } }));
check('6B prose → default 로 바꾸면 항목 없어 거절', rejected({ ...m6B, layout: 'default' }));
check('1B 에 없는 layout(vcenter) → 거절', rejected({ ...mod('GS-03', 1), layout: 'vcenter' }));
check('5A 스와치 13개 → 거절(2~12)', rejected({ ...dmod('DEV-2', 5), items: [...dmod('DEV-2', 5).items, ...dmod('DEV-1', 5).items] }));
check('5A color·image 둘 다 없는 항목 → 거절', rejected({ ...dmod('DEV-1', 5), items: dmod('DEV-1', 5).items.map((it, i) => (i === 0 ? { ...it, color: null } : it)) }));
check('3B 항목 1개 → 거절(2~4)', rejected({ ...mod('GS-01', 3), items: mod('GS-01', 3).items.slice(0, 1) }));

console.log('\n[19] 겹침 진단 — 의도하지 않은 글 겹침 vs 의도된 overlay');
const ov = build(mod('GS-01', 2));
const ovMeasured = Object.fromEntries(texts(ov).map((e) => [e.id, { x: e.box.x, y: e.box.y + 1, w: 50, h: 10 }]));
const head2 = aplusVisualDiagnostics(ov, { ...ovMeasured, 'text:headline': { x: 436, y: 28, w: 400, h: 100 } });
check('제목이 불릿 글과 겹침 → box_overlap(글끼리)', head2.some((d) => d.code === 'box_overlap' && d.field === 'headline'));
check('제목이 체크 원과 겹침 → element_overlap(글↔장식)', head2.some((d) => d.code === 'element_overlap' && d.field === 'headline' && d.message.includes('check')));
const baOv = aplusVisualDiagnostics(ba, Object.fromEntries(texts(ba).map((e) => [e.id, { ...e.box, w: 60 }])));
check('4B 전후 라벨(overlay)은 사진과 겹쳐도 진단 없음', baOv.length === 0, JSON.stringify(baOv));


console.log('\n[20] N5 모듈 검수 모델(개발 화면)');
const rv1 = buildAplusReviewModel(plans['GS-01'], spec);
check('GS-01: 모듈 6개 · 빈 구성 자리 [6] · 규격 오류 없음', rv1.modules.length === 6 && rv1.emptySlots.join() === '6' && rv1.invalidSlots.length === 0);
check('모듈 번호는 빈 자리를 건너뛴 순서(Module1~6) · 구성 자리 번호는 그대로', rv1.modules.map((m) => m.moduleNumber).join() === '1,2,3,4,5,6' && rv1.modules.map((m) => m.slot).join() === '1,2,3,4,5,7');
check('표시명 = 규격 slots name_ko', rv1.modules[5].displayName === spec.slots['7'].name_ko);
const f2 = rv1.modules[1].fields;
check('2A 칸 순서 headline → items[0..2].title · 번호 1~4', f2.map((f) => f.fieldPath).join() === 'headline,items[0].title,items[1].title,items[2].title' && f2.map((f) => f.number).join() === '1,2,3,4');
check('개발 식별자 = aplus-dev:slot{n}/{fieldPath} (운영 ID 아님) · 왕복', f2[1].key === 'aplus-dev:slot2/items[0].title' && JSON.stringify(parseAplusReviewKey(f2[1].key)) === JSON.stringify({ slot: 2, fieldPath: 'items[0].title' }));
check('원문은 지어내지 않는다 — 출처 블록 키만 · sourceStatus missing', f2[0].sources.length === 1 && f2[0].sources[0].blockKey === 'sec_1_06/blk_008' && f2[0].sources[0].sourceStatus === 'missing' && !('text' in f2[0].sources[0]));
const rv2 = buildAplusReviewModel(plans['GS-02'], spec);
const label3A = rv2.modules.find((m) => m.slot === 3).fields.find((f) => f.fieldPath === 'label');
check('블록에서 오지 않은 문구(3A 라벨 KEY INGREDIENT · origin 없음)는 fromBlocks false', label3A.text === 'KEY INGREDIENT' && !label3A.fromBlocks && label3A.sources.length === 0);
const rvDev = buildAplusReviewModel(devPlans['DEV-3'], spec);
const multi = rvDev.modules.find((m) => m.slot === 2).fields.find((f) => f.fieldPath === 'body');
check('여러 출처 블록(2개)이 한 번역문 칸에 묶인다(개발용 fixture)', multi.sources.map((x) => x.blockKey).join() === 'dev-section-2a/blk_002,dev-section-2a/blk_003');
const m2 = rv1.modules[1];
const edits = new Map([[aplusReviewKey(2, 'items[1].title'), '#SPF50+ edited'], [aplusReviewKey(2, 'headline'), m2.fields[0].text]]);
const edited = applyAplusTextEdits(2, m2.module, edits);
check('로컬 수정이 렌더 입력에 반영 · 원본 모듈은 그대로', edited.items[1].title.text === '#SPF50+ edited' && m2.module.items[1].title.text === '#SPF50+ PA++++');
check('로컬 수정 뒤에도 origin_block_keys 유지', edited.items[1].title.originBlockKeys.join() === 'sec_1_03/blk_003');
check('수정된 칸만 dirty(원래 값과 같으면 제외)', aplusDirtyKeys(rv1, edits).join() === 'aplus-dev:slot2/items[1].title');
check('다른 구성 자리 키는 이 모듈에 적용되지 않음', applyAplusTextEdits(3, rv1.modules[2].module, new Map([[aplusReviewKey(2, 'headline'), 'x']])).headline.text === rv1.modules[2].module.headline.text);
const emptied = buildAplusModule(spec, applyAplusTextEdits(2, m2.module, new Map([[aplusReviewKey(2, 'items[0].title'), '']])));
check('빈 문자열로 지우면 그 글은 그려지지 않음(숨기지 않고 빈 칸 그대로)', emptied.status === 'ok' && !texts(emptied.model).some((t) => t.field === 'items[0].title'));
const longEdit = build(applyAplusTextEdits(2, m2.module, new Map([[aplusReviewKey(2, 'headline'), 'x'.repeat(170)]])));
check('로컬 수정 뒤 글자 수 진단 갱신(가이드 상한 160 초과)', aplusCharDiagnostics(aplusCharCounts(spec, applyAplusTextEdits(2, m2.module, new Map([[aplusReviewKey(2, 'headline'), 'x'.repeat(170)]])), longEdit)).some((d) => d.code === 'over_guide_limit' && d.field === 'headline'));


console.log('\n[21] 편집용 번호 배지 — 템플릿 장식과 분리');
const intersects = (a, b, size) => a.x < b.x + b.w && b.x < a.x + size && a.y < b.y + b.h && b.y < a.y + size;
for (const [id, slot] of [['GS-01', 2], ['GS-02', 2], ['GS-03', 2]]) {
  const mm = build(mod(id, slot));
  const obs = aplusBadgeObstacles(mm);
  const ok = texts(mm).every((t) => !obs.some((o) => intersects(placeAplusBadge(t.box, obs, 20), o, 20)));
  check(`${id} 2A: 모든 칸 배지가 체크 원·사진과 겹치지 않음`, ok);
}
const b6 = build(dmod('DEV-3', 6));
const obs6 = aplusBadgeObstacles(b6);
check('DEV-3 6B: 모든 칸 배지가 번호 원·사진과 겹치지 않음', texts(b6).every((t) => !obs6.some((o) => intersects(placeAplusBadge(t.box, obs6, 20), o, 20))));
const withTexts = (mm, t) => [...aplusBadgeObstacles(mm), ...texts(mm).filter((o) => o !== t).map((o) => o.box)];
check('DEV-3 6B: 배지가 다른 칸 글 상자도 가리지 않음(글 오른쪽 같은 높이로 비킴)', texts(b6).every((t) => !withTexts(b6, t).some((o) => intersects(placeAplusBadge(t.box, withTexts(b6, t), 20), o, 20))));
for (const [id, slot] of [['GS-01', 2], ['GS-01', 3], ['GS-01', 5], ['GS-02', 2], ['GS-03', 2]]) {
  const mm = build(mod(id, slot));
  check(`${id} ${mod(id, slot).template}: 배지가 장식·이미지·다른 글 상자와 겹치지 않음`, texts(mm).every((t) => !withTexts(mm, t).some((o) => intersects(placeAplusBadge(t.box, withTexts(mm, t), 20), o, 20))));
}
check('장식이 없으면 원본 N5 자리(글 왼쪽 위 바깥 −20,−20)', JSON.stringify(placeAplusBadge({ x: 100, y: 100, w: 50, h: 20 }, [], 20)) === JSON.stringify({ x: 80, y: 80 }));
const before = JSON.stringify(build(mod('GS-01', 2)).elements.filter((e) => e.kind === 'check'));
check('배지 자리 계산이 장식 위치를 바꾸지 않음', JSON.stringify(build(mod('GS-01', 2)).elements.filter((e) => e.kind === 'check')) === before);

console.log('\n[21b] 필수 칸 공란(F-CH-10 · F-CFM-09) — 규격 required · items.required 만');
const reqModel = buildAplusReviewModel(plans['GS-01'], spec);
const m2a = mod('GS-01', 2);
check('2A headline·항목 제목은 필수 · body 는 선택', isAplusRequiredTextField(spec, m2a, 'headline') && isAplusRequiredTextField(spec, m2a, 'items[0].title') && !isAplusRequiredTextField(spec, m2a, 'body') && !isAplusRequiredTextField(spec, m2a, 'items[0].body'));
check('규격에 없는 템플릿은 필수로 추측하지 않음', !isAplusRequiredTextField(spec, { ...m2a, template: '9Z' }, 'headline'));
const blank = new Map([[aplusReviewKey(2, 'headline'), ' '], [aplusReviewKey(1, 'body'), '']]);
const emptyRows = aplusRequiredEmptyFields(reqModel, spec, blank);
check('필수 칸만 공란(공백 포함) · 저장하지 않은 수정(draft)으로 구분', emptyRows.length === 1 && emptyRows[0].key === aplusReviewKey(2, 'headline') && emptyRows[0].source === 'draft' && emptyRows[0].moduleNumber === 2);
check('모듈을 제외하면 빠지고 되돌리면 다시 반영', aplusRequiredEmptyFields(reqModel, spec, blank, new Set([2])).length === 0 && aplusRequiredEmptyFields(reqModel, spec, blank, new Set()).length === 1);
const savedBlank = { ...reqModel, modules: reqModel.modules.map((m) => ({ ...m, fields: m.fields.map((f) => (f.key === aplusReviewKey(2, 'headline') ? { ...f, text: '' } : f)) })) };
check('저장된 값이 빈 칸은 saved', aplusRequiredEmptyFields(savedBlank, spec, new Map())[0]?.source === 'saved');
check('수정이 없으면 공란 없음', aplusRequiredEmptyFields(reqModel, spec, new Map()).length === 0);

console.log('\n[22] 텍스트 슬롯 배치 영역 조정(로컬 · 970×300 안)');
const m2Model = build(mod('GS-01', 2));
const st = startAplusLayoutAdjust(m2Model, 'items[1].title', null);
check('시작값 = 배치 상자 · 배율 1', st && st.fontScale === 1 && JSON.stringify(st.bbox) === JSON.stringify(tx(m2Model, 'items[1].title').box));
const mv = moveAplusSlot(st, { x: 1000, y: -500 });
check('끌기 이동은 슬롯(970×300) 안으로 제한', mv.bbox.x + mv.bbox.w === 970 && mv.bbox.y === 0 && mv.bbox.w === st.bbox.w);
const rs = resizeAplusSlot(st, 'e', { x: -40, y: 10 });
check('손잡이는 폭만(반대 변 고정 · 세로 성분 버림 · 글자 배율 그대로)', rs.bbox.x === st.bbox.x && rs.bbox.w === st.bbox.w - 40 && Math.abs(rs.bbox.h - st.bbox.h) < 1e-9 && rs.bbox.y === st.bbox.y && rs.fontScale === 1, JSON.stringify({ st: st.bbox, rs: rs.bbox }));
check('손잡이도 슬롯 경계(970) 밖으로 못 나감', resizeAplusSlot(st, 'e', { x: 400, y: 0 }).bbox.x + resizeAplusSlot(st, 'e', { x: 400, y: 0 }).bbox.w === 970);
check('손잡이로 0 이하가 되면 null(직전 값 유지)', resizeAplusSlot(st, 'e', { x: -9999, y: 0 }) === null);
const up = stepAplusSlotFont(st, 'increase');
check('[+] 영역과 글자를 같은 비율(1.05)로 · 영역 중심 기준', up.fontScale === 1.05 && Math.abs(up.bbox.w - st.bbox.w * 1.05) < 1e-9 && Math.abs(up.bbox.x + up.bbox.w / 2 - (st.bbox.x + st.bbox.w / 2)) < 1e-9);
check('[−] 가능 · 슬롯보다 커지는 [+] 는 불가', canStepAplusSlotFont(st, 'decrease') && !canStepAplusSlotFont({ bbox: { x: 0, y: 0, w: 960, h: 290 }, fontScale: 1 }, 'increase'));
const key = aplusReviewKey(2, 'items[1].title');
const applied = applyAplusLayoutAdjusts(2, m2Model, new Map([[key, up]]));
check('조정 적용: 글 상자 = 조정 영역, 글자 = 기준 × 배율', JSON.stringify(tx(applied, 'items[1].title').box) === JSON.stringify(up.bbox) && Math.abs(tx(applied, 'items[1].title').style.fontSize - 17 * 1.05) < 1e-9);
check('조정 적용이 원본 모델·다른 칸·장식을 바꾸지 않음', JSON.stringify(tx(m2Model, 'items[1].title').box) === JSON.stringify(st.bbox) && JSON.stringify(tx(applied, 'items[0].title').box) === JSON.stringify(tx(m2Model, 'items[0].title').box) && JSON.stringify(applied.elements.filter((e) => e.kind === 'check')) === JSON.stringify(m2Model.elements.filter((e) => e.kind === 'check')));
const flowModel = build(mod('GS-01', 1));
check('쌓는 글 칸(1A)은 잰 상자가 없으면 조정을 시작하지 않음', startAplusLayoutAdjust(flowModel, 'headline', null) === null);
const fst = startAplusLayoutAdjust(flowModel, 'headline', { x: 56, y: 86, w: 300, h: 77 });
const fApplied = applyAplusLayoutAdjusts(1, flowModel, new Map([[aplusReviewKey(1, 'headline'), moveAplusSlot(fst, { x: 10, y: 0 })]]));
const fFlow = fApplied.elements.find((e) => e.kind === 'flow');
check('흐름 글 조정: 흐름에서 빼 조정 영역에 두고 원래 자리 높이(77)를 남김', fFlow.slots[1].text === null && fFlow.slots[1].height === 77 && tx(fApplied, 'headline').box.x === 66);
const overAdj = applyAplusLayoutAdjusts(2, m2Model, new Map([[key, { bbox: { x: 100, y: 114, w: 300, h: 20 }, fontScale: 1 }]]));
check('조정 뒤에도 겹침·넘침 진단은 조정 상자 기준(사진 겹침 element_overlap)', aplusVisualDiagnostics(overAdj, { 'text:items[1].title': { x: 100, y: 114, w: 200, h: 20 } }).some((d) => d.code === 'element_overlap'));

console.log('\n[23] 개발용 오류·근거 표시 데이터');
const ann = parseAplusDevAnnotations(JSON.parse(read('../lib/aplus/fixtures/dev/review-annotations-dev-3.json').toString('utf8')));
const a0 = ann.fields.get('aplus-dev:slot6/items[0].body');
check('_dev_fixture 표시가 있어야 읽음(없으면 null)', ann !== null && parseAplusDevAnnotations({ fixture: 'DEV-3', fields: {} }) === null);
check('번역문 쪽 칩(금지 표현 · 조건부 규제)과 검사 실패', a0.translationSignals.map((x) => x.label).join() === '금지 표현,조건부 규제' && a0.verifyFailed);
check('원문 쪽 칩은 출처 블록마다 따로(조건부 규제 / OCR 신뢰도 낮음)', a0.sources.get('dev-section-6b/blk_003').sourceSignals[0].label === '조건부 규제' && a0.sources.get('dev-section-6b/blk_004').sourceSignals[0].label === 'OCR 신뢰도 낮음');
const rvd = buildAplusReviewModel(devPlans['DEV-3'], spec).modules.find((m) => m.slot === 6).fields.find((f) => f.fieldPath === 'items[0].body');
check('한 칸의 출처 2개가 모두 표시 데이터와 연결됨', rvd.sources.every((x) => a0.sources.has(x.blockKey)) && rvd.sources.length === 2);
check('근거 주소가 없으면 링크 없음 · http(s) 만 링크', aplusEvidenceHref(null) === null && aplusEvidenceHref('javascript:alert(1)') === null && aplusEvidenceHref(a0.sources.get('dev-section-6b/blk_003').evidence.evidenceUrl) !== null && a0.sources.get('dev-section-6b/blk_004').evidence.evidenceUrl === null);

console.log('\n[24] 공통 디자인 JSON(판 고정 · 참조 · 산출물/개발 표시 분리)');
{
  const raw = read('../' + APLUS_DESIGN_SOURCE.path);
  const sha = createHash('sha256').update(raw).digest('hex');
  check('현재 디자인 판 파일의 실제 sha256 이 design-source 기록과 같음', sha === APLUS_DESIGN_SOURCE.sha256 && APLUS_DESIGN_SOURCE.version === APLUS_DESIGN_VERSION, sha);
  // 생성물(내부 경로가 내려주는 text)이 실제 파일 바이트와 같다 — 재직렬화 없음 · 판마다
  const genOk = APLUS_DESIGN_FILES.every((f) => {
    const bytes = read('../' + f.path);
    return Buffer.from(f.text, 'utf8').equals(bytes) && createHash('sha256').update(bytes).digest('hex') === f.sha256 && JSON.parse(f.text).designVersion === f.designVersion;
  });
  check(`디자인 판 ${APLUS_DESIGN_FILES.length}개 — 생성물 text·sha256 이 실제 파일 바이트와 같음(다시 만들기: node scripts/generate-aplus-design-files.mjs)`, genOk && APLUS_DESIGN_FILES.length >= 2);
  check('판 이름은 파일마다 하나 · 없는 판은 대체 없이 null', new Set(APLUS_DESIGN_FILES.map((f) => f.designVersion)).size === APLUS_DESIGN_FILES.length && findAplusDesignFile('aplus-design@1999-01-01.1') === null);
  check('지난 판(.1) 보존 — 디자인 수치(테마·글 스타일·템플릿)는 현재 판과 같음', (() => {
    const old = JSON.parse(findAplusDesignFile('aplus-design@2026-11-30.1').text);
    return JSON.stringify([old.theme, old.weight, old.lineHeight, old.textStyles, old.templates]) === JSON.stringify([APLUS_DESIGN.theme, APLUS_DESIGN.weight, APLUS_DESIGN.lineHeight, APLUS_DESIGN.textStyles, APLUS_DESIGN.templates]);
  })());
  check('디자인 canvas 가 렌더 캔버스 970×300 과 같음', APLUS_DESIGN.canvas.width === APLUS_CANVAS.width && APLUS_DESIGN.canvas.height === APLUS_CANVAS.height);
  check('글꼴 700 은 서버 고정본이 없어 sha256 미정으로 표시(정합 미완을 숨기지 않음)', APLUS_DESIGN.fonts.files.some((x) => x.weight === 700 && x.sha256 === null && !x.pinnedOnServer));
  check('designVersion · rendererVersion 이 있음', /^aplus-design@/.test(APLUS_DESIGN.designVersion) && /^aplus-renderer@/.test(APLUS_RENDERER_VERSION));
  check('디자인 JSON 이 현재 규격 판과 호환(compatibleSpecVersions)', APLUS_DESIGN.compatibleSpecVersions.includes(APLUS_SPEC_VERSION), APLUS_DESIGN.compatibleSpecVersions.join());
  // 템플릿 값 안의 모든 글 스타일 자리(객체의 fontSize 또는 textStyles 이름)가 해석된다
  const refs = [];
  const walk = (v, path) => {
    if (typeof v === 'string' && /(headline|title|body|label|caption|bullet|subheadline)$/i.test(path.split('.').pop())) refs.push([path, v]);
    else if (v && typeof v === 'object') {
      if (typeof v.fontSize === 'number') refs.push([path, v]);
      else for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
    }
  };
  walk(APLUS_DESIGN.templates, 'templates');
  const bad = refs.filter(([, r]) => { try { resolveAplusDesignText(APLUS_DESIGN, r); return false; } catch { return true; } });
  check(`템플릿 글 스타일 ${refs.length}곳 모두 해석(굵기·줄 높이 이름 · textStyles 이름)`, refs.length >= 40 && bad.length === 0, bad.map(([p]) => p).join());
  check('구현한 템플릿 14종 모두 디자인 값이 있음', ['1A', '1B', '2A', '2B', '3A', '3B', '4A', '4B', '5A', '5B', '6A', '6B', '7A', '7B'].every((t) => APLUS_DESIGN.templates[t]));
  check('provisional-style 의 테마·굵기·줄 높이는 디자인 JSON 값 그대로(값 두 벌 없음)', APLUS_PROVISIONAL_THEME.accent === APLUS_DESIGN.theme.accent && APLUS_PROVISIONAL_WEIGHT.headline === APLUS_DESIGN.weight.headline && APLUS_PROVISIONAL_LINE_HEIGHT.prose === APLUS_DESIGN.lineHeight.prose);
  check('누끼 배치·다운로드 패딩은 미확정으로 표시, mirror 는 배치만', APLUS_DESIGN.imagePlacement.cutoutDone.status === 'undecided' && APLUS_DESIGN.imagePlacement.downloadPadding.status === 'undecided' && APLUS_DESIGN.imagePlacement.mirror === 'layoutOnly');
  check('개발 화면 placeholder 색은 디자인 JSON(산출물 데이터)에 없음', !raw.toString('utf8').includes(APLUS_PLACEHOLDER.stripe) && !raw.toString('utf8').includes(APLUS_PLACEHOLDER.border));
}

console.log('\n[25] 내부 렌더 입력·판 대조·결과(FE 제안 형식 — BE 확인 전 · ID·URL·sha 는 가상값)');
{
  const specSha = createHash('sha256').update(read(SPEC_PATH)).digest('hex');
  const BUNDLE = {
    specVersion: APLUS_SPEC_VERSION,
    specSha256: specSha,
    designVersion: APLUS_DESIGN_SOURCE.version,
    designSha256: APLUS_DESIGN_SOURCE.sha256,
    compatibleSpecVersions: APLUS_DESIGN.compatibleSpecVersions,
    rendererVersion: APLUS_RENDERER_VERSION,
    canvas: APLUS_DESIGN.canvas,
  };
  const FAKE_SHA = '0'.repeat(64);
  // 렌더러 모듈 값 → 내부 렌더 요청(텍스트·이미지 칸마다 가상 slotId)
  const toRequest = (m, opts = {}) => {
    let n = 0;
    const texts = [];
    const images = [];
    const img = (field, itemIndex, v) => images.push({ imageSlotId: `img-${++n}`, field, itemIndex, url: `https://example.invalid/${n}.png`, sha256: FAKE_SHA, width: Math.round(v.bbox.w), height: Math.round(v.bbox.h), appliedFit: v.fit, cutout: 'none' });
    for (const f of ['label', 'headline', 'subheadline', 'body']) if (m[f]) texts.push({ textSlotId: `txt-${++n}`, field: f, itemIndex: null, text: m[f].text, layoutAdjust: null });
    if (m.image) img('image', null, m.image);
    if (m.mark) img('mark', null, m.mark);
    m.items.forEach((it, i) => {
      for (const f of ['title', 'body']) if (it[f]) texts.push({ textSlotId: `txt-${++n}`, field: f, itemIndex: i, text: it[f].text, layoutAdjust: null });
      if (it.image) img('image', i, it.image);
    });
    return { moduleId: 'mod-1', canvas: { width: 970, height: 300 }, specVersion: BUNDLE.specVersion, specSha256: specSha, designVersion: BUNDLE.designVersion, designSha256: BUNDLE.designSha256, rendererVersion: BUNDLE.rendererVersion, template: m.template, layout: m.layout, mode: m.mode, mirror: m.mirror, texts, images, ...opts };
  };
  const gs2a = mod('GS-02', 2);
  const req = toRequest(gs2a);
  const ok = prepareAplusInternalRender(req, BUNDLE);
  check('정상 요청 → 모듈 값(글·이미지 칸이 렌더 칸 경로로 연결)', ok.ok && ok.prepared.textSlots.size === req.texts.length && ok.prepared.imageSlots.size === req.images.length);
  const built = buildAplusModule(spec, ok.prepared.module, ok.prepared.resolve);
  const orig = buildAplusModule(spec, gs2a, NO_APLUS_IMAGES);
  const boxes = (model) => JSON.stringify(model.elements.filter((e) => e.kind === 'text').map((e) => [e.field, e.box, e.style]));
  check('내부 렌더 모듈의 글 상자·스타일이 개발 화면(같은 데이터)과 같음', built.status === 'ok' && boxes(built.model) === boxes(orig.model));
  const reject = (name, patch, reason) => {
    const r = prepareAplusInternalRender({ ...req, ...patch }, BUNDLE);
    check(name, !r.ok && r.reason === reason, JSON.stringify(r));
  };
  reject('다른 디자인 판 → version-mismatch(대체 없음)', { designVersion: 'aplus-design@2026-11-30.1' }, 'version-mismatch');
  reject('디자인 sha256 다름 → version-mismatch', { designSha256: FAKE_SHA }, 'version-mismatch');
  reject('규격 sha256 다름 → version-mismatch', { specSha256: FAKE_SHA }, 'version-mismatch');
  reject('rendererVersion 다름 → version-mismatch', { rendererVersion: 'aplus-renderer@fe-1999-01-01.1' }, 'version-mismatch');
  reject('canvas 970×300 아님 → version-mismatch', { canvas: { width: 1940, height: 600 } }, 'version-mismatch');
  const withAdjust = (layoutAdjust) => ({ texts: req.texts.map((t, i) => (i === 0 ? { ...t, layoutAdjust } : t)) });
  reject('layoutAdjust 부분 값(box 키 없음 — 저장값이 아님) → invalid-input', withAdjust({ fontScale: 0.9 }), 'invalid-input');
  reject('layoutAdjust 미확정 키(system) → unsupported-input', withAdjust({ box: null, fontScale: 0.9, system: {} }), 'unsupported-input');
  reject('layoutAdjust 상자가 캔버스 밖 → invalid-input', withAdjust({ box: { x: 900, y: 0, w: 71, h: 10 }, fontScale: null }), 'invalid-input');
  reject('layoutAdjust fontScale 0 → invalid-input', withAdjust({ box: null, fontScale: 0 }), 'invalid-input');
  for (const [t, mode, path, blocked] of [['1A', null, 'headline', true], ['3A', null, 'body', true], ['4B', 'before_after', 'items[0].title', true], ['4B', 'before_after', 'headline', false], ['7B', null, 'items[0].body', false]]) {
    check(`layoutAdjust 지원 칸 ${t} ${mode ?? ''} ${path} → ${blocked ? '거절' : '적용'}`, (aplusLayoutAdjustUnsupported(t, mode, path) !== null) === blocked);
  }
  {
    const adj = prepareAplusInternalRender({ ...req, ...withAdjust({ box: { x: 1, y: 2, w: 300, h: 40 }, fontScale: 0.5 }) }, BUNDLE);
    const bm = buildAplusModule(spec, adj.prepared.module, adj.prepared.resolve).model;
    const ap = applyAplusSellerLayouts(adj.prepared, bm);
    const [h0, h1] = [bm, ap.model].map((x) => x.elements.find((e) => e.id === 'text:headline'));
    check('셀러 상자·배율을 모델에 적용(원본 모델 불변 · 배율 한 번)', ap.ok && h1.box.x === 1 && h1.box.w === 300 && h1.style.fontSize === h0.style.fontSize * 0.5 && h0.box.x !== 1);
  }
  check('규격 문제가 한 칸이면 그 칸, 여러 칸·배치 문제면 null', aplusSpecIssueField(['items[0].title: 필수 칸 비어 있음']) === 'items[0].title' && aplusSpecIssueField(['image: 필수', 'headline: 필수']) === null && aplusSpecIssueField(['layout x: 밖']) === null);
  // 4B 전후 라벨(알약) — BE #201 ③ 최소안: 고정 슬롯 상자와 정확히 같고 배율 null · 정확히 1 이면 조정 없음으로 그린다
  {
    const reqBA = toRequest(m4B);
    const labelIdx = reqBA.texts.findIndex((t) => t.field === 'title' && t.itemIndex === 0);
    const pillBox = { x: 72, y: 228, w: 376, h: 28 };
    const withLabel = (layoutAdjust, text) => ({ ...reqBA, texts: reqBA.texts.map((t, i) => (i === labelIdx ? { ...t, layoutAdjust, ...(text !== undefined ? { text } : {}) } : t)) });
    const draw = (layoutAdjust, text) => {
      const p = prepareAplusInternalRender(withLabel(layoutAdjust, text), BUNDLE);
      if (!p.ok) return p;
      const bm = buildAplusModule(spec, p.prepared.module, p.prepared.resolve);
      return bm.status === 'ok' ? { ...applyAplusSellerLayouts(p.prepared, bm.model), base: bm.model } : { ok: false, reason: bm.status };
    };
    const same = draw({ box: { ...pillBox }, fontScale: null });
    const label = (r) => r.model.elements.find((e) => e.id === 'text:items[0].title');
    check('4B 알약 — 기본 상자와 정확히 같음 + fontScale null → 조정 없음으로 그림(상자·글자 그대로)', same.ok && JSON.stringify(label(same).box) === JSON.stringify(pillBox) && label(same).style.fontSize === label({ model: same.base }).style.fontSize, JSON.stringify(same.ok ? label(same).box : same));
    check('4B 알약 — 기본 상자 + fontScale 정확히 1 → 조정 없음', draw({ box: { ...pillBox }, fontScale: 1 }).ok);
    check('4B 알약 — box null + fontScale 1 → 조정 없음', draw({ box: null, fontScale: 1 }).ok);
    const brk = draw({ box: { ...pillBox }, fontScale: null }, 'BEFORE\nUSE');
    check('4B 알약 — BE 가 text 에 반영한 줄바꿈 문구를 그대로 그림', brk.ok && label(brk).text === 'BEFORE\nUSE');
    const off = draw({ box: { ...pillBox, x: 72.0001 }, fontScale: null });
    check('4B 알약 — 상자가 0.0001 만 달라도 거절(허용 오차 · 반올림 없음)', !off.ok && off.reason === 'unsupported-input' && off.fieldPath === 'items[0].title', JSON.stringify(off));
    const scaled = draw({ box: { ...pillBox }, fontScale: 0.9 });
    check('4B 알약 — 배율 변경(0.9)은 거절', !scaled.ok && scaled.reason === 'unsupported-input');
    const near = draw({ box: { ...pillBox }, fontScale: 1.0000001 });
    check('4B 알약 — 배율 1.0000001 도 거절(정확히 1 만)', !near.ok && near.reason === 'unsupported-input');
    check('4B 제목(headline)은 기존처럼 셀러 조정 적용', aplusLayoutAdjustUnsupported('4B', 'before_after', 'headline') === null);
    // 1A·3A 쌓는 글 칸 — 칸별 기본 상자가 없어 상자는 비교하지 않고 거절(허용 범위를 넓히지 않음). 상자 없음 + 배율 1 은 정의상 조정 없음
    const s1 = toRequest(mod('GS-01', 1));
    const s1Adj = (layoutAdjust) => prepareAplusInternalRender({ ...s1, texts: s1.texts.map((t) => (t.field === 'headline' ? { ...t, layoutAdjust } : t)) }, BUNDLE);
    const flowBox = buildAplusModule(spec, mod('GS-01', 1), NO_APLUS_IMAGES).model.elements.find((e) => e.kind === 'flow').box;
    check('1A flow — 상자가 오면(묶음 상자와 같아도) 거절', !s1Adj({ box: { ...flowBox }, fontScale: null }).ok && !s1Adj({ box: { ...flowBox }, fontScale: 1 }).ok);
    check('1A flow — box null + fontScale null · 1 은 조정 없음(통과)', s1Adj({ box: null, fontScale: 1 }).ok && s1Adj({ box: null, fontScale: null }).ok);
    check('1A flow — 배율 변경은 거절', !s1Adj({ box: null, fontScale: 0.9 }).ok);
  }
  // 5A — items([{itemIndex, color}] · BE #201 회신)
  {
    const five = dmod('DEV-2', 5); // chips 9개 · 8번 항목은 image 만
    const base5 = toRequest(five);
    const items5 = five.items.map((it, i) => ({ itemIndex: i, color: it.color }));
    reject('5A items 생략 → unsupported-variant(서버 최종 필드 전 · 빈 색으로 그리지 않음)', { ...base5 }, 'unsupported-variant');
    const p5 = prepareAplusInternalRender({ ...base5, items: items5 }, BUNDLE);
    const b5m = p5.ok && buildAplusModule(spec, p5.prepared.module, p5.prepared.resolve);
    const sws = b5m && b5m.status === 'ok' ? b5m.model.elements.filter((e) => e.kind === 'swatch') : [];
    check('5A items → 그림 · 색만 있는 항목 색 그대로 · 순서 유지', sws.length === 9 && sws[0].color === five.items[0].color && sws.map((_, i) => b5m.model.elements.find((e) => e.id === `text:items[${i}].title`)?.text).join() === '01,02,03,04,05,06,07,08,09', JSON.stringify(p5.ok ? b5m.status : p5));
    check('5A 이미지만 있는 항목 보존(color null · image 있음)', sws[8].color === null && sws[8].image !== null);
    const both = prepareAplusInternalRender({ ...base5, items: items5.map((it, i) => (i === 8 ? { itemIndex: 8, color: '#112233' } : it)) }, BUNDLE);
    const bothSw = both.ok && buildAplusModule(spec, both.prepared.module, both.prepared.resolve).model.elements.filter((e) => e.kind === 'swatch')[8];
    check('5A 색과 이미지가 모두 있는 항목 보존 — build5A 우선순위 그대로(이미지가 있으면 이미지)', bothSw && bothSw.color === '#112233' && bothSw.image !== null);
    const none = prepareAplusInternalRender({ ...base5, items: items5.map((it, i) => (i === 0 ? { itemIndex: 0, color: null } : it)) }, BUNDLE);
    check('5A 색 · 이미지 모두 없는 항목 → 규격 오류(정상 처리하지 않음)', none.ok && buildAplusModule(spec, none.prepared.module, none.prepared.resolve).status === 'spec_error');
    reject('5A color 형식(#FFF) → invalid-input', { ...base5, items: items5.map((it, i) => (i === 0 ? { itemIndex: 0, color: '#FFF' } : it)) }, 'invalid-input');
    reject('5A itemIndex 중복 → invalid-input', { ...base5, items: [...items5, { itemIndex: 0, color: '#000000' }] }, 'invalid-input');
    reject('5A 아닌 템플릿에 color → invalid-input', { items: [{ itemIndex: 0, color: '#000000' }] }, 'invalid-input');
    check('5A 아닌 템플릿 items color null 은 통과', prepareAplusInternalRender({ ...req, items: [{ itemIndex: 0, color: null }] }, BUNDLE).ok);
  }
  reject('textSlotId 중복 → invalid-input', { texts: [req.texts[0], { ...req.texts[1], textSlotId: req.texts[0].textSlotId }] }, 'invalid-input');
  {
    const blank = prepareAplusInternalRender({ ...req, texts: req.texts.map((t, i) => (i === 0 ? { ...t, text: '  ' } : t)) }, BUNDLE);
    const bb = blank.ok && buildAplusModule(spec, blank.prepared.module, blank.prepared.resolve);
    check('빈 필수 글(2A 제목) → 규격 오류(필수 칸 검증 유지)', blank.ok && bb.status === 'spec_error' && aplusSpecIssueField(bb.issues) === 'headline', JSON.stringify(bb));
  }
  reject('appliedFit 값 이상 → invalid-input', { images: req.images.map((im) => ({ ...im, appliedFit: 'fill' })) }, 'invalid-input');
  reject('cutout 상태 문자열이 아님(공개 /aplus 객체) → invalid-input', { images: req.images.map((im) => ({ ...im, cutout: { status: 'done' } })) }, 'invalid-input');
  // 필수 이미지 누락은 규격 검사(spec_error), 선택 이미지가 없으면 정상
  const noMain = prepareAplusInternalRender({ ...req, images: req.images.filter((im) => im.field !== 'image' || im.itemIndex !== null) }, BUNDLE);
  check('필수 이미지(2A 제품 사진) 누락 → 규격 오류(렌더 실패)', noMain.ok && buildAplusModule(spec, noMain.prepared.module, noMain.prepared.resolve).status === 'spec_error');
  const gs4a = mod('GS-01', 4);
  const r4a = prepareAplusInternalRender(toRequest({ ...gs4a, mark: null }), BUNDLE);
  check('선택 이미지(4A 인증 마크) 없음 → 정상 렌더', r4a.ok && buildAplusModule(spec, r4a.prepared.module, r4a.prepared.resolve).status === 'ok');
  // appliedFit 만 쓴다 — 누끼 성공이어도 서버가 cover 라 하면 cover(FE 재계산 없음)
  const cut = prepareAplusInternalRender({ ...req, images: req.images.map((im) => ({ ...im, cutout: 'done', appliedFit: 'cover' })) }, BUNDLE);
  const cutModel = buildAplusModule(spec, cut.prepared.module, cut.prepared.resolve).model;
  check('appliedFit 만 사용(cutout done + appliedFit cover → cover)', cutModel.elements.filter((e) => e.kind === 'image').every((e) => e.objectFit === 'cover'));
  // 결과 — textSlotId 별 overflow · 상세 px
  const text = built.model.elements.filter((e) => e.kind === 'text');
  const measured = Object.fromEntries(text.map((e) => [e.id, e.field === 'headline' ? { ...e.box, h: e.box.h + 32 } : e.box]));
  const res = collectAplusInternalRenderResult(ok.prepared, built.model, measured);
  const headSlot = String(ok.prepared.textSlots.get('headline'));
  check('결과 overflow 는 textSlotId 별 boolean(제목만 넘침)', res.ok && res.overflow[headSlot] === true && Object.entries(res.overflow).filter(([, v]) => v).length === 1);
  check('상세 넘침 px(아래 32)와 진단을 함께 돌려줌', res.ok && res.diagnostics.texts.find((t) => String(t.textSlotId) === headSlot).overflowPx.bottom === 32);
  const unmeasured = collectAplusInternalRenderResult(ok.prepared, built.model, { ...measured, [text[0].id]: null });
  check('재지 못한 글 칸 → measure-failed(결과를 만들지 않음)', !unmeasured.ok && unmeasured.reason === 'measure-failed');
  {
    const good = text.map((e) => ({
      text: { id: e.id, field: e.field, placement: 'box', pill: null },
      appliedBox: e.box,
      measure: { status: 'measured', top: e.box.y, textHeightPx: e.box.h, ink: { left: e.box.x + 1, top: e.box.y + 2, right: e.box.x + 50, bottom: e.box.y + 10 }, lines: [{ text: 'x', left: e.box.x, right: e.box.x + 60, top: 0, bottom: 1 }] },
    }));
    const dom = Object.fromEntries(text.map((e) => [e.id, { ...e.box, w: 60 }]));
    const sizes = { base: aplusBaseFontSizes(built.model), applied: new Map(text.map((e) => [e.id, e.style.fontSize])) };
    const t1 = collectAplusTextMeasures(ok.prepared, good, dom, sizes);
    check('글 칸별 ink·appliedBox·judgeBox(입력 글 칸 전부 · 입력 순서)', t1.ok && t1.texts.length === req.texts.length && t1.texts[0].ink.left === t1.texts[0].appliedBox.x + 1 && t1.texts[0].inkOverflow.any === false);
    const withFirst = (patch) => good.map((g, i) => (i === 0 ? { ...g, ...patch } : g));
    const failed = collectAplusTextMeasures(ok.prepared, withFirst({ measure: { status: 'failed', detail: 'glyph-missing' } }), dom, sizes);
    check('글자 경계 측정 실패 → 모듈 실패 + fieldPath(null 로 숨기지 않음)', !failed.ok && failed.reason === 'measure-failed' && failed.fieldPath === 'headline');
    const noInk = collectAplusTextMeasures(ok.prepared, withFirst({ measure: { ...good[0].measure, ink: null } }), dom, sizes);
    check('글이 있는데 ink 가 없으면 실패', !noInk.ok && noInk.fieldPath === 'headline');
    const off = collectAplusTextMeasures(ok.prepared, good, { ...dom, [text[0].id]: { ...dom[text[0].id], y: text[0].box.y + 1 } }, sizes);
    check('측정 위치가 렌더 DOM 과 다르면 실패', !off.ok && off.fieldPath === 'headline');
    const flow = collectAplusTextMeasures(ok.prepared, withFirst({ text: { ...good[0].text, placement: 'flow' } }), dom, sizes);
    check('쌓는 글 칸은 판정 상자 null(미합의)', flow.ok && flow.texts[0].judgeBox === null && flow.texts[0].inkOverflow === null && flow.texts[0].appliedBox !== null);
    check('글자 크기 — 기본 크기는 모델, 적용 크기는 잰 값 그대로(다시 계산하지 않음)', t1.ok && t1.texts[0].baseFontSizePx === text[0].style.fontSize && collectAplusTextMeasures(ok.prepared, good, dom, { ...sizes, applied: new Map([...sizes.applied, [text[0].id, 7.25]]) }).texts[0].appliedFontSizePx === 7.25);
    for (const [label, patch] of [['적용 크기 null', { applied: new Map([...sizes.applied, [text[0].id, null]]) }], ['적용 크기 없음', { applied: new Map() }], ['기본 크기 없음', { base: new Map() }]]) {
      const r = collectAplusTextMeasures(ok.prepared, good, dom, { ...sizes, ...patch });
      check(`글자 크기 ${label} → measure-failed + fieldPath(빈 칸으로 바꾸지 않음)`, !r.ok && r.reason === 'measure-failed' && r.fieldPath === text[0].field);
    }
    check('fontSize 문자열 — px 양수만(반올림 없음)', parseAplusFontSizePx('37.0375px') === 37.0375 && ['', 'normal', '0px', '-1px', '12pt', 'NaNpx'].every((v) => parseAplusFontSizePx(v) === null));
    const el = built.model.elements.find((e) => e.kind === 'image');
    const im = new Map([['image', { box: el.box, naturalWidth: 10, naturalHeight: 20 }]]);
    const drawnRes = collectAplusImageResults(ok.prepared, built.model, im);
    check('이미지 drawn — 슬롯 상자·맞춤·원본 크기', drawnRes.ok && drawnRes.images[0].status === 'drawn' && drawnRes.images[0].box === el.box && drawnRes.images[0].naturalHeight === 20 && drawnRes.images[0].reason === null);
    const omittedModel = { ...built.model, elements: built.model.elements.filter((e) => e !== el), omitted: [{ field: 'image', reason: '배치가 그리지 않음' }] };
    const om = collectAplusImageResults(ok.prepared, omittedModel, new Map());
    check('이미지 omitted — 상자 없음 · 이유', om.ok && om.images[0].status === 'omitted' && om.images[0].box === null && om.images[0].reason !== null);
    const lost = collectAplusImageResults(ok.prepared, built.model, new Map());
    check('그려야 할 이미지가 DOM 에 없으면 실패(omitted 로 바꾸지 않음)', !lost.ok && lost.reason === 'image-failed' && lost.fieldPath === 'image');
  }
  check('bundleId 는 FE 전체 SHA 40자만(fe- 접두) · 그 밖은 null', aplusBundleId('a'.repeat(40)) === `fe-${'a'.repeat(40)}` && aplusBundleId('abc1234') === null && aplusBundleId(undefined) === null);
}

console.log('\n[26] A+ 공개 조회 응답 adapter(BE 제안 구조 · Mock) — 서버 ID · /blocks 연결 · appliedFit · 검사 상태 · 렌더 최신성 · 판 호환');
{
  const readMock = (n) => parseAplusApiMock(JSON.parse(read(`../lib/aplus/fixtures/mock/api-mock-${n}.json`).toString('utf8')));
  const BUNDLE_V = {
    specVersion: 'aplus-spec@2026-11-24.3',
    specSha256: sha(SPEC_PATH),
    designVersion: APLUS_DESIGN_SOURCE.version,
    designSha256: APLUS_DESIGN_SOURCE.sha256,
    compatibleSpecVersions: APLUS_DESIGN.compatibleSpecVersions,
    rendererVersion: APLUS_RENDERER_VERSION,
  };
  check('Mock 문서는 _mock 표시가 있어야 읽는다', parseAplusApiMock({ aplus: {} }) === null && readMock(1)?.notice.includes('Mock'));
  const m1 = readMock(1);
  const r1 = parseAplusPublicResult(m1.aplus);
  const c1 = checkAplusRenderCompatibility(readAplusJobVersions(m1.jobAplus), BUNDLE_V);
  const v1 = buildAplusPublicReviewModel(r1, spec, c1, m1.blocks);
  check('Mock-1 읽기 문제 없음 · 판 호환', r1.issues.length === 0 && c1.status === 'compatible', JSON.stringify([r1.issues, c1]));
  check('서버 ID 그대로(moduleId 문자열 · displayOrder 순)', r1.modules.map((m) => m.moduleId).join(',') === 'mod-mock-201,mod-mock-301,mod-mock-701');
  const g2 = v1.modules.find((m) => m.server.moduleId === 'mod-mock-201');
  check('칸 키 = 서버 moduleId·textSlotId', g2.fields[0].key === 'aplus:mmod-mock-201/tts-mock-2001' && aplusPublicReviewKey(7, 70) === 'aplus:m7/t70');
  check('모듈 이름은 규격 slots[position].name_ko', g2.displayName === spec.slots['2'].name_ko);
  check('칸 번호 = order 순 · 반복 항목은 itemIndex 자리(items[0~3].title)', g2.fields.map((f) => f.fieldPath).join(',') === 'headline,items[0].title,items[1].title,items[2].title,items[3].title');
  const built2 = buildAplusModule(spec, g2.module, g2.resolve);
  check('공개 모듈 → 기존 렌더러로 그림(2A ok · 항목 4개 순서 유지)', built2.status === 'ok' && g2.module.items.map((it) => it.title.text).join('|') === '+ Pores|+ Deep Elasticity|+ Stratum Corneum Pigmentation|+ Wrinkles & Lifting');
  const head = g2.fields[0];
  check('다중 출처 sourceBlockIds → /blocks 두 블록 원문·1차 번역 연결', head.sources.length === 2 && head.sources.every((x) => x.sourceStatus === 'linked') && head.sources[0].linked.sourceKo === '깊고 촘촘하게 흡수되어' && head.sources[1].linked.trans1 === 'Results beyond specialized skin treatments');
  check('/blocks 에 없는 블록 → 미확보(not-in-blocks) · 원문 지어내지 않음', g2.fields[3].sources[0].sourceStatus === 'missing' && g2.fields[3].sources[0].missingReason === 'not-in-blocks' && !g2.fields[3].sources[0].linked);
  const noBlocks = buildAplusPublicReviewModel(r1, spec, c1, null);
  check('/blocks 미수신 → 모든 출처 blocks-not-loaded', noBlocks.modules.flatMap((m) => m.fields.flatMap((f) => f.sources)).every((x) => x.sourceStatus === 'missing' && x.missingReason === 'blocks-not-loaded'));
  check('/blocks 블록 원문 쪽 신호는 블록 값 그대로', head.sources[1].linked.signals[0].code === 'prohibited_expression' && head.sources[0].linked.signals.length === 0);
  check('revision·edited·textOrigin 서버 값 유지', g2.fields[4].server.revision === 4 && g2.fields[4].server.edited === true && head.server.textOrigin === 'composed');
  const g3 = v1.modules.find((m) => m.server.moduleId === 'mod-mock-301');
  check('sourceBlockIds 비어 있는 칸 = 블록에서 오지 않은 문구', g3.fields[0].fromBlocks === false && g3.fields[0].sources.length === 0);
  check('check 상태 5종 중 settled 만 signals 최신(settled → 표시 · outdated → 숨김)', head.server.signalsCurrent && head.server.signals.length === 1 && g3.fields[2].server.check.state === 'outdated' && !g3.fields[2].server.signalsCurrent);
  check('check null 은 null 로 둔다(검사 정보 없음)', g2.fields[4].server.check === null && g3.fields[0].server.check === null);
  {
    const one = (patch, omitted = []) => parseAplusPublicResult({ ...m1.aplus, omittedPositions: omitted, modules: [{ ...m1.aplus.modules[0], ...patch }] });
    const modOf = (patch) => one(patch).modules[0];
    check('모듈 state ok·error 만 해석 · 원래 값 유지', modOf({ state: 'ok' }).state === 'ok' && modOf({ state: 'error' }).state === 'error' && modOf({ state: 'ready' }).state === null && modOf({ state: 'ready' }).rawState === 'ready' && modOf({ state: 'ready' }).issues.some((x) => x.startsWith('state ')));
    check('error 모듈을 제외로 바꾸지 않음(bucket 은 응답 값 · 없으면 null)', modOf({ state: 'error', bucket: 'include', revision: 3 }).bucket === 'include' && modOf({ state: 'error', bucket: 'include', revision: 3 }).revision === 3 && modOf({ state: 'error' }).bucket === null && one({ state: 'error' }).modules.length === 1);
    check('정상 모듈도 셀러가 제외할 수 있다(state 와 별개)', modOf({ state: 'ok', bucket: 'exclude' }).state === 'ok' && modOf({ state: 'ok', bucket: 'exclude' }).bucket === 'exclude');
    const om = one({}, [{ position: 5, reason: 'no_material' }, { position: 6, reason: 'other' }]);
    check('생략 사유 no_material 만 해석 · 모르는 값은 원래 문자열만', om.omittedPositions[0].reason === 'no_material' && om.omittedPositions[1].reason === null && om.omittedPositions[1].rawReason === 'other' && om.issues.some((x) => x.includes('omittedPositions(6)')));
    const origin = (v) => modOf({ texts: [{ ...m1.aplus.modules[0].texts[0], textOrigin: v }] }).texts[0];
    check('textOrigin compressed·composed 만 해석 · 모르는 값은 원래 문자열만', origin('compressed').textOrigin === 'compressed' && origin('composed').textOrigin === 'composed' && origin('seller').textOrigin === null && origin('seller').rawTextOrigin === 'seller');
  }
  const unk = parseAplusPublicResult({ ...m1.aplus, modules: [{ ...m1.aplus.modules[0], texts: [{ ...m1.aplus.modules[0].texts[0], check: { state: 'queued', inputKey: 'x' } }] }] });
  check('모르는 check.state → state null · rawState 보존 · 문제로 알림', unk.modules[0].texts[0].check.state === null && unk.modules[0].texts[0].check.rawState === 'queued' && unk.modules[0].issues.length === 1);
  const oldName = parseAplusPublicResult({ ...m1.aplus, modules: [{ ...m1.aplus.modules[0], texts: [{ ...m1.aplus.modules[0].texts[0], check: { status: 'settled', inputKey: 'x' } }] }] });
  check('검사 상태 필드는 BE 제안 check.state 만 읽음(status 는 읽지 않고 알림)', oldName.modules[0].texts[0].check.state === null && oldName.modules[0].issues.some((x) => x.includes('check.state')));
  check('inputKey 는 불투명 문자열 그대로', head.server.check.inputKey === 'ik-mock-a1');
  check('render.isCurrent 서버 값 그대로(true · false)', g2.server.renderIsCurrent === true && g3.server.renderIsCurrent === false && g3.server.hasRenderResult);
  check('overflow 는 render.result.overflow[textSlotId] boolean', head.server.overflow === true && g2.fields[1].server.overflow === false && g3.fields[2].server.overflow === true);
  // render(A11) — attempt{status, inputFingerprint} · result.inputFingerprint 가 지금 지문과 같을 때만 지금 입력의 결과
  check('render.attempt 읽기(status · inputFingerprint) · 없으면 null', r1.modules[1].render.attempt.status === 'running' && r1.modules[1].render.attempt.inputFingerprint === 'fp-mock-301-c' && r1.modules[0].render.attempt === null && r1.modules[0].render.hasAttempt === false);
  check('result 지문 = 지금 지문이면 지금 결과 · 다르면 이전 결과(overflowForInput)', head.server.overflowForInput === true && g3.fields[2].server.overflowForInput === false && r1.modules[1].render.resultMatchesInput === false);
  check('attempt pending · running 이면 재조회 · 그 밖(없음 · 끝남)은 멈춤', aplusRenderPolling(r1) === true && aplusRenderPolling(parseAplusPublicResult({ ...m1.aplus, modules: [m1.aplus.modules[0]] })) === false && aplusRenderPolling(parseAplusPublicResult({ ...m1.aplus, modules: [{ ...m1.aplus.modules[0], render: { ...m1.aplus.modules[0].render, attempt: { status: 'pending', inputFingerprint: 'x' } } }] })) === true && aplusRenderPolling(parseAplusPublicResult({ ...m1.aplus, modules: [{ ...m1.aplus.modules[0], render: { ...m1.aplus.modules[0].render, attempt: { status: 'failed', inputFingerprint: 'x' } } }] })) === false && aplusRenderPolling(null) === false);
  // Q-S-1 — 칸 규칙 검사: 진행 중만 확정을 막는다 · 실패 허용 · 미연결(null)·미등록(missing·outdated)은 FE 가 막지 않는다(서버 409)
  {
    const C = (state, inputKey = null) => ({ state, rawState: state, inputKey });
    check('Q-S-1 확정 차단 = in_progress 뿐', aplusCheckBlocksConfirm(C('in_progress')) && !aplusCheckBlocksConfirm(C('failed', 'k')) && !aplusCheckBlocksConfirm(C('missing')) && !aplusCheckBlocksConfirm(C('outdated', 'old')) && !aplusCheckBlocksConfirm(C('settled', 'k')) && !aplusCheckBlocksConfirm(null));
    check('Q-S-1 현재 결과 = settled·failed + inputKey 있음(없으면 어느 입력인지 몰라 현재로 보지 않음) · null 은 통과 아님', aplusCheckCurrent(C('settled', 'k')) && aplusCheckCurrent(C('failed', 'k')) && !aplusCheckCurrent(C('settled')) && !aplusCheckCurrent(C('outdated', 'old')) && !aplusCheckCurrent(null));
    const withCheck = (bucket, state) => parseAplusPublicResult({ ...m1.aplus, modules: [{ ...m1.aplus.modules[0], bucket, render: null, texts: m1.aplus.modules[0].texts.map((t, i) => ({ ...t, check: i === 0 ? { state, inputKey: null } : t.check })) }] });
    check('Q-S-1 포함 모듈 칸이 진행 중이면 재조회 · 제외 모듈 · 끝난 상태는 멈춤', aplusCheckPolling(withCheck('include', 'in_progress')) === true && aplusCheckPolling(withCheck('exclude', 'in_progress')) === false && aplusCheckPolling(withCheck('include', 'missing')) === false && aplusCheckPolling(null) === false);
  }
  check('render 시도 상태는 검수 모델에 그대로(확정 판단에 쓰지 않음)', g3.server.renderAttemptStatus === 'running' && g2.server.renderAttemptStatus === null);
  // 이미지(A11) — fieldPath · aiFit · cutout 문자열
  const img2 = built2.model.elements.find((e) => e.kind === 'image');
  check('A11 이미지 — fieldPath 로 칸 자리 · aiFit(cover) 로 그림', img2.objectFit === 'cover' && r1.modules[0].images[0].field === 'image' && r1.modules[0].images[0].itemIndex === null && r1.modules[0].images[0].cutout === 'none');
  const built3 = buildAplusModule(spec, g3.module, g3.resolve);
  check('A11 cutout done + aiFit cover → contain(디자인 imagePlacement 규칙) · resolver 가 서버 url', built3.model.elements.find((e) => e.kind === 'image').objectFit === 'contain' && g3.resolve('image', g3.module.image).kind === 'resolved');
  {
    const imgRaw = m1.aplus.modules[0].images[0];
    const withImages = (images, extra = {}) => parseAplusPublicResult({ ...m1.aplus, modules: [{ ...m1.aplus.modules[0], images, ...extra }] }).modules[0];
    const unknownPath = withImages([imgRaw, { ...imgRaw, imageSlotId: 'is-x', fieldPath: 'background' }]);
    const inU = aplusPublicRenderInput(unknownPath);
    check('이미지 칸이 아닌 fieldPath → 그리지 않는 칸으로 무시(모듈은 그림)', inU.ok && inU.skippedImages.some((x) => x.startsWith('background')) && unknownPath.issues.some((x) => x.includes('background')));
    const extraItem = withImages([imgRaw, { ...imgRaw, imageSlotId: 'is-y', fieldPath: 'items[7].image' }]);
    const inE = aplusPublicRenderInput(extraItem);
    check('이 모듈에 없는 항목의 이미지 → 무시(새 항목을 만들지 않음)', inE.ok && inE.value.module.items.length === 4 && inE.skippedImages.some((x) => x.startsWith('items[7].image')));
    check('width · height 는 파일 픽셀 그대로(슬롯 크기로 바꾸지 않음)', g2.module.image.bbox.w === 1200 && g2.module.image.bbox.h === 800);
    const excluded = withImages([imgRaw], { bucket: 'exclude' });
    check('제외 모듈의 이미지도 그대로 읽음', excluded.bucket === 'exclude' && excluded.images.length === 1 && excluded.images[0].url === imgRaw.url);
    check('cutout 모르는 값 → null · 문제로 알림', withImages([{ ...imgRaw, cutout: 'maybe' }]).images[0].cutout === null && withImages([{ ...imgRaw, cutout: 'maybe' }]).issues.some((x) => x.includes('cutout')));
  }
  check('check null · signals [] = 검사 미연결 — 통과로 보지 않음(signalsCurrent false)', g2.fields[4].server.check === null && g2.fields[4].server.signalsCurrent === false);
  // 선택 이미지(4A 인증 마크)에 appliedFit 이 없으면 그리지 않는다(정상 이미지·placeholder 로 그리지 않음 · 칸만 비고 모듈은 정상)
  const gs4aPub = {
    moduleId: 'm-4a', position: 4, displayOrder: 1, state: null, template: '4A', layout: 'default', mode: null, mirror: false, render: null, issues: [],
    texts: [{ textSlotId: 't1', field: 'headline', itemIndex: null, fieldPath: null, order: 1, text: mod('GS-01', 4).headline.text, textOrigin: null, sourceBlockIds: [], revision: 1, edited: false, layoutAdjust: null, check: null, signals: [] }],
    items: null,
    images: ['image', 'mark'].map((field) => ({ imageSlotId: `i-${field}`, field, itemIndex: null, fieldPath: field, url: field === 'mark' ? null : 'data:image/png;base64,AA', sha256: null, width: 100, height: 100, aiFit: 'contain', appliedFit: null, cutout: 'none' })),
  };
  const in4a = aplusPublicRenderInput(gs4aPub);
  const b4a = in4a.ok && buildAplusModule(spec, in4a.value.module, in4a.value.resolve);
  check('url 없는 선택 이미지(4A mark) → 그리지 않음 · 건너뛴 칸으로 알림 · 모듈은 정상', in4a.ok && in4a.skippedImages[0].startsWith('mark') && b4a.status === 'ok' && !b4a.model.elements.some((e) => e.kind === 'image' && e.field === 'mark'), JSON.stringify(in4a.ok ? in4a.skippedImages : in4a));
  check('url 없는 필수 이미지 → 규격 오류(7A · 개발 화면)', v1.invalidSlots.length === 1 && v1.invalidSlots[0].slot === 7 && v1.invalidSlots[0].reasons.some((x) => x.includes('image')));
  check('omittedPositions 사유 그대로', v1.omittedPositions.length === 1 && v1.omittedPositions[0].position === 5 && v1.omittedPositions[0].reason === 'no_material');
  // 로컬 수정은 서버 ID 키로
  const keyOf = aplusReviewKeyOf(g2);
  const edited = applyAplusTextEdits(g2.slot, g2.module, new Map([[g2.fields[2].key, 'EDITED']]), keyOf);
  check('로컬 수정 키 = 서버 ID 칸 키(items[1].title 만 바뀜)', edited.items[1].title.text === 'EDITED' && edited.items[0].title.text === '+ Pores');
  // 판
  const m2 = readMock(2);
  const c2 = checkAplusRenderCompatibility(readAplusJobVersions(m2.jobAplus), BUNDLE_V);
  const v2 = buildAplusPublicReviewModel(parseAplusPublicResult(m2.aplus), spec, c2, m2.blocks);
  check('디자인 판 불일치(.1) → mismatch · 모든 모듈 그리지 않음(대체 없음)', c2.status === 'mismatch' && v2.modules.length === 3 && v2.modules.every((m) => m.server.renderBlocked?.startsWith('판 불일치')));
  check('판 불일치여도 서버 isCurrent 는 그대로', v2.modules[0].server.renderIsCurrent === true && v2.modules[1].server.renderIsCurrent === false);
  check('판 정보 없음 → unknown(그리지 않음)', checkAplusRenderCompatibility(readAplusJobVersions({}), BUNDLE_V).status === 'unknown');
  check('렌더러 판만 달라도 mismatch', checkAplusRenderCompatibility({ ...readAplusJobVersions(m1.jobAplus), rendererVersion: 'aplus-renderer@fe-old' }, BUNDLE_V).status === 'mismatch');
  // 빈 결과
  const m3 = readMock(3);
  const r3 = parseAplusPublicResult(m3.aplus);
  check('결과 판 없음 → resultId null · 모듈·생략 0', r3.resultId === null && r3.modules.length === 0 && r3.omittedPositions.length === 0 && r3.issues.length === 0);
  const mixed = parseAplusPublicResult({ resultId: null, modules: m1.aplus.modules, omittedPositions: [] });
  check('resultId null 인데 모듈이 오면 결과 없음으로 보고 알림', mixed.modules.length === 0 && mixed.issues.length === 1);
  // 미확정 계약
  const adj = aplusPublicRenderInput({ ...r1.modules[0], texts: r1.modules[0].texts.map((t, i) => (i === 0 ? { ...t, layoutAdjust: { fontScale: 0.9 } } : t)) });
  check('layoutAdjust 값이 있으면 그리지 않음(미확정 계약)', !adj.ok && adj.reason.includes('layoutAdjust'));
  check('5A 인데 items 없음 → 그리지 않음(서버 최종 필드 대기)', !aplusPublicRenderInput({ ...r1.modules[0], template: '5A' }).ok);
  {
    // 5A 공개 모듈(DEV-2 chips 9개 문구 · 이미지 1개) — items 로 색 · 순서
    const five = dmod('DEV-2', 5);
    const raw5 = {
      moduleId: 'mod-5a', position: 5, displayOrder: 1, state: 'ok', bucket: 'include', revision: 0, template: '5A', layout: five.layout, mode: null, mirror: false, render: null,
      texts: five.items.map((it, i) => ({ textSlotId: `t5-${i}`, field: 'title', itemIndex: i, fieldPath: `items[${i}].title`, order: i + 1, text: it.title.text, sourceBlockIds: [], layoutAdjust: null, check: null, signals: [] })),
      images: [{ imageSlotId: 'i5-8', fieldPath: 'items[8].image', url: 'data:image/png;base64,AA', width: 64, height: 64, aiFit: 'cover', cutout: 'none' }],
      items: five.items.map((it, i) => ({ itemIndex: i, color: it.color })),
    };
    const p5 = parseAplusPublicResult({ resultId: 'r5', omittedPositions: [], modules: [raw5] }).modules[0];
    const in5 = aplusPublicRenderInput(p5);
    const b5 = in5.ok && buildAplusModule(spec, in5.value.module, in5.value.resolve);
    const sw5 = b5 && b5.status === 'ok' ? b5.model.elements.filter((e) => e.kind === 'swatch') : [];
    check('5A 공개 items → 그림 · 색 · 이미지만 있는 항목 · 순서 유지', p5.items.length === 9 && sw5.length === 9 && sw5[0].color === five.items[0].color && sw5[8].color === null && sw5[8].image !== null, JSON.stringify(in5.ok ? b5.status : in5));
    const bad5 = parseAplusPublicResult({ resultId: 'r5', omittedPositions: [], modules: [{ ...raw5, items: [{ itemIndex: 0, color: 'red' }] }] }).modules[0];
    check('5A items color 형식 오류 → 그리지 않음 · 문제로 알림', !aplusPublicRenderInput(bad5).ok && bad5.issues.some((x) => x.includes('color')));
    check('items 생략은 null · [] 와 구분', parseAplusPublicResult({ resultId: 'r5', omittedPositions: [], modules: [{ ...raw5, items: undefined }] }).modules[0].items === null && parseAplusPublicResult({ resultId: 'r5', omittedPositions: [], modules: [{ ...raw5, items: [] }] }).modules[0].items.length === 0);
  }
  const dup = parseAplusPublicResult({ ...m1.aplus, modules: [m1.aplus.modules[0], { ...m1.aplus.modules[0], displayOrder: 9 }] });
  check('moduleId·position 중복은 문제로 알림', dup.issues.some((x) => x.includes('moduleId')) && dup.issues.some((x) => x.includes('position')));
  // 모듈 유형명(N5 우측 검수 UI) — slots[position].name_ko 그대로 · position 은 구성 자리 · Module 번호와 별개 · 규격 판이 다르면 이름 없음
  {
    // 6B prose(GS-02 6번 자리 문구 · 이미지는 Mock) — 표시 순서 2 · 2A(position 2) 가 표시 순서 1
    const gs6 = mod('GS-02', 6);
    const img = m1.aplus.modules[0].images[0];
    const m6 = {
      moduleId: 'mod-pos6', position: 6, displayOrder: 2, state: 'ok', template: '6B', layout: gs6.layout, mode: gs6.mode, mirror: false, render: null,
      texts: [
        { textSlotId: 't6h', field: 'headline', itemIndex: null, order: 1, text: gs6.headline.text, sourceBlockIds: [], layoutAdjust: null, check: null, signals: [] },
        { textSlotId: 't6b', field: 'body', itemIndex: null, order: 2, text: gs6.body.text, sourceBlockIds: [], layoutAdjust: null, check: null, signals: [] },
      ],
      images: [{ ...img, imageSlotId: 'i6' }],
    };
    const m7 = { ...m1.aplus.modules[0], moduleId: 'mod-pos2', displayOrder: 1 };
    const r = parseAplusPublicResult({ resultId: 'r', omittedPositions: [{ position: 5, reason: 'x' }], modules: [m6, m7] });
    const v = buildAplusPublicReviewModel(r, spec, c1, []);
    const six = v.modules.find((m) => m.server.position === 6);
    check('표시 순서 2 · position 6 → Module 2 · 유형명은 slots[6].name_ko(「사용법·루틴」)', six && six.moduleNumber === 2 && six.displayName === spec.slots['6'].name_ko && spec.slots['6'].name_ko === '사용법·루틴');
    check('생략된 자리(5)가 있어도 position 은 그대로 · 이름은 position 기준', v.modules.map((m) => `${m.moduleNumber}:${m.server.position}:${m.displayName}`).join('|') === `1:2:${spec.slots['2'].name_ko}|2:6:${spec.slots['6'].name_ko}`, JSON.stringify([v.modules.map((m) => [m.moduleNumber, m.server.position, m.displayName]), v.invalidSlots]));
    const vMismatch = buildAplusPublicReviewModel(r, spec, c2, []);
    check('규격 판이 같고 디자인만 다르면 유형명은 그대로(이름은 규격에서만 온다)', c2.specMatches === true && vMismatch.modules.every((m) => m.displayName === spec.slots[String(m.server.position)].name_ko));
    const otherSpec = checkAplusRenderCompatibility({ ...readAplusJobVersions(m1.jobAplus), specVersion: 'aplus-spec@2099-01-01.1' }, BUNDLE_V);
    const vOther = buildAplusPublicReviewModel(r, spec, otherSpec, []);
    check('작업 규격 판이 FE 사본과 다르면 유형명 null(FE 사본 이름을 쓰지 않음)', otherSpec.specMatches === false && vOther.modules.every((m) => m.displayName === null));
    const rUnknown = parseAplusPublicResult({ resultId: 'r', omittedPositions: [], modules: [{ ...m7, moduleId: 'mod-pos9', position: 9 }] });

    const vUnknown = buildAplusPublicReviewModel(rUnknown, spec, c1, []);
    check('규격에 없는 position(9) → 모듈로 그리지 않고 규격 오류 · 이름을 만들지 않음', vUnknown.modules.length === 0 && vUnknown.invalidSlots[0]?.slot === 9);
    check('유형명은 렌더 모듈 값에 들어가지 않는다(결과물·내부 렌더 이미지와 분리)', !JSON.stringify(g2.module).includes(spec.slots['2'].name_ko));
  }
  check('AI fixture adapter 는 그대로(origin_block_keys 를 서버 ID 로 쓰지 않음)', plans['GS-02'].slots[0].module.headline.originBlockKeys[0].startsWith('GS-02_') && !v1.modules.some((m) => m.fields.some((f) => f.sources.some((x) => String(x.blockKey).startsWith('GS-')))));
}

console.log('\n[27] A+ B안 디자인 후보(candidates/ · 활성 판 아님) — 바꾼 값만 · 나머지는 .2 와 같음');
{
  const CAND_PATH = '../lib/aplus/design/candidates/aplus-design-candidate-b.json';
  const cand = JSON.parse(read(CAND_PATH).toString('utf8'));
  const cur = JSON.parse(findAplusDesignFile('aplus-design@2026-11-30.2').text);
  check('후보는 활성 판이 아니다 — 렌더러 판은 .2 그대로 · 생성물(내부 경로)에 후보 없음', APLUS_DESIGN_VERSION === 'aplus-design@2026-11-30.2' && cand.status === 'candidate' && !APLUS_DESIGN_FILES.some((f) => f.designVersion === cand.designVersion || f.path.includes('candidates/')));
  check('.2 파일 바이트 그대로(sha256 969b5d78…)', APLUS_DESIGN_SOURCE.sha256 === '969b5d78f030b243f726d9cc5ef838458e064beab0608e40a569394542b12db7');
  check('굵기 — 제목·항목 제목·라벨·번호·전후 라벨 700 · 본문·항목 설명 500 · 400·600·100·300·900 없음', JSON.stringify(cand.weight) === JSON.stringify({ headline: 700, item: 700, body: 500, pill: 700, number: 700, label: 700 }), JSON.stringify(cand.weight));
  // 자간 — 모든 글 스타일 자리: 메인 제목 −0.02 · 그 밖 −0.01 · 라벨(+0.16)·전후 비교 라벨(pill +0.08)은 기존 값
  const spacing = [];
  const walk = (v, path) => {
    if (v && typeof v === 'object') {
      if ('fontSize' in v) return spacing.push([path, v.letterSpacingEm]);
      for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
    }
  };
  walk(cand.templates, '');
  const strRef = Object.entries(cand.textStyles).filter(([k]) => k !== 'label');
  const badSpacing = [
    ...spacing.filter(([p, ls]) => (p === '4B.beforeAfter.label' ? ls !== undefined : ls !== (p.endsWith('.headline') ? -0.02 : -0.01))),
    ...strRef.filter(([, v]) => v.letterSpacingEm !== -0.02),
  ];
  check(`자간 — 글 스타일 ${spacing.length + strRef.length}곳: 제목 −0.02em · 부제·본문·항목 −0.01em`, badSpacing.length === 0, JSON.stringify(badSpacing));
  check('라벨 +0.16em · 전후 비교 라벨(pill) +0.08em 기존 값 유지', cand.textStyles.label.letterSpacingEm === 0.16 && cand.elements.pill.letterSpacingEm === 0.08 && cand.templates['4B'].beforeAfter.label.letterSpacingEm === undefined);
  check('6A·6B 번호 원 모두 24(단계 30→24 · 6A timeline 36→24) · 6A 단계 원 중심 = 사진 모서리 +15(기존 30 원 중심)', cand.templates['6A'].steps.numberSize === 24 && cand.templates['6B'].steps.numberSize === 24 && cand.templates['6A'].timeline.numberSize === 24 && cand.templates['6A'].steps.numberCenterOffset === 15 && cur.templates['6A'].steps.numberSize === 30 && cur.templates['6A'].steps.numberCenterOffset === undefined);
  // 실측 표(.2 = 표 대조 일치)와 같은 값 — 글자 크기·행간·정렬·최대 줄 수·누끼 배치 수치·테마
  const strip = (d) => JSON.parse(JSON.stringify(d.templates, (k, v) => (['letterSpacingEm', 'numberSize', 'numberCenterOffset', 'overlayPanel'].includes(k) ? undefined : v)));
  check('글자 크기·행간·정렬·최대 줄 수·간격 등 템플릿 나머지 값은 .2 와 같음', JSON.stringify(strip(cand)) === JSON.stringify(strip(cur)));
  check('행간 표 · 캔버스 · 장식 요소(번호 숫자 14 · 체크 · 화살표)는 .2 와 같음', JSON.stringify([cand.lineHeight, cand.canvas, cand.shape, cand.elements]) === JSON.stringify([cur.lineHeight, cur.canvas, cur.shape, cur.elements]));
  // 무채색 기본 테마(개발용 후보값) — 상품별 색이 없을 때. 초록 accent·서비스 주황 없음
  const th = cand.theme;
  check('무채색 후보 테마 — 배경 FFF · 보조 F5F5F5 · 텍스트 222 · 강조 666666 · 구분선 8C8C8C', th.bg === '#FFFFFF' && th.photoBg === '#F5F5F5' && th.cardBg === '#F5F5F5' && th.text === '#222222' && th.accent === '#666666' && th.accentText === '#666666' && th.timelineLine === '#8C8C8C' && th.onAccent === '#FFFFFF');
  const hexes = JSON.stringify(th).match(/#[0-9A-Fa-f]{6}/g) ?? [];
  check('테마에 유채색 없음(초록 #5B8C6A · 서비스 주황 없음)', hexes.every((h) => h.slice(1, 3) === h.slice(3, 5) && h.slice(3, 5) === h.slice(5, 7)), hexes.join());
  const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  // 흰 배경과 보조 배경(#F5F5F5 — 카드·사진 바탕) 양쪽에서 본다
  const textPairs = [[th.text, th.bg], [th.text, th.cardBg], [th.accentText, th.bg], [th.accentText, th.cardBg], [th.onAccent, th.accent]];
  check('대비 — 텍스트·라벨(강조)이 흰색·F5F5F5 위에서, 번호 숫자가 원 위에서 모두 4.5:1 이상', textPairs.every(([a, b]) => cr(a, b) >= 4.5), textPairs.map(([a, b]) => cr(a, b).toFixed(2)).join(' / '));
  check('timeline 연결선(비텍스트) — 흰색·F5F5F5 위에서 3:1 이상(WCAG 1.4.11)', cr(th.timelineLine, th.bg) >= 3 && cr(th.timelineLine, th.cardBg) >= 3, [cr(th.timelineLine, th.bg), cr(th.timelineLine, th.cardBg)].map((v) => v.toFixed(2)).join(' / '));
  const cd = cand.imagePlacement.cutoutDone;
  check('누끼 성공 contain · 투명 여백 유지 · 추가 패딩 0 · 가운데 — 크롭·누끼 실패는 appliedFit 그대로', cd.appliedFit === 'contain' && cd.keepTransparentMargin === true && cd.insetRatio === 0 && cd.objectPosition === '50% 50%' && cand.imagePlacement.crop.appliedFit === 'aiFit' && cand.imagePlacement.cutoutFailed.appliedFit === 'aiFit' && cand.imagePlacement.mirror === 'layoutOnly');
  // 1B 글 얹기 상자 — 후보 판에만 값(.1·.2 는 없음 → 활성 판 출력 그대로)
  check('1B 글 얹기 상자 값은 후보에만(규격 구역 · 모서리 6 · 배경 84%) · .2 에는 없음', JSON.stringify(cand.templates['1B'].overlayPanel) === JSON.stringify({ region: '글 얹기 상자', radius: 6, bgOpacityPercent: 84 }) && cur.templates['1B'].overlayPanel === undefined);
  const b1 = buildAplusModule(spec, { template: '1B', layout: 'default', mode: null, mirror: false, label: null, headline: { text: 'H', originBlockKeys: [] }, subheadline: null, body: { text: 'B', originBlockKeys: [] }, image: { sectionKey: 's', bbox: { x: 0, y: 0, w: 400, h: 400 }, fit: 'cover', cutoutRequested: false }, mark: null, items: [] });
  check('활성 판(.2) 1B 는 상자를 그리지 않는다(기존 출력 유지)', b1.status === 'ok' && !b1.model.elements.some((e) => e.kind === 'panel'), b1.status === 'ok' ? '' : `${b1.status}: ${b1.reason}`);
  // 후보 렌더 검증은 렌더러를 후보로 다시 불러와야 해서 별도 프로세스로 돈다(이 프로세스의 활성 판에는 영향 없음)
  let candidateRun = '';
  let candidateOk = false;
  try {
    candidateRun = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', fileURLToPath(new URL('./verify-aplus-design-candidate.mjs', import.meta.url))], { encoding: 'utf8' });
    candidateOk = /FAIL 0/.test(candidateRun);
  } catch (e) {
    candidateRun = String(e.stdout ?? e);
  }
  check(`후보 렌더 검증(verify-aplus-design-candidate.mjs) ${/결과: PASS \d+ \/ FAIL \d+/.exec(candidateRun)?.[0] ?? ''}`, candidateOk, candidateRun.split('\n').filter((l) => l.includes('FAIL ')).join(' | '));
  check('글꼴 500·700 만 · sha256 미확보는 null(추측 없음) · 서버 고정본 아님', JSON.stringify(cand.fonts.weightsUsed) === '[500,700]' && cand.fonts.files.length === 2 && cand.fonts.files.every((f) => f.sha256 === null && f.pinnedOnServer === false));
  check('후보의 모든 글 스타일 자리가 해석된다(굵기·줄 높이 이름)', (() => {
    try {
      const all = [];
      const w2 = (v) => { if (v && typeof v === 'object') { if ('fontSize' in v) all.push(v); else Object.values(v).forEach(w2); } else if (typeof v === 'string' && cand.textStyles[v]) all.push(v); };
      w2(cand.templates);
      return all.every((r) => resolveAplusDesignText(cand, r).fontSize > 0);
    } catch { return false; }
  })());
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
