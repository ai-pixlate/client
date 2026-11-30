/**
 * A+ 모듈 배치 계산 — 규격 원본 좌표계 970×300 에서 요소(구역·이미지·글·장식)의 상자를 정한다.
 *
 * - 좌표는 항상 렌더 좌표(970×300)다. 화면 확대·축소는 렌더러 컴포넌트 바깥에서만 한다(aplus-module.tsx).
 * - 치수는 고정 규격(spec.json regions)에서 읽는다. 규격에 없는 계산(반복 칸 나누기·카드 여백·타임라인 높이 등)은
 *   실험용 참고 렌더러(server docs/ai-experiments/tools/aplus_review/renderer/layout.py)의 값을 「잠정」으로 쓰고 notes 에 남긴다.
 *   참고 렌더러의 자동 글자 축소(fit.js)는 가져오지 않는다 — 글은 줄이거나 자르지 않고 상자는 고정, 넘친 글은 그대로 보인다.
 * - mirror(배치 반전, 참고 렌더러 Layout 과 같은 규칙):
 *   사진 구역이 한쪽에 있는 템플릿 → 사진 구역·사진은 x → 970 − x − w 로 옮기고, 글 쪽은 사진 구역 너비만큼 통째로 민다.
 *   사진 구역이 없는 템플릿(1B · 가운데형) → 좌표를 그대로 뒤집는다(1B 는 글 상자가 반대편으로 간다).
 *   이미지 자체를 좌우 반전하지 않는다. items 배열 순서를 그대로 둔다(반전해도 왼쪽→오른쪽·위→아래 순서 유지).
 * - 데이터에 없는 것을 그리지 않는다: 항목 이미지가 없으면 아이콘 자리를 비운다(뜻 아이콘·번호 자리 표시 없음),
 *   4A mark 가 없으면 인증 마크를 그리지 않는다, 1A 브랜드명이 없으면 라벨을 비운다.
 * - 규격 조건과 맞지 않는 조합(허용 밖 layout·mode, before_after + cards, single·prose 의 항목 등)은 그리지 않고 spec_error 로 돌려준다.
 *
 * React·브라우저 API 없음(scripts/verify-aplus-renderer.mjs).
 */

import { type AplusFit, type AplusImageValue, type AplusModuleValue, checkAplusModuleAgainstSpec } from './plan-adapter.ts';
import { APLUS_PROVISIONAL_LINE_HEIGHT as LH, APLUS_PROVISIONAL_WEIGHT as WT } from './provisional-style.ts';
import { type AplusSpec, type AplusSpecTemplate, getAplusRegion, getAplusTemplate } from './spec.ts';

export const APLUS_CANVAS = { width: 970, height: 300 } as const;

export interface AplusBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AplusTextStyle {
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  align: 'left' | 'center';
  /** 상자 안 세로 가운데(2A 불릿 · 4A 제목) */
  verticalCenter: boolean;
  /** 규격·참고가 정한 최대 줄 수(진단 참고용 — 자르지 않는다) */
  maxLines: number;
  tone: 'text' | 'muted' | 'accent' | 'pill';
  uppercase: boolean;
  letterSpacingEm: number;
}

/** 원본 이미지 출처 — 실제 크롭·누끼 파일이 없으면 placeholder 로 그린다 */
export type AplusImageSource = { kind: 'resolved'; url: string; cutout: 'none' | 'succeeded' } | { kind: 'missing' };

export interface AplusTextElement {
  kind: 'text';
  id: string;
  /** 텍스트 칸(field) — 구성 자리(slot)와 다른 개념 */
  field: string;
  /** 규격 char_limits 의 field 표기(items[0].title → items.title) */
  limitField: string;
  /** 넘침 비교 상자. flow 안의 글은 flow 상자(쌓을 수 있는 전체 자리)다 */
  box: AplusBox;
  text: string;
  style: AplusTextStyle;
  /** 사진 위에 얹도록 설계된 글(4B 전후 라벨 · 1B 글) — 사진과의 겹침을 진단하지 않는다 */
  overlay: boolean;
  /** 규격 데이터에서 온 문구(3A·7A 고정 라벨) — AI 문구가 아님 */
  fromSpec: boolean;
}

export interface AplusFlowSlot {
  key: string;
  marginTop: number;
  /** 고정 높이(라벨) 또는 최소 높이(제목·한 줄 설명) */
  height?: number;
  minHeight?: number;
  text: AplusTextElement | null;
}

export type AplusElement =
  | { kind: 'zone'; id: string; box: AplusBox }
  | {
      kind: 'image';
      id: string;
      /** 텍스트 칸과 같은 표기(image · mark · items[0].image) */
      field: string;
      box: AplusBox;
      image: AplusImageValue;
      /** 실제로 쓸 맞춤 — 일반 크롭은 AI fit, 누끼 성공 PNG 는 contain(resolveAplusImageFit) */
      objectFit: AplusFit;
      shape: 'rect' | 'circle';
    }
  | AplusTextElement
  /** 위에서부터 쌓는 글 칸(1A·3A) — 제목이 2줄이면 아래 글이 내려간다 */
  | { kind: 'flow'; id: string; box: AplusBox; vcenter: boolean; slots: AplusFlowSlot[] }
  | { kind: 'swatch'; id: string; field: string; box: AplusBox; color: string | null; image: AplusImageValue | null; objectFit: AplusFit; chip: boolean }
  | { kind: 'card'; id: string; box: AplusBox }
  | { kind: 'check'; id: string; box: AplusBox }
  | { kind: 'number'; id: string; box: AplusBox; n: number }
  | { kind: 'arrow'; id: string; box: AplusBox }
  | { kind: 'line'; id: string; box: AplusBox };

export interface AplusRenderModel {
  template: string;
  layout: string;
  mode: string | null;
  mirror: boolean;
  canvas: { width: number; height: number };
  elements: AplusElement[];
  /** 규격과 다르게 처리했거나 잠정값을 쓴 점 */
  notes: string[];
  /** 데이터는 있지만 이 배치가 그리지 않는 칸 — 숨기지 않고 알린다 */
  omitted: { field: string; reason: string }[];
}

export type AplusBuildResult =
  | { status: 'ok'; model: AplusRenderModel }
  | { status: 'spec_error'; reason: string; issues: string[] }
  | { status: 'not_implemented'; reason: string }
  | { status: 'spec_missing'; reason: string };

/** flow 안의 글까지 모든 글 요소 */
export function aplusTextElements(model: AplusRenderModel): AplusTextElement[] {
  return model.elements.flatMap((e) => (e.kind === 'text' ? [e] : e.kind === 'flow' ? e.slots.flatMap((s) => (s.text ? [s.text] : [])) : []));
}

/**
 * 이미지 맞춤: 누끼 성공 PNG 는 contain(투명 여백 유지), 그 밖(누끼 요청만 있음·실패·일반 크롭)은 AI fit 그대로.
 * cutout 요청값만으로 성공을 추정하지 않는다.
 */
export function resolveAplusImageFit(image: AplusImageValue, source: AplusImageSource): AplusFit {
  return source.kind === 'resolved' && source.cutout === 'succeeded' ? 'contain' : image.fit;
}

/** 요소 상자 안에서 원본 비율(srcW×srcH)의 그림이 차지하는 자리 — object-fit 과 같은 계산, 가운데 기준(초점 좌표를 만들지 않음) */
export function fitAplusRect(box: AplusBox, srcW: number, srcH: number, fit: AplusFit): AplusBox {
  const scale = fit === 'contain' ? Math.min(box.w / srcW, box.h / srcH) : Math.max(box.w / srcW, box.h / srcH);
  const w = srcW * scale;
  const h = srcH * scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** 이미지 칸 → 실제 그림 출처. 개발 화면에는 실제 크롭이 없어 모두 missing 이다 */
export type AplusImageResolver = (field: string, image: AplusImageValue) => AplusImageSource;
export const NO_APLUS_IMAGES: AplusImageResolver = () => ({ kind: 'missing' });

class SpecRegionMissing extends Error {
  readonly regionName: string;
  constructor(regionName: string) {
    super(`규격 구역 없음: ${regionName}`);
    this.regionName = regionName;
  }
}

const DEFAULT_STYLE: Omit<AplusTextStyle, 'fontSize'> = {
  fontWeight: WT.body,
  lineHeight: LH.body,
  align: 'left',
  verticalCenter: false,
  maxLines: 1,
  tone: 'text',
  uppercase: false,
  letterSpacingEm: 0,
};

class Frame {
  readonly elements: AplusElement[] = [];
  readonly notes: string[] = [];
  readonly omitted: { field: string; reason: string }[] = [];
  private readonly photoNames: Set<string> | null;
  private readonly dx: number;
  readonly t: AplusSpecTemplate;
  readonly mirror: boolean;
  readonly resolve: AplusImageResolver;

  // 매개변수 속성(constructor(readonly t …))은 Node strip-types 가 못 읽어 필드를 따로 둔다
  constructor(t: AplusSpecTemplate, mirror: boolean, resolve: AplusImageResolver) {
    this.t = t;
    this.mirror = mirror;
    this.resolve = resolve;
    const zone = t.regions.find((r) => r.kind === 'zone' && r.name.includes('사진'));
    if (zone && zone.x > 0) {
      this.photoNames = new Set([zone.name, 'Add Image']);
      this.dx = zone.w;
    } else {
      this.photoNames = null;
      this.dx = 0;
    }
  }

  region(name: string): AplusBox {
    const r = getAplusRegion(this.t, name);
    if (!r) throw new SpecRegionMissing(name);
    return { x: r.x, y: r.y, w: r.w, h: r.h };
  }

  /** 반전 적용. photo = 사진 구역·사진(반대편으로 옮김) */
  m(b: AplusBox, photo = false): AplusBox {
    if (!this.mirror) return b;
    if (this.photoNames === null || photo) return { ...b, x: APLUS_CANVAS.width - b.x - b.w };
    return { ...b, x: b.x + this.dx };
  }

  /** 규격 구역 하나를 반전만 적용해 쓴다 */
  take(name: string): AplusBox {
    return this.m(this.region(name), this.photoNames?.has(name) ?? false);
  }

  /** 가로 반복 칸: (반전된) 구역을 n 등분 — 왼쪽→오른쪽 순서 유지 */
  columns(name: string, n: number): { x: number; w: number }[] {
    const a = this.take(name);
    const w = a.w / n;
    return Array.from({ length: n }, (_, i) => ({ x: a.x + i * w, w }));
  }

  add(e: AplusElement) {
    this.elements.push(e);
  }

  makeText(field: string, text: string | null | undefined, box: AplusBox, style: Partial<AplusTextStyle> & Pick<AplusTextStyle, 'fontSize'>, opts: { overlay?: boolean; fromSpec?: boolean } = {}): AplusTextElement | null {
    if (!text) return null;
    return { kind: 'text', id: `text:${field}`, field, limitField: field.replace(/\[\d+\]/, ''), box, text, style: { ...DEFAULT_STYLE, ...style }, overlay: opts.overlay ?? false, fromSpec: opts.fromSpec ?? false };
  }

  text(...args: Parameters<Frame['makeText']>) {
    const e = this.makeText(...args);
    if (e) this.add(e);
  }

  image(field: string, image: AplusImageValue | null, box: AplusBox, shape: 'rect' | 'circle' = 'rect') {
    if (!image) return;
    this.add({ kind: 'image', id: `image:${field}`, field, box, image, objectFit: resolveAplusImageFit(image, this.resolve(field, image)), shape });
  }

  zoneAndPhoto(zoneName: string, m: AplusModuleValue) {
    this.add({ kind: 'zone', id: 'zone', box: this.take(zoneName) });
    this.image('image', m.image, this.take('Add Image'));
  }

  card(i: number, x: number, w: number, top: number, bottom: number) {
    // 참고 card_box: 칸 안쪽 4px 여백
    this.add({ kind: 'card', id: `card:${i}`, box: { x: x + 4, y: top, w: w - 8, h: bottom - top } });
  }
}

type Builder = (f: Frame, m: AplusModuleValue) => void;

const lines = (h: number, size: number, lh: number) => Math.max(1, Math.floor((h + 0.5) / (size * lh)));
const HEAD30 = { fontSize: 30, fontWeight: WT.headline, lineHeight: LH.headline, maxLines: 1 } as const;
const CENTER_TITLE30 = { ...HEAD30, align: 'center' } as const;
const LABEL_STYLE = { fontSize: 12, fontWeight: WT.label, lineHeight: LH.headline, uppercase: true, letterSpacingEm: 0.16, tone: 'accent' } as const;

/** 고정 라벨(3A·7A, label_source fixed)은 규격 default_label, 브랜드명(1A)은 데이터가 없으면 비운다 */
function labelText(f: Frame, m: AplusModuleValue): { text: string | null; fromSpec: boolean } {
  if (m.label) return { text: m.label.text, fromSpec: false };
  if (f.t.label_source === 'fixed' && f.t.default_label) {
    f.notes.push(`label 없음 — 규격 label_source fixed 의 default_label 「${f.t.default_label}」 사용`);
    return { text: f.t.default_label, fromSpec: true };
  }
  if (f.t.label_source === 'brand_name') f.notes.push('브랜드명 라벨 데이터 없음 — 비워 둠(브랜드명 공급원 미정 · open-questions #94)');
  return { text: null, fromSpec: false };
}

// ---------------------------------------------------------------- S1 1A · 3A
/** 라벨 → 제목(32·1~2줄) → 한 줄 설명(18) → 본문(16·3줄)을 위에서부터 쌓는다. 칸 사이 간격은 규격 좌표에서 계산 */
const buildS1: Builder = (f, m) => {
  const labelName = f.t.label_source === 'fixed' ? '"KEY INGREDIENT" (추가 요소)' : '브랜드명 (추가 요소)';
  f.zoneAndPhoto('사진 구역 (배경)', m);
  const lab = f.region(labelName);
  const head = f.region('Headline - Main');
  const sub = f.region('한 줄 설명 (추가 요소)');
  const body = f.region('Body Text - Main');
  const col = f.m({ x: lab.x, y: lab.y, w: body.w, h: body.y + body.h - lab.y });
  const align = m.layout === 'center' ? 'center' : 'left';
  const label = labelText(f, m);
  f.add({
    kind: 'flow',
    id: 'flow',
    box: col,
    vcenter: m.layout === 'vcenter',
    slots: [
      { key: 'label', marginTop: 0, height: lab.h, text: f.makeText('label', label.text, col, { ...LABEL_STYLE, align }, { fromSpec: label.fromSpec }) },
      { key: 'headline', marginTop: head.y - (lab.y + lab.h), minHeight: head.h, text: f.makeText('headline', m.headline?.text, col, { fontSize: 32, fontWeight: WT.headline, lineHeight: LH.headline, maxLines: 2, align }) },
      {
        key: 'subheadline',
        marginTop: sub.y - (head.y + head.h),
        minHeight: sub.h,
        text: f.makeText('subheadline', m.subheadline?.text, col, { fontSize: 18, fontWeight: WT.item, lineHeight: LH.headline, maxLines: 1, align, tone: m.template === '3A' ? 'accent' : 'text' }),
      },
      { key: 'body', marginTop: body.y - (sub.y + sub.h), text: f.makeText('body', m.body?.text, col, { fontSize: 16, lineHeight: LH.bodyLong, maxLines: 3, align, tone: 'muted' }) },
    ],
  });
  f.notes.push(`글 칸을 위에서부터 쌓음(제목 2줄이면 아래 글이 내려감) — 묶음 자리 y ${lab.y}~${body.y + body.h}. 칸 간격은 규격 좌표, 글자 크기는 규격 메모`);
  if (m.layout === 'vcenter') f.notes.push('세로 가운데: 쌓인 글 묶음을 묶음 자리 안에서 세로 가운데로(참고 .flow.vcenter)');
  if (m.layout === 'center') f.notes.push('가운데 정렬: 글을 가운데 정렬(참고 렌더러)');
};

// ---------------------------------------------------------------- 1B
/** 사진 970×300 전체 + 글(제목 36·1줄, 본문 16·2줄). mirror 는 글 상자 위치만 반대편으로 */
const build1B: Builder = (f, m) => {
  f.image('image', m.image, f.take('Add Image - 970×300'));
  f.text('headline', m.headline?.text, f.take('Headline - Main'), { fontSize: 36, fontWeight: WT.headline, lineHeight: LH.headline, maxLines: 1 }, { overlay: true });
  f.text('body', m.body?.text, f.take('Body Text - Main'), { fontSize: 16, lineHeight: LH.bodyLong, maxLines: 2, tone: 'muted' }, { overlay: true });
  f.notes.push('글은 사진 위에 얹는 설계(겹침 진단 제외). 「글 얹기 상자」 반투명 배경은 켜는 값이 AI 데이터에 없어 그리지 않음 — 사진 위 글 대비는 실제 사진으로 확인 필요');
};

// ---------------------------------------------------------------- 2A
const build2A: Builder = (f, m) => {
  f.zoneAndPhoto('제품 사진 구역', m);
  if (m.layout === 'single') {
    // 참고 렌더러 대표 하나: 글 쪽(48~548)에 제목 32px 2줄 + 문단 16px 4줄
    f.text('headline', m.headline?.text, f.m({ x: 48, y: 58, w: 500, h: 80 }), { fontSize: 32, fontWeight: WT.headline, lineHeight: LH.headline, maxLines: 2 });
    f.text('body', m.body?.text, f.m({ x: 48, y: 150, w: 500, h: 96 }), { fontSize: 16, lineHeight: LH.bodyLong, maxLines: 4, tone: 'muted' });
    f.notes.push('대표 하나(single): 제목 상자 48,58,500,80 · 본문 상자 48,150,500,96 은 규격에 없는 참고 렌더러 잠정값');
    return;
  }
  f.text('headline', m.headline?.text, f.take('Headline - Main'), HEAD30);
  f.text('body', m.body?.text, f.take('Body Text - Main'), { fontSize: 15, lineHeight: LH.body, maxLines: 1, tone: 'muted' });
  const area = f.region('Bullet Point 1~3(4)');
  const icons = f.region('체크 아이콘 (추가 요소)');
  const rowH = area.h / m.items.length;
  m.items.forEach((it, i) => {
    const top = area.y + i * rowH;
    f.add({ kind: 'check', id: `check:${i}`, box: f.m({ x: icons.x + 1, y: top + (rowH - 28) / 2, w: 28, h: 28 }) });
    f.text(`items[${i}].title`, it.title?.text, f.m({ x: area.x, y: top, w: area.w, h: rowH }), {
      fontSize: 17,
      fontWeight: WT.item,
      lineHeight: LH.bullet,
      verticalCenter: true,
      maxLines: lines(rowH, 17, LH.bullet),
    });
  });
  f.notes.push('불릿 칸은 「칸 높이 ÷ 개수」로 나눔(규격 메모). 체크 원 28px 를 줄마다 세로 가운데에 둠');
};

// ---------------------------------------------------------------- 2B
/** 왼쪽 줄 2~4개: 아이콘 원 52 + 소제목(20) + 설명(15·1줄). zigzag 는 2·4번째 줄을 48px 들여씀 */
const build2B: Builder = (f, m) => {
  f.zoneAndPhoto('사진 구역', m);
  const icons = f.region('아이콘 1~3 (추가 요소)');
  const area = f.region('Subheadline - 1~3');
  const th = 20 * LH.headline;
  const bh = 15 * LH.stepBody;
  const gap = 4;
  const rowH = area.h / m.items.length;
  const zig = m.layout === 'zigzag';
  m.items.forEach((it, i) => {
    const top = area.y + i * rowH;
    const gh = th + (it.body ? gap + bh : 0);
    const gy = top + (rowH - gh) / 2;
    const ind = zig && i % 2 === 1 ? 48 : 0;
    f.image(`items[${i}].image`, it.image, f.m({ x: icons.x + ind, y: top + (rowH - 52) / 2, w: 52, h: 52 }), 'circle');
    f.text(`items[${i}].title`, it.title?.text, f.m({ x: area.x + ind, y: gy, w: area.w - ind, h: th }), { fontSize: 20, fontWeight: WT.headline, lineHeight: LH.headline });
    f.text(`items[${i}].body`, it.body?.text, f.m({ x: area.x + ind, y: gy + th + gap, w: area.w - ind, h: bh }), { fontSize: 15, lineHeight: LH.stepBody, tone: 'muted' });
  });
  f.notes.push('줄 높이 = 구역 높이 ÷ 개수, 제목·설명 묶음을 줄 안에서 세로 가운데(참고 렌더러 잠정). 항목 이미지가 없으면 아이콘 자리를 비움(뜻 아이콘을 만들지 않음 — AI 항목에 icon 필드 없음)');
  if (zig) f.notes.push('지그재그: 2·4번째 줄을 48px 들여씀(참고 렌더러 잠정) — 글 칸 너비도 48px 줄어듦');
};

// ---------------------------------------------------------------- 3B
/** 왼쪽: 모듈 제목(30) + 가로 2~4칸(아이콘·사진 80×80, 칸 제목 16, 설명 13·2줄, 가운데). 오른쪽 사진 구역 */
const build3B: Builder = (f, m) => {
  f.zoneAndPhoto('제품 사진 구역', m);
  f.text('headline', m.headline?.text, f.take('Headline Text - Module'), HEAD30);
  const yi = f.region('Add Image 1~3 (아이콘)').y;
  const rt = f.region('Headline Text - 1~3');
  const rb = f.region('Body Text - 1~3');
  f.columns('Add Image 1~3 (아이콘)', m.items.length).forEach(({ x, w }, i) => {
    const it = m.items[i];
    f.image(`items[${i}].image`, it.image, { x: x + (w - 80) / 2, y: yi, w: 80, h: 80 });
    f.text(`items[${i}].title`, it.title?.text, { x: x + 6, y: rt.y, w: w - 12, h: rt.h }, { fontSize: 16, fontWeight: WT.item, lineHeight: LH.stepTitle, align: 'center' });
    f.text(`items[${i}].body`, it.body?.text, { x: x + 6, y: rb.y, w: w - 12, h: rb.h }, { fontSize: 13, lineHeight: LH.stepBody, align: 'center', maxLines: 2, tone: 'muted' });
  });
  f.notes.push('칸 너비 = 아이콘 구역 ÷ 개수, 아이콘 80 가운데 · 글 칸 좌우 6px 여백(참고 렌더러 잠정). 항목 이미지가 없으면 아이콘 자리를 비움');
};

// ---------------------------------------------------------------- 4A
/** 인증 마크 원 96 · 제목(30·1~2줄, 세로 가운데) · 본문(16·3줄). mark 가 없으면 마크를 그리지 않는다 */
const build4A: Builder = (f, m) => {
  f.zoneAndPhoto('사진 구역', m);
  const align = m.layout === 'center' ? 'center' : 'left';
  f.image('mark', m.mark, f.take('인증 마크 (추가 요소)'), 'circle');
  if (!m.mark) f.notes.push('mark 없음 — 인증 마크를 그리지 않음(참고 렌더러의 체크 링 대체 그림을 쓰지 않음)');
  f.text('headline', m.headline?.text, f.take('Headline - Main'), { ...HEAD30, maxLines: 2, verticalCenter: true, align });
  f.text('body', m.body?.text, f.take('Body Text - Main'), { fontSize: 16, lineHeight: LH.bodyLong, maxLines: 3, align, tone: 'muted' });
  if (m.layout === 'center') f.notes.push('가운데 정렬: 글만 가운데 정렬, 상자 위치는 그대로(참고 렌더러)');
};

// ---------------------------------------------------------------- 4B
const build4B: Builder = (f, m) => {
  f.text('headline', m.headline?.text, f.take('모듈 제목 (추가 요소)'), CENTER_TITLE30);
  if (m.mode === 'before_after') {
    const a = f.take('전후일 때');
    const xs = [a.x, a.x + a.w - 400];
    m.items.forEach((it, i) => {
      const img = { x: xs[i] ?? a.x, y: a.y, w: 400, h: a.h };
      f.image(`items[${i}].image`, it.image, img);
      f.text(`items[${i}].title`, it.title?.text, { x: img.x + 12, y: img.y + img.h - 12 - 28, w: 376, h: 28 }, {
        fontSize: 13,
        fontWeight: WT.pill,
        lineHeight: LH.pill,
        tone: 'pill',
        uppercase: true,
      }, { overlay: true });
    });
    f.notes.push('전후 이미지 2칸 400×172 는 규격 메모, 라벨을 이미지 왼쪽 아래(여백 12 · 높이 28 · 13px 대문자 알약)에 얹는 것은 참고 렌더러 잠정값');
    return;
  }
  const ri = f.region('Add Image 1~4');
  const rt = f.region('Headline - 1~4');
  f.columns('Add Image 1~4', m.items.length).forEach(({ x, w }, i) => {
    const it = m.items[i];
    if (m.layout === 'cards') f.card(i, x, w, ri.y - 10, rt.y + rt.h + 6);
    f.image(`items[${i}].image`, it.image, { x: x + (w - 120) / 2, y: ri.y, w: 120, h: 120 });
    f.text(`items[${i}].title`, it.title?.text, { x: x + 8, y: rt.y, w: w - 16, h: rt.h }, { fontSize: 16, fontWeight: WT.item, lineHeight: LH.headline, align: 'center', maxLines: 2 });
  });
  f.notes.push('칸 너비 = 이미지 구역 ÷ 개수, 이미지 120 가운데 · 글 칸 좌우 8px(참고 렌더러 잠정)');
  if (m.layout === 'cards') f.notes.push('cards: 칸마다 연한 카드(모서리 12 · 칸 안쪽 4px · 위 10 / 아래 6 여백 — 참고 렌더러 잠정)');
};

// ---------------------------------------------------------------- 5A
/** 제목(선택, 24) + 스와치 2~12개: 6개 이하 지름 96 한 줄 / 7~12개 지름 64 두 줄. chips 는 둥근 사각 */
const build5A: Builder = (f, m) => {
  f.text('headline', m.headline?.text, f.take('Headline - Main (선택)'), { fontSize: 24, fontWeight: WT.headline, lineHeight: LH.swatchHeadline });
  const sw = f.take('Add Image 1~n (스와치)');
  const cap = f.take('Caption 1~n');
  const n = m.items.length;
  const ch = 14 * LH.caption;
  const chip = m.layout === 'chips';
  const swatch = (i: number, box: AplusBox) => {
    const it = m.items[i];
    const objectFit = it.image ? resolveAplusImageFit(it.image, f.resolve(`items[${i}].image`, it.image)) : 'cover';
    f.add({ kind: 'swatch', id: `swatch:${i}`, field: `items[${i}]`, box, color: it.color, image: it.image, objectFit, chip });
  };
  const caption = (i: number, box: AplusBox) => f.text(`items[${i}].title`, m.items[i].title?.text, box, { fontSize: 14, fontWeight: WT.item, lineHeight: LH.caption, align: 'center' });
  if (n <= 6) {
    const d = 96;
    const cw = sw.w / n;
    for (let i = 0; i < n; i += 1) {
      const x = sw.x + i * cw;
      swatch(i, { x: x + (cw - d) / 2, y: sw.y + sw.h - d, w: d, h: d });
      caption(i, { x: x + 4, y: cap.y, w: cw - 8, h: ch });
    }
    f.notes.push('스와치 6개 이하: 지름 96 한 줄(규격 메모), 원을 스와치 구역 아래쪽에 붙임(참고 렌더러 잠정)');
  } else {
    const d = 64;
    const per = Math.ceil(n / 2);
    const cw = sw.w / per;
    const ys = [sw.y, cap.y - 4 - d];
    [0, 1].forEach((r) => {
      const start = r * per;
      const count = Math.min(per, n - start);
      const x0 = sw.x + (sw.w - count * cw) / 2;
      for (let k = 0; k < count; k += 1) {
        const x = x0 + k * cw;
        swatch(start + k, { x: x + (cw - d) / 2, y: ys[r], w: d, h: d });
        caption(start + k, { x: x + 4, y: ys[r] + d + 4, w: cw - 8, h: ch });
      }
    });
    f.notes.push('스와치 7~12개: 지름 64 두 줄(규격 메모). 색상명을 스와치마다 바로 아래에 둠 · 둘째 줄이 짧으면 가운데(참고 렌더러 잠정)');
  }
  if (chip) f.notes.push('chips: 스와치를 둥근 사각(모서리 16)으로 — 위치는 기본과 같음(참고 렌더러)');
  f.notes.push('스와치 색은 데이터의 color 값을 그대로 씀(상품명으로 색을 짐작하지 않음). color 의 출처(AI·원본 추출·셀러 입력)는 미확정');
};

// ---------------------------------------------------------------- 5B · 7B
function buildColumns(opts: { imageArea: string; imageSize: number; titleRegion: string; bodyRegion: string; inset: number; cardTop: number; cardBottom: number; imageShape: 'rect' }): Builder {
  return (f, m) => {
    f.text('headline', m.headline?.text, f.take('모듈 제목 (추가 요소)'), CENTER_TITLE30);
    const ri = f.region(opts.imageArea);
    const rt = f.region(opts.titleRegion);
    const rb = f.region(opts.bodyRegion);
    f.columns(opts.imageArea, m.items.length).forEach(({ x, w }, i) => {
      const it = m.items[i];
      if (m.layout === 'cards') f.card(i, x, w, ri.y - opts.cardTop, rb.y + rb.h + opts.cardBottom);
      f.image(`items[${i}].image`, it.image, { x: x + (w - opts.imageSize) / 2, y: ri.y, w: opts.imageSize, h: opts.imageSize }, opts.imageShape);
      f.text(`items[${i}].title`, it.title?.text, { x: x + opts.inset, y: rt.y, w: w - opts.inset * 2, h: rt.h }, { fontSize: 16, fontWeight: WT.item, lineHeight: LH.stepTitle, align: 'center' });
      f.text(`items[${i}].body`, it.body?.text, { x: x + opts.inset, y: rb.y, w: w - opts.inset * 2, h: rb.h }, { fontSize: 13, lineHeight: LH.stepBody, align: 'center', maxLines: 2, tone: 'muted' });
    });
    f.notes.push(`칸 너비 = 이미지 구역 ÷ 개수, 이미지 ${opts.imageSize} 가운데 · 글 칸 좌우 ${opts.inset}px(참고 렌더러 잠정). 항목 이미지가 없으면 그 자리를 비움`);
    if (m.layout === 'cards') f.notes.push(`cards: 칸마다 연한 카드(모서리 12 · 칸 안쪽 4px · 위 ${opts.cardTop} / 아래 ${opts.cardBottom} 여백 — 참고 렌더러 잠정)`);
  };
}

const build5B = buildColumns({ imageArea: 'Add Image 1~4', imageSize: 140, titleRegion: 'Headline - 1~4', bodyRegion: 'Body Text - 1~4', inset: 6, cardTop: 8, cardBottom: 6, imageShape: 'rect' });
const build7B = buildColumns({ imageArea: 'Add Image 1~4 (아이콘)', imageSize: 80, titleRegion: 'Headline - 1~4', bodyRegion: 'Body Text - 1~4', inset: 8, cardTop: 10, cardBottom: 8, imageShape: 'rect' });

// ---------------------------------------------------------------- 6A
const build6A: Builder = (f, m) => {
  f.text('headline', m.headline?.text, f.take('Headline Text - Module'), CENTER_TITLE30);
  const ri = f.region('Add Image 1~3');
  const rt = f.region('Headline Text - 1~3');
  const rb = f.region('Body Text - 1~3');
  const cols = f.columns('Add Image 1~3', m.items.length);
  const n = cols.length;
  if (m.layout === 'timeline') {
    const LINE_Y = 150;
    const cx = (i: number) => cols[i].x + cols[i].w / 2;
    if (n > 1) f.add({ kind: 'line', id: 'timeline', box: { x: cx(0), y: LINE_Y - 1, w: cx(n - 1) - cx(0), h: 2 } });
    m.items.forEach((it, i) => {
      const { x, w } = cols[i];
      f.add({ kind: 'number', id: `number:${i}`, box: { x: cx(i) - 18, y: LINE_Y - 18, w: 36, h: 36 }, n: i + 1 });
      f.text(`items[${i}].title`, it.title?.text, { x: x + 6, y: 180, w: w - 12, h: rt.h }, { fontSize: 16, fontWeight: WT.headline, lineHeight: LH.stepTitle, align: 'center' });
      f.text(`items[${i}].body`, it.body?.text, { x: x + 6, y: 204, w: w - 12, h: rb.h }, { fontSize: 13, lineHeight: LH.stepBody, align: 'center', maxLines: 2, tone: 'muted' });
      if (it.image) f.omitted.push({ field: `items[${i}].image`, reason: '타임라인 배치는 단계 사진을 그리지 않음(참고 렌더러·참고 이미지 기준 잠정) — 규격 regions 에는 사진 칸이 있어 AI·데이터 담당 확인 필요' });
    });
    f.notes.push('타임라인 선 y150 · 단계 이름 y180 · 설명 y204 · 번호 점 36px 는 규격에 없는 참고 렌더러 잠정값. 단계 사진 미표시는 운영 정책이 아님(확인 전 잠정)');
    return;
  }
  const zig = m.layout === 'zigzag';
  const dys = cols.map((_, i) => (zig ? (i % 2 === 0 ? -20 : 20) : 0));
  m.items.forEach((it, i) => {
    const { x, w } = cols[i];
    const ix = x + (w - 120) / 2;
    const dy = dys[i];
    f.image(`items[${i}].image`, it.image, { x: ix, y: ri.y + dy, w: 120, h: 120 });
    f.add({ kind: 'number', id: `number:${i}`, box: { x: ix, y: ri.y + dy, w: 30, h: 30 }, n: i + 1 });
    if (i < n - 1) f.add({ kind: 'arrow', id: `arrow:${i}`, box: { x: x + w - 11, y: ri.y + 60 - 11 + (dy + dys[i + 1]) / 2, w: 22, h: 22 } });
    f.text(`items[${i}].title`, it.title?.text, { x: x + 6, y: rt.y + dy, w: w - 12, h: rt.h }, { fontSize: 16, fontWeight: WT.headline, lineHeight: LH.stepTitle, align: 'center' });
    f.text(`items[${i}].body`, it.body?.text, { x: x + 6, y: rb.y + dy, w: w - 12, h: rb.h }, { fontSize: 13, lineHeight: LH.stepBody, align: 'center', maxLines: 2, tone: 'muted' });
  });
  f.notes.push('단계 칸 = 이미지 구역 ÷ 개수, 사진 120 가운데 · 번호 원 30 은 사진 왼쪽 위 · 칸 사이 화살표 22(규격 메모 + 참고 렌더러 잠정). 항목 사진이 없으면 사진 자리를 비움');
  if (zig) f.notes.push('지그재그: 단계 칸을 위아래 번갈아 ±20px(참고 렌더러 잠정)');
};

// ---------------------------------------------------------------- 6B
const build6B: Builder = (f, m) => {
  f.zoneAndPhoto('사진 구역', m);
  f.text('headline', m.headline?.text, f.take('Headline - Main'), HEAD30);
  const nums = f.region('번호 원 (추가 요소)');
  const area = f.region('Subheadline·Body Text - Main/2/3');
  if (m.layout === 'prose') {
    const box = f.m({ x: nums.x, y: area.y, w: area.x + area.w - nums.x, h: area.h });
    f.text('body', m.body?.text, box, { fontSize: 16, lineHeight: LH.prose, maxLines: lines(box.h, 16, LH.prose), tone: 'muted' });
    f.notes.push('줄글형 문단 상자 = 번호 원 구역 왼쪽 ~ 단계 글 구역 오른쪽(참고 렌더러 규칙). 본문 16px · 줄 높이 1.5 는 잠정값(규격 메모 없음)');
    return;
  }
  const th = 17 * LH.headline;
  const bl = 14 * LH.stepBody;
  const gap = 2;
  const rowH = area.h / m.items.length;
  const bodyLines = Math.max(1, Math.floor((rowH - th - gap + 0.5) / bl));
  const nums2: AplusBox[] = [];
  m.items.forEach((it, i) => {
    const top = area.y + i * rowH;
    const gh = th + (it.body ? gap + bodyLines * bl : 0);
    const gy = top + Math.max(0, (rowH - gh) / 2);
    const num = f.m({ x: nums.x, y: gy + (th - 30) / 2, w: 30, h: 30 });
    nums2.push(num);
    f.add({ kind: 'number', id: `number:${i}`, box: num, n: i + 1 });
    f.text(`items[${i}].title`, it.title?.text, f.m({ x: area.x, y: gy, w: area.w, h: th }), { fontSize: 17, fontWeight: WT.headline, lineHeight: LH.headline });
    f.text(`items[${i}].body`, it.body?.text, f.m({ x: area.x, y: gy + th + gap, w: area.w, h: bodyLines * bl }), { fontSize: 14, lineHeight: LH.stepBody, maxLines: bodyLines, tone: 'muted' });
  });
  if (m.layout === 'timeline' && nums2.length > 1) {
    const a = nums2[0];
    const b = nums2[nums2.length - 1];
    f.add({ kind: 'line', id: 'timeline', box: { x: a.x + a.w / 2 - 1, y: a.y + a.h / 2, w: 2, h: b.y + b.h / 2 - (a.y + a.h / 2) } });
    f.notes.push('세로 타임라인: 번호 점을 세로 선으로 이음(참고 렌더러)');
  }
  f.notes.push(`단계 줄 높이 = 단계 구역 ÷ 개수, 설명 최대 ${bodyLines}줄은 줄 높이에서 계산(참고 렌더러 잠정)`);
};

// ---------------------------------------------------------------- 7A
/** 라벨 「OUR STORY」(12) · 제목(32·1줄) · 본문(15·6줄 긴 글) */
const build7A: Builder = (f, m) => {
  f.zoneAndPhoto('사진 구역', m);
  const align = m.layout === 'center' ? 'center' : 'left';
  const label = labelText(f, m);
  f.text('label', label.text, f.take('"OUR STORY" (추가 요소)'), { ...LABEL_STYLE, align }, { fromSpec: label.fromSpec });
  f.text('headline', m.headline?.text, f.take('Headline - Main'), { fontSize: 32, fontWeight: WT.headline, lineHeight: LH.headline, align });
  f.text('body', m.body?.text, f.take('Body Text - Main'), { fontSize: 15, lineHeight: LH.prose, maxLines: 6, align, tone: 'muted' });
  if (m.layout === 'center') f.notes.push('가운데 정렬: 글만 가운데 정렬, 상자 위치는 그대로(참고 렌더러)');
};

/**
 * 템플릿별 빌더와 구현한 layout·mode. 키 = `${template}:${layout}:${mode}`.
 * 모두 「규격 좌표 + 참고 렌더러 잠정 계산」이다(디자인 확정 전).
 * 4A·7A vcenter 는 참고 렌더러가 그린 뒤 글 높이를 재서 옮기는 방식(fit.js)이라 순수 배치 계산으로 옮기지 않았다 — 미구현.
 */
const BUILDERS: Record<string, Builder> = {
  '1A:default:null': buildS1,
  '1A:vcenter:null': buildS1,
  '1A:center:null': buildS1,
  '1B:default:null': build1B,
  '2A:default:null': build2A,
  '2A:single:null': build2A,
  '2B:default:null': build2B,
  '2B:zigzag:null': build2B,
  '3A:default:null': buildS1,
  '3A:vcenter:null': buildS1,
  '3A:center:null': buildS1,
  '3B:default:null': build3B,
  '4A:default:null': build4A,
  '4A:center:null': build4A,
  '4B:default:null': build4B,
  '4B:cards:null': build4B,
  '4B:default:before_after': build4B,
  '5A:default:null': build5A,
  '5A:chips:null': build5A,
  '5B:default:null': build5B,
  '5B:cards:null': build5B,
  '6A:default:null': build6A,
  '6A:zigzag:null': build6A,
  '6A:timeline:null': build6A,
  '6B:default:null': build6B,
  '6B:timeline:null': build6B,
  '6B:prose:null': build6B,
  '7A:default:null': build7A,
  '7A:center:null': build7A,
  '7B:default:null': build7B,
  '7B:cards:null': build7B,
};

export const APLUS_IMPLEMENTED_VARIANTS = Object.keys(BUILDERS);

/** 규격이 허용하지만 이번에 만들지 않은 변형과 이유 */
export const APLUS_UNIMPLEMENTED_VARIANTS: Record<string, string> = {
  '4A:vcenter:null': '참고 렌더러가 그린 뒤 글 높이를 재서 묶음을 옮기는 방식(fit.js) — 순수 배치 계산 구조에 옮기지 않음',
  '7A:vcenter:null': '참고 렌더러가 그린 뒤 글 높이를 재서 묶음을 옮기는 방식(fit.js) — 순수 배치 계산 구조에 옮기지 않음',
};

export function buildAplusModule(spec: AplusSpec, m: AplusModuleValue, resolve: AplusImageResolver = NO_APLUS_IMAGES): AplusBuildResult {
  const t = getAplusTemplate(spec, m.template);
  if (!t) return { status: 'spec_missing', reason: `규격에 없는 템플릿 ${m.template}` };
  // 규격 조건과 맞지 않는 조합은 그리지 않는다(허용 밖 layout·mode, before_after + cards, single·prose 의 항목, 항목 수 등)
  const issues = checkAplusModuleAgainstSpec(spec, t.slot, m);
  if (issues.length > 0) return { status: 'spec_error', reason: '규격 조건과 맞지 않는 조합', issues };
  const key = `${m.template}:${m.layout}:${m.mode}`;
  const builder = BUILDERS[key];
  if (!builder) return { status: 'not_implemented', reason: APLUS_UNIMPLEMENTED_VARIANTS[key] ?? `${m.template} · layout ${m.layout} · mode ${m.mode ?? '없음'} 은 아직 구현하지 않은 변형` };
  const f = new Frame(t, m.mirror, resolve);
  try {
    builder(f, m);
  } catch (e) {
    if (e instanceof SpecRegionMissing) return { status: 'spec_missing', reason: e.message };
    throw e;
  }
  return {
    status: 'ok',
    model: { template: m.template, layout: m.layout, mode: m.mode, mirror: m.mirror, canvas: { ...APLUS_CANVAS }, elements: f.elements, notes: f.notes, omitted: f.omitted },
  };
}
