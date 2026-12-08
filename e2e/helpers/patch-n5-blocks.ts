import type { Page } from '@playwright/test';

import { MOCK_JOB_ID } from '@/lib/mock-api/fixtures';

/**
 * /blocks 응답 패치 — Mock 데이터를 바꾸지 않고 테스트 안에서만 블록 필드를 덧씌운다(블록 id → 필드).
 * - fields: 블록에 그대로 덧씌운다(llmCheck · translationBasis …)
 * - addSignals: signals 뒤에 붙인다 / mergeProhibited: 기존 prohibited_expression 신호마다 덧씌운다
 * GET /jobs/{id}/blocks 와 PATCH /jobs/{id}/blocks/{blockId} 응답의 block 에 적용한다(서버가 같은 TextBlock 을 돌려주는 것과 같게).
 * 새로고침 뒤에도 유지되도록 sessionStorage 에 둔다. setBlockPatches 로 바꾸면 다음 응답부터 적용된다.
 */
export interface BlockPatch {
  fields?: Record<string, unknown>;
  addSignals?: Record<string, unknown>[];
  mergeProhibited?: Record<string, unknown>;
}

export async function patchN5Blocks(page: Page, patches: Record<number, BlockPatch>) {
  await page.addInitScript(
    ({ initial, jobId }) => {
      const KEY = '__n5BlockPatches';
      if (!window.sessionStorage.getItem(KEY)) window.sessionStorage.setItem(KEY, JSON.stringify(initial));
      const apply = (block: Record<string, unknown>) => {
        const all = JSON.parse(window.sessionStorage.getItem(KEY) ?? '{}') as Record<string, { fields?: object; addSignals?: object[]; mergeProhibited?: object }>;
        const p = all[String(block.id)];
        if (!p) return block;
        const signals = ((block.signals as Record<string, unknown>[] | undefined) ?? []).map((s) =>
          p.mergeProhibited && s.code === 'prohibited_expression' ? { ...s, ...p.mergeProhibited } : s,
        );
        return { ...block, ...(p.fields ?? {}), signals: [...signals, ...(p.addSignals ?? [])] };
      };
      const original = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const path = new URL(url, location.href).pathname;
        const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
        const isList = method === 'GET' && path === `/jobs/${jobId}/blocks`;
        const isPatch = method === 'PATCH' && new RegExp(`^/jobs/${jobId}/blocks/\\d+$`).test(path);
        const response = await original(input, init);
        if ((!isList && !isPatch) || !response.ok) return response;
        const body = await response.json();
        const next = isList ? (body as Record<string, unknown>[]).map(apply) : body?.block ? { ...body, block: apply(body.block) } : body;
        return new Response(JSON.stringify(next), { status: response.status, headers: { 'content-type': 'application/json' } });
      };
    },
    { initial: patches, jobId: MOCK_JOB_ID },
  );
}

export const setBlockPatches = (page: Page, patches: Record<number, BlockPatch>) =>
  page.evaluate((next) => window.sessionStorage.setItem('__n5BlockPatches', JSON.stringify(next)), patches);
