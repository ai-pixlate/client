/**
 * A+ 조판 자동 조정용 FE 측정 입력(lib/aplus/typeset-input.ts) 순수 검증 — 개발 측정 경로 전용.
 * 실행: npm run verify:aplus-typeset-input
 */

import { readFileSync } from 'node:fs';

import { buildAplusModule } from '../lib/aplus/layout.ts';
import { aplusFlowLayout, aplusPillTextBox, aplusPillTextTop, aplusTypesetGraphics, aplusTypesetTexts, aplusVcenterTop } from '../lib/aplus/typeset-input.ts';

const spec = JSON.parse(readFileSync(new URL('../lib/aplus/spec/aplus-spec-2026-11-24.3.json', import.meta.url), 'utf8'));
let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ${detail}` : ''}`);
}
const t = (text) => ({ text, originBlockKeys: [] });
const img = { sectionKey: 's', bbox: { x: 0, y: 0, w: 400, h: 400 }, fit: 'cover', cutoutRequested: false };
const build = (template, layout, n = 0, over = {}) => {
  const r = buildAplusModule(spec, { template, layout, mode: null, mirror: false, label: t('our story'), headline: t('Headline'), subheadline: t('Sub'), body: t('Body'), image: img, mark: img, items: Array.from({ length: n }, (_, i) => ({ title: t(`T${i}`), body: t(`B${i}`), image: img, color: null })), ...over });
  if (r.status !== 'ok') throw new Error(`${template} ${layout}: ${r.reason}`);
  return r.model;
};
const byField = (list, f) => list.find((x) => x.field === f);

console.log('\n[1] 글 칸 · 스타일 8키');
const m2a = build('2A', 'default', 3);
const t2a = aplusTypesetTexts(m2a, 'Pretendard');
const h = byField(t2a, 'headline');
check('BE STYLE_KEYS 8키를 모두 채운다', ['fontFamily', 'fontWeight', 'fontSizePx', 'fontScale', 'fontColor', 'align', 'letterSpacingEm', 'lineHeightRatio'].every((k) => h.style[k] !== undefined));
check('모델 글 스타일 그대로(크기·굵기·행간) · 배율 1', h.style.fontSizePx === m2a.elements.find((e) => e.id === 'text:headline').style.fontSize && h.style.fontScale === 1 && h.box.x === 48);
check('글 칸 수 = 모델 글 요소 수(제목·본문·항목 3)', t2a.length === 5);
const m7a = build('7A', 'default');
const label = byField(aplusTypesetTexts(m7a, 'Pretendard'), 'label');
const labelUpper = m7a.elements.find((e) => e.id === 'text:label').style.uppercase;
check('대문자 변환 스타일이면 대문자 문구로, 아니면 그대로 넘긴다', label.text === (labelUpper ? 'OUR STORY' : 'our story'), `${labelUpper} ${label.text}`);
const upperModel = { ...m7a, elements: m7a.elements.map((e) => (e.id === 'text:label' ? { ...e, style: { ...e.style, uppercase: true } } : e)) };
check('uppercase=true → 측정 문구 대문자', byField(aplusTypesetTexts(upperModel, 'Pretendard'), 'label').text === 'OUR STORY');
const m4a = build('4A', 'default');
check('4A 제목은 상자 안 세로 가운데(vcenter) 배치', byField(aplusTypesetTexts(m4a, 'Pretendard'), 'headline').placement === 'vcenter');
check('세로 가운데 위치 = y + (h − 글 높이)/2(넘치면 위로도)', aplusVcenterTop({ x: 0, y: 64, w: 280, h: 72 }, 36) === 82 && aplusVcenterTop({ x: 0, y: 64, w: 280, h: 72 }, 108) === 46);

console.log('\n[2] 1A·3A 쌓는 글 칸');
const m1a = build('1A', 'default', 0, { label: t('BRAND') });
const flow = m1a.elements.find((e) => e.kind === 'flow');
const f1a = aplusTypesetTexts(m1a, 'Pretendard');
check('flow 안 글 4개가 flow 배치로 나온다', f1a.length === 4 && f1a.every((x) => x.placement === 'flow' && x.flowSlot !== null));
const heights = { label: 14.4, headline: 38.4, subheadline: 21.6, body: 69.6 };
const lay = aplusFlowLayout(flow, heights);
check('라벨 고정 높이 · 제목 최소 높이 · 칸 사이 간격으로 쌓는다(실측표 1A default y 60·86·142·176)', lay.slots.map((s) => Math.round(s.y * 10) / 10).join() === '60,86,142,176', JSON.stringify(lay.slots));
const longHead = aplusFlowLayout(flow, { ...heights, headline: 76.8 });
check('제목이 2줄이면 아래 칸이 늘어난 만큼 내려간다', Math.round((longHead.slots[2].y - lay.slots[2].y) * 100) / 100 === Math.round((76.8 - Math.max(flow.slots[1].minHeight, 38.4)) * 100) / 100);
const mv = build('1A', 'vcenter', 0, { label: t('BRAND') });
const fv = mv.elements.find((e) => e.kind === 'flow');
const lv = aplusFlowLayout(fv, heights);
check('vcenter: 묶음을 자리 안 세로 가운데로(위아래 여백 같음)', Math.abs(lv.offset * 2 + lv.total - fv.box.h) < 1e-9 && lv.slots[0].y === fv.box.y + lv.offset);
check('글이 있는데 높이를 못 재면 위치를 만들지 않는다', aplusFlowLayout(flow, { ...heights, body: null }) === null);
check('빈 칸(글 없음)은 0 높이로 자리만 남긴다', aplusFlowLayout({ ...flow, slots: flow.slots.map((s) => (s.key === 'subheadline' ? { ...s, text: null } : s)) }, heights).slots[2].h === flow.slots[2].minHeight);

console.log('\n[3] 사진 · 장식 · 글 상자 구역');
const g2a = aplusTypesetGraphics(spec, m2a);
check('2A: 사진 구역 · 큰 사진 = photo, 체크 원 3 = decoration', g2a.filter((g) => g.kind === 'photo').map((g) => g.id).join() === 'zone,image:image' && g2a.filter((g) => g.kind === 'decoration').length === 3);
const m1b = build('1B', 'default');
const g1b = aplusTypesetGraphics(spec, m1b);
check('1B: 사진은 장애물 아님 · 글 상자 구역 56,70,420,140', g1b.length === 1 && g1b[0].kind === 'text_area' && [g1b[0].box.x, g1b[0].box.y, g1b[0].box.w, g1b[0].box.h].join() === '56,70,420,140');
const g1bm = aplusTypesetGraphics(spec, build('1B', 'default', 0, { mirror: true }));
check('1B mirror: 글 상자 구역 x 494(=970−56−420)', g1bm[0].box.x === 494);
const m6b = build('6B', 'default', 3);
check('6B: 번호 원 3 = decoration', aplusTypesetGraphics(spec, m6b).filter((g) => g.kind === 'decoration').length === 3);
const m6a = build('6A', 'default', 3);
check('6A: 화살표 · 번호 = decoration, 항목 사진 = photo', aplusTypesetGraphics(spec, m6a).filter((g) => g.id.startsWith('arrow')).length === 2 && aplusTypesetGraphics(spec, m6a).some((g) => g.kind === 'photo' && g.id.startsWith('image:items')));
check('4A: 인증 마크는 photo', aplusTypesetGraphics(spec, m4a).some((g) => g.id === 'image:mark' && g.kind === 'photo'));

console.log('\n[5] 4B 전후 라벨 알약 — 측정 대상(빼지 않음)');
const m4b = build('4B', 'default', 2, { mode: 'before_after', label: null, subheadline: null, body: null, image: null, mark: null, items: [0, 1].map((i) => ({ title: t(i ? 'after use' : 'Before Use'), body: null, image: img, color: null })) });
const p4b = aplusTypesetTexts(m4b, 'Pretendard').filter((x) => x.placement === 'pill');
check('items[0].title · items[1].title 둘 다 pill 글 칸(측정 제외 아님)', p4b.map((x) => x.field).join() === 'items[0].title,items[1].title' && p4b.every((x) => x.unsupported === null));
check('알약 문구는 대문자(렌더러 textTransform 과 같다)', p4b[1].text === 'AFTER USE');
check('알약 자간 0.08em · 안쪽 여백 12/3 · 13px · 굵기 = 디자인 판', p4b[0].style.letterSpacingEm === 0.08 && p4b[0].pill.paddingX === 12 && p4b[0].pill.paddingY === 3 && p4b[0].style.fontSizePx === 13);
const slot = p4b[0].box;
check('슬롯 상자는 고정 376×28(넘침 판정 기준)', slot.w === 376 && slot.h === 28);
const area = aplusPillTextBox(slot, p4b[0].pill);
check('글 자리 = 슬롯 좌우 12 안쪽(폭 352)', area.x === slot.x + 12 && area.w === 352);
check('글 위끝 = 슬롯 아래 − 3 − 글 높이(아래 붙임)', aplusPillTextTop(slot, 15.6, p4b[0].pill) === slot.y + slot.h - 3 - 15.6);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
