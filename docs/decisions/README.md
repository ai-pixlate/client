# 기술 결정 기록

프로젝트 중 내린 주요 기술 결정을 「문제 → 결정 → 구현 근거 → 검증 결과 → 한계」 순서로 정리합니다. 기준은 v1.2.0(`main` `01f8487`)입니다. 코드 위치는 그 시점 파일 경로입니다.

| 번호 | 주제 |
| --- | --- |
| [0001](0001-preview-coordinates.md) | 다폭 섹션 미리보기의 단일 배율 좌표 |
| [0002](0002-save-concurrency.md) | 편집 저장의 revision 충돌 복구, 재렌더 추적, 멱등성 |
| [0003](0003-browser-typesetting.md) | 브라우저 조판 측정과 번역문 길이 변화 대응 |
| [0004](0004-contract-first-parallel-dev.md) | OpenAPI 생성 타입·MSW·릴리즈 스위치로 FE·BE 병렬 개발 |
