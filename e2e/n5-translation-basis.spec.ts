import { type Page, expect, test } from '@playwright/test';

import { TRANSLATION_BASIS_MOCK_FLAG_KEY } from '@/lib/n5/translation-basis';
import { MOCK_BRAND_ID } from '@/lib/mock-api/fixtures';
import { pickRegulatoryClass } from './helpers/n1-regulatory-class';
import { submitN1WithoutSalesSite } from './helpers/n1-sales-site-confirm';
import { type BlockPatch, patchN5Blocks, setBlockPatches } from './helpers/patch-n5-blocks';
import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 최초 번역근거(translationBasis — BE 수정본 OpenAPI 1ec4b94+translationBasis · 미병합). Chromium · Mock + 응답 패치.
// 실제 API 연결은 꺼져 있다(TRANSLATION_BASIS_SERVER_RELEASED=false) — Mock 스위치로만 읽는다. Mock 데이터에는 필드가 없고 응답 패치로 넣는다.
// ─────────────────────────────────────────────────────────────────

const NOT_APPLICABLE_COPY = '번역문이 생성되지 않아 번역 근거가 없습니다.';

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준');
test.use({ viewport: { width: 1920, height: 1080 } });

const AVAILABLE = {
  state: 'available',
  items: [
    { kind: 'dictionary_alternative', itemKey: 'd-1', sourceText: '즉시 효과', alternatives: ['visible results', 'noticeable care'], reason: '과장 표현 대안', basisArticle: null, evidenceUrl: 'javascript:alert(1)' },
    { kind: 'future_kind', anything: 'x' },
    { kind: 'glossary_term', termKo: '선크림', termTarget: 'sunscreen', enforcement: 'enforced', exampleSentence: 'Apply sunscreen daily.' },
    { kind: 'dictionary_alternative', itemKey: 'd-2', sourceText: '완벽 차단', alternatives: ['broad protection'], reason: '단정 표현', basisArticle: '표시광고법 제3조', evidenceUrl: 'https://example.com/basis/d-2' },
    { kind: 'glossary_term', termKo: '선크림', termTarget: 'sunscreen', enforcement: 'enforced' },
    { kind: 'glossary_term', termKo: '토너', termTarget: 'toner', enforcement: 'reference' },
  ],
};

const PATCHES: Record<number, BlockPatch> = {
  9101: { fields: { translationBasis: AVAILABLE } },
  9102: { fields: { translationBasis: { state: 'none', items: [] } } },
  9111: { fields: { translationBasis: null } },
  9103: { fields: { translationBasis: { state: 'not_applicable', items: [] } } },
  // 표시할 항목이 0개인 available(알 수 없는 kind 만) — 「근거 없음」
  9104: { fields: { translationBasis: { state: 'available', items: [{ kind: 'future_kind' }] } } },
  // 번역 실패 블록(translation_failed 신호) + not_applicable — 같은 안내
  9107: { fields: { translationBasis: { state: 'not_applicable', items: [] } } },
};

const switchOn = (page: Page) => page.addInitScript((key) => window.sessionStorage.setItem(key, 'on'), TRANSLATION_BASIS_MOCK_FLAG_KEY);
const evidence = (page: Page, id: number) => page.getByTestId(`n5-block-row-item-${id}`).getByTestId('n5-block-evidence');

test('원본 — 항목별 표시 · 알 수 없는 kind 건너뜀 · none · null · undefined · not_applicable · 수정 · 저장 뒤에도 유지', async ({ page }) => {
  await switchOn(page);
  await patchN5Blocks(page, PATCHES);
  await reachN5(page);

  const basis = evidence(page, 9101);
  await expect(basis).toHaveAttribute('data-basis-state', 'available');
  // 서버 순서 그대로 · 같은 용어 항목도 합치지 않는다 · 알 수 없는 kind 만 건너뛴다 · 「일부」 표시 없음
  const items = basis.locator('li');
  await expect(items).toHaveCount(5);
  await expect(items.nth(0)).toHaveText('대체 표현 지시즉시 효과 → visible results / noticeable care과장 표현 대안');
  // 조문 null — 괄호 없음 · http(s) 가 아닌 주소 — 링크 없음
  await expect(items.nth(0).getByRole('link')).toHaveCount(0);
  await expect(items.nth(1)).toHaveText('필수 용어선크림 → sunscreen'); // 예문은 보이지 않는다
  await expect(items.nth(2)).toContainText('대체 표현 지시완벽 차단 → broad protection단정 표현 (표시광고법 제3조) [보기]');
  await expect(items.nth(2).getByRole('link', { name: '표시광고법 제3조 근거 보기(새 창)' })).toHaveAttribute('href', 'https://example.com/basis/d-2');
  await expect(items.nth(3)).toHaveText('필수 용어선크림 → sunscreen');
  await expect(items.nth(4)).toHaveText('참고 용어토너 → toner');
  await expect(basis).not.toContainText(/적용|일부|Apply sunscreen/);

  await expect(evidence(page, 9102)).toHaveText('근거 없음');
  await expect(evidence(page, 9111)).toHaveText('—');
  // not_applicable + 검사 신호 없음 — 신호와 관계없이 서버 상태대로 번역 실패 안내
  await expect(evidence(page, 9103)).toHaveAttribute('data-basis-state', 'not_applicable');
  await expect(evidence(page, 9103)).toHaveText(NOT_APPLICABLE_COPY);
  await expect(evidence(page, 9104)).toHaveText('근거 없음');
  await expect(evidence(page, 9106)).toHaveText('—'); // 필드 없음(undefined)
  await expect(evidence(page, 9107)).toHaveAttribute('data-basis-state', 'not_applicable');
  await expect(evidence(page, 9107)).toHaveText(NOT_APPLICABLE_COPY);

  // 사용자 번역문 수정 · 저장 뒤에도 최초 근거는 그대로
  const before = (await basis.textContent()) ?? '';
  await page.getByTestId('n5-block-editor-9101').fill('Edited title keeps basis');
  await expect(basis).toHaveText(before);
  await page.getByTestId('n5-block-save-9101').click();
  await expect(page.getByTestId('n5-block-user-edited-9101')).toBeVisible({ timeout: 15_000 });
  await expect(basis).toHaveText(before);
});

test('원본 — 연결 스위치가 없으면(실서버와 같음) 응답에 필드가 있어도 읽지 않고 「—」', async ({ page }) => {
  await patchN5Blocks(page, PATCHES);
  await reachN5(page);
  await expect(evidence(page, 9101)).toHaveText('—');
  await expect(evidence(page, 9102)).toHaveText('—');
});

test('원본 — 서버 값이 없을 때만 검사 신호로 안내를 정한다 · 실패 뒤 직접 입력해도 not_applicable 안내 유지', async ({ page }) => {
  await switchOn(page);
  await patchN5Blocks(page, {
    9107: { fields: { translationBasis: null } }, // 번역 실패 신호 + 서버 값 null
    // 9108 — 인식 실패(empty_block) + 필드 없음(undefined)
    9112: { fields: { translationBasis: { state: 'none', items: [] } } }, // 금지 표현 신호 + none
    9103: { fields: { translationBasis: { state: 'not_applicable', items: [] } } }, // 신호 없음 + not_applicable
  });
  await reachN5(page);

  await expect(evidence(page, 9107)).toHaveAttribute('data-basis-state', 'failure');
  await expect(evidence(page, 9107)).toHaveText(NOT_APPLICABLE_COPY);
  await expect(evidence(page, 9108)).toHaveText('원문을 읽지 못해 번역 근거가 없습니다.');
  // 서버 값이 있으면 서버 상태대로 — 규제 검사 근거(signals reason · 조문)를 섞지 않는다
  await expect(evidence(page, 9112)).toHaveText('근거 없음');

  // 셀러가 직접 입력해 저장해도 서버 상태(not_applicable)는 그대로 — 안내 유지
  const na = evidence(page, 9103);
  await expect(na).toHaveText(NOT_APPLICABLE_COPY);
  await page.getByTestId('n5-block-editor-9103').fill('$19.90 seller input');
  await page.getByTestId('n5-block-save-9103').click();
  await expect(page.getByTestId('n5-block-user-edited-9103')).toBeVisible({ timeout: 15_000 });
  await expect(na).toHaveAttribute('data-basis-state', 'not_applicable');
  await expect(na).toHaveText(NOT_APPLICABLE_COPY);
});

// ── BE 로컬 시험 응답(12-08 · 가짜 번역 모델 · dev 응답 아님)의 주요 사례 — 값은 시험 응답 그대로, 블록 id 만 Mock 블록에 맞춘다 ──
const RG_777 = {
  kind: 'dictionary_alternative',
  itemKey: 'RG-777',
  sourceText: '가짜완화',
  alternatives: ['the look of calm', 'calming look'],
  reason: '완화 표방 금지',
  basisArticle: '21 CFR 700.3 (시험값)',
  evidenceUrl: 'https://example.test/wl-777',
};
const CREAM_ENFORCED = { kind: 'glossary_term', termKo: '크림', termTarget: 'cream', enforcement: 'enforced' };
const MOISTURE_REFERENCE = { kind: 'glossary_term', termKo: 'Moisture', termTarget: 'moisture', enforcement: 'reference' };
const BE_AVAILABLE_DICT_GLOSSARY = { state: 'available', items: [RG_777, CREAM_ENFORCED] };
const BE_AVAILABLE_REFERENCE = { state: 'available', items: [MOISTURE_REFERENCE] };
const BE_NONE = { state: 'none', items: [] };
const BE_NOT_APPLICABLE = { state: 'not_applicable', items: [] };
const BE_OLD_JOB_DICT_ONLY = { state: 'available', items: [RG_777] };
const WIDTH_OVERFLOW = { code: 'width_overflow', reason: null, basisArticle: null, evidenceUrl: null, taskId: null, retryable: null };
const TRANSLATION_FAILED = { code: 'translation_failed', reason: 'TRANSLATE_PARTIAL', basisArticle: null, evidenceUrl: null, taskId: 34, retryable: true };

const RG_777_TEXT = '대체 표현 지시가짜완화 → the look of calm / calming look완화 표방 금지 (21 CFR 700.3 (시험값)) [보기]';

async function expectDictAndGlossary(basis: ReturnType<typeof evidence>) {
  await expect(basis).toHaveAttribute('data-basis-state', 'available');
  const items = basis.locator('li');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toHaveText(RG_777_TEXT);
  // evidenceUrl 은 사전 원문 주소 그대로 — http(s) 라서 링크
  await expect(items.nth(0).getByRole('link', { name: '21 CFR 700.3 (시험값) 근거 보기(새 창)' })).toHaveAttribute('href', 'https://example.test/wl-777');
  await expect(items.nth(1)).toHaveText('필수 용어크림 → cream');
  await expect(basis).not.toContainText(/적용|일부/);
}

test('원본 — BE 시험 응답: 상태 4종 · 검사 신호와 섞지 않음 · 옛 작업 일부 확인', async ({ page }) => {
  await switchOn(page);
  await patchN5Blocks(page, {
    9101: { fields: { translationBasis: BE_AVAILABLE_DICT_GLOSSARY } }, // available_dictionary_and_glossary
    9102: { fields: { translationBasis: BE_AVAILABLE_REFERENCE }, addSignals: [WIDTH_OVERFLOW] }, // available_glossary_reference
    9104: { fields: { translationBasis: BE_NONE } }, // none_translated_no_items(width_overflow 신호 그대로)
    9107: { fields: { translationBasis: BE_NOT_APPLICABLE } }, // not_applicable_translation_failed
    9109: { fields: { translationBasis: BE_OLD_JOB_DICT_ONLY } }, // 6_old_job — 확인된 규제 지시만
    9110: { fields: { translationBasis: BE_NONE } }, // 6_old_job — 확인된 항목 없음
    9111: { fields: { translationBasis: null } }, // 1_before_translation_null
  });
  await reachN5(page);

  await expectDictAndGlossary(evidence(page, 9101));
  const reference = evidence(page, 9102);
  await expect(reference).toHaveAttribute('data-basis-state', 'available');
  await expect(reference.locator('li')).toHaveCount(1);
  await expect(reference.locator('li')).toHaveText('참고 용어Moisture → moisture');
  await expect(evidence(page, 9104)).toHaveText('근거 없음');
  await expect(evidence(page, 9107)).toHaveText(NOT_APPLICABLE_COPY);
  await expect(evidence(page, 9111)).toHaveText('—');

  // 옛 작업 — 받은 항목만 보이고 「일부」 표시는 없다. 규제 검사 신호(9110 mandatory_term_unapplied)의 사유 · 조문은 근거에 넣지 않는다
  const old = evidence(page, 9109);
  await expect(old.locator('li')).toHaveCount(1);
  await expect(old.locator('li')).toHaveText(RG_777_TEXT);
  await expect(old).not.toContainText('일부');
  await expect(evidence(page, 9110)).toHaveText('근거 없음');
  await expect(evidence(page, 9110)).not.toContainText('화장품법 제10조');
});

test('원본 — BE 시험 응답: 재번역이 채택되면 새 근거 · 보존된 블록은 원래 근거 그대로', async ({ page }) => {
  await switchOn(page);
  const before: Record<number, BlockPatch> = {
    9106: { fields: { translationBasis: BE_NOT_APPLICABLE, trans1: null }, addSignals: [TRANSLATION_FAILED] }, // retried_block.before
    9102: { fields: { translationBasis: BE_AVAILABLE_REFERENCE } }, // preserved_block
  };
  await patchN5Blocks(page, before);
  await reachN5(page);
  await expect(evidence(page, 9106)).toHaveText(NOT_APPLICABLE_COPY);
  const preserved = (await evidence(page, 9102).textContent()) ?? '';
  expect(preserved).toBe('참고 용어Moisture → moisture');

  // retried_block.after — 다시 받은 /blocks 에서 새 번역의 근거로 바뀐다(새로고침은 Mock 작업을 처음부터 다시 돌리므로 focus 재조회로 받는다)
  await setBlockPatches(page, { ...before, 9106: { fields: { translationBasis: BE_AVAILABLE_DICT_GLOSSARY } } });
  // focus 재조회는 staleTime(60초)이 지나야 부른다 — 61초를 기다리는 대신(n5-rerender-display-hold.spec.ts) 페이지 시계만 앞당긴다.
  // TanStack Query focusManager 는 window 의 visibilitychange 를 듣는다
  await page.evaluate(() => {
    const realNow = Date.now.bind(Date);
    Date.now = () => realNow() + 61_000;
    window.dispatchEvent(new Event('visibilitychange'));
  });
  await expectDictAndGlossary(evidence(page, 9106));
  await expect(evidence(page, 9102)).toHaveText(preserved);
});

const TINY_PNG =Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

async function openAplusLiveN5(page: Page) {
  await page.addInitScript(() => window.sessionStorage.setItem('pixlate:test:aplus-live', 'enabled'));
  await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
  await page.getByPlaceholder('상품 이름을 입력해주세요').fill('A+ 번역근거');
  await page.getByRole('combobox').nth(0).selectOption('US');
  await page.getByRole('combobox').nth(1).selectOption('en');
  await pickRegulatoryClass(page, '화장품');
  await page.getByRole('button', { name: '선택하기' }).click();
  const modal = page.getByRole('dialog', { name: '카테고리 선택' });
  await modal.getByRole('button', { name: '선케어', exact: true }).click();
  await modal.getByRole('button', { name: '선크림', exact: true }).click();
  await modal.getByRole('button', { name: '확인' }).click();
  await page.getByRole('checkbox', { name: /외부 AI 서비스로 전송됨을 확인했습니다/ }).check();
  await page.locator('#image-upload').setInputFiles({ name: 'aplus.png', mimeType: 'image/png', buffer: TINY_PNG });
  await expect(page.locator('img[alt="aplus.png"]')).toBeVisible();
  await page.getByTestId('n1-size-tabs').getByRole('tab', { name: '사이즈 변경' }).click();
  await submitN1WithoutSalesSite(page);
  await expect(page.getByRole('button', { name: '이대로 진행' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: '이대로 진행' }).click();
  await expect(page.getByTestId('aplus-live-review')).toBeVisible({ timeout: 30_000 });
}

test('A+ — 원문 카드는 출처 TextBlock 의 최초 번역근거를 원본과 같은 표시로 보인다', async ({ page }) => {
  test.setTimeout(120_000);
  await switchOn(page);
  await patchN5Blocks(page, { 9101: { fields: { translationBasis: AVAILABLE } } });
  await openAplusLiveN5(page);
  const key = 'aplus:m7101/t7201';
  await page.getByTestId(`aplus-review-source-toggle-${key}-0`).click();
  const basis = page.getByTestId(`aplus-review-evidence-${key}-0`);
  await expect(basis).toHaveAttribute('data-basis-state', 'available');
  await expect(basis.locator('li')).toHaveCount(5);
  await expect(basis.locator('li').nth(0)).toContainText('대체 표현 지시즉시 효과');
  await expect(basis.locator('li').nth(4)).toHaveText('참고 용어토너 → toner');
  await expect(basis).not.toContainText('Apply sunscreen');
});

test('A+ — 원문 카드: BE 시험 응답 근거 · not_applicable + 신호 없음은 번역 실패 안내', async ({ page }) => {
  test.setTimeout(120_000);
  await switchOn(page);
  await patchN5Blocks(page, {
    9101: { fields: { translationBasis: BE_AVAILABLE_DICT_GLOSSARY } }, // 4_aplus_source_blocks — 출처 블록 값 그대로
    9102: { fields: { translationBasis: BE_NOT_APPLICABLE } }, // 신호 없음 + not_applicable
  });
  await openAplusLiveN5(page);

  const head = 'aplus:m7101/t7201';
  await page.getByTestId(`aplus-review-source-toggle-${head}-0`).click();
  const basis = page.getByTestId(`aplus-review-evidence-${head}-0`);
  await expect(basis.locator('li')).toHaveCount(2);
  await expect(basis.locator('li').nth(0)).toHaveText(RG_777_TEXT);
  await expect(basis.locator('li').nth(1)).toHaveText('필수 용어크림 → cream');

  const body = 'aplus:m7102/t7212';
  await page.getByTestId(`aplus-review-source-toggle-${body}-0`).click();
  const na = page.getByTestId(`aplus-review-evidence-${body}-0`);
  await expect(na).toHaveAttribute('data-basis-state', 'not_applicable');
  await expect(na).toHaveText(NOT_APPLICABLE_COPY);
});

test('A+ — 원문 카드: 서버 근거 값이 없으면 원본 규격 N5 와 같이 실패 신호로 안내(번역 실패 · 인식 실패)', async ({ page }) => {
  test.setTimeout(120_000);
  await switchOn(page);
  await patchN5Blocks(page, {
    9101: { addSignals: [TRANSLATION_FAILED] }, // 번역 실패 + 필드 없음
    9102: { fields: { sourceKo: '' }, addSignals: [{ code: 'empty_block', reason: '원문이 비어 있습니다' }] }, // 인식 실패 + 필드 없음
  });
  await openAplusLiveN5(page);

  const head = 'aplus:m7101/t7201';
  await page.getByTestId(`aplus-review-source-toggle-${head}-0`).click();
  const translate = page.getByTestId(`aplus-review-evidence-${head}-0`);
  await expect(translate).toHaveAttribute('data-basis-state', 'failure');
  await expect(translate).toHaveText(NOT_APPLICABLE_COPY);

  const body = 'aplus:m7102/t7212';
  await page.getByTestId(`aplus-review-source-toggle-${body}-0`).click();
  const recognition = page.getByTestId(`aplus-review-evidence-${body}-0`);
  await expect(recognition).toHaveAttribute('data-basis-state', 'failure');
  await expect(recognition).toHaveText('원문을 읽지 못해 번역 근거가 없습니다.');
});
