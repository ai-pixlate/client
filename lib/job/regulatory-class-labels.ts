import type { ApiRegulatoryClass } from '@/lib/api/job-schema';

/**
 * 규제 분류 화면 표기. N1 선택지와 N5 상단 정보가 같은 표기를 쓴다.
 * 정본은 PRD v3.5.10 F-LNG-03(OTC 의약품·잘 모름)이다. Figma 525:3023 드롭다운에는 옛 표기(OTC 화장품·잘모름)가 남아 있어 따르지 않는다.
 */
export const REGULATORY_CLASS_LABELS: Record<ApiRegulatoryClass, string> = {
  cosmetic: '화장품',
  otc: 'OTC 의약품',
  combination: '화장품+OTC 복합',
  unknown: '잘 모름',
};

/**
 * N3·N5 상단 「검사 기준」 태그 표기(PM 확정 11-30). 잘 모름은 서버가 화장품 기준으로 검사하므로 그 사실을 밝힌다.
 * 표기만 바꾼다 — Job.regulatoryClass 값('unknown')·서버 판정·저장값은 그대로 두고 화장품으로 덮어쓰지 않는다.
 * N1 선택지(REGULATORY_CLASS_LABELS)와 N1 안내는 바꾸지 않는다.
 */
export const INSPECTION_BASIS_LABELS: Record<ApiRegulatoryClass, string> = {
  ...REGULATORY_CLASS_LABELS,
  unknown: '분류 미확인 — 화장품 기준으로 검사됨',
};
