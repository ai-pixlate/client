/**
 * A+ 채널 판정 — BE openapi(7b009f2) ChannelSpec.code · SpecType 설명 · README 7.9 ①. 순수 함수(scripts/verify-aplus-live.mjs).
 *
 * - A+ 채널은 GET /master/channel-specs 의 `code: amazon_us_aplus` 행이다. 숫자 id 는 환경마다 다르므로 code 로만 찾는다.
 * - `specType: site` 라고 모두 A+ 가 아니다 — 작업이 A+ 인지는 저장된 channelSpecId 가 그 행의 id 일 때만이다.
 * - 고를 수 있는지는 목록의 실제 isActive(그리고 specType=site)로 정한다. 목록에 없거나 비활성이면 id 를 만들지 않고 A+ 진행을 막는다.
 */

export const APLUS_CHANNEL_CODE = 'amazon_us_aplus';

export interface ChannelSpecLike {
  id?: number | null;
  code?: string | null;
  specType?: string | null;
  isActive?: boolean | null;
}

export type AplusChannelAvailability =
  | { kind: 'available'; channelSpecId: number }
  /** 목록에 있으나 비활성이거나 규격 종류가 site 가 아니다 */
  | { kind: 'inactive' }
  /** 목록에 없다(목록을 받기 전 포함) */
  | { kind: 'missing' };

export function resolveAplusChannel(specs: readonly ChannelSpecLike[] | null | undefined): AplusChannelAvailability {
  const row = (specs ?? []).find((s) => s.code === APLUS_CHANNEL_CODE);
  if (!row || typeof row.id !== 'number' || !Number.isInteger(row.id)) return { kind: 'missing' };
  if (row.isActive !== true || row.specType !== 'site') return { kind: 'inactive' };
  return { kind: 'available', channelSpecId: row.id };
}

/**
 * 작업이 A+ 작업인가 — 서버가 저장한 specType · channelSpecId 와 채널 목록의 code 로만 본다.
 * 'unknown' = 채널 목록을 받지 못해 알 수 없다(원본 규격 화면으로 그리지도, A+ 로 단정하지도 않는다).
 * 비활성 채널이어도 저장된 작업은 그 채널의 작업이다(활성 여부는 새로 고를 때만 본다).
 */
export function classifyAplusJob(
  job: { specType?: string | null; channelSpecId?: number | null },
  specs: readonly ChannelSpecLike[] | null | undefined,
): 'aplus' | 'not-aplus' | 'unknown' {
  if (job.specType !== 'site' || job.channelSpecId == null) return 'not-aplus';
  if (!specs) return 'unknown';
  const row = specs.find((s) => s.id === job.channelSpecId);
  if (!row) return 'unknown';
  return row.code === APLUS_CHANNEL_CODE ? 'aplus' : 'not-aplus';
}
