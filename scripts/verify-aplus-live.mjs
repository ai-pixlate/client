/**
 * A+ 1.2.0 실사용 연결 — 순수 규칙 검증(브라우저 불필요). 실행: npm run verify:aplus-live
 * 채널 판정(lib/aplus/channel.ts) · N1 사이즈 선택 → 규격(app/jobs/new/_lib/size-selection.ts · n1-readiness.ts) ·
 * N5 확정 차단 · 칸 표시 · 캐시 교체 · 저장 본문(lib/aplus/live-review.ts) · 필수 칸 공란(lib/aplus/review.ts) · 릴리스 범위.
 */

import { readFileSync } from 'node:fs';
import { APLUS_CHANNEL_CODE, classifyAplusJob, resolveAplusChannel } from '../lib/aplus/channel.ts';
import { APLUS_LIVE_SERVER_RELEASED } from '../lib/aplus/live-release.ts';
import {
  aplusLiveConfirmBlocks,
  aplusLiveFieldIssue,
  buildAplusTextSlotPatch,
  replaceAplusModule,
  replaceAplusTextSlot,
} from '../lib/aplus/live-review.ts';
import { parseAplusPublicResult } from '../lib/aplus/public-response.ts';
import { buildAplusPublicReviewModel } from '../lib/aplus/public-review.ts';
import { aplusRequiredEmptyFields } from '../lib/aplus/review.ts';
import { buildAplusModule } from '../lib/aplus/layout.ts';
import { INITIAL_SIZE_SELECTION, resolveSizeChangeChannel } from '../app/jobs/new/_lib/size-selection.ts';
import { getN1SubmitBlockMessages, isN1Ready } from '../app/jobs/new/_lib/n1-readiness.ts';

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ${detail}` : ''}`);
}
const j = (v) => JSON.stringify(v);

console.log('\n[릴리스 범위]');
check('운영 상수 false(서버 A+ 채널 비활성 · 결과 판 생성 경로 없음)', APLUS_LIVE_SERVER_RELEASED === false);

console.log('\n[채널 판정 — code 로만]');
const active = { id: 42, code: APLUS_CHANNEL_CODE, specType: 'site', isActive: true };
check('활성 A+ 행 → 그 id', j(resolveAplusChannel([{ id: 1, code: 'amazon', specType: 'site', isActive: true }, active])) === j({ kind: 'available', channelSpecId: 42 }));
check('비활성 → inactive', resolveAplusChannel([{ ...active, isActive: false }]).kind === 'inactive');
check('specType 이 site 가 아님 → inactive', resolveAplusChannel([{ ...active, specType: 'custom' }]).kind === 'inactive');
check('목록에 없음 · 목록 없음 → missing(임의 id 없음)', resolveAplusChannel([]).kind === 'missing' && resolveAplusChannel(null).kind === 'missing');
check('작업: site + A+ id → aplus', classifyAplusJob({ specType: 'site', channelSpecId: 42 }, [active]) === 'aplus');
check('작업: site + 다른 site 채널 → not-aplus(site 만으로 A+ 아님)', classifyAplusJob({ specType: 'site', channelSpecId: 1 }, [{ id: 1, code: 'coupang', specType: 'site' }, active]) === 'not-aplus');
check('작업: original → not-aplus', classifyAplusJob({ specType: 'original', channelSpecId: null }, [active]) === 'not-aplus');
check('작업: 채널 목록 없음 · 목록에 그 id 없음 → unknown', classifyAplusJob({ specType: 'site', channelSpecId: 42 }, null) === 'unknown' && classifyAplusJob({ specType: 'site', channelSpecId: 7 }, [active]) === 'unknown');
check('작업: 저장된 A+ 채널이 지금 비활성이어도 A+ 작업', classifyAplusJob({ specType: 'site', channelSpecId: 42 }, [{ ...active, isActive: false }]) === 'aplus');

console.log('\n[N1 사이즈 선택 → 규격]');
const change = { ...INITIAL_SIZE_SELECTION, tab: 'change' };
const avail = { kind: 'available', channelSpecId: 42 };
check('원본 유지 → original', resolveSizeChangeChannel(INITIAL_SIZE_SELECTION, avail, true).kind === 'original');
check('Basic A+ · 채널 활성 · 켜짐 → site + 42', j(resolveSizeChangeChannel(change, avail, true)) === j({ kind: 'aplus', channelSpecId: 42 }));
check('꺼짐 → blocked', resolveSizeChangeChannel(change, avail, false).kind === 'blocked');
check('채널 비활성 · 없음 → blocked', resolveSizeChangeChannel(change, { kind: 'inactive' }, true).kind === 'blocked' && resolveSizeChangeChannel(change, { kind: 'missing' }, true).kind === 'blocked');
check('커스텀 → blocked', resolveSizeChangeChannel({ ...change, mode: 'custom' }, avail, true).kind === 'blocked');
check('Premium A+ · Basic(고를 수 없는 규격) → blocked', resolveSizeChangeChannel({ ...change, siteSpec: 'premium-a-plus' }, avail, true).kind === 'blocked' && resolveSizeChangeChannel({ ...change, siteSpec: 'basic' }, avail, true).kind === 'blocked');
const ready = { brandId: '1', productName: 'p', targetCountry: 'US', targetLanguage: 'en', regulatoryClass: 'cosmetic', otcType: null, categoryId: 3, hasAcceptedResponsibility: true, imageCount: 1 };
check('readiness: 사이즈 변경 + 지원 경로 → 진행', isN1Ready({ ...ready, sizeTab: 'change', sizeChangeSupported: true }) && getN1SubmitBlockMessages({ ...ready, sizeTab: 'change', sizeChangeSupported: true, isUploadBusy: false }).length === 0);
check('readiness: 사이즈 변경 · 지원 아님(기존) → 막힘', !isN1Ready({ ...ready, sizeTab: 'change' }) && getN1SubmitBlockMessages({ ...ready, sizeTab: 'change', isUploadBusy: false }).length === 1);

console.log('\n[N5 확정 차단]');
const base = { includedCount: 2, requiredEmptyCount: 0, judgingCount: 0, boundaryCount: 0, undrawnIncludedCount: 0, unsavedCount: 0, saving: false };
check('막을 것 없음 → []', aplusLiveConfirmBlocks(base).length === 0);
check('포함 모듈 0개 → all-excluded', j(aplusLiveConfirmBlocks({ ...base, includedCount: 0 })) === j(['all-excluded']));
check('필수 칸 공란 → required-empty', j(aplusLiveConfirmBlocks({ ...base, requiredEmptyCount: 1 })) === j(['required-empty']));
check('판정 중 · 경계 이탈 · 못 그림 · 미저장 · 저장 중', j(aplusLiveConfirmBlocks({ ...base, judgingCount: 1, boundaryCount: 1, undrawnIncludedCount: 1, unsavedCount: 1, saving: true })) === j(['saving', 'judging', 'image-boundary', 'not-drawn', 'unsaved']));
check('칸 표시: 경계 이탈이 겹침보다 먼저', aplusLiveFieldIssue(true, true) === 'imageBoundary' && aplusLiveFieldIssue(false, true) === 'textOverlap' && aplusLiveFieldIssue(false, false) === null);

console.log('\n[저장 본문 · 캐시 교체]');
check('바뀐 글 → { text, revision }', j(buildAplusTextSlotPatch({ text: 'a', revision: 3 }, 'b')) === j({ text: 'b', revision: 3 }));
check('같은 글 · revision 없음 → 요청 없음', buildAplusTextSlotPatch({ text: 'a', revision: 3 }, 'a') === null && buildAplusTextSlotPatch({ text: 'a', revision: null }, 'b') === null);
check('빈 글도 저장할 수 있다(확정만 막힘)', j(buildAplusTextSlotPatch({ text: 'a', revision: 1 }, '')) === j({ text: '', revision: 1 }));
const raw = { resultId: 1, omittedPositions: [{ position: 5, reason: 'no_material' }], modules: [{ moduleId: 10, bucket: 'include', revision: 0, texts: [{ textSlotId: 100, text: 'x', revision: 1 }] }, { moduleId: 11, bucket: 'include', revision: 2, texts: [] }] };
const slotReplaced = replaceAplusTextSlot(raw, { textSlotId: 100, text: 'y', revision: 2 });
check('슬롯 교체 — 그 슬롯만', slotReplaced.modules[0].texts[0].text === 'y' && slotReplaced.modules[1] === raw.modules[1] && slotReplaced.omittedPositions === raw.omittedPositions);
check('없는 슬롯 → null(다시 조회)', replaceAplusTextSlot(raw, { textSlotId: 999 }) === null);
const modReplaced = replaceAplusModule(raw, { moduleId: 11, bucket: 'exclude', revision: 3, texts: [] });
check('모듈 교체 — 순서 유지 · 그 모듈만', modReplaced.modules[1].bucket === 'exclude' && modReplaced.modules[0] === raw.modules[0] && modReplaced.modules.length === 2);
check('없는 모듈 → null', replaceAplusModule(raw, { moduleId: 1 }) === null);

console.log('\n[필수 칸 공란 — 서버 응답 모양 · 제외 모듈 빼기]');
const spec = JSON.parse(readFileSync(new URL('../lib/aplus/spec/aplus-spec-2026-11-24.3.json', import.meta.url), 'utf8'));
const t = (textSlotId, field, itemIndex, order, text) => ({ textSlotId, field, itemIndex, fieldPath: itemIndex === null ? field : `items[${itemIndex}].${field}`, order, text, textOrigin: 'composed', sourceBlockIds: [], revision: 1, edited: false, layoutAdjust: null, check: null, signals: [] });
const result = parseAplusPublicResult({
  resultId: 7001,
  omittedPositions: [],
  modules: [
    { moduleId: 7102, position: 3, displayOrder: 1, state: 'ok', bucket: 'include', revision: 0, template: '3A', layout: 'default', mode: null, mirror: false, texts: [t(1, 'label', null, 1, 'KEY'), t(2, 'headline', null, 2, '   '), t(3, 'body', null, 3, '')], images: [], render: null },
    { moduleId: 7103, position: 7, displayOrder: 2, state: 'error', bucket: 'include', revision: 0, template: '7A', layout: 'default', mode: null, mirror: false, texts: [t(4, 'label', null, 1, 'OUR STORY'), t(5, 'headline', null, 2, '')], images: [], render: null },
  ],
});
check('응답 읽기 문제 없음', result.issues.length === 0 && result.modules.every((m) => m.issues.length === 0), j([result.issues, result.modules.map((m) => m.issues)]));
const compatible = { status: 'compatible', specMatches: true };
const model = buildAplusPublicReviewModel(result, spec, compatible, [], { tolerateEmptyRequired: true });
const devModel = buildAplusPublicReviewModel(result, spec, compatible, []);
const empties = aplusRequiredEmptyFields(model, spec, new Map());
check('error 모듈도 목록에 남는다(자동 제외 없음)', model.modules.length === 2);
check('빈 필수 이미지는 모듈 안내로(A11 — images[] 미제공)', j(model.modules.map((m) => m.server.missingRequiredImages)) === j([['image'], ['image']]), j(model.modules.map((m) => m.server.missingRequiredImages)));
check('개발 화면(기본값)은 지금처럼 규격 오류', devModel.modules.length === 0 && devModel.invalidSlots.length === 2);
const noSlot = buildAplusPublicReviewModel(parseAplusPublicResult({ resultId: 1, omittedPositions: [], modules: [{ moduleId: 1, position: 3, displayOrder: 1, state: 'ok', bucket: 'include', revision: 0, template: '3A', layout: 'default', mode: null, mirror: false, texts: [t(1, 'label', null, 1, 'K'), t(3, 'body', null, 3, 'B')], images: [], render: null }] }), spec, compatible, [], { tolerateEmptyRequired: true });
check('슬롯 자체가 없는 필수 텍스트는 규격 오류 그대로', noSlot.modules.length === 0 && noSlot.invalidSlots[0]?.reasons.includes('headline: 필수 칸 비어 있음'), j(noSlot.invalidSlots));
const devLike = () => buildAplusPublicReviewModel(parseAplusPublicResult({ resultId: 1, omittedPositions: [], modules: [{ moduleId: 9, position: 3, displayOrder: 1, state: 'ok', bucket: 'include', revision: 0, template: '3A', layout: 'default', mode: null, mirror: false, texts: [t(1, 'label', null, 1, 'K'), t(2, 'headline', null, 2, 'H')], images: [], render: null }] }), spec, compatible, [], { tolerateEmptyRequired: true });
check('공백만 있는 필수 칸 · 빈 필수 칸 → 공란(선택 칸 body 는 비어도 아님)', j(empties.map((e) => e.key).sort()) === j(['aplus:m7102/t2', 'aplus:m7103/t5']), j(empties));
check('제외 모듈은 검사하지 않는다', aplusRequiredEmptyFields(model, spec, new Map(), new Set([7])).length === 1);
check('채운 초안이면 해소 · 지운 초안이면 draft', aplusRequiredEmptyFields(model, spec, new Map([['aplus:m7103/t5', 'Story'], ['aplus:m7102/t2', 'Head']])).length === 0 && aplusRequiredEmptyFields(model, spec, new Map([['aplus:m7103/t4', 'x'], ['aplus:m7102/t2', 'Head']])).length === 1 && aplusRequiredEmptyFields(devLike(), spec, new Map([['aplus:m9/t2', ' ']])).some((e) => e.key === 'aplus:m9/t2' && e.source === 'draft'));

const m7 = model.modules.find((m) => m.slot === 7);
check('렌더러: 빈 필수 칸 모듈 — 기본은 그리지 않음(내부 렌더 그대로)', buildAplusModule(spec, m7.module, m7.resolve).status === 'spec_error');
const tolerant = buildAplusModule(spec, m7.module, m7.resolve, { tolerateEmptyRequired: true });
check('렌더러: tolerateEmptyRequired — 빈 칸을 비운 채 그림 · 사진 요소 없음', tolerant.status === 'ok' && !tolerant.model.elements.some((e) => e.kind === 'image'), tolerant.status);
const badLayout = buildAplusModule(spec, { ...m7.module, layout: 'single' }, m7.resolve, { tolerateEmptyRequired: true });
check('렌더러: 다른 규격 오류(허용 밖 layout)는 옵션과 관계없이 그리지 않음', badLayout.status === 'spec_error');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
