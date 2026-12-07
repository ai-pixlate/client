import { isApiMockingEnabled } from '../api/session.ts';

/**
 * 최초 번역근거(translationBasis) 화면용 모델 · 파서 — 원본 규격 N5(TextBlock)와 A+ 원문 카드(출처 TextBlock)가 같이 쓴다.
 *
 * BE 전달 계약안(12-08): `translationBasis: null | { state, items }`
 * - state: available(항목 표시 — 표시할 항목이 0개면 「근거 없음」) · none(「근거 없음」) · not_applicable(번역 실패 · 인식 실패 안내) · null/undefined(「—」)
 * - items[].kind: dictionary_alternative(itemKey · sourceText · alternatives · reason · basisArticle · evidenceUrl)
 *                 · glossary_term(termKo · termTarget · enforcement(enforced/reference)). 알 수 없는 kind 는 건너뛴다.
 * - 서버 항목과 순서를 그대로 둔다 — 알 수 없는 kind 외에는 빼거나 중복을 합치지 않는다. 일부만 와도 받은 항목만 보이고 「일부」 표시는 없다(PM 12-08).
 * - exampleSentence 는 계약에서 빠질 수 있어 읽지 않는다(PM 12-08 — 화면 표시 제거).
 * 번역 때 모델에 준 지시 기록이다 — 실제 번역에 적용됐다고 단정하지 않는다.
 * A+ 칸 단위 합산 근거(AplusTextSlot.translationBasis)는 여기서 다루지 않는다(개별 원문 블록 근거와 섞지 않는다).
 *
 * 최종 OpenAPI 가 아직 없다 — 생성 타입(lib/api/generated)에 필드가 없어 실제 API 연결은 꺼 둔다(TRANSLATION_BASIS_SERVER_RELEASED=false).
 * Mock 은 sessionStorage 스위치가 'on' 일 때만 /blocks 의 translationBasis 를 읽는다. Mock 데이터에는 이 필드를 싣지 않는다 —
 * 검증(e2e/n5-translation-basis.spec.ts)이 응답에 계약안 모양을 넣어 본다.
 * 최종 계약이 오면: 타입 재생성 → readTranslationBasis 가 생성 타입 필드를 읽게 바꾸고 → 스위치를 true 로.
 */
export const TRANSLATION_BASIS_SERVER_RELEASED = false;
export const TRANSLATION_BASIS_MOCK_FLAG_KEY = 'pixlate:test:translation-basis';

export interface TranslationBasisDictionaryItem {
  kind: 'dictionary_alternative';
  itemKey: string | null;
  sourceText: string | null;
  alternatives: string[];
  reason: string | null;
  basisArticle: string | null;
  evidenceUrl: string | null;
}

export interface TranslationBasisGlossaryItem {
  kind: 'glossary_term';
  termKo: string | null;
  termTarget: string | null;
  enforcement: 'enforced' | 'reference' | null;
}

export type TranslationBasisItem = TranslationBasisDictionaryItem | TranslationBasisGlossaryItem;

/** null = 값 없음(null · undefined · 형식 밖 · 알 수 없는 state) — 화면은 「—」 */
export type TranslationBasisView =
  | { state: 'available'; items: TranslationBasisItem[] }
  | { state: 'none' }
  | { state: 'not_applicable' }
  | null;

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

function parseItem(raw: unknown): TranslationBasisItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.kind === 'dictionary_alternative') {
    return {
      kind: 'dictionary_alternative',
      itemKey: str(o.itemKey),
      sourceText: str(o.sourceText),
      alternatives: Array.isArray(o.alternatives) ? o.alternatives.filter((a): a is string => str(a) !== null) : [],
      reason: str(o.reason),
      basisArticle: str(o.basisArticle),
      evidenceUrl: str(o.evidenceUrl),
    };
  }
  if (o.kind === 'glossary_term') {
    return {
      kind: 'glossary_term',
      termKo: str(o.termKo),
      termTarget: str(o.termTarget),
      enforcement: o.enforcement === 'enforced' || o.enforcement === 'reference' ? o.enforcement : null,
    };
  }
  return null; // 알 수 없는 kind — 건너뛴다
}

export function parseTranslationBasis(raw: unknown): TranslationBasisView {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.state === 'none') return { state: 'none' };
  if (o.state === 'not_applicable') return { state: 'not_applicable' };
  if (o.state === 'available') {
    const items = (Array.isArray(o.items) ? o.items : []).map(parseItem).filter((i): i is TranslationBasisItem => i !== null);
    return { state: 'available', items };
  }
  return null;
}

export function isTranslationBasisEnabled(): boolean {
  if (TRANSLATION_BASIS_SERVER_RELEASED) return true;
  if (!isApiMockingEnabled() || typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(TRANSLATION_BASIS_MOCK_FLAG_KEY) === 'on';
  } catch {
    return false;
  }
}

/** /blocks TextBlock → 최초 번역근거. 연결이 꺼져 있으면 null(「—」). 생성 타입에 필드가 없어 계약안 키 이름으로만 읽는다 */
export function readTranslationBasis(block: object): TranslationBasisView {
  if (!isTranslationBasisEnabled()) return null;
  return parseTranslationBasis((block as { translationBasis?: unknown }).translationBasis);
}
