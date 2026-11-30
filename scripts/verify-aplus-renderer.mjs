/**
 * A+ 렌더러 1차 순수 검증 — lib/aplus(spec · plan-adapter · layout · diagnostics).
 * 고정 규격 사본과 AI 7칸 구성 fixture(GS-01~03)를 그대로 읽는다.
 *
 * 실행: npm run verify:aplus
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { aplusCharCounts, aplusCharDiagnostics, aplusImageDiagnostics, aplusVisualDiagnostics } from '../lib/aplus/diagnostics.ts';
import { APLUS_CANVAS, NO_APLUS_IMAGES, aplusTextElements, buildAplusModule, fitAplusRect, resolveAplusImageFit } from '../lib/aplus/layout.ts';
import { adaptAplusPlan, checkAplusModuleAgainstSpec } from '../lib/aplus/plan-adapter.ts';
import { APLUS_SPEC_VERSION, countAplusChars, getAplusTemplate, resolveAplusCharLimits } from '../lib/aplus/spec.ts';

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

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
