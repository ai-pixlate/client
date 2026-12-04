'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { AplusModule } from '@/app/_components/aplus/aplus-module';
import {
  type N6RenderAbort,
  N6ResultView,
  ArtifactActionSlot,
  ArtifactCheckbox,
  ComingSoonLabel,
  CompletionBanner,
  EXPORT_PANEL_CLASS,
  ExportScrollArea,
  ROW_DIVIDER_GAP,
} from '@/app/jobs/[jobId]/_components/n6-result-view';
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
// 서버에 A+ 최종 렌더 · 산출물(baked/ · images/ · content.csv) 계약이 아직 없다(BE README 7.9 — 미구현, /export 는 원본 규격 csv · images 뿐).
// 그래서 이 화면은 요청을 만들지 않는다 — POST /render · tasks · deliverables · /export · 다운로드 · 저장 모두 부르지 않는다.
// - 왼쪽: 포함 모듈만 위에서 아래로(FE 렌더러 · 읽기 전용, 저장된 문구 + 저장된 배치). 이어 붙인 긴 이미지를 만들지 않는다.
// - 오른쪽: 산출물 행 baked/(Figma 에 없는 행 — 최소 보완) · images/ · HTML(준비 중) · content.csv · PSD(준비 중). 모두 받을 수 없는 상태로 둔다.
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
  if (kind === 'aplus' && jobQuery.data) return <AplusLiveResult jobId={jobId} job={jobQuery.data} />;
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

/** 화면 행(표시 순서). label · desc 는 화면 문구이고 서버 값이 아니다 */
const APLUS_ARTIFACT_ROWS = [
  { type: 'baked', label: 'baked/', desc: (n: number) => `번역문을 입힌 모듈 이미지(970×300 PNG) · 포함 모듈 ${n}개`, comingSoon: false },
  { type: 'images', label: 'images/', desc: () => '모듈에 쓰인 이미지 묶음', comingSoon: false },
  { type: 'html', label: 'HTML', desc: () => '편집 가능한 HTML 결과물', comingSoon: true },
  { type: 'csv', label: 'content.csv', desc: () => '원문 · 번역문 정보를 포함한 CSV', comingSoon: false },
  { type: 'psd', label: 'PSD', desc: () => '레이어 편집이 가능한 PSD 산출물', comingSoon: true },
] as const;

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

export function AplusLiveResult({ jobId, job }: { jobId: string; job: ApiJob }) {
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
  const includedCount = modules?.length ?? 0;

  let preview: React.ReactNode;
  if (resultQuery.isLoading) preview = <span className="text-[14px] text-[#999]">결과를 불러오는 중...</span>;
  else if (resultQuery.isError || !modules) {
    preview = (
      <p data-testid="aplus-result-load-error" className="text-[14px] text-red-500">
        A+ 결과를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.
      </p>
    );
  } else if (modules.length === 0) preview = <span className="text-[14px] text-[#999]">표시할 모듈이 없습니다.</span>;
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
    <div data-testid="aplus-live-result" className="flex h-full w-full bg-white">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col pt-[72px] pr-[clamp(45px,3.125vw,60px)] pb-[clamp(32px,5.56vh,60px)] pl-[clamp(0px,calc(6.25vw_-_80px),40px)]">
        <h1 tabIndex={-1} className="sr-only">
          결과물 저장
        </h1>
        <div className="flex min-h-0 flex-1 gap-[clamp(24px,3.594vw,69px)]">
          <div data-testid="aplus-result-preview" className="relative min-w-0 flex-1 overflow-hidden rounded-[8px] bg-[#f5f5f5]">
            <div ref={scrollRef} className="flex h-full flex-col overflow-auto p-6 [scrollbar-width:thin]">
              {preview}
            </div>
          </div>

          <div data-testid="aplus-result-export-panel" className={EXPORT_PANEL_CLASS}>
            <ExportScrollArea>
              <CompletionBanner
                testId="aplus-result-banner"
                eyebrow="CONFIRMED"
                lines={['검수한 A+ 모듈이 확정되었습니다.', '산출물 내려받기와 저장은 준비 중입니다.']}
              />
              <div className="flex w-full shrink-0 flex-col gap-5">
                <div className="flex flex-col gap-2">
                  <p className="leading-[normal] text-[18px] font-medium tracking-[-0.03em] text-[#171717]">산출물 내보내기</p>
                  <p className="leading-[normal] text-[12px] font-light tracking-[-0.04em] text-[#707070]">A+ 산출물은 모듈마다 따로 만들어집니다. 긴 이미지 한 장으로 잇지 않습니다.</p>
                </div>
                <div className="flex w-full flex-col gap-5">
                  <div className="h-px w-full bg-[#eaeaea]" />
                  {APLUS_ARTIFACT_ROWS.map((row, index) => (
                    <div key={row.type} data-testid={`aplus-result-row-${row.type}`} className={`flex w-full flex-col ${ROW_DIVIDER_GAP(index === 0)}`}>
                      <div className="flex w-full items-center gap-4 pr-[5px]">
                        {/* 받을 수 있는 산출물 계약이 없어 고를 수 없다 */}
                        <ArtifactCheckbox id={`aplus-artifact-${row.type}`} checked={false} disabled onChange={() => {}} />
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <label htmlFor={`aplus-artifact-${row.type}`} className="flex min-w-0 flex-1 flex-col gap-2">
                            <span className={`leading-[17px] text-[14px] tracking-[-0.01em] ${row.comingSoon ? 'text-[#999]' : 'text-[#171717]'}`}>{row.label}</span>
                            <span className={`leading-[normal] text-[12px] font-light tracking-[-0.04em] ${row.comingSoon ? 'text-[#b8b8b8]' : 'text-[#707070]'}`}>
                              {row.desc(includedCount)}
                            </span>
                          </label>
                          <ArtifactActionSlot type={`aplus-${row.type}`}>
                            {row.comingSoon ? (
                              <ComingSoonLabel />
                            ) : (
                              <button
                                type="button"
                                disabled
                                data-testid={`aplus-result-download-${row.type}`}
                                className="w-full cursor-not-allowed rounded-[4px] bg-white px-2.5 py-[5px] text-[12px] tracking-[-0.02em] text-[#999]"
                              >
                                개별 다운로드
                              </button>
                            )}
                          </ArtifactActionSlot>
                        </div>
                      </div>
                      <div className="h-px w-full bg-[#eaeaea]" />
                    </div>
                  ))}
                </div>
                <div data-testid="aplus-result-notice" className="flex w-full flex-col gap-2 rounded-[4px] bg-[#f5f5f5] p-5">
                  <p className="leading-[17px] text-[14px] font-medium tracking-[-0.03em] text-[#171717]">A+ 산출물 준비 중</p>
                  <p className="leading-[normal] text-[12px] font-light tracking-[-0.04em] text-[#707070]">
                    A+ 최종 이미지와 내보내기가 준비되면 이 화면에서 내려받을 수 있습니다.
                  </p>
                </div>
              </div>
            </ExportScrollArea>
            <div className="flex w-full shrink-0 flex-col gap-2">
              <button
                type="button"
                disabled
                data-testid="aplus-result-export"
                className="flex h-[45px] w-full cursor-not-allowed items-center justify-center rounded-[6px] bg-[#f5f5f5] px-8 text-[14px] font-medium tracking-[-0.42px] text-[#999]"
              >
                저장하고 선택 항목 내보내기
              </button>
              <button
                type="button"
                disabled
                data-testid="aplus-result-save"
                className="flex h-[45px] w-full cursor-not-allowed items-center justify-center rounded-[6px] bg-[#f5f5f5] px-8 text-[14px] font-medium tracking-[-0.42px] text-[#999]"
              >
                저장하고 보관함으로 가기
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
