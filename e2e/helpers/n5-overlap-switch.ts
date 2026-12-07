import type { Page } from '@playwright/test';

import { N5_OVERLAP_MOCK_FLAG_KEY } from '@/lib/n5/overlap-release';

/**
 * N5 겹침 판정 Mock 스위치(lib/n5/overlap-release.ts) — v1.2.0 에서 운영 상수는 false 다.
 * 겹침 경고 · 확인창 겹침 항목을 확인하는 기존 spec 이 켜고 본다(판정 함수와 화면 연결은 그대로 남아 있다).
 */
export async function enableN5OverlapJudgement(page: Page) {
  await page.addInitScript((key) => window.sessionStorage.setItem(key, 'on'), N5_OVERLAP_MOCK_FLAG_KEY);
}
