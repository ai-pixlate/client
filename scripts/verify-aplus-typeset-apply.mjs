/**
 * A+ 자동 조판 적용 · 조판 측정 계약 — 순수 규칙 검증(브라우저 불필요). 실행: npm run verify:aplus-typeset-apply
 * 줄바꿈 렌더 문구(AI collapse_breaks 와 같은 결과인지 python3 로 대조) · 셀러 → 자동 → 템플릿 적용 · C-1 저장 의미 ·
 * 측정 요청 검증(lib/aplus/measure-contract.ts) · 시험값 적용 · 칸별 응답 상태(measured · failed · excluded).
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import {
  aplusAdjustStart,
  aplusAppliedToRenderLayout,
  aplusLayoutDraftPatchFor,
  aplusRenderText,
  applyAplusRenderTexts,
  readAplusAutoAdjust,
  resolveAplusAppliedLayout,
} from '../lib/aplus/applied-layout.ts';
import { buildAplusModule } from '../lib/aplus/layout.ts';
import { APLUS_AUTO_ADJUST_RELEASED, APLUS_LIVE_SERVER_RELEASED, APLUS_SLOT_C1_RELEASED } from '../lib/aplus/live-release.ts';
import { aplusContinueDraft, aplusDraftForSellerLayout, aplusDraftPatch, aplusSellerLayoutOf, sameAplusSellerLayout } from '../lib/aplus/live-history.ts';
import { aplusLayoutDraftPatch } from '../lib/aplus/live-review.ts';
import { EMPTY_N5_HISTORY, commitRedo, commitUndo, peekRedo, peekUndo, pushCommitted } from '../lib/n5/history.ts';
import {
  aplusMeasureBaseStyles,
  applyAplusMeasureTrials,
  checkAplusMeasureTrialStyles,
  collectAplusMeasureTexts,
  parseAplusTextPath,
  prepareAplusMeasure,
} from '../lib/aplus/measure-contract.ts';
import { checkAplusSlotBox, mergeAplusSlotLayout, planAplusSlotSave } from '../lib/aplus/slot-save.ts';
import { aplusTypesetStyle } from '../lib/aplus/typeset-input.ts';
import { N5_FONT_SCALE_STEP, effectiveFontSize, nextUserScale } from '../lib/n5/layout-edit.ts';

const spec = JSON.parse(readFileSync(new URL('../lib/aplus/spec/aplus-spec-2026-11-24.3.json', import.meta.url), 'utf8'));
let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ${detail}` : ''}`);
}
const boxOf = (b) => {
  const c = checkAplusSlotBox(b);
  return c.kind === 'ok' ? c.box : null;
};

console.log('\n[1] 줄바꿈 렌더 문구 — AI collapse_breaks 와 같은 결과');
const CASES = [
  'Line one\nLine two',
  'A \r\n  B',
  'A\rB',
  'A B',
  'A B',
  'A\t\n\tB',
  'A\n\nB',
  'Keep \nNBSP',
  'NBSP stays',
  'narrow \nNBSP',
  '\nlead and trail\n',
  'no break',
  '',
];
const py = spawnSync('python3', ['-I', '-c', [
  'import json, re, sys',
  // server pipeline/handoff/typeset_adjust.py (typeset-adjust/5) 의 _BREAK 그대로
  '_BREAK = re.compile(r"[ \\t]*(?:\\r\\n|\\r|\\n|\\u2028|\\u2029)[ \\t]*")',
  'print(json.dumps([_BREAK.sub(" ", t) for t in json.load(sys.stdin)]))',
].join('\n')], { input: JSON.stringify(CASES), encoding: 'utf8' });
if (py.status === 0) {
  const ai = JSON.parse(py.stdout);
  CASES.forEach((c, i) => check(`AI 와 같다 ${JSON.stringify(c)}`, aplusRenderText(c, true) === ai[i], `${JSON.stringify(aplusRenderText(c, true))} ≠ ${JSON.stringify(ai[i])}`));
} else {
  check('python3 로 AI 정규식 대조', false, py.stderr);
}
check('NBSP(U+00A0)는 남긴다', aplusRenderText('Keep \nNBSP', true) === 'Keep  NBSP');
check('연속 개행은 개행마다 공백 하나(AI 와 같음)', aplusRenderText('A\n\nB', true) === 'A  B');
check('lineBreakApplied=false 면 그대로', aplusRenderText('A\nB', false) === 'A\nB');
const original = 'A\nB';
aplusRenderText(original, true);
check('원문 문자열은 바뀌지 않는다', original === 'A\nB');

const m2a = (() => {
  const t = (text) => ({ text, originBlockKeys: [] });
  const r = buildAplusModule(spec, { template: '2A', layout: 'default', mode: null, mirror: false, label: null, headline: t('Head\nline'), subheadline: null, body: null, image: null, mark: null, items: [0, 1, 2].map((i) => ({ title: t(`T${i}\nX`), body: null, image: null, color: null })) }, () => ({ kind: 'missing' }), { tolerateEmptyRequired: true });
  if (r.status !== 'ok') throw new Error(r.reason);
  return r.model;
})();
const rt = applyAplusRenderTexts(m2a, new Set(['headline']));
const textOf = (m, field) => m.elements.find((e) => e.kind === 'text' && e.field === field)?.text;
check('렌더 모델: 고른 칸만 줄바꿈 조정', textOf(rt, 'headline') === 'Head line' && textOf(rt, 'items[0].title') === 'T0\nX');
check('렌더 모델: 원래 모델은 그대로', textOf(m2a, 'headline') === 'Head\nline');

console.log('\n[2] 적용 우선순위 — 셀러 → 자동 → 템플릿(항목별 · 배율은 대체)');
const AUTO = { box: { x: 10, y: 10, w: 200, h: 40 }, fontScale: 0.9, lineBreakApplied: true };
const SELLER_BOX = { x: 20, y: 20, w: 300, h: 50 };
const r1 = resolveAplusAppliedLayout({ box: null, fontScale: 1.1 }, AUTO);
check('30px · 자동 0.9 · 셀러 1.1 → 33px(곱하지 않음 · 29.7 아님)', Math.abs(effectiveFontSize(30, r1.fontScale) - 33) < 1e-9 && r1.source.fontScale === 'seller', String(effectiveFontSize(30, r1.fontScale)));
check('셀러 배율 없음 → 자동 0.9 → 27px', resolveAplusAppliedLayout({ box: SELLER_BOX, fontScale: null }, AUTO).fontScale === 0.9);
check('셀러 상자 + 자동 배율 — 항목별로 따로', (() => {
  const r = resolveAplusAppliedLayout({ box: SELLER_BOX, fontScale: null }, AUTO);
  return r.box === SELLER_BOX && r.fontScale === 0.9 && r.source.box === 'seller' && r.source.fontScale === 'auto';
})());
check('자동 상자 + 셀러 배율', (() => {
  const r = resolveAplusAppliedLayout({ box: null, fontScale: 1.2 }, AUTO);
  return r.box === AUTO.box && r.fontScale === 1.2;
})());
check('셀러 1.0 은 자동값을 대체(1.0 으로 고정)', resolveAplusAppliedLayout({ box: null, fontScale: 1 }, AUTO).fontScale === 1);
check('셀러 null = 해제 → 자동', resolveAplusAppliedLayout(null, AUTO).fontScale === 0.9 && resolveAplusAppliedLayout(null, AUTO).box === AUTO.box);
check('값 없음 → 템플릿(상자 null · 배율 1)', (() => {
  const r = resolveAplusAppliedLayout(null, null);
  return r.box === null && r.fontScale === 1 && r.source.box === 'base' && !r.lineBreakApplied;
})());
check('줄바꿈은 자동값만 따른다(셀러 조정이 지우지 않는다)', resolveAplusAppliedLayout({ box: SELLER_BOX, fontScale: 1.1 }, AUTO).lineBreakApplied === true);
check('렌더 입력: 기본값뿐이면 null', aplusAppliedToRenderLayout(resolveAplusAppliedLayout(null, null)) === null);
check('렌더 입력: 자동 0.9 → {box:null, fontScale:0.9}', JSON.stringify(aplusAppliedToRenderLayout(resolveAplusAppliedLayout(null, { box: null, fontScale: 0.9, lineBreakApplied: false }))) === '{"box":null,"fontScale":0.9}');
check('렌더 입력: 셀러 1.0 이 자동 0.9 를 이기면 배율 null(=1 — 기본 크기)', JSON.stringify(aplusAppliedToRenderLayout(resolveAplusAppliedLayout({ box: null, fontScale: 1 }, { box: AUTO.box, fontScale: 0.9, lineBreakApplied: false }))) === JSON.stringify({ box: AUTO.box, fontScale: null }));

console.log('\n[3] autoAdjust 읽기');
check('null · 없음 → null', readAplusAutoAdjust(null, boxOf) === null && readAplusAutoAdjust(undefined, boxOf) === null);
check('원본 규격 모양 {fontScale, lineBreakApplied}(상자 없음)', JSON.stringify(readAplusAutoAdjust({ fontScale: 0.9, lineBreakApplied: false }, boxOf)) === '{"box":null,"fontScale":0.9,"lineBreakApplied":false}');
check('A+ 권장안 모양 {box, fontScale, lineBreakApplied}', readAplusAutoAdjust(AUTO, boxOf)?.box?.w === 200);
check('모르는 키 → 형식 오류(그리지 않음)', readAplusAutoAdjust({ fontScale: 0.9, extra: 1 }, boxOf) === undefined);
check('캔버스 밖 상자 · 0 배율 · 문자열 줄바꿈 → 형식 오류', readAplusAutoAdjust({ box: { x: 900, y: 0, w: 200, h: 10 } }, boxOf) === undefined && readAplusAutoAdjust({ fontScale: 0 }, boxOf) === undefined && readAplusAutoAdjust({ lineBreakApplied: 'yes' }, boxOf) === undefined);

console.log('\n[4] 셀러 조정 저장 의미 — 현행(legacy) · C-1');
const DEF = { x: 48, y: 30, w: 400, h: 60 };
const autoOnly = { box: null, fontScale: 0.9, lineBreakApplied: false };
const startAuto = aplusAdjustStart(resolveAplusAppliedLayout(null, autoOnly), DEF);
check('조작 시작값 = 적용값(자동 0.9 · 기본 상자)', startAuto.fontScale === 0.9 && startAuto.bbox.x === 48);
const legacy1 = aplusLayoutDraftPatchFor('legacy', { bbox: DEF, fontScale: 1 }, null, DEF, startAuto);
check('legacy: 1.0 → null(현행 서버 정규화) · 기본 상자 → null', legacy1.fontScale === null && legacy1.box === null);
check('legacy 는 기존 aplusLayoutDraftPatch 와 같다', JSON.stringify(legacy1) === JSON.stringify(aplusLayoutDraftPatch({ bbox: DEF, fontScale: 1 }, null, DEF)));
const c1a = aplusLayoutDraftPatchFor('c1', { bbox: DEF, fontScale: 1 }, null, DEF, startAuto);
check('C-1: 자동 0.9 → 셀러 1.0 은 1.0 으로 보낸다(null 과 다름)', c1a.fontScale === 1 && !('box' in c1a), JSON.stringify(c1a));
const c1b = aplusLayoutDraftPatchFor('c1', { bbox: { ...DEF }, fontScale: 0.9 }, null, DEF, startAuto);
check('C-1: 시작값 그대로면 보내지 않는다(생략 = 유지)', Object.keys(c1b).length === 0);
const autoBoxStart = aplusAdjustStart(resolveAplusAppliedLayout(null, { box: { x: 60, y: 30, w: 300, h: 60 }, fontScale: null, lineBreakApplied: false }), DEF);
const c1c = aplusLayoutDraftPatchFor('c1', { bbox: { ...DEF }, fontScale: 1 }, null, DEF, autoBoxStart);
check('C-1: 자동 상자 → 기본 상자로 되돌리면 기본 상자를 명시로 보낸다', c1c.box?.x === 48 && c1c.box?.w === 400 && !('fontScale' in c1c));
const legacy2 = aplusLayoutDraftPatchFor('legacy', { bbox: { ...DEF }, fontScale: 1 }, null, DEF, autoBoxStart);
check('legacy: 같은 조작은 null(자동 상자로 돌아간다 — 현행 한계)', legacy2.box === null);
const planC1 = planAplusSlotSave({ savedText: 'x', savedLayout: null, draftLayout: c1a, autoBox: null, defaultBox: DEF });
check('저장 본문: C-1 1.0 은 그대로 1.0', planC1.kind === 'send' && planC1.change.layoutAdjust.fontScale === 1);
const planClear = planAplusSlotSave({ savedText: 'x', savedLayout: { box: null, fontScale: 1 }, draftLayout: { fontScale: null }, autoBox: null, defaultBox: DEF });
check('저장 본문: 셀러 1.0 → 해제는 null 로 보낸다(1.0 과 다름)', planClear.kind === 'send' && planClear.change.layoutAdjust.fontScale === null && !('box' in planClear.change.layoutAdjust));
check('항목별 null = 그 항목만 해제 · 생략 = 유지', JSON.stringify(mergeAplusSlotLayout({ box: SELLER_BOX, fontScale: 1.1 }, { fontScale: null })) === JSON.stringify({ box: SELLER_BOX, fontScale: null }));
check('dev QA 후보: 실사용 · 자동 조판 · C-1 모두 true(integration/aplus-dev-qa 전용 — 기능 브랜치는 false)', APLUS_LIVE_SERVER_RELEASED === true && APLUS_AUTO_ADJUST_RELEASED === true && APLUS_SLOT_C1_RELEASED === true);

console.log('\n[5] 측정 요청 검증(12/1 §3.3)');
const BUNDLE = { specVersion: 'aplus-spec@2026-11-24.3', specSha256: 's'.repeat(64), designVersion: 'd1', designSha256: 'd'.repeat(64), compatibleSpecVersions: ['aplus-spec@2026-11-24.3'], rendererVersion: 'aplus-renderer@fe-2026-12-05.1', canvas: { width: 970, height: 300 }, bundleId: null };
const REQ = (over = {}) => ({
  resultId: 1,
  moduleId: 2,
  requestKey: 'k1',
  slot: 2,
  template: '2A',
  layout: 'default',
  mode: null,
  mirror: false,
  canvas: { width: 970, height: 300 },
  specVersion: BUNDLE.specVersion,
  specSha256: BUNDLE.specSha256,
  designVersion: BUNDLE.designVersion,
  designSha256: BUNDLE.designSha256,
  rendererVersion: BUNDLE.rendererVersion,
  bundleId: null,
  texts: [
    { textSlotId: 11, fieldPath: 'headline', text: 'Deeply absorbed', trial: null },
    { textSlotId: 12, fieldPath: 'items[0].title', text: '+ Pores', trial: null },
    { textSlotId: 13, fieldPath: 'items[1].title', text: '+ Elasticity', trial: null },
    { textSlotId: 14, fieldPath: 'items[2].title', text: '+ Pigment', trial: null },
  ],
  ...over,
});
const ok = prepareAplusMeasure(REQ(), BUNDLE);
check('정상 요청 → 모듈 값', ok.ok === true && ok.prepared.texts.length === 4);
const reasonOf = (r) => (r.ok ? 'ok' : r.reason);
check('requestKey 없음 → invalid-input', reasonOf(prepareAplusMeasure(REQ({ requestKey: '' }), BUNDLE)) === 'invalid-input');
check('specSha256 다름 → version-mismatch', reasonOf(prepareAplusMeasure(REQ({ specSha256: 'x' }), BUNDLE)) === 'version-mismatch');
check('rendererVersion 다름 → version-mismatch', reasonOf(prepareAplusMeasure(REQ({ rendererVersion: 'aplus-renderer@x' }), BUNDLE)) === 'version-mismatch');
check('bundleId 다름 → version-mismatch', reasonOf(prepareAplusMeasure(REQ({ bundleId: 'fe-abc' }), BUNDLE)) === 'version-mismatch');
check('5A(items 없음) → unsupported-variant', reasonOf(prepareAplusMeasure(REQ({ template: '5A' }), BUNDLE)) === 'unsupported-variant');
check('글 칸이 아닌 경로 · 중복 경로 → invalid-input', reasonOf(prepareAplusMeasure(REQ({ texts: [{ textSlotId: 1, fieldPath: 'image', text: 'x', trial: null }] }), BUNDLE)) === 'invalid-input' && reasonOf(prepareAplusMeasure(REQ({ texts: [REQ().texts[0], REQ().texts[0]] }), BUNDLE)) === 'invalid-input');
check('trial 모르는 키 · 캔버스 밖 상자 · 7키 아닌 style → invalid-input', ['x', { box: { x: 900, y: 0, w: 200, h: 10 } }, { style: { fontScale: 1 } }].every((trial) => reasonOf(prepareAplusMeasure(REQ({ texts: [{ textSlotId: 1, fieldPath: 'headline', text: 'x', trial: trial === 'x' ? { foo: 1 } : trial }] }), BUNDLE)) === 'invalid-input'));
check('경로 해석', JSON.stringify(parseAplusTextPath('items[3].body')) === '{"field":"body","itemIndex":3}' && parseAplusTextPath('items[0].image') === null);
check('images(FE 추가 제안) — 이미지 칸 경로만', reasonOf(prepareAplusMeasure(REQ({ images: [{ fieldPath: 'headline' }] }), BUNDLE)) === 'invalid-input' && reasonOf(prepareAplusMeasure(REQ({ template: '7B', layout: 'grid-2', texts: [], images: [{ fieldPath: 'items[0].image' }] }), BUNDLE)) !== 'invalid-input');

console.log('\n[6] 시험값 적용 · 칸별 응답');
const built = buildAplusModule(spec, ok.prepared.module, () => ({ kind: 'missing' }), { tolerateEmptyRequired: true });
const base = aplusMeasureBaseStyles(built.model, (e) => aplusTypesetStyle(e, 'Pretendard'));
const headStyle = base.get('headline');
const trialReq = (trial) => prepareAplusMeasure(REQ({ texts: [{ textSlotId: 11, fieldPath: 'headline', text: 'Deeply absorbed', trial }, ...REQ().texts.slice(1)] }), BUNDLE).prepared;
check('style 7키가 디자인과 다르면 invalid-input', checkAplusMeasureTrialStyles(trialReq({ style: { ...headStyle, fontWeight: 400 } }), base)?.reason === 'invalid-input');
check('fontScale 만 다르면 통과', checkAplusMeasureTrialStyles(trialReq({ style: { ...headStyle, fontScale: 0.9 } }), base) === null);
const trialBox = { x: 48, y: 20, w: 300, h: 80 };
const prep = trialReq({ box: trialBox, style: { ...headStyle, fontScale: 0.9 }, renderText: 'Deeply\nabsorbed' });
const applied = applyAplusMeasureTrials(built.model, prep.trials);
const head = applied.model.elements.find((e) => e.kind === 'text' && e.field === 'headline');
check('시험 상자 · 배율(기준 × 0.9) · 렌더 문구 적용', head.box.w === 300 && Math.abs(head.style.fontSize - headStyle.fontSizePx * 0.9) < 1e-9 && head.text === 'Deeply\nabsorbed');
check('원래 모델은 그대로', built.model.elements.find((e) => e.kind === 'text' && e.field === 'headline').box.w !== 300);
// 측정 결과(가짜) → 응답 상태
const fakeMeasure = (text, measure) => ({ text: { field: text.field, text: text.text, placement: 'box' }, appliedBox: { ...text.box }, measure });
const ink = { left: 50, top: 22, right: 360, bottom: 60 };
const responses = collectAplusMeasureTexts(prep, base, applied, [
  fakeMeasure(head, { status: 'measured', top: 20, textHeightPx: 40, ink, lines: [{ text: 'Deeply', left: 48, top: 20, right: 200, bottom: 40, baselineY: 36, ink }], fontPx: 27, fallbackGraphemes: [] }),
  { text: { field: 'items[0].title', text: '+ Pores', placement: 'box' }, appliedBox: { x: 0, y: 0, w: 10, h: 10 }, measure: { status: 'failed', detail: 'glyph-missing x', code: 'glyph-missing' } },
  { text: { field: 'items[1].title', text: '+ Elasticity', placement: 'flow' }, appliedBox: { x: 0, y: 0, w: 100, h: 100 }, measure: { status: 'measured', top: 0, textHeightPx: 10, ink, lines: [], fontPx: 14, fallbackGraphemes: [] } },
]);
const byPath = new Map(responses.map((r) => [r.fieldPath, r]));
check('요청한 모든 칸에 결과(누락 없음 · 요청 순서)', responses.map((r) => r.fieldPath).join() === 'headline,items[0].title,items[1].title,items[2].title');
const h1 = byPath.get('headline');
check('measured: 오른쪽 넘침(ink 360 > 상자 348) · 판정 상자 = 시험 상자', h1.status === 'measured' && h1.measure.overflow.right === true && h1.measure.overflow.any === true && h1.judgeBox.w === 300);
check('measured: appliedStyle.fontScale = 0.9 · 나머지 7키는 디자인', h1.appliedStyle.fontScale === 0.9 && h1.appliedStyle.fontWeight === headStyle.fontWeight);
check('measured: 줄 rect · baselineY · ink', h1.measure.lines[0].baselineY === 36 && h1.measure.lines[0].rect.right === 200);
check('failed: 측정 실패 — measure null · 사유 코드(넘침 없음으로 채우지 않음)', byPath.get('items[0].title').status === 'failed' && byPath.get('items[0].title').reason === 'glyph-missing' && byPath.get('items[0].title').measure === null);
const flow = byPath.get('items[1].title');
check('flow: 판정 상자 없음 → excluded no-judge-box · measure null · unjudged 진단만', flow.status === 'excluded' && flow.reason === 'no-judge-box' && flow.measure === null && flow.judgeBox === null && flow.unjudged.fontPx === 14);
check('그리지 않은 칸 → excluded(빈 글 아님 = not-drawn)', byPath.get('items[2].title').status === 'excluded' && byPath.get('items[2].title').reason === 'not-drawn');

console.log('\n[6b] 4B 전후 라벨(알약) 시험 · 5A 항목(BE #201 회신)');
{
  const BA = REQ({ slot: 4, template: '4B', layout: 'default', mode: 'before_after', texts: [
    { textSlotId: 21, fieldPath: 'headline', text: 'Visible change', trial: null },
    { textSlotId: 22, fieldPath: 'items[0].title', text: 'Before', trial: null },
    { textSlotId: 23, fieldPath: 'items[1].title', text: 'After', trial: null },
  ], images: [{ fieldPath: 'items[0].image' }, { fieldPath: 'items[1].image' }] });
  const pBA = prepareAplusMeasure(BA, BUNDLE);
  const mBA = buildAplusModule(spec, pBA.prepared.module, () => ({ kind: 'missing' }), { tolerateEmptyRequired: true }).model;
  const pill = mBA.elements.find((e) => e.kind === 'text' && e.field === 'items[0].title');
  const baseStyle = aplusMeasureBaseStyles(mBA, (e) => aplusTypesetStyle(e, 'Pretendard')).get('items[0].title');
  const run = (trial) => applyAplusMeasureTrials(mBA, new Map([['items[0].title', trial]]));
  const same = run({ box: { ...pill.box }, style: { ...baseStyle, fontScale: 1 }, renderText: 'BEFORE\nUSE' });
  const label = same.model.elements.find((e) => e.kind === 'text' && e.field === 'items[0].title');
  check('알약 — 고정 슬롯 상자 그대로 + 배율 1 → 조정 없는 시험(잰다) · 렌더 문구 적용', !same.unsupported.has('items[0].title') && same.appliedScale.get('items[0].title') === 1 && label.text === 'BEFORE\nUSE' && JSON.stringify(label.box) === JSON.stringify(pill.box));
  check('알약 — 상자 0.0001 다름 → trial-unsupported(허용 오차 없음)', run({ box: { ...pill.box, w: pill.box.w + 0.0001 } }).unsupported.has('items[0].title'));
  check('알약 — 배율 0.9 → trial-unsupported', run({ style: { ...baseStyle, fontScale: 0.9 } }).unsupported.has('items[0].title'));
  check('알약 — 문구만 시험 → 잰다(기존과 같음)', !run({ renderText: 'B' }).unsupported.has('items[0].title'));
  const FIVE = (items) => REQ({ slot: 5, template: '5A', layout: 'default', texts: [
    { textSlotId: 31, fieldPath: 'items[0].title', text: 'Rose', trial: null },
    { textSlotId: 32, fieldPath: 'items[1].title', text: 'Ivory', trial: null },
  ], ...(items === undefined ? {} : { items }) });
  check('5A items 생략 → unsupported-variant', reasonOf(prepareAplusMeasure(FIVE(undefined), BUNDLE)) === 'unsupported-variant');
  const p5 = prepareAplusMeasure(FIVE([{ itemIndex: 0, color: '#AA3344' }, { itemIndex: 1, color: '#F3E5D0' }]), BUNDLE);
  check('5A items → 같은 항목 목록으로 잰다(색 보존 · 순서)', p5.ok && p5.prepared.module.items.map((it) => it.color).join() === '#AA3344,#F3E5D0');
  check('5A items color 형식 오류 → invalid-input', reasonOf(prepareAplusMeasure(FIVE([{ itemIndex: 0, color: 'rose' }]), BUNDLE)) === 'invalid-input');
}

console.log('\n[7] 실행 취소 이력 — 셀러 값 그대로(C-1: null · 1.0 · 1.1 · 상자 null · 기본 상자 명시 · 셀러 상자 구분)');
{
  const DEFB = { x: 48, y: 30, w: 400, h: 60 };
  const SB = { x: 60, y: 40, w: 300, h: 60 };
  const AUTO9 = { box: null, fontScale: 0.9, lineBreakApplied: false };
  const ctxFor = (saved, semantics = 'c1', auto = AUTO9) => ({ semantics, saved, auto, defaultBox: DEFB, start: aplusAdjustStart(resolveAplusAppliedLayout(saved, auto), DEFB) });
  const V = {
    scaleNull: { box: null, fontScale: null },
    scale10: { box: null, fontScale: 1 },
    scale11: { box: null, fontScale: 1.1 },
    boxDefault: { box: { ...DEFB }, fontScale: null },
    boxSeller: { box: { ...SB }, fontScale: null },
  };
  const names = Object.keys(V);
  check('여섯 값(null · 1.0 · 1.1 · 상자 null · 기본 상자 명시 · 셀러 상자)이 서로 다른 값', names.every((a, i) => names.every((b, j) => i === j || !sameAplusSellerLayout(V[a], V[b]))));
  check('상자 null 과 기본 상자 명시는 화면 상자가 같아도 다른 값', (() => {
    const a = aplusDraftForSellerLayout(V.scaleNull, { saved: V.boxSeller, auto: AUTO9, defaultBox: DEFB });
    const b = aplusDraftForSellerLayout(V.boxDefault, { saved: V.boxSeller, auto: AUTO9, defaultBox: DEFB });
    return JSON.stringify(a.bbox) === JSON.stringify(b.bbox) && a.exact.box === null && b.exact.box.w === 400;
  })());
  // 모든 (저장값 → 되돌릴 값) 쌍에서 저장 본문이 그 값을 정확히 만든다(합치지 않음)
  let allExact = true;
  const bad = [];
  for (const from of names) {
    for (const to of names) {
      const ctx = ctxFor(V[from]);
      const draft = aplusDraftForSellerLayout(V[to], ctx);
      if (from === to) {
        if (draft !== null) (allExact = false), bad.push(`${from}→${to} 초안이 생김`);
        continue;
      }
      const plan = planAplusSlotSave({ savedText: 'x', savedLayout: V[from], draftLayout: aplusDraftPatch(draft, ctx), autoBox: null, defaultBox: DEFB });
      const result = plan.kind === 'send' ? mergeAplusSlotLayout(V[from], plan.change.layoutAdjust) : null;
      if (!result || !sameAplusSellerLayout(result, V[to])) (allExact = false), bad.push(`${from}→${to} ${JSON.stringify(plan)}`);
    }
  }
  check('되돌릴 값 30쌍 — PATCH 결과가 정확히 그 셀러 값(같으면 초안 없음)', allExact, bad.join(' | '));
  const p1 = aplusDraftPatch(aplusDraftForSellerLayout(V.scaleNull, ctxFor(V.scale10)), ctxFor(V.scale10));
  const plan1 = planAplusSlotSave({ savedText: 'x', savedLayout: V.scale10, draftLayout: p1, autoBox: null, defaultBox: DEFB });
  check('1.0 → null 로 되돌리면 PATCH 는 {fontScale: null} 만(1.0 · 생략과 다름)', plan1.kind === 'send' && JSON.stringify(plan1.change.layoutAdjust) === '{"fontScale":null}');
  check('셀러 값 계산: 초안 없음 = 저장값 그대로', sameAplusSellerLayout(aplusSellerLayoutOf(undefined, ctxFor(V.scale11)), V.scale11) && sameAplusSellerLayout(aplusSellerLayoutOf(undefined, ctxFor(null)), V.scaleNull));
  // 되돌린 정확한 값에서 이어 조작 — 손대지 않은 항목은 그 값을 지킨다
  const ctx11 = ctxFor(V.scale11);
  const exactNull = aplusDraftForSellerLayout(V.scaleNull, ctx11);
  const moved = aplusContinueDraft(exactNull, { bbox: { ...exactNull.bbox, x: exactNull.bbox.x + 10 }, fontScale: exactNull.fontScale });
  const movedLayout = aplusSellerLayoutOf(moved, ctx11);
  check('이어 조작: 위치만 옮기면 배율은 되돌린 null 그대로(저장값 1.1 로 돌아가지 않음)', movedLayout.fontScale === null && movedLayout.box.x === 58, JSON.stringify(movedLayout));
  const exact10 = aplusDraftForSellerLayout(V.scale10, ctxFor(V.scaleNull));
  const moved10 = aplusContinueDraft(exact10, { bbox: { ...exact10.bbox, w: 300 }, fontScale: 1 });
  check('이어 조작(C-1): 1.0 을 지킨다', aplusSellerLayoutOf(moved10, ctxFor(V.scaleNull)).fontScale === 1);
  const legacyCtx = ctxFor(V.boxSeller, 'legacy', null);
  const exactNullBox = aplusDraftForSellerLayout(V.scaleNull, legacyCtx);
  const back = aplusContinueDraft(aplusContinueDraft(exactNullBox, { bbox: { ...DEFB, x: 70 }, fontScale: 1 }), { bbox: { ...DEFB }, fontScale: 1 });
  check('이어 조작(현행): 기본 상자로 돌아오면 null(서버 정규화와 같음)', aplusSellerLayoutOf(back, legacyCtx).box === null);
  // 이력 엔진 — 셀러 값 그대로 쌓고 되돌린다
  let h = EMPTY_N5_HISTORY;
  const cmd = (before, after) => ({ kind: 'font-scale', target: { type: 'block', id: 7201 }, before, after });
  const c1 = cmd(V.scaleNull, V.scale10);
  const c2 = cmd(V.scale10, V.scale11);
  h = pushCommitted(pushCommitted(h, c1), c2);
  check('이력: 실행 취소 대상 = 1.1 → 1.0', peekUndo(h) === c2 && sameAplusSellerLayout(peekUndo(h).before, V.scale10));
  h = commitUndo(h, c2);
  check('이력: 한 번 더 실행 취소 대상 = 1.0 → null(1.0 과 null 을 합치지 않음)', peekUndo(h) === c1 && peekUndo(h).before.fontScale === null && peekUndo(h).after.fontScale === 1);
  h = commitUndo(h, c1);
  check('이력: 다시 실행 = null → 1.0', peekRedo(h) === c1);
  h = commitRedo(h, c1);
  const c3 = cmd(V.scale10, V.boxDefault);
  h = pushCommitted(h, c3);
  check('이력: 새 조작이면 다시 실행 영역을 버린다', peekRedo(h) === null && peekUndo(h) === c3);
}

console.log('\n[8] BE 확정 시험 사례 — 누락분(렌더 문구 · C-1 저장)');
{
  const R = (t) => aplusRenderText(t, true);
  const j = (v) => JSON.stringify(v);
  check('CRLF · CR · LF · U+2028 · U+2029 각각 공백 하나', ['A\r\nB', 'A\rB', 'A\nB', 'A B', 'A B'].every((t) => R(t) === 'A B'));
  check('연속 개행은 개행마다 공백(CRLF+LF = 공백 둘)', R('A\r\n\nB') === 'A  B' && R('A\n\n\nB') === 'A   B');
  check('개행에 붙은 일반 공백 · 탭만 정리', R('A \t\n\t B') === 'A B');
  check('앞뒤 trim 없음(앞뒤 개행도 공백으로 남는다)', R('\nA\n') === ' A ' && R('  A\nB  ') === '  A B  ');
  check('개행과 떨어진 일반 연속 공백은 그대로', R('A  B\nC   D') === 'A  B C   D');
  check('NBSP · 좁은 NBSP · 전각 공백은 개행에 붙어도 그대로', R('A \nB') === 'A  B' && R('A\n B') === 'A  B' && R('A　\n　B') === 'A　 　B');
  check('개행 없으면 그대로(전각 공백 · 연속 공백 포함)', R('A　　B  C') === 'A　　B  C');

  const D = { x: 48, y: 30, w: 400, h: 60 };
  const SB = { x: 60, y: 40, w: 300, h: 60 };
  const plan = (saved, draftLayout) => planAplusSlotSave({ savedText: 'x', savedLayout: saved, draftLayout, autoBox: null, defaultBox: D });
  const p0 = plan({ box: SB, fontScale: 1.1 }, {});
  check('C-1 생략 = 유지(바뀐 키 없으면 layoutAdjust 를 보내지 않는다)', p0.kind !== 'send' || !('layoutAdjust' in p0.change), j(p0));
  const pAll = plan({ box: SB, fontScale: 1.1 }, { box: null, fontScale: null });
  check('C-1 전체 해제 — 두 키 모두 null 로 보낸다(서버 D6: 전체 null 과 같은 결과 = 셀러 조정 없음)', pAll.kind === 'send' && j(pAll.change.layoutAdjust) === '{"box":null,"fontScale":null}' && mergeAplusSlotLayout({ box: SB, fontScale: 1.1 }, pAll.change.layoutAdjust).box === null);
  const pScale = plan({ box: SB, fontScale: 1.1 }, { fontScale: null });
  check('C-1 fontScale:null 은 배율만 해제 · 상자 유지', pScale.kind === 'send' && j(pScale.change.layoutAdjust) === '{"fontScale":null}' && j(mergeAplusSlotLayout({ box: SB, fontScale: 1.1 }, pScale.change.layoutAdjust)) === j({ box: SB, fontScale: null }));
  const AUTO = { box: null, fontScale: 0.9, lineBreakApplied: false };
  check('C-1 1.0 은 명시 고정(자동 0.9 를 대체 → 적용 1.0)', resolveAplusAppliedLayout({ box: null, fontScale: 1 }, AUTO).fontScale === 1 && plan(null, { fontScale: 1 }).change?.layoutAdjust?.fontScale === 1);
  check('C-1 1.1 은 자동 배율을 대체(곱하지 않음)', resolveAplusAppliedLayout({ box: null, fontScale: 1.1 }, AUTO).fontScale === 1.1);
  const p10 = plan({ box: null, fontScale: 1 }, { fontScale: null });
  check('C-1 1.0 → null 은 실제 변경(보낸다)', p10.kind === 'send' && p10.change.layoutAdjust.fontScale === null);
  check('원본 블록 규칙은 그대로 — 현행(legacy) 조작 1.0 은 null 로 보낸다', aplusLayoutDraftPatchFor('legacy', { bbox: D, fontScale: 1 }, { box: null, fontScale: 1.2 }, D, aplusAdjustStart(resolveAplusAppliedLayout({ box: null, fontScale: 1.2 }, null), D)).fontScale === null);
  // Undo/Redo 는 이전 저장값 그대로([7] 30쌍) — 여기서는 저장값 자체를 되돌리는 한 쌍을 다시 본다
  const ctx = { semantics: 'c1', saved: { box: null, fontScale: 1.1 }, auto: AUTO, defaultBox: D, start: aplusAdjustStart(resolveAplusAppliedLayout({ box: null, fontScale: 1.1 }, AUTO), D) };
  const undoTo10 = aplusDraftPatch(aplusDraftForSellerLayout({ box: null, fontScale: 1 }, ctx), ctx);
  check('Undo/Redo: 이전 저장값 1.0 을 그대로 보낸다(null 로 바꾸지 않음)', plan({ box: null, fontScale: 1.1 }, undoTo10).change?.layoutAdjust?.fontScale === 1);

  // §5 사실 확인 — [+][−] 로 정확한 1.0 에 닿는가(격자 반올림 없음)
  const steps = (s0, n) => Array.from({ length: n }).reduce((s) => nextUserScale(s, N5_FONT_SCALE_STEP, 'increase'), s0);
  check('[+][−] 사실: 자동 0.9 → [+]×2 = 정확히 1.0', steps(0.9, 2) === 1);
  check('[+][−] 사실: 자동 0.912345 → [+]×1 · ×2 는 1.0 을 건너뛴다(0.962345 · 1.012345)', steps(0.912345, 1) === 0.962345 && steps(0.912345, 2) === 1.012345);
}

console.log(`\n${pass} PASS · ${fail} FAIL`);
if (fail > 0) process.exit(1);
