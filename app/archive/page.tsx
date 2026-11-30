import { Suspense } from 'react';

import LibraryView from '../_components/library/library-view';

// M1 보관함 (Figma 719:7428) — /archive. `?brandId=` 가 그 브랜드의 보관함 맥락이다(lib/routes.ts).
// '/library' 는 next.config.ts 의 백엔드 rewrite(GET /library)와 겹치므로 페이지로 쓰지 않는다. '/' 는 공개 랜딩이다.
export default function ArchivePage() {
  return (
    <Suspense>
      <LibraryView />
    </Suspense>
  );
}
