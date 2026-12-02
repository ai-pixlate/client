/**
 * 공통 필드 오류 파서(lib/api/field-errors.ts) 순수 검증 — status · code · details.fields[].loc.
 * 실행: npm run verify:api-field-errors
 */

import { apiErrorCodeOf, hasBodyFieldError, parseApiFieldErrors } from '../lib/api/field-errors.ts';

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ${detail}` : ''}`);
}
const body = (fields, code = 'VALIDATION_ERROR') => ({ error: { code, message: 'x', retryable: false, details: fields === undefined ? undefined : { fields }, traceId: 't' } });

console.log('\n[유효성 오류 고르기 — status · code 로만]');
check('code 읽기', apiErrorCodeOf(body([])) === 'VALIDATION_ERROR' && apiErrorCodeOf({}) === null && apiErrorCodeOf(null) === null);
check('받지 않는 status → not-validation', parseApiFieldErrors(422, body([{ loc: ['body', 'a'] }]), [400]).kind === 'not-validation');
check('다른 code → not-validation', parseApiFieldErrors(400, body([{ loc: ['body', 'a'] }], 'CONFLICT'), [400]).kind === 'not-validation');
check('본문 없음 → not-validation', parseApiFieldErrors(400, null, [400]).kind === 'not-validation');
check('400 · 422 를 둘 다 받는 쪽', parseApiFieldErrors(422, body([{ loc: ['body', 'a'] }]), [400, 422]).kind === 'fields');

console.log('\n[정상 필드 오류 · 형식 오류 구분]');
check('details 없음 → malformed', parseApiFieldErrors(400, body(undefined), [400]).kind === 'malformed');
check('fields 배열 아님 → malformed', parseApiFieldErrors(400, { error: { code: 'VALIDATION_ERROR', details: { fields: {} } } }, [400]).kind === 'malformed');
check('읽을 항목 없음 → malformed', parseApiFieldErrors(400, body([{ loc: [] }, { loc: 'body.a' }, { loc: ['body'] }, null]), [400]).kind === 'malformed');
{
  const p = parseApiFieldErrors(400, body([{ loc: ['body', 'salesSite'], msg: 'bad' }, { loc: [null] }, { loc: ['salesSite'] }, { loc: ['body', 'items', 0, 'name'] }, { loc: ['query', 'q'] }]), [400]);
  check('읽은 항목 · 버린 개수', p.kind === 'fields' && p.fields.length === 4 && p.malformedEntries === 1);
  const [a, b, c, d] = p.kind === 'fields' ? p.fields : [];
  check('body 접두어 분리', a.location === 'body' && JSON.stringify(a.path) === '["salesSite"]' && a.msg === 'bad');
  check('접두어 없음은 location=null · path 그대로', b.location === null && JSON.stringify(b.path) === '["salesSite"]');
  check('중첩 경로 유지', c.location === 'body' && JSON.stringify(c.path) === '["items",0,"name"]');
  check('query 위치', d.location === 'query' && JSON.stringify(d.path) === '["q"]');
}

console.log('\n[본문 필드 판별 — 접두어 허용은 쓰는 쪽이 정한다]');
{
  const prefixed = parseApiFieldErrors(400, body([{ loc: ['body', 'salesSite'] }]), [400]);
  const bare = parseApiFieldErrors(400, body([{ loc: ['salesSite'] }]), [400]);
  const nested = parseApiFieldErrors(400, body([{ loc: ['body', 'salesSite', 'code'] }]), [400]);
  const query = parseApiFieldErrors(400, body([{ loc: ['query', 'salesSite'] }]), [400]);
  check('body 접두어 → 해당', hasBodyFieldError(prefixed, 'salesSite', false));
  check('접두어 없음 · 허용 안 함 → 아님', !hasBodyFieldError(bare, 'salesSite', false));
  check('접두어 없음 · 허용 → 해당', hasBodyFieldError(bare, 'salesSite', true));
  check('중첩 경로는 최상위 필드 아님', !hasBodyFieldError(nested, 'salesSite', true));
  check('query 위치는 본문 필드 아님', !hasBodyFieldError(query, 'salesSite', true));
  check('malformed · not-validation → 아님', !hasBodyFieldError({ kind: 'malformed', status: 400 }, 'salesSite', true) && !hasBodyFieldError({ kind: 'not-validation' }, 'salesSite', true));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
