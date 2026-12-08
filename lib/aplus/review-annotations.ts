import type { TranslationBasisView } from '../n5/translation-basis.ts';

/**
 * N5 A+ 모듈 검수의 오류·규제·원문·근거 표시용 개발 데이터(review-annotations-*.json) 읽기.
 *
 * 실제 AI 7칸 구성 결과(GS fixture)에는 칸별 원문·1차 번역·근거·검사 결과가 없다. Figma 오류·근거 화면의 표시를 검증하려고
 * 만든 FE 개발용 데이터이며 AI 판정·규제 검사 결과가 아니다(문서 `_dev_fixture`). 화면은 이 사실을 함께 표시한다.
 * - 번역문 쪽(translationSignals · verifyFailed)과 원문 쪽(sources[blockKey].sourceSignals)을 나눠 둔다 — 오류 위치를 섞지 않는다.
 * - 출처는 origin_block_keys 의 키로 찾는다(한 칸에 여러 출처). 키가 없는 출처는 「미확보」로 남는다.
 * - evidenceUrl 이 없으면 링크를 만들지 않는다.
 *
 * React·브라우저 API 없음(scripts/verify-aplus-renderer.mjs).
 */

export interface AplusDevSignal {
  label: string;
  reason: string | null;
  /** 규제 신호의 판정 유형(없으면 null — 라벨로 추측하지 않는다) */
  regulationVerdict: 'regulated' | 'conditional' | null;
}

export interface AplusDevSourceDetail {
  sourceText: string | null;
  firstTranslation: string | null;
  evidence: { reason: string | null; basisArticle: string | null; evidenceUrl: string | null } | null;
  /**
   * 실제 /blocks 출처 블록의 최초 번역근거(lib/n5/translation-basis.ts). 있으면(null 포함) 원본 규격 N5 와 같은 표시를 쓰고 evidence 는 쓰지 않는다.
   * undefined = 개발 fixture 원문 카드(evidence 그대로)
   */
  translationBasis?: TranslationBasisView;
  /**
   * 실제 출처 블록의 실패(원본 규격 N5 와 같은 기준) — translation = signals translation_failed · recognition = empty_block + 원문 없음.
   * 서버 근거 값이 없을 때만 번역근거 자리에 실패 안내를 보인다(not_applicable 은 항상 번역 실패 안내)
   */
  basisFailure?: 'translation' | 'recognition' | null;
  sourceSignals: AplusDevSignal[];
}

export interface AplusDevFieldAnnotation {
  translationSignals: AplusDevSignal[];
  verifyFailed: boolean;
  sources: Map<string, AplusDevSourceDetail>;
}

export interface AplusDevAnnotations {
  fixture: string;
  notice: string;
  fields: Map<string, AplusDevFieldAnnotation>;
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

function signals(v: unknown): AplusDevSignal[] {
  return (Array.isArray(v) ? v : []).filter(isObj).flatMap((s) => {
    const label = str(s.label);
    const verdict = s.regulationVerdict === 'regulated' || s.regulationVerdict === 'conditional' ? s.regulationVerdict : null;
    return label ? [{ label, reason: str(s.reason), regulationVerdict: verdict }] : [];
  });
}

/** 개발용 표시 데이터 읽기. `_dev_fixture` 표시가 없으면 실제 데이터로 오해하지 않도록 읽지 않는다(null) */
export function parseAplusDevAnnotations(raw: unknown): AplusDevAnnotations | null {
  if (!isObj(raw) || !str(raw._dev_fixture) || !str(raw.fixture) || !isObj(raw.fields)) return null;
  const fields = new Map<string, AplusDevFieldAnnotation>();
  for (const [key, f] of Object.entries(raw.fields)) {
    if (!isObj(f)) continue;
    const sources = new Map<string, AplusDevSourceDetail>();
    if (isObj(f.sources)) {
      for (const [blockKey, s] of Object.entries(f.sources)) {
        if (!isObj(s)) continue;
        const ev = isObj(s.evidence) ? s.evidence : null;
        sources.set(blockKey, {
          sourceText: str(s.sourceText),
          firstTranslation: str(s.firstTranslation),
          evidence: ev ? { reason: str(ev.reason), basisArticle: str(ev.basisArticle), evidenceUrl: str(ev.evidenceUrl) } : null,
          sourceSignals: signals(s.sourceSignals),
        });
      }
    }
    fields.set(key, { translationSignals: signals(f.translationSignals), verifyFailed: f.verifyFailed === true, sources });
  }
  return { fixture: str(raw.fixture)!, notice: str(raw._dev_fixture)!, fields };
}

/** 근거 링크 — http(s) 주소일 때만. 없거나 다른 형식이면 null(링크를 만들지 않는다) */
export function aplusEvidenceHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}
