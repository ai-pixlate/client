import { type Page, expect, test } from '@playwright/test';

import { MOCK_BRAND_ID, MOCK_JOB_ID } from '@/lib/mock-api/fixtures';
import { mockMasterCategories } from '@/lib/mock-api/category-fixtures';
import { pickRegulatoryClass, regulatoryClassTrigger } from './helpers/n1-regulatory-class';
import { submitN1WithoutSalesSite } from './helpers/n1-sales-site-confirm';

// ─────────────────────────────────────────────────────────────────
// N1 — PRD v3.5.10 · Figma 525:3023 정합
// 카테고리 트리 창(GET /master/categories · leaf만 [확인] · categoryId 숫자 전송 · 검색 12월), OTC 종류(OTC 의약품·복합만 · 단일 선택 ·
// 국가 변경 시 다시 고름 · 저장 계약 없음), 책임 동의(F-ACC-04), 인증 마크 업로드 없음(F-SRC-08 이후),
// mock 모드의 로그인 미호출을 확인한다.
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 1920, height: 1080 } });

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

const CONSENT = /외부 AI 서비스로 전송됨을 확인했습니다/;

interface ApiCall {
  method: string;
  path: string;
  body: string | null;
}

/** 앱의 API 호출(프록시 식별 헤더가 붙은 요청)과 /auth/ 호출을 window.fetch에서 기록한다 */
async function recordApiCalls(page: Page): Promise<ApiCall[]> {
  const calls: ApiCall[] = [];
  await page.exposeFunction('__n1PrdRecord', (call: ApiCall) => {
    calls.push(call);
  });
  await page.addInitScript(() => {
    const record = (window as unknown as { __n1PrdRecord: (call: unknown) => Promise<void> }).__n1PrdRecord;
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(url, location.href).pathname;
      if (new Headers(init?.headers).has('x-pixlate-api-proxy') || path.includes('/auth/')) {
        await record({
          method: (init?.method ?? 'GET').toUpperCase(),
          path,
          body: typeof init?.body === 'string' ? init.body : null,
        });
      }
      return originalFetch(input, init);
    };
  });
  return calls;
}

const categoryModal = (page: Page) => page.getByRole('dialog', { name: '카테고리 선택' });
const nextButton = (page: Page) => page.getByRole('button', { name: '다음', exact: true });
const categoryIdOf = (path: string) => mockMasterCategories.find((c) => c.path === path)!.id;

async function pickCategory(page: Page, labels: string[]) {
  await page.getByRole('button', { name: '선택하기' }).click();
  for (const label of labels) await categoryModal(page).getByRole('button', { name: label, exact: true }).click();
  await categoryModal(page).getByRole('button', { name: '확인' }).click();
}

/** 카테고리·동의·OTC를 뺀 나머지 필수값 */
async function fillBase(page: Page, regulatoryClass = '화장품') {
  await page.getByPlaceholder('상품 이름을 입력해주세요').fill('N1 정합 상품');
  await page.getByRole('combobox').nth(0).selectOption('US');
  await page.getByRole('combobox').nth(1).selectOption('en');
  await pickRegulatoryClass(page, regulatoryClass);
  await page.locator('#image-upload').setInputFiles({ name: 'n1.png', mimeType: 'image/png', buffer: TINY_PNG });
  await expect(page.locator('img[alt="n1.png"]')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
});

test.describe('카테고리 — 엑셀 3단 트리 창 + [확인]', () => {
  const MAJORS = ['스킨케어', '마스크팩', '클렌징', '선케어', '메이크업', '뷰티소품', '더모코스메틱', '네일', '헤어케어', '바디케어', '향수/디퓨저'];

  test('「선택하기」는 3단 전체 트리 창을 열고 대분류 11종이 보인다', async ({ page }) => {
    await page.getByRole('button', { name: '선택하기' }).click();
    const modal = categoryModal(page);
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('textbox')).toHaveCount(0);
    // 대분류 · 중분류 · 소분류 3단(세분류 없음)
    for (const heading of ['대분류', '중분류', '소분류']) await expect(modal.getByText(heading, { exact: true })).toBeVisible();
    await expect(modal.getByText('세분류', { exact: true })).toHaveCount(0);
    // 대분류 열은 엑셀 B열 11종 그대로(예전 임시 샘플 없음)
    const majorColumn = modal.getByText('대분류', { exact: true }).locator('xpath=../..');
    await expect(majorColumn.getByRole('button')).toHaveText(MAJORS);
    await expect(modal.getByRole('button', { name: '화장품/향수' })).toHaveCount(0);
    await modal.getByRole('button', { name: '닫기' }).click();
    await expect(modal).toHaveCount(0);

    await page.getByRole('button', { name: '선택하기' }).click();
    await expect(modal).toBeVisible();
    await expect(majorColumn.getByRole('button')).toHaveCount(11);
  });

  test('소분류가 있으면 소분류까지 골라야 [확인]이 열리고, [확인] 전에는 값이 그대로다', async ({ page }) => {
    const field = page.getByRole('searchbox', { name: '카테고리 검색' });
    await page.getByRole('button', { name: '선택하기' }).click();
    const modal = categoryModal(page);
    const confirm = modal.getByRole('button', { name: '확인' });
    await expect(confirm).toBeDisabled();

    await modal.getByRole('button', { name: '스킨케어', exact: true }).click();
    await expect(confirm).toBeDisabled();
    await modal.getByText('중분류', { exact: true }).locator('xpath=../..').getByRole('button', { name: '크림', exact: true }).click();
    // 소분류(크림 · 아이크림)가 있는 중분류만으로는 [확인]이 눌리지 않는다(F-SRC-04 ②)
    await expect(confirm).toBeDisabled();
    await modal.getByRole('button', { name: '아이크림', exact: true }).click();
    // 선택 중 경로는 orange 강조
    // 엑셀에 「크림 > 크림」처럼 같은 이름이 단마다 있어 열 단위로 찾는다
    for (const [heading, label] of [['대분류', '스킨케어'], ['중분류', '크림'], ['소분류', '아이크림']]) {
      const column = modal.getByText(heading, { exact: true }).locator('xpath=../..');
      const item = column.getByRole('button', { name: label, exact: true });
      await expect(item).toHaveAttribute('aria-pressed', 'true');
      await expect(item).toHaveCSS('color', 'rgb(255, 106, 56)');
    }
    await expect(confirm).toBeEnabled();
    // 항목 클릭만으로 닫히지 않고 N1 값도 그대로다
    await expect(modal).toBeVisible();
    await expect(field).toHaveValue('');

    await confirm.click();
    await expect(modal).toHaveCount(0);
    await expect(field).toHaveValue('스킨케어 > 크림 > 아이크림');

    // 다시 열면 확정한 경로가 펼쳐져 있다
    await page.getByRole('button', { name: '선택하기' }).click();
    await expect(modal.getByRole('button', { name: '아이크림', exact: true })).toHaveAttribute('aria-pressed', 'true');
  });

  test('소분류가 없는 중분류는 그 자체로 [확인]할 수 있다', async ({ page }) => {
    await page.getByRole('button', { name: '선택하기' }).click();
    const modal = categoryModal(page);
    await modal.getByRole('button', { name: '선케어', exact: true }).click();
    await modal.getByRole('button', { name: '선크림', exact: true }).click();
    // 소분류 열이 비어 있다
    await expect(modal.getByText('소분류', { exact: true }).locator('xpath=../..').getByRole('button')).toHaveCount(0);
    await expect(modal.getByRole('button', { name: '확인' })).toBeEnabled();
    await modal.getByRole('button', { name: '확인' }).click();
    await expect(page.getByRole('searchbox', { name: '카테고리 검색' })).toHaveValue('선케어 > 선크림');
  });

  test('X·바깥 클릭·Esc는 선택 전 값을 유지한다', async ({ page }) => {
    const field = page.getByRole('searchbox', { name: '카테고리 검색' });
    await pickCategory(page, ['선케어', '선크림']);
    await expect(field).toHaveValue('선케어 > 선크림');

    for (const close of ['cancel', 'outside', 'escape'] as const) {
      await page.getByRole('button', { name: '선택하기' }).click();
      await categoryModal(page).getByRole('button', { name: '스킨케어', exact: true }).click();
      await categoryModal(page).getByRole('button', { name: '스킨/토너', exact: true }).click();
      await expect(categoryModal(page).getByRole('button', { name: '확인' })).toBeEnabled();
      if (close === 'cancel') await categoryModal(page).getByRole('button', { name: '닫기' }).click();
      if (close === 'outside') await page.mouse.click(10, 10);
      if (close === 'escape') await page.keyboard.press('Escape');
      await expect(categoryModal(page)).toHaveCount(0);
      await expect(field).toHaveValue('선케어 > 선크림');
    }
  });
});

test.describe('카테고리 — GET /master/categories 실제 id', () => {
  test('트리는 GET /master/categories에서 오고, leaf 소분류를 확정하면 PATCH categoryId에 숫자 id가 간다', async ({ page }) => {
    const calls = await recordApiCalls(page);
    await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
    await fillBase(page);
    await pickCategory(page, ['스킨케어', '크림', '아이크림']);
    const field = page.getByRole('searchbox', { name: '카테고리 검색' });
    // 화면에는 이름 경로만 — id 숫자를 노출하지 않는다
    await expect(field).toHaveValue('스킨케어 > 크림 > 아이크림');
    await expect(field).not.toHaveValue(String(categoryIdOf('스킨케어 > 크림 > 아이크림')));
    await page.getByRole('checkbox', { name: CONSENT }).check();
    await submitN1WithoutSalesSite(page, nextButton(page));
    await expect(page).toHaveURL(new RegExp(`/jobs/${MOCK_JOB_ID}$`));

    expect(calls.some((c) => c.method === 'GET' && c.path === '/master/categories')).toBe(true);
    const patch = JSON.parse(calls.find((c) => c.method === 'PATCH' && c.path === `/jobs/${MOCK_JOB_ID}`)!.body!);
    expect(patch.categoryId).toBe(categoryIdOf('스킨케어 > 크림 > 아이크림'));
    expect(typeof patch.categoryId).toBe('number');
  });

  test('하위가 있는 대분류·중분류는 [확인]할 수 없고, 하위 없는 중분류는 확정된다', async ({ page }) => {
    await page.getByRole('button', { name: '선택하기' }).click();
    const modal = categoryModal(page);
    const confirm = modal.getByRole('button', { name: '확인' });
    await modal.getByRole('button', { name: '선케어', exact: true }).click();
    await expect(confirm).toBeDisabled();
    await modal.getByRole('button', { name: '선쿠션', exact: true }).click();
    await expect(confirm).toBeDisabled();
    await modal.getByRole('button', { name: '선크림', exact: true }).click();
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(page.getByRole('searchbox', { name: '카테고리 검색' })).toHaveValue('선케어 > 선크림');
  });

  test('목록을 불러오지 못하면 창에 실패 문구와 [다시 시도]가 보이고, 다시 시도하면 트리가 열린다', async ({ page }) => {
    // QueryClient 기본 retry(1회)까지 실패시키고, [다시 시도] 직전에 허용한다
    await page.addInitScript(() => {
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const allow = (window as unknown as { __allowCategories?: boolean }).__allowCategories;
        if (!allow && new URL(url, location.href).pathname === '/master/categories') {
          return new Response(
            JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'fail', retryable: true, traceId: 't' } }),
            { status: 500, headers: { 'content-type': 'application/json' } },
          );
        }
        return originalFetch(input, init);
      };
    });
    await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
    await page.getByRole('button', { name: '선택하기' }).click();
    const modal = categoryModal(page);
    await expect(modal.getByRole('alert')).toHaveText('카테고리를 불러오지 못했습니다.', { timeout: 15_000 });
    await expect(modal.getByRole('button', { name: '확인' })).toBeDisabled();
    await page.evaluate(() => {
      (window as unknown as { __allowCategories?: boolean }).__allowCategories = true;
    });
    await modal.getByRole('button', { name: '다시 시도' }).click();
    await expect(modal.getByRole('button', { name: '스킨케어', exact: true })).toBeVisible();
  });

  test('창을 고르지 않고 닫으면 「카테고리를 선택해 주세요.」가 보이고, 고르면 사라진다', async ({ page }) => {
    const field = page.getByRole('searchbox', { name: '카테고리 검색' });
    await expect(page.getByText('카테고리를 선택해 주세요.')).toHaveCount(0);
    await page.getByRole('button', { name: '선택하기' }).click();
    await categoryModal(page).getByRole('button', { name: '닫기' }).click();
    await expect(page.getByText('카테고리를 선택해 주세요.')).toBeVisible();
    await expect(field).toHaveAccessibleDescription('카테고리를 선택해 주세요.');
    await pickCategory(page, ['선케어', '선크림']);
    await expect(page.getByText('카테고리를 선택해 주세요.')).toHaveCount(0);
  });
});

test.describe('N1 입력 전수 interaction', () => {
  test('상품명은 입력·수정·삭제되고, 비우고 벗어나면 오류 문구가 보인다(공백만도 빈 값)', async ({ page }) => {
    const name = page.getByPlaceholder('상품 이름을 입력해주세요');
    await expect(page.getByText('상품명을 입력해 주세요.')).toHaveCount(0);
    await name.fill('첫 이름');
    await name.fill('고친 이름');
    await expect(name).toHaveValue('고친 이름');
    await name.fill('');
    await name.blur();
    await expect(page.getByText('상품명을 입력해 주세요.')).toBeVisible();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await name.fill('   ');
    await expect(page.getByText('상품명을 입력해 주세요.')).toBeVisible();
    await name.fill('상품');
    await expect(page.getByText('상품명을 입력해 주세요.')).toHaveCount(0);
  });

  test('상품코드·핵심 키워드가 비어도 [다음]이 열리고, 상품명이 공백뿐이면 닫힌다', async ({ page }) => {
    await fillBase(page);
    await pickCategory(page, ['선케어', '선크림']);
    await page.getByRole('checkbox', { name: CONSENT }).check();
    await expect(page.getByPlaceholder('상품 코드를 입력해주세요')).toHaveValue('');
    await expect(nextButton(page)).toBeEnabled();
    await page.getByPlaceholder('상품 코드를 입력해주세요').fill('SKU-1');
    await expect(page.getByPlaceholder('상품 코드를 입력해주세요')).toHaveValue('SKU-1');
    await page.getByPlaceholder('상품 이름을 입력해주세요').fill('   ');
    await expect(nextButton(page)).toBeDisabled();
  });

  test('핵심 키워드는 Enter·[추가]로 태그가 되고, 중복은 무시되며 ×로 지운다', async ({ page }) => {
    const input = page.getByPlaceholder('키워드를 입력해주세요.');
    await input.fill('보습');
    await input.press('Enter');
    await input.fill('저자극');
    await page.getByRole('button', { name: '추가', exact: true }).click();
    await input.fill('보습');
    await input.press('Enter');
    await expect(page.getByRole('button', { name: /^(보습|저자극) 삭제$/ })).toHaveCount(2);
    await page.getByRole('button', { name: '보습 삭제' }).click();
    await expect(page.getByRole('button', { name: '보습 삭제' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '저자극 삭제' })).toBeVisible();
  });

  test('국가를 고르면 기본 언어가 바로 선택되고, 언어는 다시 바꿀 수 있다', async ({ page }) => {
    const country = page.getByRole('combobox').nth(0);
    const language = page.getByRole('combobox').nth(1);
    await country.selectOption('US');
    await expect(country).toHaveValue('US');
    await expect(language).toHaveValue('en');
    // 별도 추천 언어 버튼은 없다
    await expect(page.getByRole('button', { name: '영어', exact: true })).toHaveCount(0);
    await language.selectOption('ja');
    await expect(language).toHaveValue('ja');
    // 국가를 바꾸면 새 국가의 기본 언어로 다시 맞추고, 비우면 언어도 비운다
    await country.selectOption('FR');
    await expect(language).toHaveValue('fr');
    await country.selectOption('');
    await expect(language).toHaveValue('');
  });

  test('필수값을 하나씩 채우는 동안 [다음]은 닫혀 있다가 모두 채우면 열린다', async ({ page }) => {
    await expect(nextButton(page)).toBeDisabled();
    await page.getByPlaceholder('상품 이름을 입력해주세요').fill('상품');
    await expect(nextButton(page)).toBeDisabled();
    await page.getByRole('combobox').nth(0).selectOption('US');
    await page.getByRole('combobox').nth(1).selectOption('en');
    await expect(nextButton(page)).toBeDisabled();
    await pickRegulatoryClass(page, '잘 모름');
    await expect(nextButton(page)).toBeDisabled();
    await pickCategory(page, ['선케어', '선크림']);
    await expect(nextButton(page)).toBeDisabled();
    await page.getByRole('checkbox', { name: CONSENT }).check();
    await expect(nextButton(page)).toBeDisabled(); // 이미지 없음
    await page.locator('#image-upload').setInputFiles({ name: 'n1.png', mimeType: 'image/png', buffer: TINY_PNG });
    await expect(nextButton(page)).toBeEnabled();
  });
});

test.describe('규제 분류 · OTC 종류', () => {
  const otcGroup = (page: Page) => page.getByRole('radiogroup', { name: 'OTC 종류' });

  test('화장품·잘 모름은 OTC 종류가 없고, OTC 의약품·복합은 4종이 보인다', async ({ page }) => {
    await page.getByRole('combobox').nth(0).selectOption('US');
    for (const label of ['화장품', '잘 모름']) {
      await pickRegulatoryClass(page, label);
      await expect(otcGroup(page)).toHaveCount(0);
    }
    for (const label of ['OTC 의약품', '화장품+OTC 복합']) {
      await pickRegulatoryClass(page, label);
      await expect(otcGroup(page).getByRole('radio')).toHaveText([
        '선크림 (Sunscreen)',
        '여드름 (Acne)',
        '비듬 · 지루성 피부염 · 건선 (Dandruff · Seborrheic Dermatitis · Psoriasis)',
        '피부보호제 (Skin Protectant)',
      ]);
    }
    // 복합만 한계 고지(Figma 1170:7877), OTC 의약품에는 없다
    const helper = page.getByTestId('n1-regulatory-helper');
    await expect(helper).toHaveText('선택한 OTC 종류의 기준과 화장품 규칙을 함께 적용해 검사합니다.성분·함량·시험 요건의 실제 충족 여부는 확인하지 않습니다.');
    await pickRegulatoryClass(page, 'OTC 의약품');
    await expect(helper).toHaveCount(0);
  });

  test('미국 외 국가는 OTC 의약품·복합이어도 OTC 종류를 보이지 않는다(규제 분류 선택은 그대로)', async ({ page }) => {
    await page.getByRole('combobox').nth(0).selectOption('JP');
    for (const label of ['OTC 의약품', '화장품+OTC 복합']) {
      await pickRegulatoryClass(page, label);
      await expect(regulatoryClassTrigger(page)).toContainText(label);
      await expect(otcGroup(page)).toHaveCount(0);
    }
  });

  test('태그는 하나만 선택되고, 국가를 바꾸면 규제 분류와 OTC 종류를 다시 고른다', async ({ page }) => {
    await page.getByRole('combobox').nth(0).selectOption('US');
    await pickRegulatoryClass(page, 'OTC 의약품');
    const sunscreen = otcGroup(page).getByRole('radio', { name: '선크림 (Sunscreen)' });
    const acne = otcGroup(page).getByRole('radio', { name: '여드름 (Acne)' });
    await sunscreen.click();
    await expect(sunscreen).toHaveAttribute('aria-checked', 'true');
    await acne.click();
    await expect(acne).toHaveAttribute('aria-checked', 'true');
    await expect(sunscreen).toHaveAttribute('aria-checked', 'false');
    await expect(otcGroup(page).locator('[aria-checked="true"]')).toHaveCount(1);
    // 선택 상태는 orange accent
    await expect(acne).toHaveCSS('border-color', 'rgb(255, 106, 56)');

    await page.getByRole('combobox').nth(0).selectOption('JP');
    await expect(regulatoryClassTrigger(page)).toHaveText('선택');
    await page.getByRole('combobox').nth(0).selectOption('US');
    await pickRegulatoryClass(page, 'OTC 의약품');
    await expect(otcGroup(page).locator('[aria-checked="true"]')).toHaveCount(0);
  });

  test('OTC 의약품은 OTC 종류를 골라야 [다음]이 열리고, 요청에는 OTC 종류 필드를 넣지 않는다', async ({ page }) => {
    const calls = await recordApiCalls(page);
    await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
    await fillBase(page, 'OTC 의약품');
    await pickCategory(page, ['선케어', '선크림']);
    await page.getByRole('checkbox', { name: CONSENT }).check();
    await expect(nextButton(page)).toBeDisabled();

    await otcGroup(page).getByRole('radio', { name: '선크림 (Sunscreen)' }).click();
    await expect(nextButton(page)).toBeEnabled();
    await submitN1WithoutSalesSite(page, nextButton(page));
    await expect(page).toHaveURL(new RegExp(`/jobs/${MOCK_JOB_ID}$`));

    const patch = calls.find((c) => c.method === 'PATCH' && c.path === `/jobs/${MOCK_JOB_ID}`);
    expect(patch).toBeTruthy();
    expect(JSON.parse(patch!.body!)).toEqual({
      productName: 'N1 정합 상품',
      productCode: null,
      targetCountry: 'US',
      targetLanguage: 'en',
      regulatoryClass: 'otc',
      specType: 'original',
      imageType: 'multi_section',
      categoryId: categoryIdOf('선케어 > 선크림'),
      keywords: [],
    });
    expect(patch!.body).not.toMatch(/otc_?type|monograph|M020/i);
    // mock 모드에서는 로그인하지 않는다
    expect(calls.filter((c) => c.path.includes('/auth/'))).toEqual([]);
  });

  // [다음]은 막힌 이유를 툴팁으로 보이려고 aria-disabled 다(클릭은 된다) — 실제 차단은 handleSubmit 이 한다. 그래서 눌러서 요청이 없는지 본다
  const jobRequests = (calls: ApiCall[]) => calls.filter((c) => (c.method === 'POST' || c.method === 'PATCH') && c.path.startsWith('/jobs'));

  test('복합 + OTC 종류 미선택 → [다음] 차단 · 눌러도 작업 요청 없음', async ({ page }) => {
    const calls = await recordApiCalls(page);
    await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
    await fillBase(page, '화장품+OTC 복합');
    await pickCategory(page, ['선케어', '선크림']);
    await page.getByRole('checkbox', { name: CONSENT }).check();
    await expect(otcGroup(page).locator('[aria-checked="true"]')).toHaveCount(0);
    await expect(nextButton(page)).toBeDisabled();
    await expect(page.locator('#n1-next-tooltip')).toContainText('OTC 종류');
    // aria-disabled 는 Playwright 가 비활성으로 보고 기다린다 — 사용자 클릭처럼 이벤트를 그대로 보낸다
    await nextButton(page).click({ force: true });
    await page.waitForTimeout(300);
    expect(jobRequests(calls)).toEqual([]);
    expect(new URL(page.url()).pathname).toBe('/jobs/new');
  });

  test('OTC → 선크림 → 화장품 → 다시 OTC: 이전 종류가 복원되지 않고 다시 고를 때까지 차단', async ({ page }) => {
    const calls = await recordApiCalls(page);
    await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
    await fillBase(page, 'OTC 의약품');
    await pickCategory(page, ['선케어', '선크림']);
    await page.getByRole('checkbox', { name: CONSENT }).check();
    await otcGroup(page).getByRole('radio', { name: '선크림 (Sunscreen)' }).click();
    await expect(nextButton(page)).toBeEnabled();

    await pickRegulatoryClass(page, '화장품');
    await expect(otcGroup(page)).toHaveCount(0);
    await pickRegulatoryClass(page, 'OTC 의약품');
    await expect(otcGroup(page).getByRole('radio', { name: '선크림 (Sunscreen)' })).toHaveAttribute('aria-checked', 'false');
    await expect(otcGroup(page).locator('[aria-checked="true"]')).toHaveCount(0);
    await expect(nextButton(page)).toBeDisabled();
    // aria-disabled 는 Playwright 가 비활성으로 보고 기다린다 — 사용자 클릭처럼 이벤트를 그대로 보낸다
    await nextButton(page).click({ force: true });
    await page.waitForTimeout(300);
    expect(jobRequests(calls)).toEqual([]);
  });

  test('복합 → OTC 종류 선택 → 잘 모름: OTC 종류 UI가 사라지고 제출 본문에 OTC 종류 값이 없다', async ({ page }) => {
    const calls = await recordApiCalls(page);
    await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);
    await fillBase(page, '화장품+OTC 복합');
    await otcGroup(page).getByRole('radio', { name: '여드름 (Acne)' }).click();
    await pickRegulatoryClass(page, '잘 모름');
    await expect(otcGroup(page)).toHaveCount(0);
    await pickCategory(page, ['선케어', '선크림']);
    await page.getByRole('checkbox', { name: CONSENT }).check();
    await expect(nextButton(page)).toBeEnabled();
    await submitN1WithoutSalesSite(page, nextButton(page));
    await expect(page).toHaveURL(new RegExp(`/jobs/${MOCK_JOB_ID}$`));

    const patch = calls.find((c) => c.method === 'PATCH' && c.path === `/jobs/${MOCK_JOB_ID}`);
    expect(patch).toBeTruthy();
    const body = JSON.parse(patch!.body!);
    expect(body.regulatoryClass).toBe('unknown');
    expect(Object.keys(body).sort()).toEqual(
      ['categoryId', 'imageType', 'keywords', 'productCode', 'productName', 'regulatoryClass', 'specType', 'targetCountry', 'targetLanguage'],
    );
    expect(patch!.body).not.toMatch(/otc_?type|monograph|M0\d\d/i);
  });

  test('OTC ↔ 복합 사이에서는 고른 OTC 종류를 유지한다', async ({ page }) => {
    await page.getByRole('combobox').nth(0).selectOption('US');
    await pickRegulatoryClass(page, 'OTC 의약품');
    const acne = otcGroup(page).getByRole('radio', { name: '여드름 (Acne)' });
    await acne.click();
    await pickRegulatoryClass(page, '화장품+OTC 복합');
    await expect(acne).toHaveAttribute('aria-checked', 'true');
    await pickRegulatoryClass(page, 'OTC 의약품');
    await expect(acne).toHaveAttribute('aria-checked', 'true');
    await expect(otcGroup(page).locator('[aria-checked="true"]')).toHaveCount(1);
  });
});

test.describe('책임 동의 (F-ACC-04)', () => {
  test('PRD 문구 그대로 보이고, 체크해야 [다음]이 열린다', async ({ page }) => {
    const checkbox = page.getByRole('checkbox', { name: CONSENT });
    await expect(checkbox).toBeVisible();
    await expect(checkbox).not.toBeChecked();
    await expect(checkbox).toHaveAttribute('aria-required', 'true');
    await expect(page.getByTestId('n1-consent-required-mark')).toHaveAttribute('aria-hidden', 'true');
    await expect(page.getByTestId('n1-consent')).toHaveText(
      '*(필수) 결과물에 쓰는 인증·시험 결과, 광고 문구, 인증 로고의 사용 권한과 그 책임이 사용자에게 있으며,' +
        '규제·현지 검사 결과는 참고용 권고이며, 올린 이미지와 문구가 외부 AI 서비스로 전송됨을 확인했습니다.',
    );
    // 업로드 영역에는 같은 책임 문장을 따로 두지 않는다
    await expect(page.getByText('문제 발생 시 플랫폼이 책임지지 않습니다', { exact: false })).toHaveCount(0);
    await expect(page.getByText('최대 1GB · 여러 파일을 한 번에 업로드할 수 있습니다.')).toBeVisible();

    await fillBase(page);
    await pickCategory(page, ['선케어', '선크림']);
    await expect(nextButton(page)).toBeDisabled();
    await checkbox.check();
    await expect(nextButton(page)).toBeEnabled();
    await checkbox.uncheck();
    await expect(nextButton(page)).toBeDisabled();
  });

  test('카테고리를 고르지 않으면 [다음]이 닫혀 있다(F-SRC-04 ①)', async ({ page }) => {
    await fillBase(page);
    await page.getByRole('checkbox', { name: CONSENT }).check();
    await expect(nextButton(page)).toBeDisabled();
    await pickCategory(page, ['선케어', '선크림']);
    await expect(nextButton(page)).toBeEnabled();
  });
});

// 인증 마크 업로드(PRD v3.6.4 F-SRC-08)는 「이후」 기능 — 이번 릴리스 N1 에는 버튼·툴팁·업로드 진입이 없다(2026-11-30 로컬 검수 결정).
test('인증 마크 업로드 — 이번 릴리스에는 버튼·툴팁·업로드 진입이 없고, [다음]만 오른쪽에 남는다', async ({ page }) => {
  await expect(page.getByTestId('n1-certification-upload')).toHaveCount(0);
  await expect(page.getByText('인증 마크 업로드')).toHaveCount(0);
  await expect(page.getByText('사이즈 변경을 고르면 인증 마크를 올릴 수 있어요.')).toHaveCount(0);
  await expect(page.locator('#n1-certification-tooltip')).toHaveCount(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(1); // 원본 업로드 input 하나뿐
  // 빈 자리 없이 [다음]이 버튼 줄의 유일한 버튼이고 오른쪽 끝에 붙는다
  const row = nextButton(page).locator('xpath=ancestor::div[contains(@class,"justify-end")][1]');
  await expect(row.getByRole('button')).toHaveCount(1);
  const rowBox = (await row.boundingBox())!;
  const nextBox = (await nextButton(page).boundingBox())!;
  expect(Math.round(rowBox.x + rowBox.width)).toBe(Math.round(nextBox.x + nextBox.width));
});

test('1920×1080에서 동의 체크·다음이 한 화면에 보인다', async ({ page }) => {
  await page.getByRole('combobox').nth(0).selectOption('US');
  await pickRegulatoryClass(page, '화장품+OTC 복합');
  for (const locator of [
    page.getByTestId('n1-consent'),
    nextButton(page),
    page.getByTestId('n1-category-field'),
  ]) {
    await expect(locator).toBeInViewport({ ratio: 1 });
  }
  const consent = (await page.getByTestId('n1-consent').boundingBox())!;
  const next = (await nextButton(page).boundingBox())!;
  test.info().annotations.push({
    type: 'measure',
    description: `consent x=${consent.x} y=${consent.y} w=${consent.width} h=${consent.height} · next x=${next.x} y=${next.y} w=${next.width} h=${next.height}`,
  });
  // Figma 525:3023 · 1170:7877 — 우측 패널 x1344·폭 516, 카테고리 입력 350 + gap 16 + 버튼 108 = 안쪽 폭 474 한 줄(PM 12-07), 규제 분류 474×39
  const panel = (await page.getByTestId('n1-category-field').locator('xpath=ancestor::div[contains(@class,"w-[516px]")]').boundingBox())!;
  expect(Math.round(panel.width)).toBe(516);
  const categoryField = (await page.getByTestId('n1-category-field').boundingBox())!;
  const categoryButton = (await page.getByRole('button', { name: '선택하기' }).boundingBox())!;
  expect(Math.round(categoryField.width)).toBe(350);
  expect(Math.round(categoryButton.width)).toBe(108);
  // 버튼 오른쪽 끝이 규제 분류·상품명 입력칸 오른쪽 끝과 같다
  const productName = (await page.getByRole('textbox', { name: '상품명' }).boundingBox())!;
  expect(Math.round(categoryButton.x + categoryButton.width)).toBe(Math.round(productName.x + productName.width));
  expect(Math.round(categoryButton.x - (categoryField.x + categoryField.width))).toBe(16);
  // 동의 필수 * 은 Figma y903(체크박스 줄 위 4)
  expect(Math.round((await page.getByTestId('n1-consent-required-mark').boundingBox())!.y - consent.y)).toBe(-4);
  expect(Math.round(categoryButton.y + categoryButton.height / 2)).toBe(Math.round(categoryField.y + categoryField.height / 2));
  const regulatory = (await page.getByTestId('n1-regulatory-class').boundingBox())!;
  expect([Math.round(regulatory.width), Math.round(regulatory.height)]).toEqual([474, 39]);
  // 우측 패널은 가로로 넘치지 않는다
  expect(
    await page.getByTestId('n1-category-field').evaluate((el) => {
      const scroller = el.closest('.overflow-y-auto')!;
      return scroller.scrollWidth <= scroller.clientWidth;
    }),
  ).toBe(true);
  // 동의 문구는 잘리지 않는다(두 줄 모두 상자 안)
  expect(await page.getByTestId('n1-consent').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('n1-1920x1080-combination.png') });
});

test('작은 viewport(1440×800)에서도 패널은 스크롤되고 동의·다음은 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.getByRole('combobox').nth(0).selectOption('US');
  await pickRegulatoryClass(page, '화장품+OTC 복합');
  await expect(page.getByTestId('n1-consent')).toBeInViewport({ ratio: 1 });
  await expect(nextButton(page)).toBeInViewport({ ratio: 1 });
  const keyword = page.getByPlaceholder('키워드를 입력해주세요.');
  await keyword.scrollIntoViewIfNeeded();
  await expect(keyword).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath('n1-1440x800.png') });
});

test('미지원 「이미지 안에 여러 내용이 이어져 있나요?」 토글 — hover·키보드 초점에 기존 말풍선으로 미지원 안내, 값은 바뀌지 않는다', async ({ page }) => {
  const toggle = page.getByTestId('n1-image-type-switch');
  const tooltip = page.getByTestId('n1-image-type-tooltip');
  await expect(toggle).toHaveAttribute('aria-disabled', 'true');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(tooltip).toBeHidden();
  await toggle.hover();
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText('아직 지원하지 않는 기능입니다.지금은 여러 내용이 이어진 이미지로 분석합니다.');
  await expect(tooltip).toHaveCSS('border-color', 'rgb(255, 106, 56)');
  // 말풍선이 패널 밖으로 잘리지 않는다
  const panel = (await page.getByTestId('n1-input-panel').boundingBox())!;
  const tip = (await tooltip.boundingBox())!;
  expect(tip.x).toBeGreaterThanOrEqual(panel.x);
  expect(tip.x + tip.width).toBeLessThanOrEqual(panel.x + panel.width);
  expect(tip.y).toBeGreaterThanOrEqual(panel.y);
  await toggle.click({ force: true });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  // 누른 뒤에는 초점이 남아 안내가 계속 보인다 — 초점과 포인터가 모두 떠나면 숨는다
  await toggle.blur();
  await page.mouse.move(0, 0);
  await expect(tooltip).toBeHidden();
  await toggle.focus();
  await expect(tooltip).toBeVisible();
  await expect(toggle).toHaveAccessibleDescription(/아직 지원하지 않는 기능입니다/);
});
