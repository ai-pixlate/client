/**
 * N5 자동 높이 공통 계산(lib/n5/auto-height.ts) 순수 검증 — 준비 단계(운영 화면·BE 연결 없음).
 * 줄 상자 높이와 ink 구분 · 섹션 하단 제한 · 빈 글/측정 불가 · 0.5px 화면 안정화와 엄격한 판정 분리 · 저장 높이 보존 · 자동 높이로 생긴 겹침.
 *
 * 실행: npm run verify:n5-auto-height
 */

import { readFileSync, readdirSync } from 'node:fs';

import { applyAutoHeightOverflow, autoHeightJudgeBox, computeAutoHeightOverlaps, computeJudgeBoxOverlaps, computeN5AutoHeight } from '../lib/n5/auto-height.ts';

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

console.log('\n[운영 연결] 내부 렌더 measure.overflow 를 자동 높이로(applyAutoHeightOverflow)');
const sec = { width: 1000, height: 600 };
/** 측정기 결과 모양(TypesetMeasureSuccess 필요한 필드만) — overflow 는 측정기의 저장 박스 판정 */
const meas = (bbox, ink, over = {}) => ({ ok: true, coordinateSpace: 'section-local-original-px', bbox, fontPx: 16, fontWeight: 400, letterSpacingPx: 0, blockRect: null, domBounds: null, lines: [], ink, overflow: { left: false, right: false, top: false, bottom: ink ? ink.bottom > bbox.y + bbox.height : false, any: false, ...over } });
const fix = (m) => ({ ...m, overflow: { ...m.overflow, any: m.overflow.left || m.overflow.right || m.overflow.top || m.overflow.bottom } });
const B = (h, y = 100, w = 300) => ({ x: 100, y, width: w, height: h });
const inkB = (bottom, top = 104) => ({ left: 102, top, right: 390, bottom });
{
  const r = applyAutoHeightOverflow(fix(meas(B(60), inkB(186))), 90, false, sec);
  check('원본 bbox(60)가 실제 글(90)보다 작다 → 측정기는 아래 넘침, 운영 판정은 넘침 아님', r.ok && r.measure.overflow.bottom === false && r.measure.overflow.any === false && r.autoHeight === 90);
  check('응답 구조 그대로 — bbox 는 저장 박스(높이 60), 다른 필드 유지', r.ok && r.measure.bbox.height === 60 && r.measure.fontPx === 16 && Object.keys(r.measure).join() === Object.keys(meas(B(60), inkB(186))).join());
  const manual = applyAutoHeightOverflow(fix(meas(B(200), inkB(141))), 40, false, sec);
  check('과거 수동 높이(200)는 판정을 가리지 않는다 — 글 40 · ink 아래 141 > 100+40 → 넘침', manual.ok && manual.measure.overflow.bottom === true && manual.measure.overflow.any === true);
  const longer = applyAutoHeightOverflow(fix(meas(B(60), inkB(216))), 120, false, sec);
  check('번역문만 길어짐(줄 상자 120) — 저장 높이 60 그대로, ink 216 ≤ 220 → 넘침 아님', longer.ok && !longer.measure.overflow.bottom && longer.measure.bbox.height === 60);
  const moved = applyAutoHeightOverflow(fix(meas(B(90.4, 300), inkB(386, 304))), 90, false, sec);
  check('박스 이동 후 저장(높이 90.4 = 화면 0.5px 안정화 값) — 판정은 y 300 + 줄 상자 90 = 390', moved.ok && moved.autoHeight === 90 && !moved.measure.overflow.bottom);
  const moved2 = applyAutoHeightOverflow(fix(meas(B(90.4, 300), inkB(390.2, 304))), 90, false, sec);
  check('같은 저장 높이 90.4 여도 ink 390.2 > 390 이면 넘침(저장 높이 기준 아님)', moved2.ok && moved2.measure.overflow.bottom === true);
  const narrow = applyAutoHeightOverflow(fix(meas(B(60, 100, 150), inkB(256))), 160, false, sec);
  check('폭 조절 후(줄 상자 160) — 자동 높이 160 으로 판정', narrow.ok && narrow.autoHeight === 160 && !narrow.measure.overflow.bottom);
  const bottomClip = applyAutoHeightOverflow(fix(meas(B(30, 560), inkB(645, 564))), 90, false, sec);
  check('섹션 하단 제한 — y 560 · 섹션 600 → 자동 높이 40, ink 645 > 600 → 넘침', bottomClip.ok && bottomClip.autoHeight === 40 && bottomClip.measure.overflow.bottom === true);
  const hair = applyAutoHeightOverflow(fix(meas(B(60), inkB(190.115))), 90, false, sec);
  check('0.5px 미만(0.115px) 실제 ink 넘침도 넘침(허용 오차 0)', hair.ok && hair.measure.overflow.bottom === true);
  const exactEdge = applyAutoHeightOverflow(fix(meas(B(60), inkB(190))), 90, false, sec);
  check('ink 아래 = y + 자동 높이 → 넘침 아님', exactEdge.ok && !exactEdge.measure.overflow.bottom);
  const sides = applyAutoHeightOverflow(fix(meas(B(60), inkB(150), { left: true, top: true })), 90, false, sec);
  check('좌·위 넘침은 측정기 값 그대로 유지', sides.ok && sides.measure.overflow.left && sides.measure.overflow.top && !sides.measure.overflow.right && sides.measure.overflow.any);
  const empty = applyAutoHeightOverflow(fix(meas(B(60), null)), null, true, sec);
  check('빈 글 → 넘침 없음 · 측정 결과 그대로', empty.ok && empty.measure.overflow.any === false && empty.autoHeight === null);
  const unmeasured = applyAutoHeightOverflow(fix(meas(B(60), inkB(150))), null, false, sec);
  check('글이 있는데 높이 측정 실패 → 실패(넘침 없음으로 바꾸지 않음)', !unmeasured.ok);
  check('섹션 높이가 잘못되면 실패', !applyAutoHeightOverflow(fix(meas(B(60), inkB(150))), 90, false, { width: 1000, height: 0 }).ok);
}

console.log('\n[겹침] 판정 박스(0.5px 규칙 없음)');
{
  check('판정 박스 = 높이만 min(줄 상자, 섹션 − y)', JSON.stringify(autoHeightJudgeBox(B(60), 90.3, sec)) === JSON.stringify(B(90.3)) && autoHeightJudgeBox(B(60, 580), 90, sec).height === 20);
  const one = { id: 1, savedBox: B(40, 100), judgeBox: autoHeightJudgeBox(B(40, 100), 70, sec) };
  const two = { id: 2, savedBox: B(40, 150), judgeBox: autoHeightJudgeBox(B(40, 150), 40, sec) };
  const r = computeJudgeBoxOverlaps(1, [one, two]);
  check('한 블록 높이가 늘어 인접 블록과 겹침 — grownOnly 에 표시', r.overlaps.length === 1 && r.overlaps[0].blockId === 2 && r.grownOnly.join() === '2' && r.overlaps[0].intersection.height === 20);
  const three = { id: 3, savedBox: B(40, 100), judgeBox: autoHeightJudgeBox(B(40, 100), 60.2, sec) };
  const four = { id: 4, savedBox: B(40, 160), judgeBox: autoHeightJudgeBox(B(40, 160), 50, sec) };
  const both = computeJudgeBoxOverlaps(3, [three, four]);
  check('0.2px 늘어도 판정 박스로 겹침(0.5px 안정화 규칙 없음)', both.overlaps.length === 1 && Math.abs(both.overlaps[0].intersection.height - 0.2) < 1e-9);
  check('두 블록 모두 대상 — 반대쪽 선택도 같은 겹침', computeJudgeBoxOverlaps(4, [three, four]).overlaps[0]?.blockId === 3);
  check('렌더 대상 아닌 블록(호출자가 뺌)은 참여하지 않는다', computeJudgeBoxOverlaps(1, [one]).overlaps.length === 0);
}

console.log('\n[분리] A+ 측정 경로는 자동 높이 판정을 쓰지 않는다');
{
  const aplus = readdirSync(new URL('../lib/aplus/', import.meta.url)).filter((f) => f.endsWith('.ts'));
  check('lib/aplus/*.ts 가 auto-height 를 불러오지 않는다(고정 슬롯 네 방향 판정 유지)', aplus.every((f) => !readFileSync(new URL(`../lib/aplus/${f}`, import.meta.url), 'utf8').includes('auto-height')));
  const measurer = readFileSync(new URL('../lib/n5/typeset-measurement.ts', import.meta.url), 'utf8');
  check('공통 측정기 overflow 는 저장 박스 기준 그대로(inkOverflowSides(ink, bbox))', measurer.includes('overflow: ink ? inkOverflowSides(ink, bbox) : NO_OVERFLOW_SIDES') && !measurer.includes('auto-height'));
  const host = readFileSync(new URL('../app/internal/typeset-render/_components/render-host.tsx', import.meta.url), 'utf8');
  check('원본 규격 내부 렌더만 applyAutoHeightOverflow 를 쓴다', host.includes('applyAutoHeightOverflow(measure, textHeightPx'));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
