/**
 * N1 판매 사이트 저장 계약 준비(app/jobs/new/_lib/sales-site.ts) 순수 검증 — BE 제안(2026-12-01) · OpenAPI 미확정 · 운영 전송 없음.
 * 실행: npm run verify:n1-sales-site
 */

import {
  N1_SALES_SITE_SERVER_RELEASED,
  buildSalesSiteCreateFields,
  buildSalesSitePatchFields,
  buildSalesSiteUpdateFields,
  isSalesSiteFieldError,
  readJobSalesSite,
  restoreSalesSite,
  salesSiteNoteOf,
  salesSiteSelectOptions,
  toSalesSiteListState,
} from '../app/jobs/new/_lib/sales-site.ts';

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ${detail}` : ''}`);
}
const j = (v) => JSON.stringify(v);

console.log('\n[운영 전송 차단]');
check('서버 반영 플래그 false 유지', N1_SALES_SITE_SERVER_RELEASED === false);
check('기존 PATCH 필드는 아무것도 싣지 않는다', j(buildSalesSitePatchFields('amazon')) === '{}');

console.log('\n[목록 GET /master/sales-sites]');
check('정상 목록', toSalesSiteListState({ ok: true, body: [{ code: 'amazon', name: 'Amazon' }] }).kind === 'loaded');
check('빈 배열 = 빈 목록', toSalesSiteListState({ ok: true, body: [] }).kind === 'empty');
check('조회 실패(500)는 빈 목록이 아니라 실패', j(toSalesSiteListState({ ok: false, status: 500 })) === j({ kind: 'failed', status: 500 }));
check('네트워크 실패(status null)도 실패', toSalesSiteListState({ ok: false, status: null }).kind === 'failed');
check('404 = 서버 미지원', toSalesSiteListState({ ok: false, status: 404 }).kind === 'unsupported');
check('형식 밖 응답(객체 · code 없음)은 실패', toSalesSiteListState({ ok: true, body: {} }).kind === 'failed' && toSalesSiteListState({ ok: true, body: [{ name: 'x' }] }).kind === 'failed');

console.log('\n[Job.salesSite 읽기 — 속성 없음 ≠ null]');
check('속성 없음 = 서버 미지원', readJobSalesSite({ id: 1 }).kind === 'unsupported');
check('null = 미선택', readJobSalesSite({ salesSite: null }).kind === 'none');
check('값', j(readJobSalesSite({ salesSite: 'amazon' })) === j({ kind: 'value', code: 'amazon' }));
check('빈 문자열 · 숫자는 형식 밖', readJobSalesSite({ salesSite: '' }).kind === 'invalid' && readJobSalesSite({ salesSite: 3 }).kind === 'invalid');

console.log('\n[생성 · 수정 본문]');
check('생성: 미지원이면 생략', j(buildSalesSiteCreateFields('amazon', false)) === '{}');
check('생성: 미선택은 생략(= 미선택)', j(buildSalesSiteCreateFields(null, true)) === '{}');
check('생성: 선택', j(buildSalesSiteCreateFields('amazon', true)) === j({ salesSite: 'amazon' }));
const saved = readJobSalesSite({ salesSite: 'amazon' });
check('수정: 같은 값이면 생략(= 유지)', j(buildSalesSiteUpdateFields(saved, 'amazon', true)) === '{}');
check('수정: 해제는 null', j(buildSalesSiteUpdateFields(saved, null, true)) === j({ salesSite: null }));
check('수정: 미선택 → 선택', j(buildSalesSiteUpdateFields(readJobSalesSite({ salesSite: null }), 'amazon', true)) === j({ salesSite: 'amazon' }));
check('수정: 응답에 속성이 없던 작업(미지원 서버)은 보내지 않는다', j(buildSalesSiteUpdateFields(readJobSalesSite({}), 'amazon', true)) === '{}');
check('수정: 서버 미지원 플래그면 보내지 않는다', j(buildSalesSiteUpdateFields(saved, null, false)) === '{}');

console.log('\n[최초 생성 응답 → 이어지는 PATCH]');
// N1 은 생성 응답의 salesSite 를 저장값으로 두고 PATCH 를 정한다(app/jobs/new/page.tsx submitJob)
check('생성에 실은 값이 응답에 저장됨 → PATCH 생략', j(buildSalesSiteUpdateFields(readJobSalesSite({ id: 1, salesSite: 'amazon' }), 'amazon', true)) === '{}');
check('생성 응답에 속성 없음(구형 서버) → PATCH 에도 안 보냄', j(buildSalesSiteUpdateFields(readJobSalesSite({ id: 1 }), 'amazon', true)) === '{}');
check('생성 뒤 해제 → PATCH null', j(buildSalesSiteUpdateFields(readJobSalesSite({ id: 1, salesSite: 'amazon' }), null, true)) === j({ salesSite: null }));
check('생성 응답이 null(서버가 받지 않음) → PATCH 로 다시 보냄', j(buildSalesSiteUpdateFields(readJobSalesSite({ id: 1, salesSite: null }), 'amazon', true)) === j({ salesSite: 'amazon' }));

console.log('\n[N2 중단 뒤 N1 복원 — 목록 밖 저장값(PM 12-01 FE 판단)]');
const list = toSalesSiteListState({ ok: true, body: [{ code: 'amazon', name: 'Amazon' }] });
check('저장값 복원 — 목록 이름으로 · 활성', j(restoreSalesSite(saved, list)) === j({ selected: 'amazon', display: { code: 'amazon', label: 'Amazon', selectable: true }, listIssue: null }));
check('null 은 미선택 그대로', j(restoreSalesSite(readJobSalesSite({ salesSite: null }), list)) === j({ selected: null, display: null, listIssue: null }));
check('미지원 서버 — 임의 값으로 복원하지 않는다', restoreSalesSite(readJobSalesSite({}), list).selected === null);
const gone = restoreSalesSite(readJobSalesSite({ salesSite: 'ebay' }), list);
check('목록에서 빠진 값 — 저장값을 선택값으로 유지 · 코드 그대로 표시(이름 추측 없음) · 다시 고를 수 없음', gone.selected === 'ebay' && gone.display.label === 'ebay' && !gone.display.selectable && gone.listIssue === 'not-in-list');
const failedList = restoreSalesSite(saved, toSalesSiteListState({ ok: false, status: 500 }));
check('목록 조회 실패는 삭제와 구분(list-unavailable) · 저장값 유지', failedList.selected === 'amazon' && failedList.listIssue === 'list-unavailable');
check('바꾸지 않으면 PATCH 생략(유지)', j(buildSalesSiteUpdateFields(readJobSalesSite({ salesSite: 'ebay' }), gone.selected, true)) === '{}');
check('해제하면 null', j(buildSalesSiteUpdateFields(readJobSalesSite({ salesSite: 'ebay' }), null, true)) === j({ salesSite: null }));
const opts = salesSiteSelectOptions(list, gone);
check('select 항목 — 미선택 · 목록 밖 값(비활성) · 목록 항목(활성)', j(opts) === j([{ value: '', label: '선택 안 함', disabled: false }, { value: 'ebay', label: 'ebay', disabled: true }, { value: 'amazon', label: 'Amazon', disabled: false }]));
check('목록 안 값이면 비활성 항목을 더하지 않는다', salesSiteSelectOptions(list, restoreSalesSite(saved, list)).filter((o) => o.disabled).length === 0);

console.log('\n[칸 아래 안내 — 목록 상태 · 목록 밖 저장값(화면 연결)]');
check('목록 밖 저장값을 그대로 두면 not-in-list(코드 그대로)', salesSiteNoteOf(list, gone, 'ebay')?.kind === 'not-in-list' && salesSiteNoteOf(list, gone, 'ebay').text.includes('ebay'));
check('목록 밖 저장값을 다른 값으로 바꾸거나 해제하면 안내가 없다', salesSiteNoteOf(list, gone, 'amazon') === null && salesSiteNoteOf(list, gone, null) === null);
const failed = toSalesSiteListState({ ok: false, status: 500 });
check('조회 실패 + 저장값 유지 → list-failed · 저장값 유지 안내', salesSiteNoteOf(failed, failedList, 'amazon')?.kind === 'list-failed' && salesSiteNoteOf(failed, failedList, 'amazon').text.includes('유지'));
check('조회 실패 + 저장값 없음 → list-failed(유지 문구 없음)', salesSiteNoteOf(failed, restoreSalesSite({ kind: 'none' }, failed), null)?.text === '판매 사이트 목록을 불러오지 못했어요.');
check('빈 목록은 실패와 다르다(list-empty)', salesSiteNoteOf({ kind: 'empty' }, restoreSalesSite({ kind: 'none' }, { kind: 'empty' }), null)?.kind === 'list-empty');
check('조회 중 · 정상 목록', salesSiteNoteOf({ kind: 'loading' }, restoreSalesSite({ kind: 'none' }, { kind: 'loading' }), null)?.kind === 'loading' && salesSiteNoteOf(list, restoreSalesSite(saved, list), 'amazon') === null);
check('안내 문구에 정책 검사 완료 표현이 없다', ![salesSiteNoteOf(list, gone, 'ebay'), salesSiteNoteOf(failed, failedList, 'amazon')].some((n) => /검사.*(완료|통과)|적합/.test(n.text)));

console.log('\n[입력 오류 — loc 로만 판단]');
const err = (loc, code = 'VALIDATION_ERROR') => ({ error: { code, message: 'x', details: { fields: [{ loc, msg: 'anything' }] } } });
check('400 · VALIDATION_ERROR · loc [body, salesSite]', isSalesSiteFieldError(400, err(['body', 'salesSite'])));
check('다른 필드 loc 는 아니다', !isSalesSiteFieldError(400, err(['body', 'productName'])));
check('다른 코드 · 상태는 아니다', !isSalesSiteFieldError(400, err(['body', 'salesSite'], 'DUPLICATE')) && !isSalesSiteFieldError(422, err(['body', 'salesSite'])));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
