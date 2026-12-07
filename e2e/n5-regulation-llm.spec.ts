import { type Page, expect, test } from '@playwright/test';

import { type BlockPatch, patchN5Blocks, setBlockPatches } from './helpers/patch-n5-blocks';
import { reachN5 } from './helpers/reach-n5';

// ─────────────────────────────────────────────────────────────────
// N5 규제 검사 근거 — LLM 축(server 1ec4b94 docs/openapi.yaml · 합의 FE 12-03). Chromium · Mock + 응답 패치(e2e/helpers/patch-n5-blocks.ts).
// - reason(규칙 사유)과 judgmentReason(LLM 판단 이유)을 각각 · 출처 라벨 없음 · unverifiedConditions 는 따로(빈 배열이면 숨김)
// - condition_unverifiable = 칩 + 미확인 조건 / insufficient_* = 「⚠ 검사하지 못했습니다」
// - llmCheck in_progress = 「확인 중」 · [저장하러 가기] 비활성(FE 정책) / failed = 「⚠ 검사하지 못했습니다」(확정은 막지 않는다)
// ─────────────────────────────────────────────────────────────────

test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium 기준');

const LLM_REASON = '문맥상 효능을 단정하는 표현으로 보입니다';
const signal = (extra: Record<string, unknown>) => ({
  code: 'prohibited_expression',
  reason: null,
  basisArticle: null,
  evidenceUrl: null,
  regulationVerdict: 'regulated',
  itemKey: 'llm-item',
  locations: [],
  judgment: 'undetermined',
  undeterminedReason: null,
  judgmentReason: null,
  unverifiedConditions: [],
  ...extra,
});

const PATCHES: Record<number, BlockPatch> = {
  // 규칙 + LLM 이 한 신호(같은 itemKey) — 규칙 사유 · 조문 · [보기]는 그대로, LLM 이유는 따로
  9112: { mergeProhibited: { judgment: 'risk', judgmentReason: LLM_REASON, unverifiedConditions: [] } },
  // condition_unverifiable — 칩 + 미확인 조건(순서 유지) · 조문 · 주소 null 이면 괄호 · 링크 없음
  9101: { addSignals: [signal({ regulationVerdict: 'conditional', undeterminedReason: 'condition_unverifiable', unverifiedConditions: ['조건 A', '조건 B'] })] },
  // 근거 부족(LLM 축만) — 칩 대신 「⚠ 검사하지 못했습니다」
  9102: { addSignals: [signal({ undeterminedReason: 'insufficient_evidence' })] },
  // LLM 판정 실패
  9104: { fields: { llmCheck: { state: 'failed', inputKey: null } } },
};

const row = (page: Page, id: number) => page.getByTestId(`n5-block-row-item-${id}`);

test('규칙 · LLM 근거 동시 표시 · 미확인 조건 · 근거 부족 · LLM 판정 실패', async ({ page }) => {
  await patchN5Blocks(page, PATCHES);
  await reachN5(page);

  const both = page.getByTestId('n5-block-signal-9112-prohibited_expression');
  await expect(both).toContainText("'즉시 효과' 표현은 과장광고에 해당합니다 (표시광고법 제3조)");
  await expect(both.getByTestId('n5-signal-evidence-link')).toHaveCount(1);
  await expect(page.getByTestId('n5-block-signal-9112-prohibited_expression-judgment-reason')).toHaveText(LLM_REASON);
  await expect(page.getByTestId('n5-block-signal-9112-prohibited_expression-conditions')).toHaveCount(0);
  await expect(both).not.toContainText(/LLM|AI 판단|규칙 검사/);

  const cond = page.getByTestId('n5-block-signal-9101-prohibited_expression');
  await expect(cond).toHaveCount(1);
  await expect(cond).toHaveAttribute('data-regulation-verdict', 'conditional');
  await expect(page.getByTestId('n5-block-signal-9101-prohibited_expression-conditions').locator('li')).toHaveText(['조건 A', '조건 B']);
  await expect(cond).not.toContainText('(');
  await expect(cond.getByTestId('n5-signal-evidence-link')).toHaveCount(0);
  await expect(row(page, 9101).getByTestId('n5-cell-failure-verify')).toHaveCount(0);

  await expect(page.getByTestId('n5-block-signal-9102-prohibited_expression')).toHaveCount(0);
  await expect(row(page, 9102).getByTestId('n5-cell-failure-verify')).toHaveText('검사하지 못했습니다');
  // 근거 부족 안내만 있어도 그 결과는 마지막 저장값 기준이다 — 저장하지 않은 수정에 기준 안내를 함께 보인다
  await page.getByTestId('n5-block-editor-9102').fill('Draft not saved yet');
  await expect(page.getByTestId('n5-block-unsaved-9102')).toBeVisible();
  await expect(page.getByTestId('n5-block-checks-basis-9102')).toContainText('검사 결과는 마지막 저장값 기준');

  await expect(row(page, 9104).getByTestId('n5-cell-failure-verify')).toHaveText('검사하지 못했습니다');
  // 근거 부족 · LLM 실패는 확정을 막지 않는다
  await expect(page.getByTestId('n5-confirm-button')).toBeEnabled();
});

test('llmCheck 진행 중 — 「확인 중」 · [저장하러 가기] 비활성, 끝나면(settled) 풀린다 · 규칙 check 와 독립', async ({ page }) => {
  await patchN5Blocks(page, { 9103: { fields: { llmCheck: { state: 'in_progress', inputKey: null } } } });
  await reachN5(page);
  const confirm = page.getByTestId('n5-confirm-button');
  await expect(page.getByTestId('n5-block-check-9103')).toHaveText('확인 중');
  await expect(confirm).toBeDisabled();
  await expect(page.getByTestId('n5-confirm-block-row-9103')).toContainText('확인 중');

  await setBlockPatches(page, { 9103: { fields: { llmCheck: { state: 'settled', inputKey: 'llm-key-1' } } } });
  await expect(page.getByTestId('n5-block-check-9103')).toHaveCount(0, { timeout: 15_000 });
  await expect(confirm).toBeEnabled();
});
