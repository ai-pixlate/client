/**
 * A+ 4A·7A vcenter 묶음 세로 가운데(lib/aplus/vcenter.ts · typeset-measure.ts · layout.ts 개발 경로 변형) 순수 검증.
 * 측정기는 가짜(글 길이로 줄 수를 정하는 결정적 측정기)다 — 실제 글꼴 측정은 브라우저 검증(e2e/aplus-dev-screens.spec.ts)이 한다.
 * 실행: npm run verify:aplus-vcenter
 */

import { readFileSync } from 'node:fs';

import { buildAplusModule } from '../lib/aplus/layout.ts';
import { measureAplusText, resolveAplusVcenter } from '../lib/aplus/typeset-measure.ts';
import { aplusTypesetTexts } from '../lib/aplus/typeset-input.ts';
import { APLUS_VCENTER_DEV_CASES } from '../lib/aplus/vcenter-dev-cases.ts';
import { APLUS_VCENTER_MARGIN, planAplusVcenter } from '../lib/aplus/vcenter.ts';

const spec = JSON.parse(readFileSync(new URL('../lib/aplus/spec/aplus-spec-2026-11-24.3.json', import.meta.url), 'utf8'));
let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ${detail}` : ''}`);
}
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;

/** 가짜 측정기 — 글자당 0.55em 폭으로 줄 수를 정하고 ink 는 줄 상자 안쪽(위 0.2em · 아래 0.25em 안)이다 */
function fakeMeasurer({ failHeight = false, failMeasure = false } = {}) {
  const height = (input) => {
    if (failHeight || !input.text.trim()) return null;
    const fs = input.serverStyle.fontSizePx;
    const n = Math.max(1, Math.ceil((input.text.length * fs * 0.55) / input.bbox.width));
    return n * fs * input.serverStyle.lineHeightRatio;
  };
  return {
    measureTextHeight: height,
    measure(input) {
      if (failMeasure) return { ok: false, reason: 'glyph-fallback', detail: 'fake' };
      const fs = input.serverStyle.fontSizePx;
      const th = height(input);
      const { x, y, width } = input.bbox;
      return { ok: true, lines: [{ text: input.text, rect: { left: x, top: y, right: x + width, bottom: y + th } }], ink: { left: x, top: y + fs * 0.2, right: x + width * 0.9, bottom: y + th - fs * 0.25 } };
    },
    dispose() {},
  };
}
const caseModule = (id) => APLUS_VCENTER_DEV_CASES.find((c) => c.id === id).module;
const dev = (m) => buildAplusModule(spec, m, undefined, { devVariants: true });

console.log('\n[1] 묶음 계산(planAplusVcenter)');
const p = planAplusVcenter([{ id: 'a', top: 40, bottom: 80 }, { id: 'b', top: 100, bottom: 180 }], 300);
check('groupTop 40 · groupBottom 180 · 높이 140 · 가운데 110', p.groupTop === 40 && p.groupBottom === 180 && p.groupHeight === 140 && p.groupCenter === 110);
check('idealDeltaY = 150 − 110 = 40 · 그대로 적용', p.idealDeltaY === 40 && p.deltaY === 40 && p.status === 'ok');
check('이동 뒤 묶음 가운데 = 150 · 여백 부족 0', near(p.groupCenter + p.deltaY, 150) && p.marginShortfall.top === 0 && p.marginShortfall.bottom === 0);
const exact = planAplusVcenter([{ id: 'a', top: 0, bottom: 252 }], 300);
check('높이 정확히 252 → ok · 위 24 · 아래 276', exact.status === 'ok' && exact.groupTop + exact.deltaY === 24 && exact.groupBottom + exact.deltaY === 276);
const tall = planAplusVcenter([{ id: 'a', top: 10, bottom: 290.5 }], 300);
check('높이 280.5 > 252 → too_tall(성공 아님)', tall.status === 'too_tall');
check('too_tall: 가운데에 두고 여백 부족을 위·아래로 남긴다', near(tall.groupCenter + tall.deltaY, 150) && near(tall.marginShortfall.top, 14.25) && near(tall.marginShortfall.bottom, 14.25));
check('측정 실패(null) → unmeasurable · deltaY null', planAplusVcenter(null, 300).status === 'unmeasurable' && planAplusVcenter(null, 300).deltaY === null);
check('묶음 요소 없음 · NaN · 아래끝 < 위끝 → unmeasurable', [planAplusVcenter([], 300), planAplusVcenter([{ id: 'a', top: Number.NaN, bottom: 1 }], 300), planAplusVcenter([{ id: 'a', top: 5, bottom: 1 }], 300)].every((r) => r.status === 'unmeasurable'));
check('상하 여백 상수 24', APLUS_VCENTER_MARGIN === 24);

console.log('\n[2] 개발 경로 변형 · 운영 비활성');
const base4A = caseModule('4A-1line');
check('기본 호출(운영 · 내부 렌더 경로)은 4A·7A vcenter 를 그리지 않는다', buildAplusModule(spec, base4A).status === 'not_implemented' && buildAplusModule(spec, caseModule('7A')).status === 'not_implemented');
const m4 = dev(base4A).model;
check('devVariants → 4A vcenter 묶음 = 제목 · 본문', m4.vcenterGroup.members.join() === 'text:headline,text:body');
const m4mark = dev(caseModule('4A-mark')).model;
check('인증 마크 데이터가 있어도 묶음에 넣지 않는다(마크는 규격 자리 그대로)', !m4mark.vcenterGroup.members.includes('image:mark') && m4mark.elements.find((e) => e.id === 'image:mark').box.y === 48);
const m7 = dev(caseModule('7A')).model;
check('7A vcenter 묶음 = 라벨 · 제목 · 본문', m7.vcenterGroup.members.join() === 'text:label,text:headline,text:body');
const m7noBody = dev({ ...caseModule('7A'), body: null }).model;
check('빈 칸은 묶음에서 뺀다(실제로 그려지는 요소만)', m7noBody.vcenterGroup.members.join() === 'text:label,text:headline');
const d4 = buildAplusModule(spec, { ...base4A, layout: 'default' }).model;
check('default 배치는 그대로(묶음 없음 · devVariants 와 무관하게 같은 상자)', !d4.vcenterGroup && JSON.stringify(dev({ ...base4A, layout: 'default' }).model.elements) === JSON.stringify(d4.elements));
check('vcenter 상자(이동 전) = default 상자 — 가로·크기 그대로, 세로만 deltaY 로 옮긴다', JSON.stringify(m4.elements.map((e) => e.box)) === JSON.stringify(d4.elements.map((e) => e.box)));
const m4m = dev(caseModule('4A-1line-mirror')).model;
check('mirror: 글 묶음 x = 일반 + 485, 사진 구역 0 — 세로 계산과 무관', m4m.elements.find((e) => e.id === 'text:headline').box.x === m4.elements.find((e) => e.id === 'text:headline').box.x + 485 && m4m.elements.find((e) => e.id === 'zone').box.x === 0);

console.log('\n[3] 측정 → 이동(resolveAplusVcenter · measureAplusText, 가짜 측정기)');
const fm = fakeMeasurer();
const plan4 = resolveAplusVcenter(fm, m4, 'Pretendard');
check('4A: ok · 묶음 가운데가 150 으로', plan4.status === 'ok' && near(plan4.groupCenter + plan4.deltaY, 150));
const texts4 = aplusTypesetTexts(m4, 'Pretendard');
const after = texts4.map((t) => measureAplusText(fm, t, 970, { dy: plan4.deltaY }));
const inkTop = Math.min(...after.map((r) => r.ink.top));
const inkBottom = Math.max(...after.map((r) => r.ink.bottom));
check('이동 뒤 측정 ink 묶음의 가운데 = 150 · 위·아래 여백 ≥ 24', near((inkTop + inkBottom) / 2, 150, 1e-9) && inkTop >= 24 && inkBottom <= 276);
const before = texts4.map((t) => measureAplusText(fm, t, 970));
check('요소 사이 간격 유지(모든 요소 같은 deltaY)', after.every((r, i) => near(r.top - before[i].top, plan4.deltaY)));
check('제목은 상자 안 세로 가운데 배치를 유지(이동만 더함)', texts4[0].placement === 'vcenter' && near(after[0].top, before[0].top + plan4.deltaY));
const lines = (id) => {
  const m = dev(caseModule(id)).model;
  const t = aplusTypesetTexts(m, 'Pretendard').find((x) => x.field === 'headline');
  return Math.round(fm.measureTextHeight({ text: t.text, bbox: { width: t.box.w }, serverStyle: t.style }) / (t.style.fontSizePx * t.style.lineHeightRatio));
};
// 실제 줄 수(1 · 2 · 여러 줄)는 글꼴 측정이라 브라우저 검증이 본다 — 여기서는 사례 순서대로 줄이 늘어나는지만 본다
check('4A 제목 사례 1줄 ≤ 2줄 < 여러 줄 순서로 줄이 늘어난다(가짜 측정)', lines('4A-1line') <= lines('4A-2line') && lines('4A-2line') < lines('4A-many'), `${lines('4A-1line')} ${lines('4A-2line')} ${lines('4A-many')}`);
check('4A 여러 줄도 줄이지 않고 계획(ok 또는 too_tall)', ['ok', 'too_tall'].includes(resolveAplusVcenter(fm, dev(caseModule('4A-many')).model, 'Pretendard').status));
const plan7 = resolveAplusVcenter(fm, m7, 'Pretendard');
check('7A 라벨·제목·본문 묶음 → ok · 가운데 150', plan7.status === 'ok' && near(plan7.groupCenter + plan7.deltaY, 150));
const plan7m = resolveAplusVcenter(fm, dev(caseModule('7A-mirror')).model, 'Pretendard');
check('mirror 여도 deltaY 같다(세로만)', near(plan7m.deltaY, plan7.deltaY));
const planTall = resolveAplusVcenter(fm, dev(caseModule('7A-too-tall')).model, 'Pretendard');
check('7A 긴 본문 → too_tall(배치 실패 기록) · 여백 부족 > 0', planTall.status === 'too_tall' && planTall.marginShortfall.top + planTall.marginShortfall.bottom > 0);
check('글 높이를 못 재면 unmeasurable(가짜 좌표 없음)', resolveAplusVcenter(fakeMeasurer({ failHeight: true }), m4, 'Pretendard').status === 'unmeasurable');
check('ink 측정 실패(글리프 대체 등)도 unmeasurable', resolveAplusVcenter(fakeMeasurer({ failMeasure: true }), m4, 'Pretendard').status === 'unmeasurable');
check('묶음 없는 모델(default)은 계획 없음(null)', resolveAplusVcenter(fm, d4, 'Pretendard') === null);

console.log('\n[4] 제목 밑줄 장식(현재 판에는 없음 — 생기면 상자로 묶음 경계에 넣는다)');
const deco = { kind: 'line', id: 'deco:headline-underline', box: { x: 56, y: 250, w: 60, h: 4 } };
const withDeco = { ...m4, elements: [...m4.elements, deco], vcenterGroup: { members: [...m4.vcenterGroup.members, deco.id] } };
const planDeco = resolveAplusVcenter(fm, withDeco, 'Pretendard');
check('장식 아래끝 254 가 묶음 아래끝이 된다', planDeco.groupBottom === 254 && planDeco.status === 'ok');
check('장식 포함 묶음도 가운데 150', near(planDeco.groupCenter + planDeco.deltaY, 150));
const missing = { ...m4, vcenterGroup: { members: [...m4.vcenterGroup.members, 'deco:none'] } };
check('묶음 요소가 모델에 없으면 unmeasurable', resolveAplusVcenter(fm, missing, 'Pretendard').status === 'unmeasurable');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
