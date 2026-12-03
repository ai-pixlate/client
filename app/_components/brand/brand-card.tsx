'use client';

import Link from 'next/link';
import { useState } from 'react';

import { UNSELECTED_BORDER_CLASS } from '@/app/_components/library/library-controls';
import { getBrandCardName, getBrandDisplayName, getBrandWordmark, pickBrandLogoUrl, type M0Brand } from '@/lib/brand/m0-view';
import { useBrandLogosQuery } from '@/lib/queries/pixlate';

// ─────────────────────────────────────────────────────────────────
// 브랜드 카드 — Figma 「브랜드」 component(849:7154 default · 1056:9052 checked), M0 1792:20008 · H 1776:4171 공용.
//
//   frame: border #EAEAEA(선택 #FF6A38), radius 8, padding 16, 세로 gap 12, 400×264(폭은 grid 칸을 채운다)
//   이미지 칸(Group 10): #F5F5F5, radius 4, 남은 높이(1920에서 366×199) — Brand Image Slot 이 같은 자리 위에 겹친다
//   하단 행(px 4): 브랜드명(16 Regular −0.48 #171717) ↔ 정보 수정(12 Light −0.48 #171717). 선택 checkbox 는 없다(PM 12-02 — 브랜드 삭제는 이후)
//   로고 없음: 「워드마크」 변형(1839:36610) — #F9F9F9 바탕에 영문명(Inter Medium 42 −0.84 #141414) 가운데
//
// 로고는 GET /brands/{brandId}/logos 의 첫 로고(서버 순서)를 비율 그대로(contain) 보인다. Figma 표본 로고 칸 최대치(269×84)를 상자로 쓴다.
// presigned URL 은 만료되므로 이미지가 깨지면 워드마크로 바꿔 보인다(빈 칸·깨진 아이콘 금지).
//
// H0 카드는 카드 전체가 그 브랜드의 M1(/archive?brandId=)로 가는 링크다(F-ACC-02 브랜드 선택 — 2026-11-30 사용자 확정, href 를 넘길 때만).
//   M1 은 브랜드별 보관함 조회 계약(GET /library 브랜드 조건) 전이라 그 브랜드 맥락·새 작업만 이어받고 목록은 「조회 준비 중」이다.
// M0 카드(PM 12-02): 본문을 누르면 그 브랜드의 M1 — [정보 수정]이 있어 카드 전체를 링크로 감싸지 않고(링크 중첩 금지) 브랜드명 링크를
// 카드 전체로 넓힌다. [정보 수정](그 브랜드 M2 · /brand?brandId=)은 그 위에 따로 놓여 누르거나 Tab 으로 갈 때 카드 이동이 섞이지 않는다.
// M0 이동은 브랜드별 보관함 조회가 배포될 때 켠다(lib/library/brand-archive-release.ts) — 꺼져 있으면 href 를 넘기지 않아 본문은 이동하지 않는다.
// N1 로는 보내지 않는다(작업 생성은 M1 새 작업에서만).
// ─────────────────────────────────────────────────────────────────

export function BrandCard({
  brand,
  showEdit = true,
  href,
}: {
  brand: M0Brand;
  /** H 홈 카드는 [정보 수정]을 숨긴다(Figma hidden) */
  showEdit?: boolean;
  /** 본문 이동 목적지(그 브랜드 M1). [정보 수정]이 없으면 카드 전체 링크(H0), 있으면 브랜드명 링크를 카드 전체로 넓힌다(M0) */
  href?: string;
}) {
  const name = getBrandDisplayName(brand);
  // 카드에 보이는 이름 — M0 는 「한글명 · 영문명」(Figma 2114:49389), H0 는 한글명만(Figma 2121:73964)
  const cardName = showEdit ? getBrandCardName(brand) : name;
  const logosQuery = useBrandLogosQuery(brand.id);
  const logoUrl = pickBrandLogoUrl(logosQuery.data);
  const wrapped = href != null && !showEdit;
  const stretched = href != null && showEdit;

  const card = (
    <article
      data-testid={`brand-card-${brand.id}`}
      className={`relative flex h-[264px] w-full max-w-[400px] min-w-0 shrink-0 flex-col gap-3 rounded-[8px] border bg-white p-4 ${UNSELECTED_BORDER_CLASS}`}
    >
      <div data-testid={`brand-card-slot-${brand.id}`} className="relative min-h-0 w-full flex-1 overflow-hidden rounded-[4px] bg-[#f5f5f5]">
        <BrandImage key={logoUrl ?? 'none'} brandId={brand.id} logoUrl={logoUrl} loading={logosQuery.isPending} wordmark={getBrandWordmark(brand)} name={name} />
      </div>

      <div className="flex w-full min-w-0 items-center justify-between gap-3 px-1 leading-[normal] text-[#171717]">
        <div className="flex min-w-0 items-center gap-2">
          {stretched ? (
            <Link
              href={href}
              title={cardName}
              aria-label={`${name} 보관함으로 이동`}
              data-testid={`brand-card-link-${brand.id}`}
              className="min-w-0 outline-none after:absolute after:inset-0 after:rounded-[8px] focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-[#ff6a38]"
            >
              <p data-testid={`brand-card-name-${brand.id}`} className="min-w-0 truncate text-[16px] tracking-[-0.48px]">
                {cardName}
              </p>
            </Link>
          ) : (
            <p title={cardName} data-testid={`brand-card-name-${brand.id}`} className="min-w-0 truncate text-[16px] tracking-[-0.48px]">
              {cardName}
            </p>
          )}
        </div>
        {showEdit && (
          <Link
            href={`/brand?brandId=${brand.id}`}
            aria-label={`${name} 정보 수정`}
            data-testid={`brand-card-edit-${brand.id}`}
            className="relative z-10 shrink-0 rounded-[4px] text-[12px] font-light tracking-[-0.48px] whitespace-nowrap hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff6a38]"
          >
            정보 수정
          </Link>
        )}
      </div>
    </article>
  );
  if (!wrapped) return card;
  return (
    <Link
      href={href}
      aria-label={`${name} 보관함으로 이동`}
      data-testid={`brand-card-link-${brand.id}`}
      className="block rounded-[8px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff6a38]"
    >
      {card}
    </Link>
  );
}

function BrandImage({
  brandId,
  logoUrl,
  loading,
  wordmark,
  name,
}: {
  brandId: number;
  logoUrl: string | null;
  loading: boolean;
  wordmark: string;
  name: string;
}) {
  const [failed, setFailed] = useState(false);
  // 로고 목록을 받는 동안은 빈 #F5F5F5 칸 — 워드마크를 잠깐 보였다가 로고로 바뀌는 깜빡임을 막는다
  if (loading) return null;
  if (logoUrl && !failed) {
    return (
      <div className="absolute inset-0 flex items-center justify-center">
        {/* presigned URL(만료 5분) — next/image 최적화를 거치면 서버가 원본을 다시 요청하므로 일반 img 로 그린다 */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={logoUrl}
          alt={`${name} 로고`}
          data-testid={`brand-card-logo-${brandId}`}
          onError={() => setFailed(true)}
          className="block max-h-[84px] max-w-[min(269px,73%)] object-contain"
        />
      </div>
    );
  }
  return (
    <div data-testid={`brand-card-wordmark-${brandId}`} className="absolute inset-0 flex items-center justify-center bg-[#f9f9f9] px-4">
      <p
        aria-hidden="true"
        // Figma 워드마크 글꼴은 Inter 다. 프로젝트에 Inter 를 따로 싣지 않아(시스템에 없으면) 기본 Pretendard 로 보인다
        style={{ fontFamily: 'Inter, Pretendard, sans-serif' }}
        className="truncate text-[42px] leading-[normal] font-medium tracking-[-0.84px] text-[#141414]"
      >
        {wordmark}
      </p>
    </div>
  );
}

/**
 * 새 브랜드 추가 카드 — Figma 2114:49387(H0 「Home / 브랜드 등록 + → M2」와 같은 component 를 grid 칸에 채운다).
 *   white, border #EAEAEA, radius 8, 내용 가운데 · 세로 gap 12
 *   Icon Button Circle/LG 48(Plus 20) / 「새 브랜드 추가」 18 Medium −0.54 / 안내 14 Regular −0.14 #707070. 별도 버튼 없이 카드 전체가 링크다
 *
 * 셀러 1:N(요구사항 v3.6.4 F-ACC-02) — 브랜드가 있어도 M2 신규 등록으로 간다. 서버 POST /brands 는 개수 제한이 없다.
 * from=brands 는 등록 화면 [취소]가 M0 로 돌아오게 한다.
 */
export function BrandAddCard() {
  return (
    <div data-testid="brand-add-card" className="h-[264px] w-full min-w-0">
      <Link
        href="/brand?mode=create&from=brands"
        data-testid="brand-add-card-link"
        className="flex size-full flex-col items-center justify-center gap-3 overflow-hidden rounded-[8px] border border-[#eaeaea] bg-white hover:bg-[#fafafa] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff6a38]"
      >
        <span className="flex size-12 items-center justify-center rounded-full border border-[#eaeaea] bg-white">
          {/* Card/Action/Plus 20 — inset 20%, bleed −6.25% */}
          <span aria-hidden="true" className="relative block size-5 overflow-hidden">
            <span className="absolute inset-[20%]">
              <span className="absolute inset-[-6.25%]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img alt="" src="/home/icons/plus-20.svg" className="block size-full max-w-none" />
              </span>
            </span>
          </span>
        </span>
        <span className="text-[18px] leading-[normal] font-medium tracking-[-0.54px] whitespace-nowrap text-[#171717]">새 브랜드 추가</span>
        <span data-testid="brand-add-card-help" className="px-4 text-center break-keep text-[14px] leading-[normal] tracking-[-0.14px] text-[#707070]">
          브랜드 정보를 등록하고 작업을 시작하세요.
        </span>
      </Link>
    </div>
  );
}
