import type { Page } from '@playwright/test';

/**
 * N6 첫 다운로드(POST 완료 기록)를 끈 기존 GET 다운로드 흐름으로 고정한다 — Mock 전용 sessionStorage 스위치('disabled').
 * 서버 지원 상수(lib/n6/release-scope.ts N6_FIRST_DOWNLOAD_SERVER_RELEASED)를 2026-11-30 공동 검증용으로 켠 뒤에도,
 * 상수를 되돌릴 때의 동작(GET 다운로드 · 임시 문구 「선택 항목 내보내기」)을 기존 spec 그대로 검증한다.
 * 키는 lib/n6/release-scope.ts N6_FIRST_DOWNLOAD_MOCK_FLAG_KEY 와 같다(앱 모듈을 Node 쪽에서 불러오지 않으려고 문자열로 둔다).
 */
export async function useLegacyN6Download(page: Page) {
  await page.addInitScript(() => window.sessionStorage.setItem('pixlate:test:n6-first-download', 'disabled'));
}
