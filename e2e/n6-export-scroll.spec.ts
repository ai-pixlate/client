import { expect, test } from '@playwright/test';

import { reachN6 } from './helpers/reach-n6';

// ─────────────────────────────────────────────────────────────────
// N6 오른쪽 패널 — 낮은 화면(1440×900)에서 위쪽(배너·목록·요약)만 패널 안에서 스크롤되고 CTA 는 아래 고정.
// 스크롤 영역 하단 경계는 더 볼 내용이 있을 때만 흰 페이드로 드러낸다 — 잘린 안내 줄이 CTA 에 가려진 것처럼 보이지 않게(2026-11-30 로컬 검수).
// 최신 Figma 643:5523 좌우 상단 y72 는 유지한다.
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 1440, height: 900 } });

test('1440×900 — 스크롤 영역과 CTA 가 겹치지 않고, 더 볼 내용이 있으면 페이드 · 끝까지 내리면 안내 줄이 다 보인다', async ({ page }) => {
  await reachN6(page);
  const panel = page.getByTestId('n6-export-panel');
  const scroll = page.getByTestId('n6-export-scroll');
  const exportButton = page.getByTestId('n6-export-button');
  await expect(exportButton).toBeVisible();
  expect(Math.round((await panel.boundingBox())!.y)).toBe(72);
  expect(Math.round((await page.getByTestId('n6-final-preview').boundingBox())!.y)).toBe(72);

  // 스크롤 영역 아래 끝은 CTA 위에 있다(겹치지 않는다)
  const scrollBox = (await scroll.boundingBox())!;
  const ctaTop = (await exportButton.boundingBox())!.y;
  expect(scrollBox.y + scrollBox.height).toBeLessThanOrEqual(ctaTop);

  const overflow = await scroll.evaluate((el) => el.scrollHeight - el.clientHeight);
  const note = page.getByText('일부 산출물 생성에 실패해도 성공한 항목은 내려받을 수 있습니다.');
  if (overflow > 1) {
    await expect(page.getByTestId('n6-export-scroll-fade')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('n6-1440x900-top.png') });
    await scroll.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(page.getByTestId('n6-export-scroll-fade')).toHaveCount(0);
  }
  // 안내 줄이 스크롤 영역 안에 다 보이고 CTA 위에 있다
  const noteBox = (await note.boundingBox())!;
  const after = (await scroll.boundingBox())!;
  expect(noteBox.y).toBeGreaterThanOrEqual(after.y);
  expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(after.y + after.height + 0.5);
  expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(ctaTop);
  await page.screenshot({ path: test.info().outputPath('n6-1440x900-bottom.png') });
});
