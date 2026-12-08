/**
 * A+ 1.2.0 실사용 연결 — 순수 규칙 검증(브라우저 불필요). 실행: npm run verify:aplus-live
 * 채널 판정(lib/aplus/channel.ts) · N1 사이즈 선택 → 규격(app/jobs/new/_lib/size-selection.ts · n1-readiness.ts) ·
 * N5 확정 차단 · 칸 표시 · 캐시 교체 · 저장 본문(lib/aplus/live-review.ts) · 필수 칸 공란(lib/aplus/review.ts) · 릴리스 범위.
 */

import { readFileSync } from 'node:fs';
import { APLUS_CHANNEL_CODE, classifyAplusJob, resolveAplusChannel } from '../lib/aplus/channel.ts';
import { APLUS_IMAGE_BOUNDARY_RELEASED, APLUS_LIVE_SERVER_RELEASED, isAplusImageBoundaryEnabled } from '../lib/aplus/live-release.ts';
import {
  aplusLiveConfirmBlocks,
  aplusLiveFieldIssue,
  aplusIssueLocation,
  aplusLayoutDraftPatch,
  aplusSavedAdjustStart,
  aplusRequiredMissingFields,
  aplusServerRequiredEmpty,
  readAplusRequiredSlotsEmpty,
  buildAplusLiveConfirmIssues,
  readAplusSavedLayout,
  replaceAplusModule,
  replaceAplusTextSlot,
} from '../lib/aplus/live-review.ts';
import { checkAplusRenderCompatibility, parseAplusPublicResult } from '../lib/aplus/public-response.ts';
import { buildAplusPublicReviewModel } from '../lib/aplus/public-review.ts';
import { aplusRequiredEmptyFields } from '../lib/aplus/review.ts';
import { buildAplusModule } from '../lib/aplus/layout.ts';
import { planAplusSlotSave } from '../lib/aplus/slot-save.ts';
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
check('dev QA 후보: 실사용 상수 true(integration/aplus-dev-qa 전용 — 기능 브랜치는 false)', APLUS_LIVE_SERVER_RELEASED === true);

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

console.log('\n[N5 확정 정책 — 원본 규격 N5 · PRD F-CFM-09]');
const base = { includedCount: 2, requiredEmptyCount: 0, judgingCount: 0, boundaryCount: 0, undrawnIncludedCount: 0, unmeasuredIncludedCount: 0, saving: false };
check('막을 것 없음 → []', aplusLiveConfirmBlocks(base).length === 0);
check('포함 모듈 0개 → all-excluded', j(aplusLiveConfirmBlocks({ ...base, includedCount: 0 })) === j(['all-excluded']));
check('필수 칸 공란(저장값) → required-empty', j(aplusLiveConfirmBlocks({ ...base, requiredEmptyCount: 1 })) === j(['required-empty']));
check('저장 중 · 판정 중 · 경계 이탈 · 못 그림', j(aplusLiveConfirmBlocks({ ...base, judgingCount: 1, boundaryCount: 1, undrawnIncludedCount: 1, saving: true })) === j(['saving', 'judging', 'image-boundary', 'not-drawn']));
check('측정 전 → measuring(못 그림이 있으면 못 그림만)', j(aplusLiveConfirmBlocks({ ...base, unmeasuredIncludedCount: 1 })) === j(['measuring']) && j(aplusLiveConfirmBlocks({ ...base, unmeasuredIncludedCount: 1, undrawnIncludedCount: 1 })) === j(['not-drawn']));
check('미저장 초안 · 겹침은 막는 이유에 없다', !Object.keys(base).some((k) => /unsaved|overlap/i.test(k)));
check('칸 표시: 경계 이탈이 겹침보다 먼저', aplusLiveFieldIssue(true, true) === 'imageBoundary' && aplusLiveFieldIssue(false, true) === 'textOverlap' && aplusLiveFieldIssue(false, false) === null);

console.log('\n[확인창 항목]');
const fA = { slot: 2, moduleNumber: 1, number: 1, key: 'a' };
const fB = { slot: 2, moduleNumber: 1, number: 2, key: 'b' };
const fC = { slot: 7, moduleNumber: 3, number: 1, key: 'c' };
const issues = buildAplusLiveConfirmIssues({ unsaved: [fC], fields: [fA, fB, fC], overlaps: new Map([['a', ['b']], ['b', ['a']]]) });
check('미저장 번역문 → unsaved-translation(이전에 저장된 문장)', issues[0].kind === 'unsaved-translation' && issues[0].sectionOrder === 3 && issues[0].blockOrder === 1 && /이전에 저장된 문장/.test(issues[0].message));
check('겹침 A↔B → 앞 번호 칸에 한 번만, 상대 위치 「모듈 1 -2」', issues.filter((i) => i.kind === 'overlap').length === 1 && issues[1].blockOrder === 1 && issues[1].message.includes('모듈 1 -2'));
check('위치 표기 「모듈 N -m」', aplusIssueLocation(3, 2) === '모듈 3 -2');

console.log('\n[셀러 배치 layoutAdjust — D6]');
check('저장값 null · undefined → 조정 없음', readAplusSavedLayout(null) === null && readAplusSavedLayout(undefined) === null);
check('저장값 { box, fontScale } 읽기', j(readAplusSavedLayout({ box: { x: 10, y: 20, w: 300, h: 60 }, fontScale: 0.9 })) === j({ box: { x: 10, y: 20, w: 300, h: 60 }, fontScale: 0.9 }));
check('형식 오류(키 누락 · 모르는 키 · 0 이하 배율) → undefined(그리지 않음)',
  readAplusSavedLayout({ box: null }) === undefined && readAplusSavedLayout({ box: null, fontScale: null, x: 1 }) === undefined && readAplusSavedLayout({ box: null, fontScale: 0 }) === undefined);
const def = { x: 48, y: 58, w: 500, h: 80 };
check('기본 상자 그대로 · 배율 1 → 둘 다 null', j(aplusLayoutDraftPatch({ bbox: def, fontScale: 1 }, null, def)) === j({ box: null, fontScale: null }));
check('옮긴 상자 · 배율 1.1 → 그 값', j(aplusLayoutDraftPatch({ bbox: { ...def, x: 60 }, fontScale: 1.1 }, null, def)) === j({ box: { ...def, x: 60 }, fontScale: 1.1 }));
check('저장된 셀러 상자가 있으면 기본과 같아도 상자를 보낸다', j(aplusLayoutDraftPatch({ bbox: def, fontScale: 1 }, { box: { ...def, x: 60 }, fontScale: null }, def).box) === j(def));
check('조작 시작값 = 저장값(상자 없으면 기본 · 배율 없으면 1)', j(aplusSavedAdjustStart({ box: null, fontScale: 0.9 }, def)) === j({ bbox: def, fontScale: 0.9 }));
const planOf = (draftLayout, extra = {}) => planAplusSlotSave({ savedText: 'a', savedLayout: null, draftLayout, autoBox: null, defaultBox: def, ...extra });
check('배율만 바꿈 → layoutAdjust.fontScale 만', (() => { const p = planOf({ box: null, fontScale: 1.1 }); return p.kind === 'send' && p.change.text === undefined && j(p.change.layoutAdjust) === j({ fontScale: 1.1 }); })(), JSON.stringify(planOf({ box: null, fontScale: 1.1 })));
check('바뀐 것 없음 → skip', planOf({ box: null, fontScale: null }).kind === 'skip');
check('캔버스 밖 상자 → invalid(보내지 않음)', planOf({ box: { x: 900, y: 0, w: 200, h: 50 }, fontScale: null }).kind === 'invalid');
check('글 + 배치 함께 → 한 요청', (() => { const p = planOf({ box: null, fontScale: 1.2 }, { draftText: 'b' }); return p.kind === 'send' && p.change.text === 'b' && p.change.layoutAdjust.fontScale === 1.2; })());

console.log('\n[캐시 교체]');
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

console.log('\n[BE 12-04 확정 정책 — 판 호환 · not-drawn 조건]');
{
  const BUNDLE = { specVersion: 'S', specSha256: 's', designVersion: 'D', designSha256: 'd', compatibleSpecVersions: ['S'], rendererVersion: 'R' };
  const pins = (over = {}) => ({ specVersion: 'S', specSha256: 's', designVersion: 'D', designSha256: 'd', rendererVersion: 'R', ...over });
  const rOnly = checkAplusRenderCompatibility(pins({ rendererVersion: 'R2' }), BUNDLE);
  const dMis = checkAplusRenderCompatibility(pins({ rendererVersion: 'R2', designSha256: 'x' }), BUNDLE);
  const unknown = checkAplusRenderCompatibility(pins({ specVersion: null }), BUNDLE);
  check('렌더러 판만 다름 → mismatch · rendererOnly', rOnly.status === 'mismatch' && rOnly.rendererOnly === true, j(rOnly));
  check('디자인도 다름 → rendererOnly false', dMis.status === 'mismatch' && dMis.rendererOnly === false);
  check('판 고정 누락 → unknown(rendererOnly 없음)', unknown.status === 'unknown' && !unknown.rendererOnly);
  const live = (c) => buildAplusPublicReviewModel(result, spec, c, [], { tolerateEmptyRequired: true, allowRendererOnlyMismatch: true }).modules.map((m) => m.server.renderBlocked);
  check('실사용 N5: 렌더러 판만 다르면 그린다(renderBlocked 없음 → not-drawn 아님)', live(rOnly).every((b) => b === null), j(live(rOnly)));
  check('실사용 N5: 디자인 불일치 · 판 정보 없음은 그대로 그리지 않는다', live(dMis).every((b) => b !== null) && live(unknown).every((b) => b !== null));
  check('다른 화면(옵션 없음): 렌더러만 달라도 그리지 않는다(그대로)', buildAplusPublicReviewModel(result, spec, rOnly, [], { tolerateEmptyRequired: true }).modules.every((m) => m.server.renderBlocked !== null));
  // 서버 render · 측정 상태는 그리기 여부에 쓰지 않는다
  check('서버 render=null(측정 · 렌더 결과 없음)이어도 그린다(renderBlocked 없음)', result.modules.every((m) => m.render === null) && model.modules.every((m) => m.server.renderBlocked === null));
  check('확정 차단: 판정 · 측정 대기가 없으면 not-drawn · measuring 없음', j(aplusLiveConfirmBlocks({ includedCount: 1, requiredEmptyCount: 0, judgingCount: 0, boundaryCount: 0, undrawnIncludedCount: 0, unmeasuredIncludedCount: 0, saving: false })) === '[]');
}

console.log('\n[A7 — 확정 409 aplus_required_slots_empty]');
{
  const e = (details, code = 'INVALID_STATE') => ({ code, details });
  check('사유 · textSlotIds → id 목록', j(readAplusRequiredSlotsEmpty(e({ reason: 'aplus_required_slots_empty', textSlotIds: [5, 2] }))) === '[5,2]');
  check('textSlotIds 형식이 다르면 빈 목록(사유는 A7)', j(readAplusRequiredSlotsEmpty(e({ reason: 'aplus_required_slots_empty', textSlotIds: 'x' }))) === '[]' && j(readAplusRequiredSlotsEmpty(e({ reason: 'aplus_required_slots_empty', textSlotIds: [1, 'a', 2.5] }))) === '[1]');
  check('다른 INVALID_STATE 사유 · 사유 없음 → null(빈 필수 칸으로 단정하지 않음)', readAplusRequiredSlotsEmpty(e({ reason: 'check_not_settled' })) === null && readAplusRequiredSlotsEmpty(e(null)) === null);
  check('다른 코드(ALL_SECTIONS_EXCLUDED) · null → null', readAplusRequiredSlotsEmpty(e({ reason: 'aplus_required_slots_empty' }, 'ALL_SECTIONS_EXCLUDED')) === null && readAplusRequiredSlotsEmpty(null) === null);
  const mods = model.modules;
  const t4 = mods.flatMap((m) => m.fields).find((f) => f.server?.textSlotId === 4);
  const flagged = new Map([[4, t4.server.revision], [5, 1]]);
  const already = new Set(aplusRequiredEmptyFields(model, spec, new Map()).map((x) => x.key));
  const sr = aplusServerRequiredEmpty(mods, flagged, new Set(), already);
  check('서버가 알린 칸 — FE 가 이미 센 칸(t5)은 빼고 t4 만 더한다', j(sr.map((x) => x.key)) === j(['aplus:m7103/t4']), j(sr));
  check('그 뒤 저장해 revision 이 바뀌면 빠진다', aplusServerRequiredEmpty(mods, new Map([[4, t4.server.revision + 1]]), new Set(), already).length === 0);
  check('모듈을 제외하면 빠진다', aplusServerRequiredEmpty(mods, flagged, new Set([7]), already).length === 0);
}

console.log('\n[필수 칸 행 누락 · 오류 모듈 유지(dev 작업 101 모양 · F-CH-10 · F-CFM-09)]');
{
  const LIVE = { tolerateEmptyRequired: true, acceptLayoutAdjust: true, allowRendererOnlyMismatch: true, keepInvalidModules: true };
  const mod1A = (texts, over = {}) => ({ moduleId: 7105, position: 1, displayOrder: 1, state: 'error', bucket: 'include', revision: 0, template: '1A', layout: 'default', mode: null, mirror: false, texts, images: [], render: null, ...over });
  const ok3A = { moduleId: 7102, position: 3, displayOrder: 2, state: 'ok', bucket: 'include', revision: 0, template: '3A', layout: 'default', mode: null, mirror: false, texts: [t(11, 'label', null, 1, 'KEY'), t(12, 'headline', null, 2, 'Head'), t(13, 'body', null, 3, 'Body')], images: [], render: null };
  const parse = (mods) => parseAplusPublicResult({ resultId: 1, omittedPositions: [], modules: mods });
  const rowMissing = parse([mod1A([t(1, 'label', null, 1, 'BRAND'), t(2, 'body', null, 2, 'Body')]), ok3A]);
  const live = buildAplusPublicReviewModel(rowMissing, spec, compatible, [], LIVE);
  const m1 = live.modules.find((m) => m.slot === 1);
  check('행 누락 — 오류 모듈이 목록에 남는다(번호 1 · invalidSlots 없음)', live.modules.length === 2 && m1?.moduleNumber === 1 && live.invalidSlots.length === 0, j([live.modules.length, live.invalidSlots]));
  check('행 누락 — 그리지 않는다(renderBlocked) · 기존 칸(label · body)은 그대로', !!m1?.server.renderBlocked && j(m1.fields.map((f) => f.fieldPath)) === j(['label', 'body']), j(m1?.server.renderBlocked));
  check('행 누락 — missingRequiredTexts = [headline](이미지는 따로)', j(m1?.server.missingRequiredTexts) === j(['headline']) , j(m1?.server.missingRequiredTexts));
  check('정상 모듈은 그대로 그린다(renderBlocked 없음 · 누락 없음)', live.modules[1].server.renderBlocked === null && live.modules[1].server.missingRequiredTexts.length === 0);
  const missing = aplusRequiredMissingFields(live.modules, new Set());
  check('확정 차단 — 포함이면 행 누락 칸 1', missing.length === 1 && missing[0].fieldPath === 'headline' && missing[0].moduleNumber === 1, j(missing));
  check('확정 차단 — 제외하면 풀린다', aplusRequiredMissingFields(live.modules, new Set([1])).length === 0);
  const blocksOf = (excluded) => {
    const included = live.modules.filter((m) => !excluded.has(m.slot));
    return aplusLiveConfirmBlocks({ includedCount: included.length, requiredEmptyCount: 0, requiredMissingCount: aplusRequiredMissingFields(live.modules, excluded).length, judgingCount: 0, boundaryCount: 0, undrawnIncludedCount: included.filter((m) => m.server.renderBlocked).length, unmeasuredIncludedCount: 0, saving: false });
  };
  check('포함 → required-missing · not-drawn', j(blocksOf(new Set())) === j(['required-missing', 'not-drawn']), j(blocksOf(new Set())));
  check('오류 모듈 제외 → 정상 모듈만으로 확정 가능', j(blocksOf(new Set([1]))) === '[]', j(blocksOf(new Set([1]))));
  check('되돌리기 → 다시 막힌다', j(blocksOf(new Set())) === j(['required-missing', 'not-drawn']));
  check('모든 모듈 제외 → all-excluded 그대로', blocksOf(new Set([1, 3])).includes('all-excluded'));
  // 행은 있으나 문구 공란 — 지금처럼 공란(required-empty)으로만 막고 행 누락으로 세지 않는다
  const blankRow = buildAplusPublicReviewModel(parse([mod1A([t(1, 'label', null, 1, 'BRAND'), t(2, 'headline', null, 2, '')]), ok3A]), spec, compatible, [], LIVE);
  check('행 있음 · 문구 공란 → 누락 아님 · 공란으로 센다 · 그린다', aplusRequiredMissingFields(blankRow.modules, new Set()).length === 0 && j(aplusRequiredEmptyFields(blankRow, spec, new Map()).map((e) => e.key)) === j(['aplus:m7105/t2']) && blankRow.modules[0].server.renderBlocked === null);
  // 서버 render=null · 측정 실패는 필수 칸 오류가 아니다
  const measureFailed = buildAplusPublicReviewModel(parse([{ ...ok3A, render: { inputFingerprint: 'f', attempt: { status: 'failed', inputFingerprint: 'f' }, result: null, isCurrent: false } }]), spec, compatible, [], LIVE);
  check('render null · 측정 실패 → 누락 · 공란 아님', aplusRequiredMissingFields(measureFailed.modules, new Set()).length === 0 && aplusRequiredEmptyFields(measureFailed, spec, new Map()).length === 0 && measureFailed.modules[0].server.renderBlocked === null, j(measureFailed.modules[0].server));
  // 작업 규격이 FE 사본과 다르면 누락을 판단하지 않는다(짐작 금지) · 판 정보만 달라 그리지 않아도 모듈은 남는다
  const foreign = buildAplusPublicReviewModel(rowMissing, spec, { status: 'mismatch', problems: ['spec'], specMatches: false, rendererOnly: false }, [], LIVE);
  check('규격 판 불일치 → 누락 판단 없음 · 모듈은 남고 그리지 않는다', foreign.modules.length === 2 && foreign.modules.every((m) => m.server.missingRequiredTexts.length === 0 && m.server.renderBlocked !== null));
  // 개발 화면 · 다른 호출(옵션 없음)은 지금처럼
  const dev = buildAplusPublicReviewModel(rowMissing, spec, compatible, [], { tolerateEmptyRequired: true });
  check('옵션 없음 → 지금처럼 invalidSlots(목록에서 뺀다)', dev.modules.length === 1 && dev.invalidSlots.length === 1 && dev.modules[0].server.missingRequiredTexts.length === 0);
}

console.log('\n[A+ 글자 경계 이탈 판정 — 12-08 임시 꺼짐 · PR #65]');
{
  const saved = process.env.NEXT_PUBLIC_API_MOCKING;
  delete process.env.NEXT_PUBLIC_API_MOCKING;
  check('상수 꺼짐', APLUS_IMAGE_BOUNDARY_RELEASED === false);
  check('실제 API 모드 → 판정 꺼짐(칸 안내 · 확정 차단 없음)', isAplusImageBoundaryEnabled() === false);
  if (saved !== undefined) process.env.NEXT_PUBLIC_API_MOCKING = saved;
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
