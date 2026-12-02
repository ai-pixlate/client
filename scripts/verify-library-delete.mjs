/**
 * M1 결과물 카드 삭제 판단(lib/library/delete.ts) 순수 검증 — 운영 플래그 · 결과 반영 · 제목.
 * 실행: npm run verify:library-delete
 */

import { LIBRARY_DELETE_SERVER_RELEASED, applyLibraryDeleteResults, libraryDeleteTitle } from '../lib/library/delete.ts';

let pass = 0;
let fail = 0;
function check(name, ok) {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
}
const ids = (set) => [...set].sort((a, b) => a - b).join(',');

check('운영 플래그 false(서버 계약 · 구현 없음)', LIBRARY_DELETE_SERVER_RELEASED === false);
const sel = new Set([9001, 9003, 9004]);
const all = applyLibraryDeleteResults(sel, [{ jobId: 9001, ok: true }, { jobId: 9003, ok: true }]);
check('성공한 카드만 선택에서 뺀다(요청 밖 선택은 유지)', ids(all.selection) === '9004' && ids(all.deleted) === '9001,9003' && all.failed.length === 0);
const part = applyLibraryDeleteResults(sel, [{ jobId: 9001, ok: false }, { jobId: 9003, ok: true }]);
check('일부 실패 — 실패한 카드는 선택된 채 남는다', ids(part.selection) === '9001,9004' && ids(part.failed) === '9001');
check('입력 선택을 바꾸지 않는다', ids(sel) === '9001,9003,9004');
check('결과 없음 → 그대로', ids(applyLibraryDeleteResults(sel, []).selection) === '9001,9003,9004');
check('제목', libraryDeleteTitle(2) === '선택한 카드 2개를 삭제할까요?');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
