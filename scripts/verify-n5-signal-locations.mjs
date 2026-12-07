/**
 * 규제 신호 문제 표현 위치(lib/n5/signal-locations.ts — BE 12-01 제안 계약 준비 · 운영 미연결) 순수 검증.
 * 실행: npm run verify:n5-signal-locations
 */

import { parseSignalLocations, signalHighlightRanges, signalItemKeyOf, signalListKeys } from '../lib/n5/signal-locations.ts';

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ${detail}` : ''}`);
}
const j = JSON.stringify;
const text = 'Cures acne fast. Cures acne!';

console.log('\n[좌표 상태]');
const views = parseSignalLocations(
  [
    { problemText: 'Cures acne', start: 0, end: 10 },
    { problemText: 'acne', start: null, end: null },
    { problemText: 'fast', start: 11, end: 99 },
    { problemText: 'fast', start: 11, end: null },
    { problemText: 'fast', start: 1.5, end: 3 },
    { problemText: 'fast', start: 12, end: 16 },
    { problemText: '', start: 0, end: 1 },
    { start: 0, end: 5 },
  ],
  text,
);
check('정상 좌표 → valid · 범위', j(views[0]) === j({ problemText: 'Cures acne', coordinate: 'valid', range: { start: 0, end: 10 } }));
check('둘 다 null → 표현만(absent)', views[1].coordinate === 'absent' && views[1].range === null && views[1].problemText === 'acne');
check('범위 밖 → invalid · 표현 유지', views[2].coordinate === 'invalid' && views[2].problemText === 'fast');
check('한쪽만 null → invalid', views[3].coordinate === 'invalid');
check('정수 아님 → invalid', views[4].coordinate === 'invalid');
check('글자가 다르면(off-by-one) → invalid', views[5].coordinate === 'invalid', text.slice(12, 16));
check('problemText 없는 항목은 뺀다(좌표로 표현을 만들지 않는다)', views.length === 6);
check('locations 가 배열이 아니면 빈 목록', parseSignalLocations(null, text).length === 0 && parseSignalLocations({}, text).length === 0);
check('검사한 글을 모르면 강조하지 않는다(invalid)', parseSignalLocations([{ problemText: 'Cures', start: 0, end: 5 }], null)[0].coordinate === 'invalid');

console.log('\n[UTF-16 위치]');
const emoji = '😀 무첨가 보장';
const ev = parseSignalLocations([{ problemText: '무첨가', start: 3, end: 6 }, { problemText: '무첨가', start: 2, end: 5 }], emoji);
check('서로게이트 쌍(😀=2) 뒤 위치 3~6 → valid', ev[0].coordinate === 'valid', emoji.slice(3, 6));
check('코드포인트 기준 위치(2~5)는 글자가 달라 invalid', ev[1].coordinate === 'invalid');

console.log('\n[강조 적용 조건]');
const settled = { checkState: 'settled', checkedText: text, displayedText: text };
check('settled · 같은 글 → 정상 좌표만 강조', j(signalHighlightRanges(views, settled)) === j([{ start: 0, end: 10 }]));
check('미저장 초안(보이는 글 ≠ 검사한 글) → 강조 없음', signalHighlightRanges(views, { ...settled, displayedText: `${text} ` }).length === 0);
check('검사 중 · 준비 중(outdated) · 실패 → 강조 없음', ['in_progress', 'outdated', 'failed', null].every((s) => signalHighlightRanges(views, { ...settled, checkState: s }).length === 0));
check('좌표 없는 표현을 글에서 찾아 강조하지 않는다(두 번째 Cures acne 위치 없음)', !signalHighlightRanges(parseSignalLocations([{ problemText: 'Cures acne', start: null, end: null }], text), settled).length);
const overlap = parseSignalLocations([{ problemText: 'acne fast', start: 6, end: 15 }, { problemText: 'Cures acne', start: 0, end: 10 }, { problemText: 'Cures acne', start: 17, end: 27 }], text);
check('겹치는 범위는 앞선 것만 · 위치 순', j(signalHighlightRanges(overlap, settled)) === j([{ start: 0, end: 10 }, { start: 17, end: 27 }]));

console.log('\n[목록 키 · itemKey]');
const keys = signalListKeys([
  { blockId: 1, code: 'prohibited_expression', itemKey: null },
  { blockId: 1, code: 'prohibited_expression', itemKey: 'a' },
  { blockId: 1, code: 'prohibited_expression', itemKey: '∅' },
  { blockId: 2, code: 'prohibited_expression', itemKey: null },
  { blockId: 1, code: 'prohibited_expression', itemKey: 'a' },
]);
check('(blockId, code, itemKey) — null 과 문자열 「∅」은 다르다', new Set(keys).size === keys.length && keys[0] !== keys[2]);
check('한 응답 안 중복 키에는 순번만 붙인다', keys[4] === `${keys[1]}#2`);
check('itemKey 없음 · 빈 값 · 숫자 → null(이전 결과처럼 · 키를 만들지 않는다)', [{}, { itemKey: '' }, { itemKey: 3 }, { itemKey: null }].every((s) => signalItemKeyOf(s) === null) && signalItemKeyOf({ itemKey: 'x' }) === 'x');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
