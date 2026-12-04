// N1 OTC 종류(otcMonograph — BE 78fc3d8 계약 · dev 배포 2026-12-04) 순수 검증.
import { N1_OTC_MONOGRAPH_SERVER_RELEASED, OTC_MONOGRAPH_OPTIONS, buildOtcMonographPatchFields, isOtcMonographFieldError, readJobOtcMonograph, requiresOtcType, restoreOtcMonograph } from '../app/jobs/new/_lib/otc-monograph.ts';

let pass = 0;
let fail = 0;
function check(name, ok) {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
}

check('서버 지원 상수 true', N1_OTC_MONOGRAPH_SERVER_RELEASED === true);
check('미국 4종', OTC_MONOGRAPH_OPTIONS.map((o) => o.value).join() === 'M020,M006,M032,M016');
check('미국 OTC·복합만 고른다', requiresOtcType('US', 'otc') && requiresOtcType('US', 'combination'));
check('미국 외 · 화장품 · 잘 모름 · 미선택은 고르지 않는다', ![['JP', 'otc'], ['KR', 'combination'], ['', 'otc'], ['US', 'cosmetic'], ['US', 'unknown'], ['US', '']].some(([c, r]) => requiresOtcType(c, r)));

check('응답 null = 미선택(M020 으로 채우지 않음)', readJobOtcMonograph({ otcMonograph: null }).kind === 'none' && restoreOtcMonograph({ kind: 'none' }, 'US', 'otc') === null);
check('응답 속성 없음 = 서버 미지원', readJobOtcMonograph({}).kind === 'unsupported');
check('모르는 값은 선택으로 보이지 않음', readJobOtcMonograph({ otcMonograph: 'M999' }).kind === 'invalid' && restoreOtcMonograph({ kind: 'invalid' }, 'US', 'otc') === null);
check('저장값 복원(M020 포함 4종)', OTC_MONOGRAPH_OPTIONS.every((o) => restoreOtcMonograph(readJobOtcMonograph({ otcMonograph: o.value }), 'US', 'combination') === o.value));
check('고르는 조합이 아니면 저장값이 있어도 복원하지 않음', restoreOtcMonograph({ kind: 'value', code: 'M020' }, 'JP', 'otc') === null);

const patch = (over, saved = { kind: 'none' }, on = true) => buildOtcMonographPatchFields(saved, { targetCountry: 'US', regulatoryClass: 'otc', selected: 'M006', ...over }, on);
check('선택값을 그대로 보냄', patch({}).otcMonograph === 'M006');
check('미선택은 null', patch({ selected: null }).otcMonograph === null);
check('미국 외 국가와 종류를 함께 보내지 않음(null)', patch({ targetCountry: 'KR' }).otcMonograph === null);
check('화장품·잘 모름은 null', patch({ regulatoryClass: 'cosmetic' }).otcMonograph === null && patch({ regulatoryClass: 'unknown' }).otcMonograph === null);
check('릴리스 범위 꺼짐 · 구형 응답에는 필드를 보내지 않음', !('otcMonograph' in patch({}, { kind: 'none' }, false)) && !('otcMonograph' in patch({}, { kind: 'unsupported' })));

const err = (loc, code = 'VALIDATION_ERROR') => ({ error: { code, details: { fields: [{ loc, msg: 'x' }] } } });
check('400 loc body.otcMonograph 만 이 칸 오류', isOtcMonographFieldError(400, err(['body', 'otcMonograph'])));
check('다른 칸 · 다른 상태 · 다른 코드는 아님', !isOtcMonographFieldError(400, err(['body', 'salesSite'])) && !isOtcMonographFieldError(500, err(['body', 'otcMonograph'])) && !isOtcMonographFieldError(400, err(['body', 'otcMonograph'], 'DUPLICATE')));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
