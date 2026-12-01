/**
 * N5 자리 맞춤 판정 표시 상태(lib/n5/fit-judgement.ts) 순수 검증 — 개발 준비 단계(운영 화면 미연결).
 * 실행: npm run verify:n5-fit-judgement
 */

import { N5_FIT_DEV_SCENARIOS, n5FitView, reduceN5FitStates, runN5FitScenario } from '../lib/n5/fit-judgement.ts';

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ${detail}` : ''}`);
}
const scenario = (id) => {
  const s = N5_FIT_DEV_SCENARIOS.find((x) => x.id === id);
  const states = runN5FitScenario(s.events);
  return (blockId) => n5FitView(states.get(blockId));
};
const issues = (v) => v.issues.join(',');

console.log('\n[1] 정책 시나리오 6건');
const s1 = scenario('no-warning-judging')(101);
check('1. 경고 없던 블록도 판정 중 로딩', s1.loading && s1.issues.length === 0 && s1.hasCompleted);
const s2 = scenario('overflow-judging')(201);
check('2. 판정 중에도 이전 넘침 유지 + 로딩', s2.loading && issues(s2) === 'overflow');
const s3 = scenario('overlap-failed')(301);
check('3. 실패 → 로딩 끝 · 이전 겹침 유지', !s3.loading && issues(s3) === 'overlap');
const s4 = scenario('new-success')(401);
check('4. 성공 → 최신 결과로 바뀜(넘침 → 이미지 경계 이탈)', !s4.loading && issues(s4) === 'image-boundary');
const s5 = scenario('never-completed')(501);
check('5. 완료 판정 없음 → 로딩만 · 완료 이력 없음', s5.loading && s5.issues.length === 0 && !s5.hasCompleted);
const s6 = scenario('same-section-many');
check('6. 여러 블록 — 아직 판정 중인 블록은 이전 결과 + 로딩', s6(601).loading && s6(602).loading && issues(s6(602)) === 'overflow,overlap');
check('6. 먼저 끝난 블록만 로딩 끝 · 최신 결과', !s6(603).loading && issues(s6(603)) === 'overflow');

console.log('\n[2] 늦은 결과 · 범위 밖');
let st = reduceN5FitStates(new Map(), { type: 'start', attempt: 1, blockIds: [1] });
st = reduceN5FitStates(st, { type: 'start', attempt: 2, blockIds: [1] });
const late = reduceN5FitStates(st, { type: 'success', attempt: 1, blockId: 1, judgement: { issues: ['overflow'] } });
check('이전 시도(1)의 늦은 성공은 버린다 · 시도 2 로딩 유지', late === st && n5FitView(late.get(1)).loading);
const lateFail = reduceN5FitStates(st, { type: 'failure', attempt: 1, blockIds: [1] });
check('이전 시도의 늦은 실패도 버린다', lateFail === st);
const afterFail = reduceN5FitStates(reduceN5FitStates(st, { type: 'failure', attempt: 2, blockIds: [1] }), { type: 'success', attempt: 2, blockId: 1, judgement: { issues: ['overlap'] } });
check('실패로 끝난 시도의 뒤늦은 성공은 받지 않는다', n5FitView(afterFail.get(1)).issues.length === 0 && !n5FitView(afterFail.get(1)).loading);
const outside = reduceN5FitStates(st, { type: 'success', attempt: 2, blockId: 99, judgement: { issues: ['overflow'] } });
check('판정 범위에 없던 블록의 결과는 무시', outside === st && outside.get(99) === undefined);
check('상태가 없는 블록 → 로딩 없음 · 문제 없음 · 완료 이력 없음', (() => { const v = n5FitView(undefined); return !v.loading && v.issues.length === 0 && !v.hasCompleted; })());
const ordered = reduceN5FitStates(reduceN5FitStates(new Map(), { type: 'start', attempt: 1, blockIds: [7] }), { type: 'success', attempt: 1, blockId: 7, judgement: { issues: ['image-boundary', 'overflow', 'overlap'] } });
check('표시 순서 넘침 → 겹침 → 이미지 경계 이탈', issues(n5FitView(ordered.get(7))) === 'overflow,overlap,image-boundary');
const startTwice = reduceN5FitStates(ordered, { type: 'start', attempt: 2, blockIds: [7] });
check('입력 상태를 바꾸지 않는다(불변)', ordered.get(7).judgingAttempt === null && startTwice.get(7).judgingAttempt === 2);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
