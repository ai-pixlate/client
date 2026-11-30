/**
 * 서버 슬롯 목록(텍스트 칸 · 이미지 칸) → 렌더러 모듈 값(AplusModuleValue)과 이미지 resolver.
 *
 * 내부 렌더 입력(internal-render.ts)과 공개 /aplus 응답 adapter(public-response.ts)가 함께 쓴다 — 두 형식은 받는 필드가 다르지만
 * 「field + itemIndex → 칸 자리」 와 「appliedFit 으로 그린다」 는 같다.
 *
 * - 칸 자리: itemIndex 가 null 이면 모듈 칸(label·headline·subheadline·body · image·mark), 숫자면 items[itemIndex] 의 title·body·image.
 *   항목 순서는 itemIndex 그대로다(배열 순서·order 로 다시 매기지 않는다). itemIndex 는 0부터 빈칸 없이 이어져야 한다.
 * - 이미지: 이미 자른 이미지라 자를 자리는 이미지 전체다. 맞춤은 서버 appliedFit 만 쓴다(AI fit·누끼 상태로 다시 계산하지 않는다).
 * - 빈 글은 칸에 넣지 않는다(그리지 않음) — 필수 칸이면 규격 검사(checkAplusModuleAgainstSpec)가 잡는다.
 *
 * React·브라우저 API 없음(scripts/verify-aplus-renderer.mjs).
 */

import type { AplusFit, AplusImageValue, AplusItemValue, AplusModuleValue, AplusTextValue } from './plan-adapter.ts';
import type { AplusImageResolver, AplusImageSource } from './layout.ts';

export type AplusServerSlotId = string | number;

export interface AplusAssemblyText {
  slotId: AplusServerSlotId;
  field: string;
  itemIndex: number | null;
  text: string;
}

export interface AplusAssemblyImage {
  slotId: AplusServerSlotId;
  field: string;
  itemIndex: number | null;
  url: string;
  width: number;
  height: number;
  appliedFit: AplusFit;
  /** 누끼를 요청했는가(성공 여부와 별개 — 진단 표시용) */
  cutoutRequested: boolean;
  /** 누끼 성공 PNG 인가(투명 여백 유지 · 맞춤은 여전히 appliedFit) */
  cutoutDone: boolean;
}

export interface AplusAssembledModule {
  module: AplusModuleValue;
  resolve: AplusImageResolver;
  /** 렌더 칸 경로(headline · items[1].title …) → 서버 텍스트 슬롯 ID */
  textSlots: Map<string, AplusServerSlotId>;
  /** 렌더 칸 경로(image · mark · items[0].image) → 서버 이미지 슬롯 */
  imageSlots: Map<string, AplusAssemblyImage>;
}

const TOP_TEXT_FIELDS = new Set(['label', 'headline', 'subheadline', 'body']);
const ITEM_TEXT_FIELDS = new Set(['title', 'body']);
const TOP_IMAGE_FIELDS = new Set(['image', 'mark']);

export const aplusFieldPath = (field: string, itemIndex: number | null) => (itemIndex === null ? field : `items[${itemIndex}].${field}`);

export const isAplusTextField = (field: string, itemIndex: number | null) => (itemIndex === null ? TOP_TEXT_FIELDS : ITEM_TEXT_FIELDS).has(field);
export const isAplusImageField = (field: string, itemIndex: number | null) => (itemIndex === null ? TOP_IMAGE_FIELDS.has(field) : field === 'image');

/** 칸 자리를 채운다. 칸 이름이 틀렸거나 같은 칸이 두 번 오거나 항목 번호가 비면 문제를 돌려준다(던지지 않음) */
export function assembleAplusModule(
  head: { template: string; layout: string; mode: string | null; mirror: boolean },
  texts: readonly AplusAssemblyText[],
  images: readonly AplusAssemblyImage[],
): { ok: true; value: AplusAssembledModule } | { ok: false; detail: string } {
  const mod: AplusModuleValue = { ...head, label: null, headline: null, subheadline: null, body: null, image: null, mark: null, items: [] };
  const item = (i: number): AplusItemValue => {
    while (mod.items.length <= i) mod.items.push({ title: null, body: null, image: null, color: null });
    return mod.items[i];
  };
  const textSlots = new Map<string, AplusServerSlotId>();
  for (const t of texts) {
    if (!isAplusTextField(t.field, t.itemIndex)) return { ok: false, detail: `글 칸 이름 ${t.field}(itemIndex ${t.itemIndex})` };
    const path = aplusFieldPath(t.field, t.itemIndex);
    if (textSlots.has(path)) return { ok: false, detail: `글 칸 ${path} 중복` };
    textSlots.set(path, t.slotId);
    if (t.itemIndex !== null) item(t.itemIndex);
    if (t.text.trim() === '') continue;
    const value: AplusTextValue = { text: t.text, originBlockKeys: [] };
    if (t.itemIndex === null) (mod as unknown as Record<string, AplusTextValue | null>)[t.field] = value;
    else (item(t.itemIndex) as unknown as Record<string, AplusTextValue | null>)[t.field] = value;
  }
  const imageSlots = new Map<string, AplusAssemblyImage>();
  for (const im of images) {
    if (!isAplusImageField(im.field, im.itemIndex)) return { ok: false, detail: `이미지 칸 이름 ${im.field}(itemIndex ${im.itemIndex})` };
    const path = im.itemIndex === null ? im.field : `items[${im.itemIndex}].image`;
    if (imageSlots.has(path)) return { ok: false, detail: `이미지 칸 ${path} 중복` };
    imageSlots.set(path, im);
    const value: AplusImageValue = { sectionKey: String(im.slotId), bbox: { x: 0, y: 0, w: im.width, h: im.height }, fit: im.appliedFit, cutoutRequested: im.cutoutRequested };
    if (im.itemIndex === null) (mod as unknown as Record<string, AplusImageValue | null>)[im.field] = value;
    else item(im.itemIndex).image = value;
  }
  const declared = new Set([...textSlots.keys(), ...imageSlots.keys()].flatMap((p) => /^items\[(\d+)\]/.exec(p)?.[1] ?? []).map(Number));
  if (mod.items.some((_, i) => !declared.has(i))) return { ok: false, detail: '항목 번호가 비어 있다(itemIndex 는 0부터 빈칸 없이)' };

  const resolve: AplusImageResolver = (field) => {
    const image = imageSlots.get(field);
    if (!image) return { kind: 'missing' };
    const source: AplusImageSource = { kind: 'resolved', url: image.url, cutout: image.cutoutDone ? 'succeeded' : 'none', appliedFit: image.appliedFit };
    return source;
  };
  return { ok: true, value: { module: mod, resolve, textSlots, imageSlots } };
}
