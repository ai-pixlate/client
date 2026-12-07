import { expect, test } from '@playwright/test';

import { reachN3 } from './helpers/reach-n3';

// ─────────────────────────────────────────────────────────────────
// N3 채널 정책 판정 표시(PRD v3.6.4 F-SEC-04 · F-SEC-06 · F-LOC-03).
// mockScenario=n3-channel-policy — 서버가 판정을 내려준 상태를 흉내낸 Mock 이다(lib/mock-api/n5-error-fixtures.ts).
//   section 2: channel_policy · auto_channel · 근거 링크 / section 3: auto_channel_failed(공개 계약 enum 밖) · 판정 없음
//   section 5: 기본 fixture 그대로(규제 위반 + channel_policy)
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 1920, height: 1080 } });

const ORANGE_BG = 'rgb(255, 240, 235)';

test('5. 채널 정책은 제외 이유가 되는 강조 배지로, 채널 판정 실패는 「판정 실패」로 보인다', async ({ page }) => {
  await reachN3(page, { mockScenario: 'n3-channel-policy' });
  const card = (id: number) => page.getByTestId(`n3-section-card-${id}`);
  const detail = page.getByTestId('n3-detail-panel');

  // auto_channel — 기존 자동 제외 카드 + 채널 정책 배지(강조)
  await expect(card(2)).toHaveAttribute('data-kind', 'autoExcluded');
  await expect(card(2)).toHaveAttribute('data-variant', /exclusion-/);
  const badge = card(2).getByText('채널 정책', { exact: true });
  await expect(badge).toBeVisible();
  await expect(badge.locator('xpath=../..')).toHaveCSS('background-color', ORANGE_BG);
  await expect(card(2).getByRole('button')).toHaveText('그래도 번역하기');

  // 상세 — 서버 판정 행 그대로, 근거는 기존 [보기]
  await card(2).click({ position: { x: 150, y: 20 } });
  await expect(detail).toContainText('채널 정책');
  await expect(detail).toContainText('구매 후기 캡처');
  const evidence = detail.getByTestId('n3-verdict-evidence-link');
  await expect(evidence).toHaveAttribute('href', 'https://example.com/mock/channel-policy');
  await expect(evidence).toHaveAttribute('target', '_blank');
  await expect(page.getByTestId('n3-verdict-judge-failed')).toHaveCount(0);

  // auto_channel_failed — 배지 없이 판정 실패(현지 판정 실패와 같은 표시). 「걸린 판정이 없어요」로 보이지 않는다
  await expect(card(3)).toHaveAttribute('data-variant', 'judgement-failed');
  await expect(card(3)).toContainText('판정 실패');
  await expect(card(3).locator('span.size-\\[6px\\]')).toHaveCount(0);
  await expect(card(3).getByRole('button')).toHaveText('그래도 번역하기');
  await card(3).click({ position: { x: 150, y: 20 } });
  await expect(page.getByTestId('n3-verdict-judge-failed')).toBeVisible();
  await expect(page.getByTestId('n3-verdict-empty')).toHaveCount(0);
  await expect(detail).not.toContainText('채널 정책');

  // 다른 판정과 섞여 와도 채널 정책 배지가 함께 보인다(기본 fixture section 5)
  await expect(card(5)).toContainText('규제 위반');
  await expect(card(5)).toContainText('채널 정책');

  await page.screenshot({ path: test.info().outputPath('n3-channel-policy.png') });
});
