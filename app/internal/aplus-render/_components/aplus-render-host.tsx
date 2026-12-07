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
  aplusBaseFontSizes,
  aplusBundleId,
  aplusSpecIssueField,
  applyAplusSellerLayouts,
  collectAplusImageResults,
  collectAplusInternalRenderResult,
  collectAplusTextMeasures,
  parseAplusFontSizePx,
  prepareAplusInternalRender,
} from '@/lib/aplus/internal-render';
import { type AplusBox, type AplusRenderModel, APLUS_CANVAS, buildAplusModule } from '@/lib/aplus/layout';
import { APLUS_SPEC, APLUS_SPEC_SOURCE } from '@/lib/aplus/spec-source';
import {
  type AplusMeasureResponse,
  type AplusMeasureVersions,
  aplusMeasureBaseStyles,
  aplusMeasureGraphics,
  applyAplusMeasureTrials,
  checkAplusMeasureTrialStyles,
  collectAplusMeasureTexts,
  prepareAplusMeasure,
} from '@/lib/aplus/measure-contract';
import { aplusTypesetGraphics, aplusTypesetStyle } from '@/lib/aplus/typeset-input';
import { measureAplusModelTexts } from '@/lib/aplus/typeset-measure';
import { checkTypesetFontReady, openTypesetMeasurer } from '@/lib/n5/typeset-measurement';

/**
 * A+ 내부 렌더 host — 서버 Chromium 이 A+ 모듈 하나를 FE 번들 안의 같은 렌더러·디자인 JSON 으로 970×300 · 배율 1 로 그린다.
 *
 *   window.__pixlateAplusRender.render(req)      ← 이름·입력·결과 형식은 FE 제안(BE 통합 계약 4-3 제안 필드 기준 · BE 확인 전)
 *     req = lib/aplus/internal-render.ts AplusInternalRenderRequest
 *   → 판 대조(spec·design 판과 sha256 · rendererVersion · canvas) → 규격 검사 → [data-render-module] 에 그림
 *   → 글꼴(디자인 fonts.weightsUsed 400·600·700) 준비 확인 → 이미지 decode·크기 확인 → 글 상자 측정
 *   → 글자 경계(ink)를 공통 조판 측정기로 재고 렌더 DOM 과 위치를 대조
 *   → { ok, canvas, overflow{textSlotId: boolean}, texts[], images[], diagnostics, 판 6개 }
 *   실패는 { ok: false, reason, detail, fieldPath, 판 6개 } — 일부만 잰 결과를 성공으로 돌려주지 않는다.
 *
 * 준비 신호는 둘로 나눈다: html[data-internal-render=ready] = 호출할 수 있다 · [data-render-module][data-render-state=ready] = 그 모듈이 완료됐다.
 *
 * 성공 응답을 받은 뒤에만 [data-render-module] 을 촬영한다. 실패하면 모듈을 지워 이전 결과가 촬영되지 않게 한다.
 * 개발용 placeholder 는 그리지 않는다(placeholder=false) — 이미지가 없거나 깨지면 실패다. 한 번에 한 요청만 처리한다(busy).
 * 기존 /internal/typeset-render 와 같은 준비 신호(html data-internal-render · data-fe-revision)를 쓴다.
 *
 *   window.__pixlateAplusMeasure.measure(req)    ← 조판 측정(12/1 FE 측정 계약안 §3.3 · §3.4 — lib/aplus/measure-contract.ts)
 *   → 판 · bundleId 대조 → 기본 배치(셀러 · 자동 값 없음) + 칸별 시험값(trial) → 공통 조판 측정기로 칸별 ink · 줄 · 방향별 넘침
 *   → { ok, requestKey, moduleId, versions, fonts, graphics, texts[], ms }. 모듈을 그리지 않는다(촬영 대상 [data-render-module] 을 건드리지 않음).
 *   render 와 같은 페이지 · 번들 · 글꼴 · 측정기를 쓰고, 한 번에 한 요청만 처리한다(render 와 busy 를 함께 쓴다).
 */

declare global {
  interface Window {
    __pixlateAplusRender?: { render(input: unknown): Promise<AplusInternalRenderResult> };
    __pixlateAplusMeasure?: { measure(input: unknown): Promise<AplusMeasureResponse> };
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
      specVersion: APLUS_SPEC_SOURCE.version,
      specSha256: APLUS_SPEC_SOURCE.sha256,
      designVersion: APLUS_DESIGN_SOURCE.version,
      designSha256: APLUS_DESIGN_SOURCE.sha256,
      rendererVersion: APLUS_RENDERER_VERSION,
      bundleId: aplusBundleId(process.env.NEXT_PUBLIC_PIXLATE_FE_REVISION),
    };
    const failed = (reason: AplusInternalRenderFailureReason, detail: string, fieldPath: string | null = null): AplusInternalRenderResult => {
      if (!unmounted) flushSync(() => setJob(null));
      measuredRef.current = null;
      return { ok: false, reason, detail, fieldPath, ...identity };
    };

    const run = async (raw: unknown): Promise<AplusInternalRenderResult> => {
      const startedAt = performance.now();
      if (!unmounted) flushSync(() => setJob(null));

      const prepared = prepareAplusInternalRender(raw, BUNDLE);
      if (!prepared.ok) return failed(prepared.reason, prepared.detail, prepared.fieldPath);
      const built = buildAplusModule(APLUS_SPEC, prepared.prepared.module, prepared.prepared.resolve);
      if (built.status === 'spec_error') return failed('spec-error', `${built.reason}: ${built.issues.join(' / ')}`, aplusSpecIssueField(built.issues));
      if (built.status !== 'ok') return failed('unsupported-variant', built.reason);
      if (built.model.canvas.width !== APLUS_CANVAS.width || built.model.canvas.height !== APLUS_CANVAS.height) return failed('measure-failed', 'canvas 가 970×300 이 아니다');
      const adjusted = applyAplusSellerLayouts(prepared.prepared, built.model);
      if (!adjusted.ok) return failed(adjusted.reason, adjusted.detail, adjusted.fieldPath);
      const model = adjusted.model;

      // 글꼴 — 디자인이 쓰는 굵기가 모두 실제 FontFace 로 로드돼야 한다. fallback 으로 그리지 않는다
      const fonts = await checkTypesetFontReady(document, APLUS_DESIGN.fonts.family, APLUS_DESIGN.fonts.weightsUsed);
      if (!fonts.ok) return failed('font-not-ready', JSON.stringify(fonts));

      // 그리기 — 측정 대기 자리를 먼저 만들고 flushSync 로 DOM 반영
      const requestId = ++requestSeq;
      const measured = new Promise<Record<string, AplusBox | null>>((resolve) => {
        measuredRef.current = { requestId, resolve };
      });
      flushSync(() => setJob({ requestId, prepared: prepared.prepared, model }));
      const root = moduleRef.current;
      if (!root || root.dataset.renderRequest !== String(requestId)) return failed('measure-failed', '모듈을 그리지 못했다');

      const origin = root.getBoundingClientRect();
      const canvas = { width: origin.width, height: origin.height, scale: origin.width / APLUS_CANVAS.width };
      if (canvas.width !== APLUS_CANVAS.width || canvas.height !== APLUS_CANVAS.height) return failed('measure-failed', `그린 캔버스 ${canvas.width}×${canvas.height} — 970×300 배율 1 이 아니다`);

      // 이미지 — 그린 이미지 칸이 입력과 같고, 모두 decode 되고, 크기가 입력 width·height 와 같아야 한다
      const missing = root.querySelector<HTMLElement>('[data-image-missing]');
      if (missing) return failed('image-failed', '이미지 없이 그려진 칸이 있다', missing.dataset.field ?? null);
      const drawn = new Map<string, { box: AplusBox; naturalWidth: number; naturalHeight: number }>();
      for (const img of root.querySelectorAll<HTMLImageElement>('img[data-aplus-image]')) {
        const field = img.dataset.aplusImage!;
        const input = prepared.prepared.imageSlots.get(field);
        if (!input) return failed('image-failed', `입력에 없는 이미지 칸 ${field}`, field);
        try {
          await img.decode();
        } catch (error) {
          return failed('image-failed', `${field} decode 실패 ${errorText(error)}`, field);
        }
        if (img.naturalWidth !== input.width || img.naturalHeight !== input.height) {
          return failed('image-failed', `${field} 크기 ${img.naturalWidth}×${img.naturalHeight} ≠ 입력 ${input.width}×${input.height}`, field);
        }
        // 슬롯 상자 = 이미지를 감싼 렌더 요소(맞춤 · 누끼 여백은 그 안쪽)
        const r = img.closest<HTMLElement>('[data-aplus-el]')!.getBoundingClientRect();
        drawn.set(field, { box: { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height }, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight });
      }
      const images = collectAplusImageResults(prepared.prepared, model, drawn);
      if (!images.ok) return failed(images.reason, images.detail, images.fieldPath);

      // 측정 — AplusModule 이 폰트 준비 뒤 넘기는 글 상자(개발 화면과 같은 측정)
      const textBoxes = await measured;
      const result = collectAplusInternalRenderResult(prepared.prepared, model, textBoxes);
      measuredRef.current = null;
      if (!result.ok) return failed(result.reason, result.detail, result.fieldPath);

      // 글자 크기 — 기본 크기는 셀러 조정 전 모델, 적용 크기는 글이 들어 있는 DOM 에서 읽는다(기대값을 다시 계산하지 않는다)
      const appliedFontSizes = new Map(
        [...root.querySelectorAll<HTMLElement>('[data-aplus-el^="text:"] > [data-aplus-text]')].map((el) => [el.parentElement!.dataset.aplusEl!, parseAplusFontSizePx(window.getComputedStyle(el).fontSize)]),
      );
      const fontSizes = { base: aplusBaseFontSizes(built.model), applied: appliedFontSizes };

      // 글자 경계 — 원본 규격과 같은 조판 측정기. 측정용 host 는 응답 전에 지운다(촬영에 남지 않음)
      const opened = await openTypesetMeasurer({ fontFamily: APLUS_DESIGN.fonts.family, fontWeights: APLUS_DESIGN.fonts.weightsUsed });
      if (!opened.ok) return failed('font-not-ready', JSON.stringify(opened.fonts));
      let ink: ReturnType<typeof collectAplusTextMeasures>;
      try {
        ink = collectAplusTextMeasures(prepared.prepared, measureAplusModelTexts(opened.measurer, model, APLUS_DESIGN.fonts.family), textBoxes, fontSizes);
      } finally {
        opened.measurer.dispose();
      }
      if (!ink.ok) return failed(ink.reason, ink.detail, ink.fieldPath);

      root.dataset.renderState = 'ready';
      return {
        ok: true,
        moduleId: prepared.prepared.request.moduleId,
        canvas,
        overflow: result.overflow,
        texts: ink.texts,
        diagnostics: result.diagnostics,
        fonts: { family: fonts.family, weights: fonts.weights },
        images: images.images,
        ms: performance.now() - startedAt,
        ...identity,
      };
    };

    const versions: AplusMeasureVersions = {
      specVersion: identity.specVersion,
      specSha256: identity.specSha256,
      designVersion: identity.designVersion,
      designSha256: identity.designSha256,
      rendererVersion: identity.rendererVersion,
      bundleId: identity.bundleId,
    };
    const measureRun = async (raw: unknown): Promise<AplusMeasureResponse> => {
      const startedAt = performance.now();
      const requestKey = typeof (raw as { requestKey?: unknown } | null)?.requestKey === 'string' ? (raw as { requestKey: string }).requestKey : null;
      const mfail = (reason: Extract<AplusMeasureResponse, { ok: false }>['reason'], detail: string, fieldPath: string | null = null): AplusMeasureResponse => ({ ok: false, requestKey, reason, detail, fieldPath, versions });
      const prepared = prepareAplusMeasure(raw, { ...BUNDLE, bundleId: identity.bundleId });
      if (!prepared.ok) return mfail(prepared.reason, prepared.detail, prepared.fieldPath);
      // 기본 배치 — 셀러 값 · 자동 조판값 없음. 빈 필수 칸 · 이미지 없는 칸으로는 멈추지 않는다(측정은 글 칸만 한다)
      const built = buildAplusModule(APLUS_SPEC, prepared.prepared.module, () => ({ kind: 'missing' }), { tolerateEmptyRequired: true });
      if (built.status === 'spec_error') return mfail('invalid-input', `${built.reason}: ${built.issues.join(' / ')}`, aplusSpecIssueField(built.issues));
      if (built.status !== 'ok') return mfail('unsupported-variant', built.reason);
      const family = APLUS_DESIGN.fonts.family;
      const baseStyles = aplusMeasureBaseStyles(built.model, (e) => aplusTypesetStyle(e, family));
      const styleProblem = checkAplusMeasureTrialStyles(prepared.prepared, baseStyles);
      if (styleProblem) return mfail(styleProblem.reason, styleProblem.detail, styleProblem.fieldPath);
      const trial = applyAplusMeasureTrials(built.model, prepared.prepared.trials);

      // 글꼴 — 디자인이 쓰는 굵기가 모두 실제 FontFace 로 로드돼야 잰다(대체 글꼴로 재지 않는다)
      const fonts = await checkTypesetFontReady(document, family, APLUS_DESIGN.fonts.weightsUsed);
      if (!fonts.ok) return mfail('font-not-ready', JSON.stringify(fonts));
      const opened = await openTypesetMeasurer({ fontFamily: family, fontWeights: APLUS_DESIGN.fonts.weightsUsed });
      if (!opened.ok) return mfail('font-not-ready', JSON.stringify(opened.fonts));
      let measures: ReturnType<typeof measureAplusModelTexts>;
      try {
        measures = measureAplusModelTexts(opened.measurer, trial.model, family);
      } finally {
        opened.measurer.dispose();
      }
      // 글꼴 파일 SHA 는 FE 가 만들지 않는다 — 이 페이지가 받은 글꼴 URL 만 싣는다(BE 가 fonts_served 와 대조)
      const requestedUrls = [
        ...new Set(
          performance
            .getEntriesByType('resource')
            .map((r) => r.name)
            .filter((u) => /\.(woff2?|ttf|otf)(\?|$)/i.test(u)),
        ),
      ].sort();
      return {
        ok: true,
        requestKey: prepared.prepared.request.requestKey,
        moduleId: prepared.prepared.request.moduleId,
        versions,
        fonts: { family: fonts.family, weights: APLUS_DESIGN.fonts.weightsUsed.map((weight) => ({ weight, ready: fonts.weights.includes(weight) })), requestedUrls },
        graphics: aplusMeasureGraphics(aplusTypesetGraphics(APLUS_SPEC, built.model)),
        texts: collectAplusMeasureTexts(prepared.prepared, baseStyles, trial, measures),
        ms: performance.now() - startedAt,
      };
    };
    window.__pixlateAplusMeasure = {
      async measure(raw) {
        if (busy) return { ok: false, requestKey: null, reason: 'busy', detail: '이전 render · measure 가 진행 중이다', fieldPath: null, versions };
        busy = true;
        try {
          return await measureRun(raw);
        } catch (error) {
          return { ok: false, requestKey: null, reason: 'measure-failed', detail: `unexpected ${errorText(error)}`, fieldPath: null, versions };
        } finally {
          busy = false;
        }
      },
    };

    window.__pixlateAplusRender = {
      async render(raw) {
        if (busy) return { ok: false, reason: 'busy', detail: '이전 render 가 진행 중이다', fieldPath: null, ...identity };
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
    html.dataset.aplusDesignSha256 = identity.designSha256;
    html.dataset.aplusSpecVersion = identity.specVersion;
    html.dataset.aplusSpecSha256 = identity.specSha256;
    if (identity.bundleId) html.dataset.aplusBundleId = identity.bundleId;
    html.dataset.internalRender = 'ready';

    return () => {
      unmounted = true;
      delete window.__pixlateAplusRender;
      delete window.__pixlateAplusMeasure;
      delete html.dataset.internalRender;
      delete html.dataset.feRevision;
      delete html.dataset.aplusRendererVersion;
      for (const k of ['aplusDesignVersion', 'aplusDesignSha256', 'aplusSpecVersion', 'aplusSpecSha256', 'aplusBundleId']) delete html.dataset[k];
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
