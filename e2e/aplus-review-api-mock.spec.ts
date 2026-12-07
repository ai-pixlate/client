import { type Page, expect, test } from '@playwright/test';

// ─────────────────────────────────────────────────────────────────
// N5 A+ 모듈 검수 개발 화면 — 공개 조회 응답 Mock(API-MOCK-1~3 · BE 11-30 제안 구조) 연결.
// lib/aplus/public-response · public-review 가 Mock 을 검수 모델로 바꿔 기존 렌더러·검수 화면으로 그린다.
// 실제 /aplus 요청은 보내지 않는다 — 요청 기록으로 확인한다. 값은 모두 Mock 이다(실제 서버·AI 판정 아님).
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 1920, height: 1080 } });

const open = (page: Page, fixture: string) => page.goto(`/spike/aplus-render?view=review&fixture=${fixture}`);
const KEY = (moduleId: string, textSlotId: string) => `aplus:m${moduleId}/t${textSlotId}`;

function recordRequests(page: Page) {
  const seen: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (r.method() !== 'GET' || /\/(aplus|blocks)(\/|$)/.test(u.pathname)) seen.push(`${r.method()} ${u.pathname}`);
  });
  return seen;
}

test('API-MOCK-1 — 서버 ID 모듈·칸 렌더 · 다중 출처 /blocks 연결 · appliedFit · 검사 상태 · 렌더 최신성 · 생략 자리', async ({ page }) => {
  const requests = recordRequests(page);
  await open(page, 'API-MOCK-1');
  await expect(page.getByTestId('aplus-review-api-mock-banner')).toContainText('Mock');
  await expect(page.getByTestId('aplus-review-compat')).toHaveAttribute('data-status', 'compatible');

  // 서버 ID — 모듈(position 2 · 3)과 칸 키
  await expect(page.getByTestId('aplus-review-module-2')).toHaveAttribute('data-module-id', 'mod-mock-201');
  await expect(page.getByTestId('aplus-review-module-3')).toHaveAttribute('data-module-id', 'mod-mock-301');
  const head = KEY('mod-mock-201', 'ts-mock-2001');
  await expect(page.getByTestId(`aplus-review-field-${head}`)).toBeVisible();
  await expect(page.getByTestId(`aplus-review-server-${head}`)).toContainText('서버 칸 ts-mock-2001 · revision 2');
  await expect(page.getByTestId('aplus-review-group-2')).toContainText('효능');
  // 모듈 유형명 — Module 태그 옆에 규격 slots[position].name_ko(position 2 「효능」 · 3 「성분」). Module 번호(표시 순서)와 별개다
  await expect(page.getByTestId('aplus-review-group-name-2')).toHaveText('효능');
  await expect(page.getByTestId('aplus-review-group-name-3')).toHaveText('성분');
  await expect(page.getByTestId('aplus-review-group-tag-3')).toHaveText('Module2');
  // 유형명은 검수 UI 전용 — 렌더 결과물(970×300)에 들어가지 않는다
  await expect(page.getByTestId('aplus-review-canvas-2').locator('[data-aplus-render-root]')).not.toContainText('효능');

  // 기존 렌더러 — 반복 항목 순서 유지 · 이미지는 서버 url + appliedFit(cover · aiFit contain 무시)
  const canvas2 = page.getByTestId('aplus-review-canvas-2');
  const titles = await canvas2.locator('[data-aplus-render-root] [data-aplus-el^="text:items["]').allTextContents();
  expect(titles).toEqual(['+ Pores', '+ Deep Elasticity', '+ Stratum Corneum Pigmentation', '+ Wrinkles & Lifting']);
  const img2 = canvas2.locator('img[data-aplus-image="image"]');
  await expect(img2).toHaveAttribute('src', /^data:image\/svg\+xml/);
  expect(await img2.evaluate((el) => (el as HTMLImageElement).style.objectFit)).toBe('cover');
  await expect(canvas2.locator('[data-placeholder]')).toHaveCount(0);
  // 누끼 done 이어도 appliedFit(contain) 그대로
  expect(await page.getByTestId('aplus-review-canvas-3').locator('img[data-aplus-image="image"]').evaluate((el) => (el as HTMLImageElement).style.objectFit)).toBe('contain');

  // 다중 출처 — /blocks 의 실제 원문 두 개
  const src0 = page.getByTestId(`aplus-review-source-${head}-0`);
  const src1 = page.getByTestId(`aplus-review-source-${head}-1`);
  await expect(src0).toHaveAttribute('data-source-status', 'linked');
  await expect(src0).toContainText('깊고 촘촘하게 흡수되어');
  await expect(src0).toContainText('출처 블록 #5101 · revision 3');
  await expect(src1).toContainText('피부 전문 시술 그 이상의 효과');
  await page.getByTestId(`aplus-review-source-toggle-${head}-1`).click();
  await expect(page.getByTestId(`aplus-review-source-detail-${head}-1`)).toContainText('Results beyond specialized skin treatments');
  await expect(page.getByTestId(`aplus-review-source-signals-${head}-1`)).toContainText('금지 표현');
  // 번역근거 자리에 규제 검사 근거(signals reason · basisArticle)를 넣지 않는다 — /blocks 에 번역근거 필드가 없어 비워 둔다(v1.2.0 QA 12-08)
  const detail1 = page.getByTestId(`aplus-review-source-detail-${head}-1`);
  await expect(detail1).toContainText('번역근거');
  await expect(detail1).not.toContainText('Mock 예시 — 원문 블록 판정 표시 확인용');
  await expect(detail1).not.toContainText('Mock 조문 표시');
  await expect(page.getByTestId(`aplus-review-evidence-link-${head}-1`)).toHaveCount(0);
  // 최초 번역근거가 없으면 원본 규격 N5 와 같이 「—」
  await expect(page.getByTestId(`aplus-review-evidence-empty-${head}-1`)).toHaveText('—');
  // /blocks 에 없는 블록 — 원문을 지어내지 않는다
  const missing = page.getByTestId(`aplus-review-source-${KEY('mod-mock-201', 'ts-mock-2004')}-0`);
  await expect(missing).toHaveAttribute('data-source-status', 'missing');
  await expect(missing).toContainText('원문 데이터 미확보 — /blocks 에 이 블록이 없음');
  // 블록에서 오지 않은 문구(sourceBlockIds 비어 있음)
  await expect(page.getByTestId(`aplus-review-no-source-${KEY('mod-mock-301', 'ts-mock-3001')}`)).toBeVisible();

  // 검사 상태 — settled 만 칸 신호를 최신 결과로 보인다
  await expect(page.getByTestId(`aplus-review-check-${head}`)).toHaveAttribute('data-check', 'settled');
  // 판정 유형(regulationVerdict)이 없는 prohibited_expression 은 「규제 경고」(develop 73e0b13 — lib/api/labels.ts REGULATION_SIGNAL_LABELS.common)
  await expect(page.getByTestId(`aplus-review-translation-signals-${head}`)).toContainText('규제 경고');
  const body3 = KEY('mod-mock-301', 'ts-mock-3003');
  await expect(page.getByTestId(`aplus-review-check-${body3}`)).toHaveAttribute('data-check', 'outdated');
  await expect(page.getByTestId(`aplus-review-check-${body3}`)).toContainText('최신 검사 결과가 아니라 표시하지 않음');
  await expect(page.getByTestId(`aplus-review-translation-signals-${body3}`)).toHaveCount(0);
  for (const [slot, status] of [['ts-mock-2003', 'failed'], ['ts-mock-2004', 'missing'], ['ts-mock-3002', 'in_progress']] as const) {
    const mod = slot.startsWith('ts-mock-3') ? 'mod-mock-301' : 'mod-mock-201';
    await expect(page.getByTestId(`aplus-review-check-${KEY(mod, slot)}`)).toHaveAttribute('data-check', status);
  }
  await expect(page.getByTestId(`aplus-review-check-${KEY('mod-mock-201', 'ts-mock-2005')}`)).toHaveAttribute('data-check', 'null');

  // 렌더 최신성 — 서버 isCurrent 그대로 · 넘침은 서버 result.overflow
  await expect(page.getByTestId('aplus-review-render-current-2')).toHaveAttribute('data-current', 'true');
  await expect(page.getByTestId('aplus-review-render-current-3')).toHaveAttribute('data-current', 'false');
  await expect(page.getByTestId(`aplus-review-overflow-${head}`)).toBeVisible();
  await expect(page.getByTestId(`aplus-review-overflow-stale-${head}`)).toHaveCount(0);
  await expect(page.getByTestId(`aplus-review-overflow-${body3}`)).toBeVisible();
  await expect(page.getByTestId(`aplus-review-overflow-stale-${body3}`)).toContainText('이전 서버 렌더 결과 기준');

  // 빈 결과·오류 — 생략 자리(사유 그대로) · appliedFit 없는 필수 이미지는 규격 오류(aiFit 대체 없음)
  await expect(page.getByTestId('aplus-review-omitted-5')).toContainText('no_material');
  await expect(page.getByTestId('aplus-review-invalid-7')).toContainText('image: 필수 칸 비어 있음');

  // 로컬 수정은 서버 ID 칸에만 반영되고 저장 요청은 없다
  const editor = page.getByTestId(`aplus-review-editor-${KEY('mod-mock-201', 'ts-mock-2003')}`);
  await editor.fill('+ Local Edit');
  await expect(canvas2.locator('[data-aplus-render-root] [data-aplus-el="text:items[1].title"]')).toHaveText('+ Local Edit');
  await expect(page.getByTestId('aplus-review-confirm-' + KEY('mod-mock-201', 'ts-mock-2003'))).toBeDisabled();
  await expect(page.getByTestId('aplus-review-save')).toBeDisabled();
  expect(requests).toEqual([]);
});

test('API-MOCK-2 — 판 불일치는 그리지 않고(대체 없음) 서버 isCurrent 는 그대로', async ({ page }) => {
  await open(page, 'API-MOCK-2');
  await expect(page.getByTestId('aplus-review-compat')).toHaveAttribute('data-status', 'mismatch');
  for (const slot of [2, 3, 7]) await expect(page.getByTestId(`aplus-review-unrenderable-${slot}`)).toContainText('판 불일치');
  await expect(page.locator('[data-aplus-render-root]')).toHaveCount(0);
  await expect(page.getByTestId('aplus-review-render-current-2')).toHaveAttribute('data-current', 'true');
  await expect(page.getByTestId('aplus-review-render-current-3')).toHaveAttribute('data-current', 'false');
  // 디자인 판만 다르고 규격 판은 같다 — 유형명은 그대로(이름은 규격에서만 온다)
  await expect(page.getByTestId('aplus-review-group-name-2')).toHaveText('효능');
  // 칸 목록(번역문·원문)은 그대로 볼 수 있다
  await expect(page.getByTestId(`aplus-review-source-${KEY('mod-mock-201', 'ts-mock-2001')}-0`)).toContainText('깊고 촘촘하게 흡수되어');
});

test('API-MOCK-3 — 결과 판 없음(resultId null)', async ({ page }) => {
  await open(page, 'API-MOCK-3');
  await expect(page.getByTestId('aplus-review-no-result')).toBeVisible();
  await expect(page.locator('[data-testid^="aplus-review-module-"][data-module-id]')).toHaveCount(0);
  await expect(page.getByTestId('aplus-review-api-issues')).toHaveCount(0);
});
