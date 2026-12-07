/**
 * N1 사이즈 선택 화면 상태 — Figma 「사이즈선택」(1093:10288) · PRD v3.6.4 F-CH-02(PM 11/30: Figma 화면 명칭 유지).
 *
 * - 원본 유지가 기본이다. 사이즈 변경에 들어가면 판매처 맞춤이 선택된다.
 * - 커스텀은 보이지만 고를 수 없다(F-CH-02 ⑦ · 이후). 템플릿이 없는 규격(Premium A+ · Basic)도 고를 수 없다.
 *   12월 활성 규격은 아마존 A+(Basic A+ 970×300)뿐이다.
 * - 아마존 A+를 고를 수 있는 것(화면)과 작업을 만들 수 있는 것은 다르다. A+ 서버 계약·운영 렌더러가 없어
 *   사이즈 변경이면 [다음]을 막는다(n1-readiness.ts). 이 상태는 서버로 보내지 않는다. 탭을 저절로 되돌리지 않는다.
 * - 판매처 칸(site)은 판매 사이트(sales-site.ts)를 고르면 그 사이트로 맞춰진다(F-CH-12 ③). 반대 방향은 없다.
 * React를 쓰지 않는 순수 함수라 scripts/verify-n1-category-tree.mjs가 그대로 import한다.
 */

import type { SalesSite } from './sales-site';
import type { AplusChannelAvailability } from '../../../../lib/aplus/channel.ts';

export type SizeTab = 'original' | 'change';
export type SizeChangeMode = 'site' | 'custom';

/** 고를 수 있는 사이즈 변경 방식. 커스텀은 이후 기능이라 보이기만 한다(F-CH-02 ⑦) */
export const SIZE_CHANGE_MODE_ENABLED: Record<SizeChangeMode, boolean> = { site: true, custom: false };

/** Figma 판매처 맞춤(1093:10289) 표기 그대로다. 채널 규격 API에 연결되기 전까지의 화면 표시값이다 */
export const SITE_OPTIONS = [{ value: 'amazon', label: '아마존' }] as const;
export type SpecSite = (typeof SITE_OPTIONS)[number]['value'];
export const SITE_SPEC_GUIDE = '베이직(기본 등록) : 최소 500px(짧은 변 기준) ~ 최대 10,000px(긴 변 기준)';
/** enabled — 템플릿이 있는 규격만 고를 수 있다(F-CH-02 · 12월은 아마존 A+ 970×300만 — BE aplus spec 개발용 v1 기준) */
export const SITE_SPEC_OPTIONS = [
  { value: 'premium-a-plus', label: 'Premium A+', size: '(1464 x 600)', enabled: false },
  { value: 'basic-a-plus', label: 'Basic A+', size: '(970 x 300)', enabled: true },
  { value: 'basic', label: 'Basic', size: null, enabled: false },
] as const;
export type SiteSpec = (typeof SITE_SPEC_OPTIONS)[number]['value'];

/**
 * 사이즈 선택 → 작업에 보낼 규격(BE openapi 7b009f2 JobPatch · README 7.9 ①).
 * - 원본 유지 → original.
 * - 사이즈 변경 · 판매처 맞춤 · 아마존 · Basic A+ 이고, A+ 실사용이 켜졌고(lib/aplus/live-release.ts), 채널 목록의 amazon_us_aplus 행이
 *   활성일 때만 site + 그 행의 id. 그 밖(커스텀 · 다른 규격 · 채널 없음 · 비활성 · 꺼짐)은 blocked — original 로 몰래 바꾸지 않는다.
 */
export type SizeChangeChannel = { kind: 'original' } | { kind: 'aplus'; channelSpecId: number } | { kind: 'blocked' };

export function resolveSizeChangeChannel(state: SizeSelectionState, aplus: AplusChannelAvailability, liveEnabled: boolean): SizeChangeChannel {
  if (state.tab === 'original') return { kind: 'original' };
  const isAplusSelection = state.mode === 'site' && state.site === 'amazon' && state.siteSpec === 'basic-a-plus';
  if (liveEnabled && isAplusSelection && aplus.kind === 'available') return { kind: 'aplus', channelSpecId: aplus.channelSpecId };
  return { kind: 'blocked' };
}

export function isSiteSpecEnabled(siteSpec: SiteSpec): boolean {
  return SITE_SPEC_OPTIONS.some((o) => o.value === siteSpec && o.enabled);
}

export interface SizeSelectionState {
  tab: SizeTab;
  mode: SizeChangeMode;
  /** 판매처 맞춤의 사이트 칸. 판매 사이트를 고르면 처음 값이 그 사이트가 된다 */
  site: SpecSite;
  siteSpec: SiteSpec;
  customWidth: string;
  customHeight: string;
}

export type SizeSelectionAction =
  | { type: 'selectTab'; tab: SizeTab }
  | { type: 'selectMode'; mode: SizeChangeMode }
  | { type: 'selectSite'; site: SpecSite }
  | { type: 'selectSiteSpec'; siteSpec: SiteSpec }
  | { type: 'applySalesSite'; salesSite: SalesSite | null }
  | { type: 'setCustomWidth'; value: string }
  | { type: 'setCustomHeight'; value: string };

/** 판매처 Basic A+와 커스텀 80×80은 Figma variant의 초기 표시값이다. Basic A+는 12월에 고를 수 있는 유일한 규격이기도 하다 */
export const INITIAL_SIZE_SELECTION: SizeSelectionState = {
  tab: 'original',
  mode: 'site',
  site: 'amazon',
  siteSpec: 'basic-a-plus',
  customWidth: '80',
  customHeight: '80',
};

const MAX_SIZE_DIGITS = 5;

/** 숫자만 남긴다(10,000px 범위까지 입력할 수 있게 5자리로 자른다) */
export function sanitizeSizeInput(value: string): string {
  return value.replace(/\D/g, '').slice(0, MAX_SIZE_DIGITS);
}

export function sizeSelectionReducer(state: SizeSelectionState, action: SizeSelectionAction): SizeSelectionState {
  switch (action.type) {
    case 'selectTab':
      // 사이즈 변경에 들어가면 판매처 맞춤이 선택된다(F-CH-02 ⑥)
      return action.tab === 'change' ? { ...state, tab: 'change', mode: 'site' } : { ...state, tab: action.tab };
    case 'selectMode':
      return SIZE_CHANGE_MODE_ENABLED[action.mode] ? { ...state, mode: action.mode } : state;
    case 'selectSite':
      return { ...state, site: action.site };
    case 'selectSiteSpec':
      return isSiteSpecEnabled(action.siteSpec) ? { ...state, siteSpec: action.siteSpec } : state;
    case 'applySalesSite':
      // 판매 사이트를 고르면 사이트 칸을 그 사이트로 맞춘다. 미선택으로 되돌려도 사이트 칸은 그대로 둔다
      return action.salesSite && SITE_OPTIONS.some((o) => o.value === action.salesSite) ? { ...state, site: action.salesSite } : state;
    case 'setCustomWidth':
      return { ...state, customWidth: sanitizeSizeInput(action.value) };
    case 'setCustomHeight':
      return { ...state, customHeight: sanitizeSizeInput(action.value) };
  }
}
