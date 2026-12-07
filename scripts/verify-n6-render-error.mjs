/**
 * N6 최종 렌더 실패 화면 분기(lib/n6/render-error.ts) 순수 검증 — 일반 실패 · 이미지 경계 이탈(BE 제안 · 정본 미반영).
 * 실행: npm run verify:n6-render-error
 */

import { N6_BOUNDARY_ERROR_CODE, resolveN6RenderErrorView } from '../lib/n6/render-error.ts';

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ${detail}` : ''}`);
}
const j = (v) => JSON.stringify(v);

console.log('\n[경계 이탈 — 정확한 errorCode 로만]');
check('코드 값', N6_BOUNDARY_ERROR_CODE === 'IMAGE_BOUNDARY_EXCEEDED');
check('켜짐 + 경계 코드 → boundary · 다시 시도 없음', j(resolveN6RenderErrorView({ errorCode: 'IMAGE_BOUNDARY_EXCEEDED', retryable: false }, true)) === j({ variant: 'boundary', showRetry: false }));
check('켜짐 + 경계 코드 + retryable=true → boundary · 다시 시도(서버 재시도 가능 여부를 따른다)', j(resolveN6RenderErrorView({ errorCode: 'IMAGE_BOUNDARY_EXCEEDED', retryable: true }, true)) === j({ variant: 'boundary', showRetry: true }));
check('꺼짐(실서버) + 경계 코드 → 일반 실패', j(resolveN6RenderErrorView({ errorCode: 'IMAGE_BOUNDARY_EXCEEDED', retryable: false }, false)) === j({ variant: 'general', showRetry: false }));

console.log('\n[retryable=false 만으로 경계 이탈이라고 보지 않는다]');
for (const code of ['RENDER_INPUT_INVALID', 'RENDERER_VERSION_MISMATCH', 'PROCESSING_TIMEOUT', null, undefined, '', 'image_boundary_exceeded', ' IMAGE_BOUNDARY_EXCEEDED']) {
  check(`errorCode ${JSON.stringify(code)} · retryable=false → general`, resolveN6RenderErrorView({ errorCode: code, retryable: false }, true).variant === 'general');
}

console.log('\n[일반 실패의 다시 시도 — 기존 JOB-05 규칙 그대로]');
check('retryable=true → 다시 시도', resolveN6RenderErrorView({ errorCode: 'PROCESSING_TIMEOUT', retryable: true }, true).showRetry === true);
check('retryable=false → 없음', resolveN6RenderErrorView({ errorCode: 'PROCESSING_TIMEOUT', retryable: false }, true).showRetry === false);
check('retryable 누락 · null → 없음', !resolveN6RenderErrorView({}, true).showRetry && !resolveN6RenderErrorView({ retryable: null }, false).showRetry);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
