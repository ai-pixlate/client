/**
 * N5 자리 맞춤 판정 상태(lib/n5/fit-judgement.ts) 순수 검증 — 표시 상태 · 섹션 렌더 신호 · 섹션 판정(운영 N5 패널이 use-n5-fit-judgement.ts 로 쓴다).
 * 실행: npm run verify:n5-fit-judgement
 */

import { N5_FIT_DEV_SCENARIOS, buildN5FinalImageFrames, isN5FitAwaitingRenderBinding, isN5FitSignalUnsettled, judgeN5FitSection, n5FitAbsenceOf, n5FitDisplay, n5FitInputKey, n5FitSignalKey, n5FitView, n5SectionFitSignal, reduceN5FitStates, runN5FitScenario } from '../lib/n5/fit-judgement.ts';
import { adoptionPendingKey } from '../lib/n5/preview-state.ts';
import { buildFinalSectionOffsets } from '../lib/n5/typeset-final-output.ts';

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

console.log('\n[운영 연결] 섹션 렌더 상태 → 판정 신호(/preview attempt.status · isCurrent 만)');
{
  const sig = (kind, attempt, result) => n5SectionFitSignal({ kind, attempt: attempt == null ? null : { taskId: attempt }, result: result == null ? null : { taskId: result } });
  check('current(isCurrent=true · 채택 결과) → completed · 시도 번호 = result taskId', JSON.stringify(sig('current', 7, 7)) === JSON.stringify({ kind: 'completed', attempt: 7 }));
  check('waiting · running → judging · 시도 번호 = attempt taskId', sig('waiting', 8, 7).kind === 'judging' && sig('running', 8, 7).attempt === 8);
  check('failed → failed(이전 완료 판정 유지)', JSON.stringify(sig('failed', 9, 7)) === JSON.stringify({ kind: 'failed', attempt: 9 }));
  const stale = (reason, attempt) => n5SectionFitSignal({ kind: 'stale', attempt: attempt == null ? null : { taskId: attempt }, result: { taskId: 7 }, staleReason: reason });
  check('stale 채택 대기(adoption-pending · 끝난 시도 8) → judging 8', JSON.stringify(stale('adoption-pending', 8)) === JSON.stringify({ kind: 'judging', attempt: 8 }));
  check('새 시도 없는 stale(input-changed · renderer-changed) → none(끝나지 않는 로딩을 만들지 않음)', stale('input-changed', null).kind === 'none' && stale('renderer-changed', null).kind === 'none');
  check('excluded · missing(시도 없음) · invalid-contract → none(판정을 만들지 않음)', ['excluded', 'missing', 'invalid-contract'].every((k) => sig(k, null, null).kind === 'none'));
  check('current 인데 결과 없음 → none', sig('current', null, null).kind === 'none');
  const miss = (extra) => n5SectionFitSignal({ kind: 'missing', attempt: { taskId: 8 }, result: null, ...extra });
  check('missing 채택 대기(표시 결과 없음) → judging 8 · 이유 없으면 none', miss({ staleReason: 'adoption-pending' }).kind === 'judging' && miss({}).kind === 'none');
  check('한 번 다시 받아도 그대로(채택 거절) → failed 8', JSON.stringify(miss({ staleReason: 'adoption-pending', adoptionSettled: true })) === JSON.stringify({ kind: 'failed', attempt: 8 }));
}

console.log('\n[채택 대기] 시작 · 성공 · 거절 · 연속 수정');
{
  const LAST = { issues: ['overlap'] };
  const pending = (attempt, settled = false) => n5SectionFitSignal({ kind: 'stale', attempt: { taskId: attempt }, result: { taskId: 7 }, staleReason: 'adoption-pending', adoptionSettled: settled });
  const apply = (m, s, ids = [1, 2], judgement = { issues: [] }) => {
    if (s.kind === 'judging') return reduceN5FitStates(m, { type: 'start', attempt: s.attempt, blockIds: ids });
    if (s.kind === 'failed') return reduceN5FitStates(m, { type: 'failure', attempt: s.attempt, blockIds: ids });
    let next = reduceN5FitStates(m, { type: 'start', attempt: s.attempt, blockIds: ids });
    for (const blockId of ids) next = reduceN5FitStates(next, { type: 'success', attempt: s.attempt, blockId, judgement });
    return next;
  };
  const done = (attempt) => n5SectionFitSignal({ kind: 'current', attempt: { taskId: attempt }, result: { taskId: attempt } });
  const base = apply(new Map(), done(7), [1, 2], LAST);
  const wait8 = apply(base, pending(8));
  check('채택 대기 → 판정 중 · 이전 판정 유지', n5FitView(wait8.get(1)).loading && issues(n5FitView(wait8.get(1))) === 'overlap');
  const ok8 = apply(wait8, done(8));
  check('채택 성공 → 최신 판정 반영 · 종료', !n5FitView(ok8.get(1)).loading && issues(n5FitView(ok8.get(1))) === '');
  const rej8 = apply(wait8, pending(8, true));
  check('채택 거절 → 마지막 판정 유지 · 종료', !n5FitView(rej8.get(1)).loading && issues(n5FitView(rej8.get(1))) === 'overlap');
  const wait9 = apply(wait8, n5SectionFitSignal({ kind: 'running', attempt: { taskId: 9 }, result: { taskId: 7 } }));
  check('이전 입력(8) 거절 → 최신 입력(9) 판정 중 유지', n5FitView(apply(wait9, pending(8, true)).get(1)).loading);
  check('이전 입력(8)의 늦은 성공 → 최신 입력(9) 판정 중 · 마지막 판정 유지', (() => { const v = n5FitView(reduceN5FitStates(wait9, { type: 'success', attempt: 8, blockId: 1, judgement: { issues: ['image-boundary'] } }).get(1)); return v.loading && issues(v) === 'overlap'; })());
  const part = reduceN5FitStates(wait9, { type: 'success', attempt: 9, blockId: 1, judgement: { issues: ['image-boundary'] } });
  check('일부 블록만 완료 → 나머지 판정 중 · 경계 이탈 남음', !n5FitView(part.get(1)).loading && issues(n5FitView(part.get(1))) === 'image-boundary' && n5FitView(part.get(2)).loading);
  check('채택된 결과를 아직 판정하지 않은 렌더 → 판정 중(중간 활성 구간 없음)', isN5FitSignalUnsettled(done(8), 'judging:8') && isN5FitSignalUnsettled(done(8), 'completed:7:1'));
  check('판정 기록 뒤 · 첫 진입 · 측정기 재준비 → 판정 중 아님', !isN5FitSignalUnsettled(done(8), n5FitSignalKey(done(8), 1)) && !isN5FitSignalUnsettled(done(8), undefined) && !isN5FitSignalUnsettled(done(8), 'completed:8:0'));
  check('거절 · 실패 · 신호 없음 → 판정 중 아님', !isN5FitSignalUnsettled(pending(8, true), 'judging:8') && !isN5FitSignalUnsettled({ kind: 'none' }, 'judging:8'));
  const key = (attempt, fp) => adoptionPendingKey(501, { staleReason: 'adoption-pending', attempt: { taskId: attempt } }, fp);
  check('대기 서명 — 시도 · 저장 입력이 다르면 다른 대기', new Set([key(8, 'a'), key(9, 'a'), key(8, 'b')]).size === 3 && adoptionPendingKey(501, { staleReason: 'input-changed', attempt: { taskId: 8 } }, 'a') === null);
}

console.log('\n[표시] 자리 맞춤 네 단계 중 하나(F-CFM-05 ⑤ · F-TRN-04 ⑫)');
{
  const d = (issueList, overflowing = false, fontScale = 0.9) => n5FitDisplay({ issues: issueList, overflowing, fontScale });
  check('축소 없음(줄바꿈 · 폭 조정만 포함) → 표시 없음', d([], false, 1) === 'none');
  check('축소 + 정상 → 줄여서 맞췄음', d([]) === 'shrunk');
  check('축소 + 겹침 → 겹침만', d(['overlap']) === 'overlap');
  check('축소 + 경계 이탈 → 경계 이탈만', d(['image-boundary']) === 'image-boundary');
  check('축소 + 넘침 → 표시 없음(넘침 미노출)', d(['overflow'], true) === 'none');
  check('겹침 + 경계 이탈 → 확정을 막는 경계 이탈 하나', d(['overlap', 'image-boundary']) === 'image-boundary');
}

console.log('\n[운영 연결] 섹션 판정 — 넘침(서버) · 겹침(판정 박스) · 이미지 경계 이탈(실제 ink)');
{
  const box = (y, h) => ({ x: 10, y, width: 200, height: h });
  const ink = (top, bottom) => ({ left: 12, top, right: 180, bottom });
  const r = judgeN5FitSection(
    [
      { id: 1, overflow: true, savedBox: box(10, 40), judgeBox: box(10, 70), ink: ink(12, 60) },
      { id: 2, overflow: false, savedBox: box(60, 40), judgeBox: box(60, 40), ink: ink(62, 98) },
      { id: 3, overflow: null, savedBox: box(200, 40), judgeBox: box(200, 40), ink: ink(202, 240) },
      { id: 4, overflow: false, savedBox: box(300, 40), judgeBox: box(300, 40), ink: 'unmeasured' },
      { id: 5, overflow: false, savedBox: box(400, 40), judgeBox: box(400, 120), ink: ink(402, 500.1) },
      { id: 6, overflow: false, savedBox: box(150, 10), judgeBox: box(150, 10), ink: null },
    ],
    { width: 300, height: 500 },
    100,
    { width: 300, height: 700 },
  );
  check('서버 넘침 true → overflow', r.get(1).issues.includes('overflow'));
  check('자동 높이 판정 박스로 겹치면 양쪽 블록 모두 overlap(1 ↔ 2)', r.get(1).issues.includes('overlap') && r.get(2).issues.includes('overlap'));
  check('서버 넘침 값 없음(null) → overflow unknown(문제 없음 아님)', r.get(3).unknown.includes('overflow') && !r.get(3).issues.includes('overflow'));
  check('ink 측정 실패 → image-boundary unknown(정상 아님)', r.get(4).unknown.includes('image-boundary') && !r.get(4).issues.includes('image-boundary'));
  check('ink 가 섹션 아래(500.1 > 섹션 높이 500)로 — 최종 이미지 안(offset 100 + 500.1 < 700)이어도 섹션 촬영에서 잘리면 이탈 · 일반 넘침과 별개', r.get(5).issues.includes('image-boundary') && !r.get(5).issues.includes('overflow'));
  check('같은 블록의 이탈은 한 번만(섹션 · 최종 둘 다여도 issue 1개)', r.get(5).issues.filter((k) => k === 'image-boundary').length === 1);
  check('ink 가 이미지 안 → 경계 이탈 없음', !r.get(2).issues.includes('image-boundary') && !r.get(2).unknown.includes('image-boundary'));
  check('그린 글자 없음(ink null) → 경계 이탈 없음', r.get(6).issues.length === 0 && r.get(6).unknown.length === 0);
  const one = (inkValue, section, offset, img) =>
    judgeN5FitSection([{ id: 9, overflow: false, savedBox: box(0, 10), judgeBox: box(0, 10), ink: inkValue }], section, offset, img).get(9);
  const sec = { width: 200, height: 100 };
  const big = { width: 400, height: 1000 };
  check('최종 출력 위치를 모르면(offset 없음) 경계 이탈 unknown', one(ink(1, 9), sec, undefined, big).unknown.includes('image-boundary'));
  check('섹션 크기를 모르면 경계 이탈 unknown', one(ink(1, 9), null, 0, big).unknown.includes('image-boundary'));
  const at = (l, t, rr, bb) => ({ left: l, top: t, right: rr, bottom: bb });
  check('섹션 위로 이탈(top -0.1)', one(at(5, -0.1, 50, 20), sec, 300, big).issues.includes('image-boundary'));
  check('섹션 왼쪽으로 이탈(left -0.1)', one(at(-0.1, 5, 50, 20), sec, 300, big).issues.includes('image-boundary'));
  check('최대 폭(400)보다 좁은 섹션(200)의 오른쪽 이탈(right 200.1) — 최종 이미지 안이어도 이탈', one(at(5, 5, 200.1, 20), sec, 300, big).issues.includes('image-boundary'));
  check('다음 섹션으로 넘어감(bottom 100.1) — 최종 이미지 안이어도 이탈', one(at(5, 5, 50, 100.1), sec, 300, big).issues.includes('image-boundary'));
  check('섹션 경계와 같으면(right 200 · bottom 100) 이탈 아님(허용 오차 0)', !one(at(0, 0, 200, 100), sec, 300, big).issues.includes('image-boundary'));
  check('최종 합성 이미지 경계 검사 유지 — 섹션 안이어도 최종 이미지 밖(offset 950 + 60 > 1000)이면 이탈', one(at(5, 5, 50, 60), sec, 950, big).issues.includes('image-boundary'));
}

console.log('\n[운영 연결] 마지막 완료 판정 보존 · 늦은 응답 · unknown 보존');
{
  let st = new Map();
  st = reduceN5FitStates(st, { type: 'start', attempt: 10, blockIds: [1, 2] });
  st = reduceN5FitStates(st, { type: 'success', attempt: 10, blockId: 1, judgement: { issues: ['image-boundary'], unknown: [] } });
  st = reduceN5FitStates(st, { type: 'success', attempt: 10, blockId: 2, judgement: { issues: [], unknown: ['image-boundary'] } });
  check('완료 — 경계 이탈 · unknown 을 그대로 기억', n5FitView(st.get(1)).issues.join() === 'image-boundary' && n5FitView(st.get(2)).unknown.join() === 'image-boundary');
  st = reduceN5FitStates(st, { type: 'start', attempt: 11, blockIds: [1, 2] });
  check('새 시도 판정 중 — 이전 판정 유지 · 경고 없던 블록도 로딩', n5FitView(st.get(1)).issues.join() === 'image-boundary' && n5FitView(st.get(2)).loading);
  st = reduceN5FitStates(st, { type: 'success', attempt: 10, blockId: 1, judgement: { issues: [] } });
  check('이전 시도(10)의 늦은 결과는 버린다', n5FitView(st.get(1)).issues.join() === 'image-boundary' && n5FitView(st.get(1)).loading);
  st = reduceN5FitStates(st, { type: 'failure', attempt: 11, blockIds: [1, 2] });
  check('실패 — 로딩 끝 · 마지막 완료 판정 유지', !n5FitView(st.get(1)).loading && n5FitView(st.get(1)).issues.join() === 'image-boundary');
  check('기록 없음(새로고침) — 판정 없음(hasCompleted false)은 문제 없음과 다르다', n5FitView(undefined).hasCompleted === false);
}

console.log('\n[PM 12-01] 겹침 상대 · 원본별 최종 이미지 · 판정 없음 이유');
{
  const box = (y, h) => ({ x: 10, y, width: 200, height: h });
  const r = judgeN5FitSection(
    [
      { id: 1, overflow: false, savedBox: box(10, 40), judgeBox: box(10, 70), ink: null },
      { id: 2, overflow: false, savedBox: box(60, 40), judgeBox: box(60, 40), ink: null },
      { id: 3, overflow: false, savedBox: box(300, 40), judgeBox: box(300, 40), ink: null },
    ],
    { width: 300, height: 500 },
    0,
    { width: 300, height: 500 },
  );
  check('겹침 상대를 양쪽에 남긴다(1 ↔ 2) · 겹치지 않으면 빈 목록', r.get(1).overlapWith.join() === '2' && r.get(2).overlapWith.join() === '1' && r.get(3).overlapWith.length === 0);
  let st = new Map();
  st = reduceN5FitStates(st, { type: 'start', attempt: 1, blockIds: [1] });
  st = reduceN5FitStates(st, { type: 'success', attempt: 1, blockId: 1, judgement: r.get(1) });
  check('완료 판정이 겹침 상대를 기억한다', n5FitView(st.get(1)).overlapWith.join() === '2');

  const frames = buildN5FinalImageFrames(
    [
      { id: 11, sourceImageId: 1, sectionOrder: 1, width: 860, height: 400, bucket: 'include' },
      { id: 12, sourceImageId: 1, sectionOrder: 2, width: 860, height: 300, bucket: 'exclude' },
      { id: 13, sourceImageId: 1, sectionOrder: 3, width: 700, height: 500, bucket: 'include' },
      { id: 21, sourceImageId: 2, sectionOrder: 4, width: 1000, height: 600, bucket: 'include' },
    ],
    buildFinalSectionOffsets,
  );
  check('원본 1: 포함 섹션만 쌓는다(11 → 0, 13 → 400 · 제외 12 건너뜀) · 높이 900 · 폭 = 포함 최댓값 860', frames.get(11).offset === 0 && frames.get(13).offset === 400 && !frames.has(12) && frames.get(13).image.height === 900 && frames.get(13).image.width === 860);
  check('다른 원본(2)은 따로 — offset 0 · 높이 600 · 폭 1000(원본 1 과 합치지 않는다)', frames.get(21).offset === 0 && frames.get(21).image.height === 600 && frames.get(21).image.width === 1000);
  check('판정 없음 이유 — 서버 result 없음 = 처음부터 없음', n5FitAbsenceOf({ kind: 'failed', attempt: { taskId: 3 }, result: null }) === 'never');
  check('판정 없음 이유 — 서버 이전 result 는 있으나 최신 아님(새로고침 뒤 렌더 실패 등)', n5FitAbsenceOf({ kind: 'failed', attempt: { taskId: 3 }, result: { taskId: 2 } }) === 'previous-not-current');
}

console.log('\n[12-07] 저장 입력 연결 · 판정 입력 지문');
{
  const ready = { input: { kind: 'ready' }, renderBlocks: [{ blockId: 7 }] };
  const bound = { id: 7, revision: 2, translatedText: 'A', renderBinding: { revision: 2, text: 'A', box: { x: 0, y: 860, width: 300, height: 40 }, style: { fontScale: 0.5 } } };
  const unbound = { ...bound, renderBinding: null };
  check('renderInput 에 있는데 연결 안 됨(A ≠ B) → 저장 입력 대기(경계 판정 안 함)', isN5FitAwaitingRenderBinding(ready, unbound) === true);
  check('연결됨 → 대기 아님', isN5FitAwaitingRenderBinding(ready, bound) === false);
  check('renderInput 준비 중(이전 계약 · preparing) → 기존대로 블록 값으로 잰다', isN5FitAwaitingRenderBinding({ input: { kind: 'preparing' }, renderBlocks: [] }, unbound) === false);
  check('renderInput 에 없는 블록 → 대기 아님', isN5FitAwaitingRenderBinding({ input: { kind: 'ready' }, renderBlocks: [{ blockId: 8 }] }, unbound) === false);
  check('연결 전 · 후 판정 입력 지문이 다르다(같은 시도라도 다시 판정)', n5FitInputKey([unbound]) !== n5FitInputKey([bound]));
  check('같은 입력 → 같은 지문(확대 · 스크롤로 다시 판정하지 않는다)', n5FitInputKey([bound]) === n5FitInputKey([{ ...bound, renderBinding: { ...bound.renderBinding, box: { ...bound.renderBinding.box } } }]));
  check('저장 박스 · 배율이 바뀌면 지문이 바뀐다', n5FitInputKey([bound]) !== n5FitInputKey([{ ...bound, renderBinding: { ...bound.renderBinding, style: { fontScale: 1 } } }]) && n5FitInputKey([bound]) !== n5FitInputKey([{ ...bound, renderBinding: { ...bound.renderBinding, box: { x: 0, y: 900, width: 300, height: 40 } } }]));
  const sig = n5FitSignalKey({ kind: 'completed', attempt: 9 }, 1);
  check('입력 지문을 붙인 key 도 같은 시도로 본다(판정 중으로 되돌리지 않는다)', !isN5FitSignalUnsettled({ kind: 'completed', attempt: 9 }, `${sig}#${n5FitInputKey([bound])}`));
}

console.log('\n[12-08] 겹침 판정 임시 비활성(overlap=false · lib/n5/overlap-release.ts)');
{
  const box = (y, h) => ({ x: 10, y, width: 200, height: h });
  const ink = (top, bottom) => ({ left: 12, top, right: 180, bottom });
  const input = [
    { id: 1, overflow: true, savedBox: box(10, 40), judgeBox: box(10, 70), ink: ink(12, 60) },
    { id: 2, overflow: false, savedBox: box(60, 40), judgeBox: box(60, 40), ink: ink(62, 98) },
    { id: 5, overflow: false, savedBox: box(400, 40), judgeBox: box(400, 120), ink: ink(402, 500.1) },
  ];
  const on = judgeN5FitSection(input, { width: 300, height: 500 }, 100, { width: 300, height: 700 });
  const off = judgeN5FitSection(input, { width: 300, height: 500 }, 100, { width: 300, height: 700 }, { overlap: false });
  check('켜짐(기본) → 같은 입력에서 겹침이 잡힌다(1 ↔ 2)', on.get(1).issues.includes('overlap') && on.get(2).issues.includes('overlap'));
  check('꺼짐 → 겹침 없음 · 상대 없음 · unknown 에도 넣지 않는다', [1, 2, 5].every((id) => !off.get(id).issues.includes('overlap') && off.get(id).overlapWith.length === 0 && !off.get(id).unknown.includes('overlap')));
  check('꺼짐이어도 넘침 · 이미지 경계 이탈은 그대로', off.get(1).issues.includes('overflow') && off.get(5).issues.includes('image-boundary'));
  check('꺼짐 → 칸 표시가 겹침이 되지 않는다', n5FitDisplay({ issues: off.get(2).issues, overflowing: false, fontScale: 1 }) !== 'overlap');
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
