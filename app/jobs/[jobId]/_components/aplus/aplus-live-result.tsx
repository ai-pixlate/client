'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { AplusModule } from '@/app/_components/aplus/aplus-module';
import { type N6RenderAbort, N6ResultView } from '@/app/jobs/[jobId]/_components/n6-result-view';
import { APLUS_DESIGN, APLUS_DESIGN_SOURCE, APLUS_RENDERER_VERSION } from '@/lib/aplus/design-source';
import type { AplusRenderModel } from '@/lib/aplus/layout';
import { aplusAppliedToRenderLayout, readAplusAutoAdjust, resolveAplusAppliedLayout } from '@/lib/aplus/applied-layout';
import { readAplusSavedLayout } from '@/lib/aplus/live-review';
import { checkAplusRenderCompatibility, parseAplusPublicResult, readAplusJobVersions } from '@/lib/aplus/public-response';
import { aplusPublicReviewKey, buildAplusPublicReviewModel } from '@/lib/aplus/public-review';
import { type AplusSlotLayout, checkAplusSlotBox } from '@/lib/aplus/slot-save';
import { APLUS_SPEC, APLUS_SPEC_SOURCE } from '@/lib/aplus/spec-source';
import { classifyAplusJob } from '@/lib/aplus/channel';
import { isAplusAutoAdjustEnabled, isAplusLiveEnabled } from '@/lib/aplus/live-release';
import type { ApiJob } from '@/lib/api/n5-schema';
import { useAplusResultQuery, useJobQuery, useMasterChannelSpecsQuery } from '@/lib/queries/pixlate';

import { buildLiveModel } from './aplus-live-review';

// ─────────────────────────────────────────────────────────────────
// N6 — 실제 A+ 작업의 결과 화면(A+ 1.2.0 후속). N6 자리에서 A+ 실사용 릴리스 범위가 켜졌고 A+ 작업일 때만 그린다(page.tsx N6Gate).
// 원본 규격 N6(n6-result-view.tsx)의 패널 · 행 · 체크박스 · 배너 · 스크롤 영역을 그대로 쓴다(Figma 643:5523).
//
// BE #201 회신 ④ — A+ 최종 렌더 · 산출물은 원본 N6 와 같은 API 다(POST /confirm 이 최종 렌더 등록 → GET /tasks → POST /render(재시도) →
// GET /deliverables → POST /export → GET · POST /exports/{artifactId}/download → POST /save). 그래서 원본 N6ResultView 를 그대로 쓰고
// 보이는 것만 바꾼다(N6AplusVariant):
// - 렌더 중 · 실패 중 왼쪽: FE 렌더러 미리보기(포함 모듈만 · 저장된 문구 + 저장된 배치 · 「최종 결과물이 아닌 미리보기」). /preview 는 부르지 않는다.
// - 완료 뒤 왼쪽: 서버 산출물(포함 모듈당 970×300 PNG)을 서버 순서대로 한 장씩. 최종 렌더가 실패하면 산출물을 받지 않는다(부분 산출물 없음).
// - 재시도 · 중단: 원본 그대로(retryable=true 일 때만 [다시 시도] · false 면 [중단]만 — N5 복귀는 기존 /abort 계약 · release-scope 플래그).
// - 내보내기: components 는 csv · images 뿐(서버 값 그대로). baked/ · images/ 는 images ZIP 안의 폴더다 — 요청 값이 아니다. HTML · PSD 는 준비 중(요청 없음).
//   csv 단독 · images 생성 조건(렌더 완료 여부)은 서버가 components.isActive 로 알린다 — FE 는 원본 저장 · 다운로드 정책을 그대로 따른다.
// CSV 를 FE 에서 만들거나 서버 파일 경로를 지어내지 않는다.
// ─────────────────────────────────────────────────────────────────

const RENDER_BUNDLE = {
  specVersion: APLUS_SPEC_SOURCE.version,
  specSha256: APLUS_SPEC_SOURCE.sha256,
  designVersion: APLUS_DESIGN_SOURCE.version,
  designSha256: APLUS_DESIGN_SOURCE.sha256,
  compatibleSpecVersions: APLUS_DESIGN.compatibleSpecVersions,
  rendererVersion: APLUS_RENDERER_VERSION,
};

/**
 * N6 자리 — A+ 실사용 범위가 꺼져 있으면 원본 규격 N6 를 바로 그린다(지금과 같다).
 * 켜져 있으면 작업 규격을 확인한 뒤 고른다. 확인 전에는 원본 N6 를 그리지 않는다(A+ 작업에 POST /render 를 보내지 않기 위해).
 */
export function N6Gate({ jobId, abort }: { jobId: string; abort: N6RenderAbort }) {
  const [aplusLive] = useState(isAplusLiveEnabled);
  if (!aplusLive) return <N6ResultView jobId={jobId} abort={abort} />;
  return <N6GateLive jobId={jobId} abort={abort} />;
}

function N6GateLive({ jobId, abort }: { jobId: string; abort: N6RenderAbort }) {
  const jobQuery = useJobQuery(jobId);
  const channelSpecsQuery = useMasterChannelSpecsQuery();
  const kind = jobQuery.data ? classifyAplusJob(jobQuery.data, channelSpecsQuery.data ?? null) : 'unknown';
  if (kind === 'not-aplus') return <N6ResultView jobId={jobId} abort={abort} />;
  if (kind === 'aplus' && jobQuery.data) return <AplusLiveResult jobId={jobId} job={jobQuery.data} abort={abort} />;
  const failed = jobQuery.isError || channelSpecsQuery.isError || (jobQuery.isSuccess && channelSpecsQuery.isSuccess);
  return (
    <div className="flex h-full w-full items-center justify-center bg-white">
      {failed ? (
        <p data-testid="n6-channel-unknown" className="text-sm text-red-500">
          작업 규격을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.
        </p>
      ) : (
        <span className="text-sm text-gray-400">결과를 불러오는 중...</span>
      )}
    </div>
  );
}

/** 왼쪽 미리보기 — 포함 모듈만, 순서대로 */
function useIncludedModules(jobId: string, job: ApiJob) {
  const resultQuery = useAplusResultQuery(jobId, true);
  const result = useMemo(() => (resultQuery.data === undefined ? null : parseAplusPublicResult(resultQuery.data)), [resultQuery.data]);
  const compatibility = useMemo(() => checkAplusRenderCompatibility(readAplusJobVersions((job as { aplus?: unknown }).aplus ?? null), RENDER_BUNDLE), [job]);
  const modules = useMemo(() => {
    if (!result) return null;
    const review = buildAplusPublicReviewModel(result, APLUS_SPEC, compatibility, null, { tolerateEmptyRequired: true, acceptLayoutAdjust: true });
    const included = new Set(result.modules.filter((m) => m.bucket !== 'exclude').map((m) => m.position));
    const layoutRaw = new Map<string, unknown>();
    const autoRaw = new Map<string, unknown>();
    const withAuto = isAplusAutoAdjustEnabled();
    for (const m of result.modules)
      for (const t of m.texts) {
        layoutRaw.set(aplusPublicReviewKey(m.moduleId, t.textSlotId), t.layoutAdjust);
        if (withAuto) autoRaw.set(aplusPublicReviewKey(m.moduleId, t.textSlotId), t.autoAdjust);
      }
    return review.modules
      .filter((m) => included.has(m.slot))
      .map((m) => {
        if (m.server?.renderBlocked) return { slot: m.slot, moduleNumber: m.moduleNumber, model: null as AplusRenderModel | null, resolve: m.resolve };
        // N5 와 같은 적용 규칙(셀러 → 자동 → 템플릿 · 줄바꿈은 렌더 문구만 — lib/aplus/applied-layout.ts)
        const saved = new Map<string, AplusSlotLayout>();
        const lineBreakPaths = new Set<string>();
        for (const f of m.fields) {
          const layout = readAplusSavedLayout(layoutRaw.get(f.key));
          const auto = readAplusAutoAdjust(autoRaw.get(f.key), (b) => {
            const c = checkAplusSlotBox(b);
            return c.kind === 'ok' ? c.box : null;
          });
          if (layout === undefined || auto === undefined) return { slot: m.slot, moduleNumber: m.moduleNumber, model: null, resolve: m.resolve };
          const render = aplusAppliedToRenderLayout(resolveAplusAppliedLayout(layout, auto));
          if (render) saved.set(f.fieldPath, render);
          if (auto?.lineBreakApplied) lineBreakPaths.add(f.fieldPath);
        }
        const built = buildLiveModel(m, new Map(), () => saved, lineBreakPaths);
        return { slot: m.slot, moduleNumber: m.moduleNumber, model: built.ok ? built.model : null, resolve: m.resolve };
      });
  }, [result, compatibility]);
  return { resultQuery, modules };
}

/** images 묶음 설명 — baked/ · images/ 는 서버가 만든 ZIP 안의 폴더다(요청 값이 아니다). csv 는 원본 설명 그대로 */
const APLUS_ARTIFACT_DESC = {
  images: '모듈 결과 이미지(baked/ · 970×300 PNG)와 사용한 이미지(images/) 묶음',
};

/** 렌더 중 · 실패 중 왼쪽 — FE 렌더러로 그린 포함 모듈(저장된 문구 + 저장된 배치 · 읽기 전용). 최종 결과물이 아니다 */
function AplusInterimPreview({ jobId, job }: { jobId: string; job: ApiJob }) {
  const { resultQuery, modules } = useIncludedModules(jobId, job);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [modules]);
  // 모듈 폭 — 원본 N6 뷰어와 같이 가용 폭의 83%(990 상한), 단일 배율
  const scale = width > 0 ? Math.min(990, (width - 48) * 0.83) / 970 : 0;

  let preview: React.ReactNode;
  if (resultQuery.isLoading) preview = <span className="text-[14px] text-[#999]">미리보기를 불러오는 중...</span>;
  else if (resultQuery.isError || !modules) {
    preview = (
      <p data-testid="aplus-result-load-error" className="text-[14px] text-red-500">
        미리보기를 불러오지 못했습니다.
      </p>
    );
  } else if (modules.length === 0) preview = <span className="text-[14px] text-[#999]">표시할 미리보기가 없습니다.</span>;
  else {
    preview = (
      <div className="mx-auto flex flex-col items-start gap-4">
        {modules.map((m) => (
          <div key={m.slot} data-testid={`aplus-result-module-${m.slot}`} className="border border-[#eaeaea] bg-white" style={{ width: 970 * scale, height: 300 * scale }}>
            {m.model && scale > 0 ? (
              <AplusModule model={m.model} resolve={m.resolve} scale={scale} />
            ) : (
              <div className="flex h-full items-center justify-center text-[12px] text-[#999]">모듈 {m.moduleNumber}을 그릴 수 없습니다.</div>
            )}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div data-testid="aplus-result-preview" className="relative min-w-0 flex-1 overflow-hidden rounded-[8px]">
      {/* 원본 N6 렌더 중 미리보기 안내와 같은 톤(12px · #707070 · 얇은 테두리) */}
      <div data-testid="aplus-result-interim-notice" className="absolute top-5 left-5 z-10 rounded-[6px] border border-[#eaeaea] bg-white px-3 py-2 text-[12px] leading-[normal] text-[#707070]">
        최종 결과물이 아닌 미리보기입니다.
      </div>
      <div ref={scrollRef} className="flex h-full flex-col overflow-auto p-6 pt-16 [scrollbar-width:thin]">
        {preview}
      </div>
    </div>
  );
}

/** A+ 작업 N6 — 원본 N6 의 요청 · 상태 처리를 그대로 쓰고 왼쪽 미리보기 · 산출물 설명만 A+ 로 바꾼다(n6-result-view.tsx N6AplusVariant) */
export function AplusLiveResult({ jobId, job, abort }: { jobId: string; job: ApiJob; abort: N6RenderAbort }) {
  return (
    <div data-testid="aplus-live-result" className="flex h-full w-full">
      <N6ResultView jobId={jobId} abort={abort} aplus={{ interim: <AplusInterimPreview jobId={jobId} job={job} />, descOverride: APLUS_ARTIFACT_DESC }} />
    </div>
  );
}
