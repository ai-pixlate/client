/**
 * N4 오류 작업 단위 재시도(JOB-08 POST /resume · JOB-05 jobRetry) — 순수 로직 자동 검증.
 *
 * lib/processing/job-retry.ts · lib/processing/release-scope.ts 는 React 도 브라우저 API 도 쓰지 않아 Node 에서 그대로 불러온다.
 * 계약 기준: BE PR #157(9300950) docs/openapi.yaml(JobRetry · JobRetryBlockingItem · JobResumeAccepted). 실서버 배포 미확인.
 *
 * 실행:  npm run verify:n4-resume
 */

import {
  BLOCKING_LINES_MAX,
  RESUME_NOTICE,
  blockingFromErrorBody,
  describeJobRetryBlocking,
  parseJobRetry,
  parseJobRetryBlocking,
  resolveResumeOutcome,
  resumeRequestResultOf,
} from '../lib/processing/job-retry.ts';
import { N4_JOB_RESUME_SERVER_RELEASED, isN4JobResumeEnabled } from '../lib/processing/release-scope.ts';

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
const status = (currentStep, jobStatus, isCancelled = false) => ({ kind: 'status', currentStep, jobStatus, isCancelled });

console.log('jobRetry — available 만 기준, 없으면 정하지 않는다');
check('available=true → available', parseJobRetry({ jobRetry: { available: true, blocking: [] } }).kind === 'available');
{
  const r = parseJobRetry({ jobRetry: { available: false, blocking: [{ sectionId: 12, stage: 'label', reason: 'not_retryable' }] } });
  check('available=false → blocked + 항목', r.kind === 'blocked' && same(r.blocking, [{ sectionId: 12, stage: 'label', reason: 'not_retryable' }]), JSON.stringify(r));
}
check('속성 없음 → absent', parseJobRetry({ jobStatus: 'failed', currentStep: 'N4' }).kind === 'absent');
check('null → absent', parseJobRetry({ jobRetry: null }).kind === 'absent');
check('available 형식 밖 → absent(추정하지 않음)', parseJobRetry({ jobRetry: { available: 'yes' } }).kind === 'absent');
{
  // 모든 시도가 retryable=true 여도 jobRetry 가 없으면 가능으로 보지 않는다
  const r = parseJobRetry({ items: [{ status: 'failed', retryable: true }, { status: 'failed', retryable: true }] });
  check('items[].retryable 은 보지 않는다(jobRetry 없음 → absent)', r.kind === 'absent');
}
{
  const r = parseJobRetry({ jobRetry: { available: true, blocking: [] }, items: [{ status: 'failed', retryable: false }] });
  check('items[].retryable=false 여도 available=true 면 available', r.kind === 'available');
}

console.log('\n차단 항목 — 모르는 값은 일부만 고르지 않고 통째로 읽지 않는다');
check('빈 배열 → 빈 배열', same(parseJobRetryBlocking([]), []));
check('sectionId null · translate · job_translation_zero', same(parseJobRetryBlocking([{ sectionId: null, stage: 'translate', reason: 'job_translation_zero' }]), [{ sectionId: null, stage: 'translate', reason: 'job_translation_zero' }]));
check('모르는 stage → null', parseJobRetryBlocking([{ sectionId: 1, stage: 'style', reason: 'not_retryable' }]) === null);
check('모르는 reason → null', parseJobRetryBlocking([{ sectionId: 1, stage: 'logo', reason: 'quota' }]) === null);
check('sectionId 문자열 → null', parseJobRetryBlocking([{ sectionId: '1', stage: 'logo', reason: 'not_retryable' }]) === null);
check('정상 + 모르는 값 섞임 → null', parseJobRetryBlocking([{ sectionId: 1, stage: 'logo', reason: 'not_retryable' }, { sectionId: 2, stage: 'x', reason: 'not_retryable' }]) === null);
check('배열이 아님 → null', parseJobRetryBlocking({}) === null);
check('409 본문 details.blocking 읽기', same(blockingFromErrorBody({ error: { code: 'RETRY_NOT_ALLOWED', details: { blocking: [{ sectionId: 7, stage: 'logo', reason: 'retry_limit_exceeded' }] } } }), [{ sectionId: 7, stage: 'logo', reason: 'retry_limit_exceeded' }]));
check('409 본문에 details 없음 → null', blockingFromErrorBody({ error: { code: 'RETRY_NOT_ALLOWED' } }) === null);

console.log('\n차단 사유 문구 — 내부 id 가 아니라 섹션 순서, 모르면 번호를 만들지 않는다');
{
  // 내부 id 9001 · 9002 가 순서 2 · 1 인 작업
  const order = new Map([[9001, 2], [9002, 1]]);
  const lines = describeJobRetryBlocking(
    [
      { sectionId: 9001, stage: 'label', reason: 'retry_limit_exceeded' },
      { sectionId: 9002, stage: 'logo', reason: 'not_retryable' },
    ],
    order,
  );
  check('섹션 순서로 표시 · 순서대로 정렬', same(lines, ['섹션 1 · 로고: 다시 시도할 수 없는 오류입니다.', '섹션 2 · 라벨: 다시 시도할 수 있는 횟수를 모두 사용했습니다.']), JSON.stringify(lines));
  check('내부 id 를 보이지 않는다', !lines.join('').includes('9001') && !lines.join('').includes('9002'));
}
{
  const lines = describeJobRetryBlocking([{ sectionId: null, stage: 'translate', reason: 'job_translation_zero' }], null);
  check('sectionId null → 작업 전체', same(lines, ['작업 전체 · 번역: 번역에 성공한 문장이 없어 다시 시도할 수 없습니다.']), JSON.stringify(lines));
}
{
  const lines = describeJobRetryBlocking([{ sectionId: 77, stage: 'logo', reason: 'not_retryable' }], new Map([[1, 1]]));
  check('목록에 없는 섹션 → 번호 없이 「일부 섹션」', same(lines, ['일부 섹션 · 로고: 다시 시도할 수 없는 오류입니다.']), JSON.stringify(lines));
}
{
  const lines = describeJobRetryBlocking([{ sectionId: 77, stage: 'logo', reason: 'not_retryable' }], null);
  check('섹션 목록을 못 받음 → 번호 없이 「일부 섹션」', lines[0].startsWith('일부 섹션'));
}
{
  const lines = describeJobRetryBlocking(
    [
      { sectionId: 5, stage: 'logo', reason: 'not_retryable' },
      { sectionId: null, stage: 'translate', reason: 'job_translation_zero' },
      { sectionId: 99, stage: 'label', reason: 'not_retryable' },
    ],
    new Map([[5, 3]]),
  );
  check('정렬: 작업 전체 → 섹션 순서 → 순서 모름', lines[0].startsWith('작업 전체') && lines[1].startsWith('섹션 3') && lines[2].startsWith('일부 섹션'), JSON.stringify(lines));
}
{
  const many = Array.from({ length: 7 }, (_, i) => ({ sectionId: i + 1, stage: 'label', reason: 'not_retryable' }));
  const lines = describeJobRetryBlocking(many, new Map(many.map((m) => [m.sectionId, m.sectionId])));
  check(`최대 ${BLOCKING_LINES_MAX}줄 · 마지막 줄에 남은 수`, lines.length === BLOCKING_LINES_MAX && lines.at(-1) === '그 밖에 4건이 더 있습니다.', JSON.stringify(lines));
}
{
  const lines = describeJobRetryBlocking(
    [
      { sectionId: 77, stage: 'logo', reason: 'not_retryable' },
      { sectionId: 78, stage: 'logo', reason: 'not_retryable' },
    ],
    null,
  );
  check('같은 문구는 한 번만', lines.length === 1);
}

console.log('\n요청 결과 분류 — HTTP error.retryable 은 보지 않는다');
check('202 → accepted', resumeRequestResultOf(202, null) === 'accepted');
check('409 RETRY_NOT_ALLOWED → not-allowed', resumeRequestResultOf(409, 'RETRY_NOT_ALLOWED') === 'not-allowed');
check('409 INVALID_STATE → invalid-state', resumeRequestResultOf(409, 'INVALID_STATE') === 'invalid-state');
check('409 모르는 코드 → invalid-state(재조회로 정함)', resumeRequestResultOf(409, 'SOMETHING_NEW') === 'invalid-state');
check('404 → not-found', resumeRequestResultOf(404, 'NOT_FOUND') === 'not-found');
check('500 → server', resumeRequestResultOf(500, 'INTERNAL_ERROR') === 'server');
check('응답 없음 → unknown', resumeRequestResultOf(null, null) === 'unknown');

console.log('\n결과 판단은 재조회 currentStep · jobStatus 로만');
check('202 + 재조회 N4 processing → restarted(새 실행)', resolveResumeOutcome('accepted', status('N4', 'processing')).kind === 'restarted');
check('202 + 재조회 N5 review(대체 진행) → server-moved', resolveResumeOutcome('accepted', status('N5', 'review')).kind === 'server-moved');
check('409 INVALID_STATE + 재조회 N4 processing(이미 처리 중) → restarted', resolveResumeOutcome('invalid-state', status('N4', 'processing')).kind === 'restarted');
check('409 INVALID_STATE + 재조회 N5 → server-moved', resolveResumeOutcome('invalid-state', status('N5', 'review')).kind === 'server-moved');
{
  const o = resolveResumeOutcome('invalid-state', status('N4', 'failed'));
  check('409 INVALID_STATE + 재조회 failed N4 → stayed · 상태 안내', o.kind === 'stayed' && o.notice === RESUME_NOTICE.invalidState);
}
{
  const o = resolveResumeOutcome('not-allowed', status('N4', 'failed'));
  check('409 RETRY_NOT_ALLOWED + 재조회 failed N4 → stayed · 거절 안내', o.kind === 'stayed' && o.notice === RESUME_NOTICE.notAllowed);
}
check('응답 유실 + 재조회 N4 processing → restarted(서버가 이미 처리)', resolveResumeOutcome('unknown', status('N4', 'processing')).kind === 'restarted');
{
  const o = resolveResumeOutcome('unknown', status('N4', 'failed'));
  check('응답 유실 + 재조회 failed N4 → stayed · 미확인 안내(자동 재전송 없음)', o.kind === 'stayed' && o.notice === RESUME_NOTICE.unknown);
}
{
  const o = resolveResumeOutcome('accepted', status('N4', 'failed'));
  check('202 + 재조회 아직 failed N4 → stayed(시작됐다고 추정하지 않음)', o.kind === 'stayed' && o.notice === RESUME_NOTICE.acceptedButStayed);
}
check('jobStatus 없음 → stayed(처리 중으로 추정하지 않음)', resolveResumeOutcome('accepted', status('N4', undefined)).kind === 'stayed');
check('재조회 실패 → unverified', resolveResumeOutcome('accepted', { kind: 'failed' }).kind === 'unverified');
check('재조회 404 → server-moved', resolveResumeOutcome('accepted', { kind: 'not-found' }).kind === 'server-moved');
check('재조회 취소 → server-moved', resolveResumeOutcome('accepted', status('N4', 'cancelled', true)).kind === 'server-moved');

console.log('\n켜는 조건 — BE 3bb23ed 구현 확인으로 서버 지원 상수를 켰다(2026-11-30 공동 검증용)');
check('서버 지원 상수 true', N4_JOB_RESUME_SERVER_RELEASED === true);
{
  const saved = process.env.NEXT_PUBLIC_API_MOCKING;
  delete process.env.NEXT_PUBLIC_API_MOCKING;
  check('실제 API 모드 → 켜짐', isN4JobResumeEnabled() === true);
  process.env.NEXT_PUBLIC_API_MOCKING = 'enabled';
  check('Mock 모드 → 켜짐', isN4JobResumeEnabled() === true);
  if (saved === undefined) delete process.env.NEXT_PUBLIC_API_MOCKING;
  else process.env.NEXT_PUBLIC_API_MOCKING = saved;
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
