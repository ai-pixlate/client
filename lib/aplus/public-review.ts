/**
 * A+ 공개 조회 응답(BE 제안 구조 — public-response.ts) → N5 A+ 모듈 검수 모델(review.ts AplusReviewModel).
 *
 * 개발 fixture 경로(plan-adapter → buildAplusReviewModel)와 같은 검수 모델을 만들어 같은 렌더러·검수 화면을 쓴다. 다른 점:
 * - 칸 키는 서버 발급 ID 로 만든다(aplus:m{moduleId}/t{textSlotId}). position·fieldPath 는 표시용이다.
 * - 칸 번호는 서버 order 순(없으면 받은 순서). 반복 항목은 itemIndex 자리에 그대로 둔다.
 * - 출처는 sourceBlockIds 를 /blocks(ApiTextBlock) 와 ID 로 잇는다. 한 칸에 여러 블록이 올 수 있다.
 *   /blocks 에 없는 블록은 「원문 데이터 미확보」로 남긴다 — 원문·1차 번역·판정·근거를 지어내지 않는다.
 * - check·signals·render.isCurrent·state 는 서버 값을 그대로 싣는다. signals 는 check.state=settled 일 때만 최신 결과로 본다.
 *   check null · signals [] 는 칸 검사 미연결이다 — 검사 통과로 해석하지 않는다(signalsCurrent false · 통과 표시 없음).
 * - overflow 는 render.result 의 값이고, 그 결과가 지금 입력 지문으로 잰 것인지(overflowForInput)를 함께 싣는다.
 * - 판 호환(compatibility)이 compatible 이 아니면 모듈을 그리지 않는다(현재 판으로 대체하지 않음). isCurrent 는 바꾸지 않는다.
 *
 * React·브라우저 API 없음(scripts/verify-aplus-renderer.mjs).
 */

import type { ApiTextBlock } from '../api/n5-schema.ts';
import type { AplusSpec } from './spec.ts';
import { checkAplusModuleAgainstSpec } from './plan-adapter.ts';
import { type AplusCompatibility, type AplusPublicId, type AplusPublicResult, type AplusPublicSignal, aplusCheckCurrent, aplusPublicRenderInput } from './public-response.ts';
import type { AplusReviewField, AplusReviewKey, AplusReviewModel, AplusReviewModule, AplusReviewSource } from './review.ts';
import { aplusFieldPath } from './slot-assembly.ts';
import { translationEvidenceOf } from '../n5/adapter.ts';

export const aplusPublicReviewKey = (moduleId: AplusPublicId, textSlotId: AplusPublicId): AplusReviewKey => `aplus:m${String(moduleId)}/t${String(textSlotId)}`;

/** 렌더 칸 경로 → 칸 키(applyAplusTextEdits · applyAplusLayoutAdjusts 의 keyOf). 칸이 없으면 쓰지 않는 키 */
export function aplusReviewKeyOf(module: AplusReviewModule): (fieldPath: string) => string {
  const byPath = new Map(module.fields.map((f) => [f.fieldPath, f.key]));
  return (fieldPath) => byPath.get(fieldPath) ?? `aplus:unknown/${fieldPath}`;
}

function blockSignals(b: ApiTextBlock): AplusPublicSignal[] {
  return (b.signals ?? []).map((s) => ({ code: s.code, reason: s.reason ?? null, basisArticle: s.basisArticle ?? null, evidenceUrl: s.evidenceUrl ?? null }));
}

/**
 * @param blocks /blocks 결과(섹션별로 받은 것을 합친 목록). 아직 받지 않았으면 null — 출처는 모두 「미확보(blocks-not-loaded)」.
 */
export function buildAplusPublicReviewModel(
  result: AplusPublicResult,
  spec: AplusSpec,
  compatibility: AplusCompatibility,
  blocks: readonly ApiTextBlock[] | null,
  /**
   * true(실제 작업 N5) — 「필수 칸 비어 있음」만으로는 모듈을 규격 오류로 빼지 않는다. 빈 필수 텍스트는 필수 칸 공란 경고 ·
   * 확정 차단(lib/aplus/review.ts)이 맡고, 빈 필수 이미지는 missingRequiredImages 로 알린다(서버 images[] 미제공 — A11).
   * 다른 규격 오류(템플릿 · 자리 · layout · mode · 항목 수)는 그대로 그리지 않는다. 기본 false — 개발 화면 동작 그대로
   */
  /**
   * allowRendererOnlyMismatch(실제 작업 N5 · BE 12-04 회신) — 규격 · 디자인 판이 맞고 렌더러 판만 다르면 그대로 그린다
   * (렌더러 판 불일치만으로 확정을 막지 않는다 — 그리지 않으면 「그리지 못한 모듈」로 확정이 막힌다). 판 정보 없음 · 규격/디자인 불일치는 그대로 그리지 않는다
   */
  /**
   * keepInvalidModules(실제 작업 N5 · PRD F-CH-10 · F-CFM-09 · 12/2) — 규격 오류 모듈을 목록에서 빼지 않는다. 그리지 않을 뿐(renderBlocked)
   * 모듈 번호 · 칸 · 제외/되돌리기는 그대로 두고, 슬롯 행이 없는 필수 글 칸은 missingRequiredTexts 로 알린다. 기본 false — 개발 화면은 invalidSlots 그대로
   */
  options: { tolerateEmptyRequired?: boolean; acceptLayoutAdjust?: boolean; allowRendererOnlyMismatch?: boolean; keepInvalidModules?: boolean } = {},
): AplusReviewModel {
  const byId = new Map((blocks ?? []).flatMap((b) => (b.id == null ? [] : [[String(b.id), b] as const])));
  const modules: AplusReviewModule[] = [];
  const invalidSlots: { slot: number; reasons: string[] }[] = [];

  for (const m of result.modules) {
    const input = aplusPublicRenderInput(m, { acceptLayoutAdjust: options.acceptLayoutAdjust });
    const drawable = compatibility.status === 'compatible' || (options.allowRendererOnlyMismatch === true && compatibility.status === 'mismatch' && compatibility.rendererOnly === true);
    let renderBlocked: string | null = drawable ? null : `판 ${compatibility.status === 'mismatch' ? '불일치' : '정보 없음'} — ${compatibility.problems.join(' / ')}`;
    if (!renderBlocked && !input.ok) renderBlocked = input.reason;
    const missingRequiredImages: string[] = [];
    const missingRequiredTexts: string[] = [];
    const emptyRequired = (issue: string) => /^(.+): 필수 칸 비어 있음$/.exec(issue)?.[1] ?? null;
    const textPaths = new Set(m.texts.map((t) => aplusFieldPath(t.field, t.itemIndex)));
    const isImagePath = (path: string) => /(^|\.)(image|mark)$/.test(path);
    // 슬롯 행 자체가 없는 필수 글 칸 — 그릴 수 있는지와 따로 판단한다(판 정보만 달라 그리지 않는 모듈도). 작업 규격이 FE 사본과 같을 때만
    if (options.keepInvalidModules === true && input.ok && compatibility.specMatches) {
      for (const issue of checkAplusModuleAgainstSpec(spec, m.position, input.value.module)) {
        const path = emptyRequired(issue);
        if (path !== null && !textPaths.has(path) && !isImagePath(path)) missingRequiredTexts.push(path);
      }
    }
    if (!renderBlocked && input.ok) {
      const allIssues = checkAplusModuleAgainstSpec(spec, m.position, input.value.module);
      // 넘기는 것은 ① 서버 슬롯이 있는 빈 필수 텍스트(필수 칸 공란 경고가 맡는다) ② 빈 필수 이미지 뿐. 슬롯 자체가 없는 필수 텍스트는 규격 오류 그대로
      const tolerated = (issue: string) => {
        const path = emptyRequired(issue);
        return options.tolerateEmptyRequired === true && path !== null && (textPaths.has(path) || isImagePath(path));
      };
      const specIssues = allIssues.filter((issue) => !tolerated(issue));
      for (const issue of allIssues) {
        const path = emptyRequired(issue);
        if (tolerated(issue) && path !== null && !textPaths.has(path)) missingRequiredImages.push(path);
      }
      if (specIssues.length > 0) {
        if (options.keepInvalidModules === true) {
          // 실제 작업 N5 — 그리지 않을 뿐 모듈은 남긴다(포함 모듈이면 「그리지 못함」으로 확정이 막히고, 제외하면 풀린다)
          renderBlocked = `규격 오류 — ${specIssues.join(' / ')}`;
        } else {
          // 규격 오류 — 그리지 않고 따로 알린다(개발 fixture 경로와 같은 처리)
          invalidSlots.push({ slot: m.position, reasons: [`모듈 ${m.moduleId}`, ...specIssues, ...m.issues] });
          continue;
        }
      }
    }
    const overflow = m.render?.result?.overflow ?? null;
    // 이전 입력의 결과(지문 다름)는 그 사실과 함께 싣는다 — 최신 판정으로 보지 않는다
    const overflowForInput = m.render?.resultMatchesInput === true;
    const fields: AplusReviewField[] = [...m.texts]
      .map((t, i) => ({ t, i }))
      .sort((a, b) => (a.t.order ?? Infinity) - (b.t.order ?? Infinity) || a.i - b.i)
      .map(({ t }, n) => {
        const sources: AplusReviewSource[] = t.sourceBlockIds.map((id) => {
          if (!blocks) return { blockKey: String(id), blockId: id, sourceStatus: 'missing', missingReason: 'blocks-not-loaded' };
          const b = byId.get(String(id));
          if (!b) return { blockKey: String(id), blockId: id, sourceStatus: 'missing', missingReason: 'not-in-blocks' };
          return { blockKey: String(id), blockId: id, sourceStatus: 'linked', linked: { sourceKo: b.sourceKo ?? null, trans1: b.trans1 ?? null, revision: b.revision ?? null, signals: blockSignals(b), translationEvidence: translationEvidenceOf(b) } };
        });
        return {
          key: aplusPublicReviewKey(m.moduleId, t.textSlotId),
          fieldPath: aplusFieldPath(t.field, t.itemIndex),
          number: n + 1,
          text: t.text,
          sources,
          fromBlocks: t.sourceBlockIds.length > 0,
          server: {
            textSlotId: t.textSlotId,
            fieldPath: t.fieldPath,
            revision: t.revision,
            edited: t.edited,
            // 화면은 서버 문자열을 그대로 보인다(모르는 값도 숨기지 않는다)
            textOrigin: t.rawTextOrigin,
            check: t.check,
            signals: t.signals,
            signalsCurrent: t.check?.state === 'settled' && aplusCheckCurrent(t.check),
            overflow: overflow && String(t.textSlotId) in overflow ? overflow[String(t.textSlotId)] : null,
            overflowForInput,
          },
        };
      });
    modules.push({
      slot: m.position,
      moduleNumber: modules.length + 1,
      // 유형명 = 작업에 고정된 규격의 slots[position].name_ko(BE 11-30 답변 — 별도 moduleLabel 없음). 규격 판이 다르면 FE 사본 이름을 쓰지 않는다.
      // position 은 구성 자리(1~7)라 생략된 모듈이 있어도 바뀌지 않고, Module 번호(moduleNumber · 표시 순서)와 별개다
      displayName: compatibility.specMatches ? (spec.slots[String(m.position)]?.name_ko ?? null) : null,
      template: m.template,
      module: input.ok ? input.value.module : { template: m.template, layout: m.layout, mode: m.mode, mirror: m.mirror, label: null, headline: null, subheadline: null, body: null, image: null, mark: null, items: [] },
      fields,
      resolve: input.ok ? input.value.resolve : undefined,
      server: {
        moduleId: m.moduleId,
        position: m.position,
        displayOrder: m.displayOrder,
        state: m.rawState,
        renderIsCurrent: m.render?.isCurrent ?? null,
        hasRenderResult: !!m.render?.result,
        renderAttemptStatus: m.render?.attempt?.status ?? null,
        renderBlocked,
        skippedImages: input.ok ? input.skippedImages : [],
        missingRequiredImages,
        missingRequiredTexts,
        issues: m.issues,
      },
    });
  }
  return { modules, emptySlots: [], invalidSlots, omittedPositions: result.omittedPositions.map((o) => ({ position: o.position, reason: o.rawReason })) };
}

// ---------------------------------------------------------------- Mock 문서

export interface AplusApiMock {
  /** `_mock` 안내문 — 화면에 그대로 보인다 */
  notice: string;
  cases: string | null;
  /** 조회 응답(unknown — parseAplusPublicResult 로 읽는다) */
  aplus: unknown;
  /** 작업 응답의 aplus(판 5개 — readAplusJobVersions 로 읽는다) */
  jobAplus: unknown;
  /** /blocks 결과(합친 목록). 형식 검사는 하지 않는다 — Mock 전용 */
  blocks: ApiTextBlock[];
}

/** Mock 문서 읽기. `_mock` 표시가 없으면 실제 데이터로 오해하지 않도록 읽지 않는다(null) */
export function parseAplusApiMock(raw: unknown): AplusApiMock | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o._mock !== 'string' || o._mock === '') return null;
  const job = typeof o.job === 'object' && o.job !== null ? (o.job as Record<string, unknown>) : {};
  return {
    notice: o._mock,
    cases: typeof o.cases === 'string' ? o.cases : null,
    aplus: o.aplus,
    jobAplus: job.aplus,
    blocks: Array.isArray(o.blocks) ? (o.blocks as ApiTextBlock[]) : [],
  };
}
