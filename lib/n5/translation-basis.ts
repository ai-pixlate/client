import type { ApiTextBlock } from '../api/n5-schema';
import { isApiMockingEnabled } from '../api/session.ts';

/**
 * 최초 번역근거(translationBasis) 화면용 모델 · 파서 — 원본 규격 N5(TextBlock)와 A+ 원문 카드(출처 TextBlock)가 같이 쓴다.
 *
 * 계약: 생성 타입 `TextBlock.translationBasis?: TranslationBasis | null`(BE 수정본 1ec4b94+translationBasis · 미병합 · F-CFM-04)
 * - state: available(항목 표시 — 표시할 항목이 0개면 「근거 없음」) · none(「근거 없음」)
 *          · not_applicable(검사 신호와 관계없이 「번역문이 생성되지 않아 번역 근거가 없습니다.」) · null/undefined(「—」)
 * - items[].kind: dictionary_alternative(itemKey · sourceText · alternatives · reason · basisArticle · evidenceUrl)
 *                 · glossary_term(termKo · termTarget · enforcement(enforced/reference)). 알 수 없는 kind 는 건너뛴다.
 * - 서버 항목과 순서를 그대로 둔다 — 알 수 없는 kind 외에는 빼거나 중복을 합치지 않는다. 일부만 와도 받은 항목만 보이고 「일부」 표시는 없다(PM 12-08).
 * - exampleSentence 는 계약에서 빠질 수 있어 읽지 않는다(PM 12-08 — 화면 표시 제거).
 * 번역 때 모델에 준 지시 기록이다 — 실제 번역에 적용됐다고 단정하지 않는다.
 * A+ 는 칸(AplusTextSlot) 단위 근거가 없다 — 원문 카드가 출처 블록(sourceBlockIds)별 /blocks 값을 그대로 보인다(칸 단위 합산 없음 · PM 12-08).
 *
 * 생성 타입(server release/1.2.0 2ca5405 명세)은 discriminator mapping 으로 items[].kind 를 dictionary_alternative · glossary_term 으로 만든다.
 * 그래도 서버 값을 믿지 않고 items 는 런타임으로 판별한다(파서 방어 유지 — 알 수 없는 kind · 형식 밖 값).
 * 실제 API 연결은 켜져 있다(PM 12-08 — 1.2.0 포함 확정). 서버 반영 전 응답(키 없음 · undefined)은 「—」로 하위 호환한다.
 * Mock 은 sessionStorage 스위치로 바꿀 수 있다('on' 켬 · 'off' 끔 — 꺼진 상태 검증용). 없으면 상수를 따른다. Mock 데이터에는 이 필드를 싣지 않는다 —
 * 검증(e2e/n5-translation-basis.spec.ts)이 응답에 계약 모양을 넣어 본다.
 */
export const TRANSLATION_BASIS_SERVER_RELEASED = true;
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

/** 생성 타입 `TextBlock.translationBasis` 값도 형식 밖 값으로 보고 같은 런타임 검사를 거친다 — 서버 값을 믿지 않는다 */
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
  if (isApiMockingEnabled() && typeof window !== 'undefined') {
    try {
      const forced = window.sessionStorage.getItem(TRANSLATION_BASIS_MOCK_FLAG_KEY);
      if (forced === 'on') return true;
      if (forced === 'off') return false;
    } catch {
      // sessionStorage 를 못 읽으면 상수를 따른다
    }
  }
  return TRANSLATION_BASIS_SERVER_RELEASED;
}

/** /blocks TextBlock(생성 타입) → 최초 번역근거. 연결이 꺼져 있거나 서버 반영 전이라 키가 없으면 null(「—」) */
export function readTranslationBasis(block: Pick<ApiTextBlock, 'translationBasis'>): TranslationBasisView {
  if (!isTranslationBasisEnabled()) return null;
  return parseTranslationBasis(block.translationBasis);
}
