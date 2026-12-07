/**
 * N5 Adapter(lib/n5/adapter.ts) 자동 검증.
 *
 * OpenAPI DTO → ViewModel 변환은 React도 브라우저 API도 쓰지 않는 순수 함수이므로
 * Node에서 바로 불러와 확인한다 (scripts/verify-n5-coordinates.mjs와 같은 패턴).
 *
 * 실행:  npm run verify:n5-adapter
 */

import {
  toEvidenceHref,
  areAllSectionsExcluded,
  buildAcknowledgedWarnings,
  buildSectionStatus,
  canRestoreSectionInN5,
  getBlockTaskFailures,
  getInvalidStateWarnings,
  getPreviewContainerWidth,
  getRerenderTaskId,
  getSectionCanvasHeaderHeight,
  getSectionStatusRowCount,
  getRevisionConflictLatestBlock,
  getSignalRows,
  hasPanelSectionStatus,
  getBlockSourceState,
  isBlockOverflowing,
  pickRepresentativeVerdict,
  getSignalTone,
  getTranslationFailure,
  hasSectionStatus,
  hasWidthOverflowSignal,
  isAllSectionsExcludedError,
  isInvalidStateError,
  isRevisionConflict,
  parseApiError,
  resolveSectionRenderState,
  toAutoAdjustViewModel,
  toBlockViewModel,
  toPreviewViewModel,
  toSignalBadges,
  toJobMetaViewModel,
} from '../lib/n5/adapter.ts';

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

console.log('\n[1] toBlockViewModel — 정상 블록 변환');
{
  const dto = {
    id: 101,
    sectionId: 9,
    displayTop: 500,
    blockOrder: 1,
    role: 'caution',
    isExcluded: false,
    sourceKo: '원문',
    trans1: '번역문',
    blockStatus: 'machine',
    bbox: { x: 1, y: 2, w: 3, h: 4 },
    charCount: 4,
    charLimit: null,
    overflow: false,
    autoAdjust: null,
    signals: [{ code: 'width_overflow', reason: '길다' }],
    alternativeExpression: null,
    revision: 3,
  };
  const vm = toBlockViewModel(dto);
  check('id/sectionId 그대로 전달', vm.id === 101 && vm.sectionId === 9);
  check('roleLabel이 BLOCK_ROLE_LABELS를 거친다', vm.roleLabel === '주의문구', `got ${vm.roleLabel}`);
  check('sourceText <- sourceKo', vm.sourceText === '원문');
  check('translatedText <- trans1', vm.translatedText === '번역문');
  check('editable = !isExcluded (false)', vm.editable === true);
  check('revision 그대로 전달', vm.revision === 3);
  check('badges 길이 1', vm.badges.length === 1, `got ${vm.badges.length}`);
  check('autoAdjust null -> applied:false 기본값', vm.autoAdjust.applied === false);
  check(
    'bbox {x,y,w,h} -> {x,y,width,height} 단일 경계 변환',
    vm.bbox?.x === 1 && vm.bbox?.y === 2 && vm.bbox?.width === 3 && vm.bbox?.height === 4,
    `got ${JSON.stringify(vm.bbox)}`,
  );
}

console.log('\n[2] toBlockViewModel — isExcluded=true → editable=false, null 필드 fallback');
{
  const dto = {
    id: 5,
    sectionId: 1,
    role: 'product_label',
    isExcluded: true,
    sourceKo: null,
    trans1: null,
    revision: 1,
  };
  const vm = toBlockViewModel(dto);
  check('editable = !isExcluded (true)', vm.editable === false);
  check('sourceText null -> 빈 문자열', vm.sourceText === '');
  check('translatedText null -> 빈 문자열', vm.translatedText === '');
  check('bbox 없으면 null', vm.bbox === null);
  check('displayTop 없으면 null', vm.displayTop === null);
}

console.log('\n[3] toBlockViewModel — 핵심 식별 필드 누락 시 조용히 기본값으로 채우지 않고 throw');
{
  const cases = [
    ['id 없음', { sectionId: 1, role: 'body', revision: 1 }],
    ['sectionId 없음', { id: 1, role: 'body', revision: 1 }],
    ['role 없음', { id: 1, sectionId: 1, revision: 1 }],
    ['revision 없음', { id: 1, sectionId: 1, role: 'body' }],
  ];
  for (const [label, dto] of cases) {
    let threw = false;
    try {
      toBlockViewModel(dto);
    } catch {
      threw = true;
    }
    check(`${label} -> throw`, threw);
  }
}

console.log('\n[4] toAutoAdjustViewModel — API는 camelCase(fontScale/lineBreakApplied, 6단계 재확인)로 응답한다');
{
  const none = toAutoAdjustViewModel(null);
  check('null -> applied:false, fontScale:1', none.applied === false && none.fontScale === 1);

  const scaled = toAutoAdjustViewModel({ fontScale: 0.8, lineBreakApplied: false });
  check('fontScale!==1 -> applied:true', scaled.applied === true && scaled.fontScale === 0.8);

  const broken = toAutoAdjustViewModel({ fontScale: 1, lineBreakApplied: true });
  check('lineBreakApplied -> applied:true', broken.applied === true && broken.lineBreakApplied === true);

  const noop = toAutoAdjustViewModel({ fontScale: 1, lineBreakApplied: false });
  check('fontScale===1 && !lineBreakApplied -> applied:false', noop.applied === false);
}

console.log('\n[5] toSignalBadges — admin 전용 필드 없이도 undefined signals는 빈 배열');
{
  check('undefined -> []', toSignalBadges(undefined).length === 0);
  const badges = toSignalBadges([
    { code: 'translation_failed', taskId: 77, retryable: true },
  ]);
  check('taskId/retryable 보존', badges[0].taskId === 77 && badges[0].retryable === true);
  check('reason 없으면 null', badges[0].reason === null);
  check('label이 raw code 대신 한글 라벨', badges[0].label === '번역 실패', `got ${badges[0].label}`);
}

console.log('\n[6] getPreviewContainerWidth — previewWidth 격리');
{
  const withWidth = getPreviewContainerWidth({ previewWidth: 800, maxOriginalWidth: 2000, scale: 0.5 });
  check('previewWidth 있으면 그대로 사용', withWidth === 800, `got ${withWidth}`);

  const withoutWidth = getPreviewContainerWidth({ maxOriginalWidth: 2000, scale: 0.5 });
  check('previewWidth 없으면 maxOriginalWidth*scale로 대체', withoutWidth === 1000, `got ${withoutWidth}`);
}

console.log('\n[7] resolveSectionRenderState — null을 실패로 단정하지 않는다');
{
  check(
    'bucket=exclude -> excluded',
    resolveSectionRenderState({ bucket: 'exclude', renderedUrl: null }).status === 'excluded',
  );
  check(
    'excludedStage=N5 -> excluded',
    resolveSectionRenderState({ bucket: 'include', excludedStage: 'N5', renderedUrl: null }).status === 'excluded',
  );
  const ready = resolveSectionRenderState({ bucket: 'include', renderedUrl: 'https://example.com/a.png' });
  check('renderedUrl 있으면 ready + url 보존', ready.status === 'ready' && ready.url === 'https://example.com/a.png');
  check(
    '제외 아님 + renderedUrl null -> unresolved(실패 단정 안 함)',
    resolveSectionRenderState({ bucket: 'include', renderedUrl: null }).status === 'unresolved',
  );
}

console.log('\n[8] parseApiError / isRevisionConflict / getRevisionConflictLatestBlock');
{
  const body = {
    error: {
      code: 'REVISION_CONFLICT',
      message: '충돌',
      retryable: false,
      details: { current: { id: 1, sectionId: 1, role: 'body', revision: 5, trans1: '최신' } },
      traceId: 'trace-1',
    },
  };
  const parsed = parseApiError(body);
  check('parseApiError가 code/message/retryable/traceId를 그대로 보존', parsed?.code === 'REVISION_CONFLICT');
  check('error.code는 열린 string(임의 신규 코드도 파싱)', parseApiError({
    error: { code: 'SOME_FUTURE_CODE', message: 'm', retryable: true, traceId: 't' },
  })?.code === 'SOME_FUTURE_CODE');
  check('isRevisionConflict 판별', isRevisionConflict(parsed) === true);
  const latest = getRevisionConflictLatestBlock(parsed);
  check('details.current -> 최신 block 복구', latest?.revision === 5 && latest?.trans1 === '최신');

  check('형태가 다르면 parseApiError는 null', parseApiError({ notError: true }) === null);
  check('필수 필드 누락이면 null', parseApiError({ error: { code: 'X' } }) === null);
}

console.log('\n[9] getRerenderTaskId');
{
  check('rerenderTaskId 있으면 반환', getRerenderTaskId({ rerenderTaskId: 42 }) === 42);
  check('없으면 null(스펙상 optional)', getRerenderTaskId({}) === null);
}

console.log('\n[10] toPreviewViewModel — 컴포넌트가 ApiReviewPreview를 직접 보지 않아도 되게 정리');
{
  const preview = {
    maxOriginalWidth: 1000,
    previewWidth: 400,
    scale: 0.4,
    align: 'left',
    sections: [
      {
        id: 502,
        sectionOrder: 2,
        bucket: 'include',
        excludedStage: null,
        sourceImageId: 9001,
        width: 1000,
        height: 700,
        displayTop: 900,
        originalUrl: 'https://example.com/502-original.png',
        renderedUrl: 'https://example.com/502-translated.png',
        signals: [{ code: 'width_overflow' }],
      },
      {
        id: 501,
        sectionOrder: 1,
        bucket: 'include',
        sourceImageId: 9001,
        width: 1000,
        height: 900,
        displayTop: 0,
        renderedUrl: null,
      },
      {
        id: 503,
        sectionOrder: 3,
        bucket: 'exclude',
        excludedStage: 'N5',
        sourceImageId: 9001,
        width: 1000,
        height: 500,
        displayTop: 1600,
        renderedUrl: null,
      },
    ],
  };
  const vm = toPreviewViewModel(preview);
  check('containerWidth = previewWidth', vm.containerWidth === 400);
  check('scale 그대로 전달', vm.scale === 0.4);
  check(
    'sectionOrder 오름차순 정렬',
    vm.sections.map((s) => s.id).join(',') === '501,502,503',
    `got ${vm.sections.map((s) => s.id).join(',')}`,
  );
  check('제외 아님+renderedUrl null -> unresolved', vm.sections[0].render.status === 'unresolved');
  check('renderedUrl 있음 -> ready', vm.sections[1].render.status === 'ready');
  check('bucket=exclude -> excluded', vm.sections[2].render.status === 'excluded');
  check('section badges에 signals 반영', vm.sections[1].badges[0]?.code === 'width_overflow');
  check(
    'originalUrl 그대로 전달',
    vm.sections[1].originalUrl === 'https://example.com/502-original.png',
    `got ${vm.sections[1].originalUrl}`,
  );
}

console.log('\n[11] buildAcknowledgedWarnings — 현재 badge를 {blockId, code} 목록으로');
{
  const blocks = [
    {
      id: 9104,
      badges: [
        { code: 'width_overflow', label: '영역 초과' },
        { code: 'prohibited_expression', label: '금지 표현' },
      ],
    },
    { id: 9109, badges: [] },
    { id: 9110, badges: [{ code: 'mandatory_term_unapplied', label: '필수 용어 누락' }] },
  ];
  const warnings = buildAcknowledgedWarnings(blocks);
  check('badge 없는 block은 항목을 만들지 않는다', warnings.length === 3, `got ${warnings.length}`);
  check(
    '각 항목이 {blockId, code} 형태',
    warnings.every((w) => typeof w.blockId === 'number' && typeof w.code === 'string'),
  );
  check(
    '순서·내용 그대로 반영',
    JSON.stringify(warnings) ===
      JSON.stringify([
        { blockId: 9104, code: 'width_overflow' },
        { blockId: 9104, code: 'prohibited_expression' },
        { blockId: 9110, code: 'mandatory_term_unapplied' },
      ]),
  );
}

console.log('\n[12] areAllSectionsExcluded — 서버가 검사하는 것과 같은 규칙(최소 1개 include)');
{
  check('로드 전(빈 배열)이면 false — 전부 제외로 단정하지 않는다', areAllSectionsExcluded([]) === false);
  check(
    '하나라도 include면 false',
    areAllSectionsExcluded([{ bucket: 'exclude' }, { bucket: 'include' }]) === false,
  );
  check('전부 exclude면 true', areAllSectionsExcluded([{ bucket: 'exclude' }, { bucket: 'exclude' }]) === true);
}

console.log('\n[12-1] canRestoreSectionInN5 — SEC-03: N5 에서 excludedStage=N3 조작은 409');
{
  const excluded = { status: 'excluded' };
  check('N5 에서 제외한 섹션은 되돌릴 수 있다', canRestoreSectionInN5({ render: excluded, excludedStage: 'N5' }) === true);
  check('N3 에서 제외된 섹션은 N5 에서 되돌릴 수 없다', canRestoreSectionInN5({ render: excluded, excludedStage: 'N3' }) === false);
  check(
    '포함 상태 섹션은 되돌리기 대상이 아니다',
    canRestoreSectionInN5({ render: { status: 'ready', url: 'u' }, excludedStage: null }) === false,
  );
}

console.log('\n[13] confirm 에러 판별 — isAllSectionsExcludedError / isInvalidStateError / getInvalidStateWarnings');
{
  const allExcludedErr = parseApiError({
    error: { code: 'ALL_SECTIONS_EXCLUDED', message: '전 섹션 제외', retryable: false, traceId: 't1' },
  });
  check('ALL_SECTIONS_EXCLUDED 판별', isAllSectionsExcludedError(allExcludedErr) === true);
  check('ALL_SECTIONS_EXCLUDED는 INVALID_STATE가 아니다', isInvalidStateError(allExcludedErr) === false);

  const invalidStateErr = parseApiError({
    error: {
      code: 'INVALID_STATE',
      message: '확인하지 않은 경고가 있습니다',
      retryable: true,
      details: { warnings: [{ blockId: 9104, code: 'width_overflow' }] },
      traceId: 't2',
    },
  });
  check('INVALID_STATE 판별', isInvalidStateError(invalidStateErr) === true);
  const warnings = getInvalidStateWarnings(invalidStateErr);
  check(
    'details.warnings를 그대로 꺼낸다',
    Array.isArray(warnings) && warnings[0]?.blockId === 9104 && warnings[0]?.code === 'width_overflow',
  );
  check(
    'INVALID_STATE가 아니면 null(임의로 지어내지 않는다)',
    getInvalidStateWarnings(allExcludedErr) === null,
  );
  check(
    'details.warnings 형태가 아니면 null',
    getInvalidStateWarnings(
      parseApiError({ error: { code: 'INVALID_STATE', message: 'm', retryable: true, traceId: 't3' } }),
    ) === null,
  );
}

console.log('\ntoJobMetaViewModel');
{
  const labels = { cosmetic: '화장품' };
  const countries = [{ code: 'US', name: '미국' }];
  const categories = [{ id: 7, name: '선크림' }];
  const full = toJobMetaViewModel({ targetCountry: 'US', regulatoryClass: 'cosmetic', categoryId: 7 }, countries, categories, labels);
  check('실제 값을 표시 이름으로 바꾼다', full.countryLabel === '미국' && full.regulatoryClassLabel === '화장품' && full.categoryLabel === '선크림');
  const empty = toJobMetaViewModel({ targetCountry: 'JP', regulatoryClass: null, categoryId: null }, countries, categories, labels);
  check('없는 값은 지어내지 않는다', empty.countryLabel === null && empty.regulatoryClassLabel === null && empty.categoryLabel === null);
  check('판매 사이트 미선택은 서버가 명시적으로 null 을 줄 때만', toJobMetaViewModel({ salesSite: null }, [], [], {}).isSalesSiteUnset === true && toJobMetaViewModel({}, [], [], {}).isSalesSiteUnset === false && toJobMetaViewModel({ salesSite: 'amazon' }, [], [], {}).isSalesSiteUnset === false);
  const loading = toJobMetaViewModel({ targetCountry: 'US', regulatoryClass: 'cosmetic', categoryId: 7 }, [], [], labels);
  check('목록을 받기 전에는 해당 이름만 비운다', loading.countryLabel === null && loading.categoryLabel === null && loading.regulatoryClassLabel === '화장품');
  const channels = [{ id: 3, name: '아마존' }, { id: 4 }];
  const withChannel = toJobMetaViewModel({ targetCountry: 'US', channelSpecId: 3, regulatoryClass: 'cosmetic', categoryId: 7 }, countries, categories, labels, channels);
  check('channelSpecId → ChannelSpec.name', withChannel.channelLabel === '아마존' && withChannel.countryLabel === '미국' && withChannel.categoryLabel === '선크림');
  check('channelSpecId 없음 → 채널만 생략', toJobMetaViewModel({ targetCountry: 'US', channelSpecId: null }, countries, categories, labels, channels).channelLabel === null);
  check('목록에 없는 id → 생략', toJobMetaViewModel({ channelSpecId: 9 }, countries, categories, labels, channels).channelLabel === null);
  check('name 없음 → 생략', toJobMetaViewModel({ channelSpecId: 4 }, countries, categories, labels, channels).channelLabel === null);
  check('채널 목록 조회 전·실패 → 생략', toJobMetaViewModel({ channelSpecId: 3 }, countries, categories, labels).channelLabel === null);
  // 출력 규격(specType=site) 채널만 「출력 규격: 」 대상 — 원본 규격 채널 표시는 그대로(1.2.0 BE 요청)
  const aplusSpecs = [...channels, { id: 9, name: '아마존 A+' }];
  check('specType=site 채널 → 출력 규격', toJobMetaViewModel({ specType: 'site', channelSpecId: 9 }, countries, categories, labels, aplusSpecs).isOutputSpecChannel === true);
  check('원본 규격(original · 없음) 채널 → 출력 규격 아님', toJobMetaViewModel({ specType: 'original', channelSpecId: 3 }, countries, categories, labels, channels).isOutputSpecChannel === false && withChannel.isOutputSpecChannel === false);
  check('site 라도 채널 이름을 못 찾으면 출력 규격 표시 없음', toJobMetaViewModel({ specType: 'site', channelSpecId: 9 }, countries, categories, labels).isOutputSpecChannel === false);
  check('출력 규격과 판매 사이트 미선택은 따로 판단(A+ 선택이 판매 사이트를 정하지 않음)', (() => { const m = toJobMetaViewModel({ specType: 'site', channelSpecId: 9, salesSite: null }, countries, categories, labels, aplusSpecs); const n = toJobMetaViewModel({ specType: 'site', channelSpecId: 9 }, countries, categories, labels, aplusSpecs); return m.isOutputSpecChannel && m.isSalesSiteUnset && n.isOutputSpecChannel && !n.isSalesSiteUnset; })());
  // OTC 종류(PRD F-LNG-03 · PM 12-04) — 「OTC 의약품 — 선크림」
  const otcLabels = { cosmetic: '화장품', otc: 'OTC 의약품', combination: '화장품+OTC 복합', unknown: '분류 미확인 — 화장품 기준으로 검사됨' };
  const otcNames = { M020: '선크림', M006: '여드름', M032: '비듬·지루성 피부염·건선', M016: '피부보호제' };
  const basis = (regulatoryClass, otcMonograph) => toJobMetaViewModel({ regulatoryClass, otcMonograph }, [], [], otcLabels, [], otcNames).regulatoryClassLabel;
  check('OTC 의약품 + M020 → 「OTC 의약품 — 선크림」', basis('otc', 'M020') === 'OTC 의약품 — 선크림');
  check('복합 + M020 → 「화장품+OTC 복합 — 선크림」', basis('combination', 'M020') === '화장품+OTC 복합 — 선크림');
  check('4종 이름', ['M006', 'M032', 'M016'].map((c) => basis('otc', c)).join('|') === 'OTC 의약품 — 여드름|OTC 의약품 — 비듬·지루성 피부염·건선|OTC 의약품 — 피부보호제');
  check('미선택(null)·속성 없음 → 분류만', basis('otc', null) === 'OTC 의약품' && basis('combination', undefined) === '화장품+OTC 복합');
  check('모르는 코드 → 짐작하지 않고 분류만', basis('otc', 'M999') === 'OTC 의약품');
  check('화장품 · 잘 모름에는 붙이지 않는다', basis('cosmetic', 'M020') === '화장품' && basis('unknown', 'M020') === '분류 미확인 — 화장품 기준으로 검사됨');
  check('이름 목록을 넘기지 않으면 분류만(기존 호출)', toJobMetaViewModel({ regulatoryClass: 'otc', otcMonograph: 'M020' }, [], [], otcLabels).regulatoryClassLabel === 'OTC 의약품');
}

console.log('\nN5 오류 상태');
{
  const badges = toSignalBadges([
    { code: 'prohibited_expression', reason: 'a' },
    { code: 'translation_failed', reason: 'b', taskId: 7, retryable: true },
    { code: 'width_overflow', reason: 'c' },
    { code: 'empty_block', reason: 'd' },
  ]);
  // 번역문 경고 행 = 번역문 검사 결과만 — 셀 상태(번역 실패·넘침)와 원문 쪽 신호(empty_block)는 빠진다(F-CFM-05)
  check('칸 실패·원문 신호는 번역문 경고 행에서 빠진다', getSignalRows(badges).map((b) => b.code).join() === 'prohibited_expression');
  const emptyBlock = toSignalBadges([{ code: 'empty_block', reason: '원문을 잘못 읽었을 수 있습니다' }]);
  check('인식 실패 = empty_block + 원문 없음', getBlockSourceState({ badges: emptyBlock, sourceText: '  ' })?.kind === 'recognition-failed');
  const check1 = getBlockSourceState({ badges: emptyBlock, sourceText: '세안 후' });
  check('원문이 있으면 원문 확인(사유는 서버 값)', check1?.kind === 'check' && check1.reason === '원문을 잘못 읽었을 수 있습니다');
  check('빈 원문이라도 empty_block 신호가 없으면 인식 실패로 보지 않는다', getBlockSourceState({ badges: [], sourceText: '' }) === null);
  const overflowSignal = toSignalBadges([{ code: 'width_overflow', reason: null }]);
  check('넘침 — 정본은 render.result.overflow', isBlockOverflowing({ serverOverflow: true, badges: [] }) && !isBlockOverflowing({ serverOverflow: false, badges: overflowSignal }));
  check('넘침 — 현재 결과가 아니면(null) 넘침이 아니다', !isBlockOverflowing({ serverOverflow: null, badges: overflowSignal }));
  check('넘침 — 계약 키가 없는(legacy) 응답만 width_overflow 로 본다', isBlockOverflowing({ serverOverflow: 'legacy', badges: overflowSignal }));
  check('톤은 시각 매핑이다', getSignalTone('prohibited_expression') === 'warning' && getSignalTone('empty_block') === 'neutral' && getSignalTone('prohibited_expression', 'conditional') === 'neutral' && getSignalTone('prohibited_expression', 'regulated') === 'warning');
  const t = getTranslationFailure(badges);
  check('번역 실패의 정본은 signal이고 task를 동봉한다', t?.retry?.taskId === 7 && t?.retry?.retryable === true);
  check('번역 실패 signal이 없으면 null', getTranslationFailure([]) === null);
  check('retryable 값이 없으면 재시도 불가로 본다', getTranslationFailure(toSignalBadges([{ code: 'translation_failed', taskId: 7 }]))?.retry?.retryable === false);
  check('넘침은 signal 기준', hasWidthOverflowSignal(badges) && !hasWidthOverflowSignal([]));

  const items = [
    { taskId: 1, taskType: 'render', unitType: 'section', unitId: 10, status: 'failed', retryable: true },
    { taskId: 2, taskType: 'inpaint', unitType: 'section', unitId: 10, status: 'failed', retryable: false },
    { taskId: 3, taskType: 'render', unitType: 'section', unitId: 20, status: 'running' },
    { taskId: 4, taskType: 'verify', unitType: 'text_block', unitId: 100, status: 'failed' },
    { taskId: 5, taskType: 'render', unitType: 'text_block', unitId: 100, status: 'failed', retryable: true },
    { taskId: 6, taskType: 'verify', unitType: 'job', unitId: 100, status: 'failed' },
  ];
  // 서버는 render·verify 를 섹션 단위로만 만든다 — 블록 실패는 /tasks 의 text_block 항목으로 보지 않는다(위 items 의 4·5 는 무시된다)
  check('검사 실패는 block.check.state=failed 로만 본다', getBlockTaskFailures({ state: 'failed' }).verifyFailed === true);
  check('/tasks verify·text_block 실패가 있어도 check 가 없으면 검사 실패가 아니다', getBlockTaskFailures(undefined).verifyFailed === false);
  check('settled 는 검사 실패가 아니다', getBlockTaskFailures({ state: 'settled' }).verifyFailed === false && getBlockTaskFailures({ state: 'settled' }).checkState === 'settled');
  check('BlockTaskFailures 에 /tasks 기반 미리보기 실패가 없다', !('previewFailure' in getBlockTaskFailures({ state: 'failed' })));

  const status = buildSectionStatus(10, [], items, {
    exclusionReason: 'restored_by_user',
    warningBadge: 'quality_warning',
    verdicts: [{ verdictType: 'regulatory' }, { verdictType: 'regulatory' }, { verdictType: 'needs_fix' }],
  });
  check('실행 실패 단계', status.failedStages.join() === 'render,inpaint' && status.renderRetry?.taskId === 1);
  // 되살린 섹션은 대표 사유 하나(PRD v3.6.4 — 규제 > 채널 정책 > … > 현지, 수정 필수 > 확인 필요)
  check('되살림·품질·대표 판정 배지 하나', status.restoredInN3 && status.warningLabel === '품질 주의' && status.verdictLabels.join() === '규제 위반');
  check('대표 사유 — 현지 수정 필수 > 현지 확인 필요', pickRepresentativeVerdict(['needs_fix', 'local_irrelevant']) === 'local_irrelevant');
  check('대표 사유 — 규제 > 채널 정책 > 현지', pickRepresentativeVerdict(['local_irrelevant', 'channel_policy']) === 'channel_policy' && pickRepresentativeVerdict(['channel_policy', 'regulatory']) === 'regulatory');
  const included = buildSectionStatus(11, [], [], { exclusionReason: null, verdicts: [{ verdictType: 'regulatory_replaceable' }, { verdictType: 'needs_fix' }] });
  check('되살리지 않은 섹션의 판정 행은 그대로', included.verdictLabels.join() === '규제 표현,현지 확인 필요');
  const running = buildSectionStatus(20, [], items, undefined);
  check('진행 중은 실패가 아니고, Section을 못 받아도 상태 없음이다', running.failedStages.length === 0 && !hasSectionStatus(running));
  // 실행 실패 · 되살림/판정 두 행(품질 주의는 이후 범위라 보이지 않아 행을 차지하지 않는다) — 28 + 16 + 26·2 + 4 + 4 = 104
  check('실패·되살림 두 행이면 이미지까지 104(품질 주의 행 없음)', getSectionStatusRowCount(status) === 2 && getSectionCanvasHeaderHeight(status) === 104);
  check('품질 주의만 있는 섹션은 상태 공간을 쓰지 않는다', !hasSectionStatus(buildSectionStatus(41, [], [], { warningBadge: 'quality_warning', verdicts: [] })));
  check('우측 패널 섹션 행 — 실패·되살림·판정만 있으면 없다(좌측과 중복)', !hasPanelSectionStatus(status));
  check('우측 패널 섹션 행 — 섹션 신호는 남는다', hasPanelSectionStatus(buildSectionStatus(42, toSignalBadges([{ code: 'logo_match_failed' }]), [], undefined)));
  check('상태가 없으면 공간도 없다', getSectionCanvasHeaderHeight(running) === 0 && getSectionCanvasHeaderHeight(undefined) === 0);
  check('signal만 있으면 canvas 공간을 쓰지 않는다', getSectionCanvasHeaderHeight(buildSectionStatus(40, toSignalBadges([{ code: 'empty_block' }]), [], undefined)) === 0);
  const label = (id, render, list = items) => buildSectionStatus(id, [], list, undefined, render).progressLabel;
  check('renderedUrl=null · task 없음 → 렌더 대기 중', label(50, 'unresolved') === '렌더 대기 중');
  check('renderedUrl=null · running → 렌더링 중', label(20, 'unresolved') === '렌더링 중');
  check('renderedUrl=null · failed → 진행 문구 없음(실패로 표시)', label(10, 'unresolved') === null && buildSectionStatus(10, [], items, undefined, 'unresolved').failedStages.includes('render'));
  check('제외 → 제외된 섹션', label(50, 'excluded') === '제외된 섹션');
  check('렌더 완료 → 없음', label(50, 'ready') === null);
  check('진행 문구는 canvas 공간을 쓰지 않는다', getSectionCanvasHeaderHeight(buildSectionStatus(50, [], [], undefined, 'unresolved')) === 0);
  const withNotice = { ...status, previewNotice: '이전 결과' };
  check('미리보기 안내는 canvas 공간을 쓰지 않는다(저장마다 viewer 가 밀리지 않게)', getSectionCanvasHeaderHeight(withNotice) === getSectionCanvasHeaderHeight(status));
  check('미리보기 안내만 있으면 canvas 공간 0', getSectionCanvasHeaderHeight({ ...running, previewNotice: '이전 결과' }) === 0);
  check('우측 패널 행 수에는 미리보기 안내가 그대로 들어간다', getSectionStatusRowCount(withNotice) === getSectionStatusRowCount(status) + 1);
  check('warningBadge로 렌더 실패를 판별하지 않는다', buildSectionStatus(30, [], [], { warningBadge: 'processing_failed' }).failedStages.length === 0);
  const inpaintFailed = buildSectionStatus(10, [], items, { warningBadge: 'processing_failed', verdicts: [] });
  check('인페인팅 실행 실패 + processing_failed → 실행 실패 행 하나로만(품질 행 중복 없음)', inpaintFailed.failedStages.includes('inpaint') && inpaintFailed.warningLabel === null);
  check('인페인팅 실패 행이 없으면 processing_failed 배지는 남긴다', buildSectionStatus(30, [], [], { warningBadge: 'processing_failed', verdicts: [] }).warningLabel === '인페인팅 처리 실패');
  check('품질 주의는 인페인팅 실패와 함께여도 품질 행으로 남는다', status.failedStages.includes('inpaint') && status.warningLabel === '품질 주의');
}

console.log('\n[14] toEvidenceHref — 규제 근거 [보기]는 서버 evidenceUrl(http·https)만');
check('https 주소는 그대로', toEvidenceHref('https://example.com/evidence/1?X-Amz-Expires=300') === 'https://example.com/evidence/1?X-Amz-Expires=300');
check('null·undefined·빈 값은 링크 없음', toEvidenceHref(null) === null && toEvidenceHref(undefined) === null && toEvidenceHref('  ') === null);
check('javascript: 주소는 링크 없음', toEvidenceHref('javascript:alert(1)') === null);
check('상대 경로·조문 문자열은 링크 없음(주소를 만들지 않는다)', toEvidenceHref('/evidence/1') === null && toEvidenceHref('표시광고법 제3조') === null);

console.log(`\n총 ${pass + fail}건 — PASS ${pass} / FAIL ${fail}`);
if (fail > 0) {
  process.exit(1);
}
