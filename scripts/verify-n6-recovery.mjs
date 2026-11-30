/**
 * N5 확정 응답 정합 · N6 최종 렌더 실패 [중단] → N5 복귀 — 순수 로직 자동 검증.
 *
 * lib/n5/confirm-response.ts · lib/processing/abort-outcome.ts · lib/n6/release-scope.ts 는 React 도 브라우저 API 도 쓰지 않아
 * Node 에서 그대로 불러온다. N6 [중단]은 BE 11/28 제안 계약(실서버 미배포)이라 여기서는 판단 규칙과 켜는 조건만 본다.
 *
 * 실행:  npm run verify:n6-recovery
 */

import { isUnexpectedConfirmStep, toConfirmResult } from '../lib/n5/confirm-response.ts';
import { ABORT_NOTICE, ABORT_RETURN_STEP, resolveAbortOutcome } from '../lib/processing/abort-outcome.ts';
import { N6_ABORT_SERVER_RELEASED, isN6AbortEnabled } from '../lib/n6/release-scope.ts';

let pass = 0;
let fail = 0;

function check(name, condition, detail = '') {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${name}  ${detail}`);
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const status = (currentStep, isCancelled = false) => ({ kind: 'status', currentStep, isCancelled });

console.log('확정 200 응답 — 세 필드(실서버)와 전체 Job(명세)을 같은 세 값으로');
{
  const r = toConfirmResult({ jobId: 412, status: 'processing', currentStep: 'N6' });
  check('세 필드 · 숫자 jobId → 문자열', same(r, { jobId: '412', status: 'processing', currentStep: 'N6' }), JSON.stringify(r));
}
{
  const r = toConfirmResult({ jobId: 'job-1', status: 'failed', currentStep: 'N6' });
  check('세 필드 · status failed 도 그대로 둔다(성공으로 바꾸지 않음)', r.status === 'failed' && r.currentStep === 'N6');
}
{
  const r = toConfirmResult({ id: 412, brandId: 3, productName: '상품', status: 'review', userFacingStatus: 'reviewing', currentStep: 'N6' });
  check('전체 Job · id → jobId, 다른 필드는 버린다', same(r, { jobId: '412', status: 'review', currentStep: 'N6' }), JSON.stringify(r));
}
{
  const r = toConfirmResult({ jobId: 7, id: 9, status: 'processing', currentStep: 'N6' });
  check('jobId 와 id 가 함께 오면 jobId 우선', r.jobId === '7');
}
for (const [label, body] of [
  ['null', null],
  ['빈 본문', {}],
  ['배열', [1, 2]],
  ['문자열', 'ok'],
  ['빈 문자열 값', { jobId: '', status: '', currentStep: '' }],
  ['형식 밖 값', { jobId: { x: 1 }, status: 3, currentStep: true }],
]) {
  const r = toConfirmResult(body);
  // 숫자는 문자열로 받는다(jobId 와 같은 규칙) — 그 밖의 모양은 null 로 두고 추정해 채우지 않는다
  const expectedStatus = label === '형식 밖 값' ? '3' : null;
  check(`${label} → currentStep null · 모르는 값은 null`, r.currentStep === null && r.jobId === null && r.status === expectedStatus, JSON.stringify(r));
}

console.log('\n확정 응답이 N5 에 남았다고 분명히 말할 때만 안내');
check('currentStep N6 · processing → 안내 없음', !isUnexpectedConfirmStep({ jobId: '1', status: 'processing', currentStep: 'N6' }));
check('currentStep N6 · failed → 안내 없음(N6 실패 화면은 JOB-05 가 정한다)', !isUnexpectedConfirmStep({ jobId: '1', status: 'failed', currentStep: 'N6' }));
check('currentStep 없음 → 안내 없음(재조회를 따른다)', !isUnexpectedConfirmStep({ jobId: '1', status: null, currentStep: null }));
check('currentStep N5 → 안내', isUnexpectedConfirmStep({ jobId: '1', status: 'review', currentStep: 'N5' }));

console.log('\nN6 [중단] 복귀 단계(BE 제안)와 기존 N2·N4 유지');
check('N6 → N5', ABORT_RETURN_STEP.N6 === 'N5');
check('N2 → N1 그대로', ABORT_RETURN_STEP.N2 === 'N1');
check('N4 → N3 그대로', ABORT_RETURN_STEP.N4 === 'N3');

console.log('\nN6 성공 판단은 재조회 currentStep 으로만');
check('200 + 재조회 N5 → returned', resolveAbortOutcome('N6', 'ok', status('N5')).kind === 'returned');
check('응답 유실 + 재조회 N5 → returned(서버가 이미 돌렸다)', resolveAbortOutcome('N6', 'unknown', status('N5')).kind === 'returned');
check('409 + 재조회 N5 → returned(동시에 다른 곳에서 중단)', resolveAbortOutcome('N6', 'invalid-state', status('N5')).kind === 'returned');
{
  const o = resolveAbortOutcome('N6', 'invalid-state', status('N6'));
  check('409(render_in_progress·render_completed) + 재조회 N6 → stayed · 화면은 서버 상태(진행·저장 대기)를 그린다', o.kind === 'stayed' && o.notice === ABORT_NOTICE.invalidState);
}
{
  const o = resolveAbortOutcome('N6', 'ok', status('N6'));
  check('200 + 재조회 아직 N6 → stayed(복귀했다고 추정하지 않음)', o.kind === 'stayed' && o.notice === ABORT_NOTICE.acceptedButStayed);
}
{
  const o = resolveAbortOutcome('N6', 'unknown', status('N6'));
  check('응답 유실 + 재조회 N6 → stayed · 결과 미확인 안내(자동 재전송 없음)', o.kind === 'stayed' && o.notice === ABORT_NOTICE.unknown);
}
check('재조회 실패 → unverified', resolveAbortOutcome('N6', 'ok', { kind: 'failed' }).kind === 'unverified');
check('재조회 404 → server-moved', resolveAbortOutcome('N6', 'ok', { kind: 'not-found' }).kind === 'server-moved');
check('재조회 취소된 작업 → server-moved', resolveAbortOutcome('N6', 'ok', status('N6', true)).kind === 'server-moved');
check('재조회 currentStep 없음 → stayed', resolveAbortOutcome('N6', 'ok', status(null)).kind === 'stayed');
check('N4 중단인데 재조회 N5 → returned 아님(N4 복귀는 N3)', resolveAbortOutcome('N4', 'ok', status('N5')).kind === 'server-moved');
check('N6 중단인데 재조회 N3 → returned 아님', resolveAbortOutcome('N6', 'ok', status('N3')).kind === 'server-moved');

console.log('\nN6 [중단] 켜는 조건 — BE 3bb23ed 구현 확인으로 서버 지원 상수를 켰다(2026-11-30 공동 검증용)');
check('서버 지원 상수 true', N6_ABORT_SERVER_RELEASED === true);
{
  const saved = process.env.NEXT_PUBLIC_API_MOCKING;
  delete process.env.NEXT_PUBLIC_API_MOCKING;
  check('실제 API 모드(값 없음) → 켜짐', isN6AbortEnabled() === true);
  process.env.NEXT_PUBLIC_API_MOCKING = 'disabled';
  check('실제 API 모드(disabled) → 켜짐', isN6AbortEnabled() === true);
  process.env.NEXT_PUBLIC_API_MOCKING = 'enabled';
  check('Mock 모드 → 켜짐', isN6AbortEnabled() === true);
  if (saved === undefined) delete process.env.NEXT_PUBLIC_API_MOCKING;
  else process.env.NEXT_PUBLIC_API_MOCKING = saved;
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
