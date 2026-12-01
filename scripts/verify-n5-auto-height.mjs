/**
 * N5 자동 높이 공통 계산(lib/n5/auto-height.ts) 순수 검증 — 준비 단계(운영 화면·BE 연결 없음).
 * 줄 상자 높이와 ink 구분 · 섹션 하단 제한 · 빈 글/측정 불가 · 0.5px 화면 안정화와 엄격한 판정 분리 · 저장 높이 보존 · 자동 높이로 생긴 겹침.
 *
 * 실행: npm run verify:n5-auto-height
 */

import { computeAutoHeightOverlaps, computeN5AutoHeight } from '../lib/n5/auto-height.ts';

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ${detail}` : ''}`);
}

const section = { width: 1000, height: 600 };
const box = { x: 100, y: 100, width: 300, height: 60 };
const inkOf = (bottom, extra = {}) => ({ left: 102, top: 104, right: 390, bottom, ...extra });
const run = (textHeightPx, ink, over = {}) => computeN5AutoHeight({ savedBox: box, textHeightPx, ink, textEmpty: false, section, ...over });

console.log('\n[1] 기존 높이보다 글이 긴 경우');
const longer = run(90, inkOf(186));
check('자동 높이 = 줄 상자 높이 90', longer.status === 'measured' && longer.autoHeight === 90);
check('판정 박스 높이 90 · 위치·폭 그대로', longer.judgeBox.height === 90 && longer.judgeBox.x === 100 && longer.judgeBox.y === 100 && longer.judgeBox.width === 300);
check('ink 가 자동 높이 안이면 하단 넘침 없음(저장 높이 60 기준이었다면 넘침)', longer.overflow.bottom === false && longer.overflow.any === false);
check('저장 박스는 입력 그대로(높이 60)', longer.savedBox === box && box.height === 60);

console.log('\n[2] 기존 높이보다 글이 짧은 경우');
const shorter = run(30, inkOf(126));
check('자동 높이 30 · 판정 박스가 줄어든다', shorter.autoHeight === 30 && shorter.judgeBox.height === 30);
check('ink 가 줄 상자 안 → 넘침 없음', shorter.overflow.any === false);
check('화면 박스도 30(0.5px 넘는 변화)', shorter.displayBox.height === 30);

console.log('\n[3] 섹션 하단까지 글이 늘어나는 경우');
const tall = computeN5AutoHeight({ savedBox: { ...box, y: 500 }, textHeightPx: 160, ink: { left: 102, top: 504, right: 390, bottom: 656 }, textEmpty: false, section });
check('자동 높이 = 섹션 높이 − y = 100', tall.autoHeight === 100 && tall.judgeBox.height === 100);
check('섹션 하단에서 잘림 표시', tall.clippedBySection === true);
check('ink.bottom 656 > 600 → 하단 넘침', tall.overflow.bottom === true && tall.overflow.any === true);
check('좌·우·위는 넘침 없음', !tall.overflow.left && !tall.overflow.right && !tall.overflow.top);
const exact = computeN5AutoHeight({ savedBox: { ...box, y: 500 }, textHeightPx: 100, ink: { left: 102, top: 504, right: 390, bottom: 600 }, textEmpty: false, section });
check('정확히 섹션 바닥에 닿으면 잘림·넘침 없음', exact.clippedBySection === false && exact.overflow.bottom === false);
const below = computeN5AutoHeight({ savedBox: { ...box, y: 620 }, textHeightPx: 20, ink: null, textEmpty: false, section });
check('y 가 섹션 밖이면 자동 높이 0(음수 없음)', below.autoHeight === 0 && below.clippedBySection === true);

console.log('\n[4] 소수점 수준의 ink 초과 — 허용 오차 0');
const tiny = run(60, inkOf(160.001));
check('ink.bottom 160.001 > 160 → 하단 넘침', tiny.overflow.bottom === true);
const same = run(60, inkOf(160));
check('ink.bottom 160 = 경계 → 정상', same.overflow.bottom === false);
const jitter = run(60.3, inkOf(160.2));
check('판정은 60.3 그대로(반올림 없음) → 160.2 정상', jitter.autoHeight === 60.3 && jitter.overflow.bottom === false);
check('화면은 0.5px 이하 변화를 무시해 저장 박스 그대로', jitter.displayBox === box);
const jitterOver = run(60.3, inkOf(160.4));
check('화면 안정화와 별개로 판정은 160.4 > 160.3 넘침', jitterOver.overflow.bottom === true && jitterOver.displayBox.height === 60);
const sideOver = run(60, inkOf(150, { left: 99.9 }));
check('왼쪽은 저장 박스 기준 유지(99.9 < 100 → 넘침)', sideOver.overflow.left === true && sideOver.overflow.bottom === false);
const topOver = run(60, inkOf(150, { top: 99.5 }));
check('위쪽도 저장 박스 기준', topOver.overflow.top === true);

console.log('\n[5] 빈 글 · 측정 불가');
const empty = computeN5AutoHeight({ savedBox: box, textHeightPx: null, ink: null, textEmpty: true, section });
check('빈 글: empty · 넘침 없음 · 박스 그대로', empty.status === 'empty' && empty.overflow.any === false && empty.judgeBox === box && empty.autoHeight === null);
const unknown = run(null, null);
check('측정 실패: unmeasurable · 넘침 null(false 로 바꾸지 않음)', unknown.status === 'unmeasurable' && unknown.overflow === null && unknown.clippedBySection === null);
check('측정 실패: 박스 그대로', unknown.judgeBox === box && unknown.displayBox === box);
check('NaN·음수도 측정 불가', run(Number.NaN, null).status === 'unmeasurable' && run(-1, null).status === 'unmeasurable');
const noInk = run(40, null);
check('글은 있으나 ink 없음(공백만) → 높이는 계산 · 넘침 없음', noInk.status === 'measured' && noInk.autoHeight === 40 && noInk.overflow.any === false);

console.log('\n[6] 자동 높이 증가로 다른 박스와 겹침');
const a = { id: 1, result: computeN5AutoHeight({ savedBox: { x: 100, y: 100, width: 300, height: 60 }, textHeightPx: 120, ink: null, textEmpty: false, section }) };
const b = { id: 2, result: computeN5AutoHeight({ savedBox: { x: 100, y: 180, width: 300, height: 40 }, textHeightPx: 40, ink: null, textEmpty: false, section }) };
const c = { id: 3, result: computeN5AutoHeight({ savedBox: { x: 500, y: 100, width: 100, height: 40 }, textHeightPx: 40, ink: null, textEmpty: false, section }) };
const ov = computeAutoHeightOverlaps(1, [a, b, c]);
check('저장 박스로는 안 겹치던 2번과 겹친다', ov.overlaps.map((o) => o.blockId).join() === '2' && ov.grownOnly.join() === '2');
check('겹친 영역 = y 180~220', ov.overlaps[0].intersection.y === 180 && ov.overlaps[0].intersection.height === 40);
const touch = { id: 4, result: computeN5AutoHeight({ savedBox: { x: 100, y: 220, width: 300, height: 20 }, textHeightPx: 20, ink: null, textEmpty: false, section }) };
check('경계만 맞닿으면 겹침 아님(기존 getBoxIntersection 규칙)', computeAutoHeightOverlaps(1, [a, touch]).overlaps.length === 0);
const u = { id: 5, result: computeN5AutoHeight({ savedBox: { x: 100, y: 150, width: 300, height: 40 }, textHeightPx: null, ink: null, textEmpty: false, section }) };
const withU = computeAutoHeightOverlaps(1, [a, u]);
check('측정 불가 블록은 저장 박스로 참여 · 원래 겹침은 grownOnly 아님', withU.overlaps.length === 1 && withU.grownOnly.length === 0);
check('없는 선택 id → 빈 결과', computeAutoHeightOverlaps(99, [a, b]).overlaps.length === 0);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
