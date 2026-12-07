/**
 * A+ 공통 디자인 데이터(design JSON) 형식과 읽기 도우미.
 *
 * 규격(spec.json — 구역 좌표·글자 수 한도)과 따로 둔다. 디자인 JSON 은 색·글자 크기·굵기·줄 높이·자간·정렬·템플릿별 간격·
 * 카드·칩·번호·라벨 모양·이미지 배치를 담고, FE 화면(N5)과 서버 렌더(내부 렌더 경로)가 같은 파일을 읽는 것을 목표로 한다.
 * 개발 화면 전용 표시(placeholder 빗금·선택 테두리 등)는 산출물 디자인이 아니라 여기에 넣지 않는다(provisional-style.ts APLUS_PLACEHOLDER).
 *
 * 판 추적: designVersion · compatibleSpecVersions · 파일 sha256(design-source.ts) · rendererVersion(design-source.ts).
 * 형식은 BE 통합 계약(11-30, BE 제안 단계) 2-1 의 필드(canvas · fonts · imagePlacement · templates)를 따른다 — schemaVersion 2.
 * 계약이 확정되면 다시 맞춘다. 파일 내용이 바뀌면 판·sha256 을 함께 바꾸고, 같은 판 이름으로 다른 파일을 두지 않는다.
 *
 * React·브라우저 API 없음(scripts/verify-aplus-renderer.mjs).
 */

import type { AplusTextStyle } from './layout.ts';

export type AplusDesignWeightKey = 'headline' | 'item' | 'body' | 'pill' | 'number' | 'label';
export type AplusDesignLineHeightKey = 'headline' | 'body' | 'bullet' | 'prose' | 'stepTitle' | 'stepBody' | 'pill' | 'bodyLong' | 'swatchHeadline' | 'caption';

/** 글 스타일 — 굵기·줄 높이는 이름으로 가리킨다(값은 weight·lineHeight 표 한 곳) */
export interface AplusDesignTextStyle {
  fontSize: number;
  weight?: AplusDesignWeightKey;
  lineHeight?: AplusDesignLineHeightKey;
  maxLines?: number;
  align?: 'left' | 'center';
  verticalCenter?: boolean;
  tone?: AplusTextStyle['tone'];
  uppercase?: boolean;
  letterSpacingEm?: number;
}

/** 글 스타일 자리 — 직접 값이거나 textStyles 의 이름 */
export type AplusDesignTextRef = AplusDesignTextStyle | string;

export interface AplusDesignBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AplusDesign {
  schemaVersion: number;
  designVersion: string;
  compatibleSpecVersions: string[];
  status: string;
  statusNote: string;
  canvas: { width: number; height: number };
  fonts: {
    family: string;
    cssFamily: string;
    weightsUsed: number[];
    source: { kind: string; package: string; version: string; url: string };
    /** 글꼴 파일 — sha256 이 null 이면 서버 고정본이 아직 없다(정합 미완) */
    files: { weight: number; path: string; format: string; sha256: string | null; pinnedOnServer: boolean }[];
    note: string;
  };
  theme: {
    bg: string;
    photoBg: string;
    text: string;
    accent: string;
    muted: string;
    timelineLine: string;
    pillBg: string;
    pillText: string;
    accentText: string;
    cardBg: string;
    swatchRing: string;
    onAccent: string;
  };
  shape: { cardRadius: number; chipRadius: number; labelLetterSpacingEm: number };
  weight: Record<AplusDesignWeightKey, number>;
  lineHeight: Record<AplusDesignLineHeightKey, number>;
  textStyles: Record<string, AplusDesignTextStyle>;
  elements: {
    pill: { paddingY: number; paddingX: number; radius: number; letterSpacingEm: number };
    check: { size: number; offsetX: number; iconSizePercent: number; strokeWidth: number };
    arrow: { size: number; strokeWidth: number };
    number: { fontSize: number; lineHeight: number; weight: AplusDesignWeightKey };
    card: { inset: number };
    timelineLine: { thickness: number };
  };
  // 템플릿마다 칸 구성이 달라 값 묶음을 템플릿 키로 둔다(필드 형태는 layout.ts 의 각 빌더가 읽는 그대로)
  templates: Record<string, Record<string, unknown>>;
  /** BE 통합 계약 제안 구조. appliedFit 은 서버가 이 규칙으로 정해 렌더 입력에 넣는다 — FE 는 입력값만 쓴다 */
  imagePlacement: {
    crop: { appliedFit: 'aiFit' };
    cutoutDone: {
      appliedFit: 'contain';
      keepTransparentMargin: boolean;
      status: 'undecided' | 'decided';
      insetRatio: number;
      objectPosition: string;
      baseline: number | null;
      note: string;
    };
    cutoutFailed: { appliedFit: 'aiFit' };
    mirror: 'layoutOnly';
    downloadPadding: { align: 'center'; ratio: number | null; status: 'undecided' | 'decided'; note: string };
  };
}

/** 글 스타일 자리를 렌더러 스타일로 바꾼다. 이름·키를 모르면 던진다(조용히 기본값으로 그리지 않는다) */
export function resolveAplusDesignText(design: AplusDesign, ref: AplusDesignTextRef): Partial<AplusTextStyle> & Pick<AplusTextStyle, 'fontSize'> {
  const s = typeof ref === 'string' ? design.textStyles[ref] : ref;
  if (!s) throw new Error(`디자인 글 스타일 없음: ${String(ref)}`);
  const out: Partial<AplusTextStyle> & Pick<AplusTextStyle, 'fontSize'> = { fontSize: s.fontSize };
  if (s.weight !== undefined) {
    const w = design.weight[s.weight];
    if (w === undefined) throw new Error(`디자인 굵기 없음: ${s.weight}`);
    out.fontWeight = w;
  }
  if (s.lineHeight !== undefined) {
    const lh = design.lineHeight[s.lineHeight];
    if (lh === undefined) throw new Error(`디자인 줄 높이 없음: ${s.lineHeight}`);
    out.lineHeight = lh;
  }
  if (s.maxLines !== undefined) out.maxLines = s.maxLines;
  if (s.align !== undefined) out.align = s.align;
  if (s.verticalCenter !== undefined) out.verticalCenter = s.verticalCenter;
  if (s.tone !== undefined) out.tone = s.tone;
  if (s.uppercase !== undefined) out.uppercase = s.uppercase;
  if (s.letterSpacingEm !== undefined) out.letterSpacingEm = s.letterSpacingEm;
  return out;
}

/** 템플릿 값 묶음 — 없으면 던진다 */
export function aplusDesignTemplate<T = Record<string, unknown>>(design: AplusDesign, template: string): T {
  const t = design.templates[template];
  if (!t) throw new Error(`디자인 템플릿 값 없음: ${template}`);
  return t as T;
}
