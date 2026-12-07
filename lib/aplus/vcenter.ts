/**
 * A+ 4A·7A vcenter 묶음 세로 가운데 계산 — 순수 함수(scripts/verify-aplus-vcenter.mjs). 개발 경로 전용(운영 비활성).
 *
 * 데이터 담당 확정 기준(2026-12-01):
 * - 묶음 = 실제로 그려지는 요소만(4A 제목·본문, 7A 라벨·제목·본문, 제목 밑줄 장식이 있으면 그 상자).
 *   FE 가 그리지 않는 인증 마크·대체 원과 그 자리는 넣지 않는다.
 * - 글은 상자 지정 높이가 아니라 실제 렌더 글자의 ink 위끝·아래끝으로 잰다(측정은 lib/aplus/typeset-measure.ts).
 * - groupTop = 위끝 최솟값 · groupBottom = 아래끝 최댓값 · groupCenter = (top + bottom) / 2 · idealDeltaY = 캔버스 가운데(150) − groupCenter.
 * - 상하 여백 24. 묶음 높이 ≤ 300 − 2×24(252) 이면 deltaY 를 [24 − groupTop, 276 − groupBottom] 으로 제한한다.
 * - 252 초과면 여백을 동시에 지킬 수 없다 — 가운데(ideal)에 두되 too_tall 로 기록하고 넘친 여백을 남긴다.
 *   글자 축소 · 행간·간격 축소 · 자르기 · 인증 마크 자리 확보를 하지 않는다.
 * - 측정하지 못하면 이동값을 만들지 않는다(unmeasurable · deltaY null).
 * 모든 묶음 요소에 같은 deltaY 를 더한다. x · w · h · 요소 간격 · 정렬은 바꾸지 않는다(mirror 는 가로만 — 이 계산과 무관).
 */

export const APLUS_VCENTER_MARGIN = 24;

export interface AplusVcenterMember {
  id: string;
  /** 실제 위끝(글은 ink.top, 장식은 상자 y) — 이동 전 좌표 */
  top: number;
  /** 실제 아래끝(글은 ink.bottom, 장식은 상자 y + h) — 이동 전 좌표 */
  bottom: number;
}

export type AplusVcenterPlan =
  | {
      status: 'ok' | 'too_tall';
      groupTop: number;
      groupBottom: number;
      groupHeight: number;
      groupCenter: number;
      idealDeltaY: number;
      deltaY: number;
      /** 이동 뒤 위·아래 여백이 24 에 모자란 양(0 이면 지킴). too_tall 일 때만 0 보다 클 수 있다 */
      marginShortfall: { top: number; bottom: number };
    }
  | { status: 'unmeasurable'; reason: string; deltaY: null };

export function planAplusVcenter(members: readonly AplusVcenterMember[] | null, canvasHeight: number, margin: number = APLUS_VCENTER_MARGIN): AplusVcenterPlan {
  if (members === null) return { status: 'unmeasurable', reason: '묶음 요소를 재지 못함', deltaY: null };
  if (members.length === 0) return { status: 'unmeasurable', reason: '묶음에 그려지는 요소가 없음', deltaY: null };
  if (!members.every((m) => Number.isFinite(m.top) && Number.isFinite(m.bottom) && m.bottom >= m.top)) {
    return { status: 'unmeasurable', reason: '묶음 요소 경계가 올바르지 않음', deltaY: null };
  }
  const groupTop = Math.min(...members.map((m) => m.top));
  const groupBottom = Math.max(...members.map((m) => m.bottom));
  const groupHeight = groupBottom - groupTop;
  const groupCenter = (groupTop + groupBottom) / 2;
  const idealDeltaY = canvasHeight / 2 - groupCenter;
  const fits = groupHeight <= canvasHeight - margin * 2;
  const deltaY = fits ? Math.min(Math.max(idealDeltaY, margin - groupTop), canvasHeight - margin - groupBottom) : idealDeltaY;
  const marginShortfall = {
    top: Math.max(0, margin - (groupTop + deltaY)),
    bottom: Math.max(0, groupBottom + deltaY - (canvasHeight - margin)),
  };
  return { status: fits ? 'ok' : 'too_tall', groupTop, groupBottom, groupHeight, groupCenter, idealDeltaY, deltaY, marginShortfall };
}
