import { type Page, expect, test } from '@playwright/test';

import { TRANSLATION_BASIS_MOCK_FLAG_KEY } from '@/lib/n5/translation-basis';
import { MOCK_BRAND_ID } from '@/lib/mock-api/fixtures';
import { pickRegulatoryClass } from './helpers/n1-regulatory-class';
import { submitN1WithoutSalesSite } from './helpers/n1-sales-site-confirm';
import { type BlockPatch, patchN5Blocks } from './helpers/patch-n5-blocks';
import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 최초 번역근거(translationBasis — BE 계약안 12-08 · 최종 OpenAPI 대기). Chromium · Mock + 응답 패치.
// 실제 API 연결은 꺼져 있다(TRANSLATION_BASIS_SERVER_RELEASED=false) — Mock 스위치로만 읽는다. Mock 데이터에는 필드가 없고 응답 패치로 넣는다.
// ─────────────────────────────────────────────────────────────────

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
  // 번역 실패 블록 — not_applicable 이어도 기존 번역 실패 안내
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
  // not_applicable 인데 실패 블록이 아님 — 실패라고 단정하지 않고 「근거 없음」
  await expect(evidence(page, 9103)).toHaveText('근거 없음');
  await expect(evidence(page, 9104)).toHaveText('근거 없음');
  await expect(evidence(page, 9106)).toHaveText('—'); // 필드 없음(undefined)
  await expect(evidence(page, 9107)).toHaveText('번역문이 생성되지 않아 번역 근거가 없습니다.');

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

const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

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
