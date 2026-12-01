/**
 * 규제 신호의 문제 표현 위치(locations) — BE 12-01 제안 계약 준비(공개 OpenAPI 3.5.10 · 생성 타입 미반영 · 운영 미연결).
 *
 * 제안 모양: ReviewSignal.itemKey: string | null · locations: [{ problemText, start, end }]
 *   - start · end 는 둘 다 정수(UTF-16 위치, end 미포함)거나 둘 다 null 이다.
 *   - 이전 결과 호환: itemKey null 인 prohibited_expression 하나에 문제 표현이 여러 개 들어올 수 있다 — 사전 항목별 키를 만들지 않는다.
 *   - reason 은 지금 null 이고 금지 · 조건부 구분 필드는 없다 — 여기서 사유 · 판정을 만들지 않는다.
 *
 * 원칙(PM · BE 12-01)
 *   - 정상 좌표: 표현을 보이고 강조한다 / null 좌표: 표현만 / 잘못된 좌표: 표현은 남기고 강조만 뺀다.
 *   - 좌표 없는 표현을 지금 번역문에서 찾아 강조하지 않는다(검색 강조 없음).
 *   - 좌표는 검사한 글(저장된 번역문)의 위치다 — 미저장 초안 · 검사 뒤 바뀐 글에는 적용하지 않는다.
 *   - 최신성은 check.state · check.inputKey 가 정한다. 좌표 유무는 강조 가능 여부만 뜻한다.
 *   - 목록 키 (blockId, code, itemKey)는 한 응답 안의 목록 식별에만 쓴다(재검사 전후 동일성 · 확정 확인 키로 쓰지 않는다).
 *
 * React 를 쓰지 않는 순수 함수다(scripts/verify-n5-signal-locations.mjs).
 */

export type SignalLocationCoordinate = 'valid' | 'absent' | 'invalid';

export interface SignalLocationView {
  problemText: string;
  /** 좌표 상태 — valid 는 검사한 글에서 범위 · 글자가 맞을 때만 */
  coordinate: SignalLocationCoordinate;
  /** 검사한 글 기준 강조 범위(UTF-16). valid 일 때만 */
  range: { start: number; end: number } | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/**
 * locations 원본 → 표시용. problemText 가 없는 항목은 보일 표현이 없어 뺀다(좌표만으로 글을 잘라 표현을 만들지 않는다).
 * checkedText 는 서버가 검사한 글(저장된 번역문)이다. 모르면(null) 좌표를 확인할 수 없어 강조하지 않는다.
 */
export function parseSignalLocations(raw: unknown, checkedText: string | null): SignalLocationView[] {
  if (!Array.isArray(raw)) return [];
  const views: SignalLocationView[] = [];
  for (const item of raw) {
    if (!isObj(item) || typeof item.problemText !== 'string' || item.problemText === '') continue;
    const problemText = item.problemText;
    const { start, end } = item;
    if (start === null && end === null) {
      views.push({ problemText, coordinate: 'absent', range: null });
      continue;
    }
    const valid =
      isIndex(start) &&
      isIndex(end) &&
      start < end &&
      checkedText !== null &&
      end <= checkedText.length &&
      checkedText.slice(start, end) === problemText;
    views.push(valid ? { problemText, coordinate: 'valid', range: { start, end } } : { problemText, coordinate: 'invalid', range: null });
  }
  return views;
}

/**
 * 지금 보이는 글에 그릴 강조 범위. 검사 결과가 최신(settled)이고 보이는 글이 검사한 글과 같을 때만 — 미저장 초안 · 바뀐 글에는 없다.
 * 겹치는 범위는 앞선 것만 남겨 같은 글자를 두 번 칠하지 않는다. 위치 순으로 돌려준다.
 */
export function signalHighlightRanges(
  views: readonly SignalLocationView[],
  input: { checkState: string | null; checkedText: string | null; displayedText: string },
): { start: number; end: number }[] {
  if (input.checkState !== 'settled' || input.checkedText === null || input.displayedText !== input.checkedText) return [];
  const ranges = views.flatMap((v) => (v.range ? [v.range] : [])).sort((a, b) => a.start - b.start || a.end - b.end);
  const out: { start: number; end: number }[] = [];
  for (const r of ranges) {
    const last = out.at(-1);
    if (last && r.start < last.end) continue;
    out.push({ ...r });
  }
  return out;
}

/**
 * 응답 안 목록 키 — (blockId, code, itemKey). itemKey null(이전 결과)은 빈 키와 다르게 둔다.
 * 한 응답에서 같은 키가 또 나오면 순번을 붙여 목록 식별만 유지한다(서버 동일성 판단에 쓰지 않는다).
 */
export function signalListKeys(signals: readonly { blockId: number; code: string; itemKey: string | null }[]): string[] {
  const seen = new Map<string, number>();
  return signals.map((s) => {
    const base = `${s.blockId}|${s.code}|${s.itemKey === null ? '∅' : `k:${s.itemKey}`}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  });
}

/** 신호의 itemKey — 문자열만. 속성이 없거나 형식 밖이면 null(이전 결과와 같게 다룬다 · 키를 만들지 않는다) */
export function signalItemKeyOf(signal: object): string | null {
  const raw = (signal as { itemKey?: unknown }).itemKey;
  return typeof raw === 'string' && raw !== '' ? raw : null;
}
