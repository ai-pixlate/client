import { type Page, expect, test } from '@playwright/test';

import { MOCK_BRAND_ID, MOCK_JOB_ID } from '@/lib/mock-api/fixtures';
import { pickRegulatoryClass } from './n1-regulatory-class';
import { submitN1WithoutSalesSite } from './n1-sales-site-confirm';

// N1 combobox 순서(Figma 525:3023 재정합 후): 국가 → 언어 → 규제 분류
// (카테고리는 더 이상 combobox가 아니다 — 검색 표시 필드 + "선택하기" 버튼
// →카테고리 선택 모달(381:6293)로 바뀌었다. 아래 openCategoryModalAndPick이
// 그 흐름을 대신한다). 어느 select든 첫 번째 유효한 option을 고르는
// 동작이라 순서 자체는 영향 없다.
async function selectFirstValidOption(page: Page, index: number) {
  const select = page.getByRole('combobox').nth(index);
  const firstRealOption = select.locator('option').nth(1);
  const value = await firstRealOption.getAttribute('value');
  if (!value) throw new Error(`combobox[${index}]에 선택 가능한 option이 없습니다`);
  await select.selectOption(value);
}

// 1x1 투명 PNG — repository에 binary fixture를 추가하지 않기 위해 메모리에서 생성한다.
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

/**
 * N1 진입부터 N5(검수) 화면 도달까지 최단 경로로 이동한다.
 *
 * e2e/basic-flow.spec.ts와 e2e/n5-viewport.spec.ts가 공유하는 setup — N3
 * drag&drop처럼 각 단계 자체를 검증하는 assertion은 포함하지 않는다(그건
 * basic-flow.spec.ts의 몫). 여기서는 오직 "N5까지 도달"만 책임진다.
 */
export async function reachN5(page: Page, options: { mockScenario?: string; debugSnap?: boolean } = {}): Promise<void> {
  // 기본 mock N2(poll 6회 · 약 10초)와 N4(poll 9회 · 약 18초)를 지나므로 그만큼 테스트 시간을 늘린다
  test.info().setTimeout(test.info().timeout + 30_000);
  await page.goto(`/jobs/new?brandId=${MOCK_BRAND_ID}`);

  await page.getByPlaceholder('상품 이름을 입력해주세요').fill('E2E 테스트 상품');
  await selectFirstValidOption(page, 0); // 국가
  await selectFirstValidOption(page, 1); // 언어

  // 카테고리 — "선택하기" 클릭 → 모달(381:6293)에서
  // 소분류가 없는 중분류("선케어 > 선크림")를 고른 뒤 [확인]으로 확정한다(가장 짧은 경로).
  await page.getByRole('button', { name: '선택하기' }).click();
  const categoryModal = page.getByRole('dialog', { name: '카테고리 선택' });
  await categoryModal.getByRole('button', { name: '선케어' }).click();
  await categoryModal.getByRole('button', { name: '선크림' }).click();
  await categoryModal.getByRole('button', { name: '확인' }).click(); // PRD F-SRC-04 — [확인]으로 확정
  await page.getByRole('checkbox', { name: /외부 AI 서비스로 전송됨을 확인했습니다/ }).check(); // F-ACC-04 책임 동의

  await pickRegulatoryClass(page, '화장품'); // 규제 분류 — 드롭다운(native select 아님)

  await page.getByLabel('파일 선택').setInputFiles({
    name: 'e2e-test.png',
    mimeType: 'image/png',
    buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
  });
  // N1 재정합(925:2529) — 업로드 후 파일명 텍스트 대신 썸네일 그리드로
  // 표시된다. 업로드 성공 확인은 해당 파일의 썸네일 img(alt=파일명)로 한다.
  await expect(page.locator('img[alt="e2e-test.png"]')).toBeVisible();

  await submitN1WithoutSalesSite(page);
  await expect(page).toHaveURL(new RegExp(`/jobs/${MOCK_JOB_ID}$`));
  // Mock 시나리오는 화면 주소로 켠다(MSW가 request.referrer로 읽는다) — 사용자가 직접 여는 주소와 같은 경로다
  const search = new URLSearchParams();
  if (options.mockScenario) search.set('mockScenario', options.mockScenario);
  if (options.debugSnap) search.set('debugSnap', '1');
  if (search.size > 0) {
    await page.evaluate((query) => history.replaceState(history.state, '', `?${query}`), search.toString());
  }

  // N3 고유 UI가 나타날 때까지 대기 (고정 sleep 대신 polling 완료를 기다림).
  // 기본 mock N2(analyze → finalize → judge, poll 6회)와 N3 전환 전 완료 표시(app/jobs/[jobId]/page.tsx)를 감안한
  // 여유 타임아웃.
  await expect(page.getByRole('button', { name: '이대로 진행' })).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: '이대로 진행' }).click();
  // N4는 N2와 같은 ProcessingStageLayout을 공유하는 Figma(660:4221) 기준
  // 실제 화면이다(placeholder였던 "번역을 진행하고 있습니다" 문구는 폐기).
  await expect(page.getByRole('heading', { name: '번역 진행 중' })).toBeVisible();

  // N4 mock이 실제 계약(inpaint→translate→verify→render) 4단계를 모두
  // 순서대로 최소 한 번씩 지나가도록 바뀌면서(lib/msw/handlers.ts
  // advanceN4Processing) 2초 polling 9회(~18초)가 걸린다 — 예전 8초
  // 타임아웃(단일 stage 2-poll 기준)보다 넉넉히 잡는다.
  await expect(page.locator('[data-testid="n5-panel"]')).toBeVisible({ timeout: 25_000 });
}
