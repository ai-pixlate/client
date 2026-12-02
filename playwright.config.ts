import { defineConfig, devices } from '@playwright/test';

/**
 * N1 판매 사이트 확인 모달 ①(PRD F-CH-12)의 「다음부터 보지 않기」를 기억한 브라우저로 시작한다.
 * N1 [다음]을 거쳐 가는 기존 spec 이 이 모달에 막히지 않게 하는 공통 설정이다 — 모달 자체는 e2e/n1-sales-site.spec.ts 가
 * 빈 storageState 로 따로 검증한다. 키는 app/jobs/new/_lib/sales-site.ts SALES_SITE_CONFIRM_SKIP_KEY 와 같다.
 */
const SKIP_SALES_SITE_CONFIRM = [{ name: 'pixlate:n1:skip-sales-site-confirm', value: '1' }];
export const E2E_STORAGE_STATE = {
  cookies: [],
  origins: ['http://localhost:3000', 'http://127.0.0.1:3000'].map((origin) => ({ origin, localStorage: SKIP_SALES_SITE_CONFIRM })),
};

export default defineConfig({
  testDir: './e2e',
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:3000',
    storageState: E2E_STORAGE_STATE,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:3000',
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
  ],
});
