/**
 * A+ 공통 디자인 JSON 판 목록과 현재 판. 앱 코드가 디자인 JSON 을 읽는 곳은 여기 한 곳이다.
 *
 * - 디자인 JSON 은 FE 저장소(lib/aplus/design/)에서 관리하고 서버는 사본을 두지 않는다(BE 통합 계약 2-1, BE 제안 단계).
 *   FE 화면과 서버 Chromium(내부 렌더 경로)은 FE 번들 안의 같은 파일·렌더러를 쓰고, 서버는 /internal/aplus-design/{designVersion}.json
 *   으로 같은 바이트를 받아 작업에 고정된 designSha256 과 대조한다.
 * - 파일 텍스트·sha256 은 scripts/generate-aplus-design-files.mjs 가 만든 design-files.generated.ts 에서 읽는다(바이트 그대로 · 재직렬화 없음).
 * - 지난 판은 지우지 않는다(과거 작업 판 보존). 다만 렌더러는 현재 판 하나에 묶여 있다 — 다른 판 렌더 요청은 명시적으로 실패시킨다.
 * - 규격(spec.json) 원본은 바꾸지 않는다.
 *
 * React·브라우저 API 없음.
 */

import type { AplusDesign } from './design.ts';
import { APLUS_DESIGN_FILES, type AplusDesignFile } from './design/design-files.generated.ts';

/** 렌더러가 묶인 현재 디자인 판 */
export const APLUS_DESIGN_VERSION = 'aplus-design@2026-11-30.2';

/** 판 이름으로 파일 찾기 — 없는 판을 다른 판으로 대체하지 않는다 */
export function findAplusDesignFile(designVersion: string): AplusDesignFile | null {
  return APLUS_DESIGN_FILES.find((f) => f.designVersion === designVersion) ?? null;
}

const current = findAplusDesignFile(APLUS_DESIGN_VERSION);
if (!current) throw new Error(`현재 디자인 판 파일 없음: ${APLUS_DESIGN_VERSION}`);

export const APLUS_DESIGN_SOURCE = { version: current.designVersion, path: current.path, sha256: current.sha256 } as const;

export const APLUS_DESIGN = JSON.parse(current.text) as AplusDesign;

/**
 * FE 렌더러(lib/aplus/layout.ts 배치 계산 + app/_components/aplus/aplus-module.tsx 그리기) 판. bundleId(FE 빌드 SHA)와 별개다.
 * 이름 형식은 aplus-renderer@fe-<날짜>.<순번>.
 * fe-2026-12-05.1: 4B 전후 라벨 · 5A 항목 지원 확대(BE 요청). 이전 판 fe-2026-11-30.1.
 */
export const APLUS_RENDERER_VERSION = 'aplus-renderer@fe-2026-12-05.1';
