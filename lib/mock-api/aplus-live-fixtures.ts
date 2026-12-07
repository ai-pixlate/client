/**
 * A+ 실사용 연결 Mock(lib/aplus/live-release.ts 의 Mock 스위치가 켜졌을 때만 lib/msw/aplus-live-handlers.ts 가 쓴다).
 * 실제 서버 응답 · 서버 ID · AI 결과 판이 아니다. 모양은 BE openapi(7b009f2) AplusResult · AplusModule · AplusTextSlot 그대로이고,
 * 이미지는 A11 모양({imageSlotId, fieldPath, url, width, height, aiFit, cutout})으로 2A · 3A 에만 싣는다(7A 는 필수 이미지 없음 — 빈 칸 알림 확인용).
 * 모듈 render · 슬롯 check · signals 는 지금 서버처럼 null · 빈 배열로 둔다(render 는 Mock 스위치가 있을 때만 핸들러가 채운다).
 * 문구는 FE API Mock(api-mock-1 · GS-02 에서 빌린 문구)에서 가져왔다. sourceBlockIds 는 N5 Mock /blocks(9101 · 9102)와 잇는다.
 */

import { APLUS_DESIGN_SOURCE, APLUS_RENDERER_VERSION } from '../aplus/design-source.ts';
import { APLUS_SPEC_SOURCE } from '../aplus/spec-source.ts';

/** Mock 채널 목록의 A+ 행 id — 실제 id 는 환경마다 다르다(FE 는 code 로 찾는다) */
export const MOCK_APLUS_CHANNEL_SPEC_ID = 9;

/** 작업 응답 aplus(고정 판 5개) — 이 FE 번들의 판과 같다 */
export const MOCK_APLUS_JOB_PINS = {
  specVersion: APLUS_SPEC_SOURCE.version,
  specSha256: APLUS_SPEC_SOURCE.sha256,
  designVersion: APLUS_DESIGN_SOURCE.version,
  designSha256: APLUS_DESIGN_SOURCE.sha256,
  rendererVersion: APLUS_RENDERER_VERSION,
};

const slot = (
  textSlotId: number,
  field: string,
  itemIndex: number | null,
  order: number,
  text: string,
  sourceBlockIds: number[] = [],
  layoutAdjust: { box: { x: number; y: number; w: number; h: number } | null; fontScale: number | null } | null = null,
) => ({
  textSlotId,
  field,
  itemIndex,
  fieldPath: itemIndex === null ? field : `items[${itemIndex}].${field}`,
  order,
  text,
  textOrigin: 'composed',
  sourceBlockIds,
  revision: 1,
  edited: false,
  layoutAdjust: layoutAdjust as { box: { x: number; y: number; w: number; h: number } | null; fontScale: number | null } | null,
  check: null,
  signals: [],
});

const mockSvg = (w: number, h: number, label: string, fill: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${fill}"/><text x="50%" y="50%" font-family="sans-serif" font-size="${Math.round(h / 10)}" fill="#555" text-anchor="middle" dominant-baseline="middle">${label}</text></svg>`)}`;

/** A11 이미지 — width · height 는 파일 자체의 픽셀 크기 */
const image = (imageSlotId: number, fieldPath: string, w: number, h: number, aiFit: 'contain' | 'cover', cutout: 'none' | 'done' | 'failed', fill = '#e8e1d8') => ({
  imageSlotId,
  fieldPath,
  url: mockSvg(w, h, `MOCK ${fieldPath}`, fill),
  width: w,
  height: h,
  aiFit,
  cutout,
});

/** 5A 모듈(Mock 스위치 pixlate:test:aplus-5a = on 일 때만 생략 자리 5 대신) — 색만 · 이미지만 · 둘 다 있는 항목 */
export function createMockAplus5AModule() {
  return {
    moduleId: 7104,
    position: 5,
    displayOrder: 3,
    state: 'ok',
    bucket: 'include',
    revision: 0,
    template: '5A',
    layout: 'default',
    mode: null,
    mirror: false,
    texts: [slot(7231, 'headline', null, 1, 'Available Shades'), slot(7232, 'title', 0, 2, 'Rose'), slot(7233, 'title', 1, 3, 'Ivory'), slot(7234, 'title', 2, 4, 'Mocha')],
    images: [image(7331, 'items[1].image', 64, 64, 'cover', 'none', '#f3e5d0'), image(7332, 'items[2].image', 64, 64, 'cover', 'none', '#6b4a3a')],
    items: [
      { itemIndex: 0, color: '#C9637A' },
      { itemIndex: 1, color: null },
      { itemIndex: 2, color: '#6B4A3A' },
    ],
    render: null,
  };
}

/**
 * 1A 필수 칸 행 누락 모듈(Mock 스위치 pixlate:test:aplus-missing-slot = on 일 때만 맨 앞에) — dev 작업 101 에서 본 모양을 흉내 낸다:
 * state=error · bucket=include · 규격 필수 headline 의 textSlot 행 자체가 없다(빈 문구가 아니라 행이 없음). 실제 서버 응답이 아니다.
 */
export function createMockAplus1AMissingSlotModule() {
  return {
    moduleId: 7105,
    position: 1,
    displayOrder: 1,
    state: 'error',
    bucket: 'include',
    revision: 0,
    template: '1A',
    layout: 'default',
    mode: null,
    mirror: false,
    texts: [slot(7241, 'label', null, 1, 'PIXLATE LAB'), slot(7242, 'body', null, 2, 'Lightweight daily sunscreen that absorbs quickly without white cast.')],
    images: [],
    render: null,
  };
}

/** 새 결과 판(깊은 복사) — 모듈 3개(정상 2 · 필수 칸이 빈 error 1) · 만들지 않은 자리 1 */
export function createMockAplusResult() {
  return {
    resultId: 7001,
    omittedPositions: [{ position: 5, reason: 'no_material' }],
    modules: [
      {
        moduleId: 7101,
        position: 2,
        displayOrder: 1,
        state: 'ok',
        bucket: 'include',
        revision: 0,
        template: '2A',
        layout: 'default',
        mode: null,
        mirror: false,
        texts: [
          slot(7201, 'headline', null, 1, 'Deeply and thoroughly absorbed, delivering results beyond specialized skin treatments', [9101]),
          slot(7202, 'title', 0, 2, '+ Pores'),
          slot(7203, 'title', 1, 3, '+ Deep Elasticity'),
          slot(7204, 'title', 2, 4, '+ Stratum Corneum Pigmentation'),
          // 저장된 셀러 배치(글자 배율만) — 다시 열었을 때 복원되는지 본다
          slot(7205, 'title', 3, 5, '+ Wrinkles & Lifting', [], { box: null, fontScale: 0.9 }),
        ],
        images: [image(7301, 'image', 1200, 800, 'cover', 'none')],
        render: null,
      },
      {
        moduleId: 7102,
        position: 3,
        displayOrder: 2,
        state: 'ok',
        bucket: 'include',
        revision: 0,
        template: '3A',
        layout: 'default',
        mode: null,
        mirror: false,
        texts: [
          slot(7211, 'label', null, 1, 'KEY INGREDIENT'),
          slot(7212, 'headline', null, 2, 'Pinhole (Hollow Core) Spicule', [9102]),
          slot(7213, 'body', null, 3, 'Designed with a hollow center, the pinhole spicules evenly deliver active ingredients deeper into the skin along their inner channels.', [9102]),
        ],
        images: [image(7311, 'image', 900, 900, 'cover', 'done', '#dfe8e4')],
        render: null,
      },
      {
        // 필수 칸(headline)이 빈 모듈 — 서버는 자동으로 빼지 않고 state=error 로 보인다(PM 11-27 4-1)
        moduleId: 7103,
        position: 7,
        displayOrder: 3,
        state: 'error',
        bucket: 'include',
        revision: 0,
        template: '7A',
        layout: 'default',
        mode: null,
        mirror: false,
        texts: [slot(7221, 'label', null, 1, 'OUR STORY'), slot(7222, 'headline', null, 2, '')],
        images: [],
        render: null,
      },
    ],
  };
}
