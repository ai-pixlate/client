/**
 * A+ 텍스트 슬롯 저장 전 검증(lib/aplus/slot-save.ts) — 캔버스 경계 · 부분 조정 합성 · 변경 없는 저장 생략 · 원본 블록 불변.
 * 개발 화면 · 순수 검증 범위(운영 슬롯 PATCH 미연결). 실행: npm run verify:aplus-slot-save
 */

import { appliedAplusSlotBox, checkAplusSlotBox, mergeAplusSlotLayout, planAplusSlotSave } from '../lib/aplus/slot-save.ts';

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ${detail}` : ''}`);
}
const j = (v) => JSON.stringify(v);
const box = (x, y, w, h) => ({ x, y, w, h });
const DEFAULT = box(40, 40, 400, 60);
const AUTO = box(40, 40, 420, 60);

console.log('\n[슬롯 상자 — 캔버스 970×300]');
check('안쪽 → ok', checkAplusSlotBox(box(10, 10, 100, 50)).kind === 'ok');
check('경계에 꼭 맞음 → ok', checkAplusSlotBox(box(0, 0, 970, 300)).kind === 'ok' && checkAplusSlotBox(box(870, 250, 100, 50)).kind === 'ok');
check('오른쪽 1 넘침 → out-of-canvas', checkAplusSlotBox(box(871, 0, 100, 50)).kind === 'out-of-canvas');
check('아래 넘침 → out-of-canvas', checkAplusSlotBox(box(0, 251, 100, 50)).kind === 'out-of-canvas');
check('음수 좌표 → out-of-canvas', checkAplusSlotBox(box(-1, 0, 100, 50)).kind === 'out-of-canvas');
check('폭 0 · 음수 높이 → invalid-size', checkAplusSlotBox(box(0, 0, 0, 50)).kind === 'invalid-size' && checkAplusSlotBox(box(0, 0, 10, -5)).kind === 'invalid-size');
check('NaN · Infinity · 문자열 · 누락 → invalid-number', ['NaN', 'Inf', 'str', 'miss'].every((k) => checkAplusSlotBox(k === 'NaN' ? box(NaN, 0, 1, 1) : k === 'Inf' ? box(0, 0, Infinity, 1) : k === 'str' ? box('1', 0, 1, 1) : { x: 0, y: 0, w: 1 }).kind === 'invalid-number'));
check('null → invalid-number', checkAplusSlotBox(null).kind === 'invalid-number');

console.log('\n[부분 layoutAdjust 합성 · 해제]');
const saved = { box: box(100, 100, 300, 60), fontScale: 1.1 };
check('키 없음 = 유지', j(mergeAplusSlotLayout(saved, {})) === j(saved));
check('fontScale 만 → 상자는 기존 값', j(mergeAplusSlotLayout(saved, { fontScale: 1.2 })) === j({ box: saved.box, fontScale: 1.2 }));
check('box null = 해제', mergeAplusSlotLayout(saved, { box: null }).box === null);
check('해제 → 자동 조정 상자', j(appliedAplusSlotBox({ box: null, fontScale: null }, { autoBox: AUTO, defaultBox: DEFAULT })) === j(AUTO));
check('해제 · 자동 없음 → 기본 상자', j(appliedAplusSlotBox({ box: null, fontScale: null }, { autoBox: null, defaultBox: DEFAULT })) === j(DEFAULT));
check('셀러 명시 값 우선', j(appliedAplusSlotBox(saved, { autoBox: AUTO, defaultBox: DEFAULT })) === j(saved.box));

console.log('\n[변경 없는 저장 생략]');
const base = { savedText: 'Hello', savedLayout: saved, autoBox: AUTO, defaultBox: DEFAULT };
check('아무것도 안 건드림 → skip', planAplusSlotSave(base).kind === 'skip');
check('같은 글 · 같은 조정 → skip', planAplusSlotSave({ ...base, draftText: 'Hello', draftLayout: { box: { ...saved.box }, fontScale: 1.1 } }).kind === 'skip');
check('빈 조정 객체 → skip(빈 layoutAdjust · revision 만 있는 요청을 만들지 않음)', planAplusSlotSave({ ...base, draftLayout: {} }).kind === 'skip');
{
  const p = planAplusSlotSave({ ...base, draftText: 'Hello!' });
  check('글만 바뀜 → text 만', p.kind === 'send' && j(p.change) === j({ text: 'Hello!' }));
}
{
  const p = planAplusSlotSave({ ...base, draftLayout: { fontScale: 1.2 } });
  check('배율만 바뀜 → layoutAdjust.fontScale 만', p.kind === 'send' && j(p.change) === j({ layoutAdjust: { fontScale: 1.2 } }));
}
{
  const p = planAplusSlotSave({ ...base, savedLayout: { box: null, fontScale: null }, draftLayout: { fontScale: 1.0 } });
  check('fontScale 1.0 ≠ 해제(null) → 보냄', p.kind === 'send' && j(p.change) === j({ layoutAdjust: { fontScale: 1.0 } }));
  const q = planAplusSlotSave({ ...base, savedLayout: { box: null, fontScale: 1.0 }, draftLayout: { fontScale: null } });
  check('1.0 → 해제(null) → 보냄(null)', q.kind === 'send' && j(q.change) === j({ layoutAdjust: { fontScale: null } }));
}
{
  const p = planAplusSlotSave({ ...base, draftLayout: { box: null } });
  check('상자 해제 → box: null 만 · 적용 상자는 자동값', p.kind === 'send' && j(p.change) === j({ layoutAdjust: { box: null } }) && j(p.appliedBox) === j(AUTO));
}

console.log('\n[최종 적용 상자로 경계 검사]');
check('합성 결과가 밖 → invalid(out-of-canvas)', j(planAplusSlotSave({ ...base, draftLayout: { box: box(900, 100, 100, 60) } })) === j({ kind: 'invalid', reason: 'out-of-canvas' }));
check('배율만 바꿔도 기존 상자가 밖이면 invalid', planAplusSlotSave({ ...base, savedLayout: { box: box(950, 0, 100, 10), fontScale: 1 }, draftLayout: { fontScale: 1.1 } }).kind === 'invalid');
check('글만 바꿔도 적용 상자가 밖이면 invalid', planAplusSlotSave({ ...base, savedLayout: { box: box(950, 0, 100, 10), fontScale: 1 }, draftText: 'x' }).kind === 'invalid');
check('경계에 꼭 맞는 상자 → send', planAplusSlotSave({ ...base, draftLayout: { box: box(570, 240, 400, 60) } }).kind === 'send');
check('음수 크기 → invalid-size', j(planAplusSlotSave({ ...base, draftLayout: { box: box(0, 0, -1, 10) } })) === j({ kind: 'invalid', reason: 'invalid-size' }));
check('배율 0 · NaN → invalid-font-scale', planAplusSlotSave({ ...base, draftLayout: { fontScale: 0 } }).kind === 'invalid' && planAplusSlotSave({ ...base, draftLayout: { fontScale: NaN } }).kind === 'invalid');

console.log('\n[원본 블록 불변 — 변경 묶음 키]');
{
  const p = planAplusSlotSave({ ...base, draftText: 'Changed', draftLayout: { box: box(10, 10, 100, 40), fontScale: 0.9 } });
  const keys = p.kind === 'send' ? Object.keys(p.change).sort() : [];
  check('text · layoutAdjust 만(blockStatus · trans1 · revision 없음)', j(keys) === j(['layoutAdjust', 'text']));
  check('입력 저장값을 바꾸지 않음', j(base.savedLayout) === j({ box: box(100, 100, 300, 60), fontScale: 1.1 }));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
