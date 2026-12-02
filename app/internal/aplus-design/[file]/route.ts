import { findAplusDesignFile } from '@/lib/aplus/design-source';
import { isInternalRenderRequestAllowed } from '@/proxy';

/**
 * GET /internal/aplus-design/{designVersion}.json — 디자인 JSON 원본 바이트(개발 구현 · BE 확인 전, 경로 이름은 가칭).
 *
 * - BE 가 appliedFit·다운로드 패딩 계산에 쓰고, 작업에 고정된 designSha256 과 대조한다(BE 통합 계약 2-1 제안).
 * - 번들에 든 판만 돌려준다. 없는 판은 다른 판으로 대체하지 않고 404.
 * - 본문은 design-files.generated.ts 의 원래 텍스트 그대로다(JSON 재직렬화 없음 → sha256 이 파일과 같다).
 * - 접근 판정은 내부 렌더 경로와 같다(proxy matcher 가 먼저 막고 여기서 한 번 더). 실패는 경로 존재를 드러내지 않게 404.
 */
const NOT_FOUND = () => new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  if (!isInternalRenderRequestAllowed(request.headers)) return NOT_FOUND();
  const { file } = await params;
  let name: string;
  try {
    name = decodeURIComponent(file);
  } catch {
    return NOT_FOUND();
  }
  if (!name.endsWith('.json')) return NOT_FOUND();
  const design = findAplusDesignFile(name.slice(0, -'.json'.length));
  if (!design) return NOT_FOUND();
  return new Response(design.text, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
      'X-Pixlate-Design-Version': design.designVersion,
      'X-Pixlate-Design-Sha256': design.sha256,
    },
  });
}
