import { toEvidenceHref } from '@/lib/n5/adapter';
import type { TranslationBasisItem, TranslationBasisView } from '@/lib/n5/translation-basis';

/**
 * 최초 번역근거 내용(lib/n5/translation-basis.ts) — 원본 규격 N5 번역근거 칸(EvidenceSection)과 A+ 원문 카드(SourceCard)가 같이 쓴다.
 * 번역 때 모델에 준 지시 기록이다 — 「적용했다」처럼 단정하는 문구를 쓰지 않는다. 서버 값이 없으면 지어내지 않는다.
 * 문구는 PM 최종 표시 문구 전 임시다 — 바꿀 때는 아래 TRANSLATION_BASIS_COPY 만 바꾼다.
 */
export const TRANSLATION_BASIS_COPY = {
  empty: '—',
  none: '근거 없음',
  glossaryEnforced: '필수 용어',
  glossaryReference: '참고 용어',
} as const;

function DictionaryItem({ item, testId }: { item: Extract<TranslationBasisItem, { kind: 'dictionary_alternative' }>; testId: string }) {
  const href = toEvidenceHref(item.evidenceUrl);
  return (
    <li data-testid={testId} data-kind={item.kind} className="flex flex-col gap-0.5">
      {(item.sourceText || item.alternatives.length > 0) && (
        <p className="text-[14px] tracking-[-0.01em] text-[#171717] [overflow-wrap:anywhere]">
          {item.sourceText}
          {item.sourceText && item.alternatives.length > 0 ? ' → ' : ''}
          {item.alternatives.join(' / ')}
        </p>
      )}
      {(item.reason || item.basisArticle || href) && (
        <p className="text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#707070] [overflow-wrap:anywhere]">
          {item.reason}
          {/* 조문 · 근거 주소가 null 이면 괄호 · 링크를 두지 않는다 */}
          {item.basisArticle ? (item.reason ? ` (${item.basisArticle})` : item.basisArticle) : ''}
          {href && (
            <>
              {' '}
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                data-testid={`${testId}-link`}
                aria-label={item.basisArticle ? `${item.basisArticle} 근거 보기(새 창)` : '근거 보기(새 창)'}
                onClick={(event) => event.stopPropagation()}
                className="font-normal whitespace-nowrap text-[#999] underline hover:text-[#171717] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff6a38]"
              >
                [보기]
              </a>
            </>
          )}
        </p>
      )}
    </li>
  );
}

function GlossaryItem({ item, testId }: { item: Extract<TranslationBasisItem, { kind: 'glossary_term' }>; testId: string }) {
  const enforcement =
    item.enforcement === 'enforced' ? TRANSLATION_BASIS_COPY.glossaryEnforced : item.enforcement === 'reference' ? TRANSLATION_BASIS_COPY.glossaryReference : null;
  return (
    <li data-testid={testId} data-kind={item.kind} className="flex flex-col gap-0.5">
      <p className="text-[14px] tracking-[-0.01em] text-[#171717] [overflow-wrap:anywhere]">
        {enforcement && <span className="mr-1 text-[12px] text-[#707070]">{enforcement}</span>}
        {item.termKo}
        {item.termKo && item.termTarget ? ' → ' : ''}
        {item.termTarget}
      </p>
      {item.exampleSentence && (
        <p className="text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#707070] [overflow-wrap:anywhere]">{item.exampleSentence}</p>
      )}
    </li>
  );
}

/**
 * basis 가 null · not_applicable · 항목 없는 available 이면 「—」, none 이면 「근거 없음」.
 * not_applicable 의 번역 실패 · 인식 실패 안내는 호출부(EvidenceSection)가 먼저 보인다.
 */
export function TranslationBasisContent({ basis, testId, muted = false }: { basis: TranslationBasisView; testId: string; muted?: boolean }) {
  if (basis?.state === 'available' && basis.items.length > 0) {
    return (
      <ul data-testid={testId} data-basis-state="available" className={`flex flex-col gap-2 ${muted ? 'opacity-60' : ''}`}>
        {basis.items.map((item, i) =>
          item.kind === 'dictionary_alternative' ? (
            <DictionaryItem key={`${i}-${item.itemKey ?? ''}`} item={item} testId={`${testId}-item-${i}`} />
          ) : (
            <GlossaryItem key={`${i}-${item.termKo ?? ''}`} item={item} testId={`${testId}-item-${i}`} />
          ),
        )}
      </ul>
    );
  }
  return (
    <p data-testid={testId} data-basis-state={basis?.state ?? 'empty'} className="text-[14px] tracking-[-0.01em] text-[#999]">
      {basis?.state === 'none' ? TRANSLATION_BASIS_COPY.none : TRANSLATION_BASIS_COPY.empty}
    </p>
  );
}
