import { createMockIdempotencyStore, mockRequestFingerprint } from '@/lib/mock-api/idempotency-store';
import { http, HttpResponse, passthrough } from 'msw';

import type {
  JobCurrentStep,
  Section as LegacySection,
  SectionBucket,
} from '@/lib/api/types';
import {
  MOCK_JOB_ID,
  mockSectionsResponse,
  mockN6Deliverables,
  mockN6Components,
  mockN6Validation,
} from '@/lib/mock-api/fixtures';
import {
  mockN5Job,
  mockN5Blocks,
  mockN5PreviewSections,
  buildMockN5Preview,
  type MockN5PreviewSection,
} from '@/lib/mock-api/n5-fixtures';
import {
  applyN3CardVariant,
  applyN5CleanBlock,
  applyN5ErrorBlocks,
  applyN5BoundaryDeadlockBlock,
  applyN5OverlapBlock,
  getN5ErrorFailedItems,
  n5ErrorTranslationRecovered,
  getProcessingErrorScenarioStep,
  isN3CardVariantsScenario,
  isN3ChannelPolicyScenario,
  applyN3ChannelPolicyVariant,
  isN5CleanScenario,
  isN5ErrorScenario,
  isN5BoundaryDeadlockScenario,
  isN5OverlapScenario,
  n5ErrorRestoredSectionDetail,
  n5ErrorRestoredSectionListItem,
  recheckMockTextSignals,
} from '@/lib/mock-api/n5-error-fixtures';
import { isTypesetQaUrl } from '@/lib/n5/typeset-render-model';
import {
  MOCK_N5_PREPARING_SECTION_IDS,
  MOCK_N5_RENDERER,
  N5_PREVIEW_SCENARIO_SECTION_ID,
  buildMockPreviewRenderFields,
  buildMockRenderInput,
  getMockPreviewScenarioState,
  getN5PreviewScenario,
  mockInputFingerprint,
  type MockN5SectionRender,
} from '@/lib/mock-api/n5-preview-render';
import { mockLibraryCards } from '@/lib/mock-api/library-fixtures';
import { mockMasterChannelSpecs, mockMasterCountries, mockMasterLanguages } from '@/lib/mock-api/master-fixtures';
import {
  applyMockLayoutPatch,
  clearsMockLegacyBox,
  isMockBoxInSection,
  isSameMockLayout,
  parseMockLayoutPatch,
  withMockLegacyBox,
} from '@/lib/mock-api/n5-layout-adjust';
import { mockMasterCategories } from '@/lib/mock-api/category-fixtures';
import { authHandlers } from './auth-handlers';
import { m2BrandHandlers } from './m2-brand-handlers';
import { aplusLiveHandlers, mockAplusChannelRejection, mockAplusChannelRow, mockAplusConfirmRejection, mockAplusDeliverables, mockAplusJobOverride } from './aplus-live-handlers';
import type { ApiJob, ApiJobAsyncTaskItem, ApiTextBlock } from '@/lib/api/n5-schema';
import type { ApiAcceptedTask, ApiAnalysisProgress, ApiJobPatch, ApiSourceImageUploadResult } from '@/lib/api/job-schema';
import type {
  ApiExcludedStage,
  ApiExclusionReason,
  ApiSection,
  ApiSectionList,
  ApiSectionVerdict,
  ApiSourceImage,
} from '@/lib/api/n3-schema';
import type { ApiDeliverableList, ApiExportResponse, ApiLibraryCard } from '@/lib/api/n6-schema';

// ─────────────────────────────────────────────
// Mock 인메모리 상태
//
// fixture 원본 직접 변경을 막기 위해 별도 Map/변수로 관리합니다.
// HMR·새로고침 시 초기값으로 리셋되는 것은 Mock 환경에서 허용합니다.
// ─────────────────────────────────────────────

/**
 * 섹션 bucket 상태 — N3 구 계약(GET/PATCH /api/jobs/:jobId/sections, 문자열
 * sectionId)만 쓴다. N5 v3.4.2(GET /jobs/:jobId/preview, POST .../confirm)는
 * 이 상태를 전혀 읽지 않는다 — mockN5PreviewSections(숫자 sectionId, N3와
 * 완전히 분리된 별도 fixture)를 쓴다(7단계에서 확인). N3에서 섹션을
 * 제외해도 N5의 전체 제외(ALL_SECTIONS_EXCLUDED) 판정에는 영향이 없다 — 실제
 * 백엔드가 같은 섹션 엔티티를 공유하는지는 별개이며, 이 mock 구조가 그 계약을
 * 대신 보증하지 않는다.
 * excludedStage: 어느 단계에서 제외됐는지 — N3 / N5 / null
 */
const sectionState = new Map<string, {
  bucket: SectionBucket;
  exclusionReason: string | null;
  excludedStage: JobCurrentStep | null;
}>(
  mockSectionsResponse.sections.map(s => [
    s.sectionId,
    { bucket: s.bucket, exclusionReason: s.exclusionReason, excludedStage: s.excludedStage },
  ])
);

/**
 * N5 프리뷰 섹션의 현재 bucket/excludedStage — SEC-03(N3·N5 공용 PATCH)이 숫자 id 501~505
 * 를 받으면 이 목록을 바꾸고, GET /preview 와 confirm 의 전 섹션 제외 검사가 이 목록을 읽는다.
 * 위 sectionState(N3 fixture, 1~5)와 id 가 겹치지 않아 서로 영향을 주지 않는다.
 */
let n5PreviewSectionState: MockN5PreviewSection[] = mockN5PreviewSections.map((s) => ({ ...s }));

/**
 * 섹션 revision(N3 fixture 1~5 · N5 프리뷰 501~505 공용, 시작 1) — 섹션 PATCH 가 실제로 바꿀 때만 +1(같은 상태 요청은 그대로).
 * GET /sections · /preview 와 PATCH 응답이 같은 값을 낸다
 */
const mockSectionRevisions = new Map<number, number>();
const sectionRevisionOf = (sectionId: number) => mockSectionRevisions.get(sectionId) ?? 1;

/** 블록 · 섹션 PATCH 멱등 기록(lib/mock-api/idempotency-store.ts) */
const mockIdempotency = createMockIdempotencyStore();
/**
 * ?mockSave=drop-first — 키가 있는 첫 블록·섹션 PATCH 를 서버에 반영·기록한 뒤 응답만 잃는다(네트워크 오류).
 * 같은 키·같은 본문 재전송이 최초 응답 재생(Idempotent-Replayed: true)을 받는 흐름을 E2E 로 본다
 */
let mockSaveDropFired = false;
function isMockSaveDropScenario(referrer: string): boolean {
  try {
    return new URL(referrer).searchParams.get('mockSave') === 'drop-first';
  } catch {
    return false;
  }
}

/** 저장 공통 — 키가 있으면 같은 요청은 최초 응답 재생, 다른 요청은 409 DUPLICATE. 2xx 만 기록한다 */
async function withMockIdempotency(
  input: { operation: 'blockPatch' | 'sectionPatch'; jobId: string; targetId: number; key: string | null; body: unknown; referrer: string },
  apply: () => Promise<Response> | Response,
): Promise<Response> {
  const { operation, jobId, targetId, key, body, referrer } = input;
  if (key != null && !/^[!-~]{1,128}$/.test(key)) {
    return n5LayoutError(422, 'VALIDATION_ERROR', 'invalid Idempotency-Key', { fields: [{ loc: ['header', 'Idempotency-Key'], msg: 'invalid' }] });
  }
  const fingerprint = mockRequestFingerprint(targetId, body);
  if (key) {
    const found = mockIdempotency.lookup(operation, jobId, key, fingerprint);
    if (found.kind === 'replay') {
      return HttpResponse.json(found.record.body as Record<string, unknown>, { status: found.record.status, headers: { 'Idempotent-Replayed': 'true' } });
    }
    if (found.kind === 'duplicate') {
      return n5LayoutError(409, 'DUPLICATE', 'Idempotency-Key was used for a different request', { reason: 'idempotency_key_reused' });
    }
  }
  const response = await apply();
  if (key && response.status >= 200 && response.status < 300) {
    const saved = await response.clone().json();
    mockIdempotency.save(operation, jobId, key, { fingerprint, status: response.status, body: saved });
    if (isMockSaveDropScenario(referrer) && !mockSaveDropFired) {
      mockSaveDropFired = true;
      return HttpResponse.error();
    }
  }
  return response;
}

/** N5 프리뷰 섹션 → SEC-03 응답 Section. 이 fixture 에 없는 판정·bbox 정보는 null/빈 배열로 둔다. */
function toWireN5Section(section: MockN5PreviewSection): ApiSection {
  const displayTop = buildMockN5Preview(n5PreviewSectionState).sections.find((s) => s.id === section.id)?.displayTop ?? null;
  return {
    id: section.id,
    sectionOrder: section.sectionOrder,
    sourceImageId: section.sourceImageId,
    topOffset: null,
    displayTop,
    height: section.height,
    bbox: null,
    category: null,
    bucket: section.bucket,
    exclusionReason: null,
    excludedStage: section.excludedStage,
    inpaintStatus: null,
    warningBadge: null,
    verdicts: [],
    signals: [],
    revision: sectionRevisionOf(section.id),
  };
}

/**
 * 2단계(API 계약 정합화): fixture 내부 문자열 id('sec_01', 'src_mock_001')를
 * 실제 계약이 요구하는 숫자 id로 바꾼다. fixtures.ts(N5와 공유)는 건드리지
 * 않고 이 handler 응답을 조립하는 시점에서만 변환한다 — 같은 문자열은
 * 항상 같은 숫자로 매핑되므로(끝자리 숫자 추출) 세션 내내 안정적이다.
 */
function toNumericId(id: string): number {
  const digits = id.match(/\d+/)?.[0];
  return digits ? Number(digits) : 0;
}

/**
 * 실제 SectionVerdict 계약({id, basisArticle, reason, ...})으로 변환한다.
 * legacy fixture의 verdict.basis(표시용 한 줄)는 근거 설명에 가까우므로
 * reason에 담고, basisArticle(조문 식별자)은 이 fixture에 없어 null이다.
 */
function toWireVerdict(verdict: LegacySection['verdicts'][number]): ApiSectionVerdict {
  return {
    id: toNumericId(verdict.verdictId),
    verdictStatus: verdict.verdictStatus,
    verdictType: verdict.verdictType,
    problemText: verdict.problemText,
    alternativeExpression: verdict.alternativeExpression,
    basisArticle: null,
    evidenceUrl: verdict.evidenceUrl,
    reason: verdict.basis,
  };
}

/**
 * legacy fixture Section + 현재 bucket/exclusionReason/excludedStage 상태 →
 * 실제 Section 계약. bbox는 {x,y,width,height} → {x,y,w,h}로 필드명이
 * 다르다. topOffset/displayTop/height/category/inpaintStatus/signals는 이
 * fixture·N3 화면 어느 쪽도 아직 쓰지 않아 null/빈 배열로 둔다(임의 값을
 * 지어내지 않는다는 원칙에 따라 "모른다"를 null로 표현).
 */
function toWireSection(
  sec: LegacySection,
  bucket: SectionBucket,
  exclusionReason: string | null,
  excludedStage: JobCurrentStep | null,
): ApiSection {
  return {
    id: toNumericId(sec.sectionId),
    sectionOrder: sec.sectionOrder,
    sourceImageId: toNumericId(sec.sourceImageId),
    topOffset: null,
    displayTop: null,
    height: null,
    bbox: { x: sec.bbox.x, y: sec.bbox.y, w: sec.bbox.width, h: sec.bbox.height },
    category: null,
    bucket,
    exclusionReason: exclusionReason as ApiExclusionReason | null,
    excludedStage: excludedStage as ApiExcludedStage | null,
    inpaintStatus: null,
    warningBadge: sec.warningBadge,
    verdicts: sec.verdicts.map(toWireVerdict),
    signals: [],
    revision: sectionRevisionOf(toNumericId(sec.sectionId)),
  };
}

/**
 * N1 source-images mock (x-screen: N1, N3 재사용 가능). fileUrl은 presigned
 * 계약을 흉내내 기존 정적 fixture 이미지 경로를 그대로 쓴다 — 아직 어떤
 * 화면도 이 값을 소비하지 않는다(N1/N3 UI 연결은 이번 단계 범위 밖).
 */
const mockN3SourceImages: ApiSourceImage[] = [
  {
    id: 1,
    uploadOrder: 1,
    imageType: 'detail',
    fileUrl: '/mock/n3/section-1000x1360.png',
    width: 1000,
    height: 1300,
    createdAt: new Date('2026-09-01T00:00:00Z').toISOString(),
  },
  {
    id: 2,
    uploadOrder: 2,
    imageType: 'detail',
    fileUrl: '/mock/n3/section-830x3225.png',
    width: 1000,
    height: 1100,
    createdAt: new Date('2026-09-01T00:00:00Z').toISOString(),
  },
];

/**
 * job 진행 상태(N1~N6 공용, ApiJob 그대로). mockN5Job(원본 fixture)이 가진
 * productName/brandId/targetCountry 등 N5 표시용 필드는 그대로 씨드하되,
 * currentStep/userFacingStatus/status만 "방금 분석이 시작된" 값으로 덮어써서
 * 시작한다 — mockN5Job 원본은 N5 화면을 독립적으로 만들던 시절 currentStep을
 * 'N5'로 고정해 뒀던 값이라, 그대로 쓰면 새 job이 생성되자마자 이미 N5에
 * 있는 것처럼 보인다(N1→N6 전체 경로를 검증하려는 오늘 작업과 모순).
 * analyze/sections-proceed/confirm 성공 시 이 값만 갱신한다 — N3(구
 * mockJobState)와 N5(구 n5JobState) 각자 따로 있던 진행 상태를 오늘 하나로
 * 합쳤다(같은 job의 currentStep이 두 소스에서 다르게 답하는 걸 막기 위함).
 *
 * N1('/jobs/new')에서 '/jobs/:jobId'로의 첫 진입은 Next dev 서버가 실제
 * full page load를 낸다(해당 동적 라우트를 그 세션에서 처음 컴파일할 때의
 * dev 전용 동작 — 실측: page.on('load')가 실제로 두 번째 발생한다). 그
 * 순간 MSW Service Worker의 모듈(top-level let 전부, jobState 포함)이
 * 다시 초기화되므로, POST /jobs/:jobId/analyze가 이미 성공시킨 N2 전환이
 * 그 직후 지워질 수 있다. 그래서 리셋 기준값 자체를 draft/N1이 아니라
 * "분석 시작 직후"(N2/processing/analyzing)로 잡는다 — analyze 엔드포인트
 * 자체는 그대로 두고 N1이 실제로 호출한다(멱등하게 같은 값을 다시 확정할
 * 뿐이니 무해하다). 이 개발 서버 특성과 무관한 실제 배포 환경에서는
 * analyze 호출이 여전히 유일한 N1→N2 전환 경로다.
 */
let jobState: ApiJob = { ...mockN5Job, currentStep: 'N2', userFacingStatus: 'analyzing', status: 'processing' };

/** N2 진행 polling 카운터. jobState.currentStep이 N2로 바뀔 때마다 0으로 리셋한다. */
let jobProcessingPollCount = 0;

/**
 * N4 진행 polling index — N2의 jobProcessingPollCount(N2_DEFAULT_SCHEDULE 인덱스)와
 * 다르게 N4는 실제 계약(inpaint→translate→verify→render) 4단계를 순서대로
 * 최소 한 번씩 지나가야 해서 별도 카운터를 둔다. N4_POLL_SCHEDULE의 인덱스다.
 */
let n4PollIndex = 0;

function resetJobState() {
  jobState = { ...mockN5Job, currentStep: 'N2', userFacingStatus: 'analyzing', status: 'processing' };
  jobProcessingPollCount = 0;
  n4PollIndex = 0;
  n6LatestRenderTaskId = null;
  n6RenderTaskState.clear();
  n6RenderSnapshots.clear();
  n6ExportArtifactState.clear();
  mockJobSavedAt = null;
  n5PreviewSectionState = mockN5PreviewSections.map((s) => ({ ...s }));
  mockSectionRevisions.clear();
  mockIdempotency.clear();
  mockSaveDropFired = false;
}

/**
 * M1 보관함 — 흐름 job(jobState)이 POST /jobs/:jobId/save로 저장된 시각.
 * GET /library가 저장 응답과 같은 savedAt을 돌려주도록 보관한다.
 */
let mockJobSavedAt: string | null = null;

/** 흐름 job → LibraryCard 투영. POST /save 응답과 GET /library가 같은 모양을 쓴다. */
function buildMockLibraryCardFromJobState(savedAt: string | null): ApiLibraryCard {
  return {
    jobId: jobState.id,
    brandId: jobState.brandId,
    productName: jobState.productName ?? null,
    brandName: null,
    targetCountry: jobState.targetCountry ?? null,
    targetLanguage: jobState.targetLanguage ?? null,
    specType: jobState.specType,
    thumbnailUrl: mockN6Deliverables[0]?.imageUrl ?? null,
    savedAt,
  };
}

/**
 * N5 실제 계약(v3.4.2) 블록 상태. mockN5Blocks(원본 fixture) 직접 변경을
 * 막기 위해 별도 Map으로 복제해 관리한다 — PATCH가 이 Map만 갱신한다.
 */
const n5BlockState = new Map<number, ApiTextBlock>(mockN5Blocks.map((b) => [b.id as number, { ...b }]));

/**
 * 현재 미해결 경고 집합 — 모든 block의 signals[]를 {blockId, code}로 펼친
 * 것. confirm의 acknowledgedWarnings와 정확히 같아야 한다(달라지면 409
 * INVALID_STATE). 번역문 PATCH 는 새 번역문으로 글 기반 signal 을 다시 검사한다(recheckMockTextSignals —
 * 실서버 PATCH 응답 block 이 해결된 signal 을 빼는 것과 같은 의미). FE의 buildAcknowledgedWarnings가 매 확정
 * 시점에 같은 소스(최신 block.signals)에서 다시 계산해 보내므로 정상 흐름에서는 항상 일치한다.
 */
function computeCurrentN5Warnings(blocks: Iterable<ApiTextBlock> = n5BlockState.values()): { blockId: number; code: string }[] {
  const warnings: { blockId: number; code: string }[] = [];
  for (const block of blocks) {
    for (const signal of block.signals ?? []) {
      if (block.id != null && signal.code != null) {
        warnings.push({ blockId: block.id, code: signal.code });
      }
    }
  }
  return warnings;
}

function n5WarningSetsMatch(
  a: { blockId: number; code: string }[],
  b: { blockId: number; code: string }[],
): boolean {
  const key = (w: { blockId: number; code: string }) => `${w.blockId}:${w.code}`;
  const setA = new Set(a.map(key));
  const setB = new Set(b.map(key));
  if (setA.size !== setB.size) return false;
  for (const k of setA) if (!setB.has(k)) return false;
  return true;
}

/**
 * ?mockScenario=n5-layout-legacy — 9112 는 layoutAdjust null 이지만 렌더 입력에 legacy 박스가 적용된 상태로 시작한다(server PR #116 대비).
 * legacy 박스는 Mock 내부 상태다. /blocks 에는 싣지 않고 /preview renderInput·지문 계산에만 쓴다(lib/mock-api/n5-layout-adjust.ts).
 */
const N5_LEGACY_LAYOUT_SEED: ReadonlyMap<number, { x: number; y: number; w: number; h: number }> = new Map([[9112, { x: 120, y: 340, w: 420, h: 80 }]]);
const n5LegacyLayoutBox = new Map<number, { x: number; y: number; w: number; h: number }>();
let n5LegacyLayoutSeeded = false;
function seedN5LegacyLayout(referrer: string) {
  if (n5LegacyLayoutSeeded) return;
  try {
    if (new URL(referrer).searchParams.get('mockScenario') !== 'n5-layout-legacy') return;
  } catch {
    return;
  }
  n5LegacyLayoutSeeded = true;
  for (const [blockId, box] of N5_LEGACY_LAYOUT_SEED) n5LegacyLayoutBox.set(blockId, box);
}

/** 렌더 입력 계산용 블록 — legacy 박스가 남아 있으면 적용값으로 얹는다 */
function getN5RenderBlocksFromState(referrer = ''): ApiTextBlock[] {
  return getN5BlocksFromState(undefined, referrer).map((block) => withMockLegacyBox(block, n5LegacyLayoutBox.get(block.id as number)));
}

/**
 * ?mockScenario 별 블록 overlay. GET /blocks 와 PATCH /blocks/:id 응답이 같은 표현을 쓰도록 한 곳에서 고른다 —
 * 실서버는 PATCH 응답 block 과 이후 GET /blocks 가 같은 표현이다(PATCH 응답만 원본 state 를 주면 n5-clean 에서 지운 signal 이 되살아난다)
 */
function getN5ScenarioBlockOverlay(referrer: string): ((block: ApiTextBlock) => ApiTextBlock) | null {
  return isN5ErrorScenario(referrer)
    ? applyN5ErrorBlocks
    : isN5OverlapScenario(referrer)
      ? applyN5OverlapBlock
      : isN5CleanScenario(referrer)
        ? applyN5CleanBlock
        : isN5BoundaryDeadlockScenario(referrer)
          ? applyN5BoundaryDeadlockBlock
          : null;
}

function getN5BlocksFromState(sectionId?: number, referrer = ''): ApiTextBlock[] {
  seedN5LegacyLayout(referrer);
  const overlay = getN5ScenarioBlockOverlay(referrer);
  const all = [...n5BlockState.values()].map((b) => (overlay ? overlay(b) : b));
  return sectionId != null ? all.filter((b) => b.sectionId === sectionId) : all;
}

/**
 * N5 재렌더 task 인메모리 상태. PATCH 성공 시 task 하나가 생긴다.
 * pollCount>=2가 되면 done(또는 trans1에 "실패유도"가 포함돼 있으면 failed)
 * 처리한다 — 실제 2초 polling 몇 번만에 끝나는 모습을 mock에서도 재현하기
 * 위함이다. done 시점에 overflow/autoAdjust를 그제서야 갱신한다(계약: 재렌더
 * 전까지는 이전 값을 유지).
 */
let n5TaskIdCounter = 90000;
const n5TaskState = new Map<number, { blockId: number; pollCount: number; createdAt?: number }>();

// ─────────────────────────────────────────────
// 실패 작업 재시도(API-JOB-06 POST /jobs/{jobId}/tasks/{taskId}/retry) — 실제 BE 처럼 새 시도 행(새 taskId)을 만든다.
// 재시도한 원래 실패 task 는 이력이 되어 /tasks·시나리오 실패에 다시 나오지 않는다. 재시도 시도는 「실패유도」 규칙을 타지 않고 끝난다.
// ─────────────────────────────────────────────
/** 재시도된 원래 실패 task */
const n5RetriedTaskIds = new Set<number>();
/** 재시도로 만든 render 시도 — 「실패유도」 번역문이어도 성공으로 끝난다 */
const n5RenderRetryTaskIds = new Set<number>();
/** 재시도로 만든 translate 시도(taskId → blockId·진행) */
const n5TranslateRetryState = new Map<number, { blockId: number; pollCount: number }>();

// ─────────────────────────────────────────────
// N5 /preview 렌더 입력·시도·결과(server PR #108 계약 모양, lib/mock-api/n5-preview-render.ts)
// 섹션마다 현재 시도(attempt)와 채택 결과(result)를 둔다. 블록 저장이 시도를 만들고, /tasks 의 그 task 가 끝나면 결과로 채택한다.
// ─────────────────────────────────────────────

/** 입력 준비 중 — 504 는 번역이 빈 블록(번역 재시도 대기)이 남아 있는 동안 준비 중이다 */
function isMockSectionPreparing(sectionId: number): boolean {
  if (!MOCK_N5_PREPARING_SECTION_IDS.has(sectionId)) return false;
  return [...n5BlockState.values()].some((b) => b.sectionId === sectionId && b.sourceKo && !b.trans1);
}

function mockSectionFingerprint(section: { id: number; width: number; height: number }, referrer = ''): string {
  return mockInputFingerprint(buildMockRenderInput(section, getN5RenderBlocksFromState(referrer)));
}

const n5SectionRenderState = new Map<number, MockN5SectionRender>(
  mockN5PreviewSections.map((section) => {
    if (section.bucket === 'exclude' || isMockSectionPreparing(section.id) || section.renderedUrl == null) {
      return [section.id, { result: null, attempt: null }];
    }
    const taskId = 81000 + section.id;
    return [
      section.id,
      {
        result: { taskId, inputFingerprint: '', rendererId: MOCK_N5_RENDERER.rendererId },
        attempt: { taskId, status: 'done', errorCode: null, retryable: false },
      },
    ];
  }),
);

// ─────────────────────────────────────────────
// ?mockRender=supersede|supersede-cancelled — 실제 BE 처럼 같은 섹션의 새 저장이 진행 중인 앞선 미리보기 시도를 대체한다.
//   supersede           앞선 task 는 /tasks 에서 사라진다(계약: JOB-05 는 cancelled 항목 제외)
//   supersede-cancelled 앞선 task 는 /tasks 에 cancelled 로 남는다
// 이 모드에서는 시도가 조회 횟수가 아니라 경과 시간으로 진행한다(서버 시간 흐름 흉내) — /tasks 를 polling 하지 않아도
// /preview 조회만으로 끝난 시도를 볼 수 있고, 이어지는 같은 섹션 저장이 아직 진행 중인 앞선 시도를 실제로 대체한다.
// ?mockRenderHold=<sectionId,...> — 그 섹션의 현재 시도를 running 에 붙잡는다(주소에서 빼면 이어서 끝난다).
// 기본 Mock 동작은 바꾸지 않는다 — 회귀 시나리오에서만 켠다.
// ─────────────────────────────────────────────
type MockRenderMode = { supersede: 'remove' | 'cancel' | null; holdSectionIds: ReadonlySet<number> };
function getMockRenderMode(referrer: string): MockRenderMode {
  try {
    const params = new URL(referrer).searchParams;
    const value = params.get('mockRender');
    const hold = (params.get('mockRenderHold') ?? '').split(',').map(Number).filter((id) => Number.isInteger(id) && id > 0);
    return { supersede: value === 'supersede' ? 'remove' : value === 'supersede-cancelled' ? 'cancel' : null, holdSectionIds: new Set(hold) };
  } catch {
    return { supersede: null, holdSectionIds: new Set() };
  }
}
/** supersede-cancelled 로 대체된 앞선 task(taskId → blockId) */
const n5CancelledTaskState = new Map<number, number>();

function isMockRenderHeld(blockId: number, referrer: string): boolean {
  const sectionId = n5BlockState.get(blockId)?.sectionId;
  return sectionId != null && getMockRenderMode(referrer).holdSectionIds.has(sectionId);
}

/** supersede 모드의 시도 진행 시간(ms) — 이만큼 지나면 running, 다음 값이 지나면 끝난다 */
const MOCK_SUPERSEDE_RUNNING_MS = 600;
const MOCK_SUPERSEDE_DONE_MS = 2_500;

/** task 한 걸음 진행 — 기본은 조회 1회당 1, supersede 모드는 경과 시간. 붙잡은 섹션은 running(1)에 머문다 */
function advanceMockTask(task: { blockId: number; pollCount: number; createdAt?: number }, referrer: string) {
  const next = getMockRenderMode(referrer).supersede
    ? (() => {
        const elapsed = Date.now() - (task.createdAt ?? 0);
        return elapsed >= MOCK_SUPERSEDE_DONE_MS ? 2 : elapsed >= MOCK_SUPERSEDE_RUNNING_MS ? 1 : 0;
      })()
    : task.pollCount + 1;
  task.pollCount = isMockRenderHeld(task.blockId, referrer) ? Math.min(next, 1) : next;
}

/** supersede 모드 — /preview 조회만으로도 각 섹션 현재 시도가 진행된다 */
function advanceMockPreviewAttempts(referrer: string) {
  if (!getMockRenderMode(referrer).supersede) return;
  for (const render of n5SectionRenderState.values()) {
    const task = render.attempt ? n5TaskState.get(render.attempt.taskId) : undefined;
    if (task) advanceMockTask(task, referrer);
  }
}

/** 시도의 task 상태를 반영하고, 끝났으면 그때의 입력으로 결과를 채택한다 */
function settleMockSectionRender(sectionId: number, referrer: string): MockN5SectionRender {
  const render = n5SectionRenderState.get(sectionId) ?? { result: null, attempt: null };
  const task = render.attempt ? n5TaskState.get(render.attempt.taskId) : undefined;
  if (!render.attempt || !task || render.attempt.status === 'done' || render.attempt.status === 'failed') return render;
  const block = n5BlockState.get(task.blockId);
  const section = n5PreviewSectionState.find((s) => s.id === sectionId);
  let next: MockN5SectionRender = render;
  if (task.pollCount === 0) next = { ...render, attempt: { ...render.attempt, status: 'pending' } };
  else if (task.pollCount < 2) next = { ...render, attempt: { ...render.attempt, status: 'running' } };
  else if (block?.trans1?.includes('실패유도') && !n5RenderRetryTaskIds.has(render.attempt.taskId))
    next = { ...render, attempt: { ...render.attempt, status: 'failed', errorCode: 'PREVIEW_FAILED', retryable: true } };
  else if (section) {
    next = {
      attempt: { ...render.attempt, status: 'done' },
      result: { taskId: render.attempt.taskId, inputFingerprint: mockSectionFingerprint(section, referrer), rendererId: MOCK_N5_RENDERER.rendererId },
    };
  }
  n5SectionRenderState.set(sectionId, next);
  return next;
}

/** /preview sections 와 같은 시점의 지문 — /blocks 의 sectionInputFingerprint(A)도 이 값을 쓴다 */
function buildMockN5PreviewWithRender(referrer: string) {
  const preview = buildMockN5Preview(n5PreviewSectionState);
  const scenario = getN5PreviewScenario(referrer);
  // 시나리오가 덮은 블록(겹침·signal 등)도 그 응답의 저장 입력으로 본다. legacy 적용 박스도 여기서만 얹는다
  const blocks = getN5RenderBlocksFromState(referrer);
  const errorScenario = isN5ErrorScenario(referrer);
  const blockFingerprintBySection = new Map<number, string | null>();
  const sections = preview.sections.map((section) => {
    let render = settleMockSectionRender(section.id, referrer);
    let preparing = isMockSectionPreparing(section.id);
    let inputError: { code: string; blockIds: number[] } | null = null;
    let blockFingerprint: string | undefined;
    if (scenario && section.id === N5_PREVIEW_SCENARIO_SECTION_ID) {
      ({ render, preparing, inputError, blockFingerprint } = { ...getMockPreviewScenarioState(scenario, render) });
    }
    // n5-errors — JOB-05 실패 item 과 같은 시도(501·505 섹션 렌더 실행 실패 — N4 최초 생성 실패라 이전 결과 없음 / 504 진행 중).
    // 이전 결과가 있는 실패는 N5 재렌더 실패(미리보기 갱신 실패)라 ?mockScenario=n5-preview-update-failed 가 따로 맡는다
    if (errorScenario && section.id === 501 && !n5RetriedTaskIds.has(80001)) render = { result: null, attempt: { taskId: 80001, status: 'failed', errorCode: 'MOCK_FAILED', retryable: true } };
    if (errorScenario && section.id === 504) render = { ...render, attempt: { taskId: 80006, status: 'running', errorCode: null, retryable: false } };
    if (errorScenario && section.id === 505 && !n5RetriedTaskIds.has(80007)) render = { result: null, attempt: { taskId: 80007, status: 'failed', errorCode: 'MOCK_FAILED', retryable: true } };
    const fields = buildMockPreviewRenderFields(section, blocks, render, { preparing, inputError });
    blockFingerprintBySection.set(section.id, blockFingerprint ?? fields.inputFingerprint);
    return { ...section, ...fields, revision: sectionRevisionOf(section.id) };
  });
  return { preview: { ...preview, renderer: MOCK_N5_RENDERER, sections }, blockFingerprintBySection };
}

// ?mockPresign=rotate — 실제 BE 처럼 같은 S3 객체도 /preview 조회마다 새 presigned URL(쿼리 문자열만 다름)을 낸다.
// 객체(asset)는 그대로다 — background.sha256·render.result 는 바뀌지 않는다. 지문(B·C)은 이 쿼리 전에 계산한 값이라 영향이 없다.
let mockPresignSeq = 0;
function withMockPresignRotation<T extends { sections: Array<Record<string, unknown>> }>(preview: T, referrer: string): T {
  try {
    if (new URL(referrer).searchParams.get('mockPresign') !== 'rotate') return preview;
  } catch {
    return preview;
  }
  const seq = ++mockPresignSeq;
  const sign = (url: unknown) => (typeof url === 'string' ? `${url}?X-Amz-Date=mock${seq}` : url);
  return {
    ...preview,
    sections: preview.sections.map((section) => {
      const renderInput = section.renderInput as { section: { background: { url: string } } } | null | undefined;
      return {
        ...section,
        originalUrl: sign(section.originalUrl),
        renderedUrl: sign(section.renderedUrl),
        ...(renderInput
          ? { renderInput: { ...renderInput, section: { ...renderInput.section, background: { ...renderInput.section.background, url: sign(renderInput.section.background.url) } } } }
          : {}),
      };
    }),
  };
}

/** /blocks 응답 블록 — 그 순간의 섹션 입력 지문(A)을 붙인다. 제외·입력 오류·준비 중 섹션은 null */
function withSectionInputFingerprint(blocks: ApiTextBlock[], referrer: string): ApiTextBlock[] {
  const { blockFingerprintBySection } = buildMockN5PreviewWithRender(referrer);
  // layoutAdjust 키는 항상 낸다(Mock = 계약 구현 뒤 모양). 저장 조정이 없으면 null
  return blocks.map((block) => ({
    ...block,
    layoutAdjust: block.layoutAdjust ?? null,
    sectionInputFingerprint: blockFingerprintBySection.get(block.sectionId as number) ?? null,
  }));
}


/**
 * ?mockScenario=n5-layout-fail(배치 저장 거절 — 503 SERVICE_UNAVAILABLE) · n5-layout-conflict(첫 배치 저장 409 REVISION_CONFLICT).
 * 「거절」 시나리오다 — 저장 공통 계약상 503 SERVICE_UNAVAILABLE 은 아무것도 적용하지 않았음을 보장한다. 이전 500 은 계약상 결과 불명(같은 키 재전송 ·
 * 결과 확인 잠금 · 093744e)이라 거절 시나리오의 의미와 맞지 않았다. 결과 불명 흐름은 e2e/save-contract-alignment · n5-translation-save-failure(network)가 본다
 */
function getN5LayoutScenario(referrer: string): 'fail' | 'conflict' | null {
  try {
    const value = new URL(referrer).searchParams.get('mockScenario');
    return value === 'n5-layout-fail' ? 'fail' : value === 'n5-layout-conflict' ? 'conflict' : null;
  } catch {
    return null;
  }
}
let n5LayoutConflictFired = false;

/** 공통 Error 계약 모양 — details 포함(400 fields · 409 reason) */
function n5LayoutError(status: number, code: string, message: string, details: Record<string, unknown> | null) {
  return HttpResponse.json({ error: { code, message, retryable: status >= 500, details, traceId: `mock-trace-${Date.now()}` } }, { status });
}

function n5RevisionConflictResponse(current: ApiTextBlock) {
  return HttpResponse.json(
    {
      error: {
        code: 'REVISION_CONFLICT',
        message: '다른 곳에서 이미 수정되어 저장할 수 없습니다.',
        retryable: false,
        details: { current },
        traceId: `mock-trace-${Date.now()}`,
      },
    },
    { status: 409 },
  );
}

/**
 * N6 렌더 task 인메모리 상태 — job 전체 렌더 1건(unitType='job'). N5
 * confirm이 N6 진입 시 최초 1회 자동 등록한다(API 계약: "최초 렌더는
 * confirm(CFM-04)이 자동 등록"). POST /jobs/:jobId/render(수동 재렌더)는
 * 이미 진행 중인 task가 있으면 새로 만들지 않고 그 taskId를 그대로 돌려준다
 * (계약: "렌더 task upsert·unit당 1행·멱등"). n5TaskState(블록별 재렌더)와
 * 같은 방식으로 pollCount>=2가 되면 done 처리한다 — 실제 2초 polling 몇 번
 * 만에 끝나는 모습을 mock에서도 재현하기 위함이다.
 */
let n6RenderTaskIdCounter = 80000;
let n6LatestRenderTaskId: number | null = null;
/** failure — 이 최종 렌더 실행은 바로 실패로 끝났다(렌더 입력 오류 재현). 실패한 시도는 done 으로 진행하지 않는다 */
const n6RenderTaskState = new Map<number, { pollCount: number; failure?: { errorCode: string; retryable: boolean } }>();
/** N6 렌더 Mock이 끝나는 폴링 횟수 — 진행 모달을 실제로 볼 수 있는 길이다(production과 무관) */
const N6_RENDER_DONE_POLLS = 3;

/**
 * e2e 전용 — 값(배열)이 있으면 새 최종 렌더 실행(confirm 자동 등록 · POST /render 새 실행)마다 앞에서 하나씩 꺼내 결과를 정한다.
 * - 'input-invalid': BE 11/28 제안대로 확정 트랜잭션에서 입력 구성이 실패한다 — 작업 failed · N6, 현재 최종 렌더 task failed ·
 *   errorCode RENDER_INPUT_INVALID · retryable=false(confirm 200 본문의 status 도 failed)
 * - 'boundary-exceeded': BE 제안(정본 미반영)대로 최종 렌더가 이미지 경계 이탈로 실패한다 — errorCode IMAGE_BOUNDARY_EXCEEDED · retryable=false.
 *   같은 입력으로 POST /render 를 다시 보내면 409 RETRY_NOT_ALLOWED(자동 재시도 없음)
 * - 'boundary-exceeded-retryable': 서버 경계 실패 처리를 끈 뒤(12-08 BE · PR #65) 이전에 경계 이탈로 실패한 작업 — 같은 errorCode · retryable=true.
 *   POST /render 를 받는다(다음 단계로 진행)
 * - 'ok': 기본 진행(폴링 3번째에 done)
 * 소진 뒤에는 기본 진행이다.
 */
const MOCK_N6_RENDER_SCRIPT_FLAG = '__pixlateMockN6RenderScript';

type MockN6RenderStep = 'input-invalid' | 'boundary-exceeded' | 'boundary-exceeded-retryable' | 'ok';

function takeN6RenderScriptStep(): MockN6RenderStep | null {
  const script = (globalThis as Record<string, unknown>)[MOCK_N6_RENDER_SCRIPT_FLAG];
  if (!Array.isArray(script) || script.length === 0) return null;
  return script.shift() as MockN6RenderStep;
}

const MOCK_N6_RENDER_FAILURES: Partial<Record<MockN6RenderStep, { errorCode: string; retryable: boolean }>> = {
  'input-invalid': { errorCode: 'RENDER_INPUT_INVALID', retryable: false },
  'boundary-exceeded': { errorCode: 'IMAGE_BOUNDARY_EXCEEDED', retryable: false },
  'boundary-exceeded-retryable': { errorCode: 'IMAGE_BOUNDARY_EXCEEDED', retryable: true },
};

function registerOrReuseN6RenderTask(): number {
  if (n6LatestRenderTaskId != null) {
    const state = n6RenderTaskState.get(n6LatestRenderTaskId);
    if (state && !state.failure && state.pollCount < 2) return n6LatestRenderTaskId; // 아직 진행 중 — 멱등 재사용
  }
  const taskId = n6RenderTaskIdCounter++;
  const outcome = takeN6RenderScriptStep();
  const failure = outcome ? MOCK_N6_RENDER_FAILURES[outcome] : undefined;
  n6RenderTaskState.set(taskId, failure ? { pollCount: 0, failure } : { pollCount: 0 });
  n6RenderSnapshots.set(taskId, snapshotN5BlocksForFinalRender());
  n6LatestRenderTaskId = taskId;
  return taskId;
}

/** 현재 최종 렌더 실행이 실패로 끝났는가 */
function isN6RenderFailed(): boolean {
  if (n6LatestRenderTaskId == null) return false;
  return n6RenderTaskState.get(n6LatestRenderTaskId)?.failure != null;
}

/**
 * 최종 렌더 입력 snapshot — 새 최종 렌더를 등록하는 순간(confirm·POST render)의 서버 block 상태(trans1·revision·layoutAdjust).
 * 실서버 final render 가 confirm 시점의 block revision/trans1 과 저장된 배치(box·font_scale)를 manifest 에 담는 것과 같은 의미다
 * (BE tests/test_block_layout_adjust.py test_final_render_uses_same_box_scale_and_updates_overflow). N6 결과 이미지는 이 값으로 만든다
 * (FE 화면 상태가 아니라 Mock 서버 상태를 snapshot 한다).
 */
interface N6RenderSnapshotBlock {
  blockId: number;
  sectionId: number;
  revision: number | null;
  trans1: string;
  /** confirm 시점에 저장된 셀러 배치(정규화 후). 없으면 null — 원본 bbox · 배율 1.0 */
  layoutAdjust: { box: { x: number; y: number; w: number; h: number } | null; fontScale: number | null } | null;
}
const n6RenderSnapshots = new Map<number, N6RenderSnapshotBlock[]>();

function snapshotN5BlocksForFinalRender(): N6RenderSnapshotBlock[] {
  const included = new Set(n5PreviewSectionState.filter((section) => section.bucket === 'include').map((section) => section.id));
  return [...n5BlockState.values()]
    .filter((block) => block.sectionId != null && included.has(block.sectionId) && block.isExcluded !== true && (block.trans1 ?? '') !== '')
    .map((block) => ({
      blockId: block.id as number,
      sectionId: block.sectionId as number,
      revision: block.revision ?? null,
      trans1: block.trans1 as string,
      layoutAdjust: (block.layoutAdjust as N6RenderSnapshotBlock['layoutAdjust'] | undefined) ?? null,
    }));
}

/** Mock 산출물 순서 ↔ 섹션(mockN6Deliverables 의 501·502 번역 이미지) */
const MOCK_N6_DELIVERABLE_SECTION_IDS = [501, 502];

const escapeXml = (text: string) => text.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] as string);

/**
 * snapshot 으로 만든 결정적 Mock 결과 이미지(SVG data URL). 이미지 품질이 아니라 「confirm 시점 서버 번역문이 결과에 들어갔는지」를
 * 확인하기 위한 것이다 — 각 block 의 trans1 을 글자로 그리고, 같은 값을 <desc> JSON(renderTaskId·blocks)으로도 싣는다.
 */
function buildMockFinalRenderImage(renderTaskId: number, sectionId: number, snapshot: N6RenderSnapshotBlock[]): string {
  const blocks = snapshot.filter((block) => block.sectionId === sectionId);
  const height = 120 + blocks.length * 48;
  const lines = blocks
    .map((block, index) => `<text x="40" y="${100 + index * 48}" font-family="Pretendard, sans-serif" font-size="24" fill="#171717" data-block-id="${block.blockId}">${escapeXml(block.trans1)}</text>`)
    .join('');
  const meta = escapeXml(JSON.stringify({ renderTaskId, sectionId, blocks }));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="${height}" viewBox="0 0 1000 ${height}"><desc>${meta}</desc><rect width="1000" height="${height}" fill="#f7f1e8"/><text x="40" y="52" font-family="Pretendard, sans-serif" font-size="18" fill="#707070">Section ${sectionId} · render ${renderTaskId}</text>${lines}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function mockN6DeliverablesFromSnapshot(): ApiDeliverableList['deliverables'] {
  const taskId = n6LatestRenderTaskId;
  const snapshot = taskId != null ? n6RenderSnapshots.get(taskId) : undefined;
  if (taskId == null || !snapshot) return mockN6Deliverables;
  return mockN6Deliverables.map((deliverable, index) => {
    const sectionId = MOCK_N6_DELIVERABLE_SECTION_IDS[index];
    return sectionId == null ? deliverable : { ...deliverable, imageUrl: buildMockFinalRenderImage(taskId, sectionId, snapshot) };
  });
}

function isN6RenderDone(): boolean {
  if (n6LatestRenderTaskId == null) return false;
  const state = n6RenderTaskState.get(n6LatestRenderTaskId);
  return state != null && !state.failure && state.pollCount >= N6_RENDER_DONE_POLLS;
}

/**
 * N6 export 묶음 인메모리 상태. POST /export가 발급하고 GET
 * /exports/:artifactId/download가 조회한다. 계약에 재사용·멱등이 명시돼
 * 있지 않으므로 호출마다 새 artifactId를 발급한다.
 */
let n6ExportArtifactIdCounter = 70000;
const n6ExportArtifactState = new Map<number, { jobId: string; artifactType: ApiExportResponse['artifactType']; components: string[] }>();

// M1 결과물 카드 삭제(F-LST-04 · 계약 미확정 · 실서버 미구현) — 검증 스위치(lib/library/delete.ts 와 같은 키)가 있을 때만 DELETE /library/:jobId 를 받는다.
// 스위치가 없으면 지금 서버처럼 경로가 없다(405). 지운 카드는 이 페이지 메모리에서만 목록에서 빠진다.
// e2e 실패 주입: globalThis.__pixlateMockLibraryDeleteFailIds = [jobId, …] — 그 카드 요청만 500
const MOCK_LIBRARY_DELETE_FLAG_KEY = 'pixlate:test:library-delete';
const mockDeletedLibraryJobIds = new Set<number>();
function mockLibraryDeleteEnabled(): boolean {
  try {
    return typeof window !== 'undefined' && window.sessionStorage.getItem(MOCK_LIBRARY_DELETE_FLAG_KEY) === 'enabled';
  } catch {
    return false;
  }
}

/** M1 보관함 카드의 작업(저장 완료 · done/N6) — 재다운로드 흐름(GET /deliverables · POST /export · GET 다운로드 링크)을 같은 계약으로 흉내 낸다 */
function isMockLibraryJob(jobId: string): boolean {
  return mockLibraryCards.some((card) => String(card.jobId) === jobId);
}
/** POST /export 로 한 번이라도 만든 구성요소(타입별 개별 다운로드 GET /export/download 가 조회한다). */
const n6GeneratedComponents = new Set<string>();
/** e2e 가 page 에서 true 로 두면 다음 POST /export 한 번이 500 으로 실패한다(MSW 핸들러는 페이지 쪽에서 돈다). */
export const MOCK_EXPORT_FAIL_ONCE_FLAG = '__pixlateMockExportFailOnce';
/** e2e 전용 — 다음 POST /export 한 번이 201 이지만 artifactId 없이 응답한다(다운로드 조회를 이어가지 않는지 확인용). */
export const MOCK_EXPORT_NO_ARTIFACT_ID_ONCE_FLAG = '__pixlateMockExportNoArtifactIdOnce';
/** e2e 전용 — 다음 GET /exports/:artifactId/download 한 번이 404 로 실패한다. */
export const MOCK_EXPORT_DOWNLOAD_NOT_FOUND_ONCE_FLAG = '__pixlateMockExportDownloadNotFoundOnce';
/**
 * e2e 전용 — 다음 presigned 파일 GET(/mock/download/...) 한 번이 네트워크 오류로 끝난다.
 * 실제 환경에서 S3 CORS 가 막혀 FE fetch 가 실패하는 경우를 흉내 낸다(브라우저는 CORS 실패를
 * 네트워크 오류(TypeError)로만 알려 준다).
 */
export const MOCK_PRESIGNED_FETCH_FAIL_ONCE_FLAG = '__pixlateMockPresignedFetchFailOnce';
/** BE release/1.0.0 에서 POST /export 가 만드는 구성요소. html·psd 가 섞이면 아무것도 만들지 않고 400 이다. */
const N6_EXPORTABLE_COMPONENTS = ['csv', 'images'];

/** e2e 가 page 에서 켠 1회 주입 플래그를 읽고 바로 끈다. */
function takeMockFlag(flag: string): boolean {
  const flags = globalThis as Record<string, unknown>;
  if (!flags[flag]) return false;
  flags[flag] = false;
  return true;
}

/**
 * N2 진행 중(processing) 단계에서 다음 단계로 넘어갈 조건 — 오늘(N1→N6
 * happy path) 작업. 실제 처리 로직은 만들지 않는다 — GET /jobs/:jobId/tasks를
 * 2초 polling할 때마다 poll count만 늘려 pending→running→done을 흉내내고,
 * done이 되는 시점에 jobState.currentStep을 다음 단계로 바꾼다. 중간 실패·재시도
 * 시나리오는 오늘 범위가 아니라 failedCount/items는 항상 0/[]이다. (N4는
 * 이 아래 별도 로직 — N4_PROCESSING_STAGES/advanceN4Processing 참고.)
 */
const N2_PROCESSING_STAGE = {
  next: 'N3' as const,
  nextUserFacingStatus: 'section_review' as const,
};

const n2Stage = (key: 'ocr' | 'section' | 'verify', status: 'pending' | 'running' | 'done') => ({ key, label: key, status });

/**
 * 기본 mock N2 poll 순서 — server 315816e docs/openapi.yaml JobTaskStatus·AnalysisProgress 계약 값.
 * 10/22 (2) — 이전 기본 mock 은 단일 'analyze' stage 만 주고 analysisProgress 가 없어, 수동 QA 화면(01 만 진행
 * 중이다가 끝남)이 e2e script 로 보는 화면(analyze 묶음 → finalize → judge)과 달랐다. 이제 기본 흐름도 같은
 * 계약 상태를 poll 마다 차례로 돌려준다. FE 에 시간을 끄는 장치를 두지 않고 mock 서버가 상태를 돌려줄 뿐이다.
 * - 원본은 GET /jobs/:jobId/source-images fixture(mockN3SourceImages) 2장, 영역은 N3 섹션 fixture
 *   (원본 1 에 3개 · 원본 2 에 2개, 합 5개)와 맞춘다.
 * - 2초 polling 이라 사이 activity(원본 1 merge · 원본 2 split·ocr)는 응답에 남지 않는다 — 실서버도 그렇다.
 * - progress 는 계약대로 분석 시도가 끝날 때까지 0, 채택 뒤 done/(1 + 영역 수).
 * - null 가능 필드는 계약상 해당 없는 곳에서 null 이다(가짜 0 을 채우지 않는다).
 * 마지막 항목 다음 poll 에서 N3 로 넘긴다(약 10초).
 */
const N2_DEFAULT_SCHEDULE: { progress: number; total: number; done: number; stages: MockJobProcessingTick['stages']; analysisProgress: ApiAnalysisProgress }[] = [
  {
    progress: 0,
    total: 1,
    done: 0,
    stages: [n2Stage('ocr', 'running'), n2Stage('section', 'pending'), n2Stage('verify', 'pending')],
    analysisProgress: {
      phase: 'analyze',
      status: 'running',
      sourceTotal: 2,
      activity: 'split',
      current: { sourceIndex: 1, sourceImageId: 1, regionIndex: null, regionCountInSource: null },
      regions: null,
      judge: null,
    },
  },
  {
    progress: 0,
    total: 1,
    done: 0,
    stages: [n2Stage('ocr', 'running'), n2Stage('section', 'pending'), n2Stage('verify', 'pending')],
    analysisProgress: {
      phase: 'analyze',
      status: 'running',
      sourceTotal: 2,
      activity: 'ocr',
      current: { sourceIndex: 1, sourceImageId: 1, regionIndex: 2, regionCountInSource: 3 },
      regions: { done: 1, known: 3, totalFixed: false },
      judge: null,
    },
  },
  {
    progress: 0,
    total: 1,
    done: 0,
    stages: [n2Stage('ocr', 'running'), n2Stage('section', 'pending'), n2Stage('verify', 'pending')],
    analysisProgress: {
      phase: 'analyze',
      status: 'running',
      sourceTotal: 2,
      activity: 'merge',
      current: { sourceIndex: 2, sourceImageId: 2, regionIndex: 2, regionCountInSource: 2 },
      regions: { done: 4, known: 5, totalFixed: true },
      judge: null,
    },
  },
  {
    progress: 0,
    total: 1,
    done: 0,
    stages: [n2Stage('ocr', 'running'), n2Stage('section', 'pending'), n2Stage('verify', 'pending')],
    analysisProgress: {
      phase: 'analyze',
      status: 'running',
      sourceTotal: 2,
      activity: 'finalize',
      current: null,
      regions: { done: 5, known: 5, totalFixed: true },
      judge: null,
    },
  },
  {
    progress: 0.5,
    total: 6,
    done: 3,
    stages: [n2Stage('ocr', 'done'), n2Stage('section', 'running'), n2Stage('verify', 'pending')],
    analysisProgress: {
      phase: 'judge',
      status: 'running',
      sourceTotal: 2,
      activity: null,
      current: null,
      regions: { done: 5, known: 5, totalFixed: true },
      judge: { total: 5, done: 2, excluded: 0, running: 2, waiting: 1, retrying: 0, failed: 0, cancelled: 0 },
    },
  },
];

/** N2/N4 job 단계 진행 mock 이 GET /tasks 에 돌려주는 한 번의 진행 값. */
type MockJobProcessingTick = {
  progress: number;
  total: number;
  done: number;
  stages: { key: string; label: string; status: 'pending' | 'running' | 'done' | 'failed' }[];
  /** 실패 시나리오 flag·N2 e2e script 에서만 채운다 — 정상 흐름은 항상 비어 있다. */
  items?: ApiJobAsyncTaskItem[];
  /** 기본 N2 흐름·N2 e2e script 에서 채운다. 없으면 응답에 속성 자체를 싣지 않는다(미구현 서버·레거시 작업과 같다). */
  analysisProgress?: ApiAnalysisProgress;
};

/**
 * e2e 전용 — 이 값(배열)이 있으면 N2 poll 마다 앞에서 하나씩 꺼내 그대로 응답한다.
 * stage key·순서는 테스트가 정한다(mock 은 어떤 key 도 가정하지 않는다). `advance: true`
 * 인 항목을 응답하는 poll 에서 job 을 N3 로 넘긴다 — 서버가 마지막 stage 를 끝내자마자
 * currentStep=N3 를 돌려주는 상황을 재현하기 위한 것이다. `advanceTo: 'N1'` 이면 같은 poll 에서
 * job 을 N1(draft)로 돌려 N2 중단 복귀를 재현한다(생략 시 N3). `fail: true` 면 그 poll 에서 job 을
 * N2 그대로 jobStatus=failed 로 바꾼다(분석 실패 종료). `items`·`analysisProgress` 는 그대로 응답에
 * 싣는다 — analysisProgress 를 생략한 tick 은 속성 없는 응답이 된다.
 */
const MOCK_N2_SCRIPT_FLAG = '__pixlateMockN2Script';

type MockN2ScriptTick = {
  progress: number;
  stages: { key: string; label: string; status: 'pending' | 'running' | 'done' | 'failed' }[];
  items?: ApiJobAsyncTaskItem[];
  analysisProgress?: ApiAnalysisProgress;
  advance?: boolean;
  advanceTo?: 'N1' | 'N3';
  fail?: boolean;
};

function takeN2ScriptTick(): MockN2ScriptTick | null {
  const script = (globalThis as Record<string, unknown>)[MOCK_N2_SCRIPT_FLAG];
  if (!Array.isArray(script) || script.length === 0) return null;
  return (script.length > 1 ? script.shift() : script[0]) as MockN2ScriptTick;
}

function advanceN2Processing(): MockJobProcessingTick {
  // 실패 N2 [다시 시도] 접수 뒤 아직 새 실행이 시작되지 않은 poll — 이전 실패 응답을 그대로 돌려준다(큐 지연 재현)
  // n 번 보인 뒤 다음 poll 에서 새 실행을 시작한다(-1 = 이번 poll 에 시작)
  if (analyzeRetryQueuedPolls < 0) restartMockN2Run();
  if (analyzeRetryQueuedPolls > 0) {
    analyzeRetryQueuedPolls = analyzeRetryQueuedPolls === 1 ? -1 : analyzeRetryQueuedPolls - 1;
    const previous = takeN2ScriptTick();
    if (previous) return { progress: previous.progress, total: previous.stages.length, done: 0, stages: previous.stages, items: previous.items, analysisProgress: previous.analysisProgress };
  }
  const scripted = takeN2ScriptTick();
  if (scripted) {
    if (scripted.advance) {
      (globalThis as Record<string, unknown>)[MOCK_N2_SCRIPT_FLAG] = undefined;
      jobState =
        scripted.advanceTo === 'N1'
          ? { ...jobState, currentStep: 'N1', userFacingStatus: 'draft', status: 'draft' }
          : {
              ...jobState,
              currentStep: N2_PROCESSING_STAGE.next,
              userFacingStatus: N2_PROCESSING_STAGE.nextUserFacingStatus,
              status: 'review',
            };
      jobProcessingPollCount = 0;
    } else if (scripted.fail) {
      jobState = { ...jobState, status: 'failed', userFacingStatus: 'failed' };
    }
    return {
      progress: scripted.progress,
      total: scripted.stages.length,
      done: 0,
      stages: scripted.stages,
      items: scripted.items,
      analysisProgress: scripted.analysisProgress,
    };
  }

  jobProcessingPollCount += 1;

  if (jobProcessingPollCount <= N2_DEFAULT_SCHEDULE.length) return N2_DEFAULT_SCHEDULE[jobProcessingPollCount - 1];

  jobState = {
    ...jobState,
    currentStep: N2_PROCESSING_STAGE.next,
    userFacingStatus: N2_PROCESSING_STAGE.nextUserFacingStatus,
    status: 'review',
  };
  jobProcessingPollCount = 0;
  // N3 전환 응답 — analysisProgress 는 currentStep=N3 이라 응답에서 빠진다(GET /tasks 핸들러)
  return { progress: 1, total: 6, done: 6, stages: [n2Stage('ocr', 'done'), n2Stage('section', 'done'), n2Stage('verify', 'done')] };
}

/**
 * e2e 전용 — N2 전체 분석 실패 [다시 시도] = 분석 시작(API-ANL-01 POST /analyze · 요청 본문 없음). 공개 명세 3.5.10 JobTasksN2Failed:
 * 실패 N2 는 JOB-06 대상이 아니고 ANL-01 로 다시 한다. 값(배열)이 있으면 실패 N2 에서 POST /analyze 마다 앞에서 하나씩 꺼낸다. 소진 뒤 'restart'.
 *   'restart'            → 202, 새 분석 실행(N2 script 를 거두고 기본 진행으로 N3 까지)
 *   'refail'             → 202, 새 시도가 곧바로 다시 실패(새 분석 시도 행 taskId 9014 · jobStatus=failed)
 *   'advance'            → 202, 같은 요청에서 N3 로(다른 단계 전환)
 *   { queuedPolls: n }   → 202, n 번의 조회 동안 이전 실패 그대로 보인 뒤 새 실행
 *   'validation'         → 400 VALIDATION_ERROR · 'invalid-state' → 409 INVALID_STATE · 'server-error' → 500 (모두 상태 그대로)
 *   'drop-after-commit'  → 'restart' 처리 후 응답을 네트워크 오류로 잃는다 · 'drop-before-commit' → 상태 그대로 네트워크 오류
 *   'server-error-after-commit' → 'restart' 처리 후 500
 * POST /analyze 본문은 __pixlateMockAnalyzeBodies 에 쌓는다(본문 없음 확인용).
 */
const MOCK_ANALYZE_SCRIPT_FLAG = '__pixlateMockAnalyzeScript';
type MockAnalyzeScriptStep =
  | 'restart'
  | 'refail'
  | 'advance'
  | 'validation'
  | 'invalid-state'
  | 'server-error'
  | 'drop-after-commit'
  | 'drop-before-commit'
  | 'server-error-after-commit'
  | { queuedPolls: number };
let analyzeRetryQueuedPolls = 0;

function takeAnalyzeScriptStep(): MockAnalyzeScriptStep {
  const script = (globalThis as Record<string, unknown>)[MOCK_ANALYZE_SCRIPT_FLAG];
  if (!Array.isArray(script) || script.length === 0) return 'restart';
  return script.shift() as MockAnalyzeScriptStep;
}

/** N2 새 실행으로 돌린다 — 실패를 만든 진행 script 를 거두고 기본 진행(약 6회 poll 뒤 N3)으로 */
function restartMockN2Run() {
  (globalThis as Record<string, unknown>)[MOCK_N2_SCRIPT_FLAG] = undefined;
  analyzeRetryQueuedPolls = 0;
  jobProcessingPollCount = 0;
  jobState = { ...jobState, currentStep: 'N2', status: 'processing', userFacingStatus: 'analyzing' };
}

/** 새 시도가 곧바로 다시 실패한 상태 — 분석 시도 행이 새 taskId 로 바뀐다 */
function refailMockN2Run() {
  analyzeRetryQueuedPolls = 0;
  (globalThis as Record<string, unknown>)[MOCK_N2_SCRIPT_FLAG] = [
    {
      progress: 0,
      stages: [{ key: 'ocr', label: 'ocr', status: 'failed' as const }, n2Stage('section', 'pending'), n2Stage('verify', 'pending')],
      items: [
        { taskId: 9014, taskType: 'ocr', unitType: 'job', unitId: Number(jobState.id), status: 'failed', uiStatus: 'failed', retryCount: 2, maxRetry: 2, retryable: false, errorCode: 'OCR_FAILED', revision: null },
      ],
      fail: true,
    },
  ];
  jobState = { ...jobState, currentStep: 'N2', status: 'failed', userFacingStatus: 'failed' };
}

/**
 * N4 coarse stage 순서 — 실제 OpenAPI 계약(JobTaskStatus.stages 주석:
 * "N4 inpaint→translate→verify→render"). 예전엔 'translate' 단일 key만
 * 2-poll로 줘서 inpaint/verify/render(04·05) 화면을 mock에서 확인할 방법이
 * 없었다 — 4단계를 순서대로 최소 한 번씩 running→done으로 흘려보낸다.
 *
 * render는 running을 두 번 보낸다(render 가 여러 poll 동안 이어지는 경우). 화면은
 * render 를 04·05 두 행으로 함께 설명할 뿐 04/05 를 나누지 않는다(n4-processing-view.tsx).
 * 그 외 3단계는 N2와 같은 1-running-then-done 패턴이다. progress는 poll마다 커지는
 * 누적값이다(JobTaskStatus.progress는 stage-local이 아니라 job 전체 global 값).
 * 섹션마다 단계가 다른 응답(예: translate=running·render=done)은 아래 N4 script 로 재현한다.
 */
const N4_PROCESSING_STAGES: { key: string; label: string }[] = [
  { key: 'inpaint', label: '한글을 지우고 배경을 복원하고 있습니다' },
  { key: 'translate', label: '번역과 용어를 맞추고 있습니다' },
  { key: 'verify', label: '규제 기준을 확인하고 있습니다' },
  { key: 'render', label: '글자 수와 줄바꿈을 맞추고 이미지를 합성하고 있습니다' },
];

const N4_NEXT_STEP = 'N5' as const;
const N4_NEXT_USER_FACING_STATUS = 'reviewing' as const;

/** n4PollIndex → (어느 coarse stage, running/done, 이 poll에서 보여줄 progress). */
const N4_POLL_SCHEDULE: { stageIndex: number; status: 'running' | 'done'; progress: number }[] = [
  { stageIndex: 0, status: 'running', progress: 0.05 }, // inpaint 진행 중 → 01 active
  { stageIndex: 0, status: 'done', progress: 0.25 }, // inpaint 완료 → 02 active로 승격
  { stageIndex: 1, status: 'running', progress: 0.3 }, // translate 진행 중 → 02 active
  { stageIndex: 1, status: 'done', progress: 0.5 }, // translate 완료 → 03 active로 승격
  { stageIndex: 2, status: 'running', progress: 0.55 }, // verify 진행 중 → 03 active
  { stageIndex: 2, status: 'done', progress: 0.75 }, // verify 완료 → render(04) active로 승격
  { stageIndex: 3, status: 'running', progress: 0.8 }, // render 진행 중 → 04·05 active
  { stageIndex: 3, status: 'running', progress: 0.9 }, // render 계속 진행 중 → 04·05 active
  { stageIndex: 3, status: 'done', progress: 1 }, // render 완료와 같은 poll 에서 N5로 전환
];

/** e2e 전용 — 켜져 있으면 N4 의 현재 stage 를 failed 로 돌려주고 진행을 멈춘다. */
const MOCK_N4_FAIL_FLAG = '__pixlateMockN4Fail';

/**
 * e2e 전용 — 이 값(배열)이 있으면 N4 poll 마다 앞에서 하나씩 꺼내 그대로 응답한다(N2 script 와
 * 같은 방식, 마지막 항목은 계속 반복). stage key·status·progress 는 테스트가 정한다 — 섹션마다
 * 단계가 다른 응답(translate=running·render=done)을 재현하기 위한 것이다. `advance: true` 인 항목을
 * 응답하는 poll 에서 job 을 N5 로 넘기고, `fail: true` 면 그 poll 에서 job 을 N4 그대로
 * jobStatus=failed 로 바꾼다. 정상 흐름(값 없음)에는 영향이 없다.
 */
const MOCK_N4_SCRIPT_FLAG = '__pixlateMockN4Script';

type MockN4ScriptTick = {
  progress: number;
  stages: { key: string; label: string; status: 'pending' | 'running' | 'done' | 'failed' }[];
  items?: ApiJobAsyncTaskItem[];
  advance?: boolean;
  fail?: boolean;
};

function takeN4ScriptTick(): MockN4ScriptTick | null {
  const script = (globalThis as Record<string, unknown>)[MOCK_N4_SCRIPT_FLAG];
  if (!Array.isArray(script) || script.length === 0) return null;
  return (script.length > 1 ? script.shift() : script[0]) as MockN4ScriptTick;
}

function mockFailedJobTaskItem(taskType: ApiJobAsyncTaskItem['taskType'], errorCode: string): ApiJobAsyncTaskItem {
  return {
    taskId: 9001,
    taskType,
    unitType: 'job',
    unitId: jobState.id,
    status: 'failed',
    uiStatus: 'failed',
    retryCount: 3,
    maxRetry: 3,
    retryable: false,
    errorCode,
    revision: null,
  };
}

function advanceN4Processing(): MockJobProcessingTick {
  const scripted = takeN4ScriptTick();
  if (scripted) {
    if (scripted.advance) {
      (globalThis as Record<string, unknown>)[MOCK_N4_SCRIPT_FLAG] = undefined;
      jobState = { ...jobState, currentStep: N4_NEXT_STEP, userFacingStatus: N4_NEXT_USER_FACING_STATUS, status: 'review' };
      n4PollIndex = 0;
    } else if (scripted.fail) {
      jobState = { ...jobState, status: 'failed', userFacingStatus: 'failed' };
    }
    return {
      progress: scripted.progress,
      total: N4_PROCESSING_STAGES.length,
      done: 0,
      stages: scripted.stages,
      items: scripted.items,
    };
  }

  const tick = N4_POLL_SCHEDULE[Math.min(n4PollIndex, N4_POLL_SCHEDULE.length - 1)];
  const stageMeta = N4_PROCESSING_STAGES[tick.stageIndex];

  if ((globalThis as Record<string, unknown>)[MOCK_N4_FAIL_FLAG]) {
    // 진행을 멈추고(n4PollIndex 그대로) 현재 stage 를 failed 로 보고한다.
    return {
      progress: tick.progress,
      total: N4_PROCESSING_STAGES.length,
      done: tick.stageIndex,
      stages: [{ ...stageMeta, status: 'failed' }],
      items: [mockFailedJobTaskItem(stageMeta.key as ApiJobAsyncTaskItem['taskType'], 'MOCK_STAGE_FAILED')],
    };
  }
  const isLastTick = n4PollIndex >= N4_POLL_SCHEDULE.length - 1;

  n4PollIndex += 1;

  if (isLastTick) {
    // 마지막 tick(render done)에서만 다음 단계로 전환한다 — 그 전까지는
    // stages 진행만 흉내내고 currentStep은 그대로 N4다.
    jobState = { ...jobState, currentStep: N4_NEXT_STEP, userFacingStatus: N4_NEXT_USER_FACING_STATUS, status: 'review' };
    n4PollIndex = 0;
  }

  return {
    progress: tick.progress,
    total: N4_PROCESSING_STAGES.length,
    done: tick.status === 'done' ? tick.stageIndex + 1 : tick.stageIndex,
    stages: [{ ...stageMeta, status: tick.status }],
  };
}

function advanceJobProcessing(): MockJobProcessingTick {
  const step = jobState.currentStep;
  if (step === 'N2') return advanceN2Processing();
  if (step === 'N4') return advanceN4Processing();
  return { progress: 1, total: 0, done: 0, stages: [] };
}

// ─────────────────────────────────────────────
// 에러 응답 헬퍼
// Mock 전용 형식입니다. 백엔드 확정 에러 코드가 아닙니다.
// ─────────────────────────────────────────────

function notFound(message: string) {
  return HttpResponse.json({ code: 'NOT_FOUND', message }, { status: 404 });
}

function badRequest(message: string) {
  return HttpResponse.json({ code: 'INVALID_REQUEST', message }, { status: 400 });
}

/** 실제 공통 Error 계약 형태({ error: { code, message, retryable, traceId } }) — N1 draft-first handler용 */
function contractError(status: number, code: string, message: string) {
  return HttpResponse.json({ error: { code, message, retryable: false, traceId: 'mock-trace' } }, { status });
}

// ─────────────────────────────────────────────
// N1 draft-first mock 상태 (POST /jobs → source-images → PATCH /jobs/:jobId → reorder → analyze)
//
// jobState(N2~N6 진행 상태)와 분리한다 — jobState의 리셋 기준값은 위 설명대로 N2다.
// 이 상태는 N1 화면 안에서만 쓰이며, GET /jobs/:jobId/source-images는 N3 fixture를
// 그대로 돌려준다(N3 섹션이 fixture sourceImageId를 참조하기 때문).
// ─────────────────────────────────────────────

/** 이 이름을 포함한 파일은 첫 업로드만 실패한다 — 개별 재시도 E2E 재현용(mock 전용 규칙) */
export const MOCK_UPLOAD_FAIL_ONCE_MARKER = '__fail_once__';

interface MockN1Draft {
  patch: ApiJobPatch;
  sourceImages: ApiSourceImage[];
  nextSourceImageId: number;
  failedOnce: Set<string>;
}

let n1Draft: MockN1Draft | null = null;
let mockJobCancelled = false;
/**
 * analyze 가 받은 N1 draft — 실제 서버는 분석을 시작해도 작업의 N1 값·원본을 지우지 않는다. N2 중단(POST /abort)으로 draft/N1 에
 * 돌아오면 이 값을 다시 N1 draft 로 쓴다(JOB-03 · SRC-01 이 같은 값을 돌려준다).
 */
let analyzedN1Draft: MockN1Draft | null = null;
/** ?scenario=n2-error·n4-error 고정 실패를 [중단]이 풀었다 — 그 뒤 GET /tasks 는 jobState 그대로 돌려준다 */
let processingErrorScenarioAborted = false;

/**
 * e2e 전용 — 값(배열)이 있으면 POST /abort 마다 앞에서 하나씩 꺼내 그 방식으로 응답한다(마지막 항목은 반복하지 않고 소진 뒤 정상 처리).
 * - 'invalid-state': 상태를 바꾸지 않고 409 INVALID_STATE
 * - 'server-error': 상태를 바꾸지 않고 500 INTERNAL_ERROR
 * - 'drop-after-commit': 중단은 처리하고(상태 변경) 응답은 네트워크 오류로 잃는다(응답 유실 재현)
 * - 'drop-before-commit': 상태를 바꾸지 않고 네트워크 오류
 * - { delayMs }: 그만큼 기다린 뒤 정상 처리(요청 중 상태·중복 클릭 재현)
 */
const MOCK_ABORT_SCRIPT_FLAG = '__pixlateMockAbortScript';
type MockAbortScriptStep = 'invalid-state' | 'server-error' | 'drop-after-commit' | 'drop-before-commit' | { delayMs: number };

/**
 * e2e 전용 — N4 작업 단위 재시도(JOB-08 POST /resume · JOB-05 jobRetry). BE PR #157(9300950) 합의 계약 · 실서버 미배포.
 * - __pixlateMockN4JobRetry: failed · N4 동안 GET /tasks 에 그대로 싣는 jobRetry 값({ available, blocking }). 값이 없으면 속성을 생략한다
 *   (서버도 진행 중인 하류 실행이 없으면 생략한다 — 생략은 가능·불가를 정한 값이 아니다).
 * - __pixlateMockResumeScript: POST /resume 마다 앞에서 하나씩 꺼내 응답한다. 소진 뒤에는 'retry'.
 *   'retry'          → 202, processing · N4(새 실행 — N4 진행 script 를 거두고 기본 진행으로 N5 까지)
 *   'fallback'       → 202, 다시 실행할 것 없이 모두 대체 진행 → 같은 요청에서 review · N5
 *   'invalid-state'  → 409 INVALID_STATE, 상태 그대로
 *   'already-running'→ 다른 곳에서 먼저 재시도해 이미 processing · N4 가 된 뒤의 409 INVALID_STATE
 *   'drop-after-commit' → 'retry' 처리 후 응답을 네트워크 오류로 잃는다
 *   { blocking: [...] } → 409 RETRY_NOT_ALLOWED + details.blocking, 상태 그대로
 */
const MOCK_N4_JOB_RETRY_FLAG = '__pixlateMockN4JobRetry';
const MOCK_RESUME_SCRIPT_FLAG = '__pixlateMockResumeScript';
type MockResumeScriptStep = 'retry' | 'fallback' | 'invalid-state' | 'already-running' | 'drop-after-commit' | { blocking: unknown[] };

function takeResumeScriptStep(): MockResumeScriptStep {
  const script = (globalThis as Record<string, unknown>)[MOCK_RESUME_SCRIPT_FLAG];
  if (!Array.isArray(script) || script.length === 0) return 'retry';
  return script.shift() as MockResumeScriptStep;
}

/** N4 새 실행으로 돌린다 — 실패를 만든 진행 script 를 거두고 기본 진행(약 9회 poll 뒤 N5)으로 */
function restartMockN4Run() {
  const flags = globalThis as Record<string, unknown>;
  flags[MOCK_N4_SCRIPT_FLAG] = undefined;
  flags[MOCK_N4_FAIL_FLAG] = undefined;
  n4PollIndex = 0;
  jobState = { ...jobState, currentStep: 'N4', status: 'processing', userFacingStatus: 'translating' };
}

/**
 * e2e 전용 — 첫 다운로드 POST(/exports/{artifactId}/download · BE #160 계약 · 미배포). 값(배열)이 있으면 POST 마다 앞에서 하나씩 꺼낸다.
 * - 'drop-after-commit': 완료 기록까지 하고 응답을 네트워크 오류로 잃는다 · 'drop-before-commit': 아무것도 바꾸지 않고 네트워크 오류
 * - 'server-error': 상태 그대로 500 · 'conflict': 상태 그대로 409 INVALID_STATE(사유 없음)
 * 완료 전이 횟수는 __pixlateMockFirstDownloadCompletions 에 센다(반복 다운로드가 다시 완료하지 않는지 확인용).
 */
const MOCK_FIRST_DOWNLOAD_SCRIPT_FLAG = '__pixlateMockFirstDownloadScript';
const MOCK_FIRST_DOWNLOAD_COMPLETIONS_FLAG = '__pixlateMockFirstDownloadCompletions';
type MockFirstDownloadStep = 'drop-after-commit' | 'drop-before-commit' | 'server-error' | 'conflict';

function takeFirstDownloadStep(): MockFirstDownloadStep | null {
  const script = (globalThis as Record<string, unknown>)[MOCK_FIRST_DOWNLOAD_SCRIPT_FLAG];
  if (!Array.isArray(script) || script.length === 0) return null;
  return script.shift() as MockFirstDownloadStep;
}

/**
 * e2e 전용 — 서버가 작업을 취소한 상태(자동 취소 등)를 흉내 낸다. BE 제안 cancelReason(공개 명세 미반영 · 미배포)을 싣는다.
 * 값: { reason?: 'inactive_24h' | 'user' | 'unknown' | null, in?: 'tasks' | 'job' | 'both' } — reason 을 빼면 cancelReason 키를 싣지 않는다(구 서버).
 * in 은 cancelReason 을 실을 응답(기본 both). 취소 상태 자체는 GET /tasks · GET /jobs/{id} 모두 cancelled 다.
 */
const MOCK_SERVER_CANCEL_FLAG = '__pixlateMockServerCancel';
type MockServerCancel = { reason?: string | null; in?: 'tasks' | 'job' | 'both' };

function mockServerCancel(): MockServerCancel | null {
  const value = (globalThis as Record<string, unknown>)[MOCK_SERVER_CANCEL_FLAG];
  return value && typeof value === 'object' ? (value as MockServerCancel) : null;
}

function cancelReasonField(cancel: MockServerCancel, where: 'tasks' | 'job'): Record<string, unknown> {
  if (!('reason' in cancel)) return {};
  const target = cancel.in ?? 'both';
  return target === 'both' || target === where ? { cancelReason: cancel.reason } : {};
}

// N1 판매 사이트(BE 12-01 제안 계약 · 실서버 미배포) — 검증용 sessionStorage 스위치가 있을 때만 서버가 지원하는 것처럼 답한다.
// 키 · 값은 app/jobs/new/_lib/sales-site-release.ts 와 같다(enabled · list-failed · list-empty · list-other · disabled).
// 스위치가 없으면 지금 서버처럼 경로가 없고(404) Job 에 salesSite 속성도 없다.
const MOCK_SALES_SITE_FLAG_KEY = 'pixlate:test:n1-sales-site';
const MOCK_SALES_SITES = [{ code: 'amazon', name: '아마존' }];
function mockSalesSiteMode(): string | null {
  try {
    const mode = typeof window !== 'undefined' ? window.sessionStorage.getItem(MOCK_SALES_SITE_FLAG_KEY) : null;
    return mode && mode !== 'disabled' ? mode : null;
  } catch {
    return null;
  }
}
function mockSalesSiteList(mode: string): { code: string; name: string }[] {
  return mode === 'list-empty' ? [] : mode === 'list-other' ? [{ code: 'mock-site', name: 'Mock 사이트' }] : MOCK_SALES_SITES;
}

// N1 OTC 종류(BE 78fc3d8) — 검증용 sessionStorage 스위치가 있을 때만 서버가 지원하는 것처럼 답한다.
// 키 · 값은 app/jobs/new/_lib/otc-monograph-release.ts 와 같다(enabled · reject · disabled). 스위치가 없으면 필드를 무시하고 응답에도 없다.
const MOCK_OTC_MONOGRAPH_FLAG_KEY = 'pixlate:test:n1-otc-monograph';
function mockOtcMonographMode(): string | null {
  try {
    const mode = typeof window !== 'undefined' ? window.sessionStorage.getItem(MOCK_OTC_MONOGRAPH_FLAG_KEY) : null;
    return mode && mode !== 'disabled' ? mode : null;
  } catch {
    return null;
  }
}
type MockOtcPatch = { otcMonograph?: string | null; targetCountry?: string | null; regulatoryClass?: string | null };
/** 합친 값 기준 검증 · 초기화. 유효하지 않으면 undefined(PATCH 전체 400). 국가 변경 · 화장품/잘 모름 전환은 생략해도 비운다 */
function mockNextOtcMonograph(saved: MockOtcPatch, patch: MockOtcPatch): string | null | undefined {
  const next = { ...saved, ...patch };
  const isOtc = next.regulatoryClass === 'otc' || next.regulatoryClass === 'combination';
  if (typeof patch.otcMonograph === 'string') {
    return next.targetCountry === 'US' && isOtc && ['M020', 'M006', 'M032', 'M016'].includes(patch.otcMonograph) ? patch.otcMonograph : undefined;
  }
  if (patch.otcMonograph === null || !isOtc || next.targetCountry !== saved.targetCountry) return null;
  return saved.otcMonograph ?? null;
}

function takeAbortScriptStep(): MockAbortScriptStep | null {
  const script = (globalThis as Record<string, unknown>)[MOCK_ABORT_SCRIPT_FLAG];
  if (!Array.isArray(script) || script.length === 0) return null;
  return script.shift() as MockAbortScriptStep;
}

/** 계약: JPG·PNG만 허용 (그 외는 파일별 UNSUPPORTED_FORMAT 실패) */
function isAcceptedSourceImage(file: File): boolean {
  return file.type === 'image/png' || file.type === 'image/jpeg';
}

function sortedDraftImages(draft: MockN1Draft): ApiSourceImage[] {
  return [...draft.sourceImages].sort((a, b) => (a.uploadOrder ?? 0) - (b.uploadOrder ?? 0));
}

// ─────────────────────────────────────────────
// handlers
// ─────────────────────────────────────────────

/** N5 블록 PATCH 적용(멱등 기록 바깥) — 본문은 handler 가 한 번 읽어 넘긴다 */
function applyMockBlockPatch(blockId: number, body: Record<string, unknown>, referrer: string): Response {
  const request = { referrer };
  const current = n5BlockState.get(blockId);
  if (!current) return notFound(`Block '${blockId}' not found`);
  if (typeof body.trans1 !== 'string' || typeof body.revision !== 'number') {
    return badRequest('trans1(string)과 revision(number)이 필요합니다');
  }

  // ── 블록 배치(layoutAdjust, BE develop 구현 완료·dev 배포 확인 필요 — lib/mock-api/n5-layout-adjust.ts). 키가 있을 때만 다룬다
  const hasLayout = 'layoutAdjust' in body;
  const layoutScenario = getN5LayoutScenario(request.referrer);
  const parsedLayout = hasLayout ? parseMockLayoutPatch(body.layoutAdjust) : null;
  if (parsedLayout && !parsedLayout.ok) return n5LayoutError(422, 'VALIDATION_ERROR', parsedLayout.message, null);
  // 다른 곳에서 먼저 저장한 상황(?mockScenario=n5-layout-conflict) — 첫 배치 저장 직전에 서버 revision 을 한 번 올린다
  if (hasLayout && layoutScenario === 'conflict' && !n5LayoutConflictFired) {
    n5LayoutConflictFired = true;
    n5BlockState.set(blockId, { ...current, revision: (current.revision ?? 0) + 1 });
    return n5RevisionConflictResponse(withSectionInputFingerprint([n5BlockState.get(blockId) as ApiTextBlock], request.referrer)[0]);
  }

  if (body.revision !== current.revision) {
    return n5RevisionConflictResponse(current);
  }

  let nextLayout = current.layoutAdjust ?? null;
  // legacy 적용 박스를 지우는 저장(box 지정·전부 해제)은 layoutAdjust 가 null → null 이어도 적용 박스가 바뀐다
  const clearsLegacy = parsedLayout?.ok === true && n5LegacyLayoutBox.has(blockId) && clearsMockLegacyBox(parsedLayout.patch);
  if (parsedLayout?.ok) {
    if (layoutScenario === 'fail') return n5LayoutError(503, 'SERVICE_UNAVAILABLE', 'mock layout save rejected (작업 잠금 대기 초과)', null);
    // 렌더 대상만(라벨·로고·빈 원문·빈 번역문 제외 — 같은 요청의 trans1 이 번역문을 채우면 대상)
    if (current.isExcluded === true || current.role === 'product_label' || !current.sourceKo || body.trans1.trim() === '') {
      return n5LayoutError(409, 'INVALID_STATE', 'not a render target', { reason: 'not_render_target' });
    }
    const section = n5PreviewSectionState.find((candidate) => candidate.id === current.sectionId);
    const box = parsedLayout.patch?.box;
    if (box && section && !isMockBoxInSection(box, section)) {
      return n5LayoutError(400, 'VALIDATION_ERROR', 'box is outside the section', { fields: [{ loc: ['body', 'layoutAdjust', 'box'], msg: 'outside section' }] });
    }
    nextLayout = applyMockLayoutPatch(current.layoutAdjust, parsedLayout.patch, current.bbox);
    // 같은 값 저장 — 번역문·정규화한 배치·적용 박스(legacy)가 모두 지금과 같으면 변경 없음(revision 유지·rerenderTaskId null)
    if (body.trans1 === current.trans1 && isSameMockLayout(current.layoutAdjust, nextLayout) && !clearsLegacy) {
      const [unchanged] = withSectionInputFingerprint([current], request.referrer);
      return HttpResponse.json({ block: unchanged, rerenderTaskId: null });
    }
  }
  // 처음 fixture 결과는 저장 직전 입력으로 고정한다 — 이후 입력이 바뀌면 최신이 아니다
  {
    const sectionBase = n5PreviewSectionState.find((s) => s.id === current.sectionId);
    const before = n5SectionRenderState.get(current.sectionId as number);
    if (sectionBase && before?.result?.inputFingerprint === '') {
      n5SectionRenderState.set(current.sectionId as number, {
        ...before,
        result: { ...before.result, inputFingerprint: mockSectionFingerprint(sectionBase, request.referrer) },
      });
    }
  }

  const updated: ApiTextBlock = {
    ...current,
    trans1: body.trans1,
    charCount: body.trans1.length,
    // 계약(TextBlock.blockStatus): 번역문이 바뀐 저장에서만 edited 가 된다 — 배치만 바꾼 저장은 그대로
    blockStatus: body.trans1 === current.trans1 ? current.blockStatus : 'edited',
    revision: current.revision + 1,
    layoutAdjust: nextLayout,
    // 번역문이 바뀌면 글 기반 검사를 새 번역문으로 — 해결된 signal 은 응답 block 에서 빠지고 이후 /blocks 에도 다시 나오지 않는다
    signals: body.trans1 === current.trans1 ? current.signals : recheckMockTextSignals(current.signals, body.trans1),
  };
  n5BlockState.set(blockId, updated);
  if (clearsLegacy) n5LegacyLayoutBox.delete(blockId);

  const rerenderTaskId = n5TaskIdCounter++;
  n5TaskState.set(rerenderTaskId, { blockId, pollCount: 0, createdAt: Date.now() });
  // 저장이 섹션 미리보기 시도를 새로 만든다. 이전 성공 결과는 새 결과가 채택될 때까지 남는다
  const sectionId = updated.sectionId as number;
  const render = n5SectionRenderState.get(sectionId) ?? { result: null, attempt: null };
  // ?mockRender=supersede* — 아직 끝나지 않은 앞선 시도는 이 시도로 대체된다(BE: cancelled/superseded)
  const supersede = getMockRenderMode(request.referrer).supersede;
  const previousTask = render.attempt ? n5TaskState.get(render.attempt.taskId) : undefined;
  if (supersede && render.attempt && previousTask && render.attempt.status !== 'done' && render.attempt.status !== 'failed') {
    n5TaskState.delete(render.attempt.taskId);
    if (supersede === 'cancel') n5CancelledTaskState.set(render.attempt.taskId, previousTask.blockId);
  }
  n5SectionRenderState.set(sectionId, { ...render, attempt: { taskId: rerenderTaskId, status: 'pending', errorCode: null, retryable: false } });

  const overlay = getN5ScenarioBlockOverlay(request.referrer);
  const [withFingerprint] = withSectionInputFingerprint([overlay ? overlay(updated) : updated], request.referrer);
  return HttpResponse.json({ block: withFingerprint, rerenderTaskId });
}

export const handlers = [
  // 인증(G1 소셜 로그인·세션 refresh·로그아웃) — 일반 API 의 access 만료 시나리오가 다른 handler 보다 먼저 봐야 해서 맨 앞에 둔다
  ...authHandlers,


  // ── health (기존 유지). N1→N6 화면 흐름과 무관한 MSW 자체 점검용
  // 엔드포인트라 오늘 /api 경로 정리 대상이 아니다 — 실제 OpenAPI에도 대응
  // 경로가 없다(mock 전용 유틸리티).
  http.get('/api/mock/health', () => {
    return HttpResponse.json({ ok: true, source: 'msw' });
  }),

  // ──────────────────────────────────────────
  // N1 — draft 생성 (API-JOB-02). 실제 계약(JobCreate)대로 brandId만 받고
  // 201 Job(status=draft, currentStep=N1)을 돌려준다. 식별자는 Job.id(number)다.
  // Mock에서는 항상 id=1(MOCK_JOB_ID '1')이며, 같은 Idempotency-Key 재요청도 같은 job을 준다.
  // ──────────────────────────────────────────
  http.post('/jobs', async ({ request }) => {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body?.brandId) return contractError(400, 'VALIDATION_ERROR', 'brandId가 필요합니다');
    // 판매 사이트(JobCreate.salesSite · BE 12-01 제안) — 스위치가 있을 때만 받는다. 없으면 지금 서버처럼 무시하고 응답에도 속성이 없다
    const createSalesSiteMode = mockSalesSiteMode();
    const createSalesSite = createSalesSiteMode && typeof body.salesSite === 'string' ? body.salesSite : null;
    if (createSalesSite !== null && !mockSalesSiteList(createSalesSiteMode === 'list-failed' ? 'enabled' : createSalesSiteMode!).some((i) => i.code === createSalesSite)) {
      return HttpResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: '알 수 없는 판매 사이트입니다', retryable: false, details: { fields: [{ loc: ['body', 'salesSite'], msg: 'unknown sales site' }] }, traceId: 'mock-sales-site' } },
        { status: 400 },
      );
    }

    // 새 job 생성 시 이전 브라우저 테스트에서 진행됐던 mock 상태를 다시 시작
    // (리셋 기준값이 N2인 이유는 위 jobState 선언부 주석 참고)
    resetJobState();
    n1Draft = { patch: createSalesSiteMode ? ({ salesSite: createSalesSite } as MockN1Draft['patch']) : {}, sourceImages: [], nextSourceImageId: 101, failedOnce: new Set() };
    analyzedN1Draft = null;
    processingErrorScenarioAborted = false;
    mockJobCancelled = false;

    const draft: ApiJob = {
      ...jobState,
      id: Number(MOCK_JOB_ID),
      status: 'draft',
      currentStep: 'N1',
      userFacingStatus: 'draft',
      productName: null,
      productCode: null,
      ...(createSalesSiteMode ? { salesSite: createSalesSite } : {}),
      ...(mockOtcMonographMode() ? { otcMonograph: null } : {}),
    };
    return HttpResponse.json(draft, { status: 201 });
  }),

  // ──────────────────────────────────────────
  // N1 — 원본 업로드 (API-SRC-02, multipart `files`). 파일별 성공/실패를 results[]에
  // 담고, 한 파일이 실패해도 나머지는 적재한다. sourceImages는 현재 job 원본 전체다.
  // ──────────────────────────────────────────
  http.post('/jobs/:jobId/source-images', async ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID || !n1Draft) return contractError(404, 'NOT_FOUND', `Job '${jobId}' not found`);
    const draft = n1Draft;

    const form = await request.formData();
    const files = form.getAll('files').filter((v): v is File => typeof v !== 'string');
    if (files.length === 0) return contractError(400, 'VALIDATION_ERROR', 'files가 필요합니다');

    const results: NonNullable<ApiSourceImageUploadResult['results']> = files.map((file) => {
      if (!isAcceptedSourceImage(file)) {
        return { fileName: file.name, ok: false, sourceImageId: null, errorCode: 'UNSUPPORTED_FORMAT' };
      }
      if (file.name.includes(MOCK_UPLOAD_FAIL_ONCE_MARKER) && !draft.failedOnce.has(file.name)) {
        draft.failedOnce.add(file.name);
        return { fileName: file.name, ok: false, sourceImageId: null, errorCode: 'INTERNAL_ERROR' };
      }
      const id = draft.nextSourceImageId++;
      const uploadOrder = draft.sourceImages.reduce((max, img) => Math.max(max, img.uploadOrder ?? 0), 0) + 1;
      draft.sourceImages.push({
        id,
        uploadOrder,
        imageType: 'detail',
        fileUrl: `/mock/n1/source-${id}.png`,
        width: 860,
        height: 1200,
        createdAt: new Date().toISOString(),
      });
      return { fileName: file.name, ok: true, sourceImageId: id, errorCode: null };
    });

    const response: ApiSourceImageUploadResult = { results, sourceImages: sortedDraftImages(draft) };
    return HttpResponse.json(response);
  }),

  // N1 — 원본 순서 재정렬 (API-SRC-03). order는 현재 원본 sourceImageId 전체여야 한다.
  http.patch('/jobs/:jobId/source-images/reorder', async ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID || !n1Draft) return contractError(404, 'NOT_FOUND', `Job '${jobId}' not found`);
    const draft = n1Draft;
    const { order } = await request.json() as { order?: unknown };
    const ids = draft.sourceImages.map((img) => img.id);
    if (
      !Array.isArray(order) ||
      order.length !== ids.length ||
      new Set(order).size !== order.length ||
      !order.every((id) => ids.includes(id as number))
    ) {
      return contractError(400, 'VALIDATION_ERROR', 'order는 현재 원본 sourceImageId 전체여야 합니다');
    }
    draft.sourceImages = draft.sourceImages.map((img) => ({ ...img, uploadOrder: order.indexOf(img.id) + 1 }));
    return HttpResponse.json(sortedDraftImages(draft));
  }),

  // N1 — 원본 삭제 (API-SRC-04, 204)
  http.delete('/jobs/:jobId/source-images/:sourceImageId', ({ params }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID || !n1Draft) return contractError(404, 'NOT_FOUND', `Job '${jobId}' not found`);
    const sourceImageId = Number(params.sourceImageId);
    const before = n1Draft.sourceImages.length;
    n1Draft.sourceImages = n1Draft.sourceImages.filter((img) => img.id !== sourceImageId);
    if (n1Draft.sourceImages.length === before) return contractError(404, 'NOT_FOUND', `Source image '${sourceImageId}' not found`);
    return new HttpResponse(null, { status: 204 });
  }),

  // ──────────────────────────────────────────
  // N1 — 입력값 세팅 (PATCH /jobs/:jobId, JobPatch 부분 갱신). draft 단계에서만 허용.
  // productName/productCode는 N5 헤더가 읽으므로 jobState에도 반영한다.
  // ──────────────────────────────────────────
  http.patch('/jobs/:jobId', async ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return contractError(404, 'NOT_FOUND', `Job '${jobId}' not found`);
    if (!n1Draft) return contractError(409, 'INVALID_STATE', 'draft 단계에서만 수정할 수 있습니다');
    const patch = await request.json() as ApiJobPatch & { salesSite?: string | null };
    // 규격 채널(BE 7b009f2 — 보냈을 때 채널 있음 · 활성 · specType 일치, 아니면 400 loc body.channelSpecId)
    const channelRejection = mockAplusChannelRejection(patch);
    if (channelRejection) return channelRejection;
    // 판매 사이트 — 서버 지원(Mock 스위치) 때만 받는다. 목록에 없는 값은 400 VALIDATION_ERROR(details.fields[].loc = body.salesSite)
    const salesSiteMode = mockSalesSiteMode();
    if (!salesSiteMode) delete patch.salesSite;
    else if (typeof patch.salesSite === 'string' && !mockSalesSiteList(salesSiteMode === 'list-failed' ? 'enabled' : salesSiteMode).some((i) => i.code === patch.salesSite)) {
      return HttpResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: '알 수 없는 판매 사이트입니다', retryable: false, details: { fields: [{ loc: ['body', 'salesSite'], msg: 'unknown sales site' }] }, traceId: 'mock-sales-site' } },
        { status: 400 },
      );
    }
    // OTC 종류 — 서버 지원(Mock 스위치) 때만. 유효하지 않으면 400 이고 다른 값도 저장하지 않는다
    const otcMode = mockOtcMonographMode();
    const otcPatch = patch as MockOtcPatch;
    if (!otcMode) delete otcPatch.otcMonograph;
    else {
      const next = otcMode === 'reject' && otcPatch.otcMonograph ? undefined : mockNextOtcMonograph(n1Draft.patch as MockOtcPatch, otcPatch);
      if (next === undefined) {
        return HttpResponse.json(
          { error: { code: 'VALIDATION_ERROR', message: 'OTC 종류를 확인해 주세요', retryable: false, details: { fields: [{ loc: ['body', 'otcMonograph'], msg: 'invalid otcMonograph' }] }, traceId: 'mock-otc-monograph' } },
          { status: 400 },
        );
      }
      otcPatch.otcMonograph = next;
    }
    n1Draft.patch = { ...n1Draft.patch, ...patch };
    jobState = {
      ...jobState,
      productName: n1Draft.patch.productName ?? null,
      productCode: n1Draft.patch.productCode ?? null,
    };
    const { productName, productCode, targetCountry, regulatoryClass, targetLanguage, specType, categoryId, keywords, imageType } =
      n1Draft.patch;
    const response: ApiJob = {
      ...jobState,
      status: 'draft',
      currentStep: 'N1',
      userFacingStatus: 'draft',
      productName: productName ?? null,
      productCode: productCode ?? null,
      targetCountry: targetCountry ?? null,
      regulatoryClass: regulatoryClass ?? null,
      targetLanguage: targetLanguage ?? null,
      specType: specType ?? undefined,
      categoryId: categoryId ?? null,
      keywords: keywords ?? [],
      imageType: imageType ?? null,
      ...(otcMode ? { otcMonograph: otcPatch.otcMonograph ?? null } : {}),
      ...(salesSiteMode ? { salesSite: (n1Draft.patch as { salesSite?: string | null }).salesSite ?? null } : {}),
      ...('channelSpecId' in n1Draft.patch ? { channelSpecId: n1Draft.patch.channelSpecId ?? null } : {}),
    };
    return HttpResponse.json(response);
  }),

  // 작업 취소 (API-JOB-04) — 204 본문 없음. 어느 단계의 작업이든 취소된다. 취소한 작업을 다시 취소하면 404 다.
  http.delete('/jobs/:jobId', ({ params }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID || mockJobCancelled) return contractError(404, 'NOT_FOUND', `Job '${jobId}' not found`);
    mockJobCancelled = true;
    n1Draft = null;
    return new HttpResponse(null, { status: 204 });
  }),

  // ──────────────────────────────────────────
  // 처리 중단·직전 화면 복귀 (API-JOB-07, POST /jobs/:jobId/abort). 명세: N2·N4 처리 중만(아니면 409 INVALID_STATE), 진행 task 는
  // cancelled, N2 → draft/N1 · N4 → review/N3. 응답은 BE 회신 기준 현재 서버 모양 { returnTo, jobId } 다(명세는 { returnTo, job } —
  // FE 는 어느 쪽도 화면 전환 근거로 쓰지 않는다). 실패 상태(failed) 허용 여부는 명세에 명시되지 않아(BE 확인 필요) mock 은 받는다.
  // 작업 취소(DELETE)와 달리 작업·N1 값·섹션 포함 상태를 남긴다.
  // ──────────────────────────────────────────
  http.post('/jobs/:jobId/abort', async ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID || mockJobCancelled) return contractError(404, 'NOT_FOUND', `Job '${jobId}' not found`);

    const step = takeAbortScriptStep();
    if (step === 'invalid-state') return contractError(409, 'INVALID_STATE', '지금 상태에서는 중단할 수 없습니다');
    if (step === 'server-error') return contractError(500, 'INTERNAL_ERROR', '중단 처리 중 오류가 발생했습니다');
    if (step === 'drop-before-commit') return HttpResponse.error();
    if (step && typeof step === 'object') await new Promise((resolve) => setTimeout(resolve, step.delayMs));

    // N6 확장(BE 11/28 제안 · 실서버 미배포) — 최종 렌더 실패(failed · N6)만 review/N5 로 돌린다. 렌더 중·저장 대기·완료는
    // 409 INVALID_STATE(details.reason render_in_progress · render_completed). 번역문·layoutAdjust·섹션 포함·revision 은 그대로 둔다
    if (jobState.currentStep === 'N6') {
      if (!isN6RenderFailed() || jobState.status !== 'failed') {
        const reason = isN6RenderDone() ? 'render_completed' : 'render_in_progress';
        return HttpResponse.json(
          { error: { code: 'INVALID_STATE', message: '최종 렌더 실패 상태에서만 중단할 수 있습니다', retryable: false, details: { reason }, traceId: 'mock-trace' } },
          { status: 409 },
        );
      }
      // 실패한 최종 렌더 실행은 끝난 이력이다 — 다시 확정하면 새 실행을 만든다
      n6LatestRenderTaskId = null;
      jobState = { ...jobState, currentStep: 'N5', status: 'review', userFacingStatus: 'reviewing' };
      if (step === 'drop-after-commit') return HttpResponse.error();
      return HttpResponse.json({ returnTo: 'N5', job: jobState, jobId: jobState.id });
    }

    // ?scenario=n2-error·n4-error 는 GET /tasks 가 jobState 와 상관없이 실패를 돌려준다 — 그 단계에서 중단한 것으로 본다
    const scenarioStep = processingErrorScenarioAborted ? null : getProcessingErrorScenarioStep(request.referrer);
    const from = scenarioStep ?? jobState.currentStep;
    const isProcessing = scenarioStep != null || jobState.status === 'processing' || jobState.status === 'failed';
    if ((from !== 'N2' && from !== 'N4') || !isProcessing) {
      return contractError(409, 'INVALID_STATE', 'N2·N4 처리 중에만 중단할 수 있습니다');
    }

    // 진행 task 를 cancelled 로 — mock 진행·실패 script 를 모두 거둔다(다시 진행하면 새 실행이다)
    const flags = globalThis as Record<string, unknown>;
    flags[MOCK_N2_SCRIPT_FLAG] = undefined;
    flags[MOCK_N4_SCRIPT_FLAG] = undefined;
    flags[MOCK_N4_FAIL_FLAG] = undefined;
    if (scenarioStep) processingErrorScenarioAborted = true;
    let returnTo: 'N1' | 'N3';
    if (from === 'N2') {
      returnTo = 'N1';
      n1Draft = analyzedN1Draft ?? { patch: {}, sourceImages: [], nextSourceImageId: 101, failedOnce: new Set() };
      jobState = { ...jobState, currentStep: 'N1', userFacingStatus: 'draft', status: 'draft' };
      jobProcessingPollCount = 0;
    } else {
      returnTo = 'N3';
      // 섹션 포함·제외(sectionState)와 revision 은 그대로 둔다 — 서버가 N3 상태를 초기화하지 않는다
      jobState = { ...jobState, currentStep: 'N3', userFacingStatus: 'section_review', status: 'review' };
      n4PollIndex = 0;
    }

    if (step === 'drop-after-commit') return HttpResponse.error();
    return HttpResponse.json({ returnTo, jobId: jobState.id });
  }),

  // ──────────────────────────────────────────
  // N1 → N2 — 분석 시작 (API-ANL-01)
  //
  // draft 생성만으로 분석이 자동 시작되지 않는다 — 이 호출이 게이트다
  // (CLAUDE.md 원칙). 큐 등록까지만 202로 수락하고, 진행은 GET
  // /jobs/:jobId/tasks 폴링(아래)이 맡는다.
  // ──────────────────────────────────────────
  http.post('/jobs/:jobId/analyze', async ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);
    const flags = globalThis as Record<string, unknown>;
    flags.__pixlateMockAnalyzeBodies = [...((flags.__pixlateMockAnalyzeBodies as string[] | undefined) ?? []), await request.text()];

    // 실패 N2 [다시 시도] — 서버 검증은 ANL-01 그대로(실패 N2 를 다시 받는다 · 공개 명세 JobTasksN2Failed)
    if (jobState.currentStep === 'N2' && jobState.status === 'failed' && !mockJobCancelled) {
      const step = takeAnalyzeScriptStep();
      if (step === 'validation') return contractError(400, 'VALIDATION_ERROR', 'productName이 필요합니다');
      if (step === 'invalid-state') return contractError(409, 'INVALID_STATE', 'job is not in failed N2');
      if (step === 'server-error') return contractError(500, 'INTERNAL_ERROR', 'mock server error');
      if (step === 'drop-before-commit') return HttpResponse.error();
      if (step === 'refail') refailMockN2Run();
      else if (step === 'advance') {
        flags[MOCK_N2_SCRIPT_FLAG] = undefined;
        jobProcessingPollCount = 0;
        jobState = { ...jobState, currentStep: N2_PROCESSING_STAGE.next, userFacingStatus: N2_PROCESSING_STAGE.nextUserFacingStatus, status: 'review' };
      } else if (typeof step === 'object') analyzeRetryQueuedPolls = Math.max(1, step.queuedPolls);
      else restartMockN2Run();
      if (step === 'drop-after-commit') return HttpResponse.error();
      if (step === 'server-error-after-commit') return contractError(500, 'INTERNAL_ERROR', 'mock server error');
      return HttpResponse.json({ jobId: jobState.id, taskId: 2 } satisfies ApiAcceptedTask, { status: 202 });
    }
    // 실제 analyze 게이트: draft · 원본 존재 · product_name
    if (!n1Draft) return contractError(409, 'INVALID_STATE', 'draft 작업이 아닙니다');
    if (n1Draft.sourceImages.length === 0) return contractError(400, 'VALIDATION_ERROR', '원본 이미지가 필요합니다');
    if (!n1Draft.patch.productName) return contractError(400, 'VALIDATION_ERROR', 'productName이 필요합니다');
    analyzedN1Draft = n1Draft;
    n1Draft = null;

    jobState = { ...jobState, currentStep: 'N2', userFacingStatus: 'analyzing', status: 'processing' };
    jobProcessingPollCount = 0;

    const response: ApiAcceptedTask = { jobId: jobState.id, taskId: 1 };
    return HttpResponse.json(response, { status: 202 });
  }),

  // ──────────────────────────────────────────
  // N3 — 섹션 목록 조회. 2단계(API 계약 정합화): 실제 응답 shape인
  // SectionList({exclude, include}, 숫자 id, {x,y,w,h} bbox)로 맞췄다 —
  // 이전 mock은 {sections: [...]}에 문자열 id를 그대로 얹어 실제로 없는
  // 계약처럼 보이게 했었다. 인메모리 bucket 상태(sectionState)는 그대로
  // 두고, 응답을 조립하는 시점에만 toWireSection으로 변환한다.
  // ──────────────────────────────────────────
  http.get('/jobs/:jobId/sections', ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);

    const wireSections = mockSectionsResponse.sections.map((sec) => {
      const state = sectionState.get(sec.sectionId);
      const wire = toWireSection(
        sec,
        state?.bucket ?? sec.bucket,
        state?.exclusionReason ?? sec.exclusionReason,
        state?.excludedStage ?? sec.excludedStage,
      );
      if (isN3ChannelPolicyScenario(request.referrer)) return applyN3ChannelPolicyVariant(wire);
      return isN3CardVariantsScenario(request.referrer) ? applyN3CardVariant(wire) : wire;
    });

    const response: ApiSectionList = {
      exclude: wireSections.filter((s) => s.bucket === 'exclude'),
      include: wireSections.filter((s) => s.bucket === 'include'),
    };
    if (isN5ErrorScenario(request.referrer) && jobState.currentStep === 'N5') {
      response.include = [...(response.include ?? []), n5ErrorRestoredSectionListItem];
    }
    return HttpResponse.json(response);
  }),

  // ──────────────────────────────────────────
  // N3 — 섹션 상세(API-SEC-02). 계약상 판정 근거 전체를 준다. 목록과 같은
  // 인메모리 bucket 상태로 조립한다.
  // ──────────────────────────────────────────
  http.get('/jobs/:jobId/sections/:sectionId', ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);

    const sectionIdNum = Number(params.sectionId);
    if (isN5ErrorScenario(request.referrer) && sectionIdNum === n5ErrorRestoredSectionDetail.id) {
      return HttpResponse.json(n5ErrorRestoredSectionDetail);
    }
    const sec = mockSectionsResponse.sections.find((s) => toNumericId(s.sectionId) === sectionIdNum);
    if (!sec) return notFound(`Section '${params.sectionId}' not found`);

    const state = sectionState.get(sec.sectionId);
    const wire = toWireSection(
      sec,
      state?.bucket ?? sec.bucket,
      state?.exclusionReason ?? sec.exclusionReason,
      state?.excludedStage ?? sec.excludedStage,
    );
    return HttpResponse.json(isN3ChannelPolicyScenario(request.referrer) ? applyN3ChannelPolicyVariant(wire) : wire);
  }),

  // ──────────────────────────────────────────
  // N3 / N5 — 섹션 bucket 변경 (포함 / 제외 전환). 2단계: 실제 계약대로
  // sectionId는 path의 숫자, body는 { action: 'restore' | 'exclude' }다 —
  // 이전 mock의 { bucket } body는 실제 계약에 없다. restore=include로
  // 이동, exclude=exclude로 이동. exclusionReason은 사용자 입력 필드가
  // 아니라 항상 null로 비운다. excludedStage는 클라이언트가 보내지 않는다 —
  // 서버가 현재 job 단계(jobState.currentStep)를 기준으로 판단한다. 응답은
  // 갱신된 전체 Section이다(이전 mock처럼 {sectionId,bucket} 부분 응답이
  // 아니다).
  // ──────────────────────────────────────────
  http.patch('/jobs/:jobId/sections/:sectionId', async ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);

    const sectionIdNum = Number(params.sectionId);
    const body = (await request.json()) as Record<string, unknown>;
    const key = request.headers.get('Idempotency-Key');
    // sectionPatch 1. 형식 — action · 정의되지 않은 키 · revision 정수 · 키가 있으면 revision 필수(422)
    if (body.action !== 'restore' && body.action !== 'exclude') {
      return n5LayoutError(422, 'VALIDATION_ERROR', "action은 'restore' 또는 'exclude'여야 합니다", { fields: [{ loc: ['body', 'action'], msg: 'invalid' }] });
    }
    if (Object.keys(body).some((k) => k !== 'action' && k !== 'revision') || ('revision' in body && !Number.isInteger(body.revision)) || (key && !('revision' in body))) {
      return n5LayoutError(422, 'VALIDATION_ERROR', 'request validation failed', { fields: [{ loc: ['body', 'revision'], msg: 'revision is required with Idempotency-Key' }] });
    }
    const bucket: SectionBucket = body.action === 'restore' ? 'include' : 'exclude';
    const sentRevision = typeof body.revision === 'number' ? body.revision : null;

    // N5 프리뷰 섹션(501~505)
    const n5Section = n5PreviewSectionState.find((s) => s.id === sectionIdNum);
    if (n5Section) {
      return withMockIdempotency({ operation: 'sectionPatch', jobId, targetId: sectionIdNum, key, body, referrer: request.referrer }, () => {
        // 4. revision — 같은 상태 요청이어도 먼저 검사한다
        if (sentRevision != null && sentRevision !== sectionRevisionOf(n5Section.id)) {
          return n5LayoutError(409, 'REVISION_CONFLICT', 'section was changed', { current: toWireN5Section(n5Section) });
        }
        // 5. N5 에서 N3 제외 섹션 복원 거절(같은 상태 판정보다 먼저)
        if (jobState.currentStep === 'N5' && n5Section.excludedStage === 'N3') {
          return n5LayoutError(409, 'INVALID_STATE', 'N3에서 제외된 섹션은 N5에서 변경할 수 없습니다', { reason: 'n3_excluded_section' });
        }
        // 6. 이미 같은 상태 — 변경 없음(revision 그대로)
        if (n5Section.bucket === bucket) return HttpResponse.json(toWireN5Section(n5Section));
        const updated: MockN5PreviewSection =
          bucket === 'include'
            ? { ...n5Section, bucket: 'include', excludedStage: null }
            : { ...n5Section, bucket: 'exclude', excludedStage: (jobState.currentStep as 'N3' | 'N5' | undefined) ?? null };
        n5PreviewSectionState = n5PreviewSectionState.map((s) => (s.id === updated.id ? updated : s));
        mockSectionRevisions.set(updated.id, sectionRevisionOf(updated.id) + 1);
        return HttpResponse.json(toWireN5Section(updated));
      });
    }

    const sec = mockSectionsResponse.sections.find((s) => toNumericId(s.sectionId) === sectionIdNum);
    if (!sec || !sectionState.has(sec.sectionId)) {
      return notFound(`Section '${params.sectionId}' not found`);
    }

    return withMockIdempotency({ operation: 'sectionPatch', jobId, targetId: sectionIdNum, key, body, referrer: request.referrer }, () => {
      const current = sectionState.get(sec.sectionId)!;
      if (sentRevision != null && sentRevision !== sectionRevisionOf(sectionIdNum)) {
        return n5LayoutError(409, 'REVISION_CONFLICT', 'section was changed', {
          current: toWireSection(sec, current.bucket, current.exclusionReason, current.excludedStage),
        });
      }
      if (current.bucket === bucket) {
        return HttpResponse.json(toWireSection(sec, current.bucket, current.exclusionReason, current.excludedStage));
      }
      const excludedStage = bucket === 'include' ? null : (jobState.currentStep as JobCurrentStep | undefined) ?? null;
      sectionState.set(sec.sectionId, { bucket, exclusionReason: null, excludedStage });
      mockSectionRevisions.set(sectionIdNum, sectionRevisionOf(sectionIdNum) + 1);
      return HttpResponse.json(toWireSection(sec, bucket, null, excludedStage));
    });
  }),

  // ──────────────────────────────────────────
  // N1 — 소스 이미지 목록 조회 (x-screen: N1, N3 재사용 가능). 아직 어떤
  // 화면도 호출하지 않는다 — lib/queries/pixlate.ts의 useSourceImagesQuery
  // 추가에 대응하는 mock만 먼저 갖춰 둔다.
  // ──────────────────────────────────────────
  http.get('/jobs/:jobId/source-images', ({ params }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);
    // N1(draft)에서는 그 draft 에 올린 원본이다 — N2 중단 뒤 N1 복원이 같은 목록을 받는다
    if (jobState.currentStep === 'N1' && n1Draft) return HttpResponse.json(sortedDraftImages(n1Draft));
    return HttpResponse.json(mockN3SourceImages);
  }),

  // ──────────────────────────────────────────
  // N3 → N4 — 이대로 진행 (API-SEC-04)
  //
  // 전 섹션 제외면 409 ALL_SECTIONS_EXCLUDED(N5 confirm과 같은 규칙, N3 자신의
  // sectionState 기준). include≥1이면 큐 등록(202) — 진행은 GET
  // /jobs/:jobId/tasks 폴링이 맡는다. 구 /api/jobs/:jobId/status/advance
  // (mock 임시 계약)를 대체한다.
  // ──────────────────────────────────────────
  http.post('/jobs/:jobId/sections/proceed', ({ params }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);

    const hasIncludedSection = [...sectionState.values()].some((s) => s.bucket === 'include');
    if (!hasIncludedSection) {
      return HttpResponse.json(
        {
          error: {
            code: 'ALL_SECTIONS_EXCLUDED',
            message: '모든 섹션이 제외되어 진행할 수 없습니다. 최소 1개 섹션을 포함해야 합니다.',
            retryable: false,
            details: null,
            traceId: `mock-trace-${Date.now()}`,
          },
        },
        { status: 409 },
      );
    }

    jobState = { ...jobState, currentStep: 'N4', userFacingStatus: 'translating', status: 'processing' };
    n4PollIndex = 0;

    const response: ApiAcceptedTask = { jobId: jobState.id, taskId: 2 };
    return HttpResponse.json(response, { status: 202 });
  }),

  // ──────────────────────────────────────────
  // N5 — 실제 계약(v3.4.2) 조회. mock 전용 /api 프리픽스를 쓰지 않는다 —
  // 실제 backend 상대경로(/jobs/...)를 그대로 흉내낸다.
  //
  // 5단계: 구 /api/jobs/:jobId/review·preview(v3.4.1) handler와 N5 stress
  // job 2종(job_mock_stress_001/002)은 호출부가 전혀 남지 않아 제거했다 —
  // 새 엔드포인트(/jobs/:jobId 등)는 MOCK_JOB_ID만 인식하므로, 그 stress job id로는
  // 애초에 도달할 수 없었다(고아 상태였다).
  // ──────────────────────────────────────────
  // N1→N2 hard navigation 조사(9단계)로 확인: 이 REST 경로(GET /jobs/:jobId,
  // job 상태 조회)는 실제 페이지 라우트 app/jobs/[jobId]/page.tsx와 URL이
  // 우연히 같다. Next.js App Router가 router.push 소프트 내비게이션에 쓰는
  // RSC flight fetch도 같은 URL로 RSC:1 헤더를 달아 나간다 — 이 핸들러가
  // 그 요청까지 가로채 JSON을 돌려주면(RSC flight 포맷이 아니므로) 라우터가
  // 유효하지 않은 응답으로 보고 전체 페이지 하드 네비게이션으로 폴백한다
  // (Playwright network 계측으로 실측: RSC fetch 직후 resourceType=document
  // 요청이 별도로 발생). RSC 헤더가 있는 요청은 mock을 거치지 않고 실제 dev
  // 서버로 그대로 흘려보낸다 — happy path 응답 자체(jobState)는 그대로다.
  http.get('/jobs/:jobId', ({ params, request }) => {
    if (request.headers.get('RSC') != null) return passthrough();

    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);
    const serverCancel = mockServerCancel();
    if (serverCancel) return HttpResponse.json({ ...jobState, status: 'cancelled', userFacingStatus: 'cancelled', ...cancelReasonField(serverCancel, 'job') });
    // N1(draft) — PATCH 로 저장한 N1 값을 함께 돌려준다(N2 중단 뒤 N1 복원)
    if (jobState.currentStep === 'N1' && n1Draft) {
      const { productName, productCode, targetCountry, regulatoryClass, targetLanguage, specType, categoryId, keywords, imageType } = n1Draft.patch;
      return HttpResponse.json({
        ...jobState,
        specType: specType ?? jobState.specType,
        productName: productName ?? null,
        productCode: productCode ?? null,
        targetCountry: targetCountry ?? null,
        regulatoryClass: regulatoryClass ?? null,
        targetLanguage: targetLanguage ?? null,
        categoryId: categoryId ?? null,
        keywords: keywords ?? [],
        imageType: imageType ?? null,
        ...(mockOtcMonographMode() ? { otcMonograph: (n1Draft.patch as MockOtcPatch).otcMonograph ?? null } : {}),
        ...(mockSalesSiteMode() ? { salesSite: (n1Draft.patch as { salesSite?: string | null }).salesSite ?? null } : {}),
        ...('channelSpecId' in n1Draft.patch ? { channelSpecId: n1Draft.patch.channelSpecId ?? null } : {}),
      } satisfies ApiJob);
    }
    // A+ 실사용 Mock(enabled) — 흐름 작업을 A+ 작업(site + A+ 채널 · 고정 판)으로 보인다
    const aplusOverride = mockAplusJobOverride();
    return HttpResponse.json(aplusOverride ? { ...jobState, ...aplusOverride } : jobState);
  }),

  http.get('/jobs/:jobId/blocks', ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);

    const sectionIdParam = new URL(request.url).searchParams.get('sectionId');
    const sectionId = sectionIdParam != null ? Number(sectionIdParam) : undefined;
    return HttpResponse.json(withSectionInputFingerprint(getN5BlocksFromState(sectionId, request.referrer), request.referrer));
  }),

  http.get('/jobs/:jobId/preview', ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);
    advanceMockPreviewAttempts(request.referrer);
    const { preview } = buildMockN5PreviewWithRender(request.referrer);
    if (isN5ErrorScenario(request.referrer)) {
      return HttpResponse.json({
        ...preview,
        // 505 렌더링 실패는 render.attempt(failed)·result=null 로 이미 덮었다 — JOB-05 item과 함께 본다
        sections: preview.sections.map((s) => (s.id === 502 ? { ...s, signals: [{ code: 'logo_match_failed', reason: '정품 로고 매칭에 실패했습니다' }] } : s)),
      });
    }
    return HttpResponse.json(withMockPresignRotation(preview, request.referrer));
  }),

  // ──────────────────────────────────────────
  // N5 — 번역문 수정 (API-CFM-02, v3.4.2)
  //
  // { trans1, revision } → revision 불일치 시 409 REVISION_CONFLICT
  // (error.details.current에 최신 block). 성공 시 { block, rerenderTaskId }.
  // char_count는 즉시 반영, overflow/autoAdjust는 GET /tasks가 done을
  // 돌려준 뒤에만 갱신한다.
  // ──────────────────────────────────────────
  http.patch('/jobs/:jobId/blocks/:blockId', async ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);

    const blockId = Number(params.blockId);
    seedN5LegacyLayout(request.referrer);
    const body = (await request.json()) as Record<string, unknown>;
    // 저장 공통 — 같은 키·같은 요청은 최초 응답 재생, 다른 요청은 409 DUPLICATE(lib/mock-api/idempotency-store.ts)
    return withMockIdempotency(
      { operation: 'blockPatch', jobId, targetId: blockId, key: request.headers.get('Idempotency-Key'), body, referrer: request.referrer },
      () => applyMockBlockPatch(blockId, body, request.referrer),
    );
  }),

  // ──────────────────────────────────────────
  // 비동기 큐 상태 polling (API-JOB-05, x-screen: N2·N4·N6)
  //
  // 오늘(N1→N6 happy path)부터 이 엔드포인트가 세 가지 진행을 함께 나른다 —
  // ① N5 block 재렌더 task(n5TaskState, PATCH /blocks/:id가 등록. 기존 로직
  // 그대로 유지) ② N2/N4 job 단계 진행(advanceJobProcessing, jobState.currentStep이
  // N2/N4일 때만 poll count를 늘려 다음 단계로 전환) ③ N6 job 단위 render
  // task(n6RenderTaskState, confirm/POST render가 등록 — taskType은 같은
  // 'render'지만 unitType='job'으로 n5TaskState의 unitType='text_block'과
  // 구분한다). 응답 wrapper의 currentStep/userFacingStatus/jobStatus는 항상
  // jobState를 그대로 반영한다 — FE(page.tsx)가 이 값으로만 다음 화면을
  // 고른다(별도 계산 없음).
  // ──────────────────────────────────────────
  // ──────────────────────────────────────────
  // JOB-06 실패 작업 재시도 — translate·render 의 failed 만. 새 시도 행(새 taskId)을 만들고 그 JobAsyncTaskItem 을 돌려준다.
  // 그 밖(이미 재시도함·실패가 아님·모르는 task)은 409 RETRY_NOT_ALLOWED
  // ──────────────────────────────────────────
  http.post('/jobs/:jobId/tasks/:taskId/retry', ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);
    const taskId = Number(params.taskId);
    const notAllowed = () => n5LayoutError(409, 'RETRY_NOT_ALLOWED', '다시 시도할 수 없는 작업입니다', null);
    if (n5RetriedTaskIds.has(taskId)) return notAllowed();

    // 시나리오 실패 task(n5-errors) 또는 이 화면 저장의 재렌더 실패 시도
    const scenarioItem = isN5ErrorScenario(request.referrer) ? getN5ErrorFailedItems().find((item) => item.taskId === taskId) : undefined;
    const ownFailedSection = [...n5SectionRenderState.entries()].find(
      ([, render]) => render.attempt?.taskId === taskId && render.attempt.status === 'failed',
    )?.[0];
    const failed = scenarioItem && scenarioItem.status === 'failed' && scenarioItem.retryable ? scenarioItem : null;
    if (!failed && ownFailedSection == null) return notAllowed();

    const newTaskId = ++n5TaskIdCounter;
    n5RetriedTaskIds.add(taskId);
    if (failed?.taskType === 'translate') {
      n5TranslateRetryState.set(newTaskId, { blockId: failed.unitId as number, pollCount: 0 });
      return HttpResponse.json({
        taskId: newTaskId, taskType: 'translate', unitType: 'text_block', unitId: failed.unitId, status: 'pending', uiStatus: 'retrying',
        retryCount: 1, maxRetry: 3, retryable: false, errorCode: null, revision: null,
      });
    }
    if (failed && failed.taskType !== 'render') return notAllowed();
    const sectionId =
      ownFailedSection ??
      (failed!.unitType === 'section' ? (failed!.unitId as number) : (n5BlockState.get(failed!.unitId as number)?.sectionId as number));
    const blockId = [...n5BlockState.values()].find((block) => block.sectionId === sectionId)?.id as number;
    n5TaskState.set(newTaskId, { blockId, pollCount: 0, createdAt: Date.now() });
    n5RenderRetryTaskIds.add(newTaskId);
    const current = n5SectionRenderState.get(sectionId) ?? { result: null, attempt: null };
    n5SectionRenderState.set(sectionId, { ...current, attempt: { taskId: newTaskId, status: 'pending', errorCode: null, retryable: false } });
    return HttpResponse.json({
      taskId: newTaskId, taskType: 'render', unitType: 'section', unitId: sectionId, status: 'pending', uiStatus: 'retrying',
      retryCount: 1, maxRetry: 3, retryable: false, errorCode: null, revision: null,
    });
  }),

  http.get('/jobs/:jobId/tasks', ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);

    const serverCancel = mockServerCancel();
    if (serverCancel) {
      return HttpResponse.json({
        jobStatus: 'cancelled',
        currentStep: jobState.currentStep,
        userFacingStatus: 'cancelled',
        progress: 0,
        total: 0,
        done: 0,
        failedCount: 0,
        stages: [],
        items: [],
        ...cancelReasonField(serverCancel, 'tasks'),
      });
    }

    // ?scenario=n2-error·n4-error — 단계를 진행시키지 않고 전체 실패 화면에 고정한다
    const errorScenarioStep = processingErrorScenarioAborted ? null : getProcessingErrorScenarioStep(request.referrer);
    if (errorScenarioStep) {
      return HttpResponse.json({
        jobStatus: 'failed',
        currentStep: errorScenarioStep,
        userFacingStatus: 'failed',
        progress: 0,
        total: 0,
        done: 0,
        failedCount: 0,
        stages: [],
        items: [],
      });
    }

    // ?qaTypeset=1 — Mock 조판 미리보기로 바로 들어간다. N5 이전 단계만 건너뛰고, 확정 뒤 N6 흐름은 그대로 둔다
    if (isTypesetQaUrl(request.referrer) && ['N1', 'N2', 'N3', 'N4'].includes(jobState.currentStep ?? '')) {
      jobState = { ...jobState, currentStep: N4_NEXT_STEP, userFacingStatus: N4_NEXT_USER_FACING_STATUS, status: 'review' };
    }

    const items: ApiJobAsyncTaskItem[] = [];

    if (isN5ErrorScenario(request.referrer) && jobState.currentStep === 'N5') {
      items.push(...getN5ErrorFailedItems().filter((item) => !n5RetriedTaskIds.has(item.taskId as number)));
    }

    let n6RenderProgress: number | null = null;
    if (n6LatestRenderTaskId != null) {
      const state = n6RenderTaskState.get(n6LatestRenderTaskId);
      if (state?.failure) {
        items.push({
          taskId: n6LatestRenderTaskId,
          taskType: 'render',
          unitType: 'job',
          unitId: jobState.id,
          status: 'failed',
          uiStatus: 'failed',
          retryCount: 0,
          maxRetry: 3,
          retryable: state.failure.retryable,
          errorCode: state.failure.errorCode,
          revision: null,
        });
      } else if (state) {
        state.pollCount += 1;
        const done = state.pollCount >= N6_RENDER_DONE_POLLS;
        n6RenderProgress = done ? 1 : state.pollCount / N6_RENDER_DONE_POLLS;
        items.push({
          taskId: n6LatestRenderTaskId,
          taskType: 'render',
          unitType: 'job',
          unitId: jobState.id,
          status: done ? 'done' : 'running',
          uiStatus: done ? 'done' : 'running',
          retryCount: 0,
          maxRetry: 3,
          retryable: false,
          errorCode: null,
          revision: null,
        });
        // 렌더가 이 polling에서 막 완료됐고 아직 job이 'done'으로 넘어가지
        // 않았으면 여기서 전환한다 — save(API-FIN-06)는 "렌더 성공 확인 후
        // done/N6"이 전제이므로, 그 확인을 이 시점에 반영해 둔다.
        if (done && jobState.currentStep === 'N6' && jobState.userFacingStatus !== 'done') {
          jobState = { ...jobState, userFacingStatus: 'done', status: 'done' };
        }
      }
    }

    for (const [taskId, blockId] of n5CancelledTaskState.entries()) {
      items.push({
        taskId,
        taskType: 'render',
        unitType: 'text_block',
        unitId: blockId,
        // 계약상 /tasks 는 cancelled 항목을 빼지만, 남아 있는 경우도 견디는지 보는 방어 모드다(uiStatus 에는 cancelled 값이 없다)
        status: 'cancelled',
        retryCount: 0,
        maxRetry: 3,
        retryable: false,
        errorCode: 'SUPERSEDED',
        revision: null,
      });
    }

    // 번역 재시도 — 조회 2번째에 끝나며 그 블록에 번역문이 생긴다(translation_failed 해제)
    for (const [taskId, state] of n5TranslateRetryState.entries()) {
      state.pollCount += 1;
      const done = state.pollCount >= 2;
      if (done && !n5ErrorTranslationRecovered.has(state.blockId)) {
        const block = n5BlockState.get(state.blockId);
        if (block) n5BlockState.set(state.blockId, { ...block, trans1: block.trans1 || 'Certified authentic', revision: (block.revision ?? 1) + 1 });
        n5ErrorTranslationRecovered.add(state.blockId);
      }
      items.push({
        taskId,
        taskType: 'translate',
        unitType: 'text_block',
        unitId: state.blockId,
        status: done ? 'done' : 'running',
        uiStatus: done ? 'done' : 'retrying',
        retryCount: 1,
        maxRetry: 3,
        retryable: false,
        errorCode: null,
        revision: null,
      });
    }

    for (const [taskId, state] of n5TaskState.entries()) {
      if (n5RetriedTaskIds.has(taskId)) continue; // 재시도된 실패 시도는 이력이다 — 현재 목록에 다시 내지 않는다
      advanceMockTask(state, request.referrer);
      const block = n5BlockState.get(state.blockId);
      // "실패유도"를 trans1에 넣으면 이 task가 실패로 끝난다 — 실패/polling
      // 종료 경로를 mock에서도 재현하기 위한 테스트 전용 hook이다.
      const forceFail = (block?.trans1?.includes('실패유도') ?? false) && !n5RenderRetryTaskIds.has(taskId);

      if (state.pollCount < 2) {
        items.push({
          taskId,
          taskType: 'render',
          unitType: 'text_block',
          unitId: state.blockId,
          status: 'running',
          uiStatus: 'running',
          retryCount: 0,
          maxRetry: 3,
          retryable: false,
          errorCode: null,
          revision: null,
        });
        continue;
      }

      if (forceFail) {
        items.push({
          taskId,
          taskType: 'render',
          unitType: 'text_block',
          unitId: state.blockId,
          status: 'failed',
          uiStatus: 'failed',
          retryCount: 0,
          maxRetry: 3,
          retryable: true,
          errorCode: 'RENDER_FAILED',
          revision: block?.revision ?? null,
        });
        continue;
      }

      // 재렌더 완료 — 이 시점에야 overflow/autoAdjust를 갱신한다(계약대로
      // PATCH 응답 시점이 아니라 재렌더 완료 시점에 반영).
      if (block) {
        const overflow = block.charLimit != null && (block.trans1?.length ?? 0) > block.charLimit;
        n5BlockState.set(state.blockId, {
          ...block,
          overflow,
          autoAdjust: overflow ? { fontScale: 0.85, lineBreakApplied: true } : null,
        });
      }
      items.push({
        taskId,
        taskType: 'render',
        unitType: 'text_block',
        unitId: state.blockId,
        status: 'done',
        uiStatus: 'done',
        retryCount: 0,
        maxRetry: 3,
        retryable: false,
        errorCode: null,
        revision: n5BlockState.get(state.blockId)?.revision ?? null,
      });
    }

    const jobProgress = advanceJobProcessing();
    // 실패 시나리오 flag·N2 e2e script 에서만 job 단계 item 이 붙는다(정상 흐름은 빈 배열).
    const jobItems = jobProgress.items ?? [];
    const allItems = [...items, ...jobItems];
    // n6 render item(job 단위)과 n5 rerender item(block 단위) 둘 다 여기 속한다
    // — N2/N4 job 단계 진행(advanceJobProcessing)과는 별도 진행률 소스라 있으면
    // 이쪽을 우선한다(과거 이름 hasN5Items를 오늘 N6 항목도 포함하도록 재사용).
    const hasTaskItems = items.length > 0;

    return HttpResponse.json({
      jobStatus: jobState.status,
      currentStep: jobState.currentStep,
      userFacingStatus: jobState.userFacingStatus,
      progress:
        n6RenderProgress ?? (hasTaskItems ? items.filter((i) => i.status === 'done').length / items.length : jobProgress.progress),
      total: hasTaskItems ? items.length : jobProgress.total,
      done: hasTaskItems ? items.filter((i) => i.status === 'done').length : jobProgress.done,
      failedCount: allItems.filter((i) => i.status === 'failed').length,
      stages: jobProgress.stages,
      items: allItems,
      // 계약: currentStep=N2 일 때만 싣고, 그 밖에는 속성을 생략한다(null 을 보내지 않는다)
      ...(jobState.currentStep === 'N2' && jobProgress.analysisProgress
        ? { analysisProgress: jobProgress.analysisProgress }
        : {}),
      // 계약(BE PR #157): failed · N4 이고 진행 중인 하류 실행이 있을 때만 싣는다 — 그 밖에는 속성을 생략한다
      ...(jobState.currentStep === 'N4' && jobState.status === 'failed' && (globalThis as Record<string, unknown>)[MOCK_N4_JOB_RETRY_FLAG] != null
        ? { jobRetry: (globalThis as Record<string, unknown>)[MOCK_N4_JOB_RETRY_FLAG] }
        : {}),
    });
  }),

  // ──────────────────────────────────────────
  // N4 오류 작업 단위 재시도 (API-JOB-08, POST /jobs/:jobId/resume) — BE PR #157(9300950) 합의 계약 · 실서버 미배포.
  // 요청 본문 없음. failed · N4 만 받는다(그 밖 409 INVALID_STATE). 차단이 있으면 아무것도 바꾸지 않고 409 RETRY_NOT_ALLOWED.
  // 202 { jobId, status, currentStep, retriedTaskIds, fallbackSectionIds } — 두 배열은 항상 있다.
  // ──────────────────────────────────────────
  http.post('/jobs/:jobId/resume', async ({ params }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID || mockJobCancelled) return contractError(404, 'NOT_FOUND', `Job '${jobId}' not found`);
    const step = takeResumeScriptStep();
    if (step === 'already-running') {
      restartMockN4Run();
      return contractError(409, 'INVALID_STATE', 'job is not in failed N4');
    }
    if (jobState.currentStep !== 'N4' || jobState.status !== 'failed' || step === 'invalid-state') {
      return contractError(409, 'INVALID_STATE', 'job is not in failed N4');
    }
    if (typeof step === 'object') {
      return HttpResponse.json(
        { error: { code: 'RETRY_NOT_ALLOWED', message: 'job retry is blocked', retryable: false, details: { blocking: step.blocking }, traceId: 'mock-trace' } },
        { status: 409 },
      );
    }
    (globalThis as Record<string, unknown>)[MOCK_N4_JOB_RETRY_FLAG] = undefined;
    if (step === 'fallback') {
      const flags = globalThis as Record<string, unknown>;
      flags[MOCK_N4_SCRIPT_FLAG] = undefined;
      flags[MOCK_N4_FAIL_FLAG] = undefined;
      n4PollIndex = 0;
      jobState = { ...jobState, currentStep: N4_NEXT_STEP, status: 'review', userFacingStatus: N4_NEXT_USER_FACING_STATUS };
      return HttpResponse.json(
        { jobId: Number(jobState.id), status: jobState.status, currentStep: jobState.currentStep, retriedTaskIds: [], fallbackSectionIds: [501] },
        { status: 202 },
      );
    }
    restartMockN4Run();
    if (step === 'drop-after-commit') return HttpResponse.error();
    return HttpResponse.json(
      { jobId: Number(jobState.id), status: jobState.status, currentStep: jobState.currentStep, retriedTaskIds: [9002], fallbackSectionIds: [] },
      { status: 202 },
    );
  }),

  // ──────────────────────────────────────────
  // N5 — 검수 확정 = N5→N6 (API-CFM-04, v3.4.2)
  //
  // 전 섹션 제외 차단(409 ALL_SECTIONS_EXCLUDED), acknowledgedWarnings가
  // 현재 미해결 경고 집합과 다르면 409 INVALID_STATE(+details.warnings에
  // 현재 목록). 성공하면 job이 N6로 넘어간다 — 화면 전환을 구동하는
  // jobState를 여기서 직접 갱신한다(GET /jobs/:jobId/tasks가 그대로 반영).
  // ──────────────────────────────────────────
  http.post('/jobs/:jobId/confirm', async ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);

    // A+ 실사용 Mock — 포함 모듈 0개 · INVALID_STATE 스위치(lib/msw/aplus-live-handlers.ts)
    const aplusRejection = mockAplusConfirmRejection();
    if (aplusRejection) return aplusRejection;

    const hasIncludedSection = n5PreviewSectionState.some((s) => s.bucket === 'include');
    if (!hasIncludedSection) {
      return HttpResponse.json(
        {
          error: {
            code: 'ALL_SECTIONS_EXCLUDED',
            message: '모든 섹션이 제외되어 확정할 수 없습니다. 최소 1개 섹션을 포함해야 합니다.',
            retryable: false,
            details: null,
            traceId: `mock-trace-${Date.now()}`,
          },
        },
        { status: 409 },
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      acknowledgedWarnings?: { blockId: number; code: string }[];
    };
    const acknowledged = body.acknowledgedWarnings ?? [];
    const currentWarnings = computeCurrentN5Warnings(getN5BlocksFromState(undefined, request.referrer));
    if (!n5WarningSetsMatch(acknowledged, currentWarnings)) {
      return HttpResponse.json(
        {
          error: {
            code: 'INVALID_STATE',
            message: '확인하지 않은 경고가 있어 확정할 수 없습니다.',
            retryable: true,
            details: { warnings: currentWarnings },
            traceId: `mock-trace-${Date.now()}`,
          },
        },
        { status: 409 },
      );
    }

    // job→N6, status=review(스펙: "job→review/N6"). userFacingStatus는 'done'이
    // 아니라 'reviewing'으로 둔다 — 렌더가 아직 완료된 게 아니다(서버가 안 준
    // 완료 상태를 mock이 임의로 만들지 않는다). 최초 render task는 이 confirm
    // 트랜잭션이 자동 등록한다(계약: "최초 렌더는 confirm이 자동 등록") — GET
    // /jobs/:jobId/tasks polling이 이 task를 done으로 진행시키면 그 시점에
    // userFacingStatus가 'done'으로 바뀐다(아래 tasks 핸들러 참고).
    jobState = { ...jobState, currentStep: 'N6', status: 'review', userFacingStatus: 'reviewing' };
    registerOrReuseN6RenderTask();
    // 렌더 입력 오류(BE 11/28 제안) — 확정 트랜잭션에서 입력 구성이 실패하면 작업은 failed · N6 로 끝난다(200 은 그대로)
    if (isN6RenderFailed()) jobState = { ...jobState, status: 'failed', userFacingStatus: 'failed' };

    // 실제 서버 코드의 확정 응답은 세 필드다(명세의 전체 Job 이 아니다) — FE 는 두 모양 모두 받는다(lib/n5/confirm-response.ts)
    return HttpResponse.json({ jobId: jobState.id, status: jobState.status, currentStep: jobState.currentStep });
  }),

  // ──────────────────────────────────────────
  // N6 — 최종 이미지 (재)렌더링 트리거 (API-FIN-01)
  //
  // 최초 렌더는 confirm이 자동 등록한다(위 confirm 핸들러) — 이 엔드포인트는
  // 수동 재렌더용이지만, 진행 중인 task가 없거나(예: 개발 서버 모듈 재초기화)
  // failed일 때 FE가 호출해도 같은 upsert 규칙(멱등)으로 동작한다.
  // ──────────────────────────────────────────
  http.post('/jobs/:jobId/render', ({ params }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);

    // 경계 이탈로 실패한 같은 입력의 재시도는 받지 않는다(BE 제안 — 409 RETRY_NOT_ALLOWED · 자동 재시도 없음)
    const latest = n6LatestRenderTaskId != null ? n6RenderTaskState.get(n6LatestRenderTaskId) : undefined;
    if (latest?.failure?.errorCode === 'IMAGE_BOUNDARY_EXCEEDED' && !latest.failure.retryable) {
      return HttpResponse.json(
        { error: { code: 'RETRY_NOT_ALLOWED', message: '같은 입력으로 다시 렌더링할 수 없습니다', retryable: false, traceId: 'mock-boundary' } },
        { status: 409 },
      );
    }
    const renderTaskId = registerOrReuseN6RenderTask();
    return HttpResponse.json({ renderTaskId }, { status: 202 });
  }),

  // ──────────────────────────────────────────
  // N6 — 산출물 목록 + 구성요소 상태 (API-FIN-02)
  //
  // 렌더가 아직 done이 아니면 deliverables는 빈 배열, components는 전부
  // pending으로 돌려준다 — "렌더 전" 상태를 실패로 위장하지 않는다
  // (renderedUrl=null만으로 실패를 단정하지 않는 CLAUDE.md 원칙과 같은 축).
  // ──────────────────────────────────────────
  http.get('/jobs/:jobId/deliverables', ({ params }) => {
    const jobId = params.jobId as string;
    // 보관함 카드 작업 — 이미 렌더 · 저장이 끝난 작업이라 구성요소 상태만 준다(images · csv 활성, html · psd 비활성)
    if (isMockLibraryJob(jobId)) return HttpResponse.json({ deliverables: [], components: mockN6Components } satisfies ApiDeliverableList);
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);

    const renderDone = isN6RenderDone();
    const response: ApiDeliverableList = {
      // 결과 이미지는 그 최종 렌더를 등록한 순간의 서버 block snapshot 으로 만든다(고정 fixture 가 아니다)
      // A+ 실사용 Mock(enabled)이면 포함 모듈당 970×300 PNG(lib/msw/aplus-live-handlers.ts)
      deliverables: renderDone ? (mockAplusDeliverables() ?? mockN6DeliverablesFromSnapshot()) : [],
      components: renderDone
        ? mockN6Components
        : mockN6Components.map((c) => ({ ...c, status: 'pending', isGenerated: false, isActive: false })),
    };
    return HttpResponse.json(response);
  }),

  // ──────────────────────────────────────────
  // N6 — 규격 검증 상세 (API-FIN-03). deliverables와 같은 렌더 완료 전제.
  // ──────────────────────────────────────────
  http.get('/jobs/:jobId/validation', ({ params }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);

    return HttpResponse.json(isN6RenderDone() ? mockN6Validation : []);
  }),

  // ──────────────────────────────────────────
  // N6 — 산출물 묶음 생성 (API-FIN-04). components(셀러 선택)를 묶어
  // export.zip 1건을 발급한다 — 호출마다 새 artifactId(재사용/멱등 규칙은
  // 계약에 없다).
  // ──────────────────────────────────────────
  http.post('/jobs/:jobId/export', async ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID && !isMockLibraryJob(jobId)) return notFound(`Job '${jobId}' not found`);

    const body = (await request.json().catch(() => ({}))) as { components?: unknown };
    const components = Array.isArray(body.components)
      ? body.components.filter((c): c is string => typeof c === 'string')
      : [];
    if (components.length === 0) {
      return badRequest('components가 1개 이상 필요합니다');
    }
    // 계약(BE release/1.0.0): 지원하지 않는 구성요소(html·psd 등)가 하나라도 있으면 전체 400
    const unsupported = components.filter((c) => !N6_EXPORTABLE_COMPONENTS.includes(c));
    if (unsupported.length > 0) {
      return contractError(400, 'VALIDATION_ERROR', `unsupported export components: ${unsupported.join(', ')}`);
    }

    // e2e 전용 실패 주입 — 한 번만 500(생성 실패 시 다운로드를 이어가지 않는지 확인용)
    const failFlags = globalThis as { [MOCK_EXPORT_FAIL_ONCE_FLAG]?: boolean };
    if (failFlags[MOCK_EXPORT_FAIL_ONCE_FLAG]) {
      failFlags[MOCK_EXPORT_FAIL_ONCE_FLAG] = false;
      return HttpResponse.json(
        { error: { code: 'INTERNAL_ERROR', message: 'mock export failure', retryable: true, details: {}, traceId: 'mock' } },
        { status: 500 },
      );
    }

    const artifactId = n6ExportArtifactIdCounter++;
    // 계약(API-FIN-04): 둘 이상이면 zip 하나, 하나면 그 구성요소(csv·images)를 돌려준다
    const artifactType = (components.length > 1 ? 'zip' : components[0]) as ApiExportResponse['artifactType'];
    n6ExportArtifactState.set(artifactId, { jobId, artifactType, components });
    for (const c of components) n6GeneratedComponents.add(c);
    if (components.length > 1) n6GeneratedComponents.add('zip');

    if (takeMockFlag(MOCK_EXPORT_NO_ARTIFACT_ID_ONCE_FLAG)) {
      return HttpResponse.json({ artifactType, components }, { status: 201 });
    }
    const response: ApiExportResponse = { artifactId, artifactType, components };
    return HttpResponse.json(response, { status: 201 });
  }),

  // ──────────────────────────────────────────
  // N6 — 산출물 다운로드, presigned (API-FIN-05, 5분 만료). manifest·미생성·
  // 남의 job은 404 — 여기서는 "이 job이 만든 적 없는 artifactId"로 표현한다.
  // 실제 파일은 만들지 않는다 — mock presigned URL만 반환한다.
  // ──────────────────────────────────────────
  http.get('/jobs/:jobId/exports/:artifactId/download', ({ params }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID && !isMockLibraryJob(jobId)) return notFound(`Job '${jobId}' not found`);

    const artifactId = Number(params.artifactId);
    const artifact = n6ExportArtifactState.get(artifactId);
    // 다른 작업이 만든 산출물은 이 작업의 링크가 아니다(남의 job · 미생성 = 404)
    if (!artifact || artifact.jobId !== jobId) return notFound(`Export artifact '${artifactId}' not found`);
    if (takeMockFlag(MOCK_EXPORT_DOWNLOAD_NOT_FOUND_ONCE_FLAG)) return notFound(`Export artifact '${artifactId}' not found`);

    const fileName = artifact.artifactType === 'csv' ? 'export.csv' : 'export.zip'; // images 단독도 zip 묶음(BE 와 같음)
    return HttpResponse.json({
      url: `/mock/download/${fileName}?token=mock-presigned-${artifactId}`,
      fileName,
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    });
  }),

  // ──────────────────────────────────────────
  // N6 — 첫 다운로드 = 다운로드 링크 + 완료 기록 (API-FIN-05 POST · BE PR #160 4b1f18e 계약 · 미병합 · dev 미확인).
  // 순서: 취소 409 → 완료할 수 없는 상태(최종 렌더 미완료) 409 → 산출물 검증 404 → (저장 대기면) 완료 기록 → 링크.
  // 이미 완료(isSaved)면 상태 · savedAt 을 바꾸지 않고 링크만 준다 — 반복 · 응답 유실 뒤 재요청에도 완료 전이는 한 번이다.
  // ──────────────────────────────────────────
  http.post('/jobs/:jobId/exports/:artifactId/download', ({ params }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID || mockJobCancelled) return contractError(404, 'NOT_FOUND', `Job '${jobId}' not found`);
    if (mockServerCancel()) return contractError(409, 'INVALID_STATE', '취소된 작업');

    const step = takeFirstDownloadStep();
    if (step === 'drop-before-commit') return HttpResponse.error();
    if (step === 'server-error') return contractError(500, 'INTERNAL_ERROR', '다운로드 처리 중 오류가 발생했습니다');
    if (step === 'conflict') return contractError(409, 'INVALID_STATE', '지금 상태에서는 다운로드할 수 없습니다');

    if (jobState.currentStep !== 'N6' || !isN6RenderDone()) return contractError(409, 'INVALID_STATE', '최종 렌더가 성공하지 않았다');
    const artifactId = Number(params.artifactId);
    const artifact = n6ExportArtifactState.get(artifactId);
    if (!artifact) return contractError(404, 'NOT_FOUND', 'artifact not found');

    if (!jobState.isSaved) {
      jobState = { ...jobState, isSaved: true, status: 'done', userFacingStatus: 'done' };
      mockJobSavedAt = new Date().toISOString();
      const flags = globalThis as Record<string, unknown>;
      flags[MOCK_FIRST_DOWNLOAD_COMPLETIONS_FLAG] = (Number(flags[MOCK_FIRST_DOWNLOAD_COMPLETIONS_FLAG]) || 0) + 1;
    }
    if (step === 'drop-after-commit') return HttpResponse.error();

    const fileName = artifact.artifactType === 'csv' ? 'export.csv' : 'export.zip';
    return HttpResponse.json({
      url: `/mock/download/${fileName}?token=mock-presigned-${artifactId}`,
      fileName,
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    });
  }),

  // ──────────────────────────────────────────
  // N6 — 행별 개별 다운로드, 타입별 presigned (API-FIN-05, exportDownloadByType).
  // export 묶음 생성 없이 구성요소 하나만 바로 받는다 — artifactType(기본
  // zip) 쿼리로 images|csv|html을 지정한다. psd는 호출부가 항상 비활성이라
  // 여기 도달하지 않지만, 혹시 들어와도 404로 거절한다(생성된 적 없는 구성요소).
  // ──────────────────────────────────────────
  http.get('/jobs/:jobId/export/download', ({ params, request }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);

    const artifactType = new URL(request.url).searchParams.get('artifactType') ?? 'zip';
    if (!['zip', 'images', 'csv', 'html'].includes(artifactType)) {
      return badRequest("artifactType은 'zip'|'images'|'csv'|'html'이어야 합니다");
    }
    // 계약(exportDownloadByType): export_artifact 에 이미 만든 구성요소만 — 미생성은 404
    if (!isN6RenderDone() || !n6GeneratedComponents.has(artifactType)) {
      return notFound(`'${artifactType}' 구성요소가 아직 생성되지 않았습니다`);
    }

    const fileName = artifactType === 'csv' || artifactType === 'html' ? `export.${artifactType}` : 'export.zip';
    return HttpResponse.json({
      url: `/mock/download/${fileName}?token=mock-presigned-bytype-${artifactType}-${Date.now()}`,
      fileName,
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    });
  }),

  // ──────────────────────────────────────────
  // N6 — 저장 = 보관함 카드 생성 (API-FIN-06)
  //
  // "렌더 성공 확인 후 done/N6·is_saved=true" — 렌더가 아직 안 끝났으면 409
  // INVALID_STATE로 거절한다(계약: 409 상태 충돌).
  // ──────────────────────────────────────────
  http.post('/jobs/:jobId/save', ({ params }) => {
    const jobId = params.jobId as string;
    if (jobId !== MOCK_JOB_ID) return notFound(`Job '${jobId}' not found`);

    if (!isN6RenderDone()) {
      return HttpResponse.json(
        {
          error: {
            code: 'INVALID_STATE',
            message: '렌더가 완료되지 않아 저장할 수 없습니다.',
            retryable: true,
            details: null,
            traceId: `mock-trace-${Date.now()}`,
          },
        },
        { status: 409 },
      );
    }

    jobState = { ...jobState, isSaved: true, status: 'done', userFacingStatus: 'done' };
    mockJobSavedAt = new Date().toISOString();

    return HttpResponse.json(buildMockLibraryCardFromJobState(mockJobSavedAt));
  }),

  // ──────────────────────────────────────────
  // M1 — 보관함 카드 목록 (API-LIB-01, F-LST-02)
  //
  // 계약: job(is_saved=true) 투영. 고정 fixture(저장 완료 job들) 뒤에, 흐름 job이
  // 저장됐으면 그 카드도 함께 돌려준다. 미저장 job은 포함하지 않는다.
  // ──────────────────────────────────────────
  http.delete('/library/:jobId', ({ params }) => {
    if (!mockLibraryDeleteEnabled()) return contractError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
    const jobId = Number(params.jobId);
    const failIds = (globalThis as Record<string, unknown>).__pixlateMockLibraryDeleteFailIds;
    if (Array.isArray(failIds) && failIds.includes(jobId)) return contractError(500, 'INTERNAL_ERROR', 'mock library delete failure');
    if (!mockLibraryCards.some((c) => c.jobId === jobId) || mockDeletedLibraryJobIds.has(jobId)) return notFound(`Library card '${jobId}' not found`);
    mockDeletedLibraryJobIds.add(jobId);
    return new HttpResponse(null, { status: 204 });
  }),

  // brandId(서버 8cf2529) — 형식 오류 422, 0 이하 404 brand_not_found, 그 밖에는 그 브랜드 카드만(없으면 [])
  http.get('/library', ({ request }) => {
    const rawBrandId = new URL(request.url).searchParams.get('brandId');
    if (rawBrandId !== null && !/^-?\d+$/.test(rawBrandId)) return contractError(422, 'VALIDATION_ERROR', 'request validation failed');
    if (rawBrandId !== null && Number(rawBrandId) <= 0) return notFound('brand not found');
    const cards: ApiLibraryCard[] = mockLibraryCards.filter((c) => c.jobId == null || !mockDeletedLibraryJobIds.has(c.jobId));
    if (jobState.isSaved) cards.push(buildMockLibraryCardFromJobState(mockJobSavedAt));
    return HttpResponse.json(rawBrandId === null ? cards : cards.filter((c) => c.brandId === Number(rawBrandId)));
  }),

  // ──────────────────────────────────────────
  // Master — 국가/언어 기준 목록 (API-MST-01/02). M1 카드의 국가·언어 표시 이름 출처.
  // ──────────────────────────────────────────
  http.get('/master/countries', () => HttpResponse.json(mockMasterCountries)),
  http.get('/master/languages', () => HttpResponse.json(mockMasterLanguages)),
  // A+ 실사용 Mock 스위치가 있으면 A+ 행(amazon_us_aplus — 활성 · 비활성)을 덧붙인다(lib/msw/aplus-live-handlers.ts)
  http.get('/master/channel-specs', () => {
    const aplus = mockAplusChannelRow();
    return HttpResponse.json(aplus ? [...mockMasterChannelSpecs, aplus] : mockMasterChannelSpecs);
  }),
  // N1 카테고리 트리 (API-MST-04) — 실서버와 같은 Category 평면 배열
  http.get('/master/categories', () => HttpResponse.json(mockMasterCategories)),
  // 판매 사이트 목록(BE 12-01 제안 · 미배포) — 스위치가 없으면 지금 서버처럼 경로 없음(404)
  http.get('/master/sales-sites', () => {
    const mode = mockSalesSiteMode();
    if (!mode) return contractError(404, 'NOT_FOUND', 'Not Found');
    if (mode === 'list-failed') return contractError(500, 'INTERNAL_ERROR', '판매 사이트 목록을 불러오지 못했습니다');
    return HttpResponse.json(mockSalesSiteList(mode));
  }),

  // M2 — 브랜드 정보·로고 (lib/msw/m2-brand-handlers.ts)
  ...m2BrandHandlers,
  ...aplusLiveHandlers,

  // ──────────────────────────────────────────
  // presigned 다운로드 URL(mock) — 실제로는 S3 객체다. 위 download 응답의 url 이 이 경로를
  // 가리킨다. N6 폴더 직접 저장(FE fetch)을 mock 에서 확인할 수 있도록 작은 더미 바이트를
  // 돌려준다(실제 zip/csv 내용 아님). <a href> 다운로드도 같은 응답을 받는다.
  // ──────────────────────────────────────────
  http.get('/mock/download/:fileName', ({ params }) => {
    if (takeMockFlag(MOCK_PRESIGNED_FETCH_FAIL_ONCE_FLAG)) return HttpResponse.error();
    const fileName = params.fileName as string;
    const contentType = fileName.endsWith('.csv') ? 'text/csv' : 'application/zip';
    return new HttpResponse(`pixlate mock artifact: ${fileName}`, { headers: { 'Content-Type': contentType } });
  }),
];
