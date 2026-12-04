import type { ApiRegulatoryClass } from '@/lib/api/job-schema';
import { hasBodyFieldError, parseApiFieldErrors } from '../../../../lib/api/field-errors.ts';

// ─────────────────────────────────────────────────────────────────
// N1 OTC 종류(PRD F-LNG-03 · BE 12-03 확정 otcMonograph) — React 를 쓰지 않는 순수 함수(scripts/verify-n1-otc-monograph.mjs).
//
// - 선택지는 미국 4종 고정이다(선택지 조회 API 없음). 미국이면서 OTC 의약품 · 복합일 때만 고르고, 그 밖은 null 이다.
// - POST /jobs · PATCH /jobs/{jobId} · Job 의 otcMonograph: string | null. FE 는 N1 [다음] 의 PATCH 로만 보낸다.
//   PATCH — 생략 = 유지(국가 · 분류 변경에 따른 서버 초기화 예외) · null = 비움 · 값 = 저장. 국가와 함께 보내면 새 국가 기준으로 검증한다.
//   오류 — 400 VALIDATION_ERROR details.fields[].loc = ['body','otcMonograph'](PATCH 전체 미반영)
// - 미선택(null)을 M020 으로 채우지 않는다.
// - 계약 BE 78fc3d8(openapi.yaml JobCreate · JobPatch · Job) · dev 배포 2026-12-04(DB 0024). 생성 타입에는 아직 없다.
//   모든 환경이 같은 상수를 쓰므로 응답에 otcMonograph 가 없는(미배포) 서버에는 켜져 있어도 보내지 않는다(readJobOtcMonograph = unsupported).
// ─────────────────────────────────────────────────────────────────

export const N1_OTC_MONOGRAPH_SERVER_RELEASED = true;

export const OTC_MONOGRAPH_COUNTRY = 'US';

/**
 * label 은 N1 Figma(1170:7877) 태그 표기 — 한글명과 영문명을 함께 보인다.
 * name 은 N3·N5 「검사 기준」 태그의 한국어 이름(PRD F-LNG-03 · PM 12-04 — 「OTC 의약품 — 선크림」)
 */
export const OTC_MONOGRAPH_OPTIONS = [
  { value: 'M020', label: '선크림 (Sunscreen)', name: '선크림' },
  { value: 'M006', label: '여드름 (Acne)', name: '여드름' },
  { value: 'M032', label: '비듬 · 지루성 피부염 · 건선 (Dandruff · Seborrheic Dermatitis · Psoriasis)', name: '비듬·지루성 피부염·건선' },
  { value: 'M016', label: '피부보호제 (Skin Protectant)', name: '피부보호제' },
] as const;

/** OTC 종류 코드 → 한국어 이름(N3·N5 검사 기준 태그). 목록에 없는 코드는 없다 — 짐작해 붙이지 않는다 */
export const OTC_MONOGRAPH_NAMES: Readonly<Record<string, string>> = Object.fromEntries(OTC_MONOGRAPH_OPTIONS.map((o) => [o.value, o.name]));

/** OTC 종류를 고르는(그리고 골라야 하는) 조합인가 */
export function requiresOtcType(targetCountry: string, regulatoryClass: ApiRegulatoryClass | ''): boolean {
  return targetCountry === OTC_MONOGRAPH_COUNTRY && (regulatoryClass === 'otc' || regulatoryClass === 'combination');
}

/** Job 응답의 otcMonograph — 속성이 없으면 서버 미지원(null = 미선택과 다르다). 모르는 값은 추측하지 않는다 */
export type JobOtcMonographRead = { kind: 'unsupported' } | { kind: 'none' } | { kind: 'value'; code: string } | { kind: 'invalid' };

export function readJobOtcMonograph(job: object): JobOtcMonographRead {
  if (!('otcMonograph' in job)) return { kind: 'unsupported' };
  const raw = (job as { otcMonograph?: unknown }).otcMonograph;
  if (raw === null) return { kind: 'none' };
  return OTC_MONOGRAPH_OPTIONS.some((o) => o.value === raw) ? { kind: 'value', code: raw as string } : { kind: 'invalid' };
}

/** 복원한 화면 선택 — 저장된 값 그대로. 지금 국가 · 분류가 고르는 조합이 아니거나 미선택 · 모르는 값이면 null(다시 고른다) */
export function restoreOtcMonograph(saved: JobOtcMonographRead, targetCountry: string, regulatoryClass: ApiRegulatoryClass | ''): string | null {
  return saved.kind === 'value' && requiresOtcType(targetCountry, regulatoryClass) ? saved.code : null;
}

/** PATCH 본문 — 서버 미지원(릴리스 범위 꺼짐 · 응답에 속성 없음)이면 보내지 않는다. 고르는 조합이 아니면 null 이라 모순된 요청을 만들지 않는다 */
export function buildOtcMonographPatchFields(
  saved: JobOtcMonographRead,
  input: { targetCountry: string; regulatoryClass: ApiRegulatoryClass | ''; selected: string | null },
  serverSupports: boolean,
): { otcMonograph?: string | null } {
  if (!serverSupports || saved.kind === 'unsupported') return {};
  return { otcMonograph: requiresOtcType(input.targetCountry, input.regulatoryClass) ? input.selected : null };
}

/** 400 VALIDATION_ERROR 의 OTC 종류 입력 오류인지 — loc = ['body','otcMonograph'] 로만 본다(msg 로 분기하지 않는다) */
export function isOtcMonographFieldError(status: number, body: unknown): boolean {
  return hasBodyFieldError(parseApiFieldErrors(status, body, [400]), 'otcMonograph', false);
}
