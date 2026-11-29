import { type Page, type Request, expect, test } from '@playwright/test';

import { reachN5 } from './helpers/reach-n5';
import { reachN6 } from './helpers/reach-n6';

// ─────────────────────────────────────────────────────────────────
// 3차 통합 후보 — 브랜드 오류 계약 · N5 규제 칩 · H·M 과 N1~N6 통합 진입. Chromium · Mock.
//
// - 브랜드 새 오류 계약(409 DUPLICATE · 400 VALIDATION_ERROR)과 regulationVerdict 는 BE 합의 · 서버 구현·배포 전이다 —
//   Mock(lib/msw/m2-brand-handlers.ts · lib/mock-api/n5-error-fixtures.ts)으로만 검증한다. 실서버 동작 검증이 아니다.
// - 기존 서버 응답(422 · 409 CONFLICT · 판정 유형 없는 prohibited_expression)도 함께 받는지 본다.
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', '통합 후보 계약 검증은 Chromium 기준이다');

const m2 = (page: Page) => page.getByTestId('m2-brand');

function recordBrandPosts(page: Page) {
  const posts: string[] = [];
  page.on('request', (r: Request) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/brands') posts.push(r.postData() ?? '');
  });
  return posts;
}

async function openCreate(page: Page, scenario: string) {
  await page.goto(`/brand?mode=create&mockScenario=m2-${scenario}`);
  await expect(m2(page)).toHaveAttribute('data-m2-status', 'create');
}

test('1. 브랜드 중복 409(DUPLICATE) → 한글명·영문명 각각 다른 기존 브랜드 표시 · 입력 유지 · 이동은 나가기 확인을 거친다', async ({ page }) => {
  const posts = recordBrandPosts(page);
  await openCreate(page, 'create-duplicate-fields');
  await page.getByTestId('m2-name-ko').fill('겹치는 이름');
  await page.getByTestId('m2-name-en').fill('Overlap Name');
  await page.getByTestId('m2-create').click();

  await expect(page.getByTestId('m2-name-ko-error')).toContainText('이미 등록된 브랜드 「겹치는 한글 브랜드」와 한글명이 겹칩니다.');
  await expect(page.getByTestId('m2-name-en-error')).toContainText('이미 등록된 브랜드 「En Owner」와 영문명이 겹칩니다.');
  await expect(page.getByTestId('m2-name-ko-error-link')).toHaveAttribute('href', '/brand?brandId=301');
  await expect(page.getByTestId('m2-name-en-error-link')).toHaveAttribute('href', '/brand?brandId=302');
  await expect(page.getByTestId('m2-save-error')).toContainText('이미 등록된 브랜드와 겹쳐 등록하지 못했습니다.');
  // 입력 유지 · 등록 화면 그대로 · 자동 재전송 없음
  await expect(page.getByTestId('m2-name-ko')).toHaveValue('겹치는 이름');
  await expect(page.getByTestId('m2-name-en')).toHaveValue('Overlap Name');
  await expect(m2(page)).toHaveAttribute('data-m2-status', 'create');
  await page.waitForTimeout(500);
  expect(posts).toHaveLength(1);
  // 요청 본문은 두 이름 문자열
  expect(JSON.parse(posts[0])).toMatchObject({ nameKo: '겹치는 이름', nameEn: 'Overlap Name' });

  // 미저장 입력이 있으면 기존 나가기 확인을 거친다(바로 이동하지 않는다)
  await page.getByTestId('m2-name-en-error-link').click();
  await expect(page.getByTestId('m2-unsaved-dialog')).toBeVisible();
  await expect(page).toHaveURL(/mode=create/);

  // 영문명을 고치면 그 필드의 서버 판정은 내려가고, 고치지 않은 한글명 판정은 남는다
  await page.keyboard.press('Escape');
  await page.getByTestId('m2-name-en').fill('Overlap Name Two');
  await expect(page.getByTestId('m2-name-en-error')).toHaveCount(0);
  await expect(page.getByTestId('m2-name-ko-error')).toBeVisible();
});

test('2. 브랜드 400(새 계약) · 422(기존 서버) VALIDATION_ERROR → details.fields[].loc 로 두 이름 오류를 동시에 표시 · 입력 유지', async ({ page }) => {
  for (const scenario of ['create-validation-400', 'create-validation-422']) {
    await openCreate(page, scenario);
    await page.getByTestId('m2-name-ko').fill('서버 거절 이름');
    await page.getByTestId('m2-name-en').fill('Server Rejected');
    await page.getByTestId('m2-create').click();

    await expect(page.getByTestId('m2-name-ko-error'), scenario).toHaveText('한글 브랜드명을 확인해주세요.');
    await expect(page.getByTestId('m2-name-en-error'), scenario).toHaveText('영문 브랜드명을 확인해주세요.');
    await expect(page.getByTestId('m2-save-error'), scenario).toContainText('표시한 브랜드명을 확인해주세요.');
    await expect(page.getByTestId('m2-name-ko')).toHaveValue('서버 거절 이름');
    await expect(page.getByTestId('m2-name-en')).toHaveValue('Server Rejected');
  }
});

test('3. N5 금지·조건부 칩 동시 표시 · 확인 모달은 블록 단위로 센다', async ({ page }) => {
  await reachN5(page, { mockScenario: 'n5-errors' });
  // 9101 — 같은 블록에 금지·조건부가 함께 온다(판정 유형별 칩 2개, 서로 덮지 않음)
  const chips = page.getByTestId('n5-block-signal-9101-prohibited_expression');
  await expect(chips).toHaveCount(2);
  await expect(chips.nth(0)).toHaveAttribute('data-regulation-verdict', 'regulated');
  await expect(chips.nth(0)).toContainText('금지 표현');
  await expect(chips.nth(1)).toHaveAttribute('data-regulation-verdict', 'conditional');
  await expect(chips.nth(1)).toContainText('조건부 규제');

  const confirmPosts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/confirm')) confirmPosts.push(r.postData() ?? '');
  });
  await page.getByTestId('n5-confirm-button').click();
  const group = page.getByTestId('n5-review-group-regulatory-warning');
  await expect(group).toBeVisible({ timeout: 15_000 });
  // 규제 경고 2건 = 9101(한 블록 두 유형) + 9112(판정 유형 없는 기존 응답)
  await expect(page.getByTestId('n5-review-count-regulatory-warning')).toHaveText('2건');
  await expect(group.getByTestId('n5-review-regulation-labels').first()).toHaveText('금지 표현 · 조건부 규제 — ');
  await expect(group).toContainText('규제 경고 — ');
  // 확인 모달에서 멈췄다 — 규제 경고로 확정 요청을 보내거나 막는 서버 조건을 만들지 않았다(FE 확인 흐름)
  expect(confirmPosts).toEqual([]);
});

test('4. 구버전 규제 신호(판정 유형 없음) → 공통 「규제 경고」 칩으로 남는다', async ({ page }) => {
  await reachN5(page);
  const chip = page.getByTestId('n5-block-signal-9112-prohibited_expression');
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveAttribute('data-regulation-verdict', 'common');
  await expect(chip).toContainText('규제 경고');
  await expect(chip).toContainText('즉시 효과');
});

test('5. 통합 진입 — H 홈 → M0 브랜드 선택 → N1~N6 작업 흐름이 함께 동작한다', async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto('/home');
  await expect(page.getByTestId('home-workspace')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('app-header')).toHaveAttribute('data-variant', 'home');
  await page.getByTestId('home-all-brands').click();
  await expect(page).toHaveURL(/\/brand\/select/);
  await expect(page.getByTestId('m0-brand-select')).toBeVisible();

  // N1 → N2 → N3 → N4 → N5 → [저장하러 가기] → N6 완료(통합 후보의 N4 재시도·N6 복귀 변경이 기본 흐름을 깨지 않는다)
  await reachN6(page);
  await expect(page.getByTestId('job-header-title')).toHaveText('저장 및 내보내기');
});
