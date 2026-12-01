'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

import type { AplusImageValue } from '@/lib/aplus/plan-adapter';
import {
  type AplusBox,
  type AplusElement,
  type AplusImageResolver,
  type AplusRenderModel,
  type AplusTextElement,
  NO_APLUS_IMAGES,
  aplusTextElements,
  fitAplusRect,
} from '@/lib/aplus/layout';
import {
  APLUS_PLACEHOLDER,
  APLUS_PROVISIONAL_CUTOUT_PLACEMENT as CUTOUT,
  APLUS_PROVISIONAL_SHAPE as SHAPE,
  APLUS_PROVISIONAL_THEME as THEME,
} from '@/lib/aplus/provisional-style';
import { APLUS_DESIGN as DESIGN } from '@/lib/aplus/design-source';
import type { AplusVcenterPlan } from '@/lib/aplus/vcenter';

// ─────────────────────────────────────────────────────────────────
// A+ 모듈 HTML/CSS 렌더러 — 원본 규격(N5 섹션 조판) 렌더 경로와 분리된 A+ 전용 렌더러.
//
// - 안쪽은 항상 렌더 좌표 970×300(px)이다. 화면 확대·축소(scale)는 바깥 상자에서 transform 으로만 한다 —
//   같은 model 을 scale 1 로 그리면 서버 Chromium 캡처용 출력과 같은 좌표가 된다(내부 렌더 경로 연결은 이후 단계).
// - 글은 줄이거나 자르지 않는다(자동 축소 없음 · overflow visible). 넘침 판단은 onMeasured 로 넘긴 측정값을
//   lib/aplus/diagnostics.ts 가 한다.
// - 이미지: 실제 리소스가 없으면 개발용 placeholder 를 그린다 — 실제 사진처럼 보이지 않게 빗금·문구로 밝힌다.
//   이미지 자체를 좌우 반전하지 않는다(mirror 는 배치만 — layout.ts). 초점 좌표를 만들지 않고 가운데 기준(object-position 기본값)이다.
// - 색·굵기·줄 높이는 개발용 잠정값(lib/aplus/provisional-style.ts)이다.
// ─────────────────────────────────────────────────────────────────

const boxStyle = (b: AplusBox): CSSProperties => ({ position: 'absolute', left: b.x, top: b.y, width: b.w, height: b.h });

const TONE_COLOR = { text: THEME.text, muted: THEME.muted, accent: THEME.accentText, pill: THEME.pillText } as const;
// 장식 요소 모양 — 공통 디자인 JSON(elements). SVG 도형 path 는 모양 정의라 코드에 둔다
const PILL = DESIGN.elements.pill;
const CHECK = DESIGN.elements.check;
const NUMBER = DESIGN.elements.number;

/** inFlow = 1A·3A 쌓는 글 칸 안(위치는 DOM 흐름이 정한다) */
function TextElement({ e, inFlow = false }: { e: AplusTextElement; inFlow?: boolean }) {
  const s = e.style;
  const isPill = s.tone === 'pill';
  return (
    <div
      data-aplus-el={e.id}
      data-field={e.field}
      data-from-spec={e.fromSpec || undefined}
      style={{
        ...(inFlow ? { position: 'relative', width: '100%' } : boxStyle(e.box)),
        overflow: 'visible',
        display: s.verticalCenter || isPill ? 'flex' : 'block',
        alignItems: isPill ? 'flex-end' : s.verticalCenter ? 'center' : undefined,
        fontSize: s.fontSize,
        lineHeight: s.lineHeight,
        fontWeight: s.fontWeight,
        textAlign: s.align,
        justifyContent: isPill ? undefined : s.verticalCenter && s.align === 'center' ? 'center' : undefined,
        letterSpacing: s.letterSpacingEm ? `${s.letterSpacingEm}em` : undefined,
        color: TONE_COLOR[s.tone],
      }}
    >
      <div
        data-aplus-text
        style={
          isPill
            ? {
                display: 'inline-block',
                maxWidth: '100%',
                padding: `${PILL.paddingY}px ${PILL.paddingX}px`,
                borderRadius: PILL.radius,
                background: THEME.pillBg,
                color: THEME.pillText,
                textTransform: 'uppercase',
                letterSpacing: `${PILL.letterSpacingEm}em`,
                whiteSpace: 'pre-line',
              }
            : { width: '100%', whiteSpace: 'pre-line', overflowWrap: 'normal', wordBreak: 'normal', textTransform: s.uppercase ? 'uppercase' : undefined }
        }
      >
        {e.text}
      </div>
    </div>
  );
}

function ImageElement({
  e,
  resolve,
  placeholder,
}: {
  e: { id: string; field: string; box: AplusBox; image: AplusImageValue; objectFit: 'contain' | 'cover'; radius?: number | string };
  resolve: AplusImageResolver;
  placeholder: boolean;
}) {
  const src = resolve(e.field, e.image);
  if (src.kind === 'resolved') {
    // 누끼 성공 PNG: contain(e.objectFit) + 잠정 안쪽 여백·정렬(투명 여백은 PNG 그대로 보존). 일반 크롭: AI fit 그대로
    const isCutout = src.cutout === 'succeeded';
    const inset = isCutout ? CUTOUT.insetRatio * Math.min(e.box.w, e.box.h) : 0;
    return (
      <div
        data-aplus-el={e.id}
        data-field={e.field}
        data-cutout={isCutout || undefined}
        style={{ ...boxStyle(e.box), overflow: 'hidden', borderRadius: e.radius, padding: inset, boxSizing: 'border-box' }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- 렌더 결과물 좌표 그대로 그려야 해서 next/image 최적화를 쓰지 않는다 */}
        <img
          src={src.url}
          data-aplus-image={e.field}
          alt=""
          style={{ display: 'block', width: '100%', height: '100%', objectFit: e.objectFit, objectPosition: isCutout ? CUTOUT.objectPosition : undefined }}
        />
      </div>
    );
  }
  // 운영 렌더(내부 렌더 경로) — 개발용 placeholder 를 결과물에 넣지 않는다. 표시 없이 자리만 남기고 호출자가 실패로 처리한다
  if (!placeholder) return <div data-aplus-el={e.id} data-field={e.field} data-image-missing="true" style={boxStyle(e.box)} />;
  // 실제 크롭 없음 — 자를 자리(bbox)의 비율로 fit 결과 자리만 보여 준다
  const local = { x: 0, y: 0, w: e.box.w, h: e.box.h };
  const fitted = fitAplusRect(local, e.image.bbox.w, e.image.bbox.h, e.objectFit);
  return (
    <div
      data-aplus-el={e.id}
      data-field={e.field}
      data-placeholder="true"
      style={{
        ...boxStyle(e.box),
        overflow: 'hidden',
        borderRadius: e.radius,
        background: `repeating-linear-gradient(45deg, ${APLUS_PLACEHOLDER.fill} 0 10px, ${APLUS_PLACEHOLDER.stripe} 10px 12px)`,
        outline: `1px dashed ${APLUS_PLACEHOLDER.border}`,
        outlineOffset: -1,
      }}
    >
      <div style={{ ...boxStyle(fitted), border: `2px solid ${APLUS_PLACEHOLDER.border}`, boxSizing: 'border-box' }} />
      <div
        style={{
          position: 'absolute',
          left: 6,
          top: 6,
          right: 6,
          fontSize: e.box.w < 120 ? 9 : 11,
          lineHeight: 1.35,
          color: APLUS_PLACEHOLDER.text,
          background: 'rgba(255,255,255,0.85)',
          padding: '3px 5px',
          borderRadius: 3,
          fontWeight: 600,
        }}
      >
        {e.box.w < 120 ? '이미지 없음' : '개발용 placeholder · 실제 이미지 없음'}
        <div style={{ fontWeight: 400, display: e.box.w < 120 ? 'none' : undefined }}>
          {e.image.sectionKey} · 자를 자리 {e.image.bbox.w}×{e.image.bbox.h} · fit {e.objectFit}
          {e.image.cutoutRequested ? ' · 누끼 요청(결과 없음)' : ''}
        </div>
      </div>
    </div>
  );
}

function Element({ e, resolve, placeholder }: { e: AplusElement; resolve: AplusImageResolver; placeholder: boolean }) {
  switch (e.kind) {
    case 'zone':
      return <div data-aplus-el={e.id} style={{ ...boxStyle(e.box), background: THEME.photoBg }} />;
    case 'image':
      return <ImageElement e={{ ...e, radius: e.shape === 'circle' ? '50%' : undefined }} resolve={resolve} placeholder={placeholder} />;
    case 'text':
      return <TextElement e={e} />;
    case 'flow':
      // 1A·3A: 라벨 → 제목 → 한 줄 설명 → 본문을 위에서부터 쌓는다(빈 칸도 자리는 남긴다 — 참고 _s1.html)
      return (
        <div
          data-aplus-el={e.id}
          style={{ ...boxStyle(e.box), display: 'flex', flexDirection: 'column', justifyContent: e.vcenter ? 'center' : 'flex-start', overflow: 'visible' }}
        >
          {e.slots.map((slot) => (
            <div key={slot.key} style={{ position: 'relative', flex: 'none', marginTop: slot.marginTop, height: slot.height, minHeight: slot.minHeight }}>
              {slot.text && <TextElement e={slot.text} inFlow />}
            </div>
          ))}
        </div>
      );
    case 'swatch': {
      const radius = e.chip ? SHAPE.chipRadius : '50%';
      if (e.image) return <ImageElement e={{ id: e.id, field: `${e.field}.image`, box: e.box, image: e.image, objectFit: e.objectFit, radius }} resolve={resolve} placeholder={placeholder} />;
      return (
        <div
          data-aplus-el={e.id}
          data-field={e.field}
          data-swatch-color={e.color ?? undefined}
          style={{ ...boxStyle(e.box), borderRadius: radius, background: e.color ?? 'transparent', boxShadow: THEME.swatchRing }}
        />
      );
    }
    case 'panel':
      // 1B 글 얹기 상자 — 모델에 실린 모서리·배경 그대로(디자인 판 값). 글이 아니라 장식이다
      return <div data-aplus-el={e.id} style={{ ...boxStyle(e.box), borderRadius: e.radius, background: e.background }} />;
    case 'card':
      return <div data-aplus-el={e.id} style={{ ...boxStyle(e.box), borderRadius: SHAPE.cardRadius, background: THEME.cardBg }} />;
    case 'arrow':
      return (
        <div data-aplus-el={e.id} style={{ ...boxStyle(e.box), color: THEME.accent }}>
          <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" strokeWidth={DESIGN.elements.arrow.strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 5l7 7-7 7" />
          </svg>
        </div>
      );
    case 'check':
      return (
        <div
          data-aplus-el={e.id}
          style={{ ...boxStyle(e.box), borderRadius: '50%', background: THEME.accent, color: DESIGN.theme.onAccent, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <svg viewBox="0 0 24 24" width={`${CHECK.iconSizePercent}%`} height={`${CHECK.iconSizePercent}%`} fill="none" stroke="currentColor" strokeWidth={CHECK.strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </div>
      );
    case 'number':
      return (
        <div
          data-aplus-el={e.id}
          style={{
            ...boxStyle(e.box),
            borderRadius: '50%',
            background: THEME.accent,
            color: DESIGN.theme.onAccent,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: NUMBER.fontSize,
            lineHeight: NUMBER.lineHeight,
            fontWeight: DESIGN.weight[NUMBER.weight],
          }}
        >
          {e.n}
        </div>
      );
    case 'line':
      return <div data-aplus-el={e.id} style={{ ...boxStyle(e.box), background: THEME.timelineLine }} />;
  }
}

/**
 * 글 요소의 실제 그린 상자(렌더 좌표) — 개발 진단용 DOM 측정이며 글자 잉크 경계가 아니다(원본 규격 조판의 잉크 측정과 다름).
 * 가로: 글자 Range rect 의 합(실제 글 폭). 세로: 글 블록 높이(줄 수 × 줄 높이). Range rect 의 세로는 글꼴 content area(줄 높이보다 큼)라
 * 줄 높이로 정한 상자와 비교하면 1줄 글도 넘친 것처럼 보여 쓰지 않는다.
 */
/** Chromium 레이아웃 좌표 단위(1/64px). 줄 높이(예: 17 × 1.2 = 20.4)가 이 단위로 반올림돼 생기는 차이는 넘침이 아니다 */
const LAYOUT_UNIT = 1 / 64;

/** 측정한 경계가 모델 상자 경계와 레이아웃 단위 이내로 다르면 모델 경계로 맞춘다(그보다 큰 차이는 그대로 — 넘침을 숨기지 않는다) */
function snapToBox(m: AplusBox, b: AplusBox | undefined): AplusBox {
  if (!b) return m;
  const snap = (v: number, edge: number) => (Math.abs(v - edge) <= LAYOUT_UNIT ? edge : v);
  const left = snap(m.x, b.x);
  const top = snap(m.y, b.y);
  const right = snap(m.x + m.w, b.x + b.w);
  const bottom = snap(m.y + m.h, b.y + b.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

function measureText(root: HTMLElement, scale: number, boxes: Map<string, AplusBox>): Record<string, AplusBox | null> {
  const origin = root.getBoundingClientRect();
  const out: Record<string, AplusBox | null> = {};
  root.querySelectorAll<HTMLElement>('[data-aplus-el^="text:"]').forEach((el) => {
    const id = el.dataset.aplusEl!;
    const inner = el.querySelector<HTMLElement>('[data-aplus-text]');
    if (!inner) {
      out[id] = null;
      return;
    }
    const isPill = inner.style.display === 'inline-block';
    let rects: DOMRect[];
    if (isPill) rects = [inner.getBoundingClientRect()];
    else {
      const range = document.createRange();
      range.selectNodeContents(inner);
      rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    }
    if (rects.length === 0) {
      out[id] = null;
      return;
    }
    const block = inner.getBoundingClientRect();
    const left = Math.min(...rects.map((r) => r.left));
    const right = Math.max(...rects.map((r) => r.right));
    const top = block.top;
    const bottom = block.bottom;
    out[id] = snapToBox({ x: (left - origin.left) / scale, y: (top - origin.top) / scale, w: (right - left) / scale, h: (bottom - top) / scale }, boxes.get(id));
  });
  return out;
}

/**
 * @param scale 화면 표시 배율(렌더 좌표에는 영향 없음)
 * @param clip true 면 970×300 밖을 자른다(최종 출력과 같음). 개발 화면에서는 false 로 넘침을 보이게 할 수 있다
 * @param onMeasured 폰트 준비 뒤 글 요소 상자를 렌더 좌표로 넘긴다(안정된 참조로 넘긴다)
 * @param placeholder 이미지가 없을 때 개발용 placeholder 를 그릴지. 운영 렌더(내부 렌더 경로)는 false — 결과물에 넣지 않는다
 * @param onVcenter 4A·7A vcenter 묶음(model.vcenterGroup, 개발 경로 전용)의 이동 계획을 넘긴다. 묶음은 측정이 끝나기 전 ·
 *   측정 실패면 그리지 않는다(이동 전 좌표를 vcenter 결과처럼 보이지 않는다). 252 초과(too_tall)는 가운데에 두고 상태로 알린다
 */
export function AplusModule({
  model,
  resolve = NO_APLUS_IMAGES,
  scale = 1,
  clip = true,
  placeholder = true,
  onMeasured,
  onVcenter,
}: {
  model: AplusRenderModel;
  resolve?: AplusImageResolver;
  scale?: number;
  clip?: boolean;
  placeholder?: boolean;
  onMeasured?: (measured: Record<string, AplusBox | null>) => void;
  onVcenter?: (plan: AplusVcenterPlan) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  // vcenter 묶음 계획 — 어떤 model 의 결과인지 함께 둔다(model 이 바뀌면 이전 결과를 쓰지 않는다)
  const [vc, setVc] = useState<{ model: AplusRenderModel; plan: AplusVcenterPlan } | null>(null);
  const vcPlan = model.vcenterGroup && vc?.model === model ? vc.plan : null;
  const vcPending = !!model.vcenterGroup && vcPlan === null;
  const onVcenterRef = useRef(onVcenter);
  useEffect(() => {
    onVcenterRef.current = onVcenter;
  }, [onVcenter]);
  const vcMembers = new Set(model.vcenterGroup?.members ?? []);

  useEffect(() => {
    if (!model.vcenterGroup) return;
    let alive = true;
    let dispose: (() => void) | null = null;
    // 측정기는 vcenter 묶음이 있을 때만 불러온다(운영 · 내부 렌더 경로는 묶음이 없어 이 경로를 타지 않는다)
    void Promise.all([import('@/lib/n5/typeset-measurement'), import('@/lib/aplus/typeset-measure'), import('@/lib/aplus/vcenter')]).then(
      async ([{ openTypesetMeasurer }, { resolveAplusVcenter }, { planAplusVcenter }]) => {
        const opened = await openTypesetMeasurer({ fontFamily: DESIGN.fonts.family, fontWeights: DESIGN.fonts.weightsUsed });
        if (!alive) {
          if (opened.ok) opened.measurer.dispose();
          return;
        }
        let plan: AplusVcenterPlan;
        if (!opened.ok) plan = { status: 'unmeasurable', reason: '글꼴 준비 안 됨', deltaY: null };
        else {
          dispose = () => opened.measurer.dispose();
          plan = resolveAplusVcenter(opened.measurer, model, DESIGN.fonts.family) ?? planAplusVcenter([], model.canvas.height);
        }
        setVc({ model, plan });
        onVcenterRef.current?.(plan);
      },
    );
    return () => {
      alive = false;
      dispose?.();
    };
  }, [model]);

  useLayoutEffect(() => {
    if (!onMeasured || vcPending) return;
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (!cancelled && rootRef.current) onMeasured(measureText(rootRef.current, scale, new Map(aplusTextElements(model).map((t) => [t.id, t.box]))));
    });
    return () => {
      cancelled = true;
    };
  }, [model, scale, onMeasured, vcPending, vcPlan]);

  return (
    <div
      data-aplus-module={model.template}
      data-mirror={model.mirror}
      data-vcenter={model.vcenterGroup ? (vcPlan?.status ?? 'pending') : undefined}
      style={{ width: model.canvas.width * scale, height: model.canvas.height * scale, overflow: clip ? 'hidden' : 'visible', position: 'relative' }}
    >
      <div
        ref={rootRef}
        data-aplus-render-root
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: model.canvas.width,
          height: model.canvas.height,
          transform: scale === 1 ? undefined : `scale(${scale})`,
          transformOrigin: '0 0',
          background: THEME.bg,
          color: THEME.text,
          fontFamily: DESIGN.fonts.cssFamily,
          WebkitFontSmoothing: 'antialiased',
          fontKerning: 'normal',
          overflow: clip ? 'hidden' : 'visible',
        }}
      >
        {model.elements.map((e) =>
          vcMembers.has(e.id) ? (
            // vcenter 묶음: 같은 deltaY 로 세로만 옮긴다(가로 · 크기 · 간격 · 정렬 그대로). 측정 전 · 실패면 그리지 않는다
            <div
              key={e.id}
              data-aplus-vgroup-member={e.id}
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: model.canvas.width,
                height: model.canvas.height,
                transform: vcPlan?.deltaY != null ? `translateY(${vcPlan.deltaY}px)` : undefined,
                visibility: vcPlan?.deltaY != null ? undefined : 'hidden',
              }}
            >
              <Element e={e} resolve={resolve} placeholder={placeholder} />
            </div>
          ) : (
            <Element key={e.id} e={e} resolve={resolve} placeholder={placeholder} />
          ),
        )}
      </div>
    </div>
  );
}
