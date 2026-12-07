import HomeView from './_components/home-view';

// H0 홈 (Figma 1776:4171 로그인 후 · 1779:4227 신규 사용자) — 로그인 후 첫 화면. 세션이 없으면 G1(/login)으로 보낸다.
// 공개 랜딩은 '/' 다(app/page.tsx). 사용자 상태별 뷰는 한 컴포넌트(HomeView)가 고른다.
export default function HomePage() {
  return <HomeView route="home" />;
}
