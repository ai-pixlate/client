import { toEvidenceHref } from '@/lib/n5/adapter';
import type { TranslationBasisItem, TranslationBasisView } from '@/lib/n5/translation-basis';

/**
 * 최초 번역근거 내용(lib/n5/translation-basis.ts) — 원본 규격 N5 번역근거 칸(EvidenceSection)과 A+ 원문 카드(SourceCard)가 같이 쓴다.
 * 번역 때 모델에 준 지시 기록이다 — 「적용했다」처럼 단정하는 문구를 쓰지 않는다. 서버 값이 없으면 지어내지 않는다.
 * 문구는 PM 12-08 확정(「대체 표현 지시」 · 「필수 용어」 · 「참고 용어」 · 「근거 없음」). 용어집 예문은 보이지 않는다.
 */
export const TRANSLATION_BASIS_COPY = {
  empty: '—',
  none: '근거 없음',
  dictionaryAlternative: '대체 표현 지시',
  glossaryEnforced: '필수 용어',
  glossaryReference: '참고 용어',
  translationFailed: '번역문이 생성되지 않아 번역 근거가 없습니다.',
  recognitionFailed: '원문을 읽지 못해 번역 근거가 없습니다.',
} as const;

/** 번역 실패 · 인식 실패 블록(검사 신호로 판단) — 서버 근거 값이 없을 때만 안내 문구를 정하는 데 쓴다 */
export type TranslationBasisFailure = 'translation' | 'recognition' | null;

const LABEL_CLASS = 'mr-1 text-[12px] text-[#707070]';

function DictionaryItem({ item, testId }: { item: Extract<TranslationBasisItem, { kind: 'dictionary_alternative' }>; testId: string }) {
  const href = toEvidenceHref(item.evidenceUrl);
  return (
    <li data-testid={testId} data-kind={item.kind} className="flex flex-col gap-0.5">
      <p className="text-[14px] tracking-[-0.01em] text-[#171717] [overflow-wrap:anywhere]">
        <span className={LABEL_CLASS}>{TRANSLATION_BASIS_COPY.dictionaryAlternative}</span>
        {item.sourceText}
        {item.sourceText && item.alternatives.length > 0 ? ' → ' : ''}
        {item.alternatives.join(' / ')}
      </p>
      {(item.reason || item.basisArticle || href) && (
        <p className="text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#707070] [overflow-wrap:anywhere]">
          {item.reason}
          {/* 조문이 null 이면 괄호를, 근거 주소가 유효한 http · https 가 아니면 링크를 두지 않는다 */}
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
        {enforcement && <span className={LABEL_CLASS}>{enforcement}</span>}
        {item.termKo}
        {item.termKo && item.termTarget ? ' → ' : ''}
        {item.termTarget}
      </p>
    </li>
  );
}

/**
 * 서버 상태(basis)가 먼저다.
 * - not_applicable → 검사 신호와 관계없이 항상 「번역문이 생성되지 않아 번역 근거가 없습니다.」(실패 뒤 셀러가 직접 입력해도 같다)
 * - available(항목 1개 이상) → 항목 · available(0개) · none → 「근거 없음」
 * - 서버 값이 없을 때(null · undefined · 연결 꺼짐)만 failure(검사 신호)로 정한다 — 번역 실패 · 인식 실패 안내, 그 밖에는 「—」
 */
export function TranslationBasisContent({
  basis,
  testId,
  failure = null,
  muted = false,
}: {
  basis: TranslationBasisView;
  testId: string;
  failure?: TranslationBasisFailure;
  muted?: boolean;
}) {
  const noticeClass = `text-[14px] tracking-[-0.01em] ${muted ? 'text-[#999]' : 'text-[#707070]'}`;
  if (basis?.state === 'not_applicable') {
    return (
      <p data-testid={testId} data-basis-state="not_applicable" className={noticeClass}>
        {TRANSLATION_BASIS_COPY.translationFailed}
      </p>
    );
  }
  if (!basis && failure) {
    return (
      <p data-testid={testId} data-basis-state="failure" className={noticeClass}>
        {failure === 'translation' ? TRANSLATION_BASIS_COPY.translationFailed : TRANSLATION_BASIS_COPY.recognitionFailed}
      </p>
    );
  }
  if (basis?.state === 'available' && basis.items.length > 0) {
    return (
      <ul data-testid={testId} data-basis-state="available" className={`flex flex-col gap-2 ${muted ? 'opacity-60' : ''}`}>
        {basis.items.map((item, i) =>
          item.kind === 'dictionary_alternative' ? (
            <DictionaryItem key={i} item={item} testId={`${testId}-item-${i}`} />
          ) : (
            <GlossaryItem key={i} item={item} testId={`${testId}-item-${i}`} />
          ),
        )}
      </ul>
    );
  }
  return (
    <p data-testid={testId} data-basis-state={basis?.state ?? 'empty'} className="text-[14px] tracking-[-0.01em] text-[#999]">
      {basis ? TRANSLATION_BASIS_COPY.none : TRANSLATION_BASIS_COPY.empty}
    </p>
  );
}
