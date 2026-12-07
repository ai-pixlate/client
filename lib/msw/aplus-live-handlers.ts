import { http, HttpResponse } from 'msw';

import { APLUS_AUTO_ADJUST_MOCK_FLAG_KEY, APLUS_LIVE_MOCK_FLAG_KEY, APLUS_SLOT_C1_MOCK_FLAG_KEY } from '@/lib/aplus/live-release';
import { MOCK_APLUS_CHANNEL_SPEC_ID, MOCK_APLUS_JOB_PINS, createMockAplus1AMissingSlotModule, createMockAplus5AModule, createMockAplusResult } from '@/lib/mock-api/aplus-live-fixtures';
import { createMockIdempotencyStore, mockRequestFingerprint } from '@/lib/mock-api/idempotency-store';
import { MOCK_JOB_ID } from '@/lib/mock-api/fixtures';
import type { ApiDeliverable } from '@/lib/api/n6-schema';

// ─────────────────────────────────────────────────────────────────
// A+ 실사용 연결 Mock — BE openapi(7b009f2) aplusGet · aplusTextSlotPatch · aplusModulePatch 의 처리 순서를 흉내 낸다.
// sessionStorage pixlate:test:aplus-live 가 있을 때만 동작한다(없으면 원본 규격 Mock 그대로). 실서버 동작을 보증하지 않는다.
//   enabled  — A+ 채널 활성 · 흐름 작업이 A+ 작업(site + A+ 채널 id) · 결과 판 있음
//   inactive — A+ 채널이 목록에 있으나 비활성(N1 에서 고를 수 없다)
//   missing  — A+ 채널이 목록에 없다
// 보조 키 pixlate:test:aplus-live-confirm = invalid-state 이면 다음 확정 한 번을 409 INVALID_STATE(details 없음)로 거절한다.
//   = required-empty:<textSlotId> 이면 다음 확정 한 번을 409 INVALID_STATE details { reason: aplus_required_slots_empty, textSlotIds: [id] }
//   로 거절한다(BE 12-04 회신 A7 — 서버 구현 전 · 문구는 바꾸지 않는다: FE 가 못 본 서버 판단을 흉내).
// 보조 키 pixlate:test:aplus-render = running 이면 모듈 render 를 채운다(A11 모양): 처음 두 번의 조회는 attempt.status=running ·
//   result 는 이전 지문의 결과, 그 뒤에는 attempt 없음 · result 지문 = 지금 지문 · isCurrent true(재조회가 멈추는지 확인용).
// 보조 키 pixlate:test:aplus-5a = on 이면 생략 자리 5 대신 5A 모듈(items 색 · 이미지만 있는 항목)을 싣는다(결과 판을 만들 때 한 번 읽는다).
// 보조 키 pixlate:test:aplus-missing-slot = on 이면 맨 앞에 1A 모듈(state=error · include · 필수 headline 슬롯 행 없음)을 싣는다(dev 작업 101 모양).
// 보조 키 pixlate:test:aplus-check(Q-S-1 칸 규칙 검사):
//   missing = 모든 칸 check {state:missing} → 첫 확정 409 INVALID_STATE check_not_settled(blocks · registeredBlockIds 있음) →
//             두 번의 조회 동안 in_progress → 그 뒤 settled(inputKey 있음) · 다음 확정은 통과
//   empty   = check null(미연결) 그대로 · 첫 확정만 409 check_not_settled(blocks [] · registeredBlockIds [])
//   failed  = 모든 칸 check {state:failed} — 확정을 막지 않는다
// 보조 키 pixlate:test:aplus-signed(서명 URL): 이미지 url 을 조회마다 새 서명(?sig=<조회 번호>)의 상대 경로 /__mock-signed/... 로 준다.
//   rotate = 첫 조회의 서명(sig=1)만 만료(403) · expired = 모든 서명이 만료. 키가 없으면 data URL 그대로.
// 보조 키 pixlate:test:aplus-live-save = drop-<n> 이면 키가 있는 A+ PATCH 응답을 n 번 잃는다(서버에는 반영 · 기록된 뒤 — 결과 불명).
//   drop-1 = 첫 전송만 유실(같은 키 재전송이 재생으로 확인) · drop-2 = 재전송까지 유실(재확인 실패).
// ─────────────────────────────────────────────────────────────────

export const APLUS_LIVE_CONFIRM_FLAG_KEY = 'pixlate:test:aplus-live-confirm';
export const APLUS_LIVE_SAVE_FLAG_KEY = 'pixlate:test:aplus-live-save';

/** drop-<n> 남은 횟수를 하나 줄이고, 줄였으면 true(이번 응답을 잃는다) */
function takeMockSaveDrop(): boolean {
  const m = /^drop-(\d+)$/.exec(readKey(APLUS_LIVE_SAVE_FLAG_KEY) ?? '');
  const left = m ? Number(m[1]) : 0;
  if (left <= 0) return false;
  try {
    window.sessionStorage.setItem(APLUS_LIVE_SAVE_FLAG_KEY, `drop-${left - 1}`);
  } catch {
    // 무시
  }
  return true;
}
/** = reject 이면 A+ 채널 id 를 보낸 작업 수정을 400(loc body.channelSpecId)으로 거절한다(채널이 그 사이 비활성이 된 경우) */
export const APLUS_LIVE_CHANNEL_FLAG_KEY = 'pixlate:test:aplus-live-channel';

function readKey(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function mockAplusLiveMode(): 'enabled' | 'inactive' | 'missing' | null {
  const v = readKey(APLUS_LIVE_MOCK_FLAG_KEY);
  return v === 'enabled' || v === 'inactive' || v === 'missing' ? v : null;
}

/** 채널 목록에 붙일 A+ 행(없으면 null) */
export function mockAplusChannelRow() {
  const mode = mockAplusLiveMode();
  if (mode === null || mode === 'missing') return null;
  return { id: MOCK_APLUS_CHANNEL_SPEC_ID, code: 'amazon_us_aplus', name: '아마존 A+', specType: 'site' as const, description: null, isActive: mode === 'enabled', release: null };
}

/** 작업 수정의 channelSpecId 검사(Mock) — 스위치가 없으면 검사하지 않는다(지금 Mock 그대로) */
export function mockAplusChannelRejection(patch: { channelSpecId?: number | null; specType?: string | null }): Response | null {
  const mode = mockAplusLiveMode();
  if (mode === null || patch.channelSpecId == null) return null;
  const row = mockAplusChannelRow();
  const ok = row !== null && patch.channelSpecId === row.id && row.isActive && patch.specType === 'site' && readKey(APLUS_LIVE_CHANNEL_FLAG_KEY) !== 'reject';
  if (ok) return null;
  return HttpResponse.json(
    { error: { code: 'VALIDATION_ERROR', message: 'invalid channel', retryable: false, details: { fields: [{ loc: ['body', 'channelSpecId'], msg: 'mock' }] }, traceId: 'mock-aplus-channel' } },
    { status: 400 },
  );
}

/** 흐름 작업(N2 이후)을 A+ 작업으로 보일 덧붙임 — enabled 일 때만 */
export function mockAplusJobOverride(): Record<string, unknown> | null {
  return mockAplusLiveMode() === 'enabled' ? { specType: 'site', channelSpecId: MOCK_APLUS_CHANNEL_SPEC_ID, aplus: MOCK_APLUS_JOB_PINS } : null;
}

export const APLUS_RENDER_MOCK_FLAG_KEY = 'pixlate:test:aplus-render';
export const APLUS_5A_MOCK_FLAG_KEY = 'pixlate:test:aplus-5a';

type MockResult = Omit<ReturnType<typeof createMockAplusResult>, 'modules'> & {
  modules: (ReturnType<typeof createMockAplusResult>['modules'][number] & { items?: { itemIndex: number; color: string | null }[] })[];
};

export const APLUS_MISSING_SLOT_MOCK_FLAG_KEY = 'pixlate:test:aplus-missing-slot';

function createResult(): MockResult {
  const r = withMockMissingSlot(createMockAplusResult());
  if (readKey(APLUS_5A_MOCK_FLAG_KEY) !== 'on') return r;
  const [head, ...rest] = r.modules;
  const kept = r.modules.length === 4 ? [head, rest[0], rest[1]] : [head, rest[0]];
  const last = r.modules[r.modules.length - 1];
  return { ...r, omittedPositions: [], modules: [...kept, { ...(createMockAplus5AModule() as unknown as MockResult['modules'][number]), displayOrder: kept.length + 1 }, { ...last, displayOrder: kept.length + 2 }] };
}

/** 1A 필수 칸 행 누락 스위치 — 맨 앞에 넣고 뒤 모듈의 displayOrder 를 하나씩 민다 */
function withMockMissingSlot(r: MockResult): MockResult {
  if (readKey(APLUS_MISSING_SLOT_MOCK_FLAG_KEY) !== 'on') return r;
  const missing = createMockAplus1AMissingSlotModule() as unknown as MockResult['modules'][number];
  return { ...r, modules: [missing, ...r.modules.map((m) => ({ ...m, displayOrder: m.displayOrder + 1 }))] };
}

export const APLUS_CHECK_MOCK_FLAG_KEY = 'pixlate:test:aplus-check';
export const APLUS_SIGNED_MOCK_FLAG_KEY = 'pixlate:test:aplus-signed';

type MockCheckPhase = 'before' | 'registered' | 'done';
let mockCheckPhase: MockCheckPhase = 'before';
let mockCheckGets = 0;
/** 칸 검사 스위치 — 조회 응답의 check 를 단계에 맞춰 바꾼다 */
function withMockCheck(r: MockResult): MockResult {
  const mode = readKey(APLUS_CHECK_MOCK_FLAG_KEY);
  if (mode !== 'missing' && mode !== 'failed') return r;
  let check: (t: { textSlotId: number }) => unknown;
  if (mode === 'failed') check = (t) => ({ state: 'failed', inputKey: `ik-mock-${t.textSlotId}` });
  else if (mockCheckPhase === 'before') check = () => ({ state: 'missing', inputKey: null });
  else {
    if (mockCheckPhase === 'registered') {
      mockCheckGets += 1;
      if (mockCheckGets > 2) mockCheckPhase = 'done';
    }
    check = mockCheckPhase === 'registered' ? () => ({ state: 'in_progress', inputKey: null }) : (t) => ({ state: 'settled', inputKey: `ik-mock-${t.textSlotId}` });
  }
  return { ...r, modules: r.modules.map((m) => ({ ...m, texts: m.texts.map((t) => ({ ...t, check: check(t) as never })) })) };
}

let mockSignedGets = 0;
/** 서명 URL 스위치 — 같은 imageSlotId 라도 조회마다 새 서명 URL */
function withMockSigned(r: MockResult): MockResult {
  const mode = readKey(APLUS_SIGNED_MOCK_FLAG_KEY);
  if (mode !== 'rotate' && mode !== 'expired') return r;
  mockSignedGets += 1;
  const sig = mockSignedGets;
  return {
    ...r,
    modules: r.modules.map((m) => ({ ...m, images: m.images.map((im) => ({ ...im, url: `/__mock-signed/aplus-${im.imageSlotId}.svg?sig=${sig}` })) as never })),
  };
}

let mockRenderGets = 0;
/** render 스위치(running) — 모듈마다 지문 = moduleId · 글 칸 revision 합. 처음 두 번은 측정 중 */
function withMockRender(r: MockResult): MockResult {
  if (readKey(APLUS_RENDER_MOCK_FLAG_KEY) !== 'running') return r;
  mockRenderGets += 1;
  const measuring = mockRenderGets <= 2;
  return {
    ...r,
    modules: r.modules.map((m) => {
      const fp = `fp-mock-${m.moduleId}-${m.texts.reduce((n, t) => n + t.revision, 0)}`;
      const overflow = Object.fromEntries(m.texts.map((t) => [String(t.textSlotId), false]));
      return {
        ...m,
        render: measuring
          ? { inputFingerprint: fp, attempt: { status: 'running', inputFingerprint: fp }, result: { inputFingerprint: `${fp}-old`, overflow }, isCurrent: false }
          : { inputFingerprint: fp, attempt: null, result: { inputFingerprint: fp, overflow }, isCurrent: true },
      } as unknown as MockResult['modules'][number];
    }),
  };
}

// 자동 조판값(autoAdjust) — 공개 계약 미게시. sessionStorage pixlate:test:aplus-auto = on 일 때만 응답 슬롯에 싣는다(BE 권장안 모양 {box?, fontScale, lineBreakApplied}).
// 2A 제목은 자동 배율 0.9 · 첫 항목은 자동 상자(폭 줄임)+자동 줄바꿈. 문구를 저장하면 그 칸의 자동 줄바꿈만 해제한다(AI-16 — 서버 규칙을 흉내).
const MOCK_AUTO: Record<number, { box: MockLayout['box']; fontScale: number | null; lineBreakApplied: boolean }> = {
  7201: { box: null, fontScale: 0.9, lineBreakApplied: false },
  7202: { box: { x: 515, y: 108, w: 160, h: 24 }, fontScale: null, lineBreakApplied: true },
};
const mockAutoLineBreakCleared = new Set<number>();
const isMockSwitchOn = (key: string) => readKey(key) === 'on';
function withMockAuto<T extends { textSlotId: number }>(t: T): T {
  if (!isMockSwitchOn(APLUS_AUTO_ADJUST_MOCK_FLAG_KEY)) return t;
  const auto = MOCK_AUTO[t.textSlotId];
  if (!auto) return { ...t, autoAdjust: null };
  return { ...t, autoAdjust: { ...auto, lineBreakApplied: auto.lineBreakApplied && !mockAutoLineBreakCleared.has(t.textSlotId) } };
}
const withMockAutoResult = (r: MockResult) => ({ ...r, modules: r.modules.map((m) => ({ ...m, texts: m.texts.map(withMockAuto) })) });
let result: MockResult | null = null;
const current = (): MockResult => (result ??= createResult());
const idempotency = createMockIdempotencyStore();

/** 확정 검사(Mock) — 포함 모듈 0개 = ALL_SECTIONS_EXCLUDED. invalid-state 스위치면 한 번 INVALID_STATE */
export function mockAplusConfirmRejection(): Response | null {
  if (mockAplusLiveMode() !== 'enabled') return null;
  if (!current().modules.some((m) => m.bucket === 'include')) {
    return HttpResponse.json(
      { error: { code: 'ALL_SECTIONS_EXCLUDED', message: '모든 모듈이 제외되어 확정할 수 없습니다.', retryable: false, details: null, traceId: 'mock-aplus-confirm' } },
      { status: 409 },
    );
  }
  const checkMode = readKey(APLUS_CHECK_MOCK_FLAG_KEY);
  if ((checkMode === 'missing' || checkMode === 'empty') && mockCheckPhase === 'before') {
    const slotIds = current().modules.filter((m) => m.bucket === 'include').flatMap((m) => m.texts.map((t) => t.textSlotId));
    mockCheckPhase = checkMode === 'missing' ? 'registered' : 'done';
    mockCheckGets = 0;
    const details =
      checkMode === 'missing'
        ? { reason: 'check_not_settled', blocks: slotIds.map((id) => ({ blockId: id, state: 'in_progress' })), registeredBlockIds: slotIds }
        : { reason: 'check_not_settled', blocks: [], registeredBlockIds: [] };
    return HttpResponse.json({ error: { code: 'INVALID_STATE', message: '규칙 검사가 끝나지 않았습니다.', retryable: false, details, traceId: 'mock-aplus-confirm' } }, { status: 409 });
  }
  const requiredEmpty = /^required-empty:(\d+)$/.exec(readKey(APLUS_LIVE_CONFIRM_FLAG_KEY) ?? '');
  if (requiredEmpty) {
    try {
      window.sessionStorage.removeItem(APLUS_LIVE_CONFIRM_FLAG_KEY);
    } catch {
      // 무시
    }
    return HttpResponse.json(
      {
        error: {
          code: 'INVALID_STATE',
          message: '비어 있는 필수 칸이 있어 확정할 수 없습니다.',
          retryable: false,
          details: { reason: 'aplus_required_slots_empty', textSlotIds: [Number(requiredEmpty[1])] },
          traceId: 'mock-aplus-confirm',
        },
      },
      { status: 409 },
    );
  }
  if (readKey(APLUS_LIVE_CONFIRM_FLAG_KEY) === 'invalid-state') {
    try {
      window.sessionStorage.removeItem(APLUS_LIVE_CONFIRM_FLAG_KEY);
    } catch {
      // 무시
    }
    return HttpResponse.json(
      { error: { code: 'INVALID_STATE', message: '확정할 수 없는 상태입니다.', retryable: false, details: null, traceId: 'mock-aplus-confirm' } },
      { status: 409 },
    );
  }
  return null;
}

/**
 * A+ 최종 렌더 산출물(Mock) — 포함 모듈당 970×300 PNG 한 장을 표시 순서대로(BE #201 회신 ④의 모양만 흉내 낸다 · 실제 렌더 결과가 아니다).
 * 원본 N6 Mock 의 렌더 완료 · 실패 흐름(/tasks)을 그대로 쓰고, 완료 뒤 /deliverables 의 deliverables 만 이 목록으로 바꾼다.
 */
export function mockAplusDeliverables(): ApiDeliverable[] | null {
  if (mockAplusLiveMode() !== 'enabled') return null;
  return current()
    .modules.filter((m) => m.bucket === 'include')
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map((m, i) => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="970" height="300" viewBox="0 0 970 300"><rect width="970" height="300" fill="#f7f1e8"/><text x="40" y="60" font-family="sans-serif" font-size="22" fill="#707070">Mock A+ module ${i + 1} · ${m.template} · 970×300</text></svg>`;
      return {
        id: 9900 + i,
        sourceImageId: null,
        usageType: 'detail',
        imageUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
        format: 'PNG',
        colorSpace: 'RGB',
        fileSize: null,
        renderStatus: 'done',
        validationResult: null,
      } satisfies ApiDeliverable;
    });
}

const err = (status: number, code: string, message: string, details: unknown = null) =>
  HttpResponse.json({ error: { code, message, retryable: false, details, traceId: 'mock-aplus' } }, { status });

async function idempotent(operation: string, targetId: number, key: string | null, body: unknown, apply: () => Response): Promise<Response> {
  const fingerprint = mockRequestFingerprint(targetId, body);
  if (key) {
    const found = idempotency.lookup(operation, MOCK_JOB_ID, key, fingerprint);
    if (found.kind === 'replay') {
      if (takeMockSaveDrop()) return HttpResponse.error();
      return HttpResponse.json(found.record.body as Record<string, unknown>, { status: found.record.status, headers: { 'Idempotent-Replayed': 'true' } });
    }
    if (found.kind === 'duplicate') return err(409, 'DUPLICATE', 'Idempotency-Key was used for a different request', { reason: 'idempotency_key_reused' });
  }
  const response = apply();
  if (key && response.status >= 200 && response.status < 300) {
    idempotency.save(operation, MOCK_JOB_ID, key, { fingerprint, status: response.status, body: await response.clone().json() });
    // 반영 · 기록한 뒤 응답만 잃는다(연결 끊김) — 결과 불명
    if (takeMockSaveDrop()) return HttpResponse.error();
  }
  return response;
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

type MockLayout = { box: { x: number; y: number; w: number; h: number } | null; fontScale: number | null };
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const inCanvas = (b: { x: number; y: number; w: number; h: number }) => b.x >= 0 && b.y >= 0 && b.w > 0 && b.h > 0 && b.x + b.w <= 970 && b.y + b.h <= 300;

/** 저장값 + 요청 → 새 저장값(둘 다 없으면 null). 형식 오류면 'invalid'(422) */
function mergeMockLayout(saved: MockLayout | null, patch: unknown): MockLayout | null | 'invalid' {
  if (patch === null) return null;
  if (typeof patch !== 'object' || Array.isArray(patch)) return 'invalid';
  const p = patch as Record<string, unknown>;
  const keys = Object.keys(p);
  if (keys.length === 0 || keys.some((k) => k !== 'box' && k !== 'fontScale')) return 'invalid';
  const base: MockLayout = saved ?? { box: null, fontScale: null };
  let box = base.box;
  if ('box' in p) {
    const b = p.box as Record<string, unknown> | null;
    if (b === null) box = null;
    else if (typeof b === 'object' && isNum(b.x) && isNum(b.y) && isNum(b.w) && isNum(b.h) && Object.keys(b).length === 4) box = { x: b.x, y: b.y, w: b.w, h: b.h };
    else return 'invalid';
  }
  let fontScale = base.fontScale;
  if ('fontScale' in p) {
    if (p.fontScale === null) fontScale = null;
    // 현행 서버는 1.0 을 null 로 정규화한다. C-1 스위치(pixlate:test:aplus-c1 = on)면 1.0 도 셀러 값으로 남긴다
    else if (isNum(p.fontScale) && p.fontScale > 0) fontScale = p.fontScale === 1 && !isMockSwitchOn(APLUS_SLOT_C1_MOCK_FLAG_KEY) ? null : p.fontScale;
    else return 'invalid';
  }
  return box === null && fontScale === null ? null : { box, fontScale };
}

const MOCK_SIGNED_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800"><rect width="1200" height="800" fill="#cddce8"/></svg>';

export const aplusLiveHandlers = [
  // 서명 URL Mock 이미지 — 만료된 서명은 403
  http.get('/__mock-signed/:name', ({ request }) => {
    const mode = readKey(APLUS_SIGNED_MOCK_FLAG_KEY);
    const sig = Number(new URL(request.url).searchParams.get('sig'));
    if (mode === 'expired' || (mode === 'rotate' && sig <= 1)) return new HttpResponse('expired', { status: 403 });
    return new HttpResponse(MOCK_SIGNED_SVG, { status: 200, headers: { 'content-type': 'image/svg+xml' } });
  }),
  http.get('/jobs/:jobId/aplus', ({ params }) => {
    if (params.jobId !== MOCK_JOB_ID) return err(404, 'NOT_FOUND', 'job not found');
    if (mockAplusLiveMode() !== 'enabled') return HttpResponse.json({ resultId: null, omittedPositions: [], modules: [] });
    return HttpResponse.json(withMockSigned(withMockCheck(withMockRender(withMockAutoResult(current())))));
  }),

  http.patch('/jobs/:jobId/aplus/text-slots/:textSlotId', async ({ params, request }) => {
    if (params.jobId !== MOCK_JOB_ID || mockAplusLiveMode() !== 'enabled') return err(404, 'NOT_FOUND', 'not found');
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const allowed = new Set(['text', 'revision', 'layoutAdjust']);
    if (!body || !isInt(body.revision) || Object.keys(body).some((k) => !allowed.has(k)) || (!('text' in body) && !('layoutAdjust' in body)) || ('text' in body && typeof body.text !== 'string')) {
      return err(422, 'VALIDATION_ERROR', 'invalid body');
    }
    const id = Number(params.textSlotId);
    return idempotent('aplusTextSlotPatch', id, request.headers.get('Idempotency-Key'), body, () => {
      const t = current().modules.flatMap((m) => m.texts).find((x) => x.textSlotId === id);
      if (!t) return err(404, 'NOT_FOUND', 'text slot not found');
      if (body.revision !== t.revision) return err(409, 'REVISION_CONFLICT', 'revision conflict', { current: t });
      // 배치(D6) — 생략 = 유지 · null = 전부 해제 · 안쪽 키 생략 = 유지 · 안쪽 null = 그 값 해제 · fontScale 1.0 = null · 최종 셀러 상자가 캔버스 밖이면 400
      let layout = t.layoutAdjust as MockLayout | null;
      if ('layoutAdjust' in body) {
        const next = mergeMockLayout(layout, body.layoutAdjust);
        if (next === 'invalid') return err(422, 'VALIDATION_ERROR', 'invalid layoutAdjust');
        if (next !== null && next.box !== null && !inCanvas(next.box)) {
          return err(400, 'VALIDATION_ERROR', 'box out of canvas', { fields: [{ loc: ['body', 'layoutAdjust', 'box'], msg: 'out of canvas' }] });
        }
        layout = next;
      }
      const textChanged = 'text' in body && body.text !== t.text;
      if (!textChanged && JSON.stringify(layout) === JSON.stringify(t.layoutAdjust)) return HttpResponse.json({ textSlot: withMockAuto(t), rerenderTaskId: null });
      if (textChanged) {
        t.text = body.text as string;
        t.edited = true;
        mockAutoLineBreakCleared.add(t.textSlotId);
      }
      t.layoutAdjust = layout;
      t.revision += 1;
      return HttpResponse.json({ textSlot: withMockAuto(t), rerenderTaskId: null });
    });
  }),

  http.patch('/jobs/:jobId/aplus/modules/:moduleId', async ({ params, request }) => {
    if (params.jobId !== MOCK_JOB_ID || mockAplusLiveMode() !== 'enabled') return err(404, 'NOT_FOUND', 'not found');
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || !isInt(body.revision) || (body.action !== 'exclude' && body.action !== 'restore') || Object.keys(body).some((k) => k !== 'action' && k !== 'revision')) {
      return err(422, 'VALIDATION_ERROR', 'invalid body');
    }
    const id = Number(params.moduleId);
    return idempotent('aplusModulePatch', id, request.headers.get('Idempotency-Key'), body, () => {
      const m = current().modules.find((x) => x.moduleId === id);
      if (!m) return err(404, 'NOT_FOUND', 'module not found');
      if (body.revision !== m.revision) return err(409, 'REVISION_CONFLICT', 'revision conflict', { current: m });
      const target = body.action === 'exclude' ? 'exclude' : 'include';
      if (m.bucket !== target) {
        m.bucket = target;
        m.revision += 1;
      }
      return HttpResponse.json(m);
    });
  }),
];
