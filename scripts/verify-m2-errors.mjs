/**
 * M2 브랜드 오류 계약 · 이름 검증 — 순수 로직 자동 검증.
 *
 * lib/brand/m2-errors.ts(서버 오류 해석) · lib/brand/m2-form.ts(이름 검증·정규화) · lib/brand/m2-adapter.ts(요청 본문)를 Node 에서 그대로 불러온다.
 * 새 오류 계약(409 DUPLICATE · 400 VALIDATION_ERROR)은 BE 합의 · 서버 구현·배포 전이라 기존 응답(409 CONFLICT · 422)도 함께 본다.
 *
 * 실행:  npm run verify:m2-errors
 */

import { conflictFieldMessage, parseBrandServerError } from '../lib/brand/m2-errors.ts';
import { M2_NAME_EN_SYMBOL_ERROR, M2_NAME_KO_ERROR, M2_NAME_KO_SYMBOL_ERROR, getM2NameErrors, normalizeBrandName } from '../lib/brand/m2-form.ts';
import { toM2BrandCreate, toM2BrandUpdate } from '../lib/brand/m2-adapter.ts';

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
const form = (over = {}) => ({ nameKo: '픽스레이트', nameEn: 'Pixlate', overview: '', targetCustomer: '', logos: [], ...over });
const err = (code, details, extra = {}) => ({ error: { code, message: 'm', retryable: false, details, traceId: 't', ...extra } });

console.log('이름 검증 — 빈 값 · 공백만 · 기호/이모지만은 받지 않는다');
check('빈 한글명', getM2NameErrors(form({ nameKo: '' })).nameKo === M2_NAME_KO_ERROR);
check('공백만', getM2NameErrors(form({ nameKo: '   ' })).nameKo === M2_NAME_KO_ERROR);
check('기호만 한글명', getM2NameErrors(form({ nameKo: '!!-*' })).nameKo === M2_NAME_KO_SYMBOL_ERROR);
check('이모지만 영문명', getM2NameErrors(form({ nameEn: '😀✨' })).nameEn === M2_NAME_EN_SYMBOL_ERROR);
check('두 이름 오류 동시', (() => { const e = getM2NameErrors(form({ nameKo: '', nameEn: '###' })); return e.nameKo && e.nameEn; })());
check('글자가 하나라도 있으면 통과(기호 섞임)', getM2NameErrors(form({ nameKo: '픽스-레이트!' })).nameKo === null);
check('숫자만도 통과(별도 문자 제한 없음)', getM2NameErrors(form({ nameEn: '2026' })).nameEn === null);
check('영문명에 한글이 있어도 FE 가 막지 않는다', getM2NameErrors(form({ nameEn: '픽스' })).nameEn === null);

console.log('\n중복 비교 정규화 — NFKC · 소문자 · 문자/숫자 외 제거');
check('전각·대소문자·기호·공백', normalizeBrandName(' Pix-late! ') === 'pixlate' && normalizeBrandName('ＰＩＸＬＡＴＥ') === 'pixlate' && normalizeBrandName('pix late') === 'pixlate');
check('기호·이모지만 → 빈 이름', normalizeBrandName('😀 - !') === '');

console.log('\n요청 본문');
{
  const body = toM2BrandCreate(form({ nameKo: ' 픽스 ', nameEn: ' Pix ' }));
  check('POST 는 두 이름을 문자열로(앞뒤 공백 제거)', body.nameKo === '픽스' && body.nameEn === 'Pix');
  check('POST 빈 개요·고객층은 null', body.overview === null && body.targetCustomer === null);
}
{
  const patch = toM2BrandUpdate(form({ overview: '기존' }), form({ overview: '' }));
  check('PATCH 는 바뀐 항목만 · 개요를 비우면 null', same(patch, { overview: null }), JSON.stringify(patch));
  check('PATCH 에 이름 null 을 넣지 않는다', !('nameKo' in patch) && !('nameEn' in patch));
  const named = toM2BrandUpdate(form(), form({ nameEn: 'Pixlate Two' }));
  check('PATCH 이름 변경은 그 필드 문자열만', same(named, { nameEn: 'Pixlate Two' }), JSON.stringify(named));
}

console.log('\n중복 409 — 새 계약(DUPLICATE · brand_name_duplicate · conflicts[])');
{
  const r = parseBrandServerError(
    409,
    err('DUPLICATE', {
      reason: 'brand_name_duplicate',
      conflicts: [
        { field: 'nameKo', loc: ['body', 'nameKo'], brandId: 301, brandNameKo: '겹치는 한글', brandNameEn: 'Ko Owner' },
        { field: 'nameEn', loc: ['body', 'nameEn'], brandId: 302, brandNameKo: '영문 주인', brandNameEn: 'En Owner' },
      ],
    }),
  );
  check('필드별로 서로 다른 기존 브랜드', r.kind === 'duplicate' && same(r.conflicts, [
    { field: 'nameKo', brandId: 301, name: '겹치는 한글' },
    { field: 'nameEn', brandId: 302, name: 'En Owner' },
  ]), JSON.stringify(r));
  check('필드 안내 문구', conflictFieldMessage(r.conflicts[0]) === '이미 등록된 브랜드 「겹치는 한글」와 한글명이 겹칩니다.');
}
{
  const r = parseBrandServerError(409, err('DUPLICATE', { reason: 'brand_name_duplicate', conflicts: [{ loc: ['body', 'nameEn'], brandId: 5, brandNameEn: 'Same' }] }));
  check('field 가 없으면 loc 로 필드를 정한다', r.kind === 'duplicate' && r.conflicts[0].field === 'nameEn');
}
{
  const r = parseBrandServerError(409, err('DUPLICATE', { reason: 'brand_name_duplicate', conflicts: [{ field: 'nameKo', brandId: null }] }));
  check('brandId 를 모르면 이동 경로 없음 · 이름 없는 안내', r.kind === 'duplicate' && r.conflicts[0].brandId === null && conflictFieldMessage(r.conflicts[0]) === '이미 등록된 브랜드와 한글명이 겹칩니다.');
}
check('conflicts 형식 밖 → 필드 모르는 겹침', parseBrandServerError(409, err('DUPLICATE', { reason: 'brand_name_duplicate', conflicts: [{ field: 'x' }] })).kind === 'conflict');
check('reason 이 다르면 → 필드 모르는 겹침', parseBrandServerError(409, err('DUPLICATE', { reason: 'other' })).kind === 'conflict');
check('기존 서버 409 CONFLICT → 필드 모르는 겹침', parseBrandServerError(409, err('CONFLICT', null)).kind === 'conflict');
check('본문 없는 409 → 필드 모르는 겹침', parseBrandServerError(409, null).kind === 'conflict');
check('409 의 다른 코드(INVALID_STATE) → 일반 오류', parseBrandServerError(409, err('INVALID_STATE', null)).kind === 'failed');

console.log('\n유효성 — 새 400 · 기존 422 모두 details.fields[].loc 로');
for (const status of [400, 422]) {
  const r = parseBrandServerError(status, err('VALIDATION_ERROR', { fields: [{ loc: ['body', 'nameKo'], msg: 'x' }, { loc: ['body', 'nameEn'], msg: 'y' }] }));
  check(`${status} 두 이름 동시`, r.kind === 'validation' && same(r.names, ['nameKo', 'nameEn']) && r.other === false, JSON.stringify(r));
}
{
  const r = parseBrandServerError(400, err('VALIDATION_ERROR', { fields: [{ loc: ['body', 'overview'], msg: 'nameKo is required' }] }));
  check('msg 문자열을 읽지 않는다(이름이 들어 있어도 loc 가 overview 면 이름 오류 아님)', r.kind === 'validation' && r.names.length === 0 && r.other === true, JSON.stringify(r));
}
check('fields 없음 → 이름 모르는 유효성 오류', (() => { const r = parseBrandServerError(400, err('VALIDATION_ERROR', null)); return r.kind === 'validation' && r.names.length === 0 && r.other; })());
check('400 의 다른 코드 → 일반 오류', parseBrandServerError(400, err('BAD_REQUEST', null)).kind === 'failed');
check('500 → 일반 오류', parseBrandServerError(500, err('INTERNAL_ERROR', null)).kind === 'failed');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
