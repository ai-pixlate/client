/**
 * N6 최종 렌더 경계 실패 기록 → N5 현재 문제 블록 판정(lib/n5/final-render-boundary.ts) 순수 검증 — BE 제안 · 정본 미반영 · 운영 미연결.
 * 실행: npm run verify:n5-final-render-boundary
 */

import { currentServerBoundary, mergeBoundaryBlockSources, readFinalRenderBoundaryFailure } from '../lib/n5/final-render-boundary.ts';

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ${detail}` : ''}`);
}
const ids = (set) => [...set].sort((a, b) => a - b).join(',');

const failure = (sections, extra = {}) => ({ finalRenderBoundaryFailure: { renderTaskId: 80001, rule: 'opaque-rule', sections, ...extra } });
const current = new Map([
  [1, { included: true, fingerprint: 'fp-1' }],
  [2, { included: true, fingerprint: 'fp-2-new' }],
  [3, { included: false, fingerprint: 'fp-3' }],
  [4, { included: true, fingerprint: null }],
]);

console.log('\n[읽기 — 구형 · null · 형식]');
check('필드 없음(구형 서버) → unsupported', readFinalRenderBoundaryFailure({ sections: [] }).kind === 'unsupported');
check('null → none', readFinalRenderBoundaryFailure({ finalRenderBoundaryFailure: null }).kind === 'none');
check('응답이 객체가 아님 → unsupported', readFinalRenderBoundaryFailure(null).kind === 'unsupported');
check('묶음이 객체가 아님 → invalid', readFinalRenderBoundaryFailure({ finalRenderBoundaryFailure: 'x' }).kind === 'invalid');
check('renderTaskId 없음 → invalid', readFinalRenderBoundaryFailure({ finalRenderBoundaryFailure: { sections: [] } }).kind === 'invalid');
check('sections 배열 아님 → invalid', readFinalRenderBoundaryFailure({ finalRenderBoundaryFailure: { renderTaskId: 1, sections: {} } }).kind === 'invalid');
{
  const read = readFinalRenderBoundaryFailure(failure([
    { sectionId: 1, kind: 'section_clip', blockIds: [11], inputFingerprint: 'fp-1' },
    { sectionId: 1, kind: 'final_image', blockIds: [12], inputFingerprint: '' },
    { sectionId: '2', kind: 'final_image', blockIds: [21], inputFingerprint: 'fp-2' },
    { sectionId: 2, kind: 'final_image', blockIds: ['21'], inputFingerprint: 'fp-2' },
    { sectionId: 2, blockIds: [21], inputFingerprint: 'fp-2' },
  ]));
  check('형식이 틀린 섹션 기록만 버리고 문제로 남김', read.kind === 'value' && read.sections.length === 1 && read.problems.length === 4);
  check('rule 은 원문 그대로(해석하지 않음)', read.kind === 'value' && read.rule === 'opaque-rule');
}

console.log('\n[현재 입력 지문 대조]');
{
  const read = readFinalRenderBoundaryFailure(failure([
    { sectionId: 1, kind: 'section_clip', blockIds: [11, 12], inputFingerprint: 'fp-1' },
    { sectionId: 2, kind: 'section_clip', blockIds: [21], inputFingerprint: 'fp-2-old' },
    { sectionId: 3, kind: 'final_image', blockIds: [31], inputFingerprint: 'fp-3' },
    { sectionId: 4, kind: 'final_image', blockIds: [41], inputFingerprint: 'fp-4' },
    { sectionId: 9, kind: 'final_image', blockIds: [91], inputFingerprint: 'fp-9' },
  ]));
  const result = currentServerBoundary(read, current);
  check('지문 일치 → 현재 문제 블록', ids(result.blockIds) === '11,12' && ids(result.sectionIds) === '1');
  const reasons = Object.fromEntries(result.ignored.map((r) => [r.sectionId, r.reason]));
  check('지문 불일치 → 과거 기록(stale)', reasons[2] === 'stale' && !result.blockIds.has(21));
  check('제외 섹션 → 확정 차단에 넣지 않음', reasons[3] === 'excluded' && !result.blockIds.has(31));
  check('지금 지문 모름 → 최신으로 추정하지 않음', reasons[4] === 'current-unknown' && !result.blockIds.has(41));
  check('지금 없는 섹션 → 넣지 않음', reasons[9] === 'missing-section' && !result.blockIds.has(91));
}
for (const [name, read] of [['unsupported', { kind: 'unsupported' }], ['none', { kind: 'none' }], ['invalid', { kind: 'invalid', problems: [] }]]) {
  const r = currentServerBoundary(read, current);
  check(`${name} → 서버 기록 표시 없음`, r.blockIds.size === 0 && r.sectionIds.size === 0 && r.ignored.length === 0);
}

console.log('\n[중복 방지 — 같은 블록의 여러 kind]');
{
  const read = readFinalRenderBoundaryFailure(failure([
    { sectionId: 1, kind: 'section_clip', blockIds: [11, 11], inputFingerprint: 'fp-1' },
    { sectionId: 1, kind: 'final_image', blockIds: [11], inputFingerprint: 'fp-1' },
    { sectionId: 1, kind: 'final_image', blockIds: [], inputFingerprint: 'fp-1' },
  ]));
  const result = currentServerBoundary(read, current);
  check('블록 한 번만', result.blockIds.size === 1 && result.blockIds.has(11));
  check('kind 는 원문 그대로 중복 없이 모음', JSON.stringify(result.kindsByBlock.get(11)) === JSON.stringify(['section_clip', 'final_image']));
  check('블록 없는 기록도 섹션은 남김', result.sectionIds.has(1));
}

console.log('\n[FE 자체 판정과 서버 기록 — 출처 분리]');
{
  const merged = mergeBoundaryBlockSources(new Set([5]), new Set([11, 5]));
  check('합집합(중복 없음)', ids(merged.all) === '5,11');
  check('출처 유지', ids(merged.fromFe) === '5' && ids(merged.fromServer) === '5,11');
  check('FE 가 정상이어도 서버 기록은 남는다', ids(mergeBoundaryBlockSources(new Set(), new Set([11])).all) === '11');
  check('서버 기록이 없어도 FE 판정은 남는다', ids(mergeBoundaryBlockSources(new Set([5]), new Set()).all) === '5');
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
