'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { AplusModule } from '@/app/_components/aplus/aplus-module';
import { APLUS_DESIGN, APLUS_DESIGN_SOURCE, APLUS_RENDERER_VERSION } from '@/lib/aplus/design-source';
import {
  type AplusInternalRenderFailureReason,
  type AplusInternalRenderIdentity,
  type AplusInternalRenderResult,
  type AplusPreparedRender,
  aplusBundleId,
  collectAplusInternalRenderResult,
  prepareAplusInternalRender,
} from '@/lib/aplus/internal-render';
import { type AplusBox, type AplusRenderModel, APLUS_CANVAS, buildAplusModule } from '@/lib/aplus/layout';
import { APLUS_SPEC, APLUS_SPEC_SOURCE } from '@/lib/aplus/spec-source';
import { checkTypesetFontReady } from '@/lib/n5/typeset-measurement';

/**
 * A+ 내부 렌더 host — 서버 Chromium 이 A+ 모듈 하나를 FE 번들 안의 같은 렌더러·디자인 JSON 으로 970×300 · 배율 1 로 그린다.
 *
 *   window.__pixlateAplusRender.render(req)      ← 이름·입력·결과 형식은 FE 제안(BE 통합 계약 4-3 제안 필드 기준 · BE 확인 전)
 *     req = lib/aplus/internal-render.ts AplusInternalRenderRequest
 *   → 판 대조(spec·design 판과 sha256 · rendererVersion · canvas) → 규격 검사 → [data-render-module] 에 그림
 *   → 글꼴(디자인 fonts.weightsUsed 400·600·700) 준비 확인 → 이미지 decode·크기 확인 → 글 상자 측정
 *   → { ok, overflow{textSlotId: boolean}, diagnostics, rendererVersion, designVersion, bundleId }
 *
 * 성공 응답을 받은 뒤에만 [data-render-module] 을 촬영한다. 실패하면 모듈을 지워 이전 결과가 촬영되지 않게 한다.
 * 개발용 placeholder 는 그리지 않는다(placeholder=false) — 이미지가 없거나 깨지면 실패다. 한 번에 한 요청만 처리한다(busy).
 * 기존 /internal/typeset-render 와 같은 준비 신호(html data-internal-render · data-fe-revision)를 쓴다.
 */

declare global {
  interface Window {
    __pixlateAplusRender?: { render(input: unknown): Promise<AplusInternalRenderResult> };
  }
}

interface ModuleJob {
  requestId: number;
  prepared: AplusPreparedRender;
  model: AplusRenderModel;
}

const BUNDLE = {
  specVersion: APLUS_SPEC_SOURCE.version,
  specSha256: APLUS_SPEC_SOURCE.sha256,
  designVersion: APLUS_DESIGN_SOURCE.version,
  designSha256: APLUS_DESIGN_SOURCE.sha256,
  compatibleSpecVersions: APLUS_DESIGN.compatibleSpecVersions,
  rendererVersion: APLUS_RENDERER_VERSION,
  canvas: APLUS_DESIGN.canvas,
} as const;

const errorText = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : String(error));

export function AplusRenderHost() {
  const [job, setJob] = useState<ModuleJob | null>(null);
  const moduleRef = useRef<HTMLDivElement>(null);
  // 그린 모듈의 글 측정 결과를 기다리는 자리(요청 번호별)
  const measuredRef = useRef<{ requestId: number; resolve: (m: Record<string, AplusBox | null>) => void } | null>(null);
  const onMeasured = useCallback((m: Record<string, AplusBox | null>) => {
    const waiting = measuredRef.current;
    if (waiting && moduleRef.current?.dataset.renderRequest === String(waiting.requestId)) waiting.resolve(m);
  }, []);

  useEffect(() => {
    let busy = false;
    let requestSeq = 0;
    let unmounted = false;
    const identity: AplusInternalRenderIdentity = {
      rendererVersion: APLUS_RENDERER_VERSION,
      designVersion: APLUS_DESIGN_SOURCE.version,
      bundleId: aplusBundleId(process.env.NEXT_PUBLIC_PIXLATE_FE_REVISION),
    };
    const failed = (reason: AplusInternalRenderFailureReason, detail: string): AplusInternalRenderResult => {
      if (!unmounted) flushSync(() => setJob(null));
      measuredRef.current = null;
      return { ok: false, reason, detail, ...identity };
    };

    const run = async (raw: unknown): Promise<AplusInternalRenderResult> => {
      const startedAt = performance.now();
      if (!unmounted) flushSync(() => setJob(null));

      const prepared = prepareAplusInternalRender(raw, BUNDLE);
      if (!prepared.ok) return failed(prepared.reason, prepared.detail);
      const built = buildAplusModule(APLUS_SPEC, prepared.prepared.module, prepared.prepared.resolve);
      if (built.status === 'spec_error') return failed('spec-error', `${built.reason}: ${built.issues.join(' / ')}`);
      if (built.status !== 'ok') return failed('unsupported-variant', built.reason);
      if (built.model.canvas.width !== APLUS_CANVAS.width || built.model.canvas.height !== APLUS_CANVAS.height) return failed('measure-failed', 'canvas 가 970×300 이 아니다');

      // 글꼴 — 디자인이 쓰는 굵기가 모두 실제 FontFace 로 로드돼야 한다. fallback 으로 그리지 않는다
      const fonts = await checkTypesetFontReady(document, APLUS_DESIGN.fonts.family, APLUS_DESIGN.fonts.weightsUsed);
      if (!fonts.ok) return failed('font-not-ready', JSON.stringify(fonts));

      // 그리기 — 측정 대기 자리를 먼저 만들고 flushSync 로 DOM 반영
      const requestId = ++requestSeq;
      const measured = new Promise<Record<string, AplusBox | null>>((resolve) => {
        measuredRef.current = { requestId, resolve };
      });
      flushSync(() => setJob({ requestId, prepared: prepared.prepared, model: built.model }));
      const root = moduleRef.current;
      if (!root || root.dataset.renderRequest !== String(requestId)) return failed('measure-failed', '모듈을 그리지 못했다');

      // 이미지 — 그린 이미지 칸이 입력과 같고, 모두 decode 되고, 크기가 입력 width·height 와 같아야 한다
      if (root.querySelector('[data-image-missing]')) return failed('image-failed', '이미지 없이 그려진 칸이 있다');
      const imgs = [...root.querySelectorAll<HTMLImageElement>('img[data-aplus-image]')];
      const images: { imageSlotId: string | number; naturalWidth: number; naturalHeight: number }[] = [];
      for (const img of imgs) {
        const field = img.dataset.aplusImage!;
        const input = prepared.prepared.imageSlots.get(field);
        if (!input) return failed('image-failed', `입력에 없는 이미지 칸 ${field}`);
        try {
          await img.decode();
        } catch (error) {
          return failed('image-failed', `${field} decode 실패 ${errorText(error)}`);
        }
        if (img.naturalWidth !== input.width || img.naturalHeight !== input.height) {
          return failed('image-failed', `${field} 크기 ${img.naturalWidth}×${img.naturalHeight} ≠ 입력 ${input.width}×${input.height}`);
        }
        images.push({ imageSlotId: input.imageSlotId, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight });
      }
      const omittedImages = new Set(built.model.omitted.map((o) => o.field));
      for (const field of prepared.prepared.imageSlots.keys()) {
        if (!omittedImages.has(field) && !imgs.some((img) => img.dataset.aplusImage === field)) return failed('image-failed', `이미지 칸 ${field} 를 그리지 않았다`);
      }

      // 측정 — AplusModule 이 폰트 준비 뒤 넘기는 글 상자(개발 화면과 같은 측정)
      const result = collectAplusInternalRenderResult(prepared.prepared, built.model, await measured);
      measuredRef.current = null;
      if (!result.ok) return failed(result.reason, result.detail);

      root.dataset.renderState = 'ready';
      return {
        ok: true,
        moduleId: prepared.prepared.request.moduleId,
        overflow: result.overflow,
        diagnostics: result.diagnostics,
        fonts: { family: fonts.family, weights: fonts.weights },
        images,
        ms: performance.now() - startedAt,
        ...identity,
      };
    };

    window.__pixlateAplusRender = {
      async render(raw) {
        if (busy) return { ok: false, reason: 'busy', detail: '이전 render 가 진행 중이다', ...identity };
        busy = true;
        try {
          return await run(raw);
        } catch (error) {
          return failed('measure-failed', `unexpected ${errorText(error)}`);
        } finally {
          busy = false;
        }
      },
    };
    const html = document.documentElement;
    if (identity.bundleId) html.dataset.feRevision = identity.bundleId.slice(3);
    html.dataset.aplusRendererVersion = identity.rendererVersion;
    html.dataset.aplusDesignVersion = identity.designVersion;
    html.dataset.internalRender = 'ready';

    return () => {
      unmounted = true;
      delete window.__pixlateAplusRender;
      delete html.dataset.internalRender;
      delete html.dataset.feRevision;
      delete html.dataset.aplusRendererVersion;
      delete html.dataset.aplusDesignVersion;
    };
  }, []);

  return (
    <main style={{ margin: 0, padding: 0 }}>
      {job && (
        <div
          key={job.requestId}
          ref={moduleRef}
          data-render-module={String(job.prepared.request.moduleId)}
          data-render-request={job.requestId}
          data-render-state="drawing"
          style={{ position: 'relative', width: APLUS_CANVAS.width, height: APLUS_CANVAS.height, overflow: 'hidden', margin: 0, padding: 0 }}
        >
          <AplusModule model={job.model} resolve={job.prepared.resolve} scale={1} clip placeholder={false} onMeasured={onMeasured} />
        </div>
      )}
    </main>
  );
}
