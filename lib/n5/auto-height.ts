/**
 * N5 자동 높이 공통 계산(준비 단계 · 운영 화면·BE 연결 없음) — 순수 함수(scripts/verify-n5-auto-height.mjs).
 *
 * PM 승인 정책(2026-12-01): 박스 높이는 실제 텍스트 줄 수로 자동 계산, 이미지 경계 이탈은 별도 판정,
 * 기존 저장 높이는 일괄 변경하지 않는다.
 * BE 제안 산식(최종 계약 전):
 *   자동 높이 = min(textHeightPx, 섹션 높이 − y)
 *   하단 넘침 = ink.bottom > y + 자동 높이   (허용 오차 0)
 *   좌·우·위 넘침 = 기존 기준(저장 박스, inkOverflowSides) 유지
 *
 * 구분:
 * - 줄 상자 높이(textHeightPx · 브라우저 measureTextHeight)와 글자 그림 경계(ink)는 다른 값이다. 높이는 줄 상자로, 넘침은 ink 로 본다.
 * - 화면·저장 안정화(0.5px 이하 변화 무시 · fitBoxToTextHeight)와 엄격한 판정(허용 오차 0)을 섞지 않는다.
 *   displayBox 는 화면용, judgeBox 는 판정용이다. savedBox 는 입력 그대로 돌려주며 이 함수는 저장 높이를 바꾸지 않는다.
 * - 운영 overflow 응답의 의미와 baseline 측정 알고리즘은 바꾸지 않는다.
 */

import type { BoundingBox } from '../api/types';
import { fitBoxToTextHeight } from './layout-edit.ts';
import { computeBlockOverlaps, type BlockOverlap } from './overlap.ts';
import { inkOverflowSides, type InkBounds, type OverflowSides } from './typeset-rules.ts';
import type { Size } from './viewport';

export interface N5AutoHeightInput {
  /** 저장된 박스(섹션 로컬 원본 px) */
  savedBox: BoundingBox;
  /** 같은 조판 규칙으로 줄바꿈한 글 전체의 줄 상자 높이(원본 px). 글이 비면 null, 측정 실패도 null */
  textHeightPx: number | null;
  /** 모든 줄의 ink 합집합(원본 px). 그린 글자가 없으면 null */
  ink: InkBounds | null;
  /** 글이 비어 있는지 — textHeightPx=null 을 「빈 글」과 「측정 불가」로 나누는 데 쓴다 */
  textEmpty: boolean;
  section: Size;
}

export type N5AutoHeightResult =
  | {
      status: 'measured';
      savedBox: BoundingBox;
      /** min(textHeightPx, 섹션 높이 − y) — 0 미만이면 0. 반올림하지 않는다 */
      autoHeight: number;
      /** 판정용 박스(저장 박스에 autoHeight 만 바꾼 것, 허용 오차 없음) */
      judgeBox: BoundingBox;
      /** 화면용 박스(기존 fitBoxToTextHeight — 0.5px 이하 변화는 저장 박스 그대로) */
      displayBox: BoundingBox;
      /** 글 줄 상자가 섹션 아래 경계에서 잘렸는지(textHeightPx > 섹션 높이 − y, 허용 오차 0) */
      clippedBySection: boolean;
      /** 좌·우·위 = 저장 박스 기준, 아래 = judgeBox 기준. ink 가 없으면 모두 false */
      overflow: OverflowSides;
    }
  /** 빈 글 — 그릴 글자가 없다. 넘침 없음, 박스는 저장값 그대로 */
  | { status: 'empty'; savedBox: BoundingBox; autoHeight: null; judgeBox: BoundingBox; displayBox: BoundingBox; clippedBySection: false; overflow: OverflowSides }
  /** 측정 불가 — 높이·넘침을 모른다(false 로 바꾸지 않는다). 박스는 저장값 그대로 */
  | { status: 'unmeasurable'; savedBox: BoundingBox; autoHeight: null; judgeBox: BoundingBox; displayBox: BoundingBox; clippedBySection: null; overflow: null };

const NONE: OverflowSides = { left: false, right: false, top: false, bottom: false, any: false };

export function computeN5AutoHeight(input: N5AutoHeightInput): N5AutoHeightResult {
  const { savedBox, textHeightPx, ink, textEmpty, section } = input;
  if (textEmpty) {
    return { status: 'empty', savedBox, autoHeight: null, judgeBox: savedBox, displayBox: savedBox, clippedBySection: false, overflow: { ...NONE } };
  }
  if (textHeightPx === null || !Number.isFinite(textHeightPx) || textHeightPx < 0) {
    return { status: 'unmeasurable', savedBox, autoHeight: null, judgeBox: savedBox, displayBox: savedBox, clippedBySection: null, overflow: null };
  }
  const available = Math.max(0, section.height - savedBox.y);
  const autoHeight = Math.min(textHeightPx, available);
  const judgeBox: BoundingBox = { ...savedBox, height: autoHeight };
  const displayBox = fitBoxToTextHeight(savedBox, textHeightPx, section).box;
  let overflow: OverflowSides = { ...NONE };
  if (ink) {
    const kept = inkOverflowSides(ink, savedBox);
    const bottom = ink.bottom > savedBox.y + autoHeight;
    overflow = { left: kept.left, right: kept.right, top: kept.top, bottom, any: kept.left || kept.right || kept.top || bottom };
  }
  return { status: 'measured', savedBox, autoHeight, judgeBox, displayBox, clippedBySection: textHeightPx > available, overflow };
}

/**
 * 자동 높이를 적용한 판정 박스로 겹침을 다시 계산한다(진단 전용 · computeBlockOverlaps 재사용).
 * grownOnly 는 저장 박스끼리는 겹치지 않았는데 자동 높이 때문에 새로 생긴 겹침이다.
 * 측정 불가·빈 글 블록은 저장 박스 그대로 참여한다.
 */
export function computeAutoHeightOverlaps(
  selectedId: number,
  blocks: readonly { id: number; result: N5AutoHeightResult }[],
): { overlaps: BlockOverlap[]; grownOnly: number[] } {
  const selected = blocks.find((b) => b.id === selectedId);
  if (!selected) return { overlaps: [], grownOnly: [] };
  const judged = computeBlockOverlaps(
    { id: selectedId, bbox: selected.result.judgeBox },
    blocks.map((b) => ({ id: b.id, bbox: b.result.judgeBox })),
  );
  const saved = new Set(
    computeBlockOverlaps(
      { id: selectedId, bbox: selected.result.savedBox },
      blocks.map((b) => ({ id: b.id, bbox: b.result.savedBox })),
    ).map((o) => o.blockId),
  );
  return { overlaps: judged, grownOnly: judged.map((o) => o.blockId).filter((id) => !saved.has(id)) };
}
