import React from 'react';
import { Activity, CalendarDays, Crown, Medal, ShieldCheck, Swords, Trophy, Users, ArrowRight, Sparkles } from 'lucide-react';
import './BaekyaIntro.css';

const schedule = [
  ['12.21 — 12.27', '참가 신청', 'Riot ID와 주 포지션을 등록하고 운영진 승인을 받아 주세요.'],
  ['01.23 — 01.31', '팀 선정', '승인된 참가자를 기준으로 팀을 구성합니다.'],
  ['02.01 — 02.12', '스크림', '본선 전 팀별 연습 경기를 진행합니다.'],
  ['02.13', '본선', '대진에 따라 본선 경기를 진행합니다.'],
  ['02.14', '본선 및 결승', '최종 결승과 우승팀을 결정합니다.'],
];

const features = [
  { icon: Users, title: '멤버와 팀', text: '참가자 프로필, 포지션, 팀 구성과 승인 상태를 한곳에서 관리합니다.' },
  { icon: Swords, title: '멸망전 리그', text: '팀 선정부터 스크림, 본선 대진과 결승까지 흐름을 연결합니다.' },
  { icon: Trophy, title: '경기 기록', text: '경기 결과와 MVP 기록을 쌓아 백야만의 리그 역사를 만듭니다.' },
  { icon: Activity, title: '랭킹과 통계', text: '참가 현황과 팀별 기록, 개인 활동을 보기 쉽게 정리합니다.' },
];

export default function BaekyaIntro({ onLogin }) {
  return <main className="baekya-intro" id="top">
    <header className="intro-nav">
      <a className="intro-brand" href="/" aria-label="백야 홈"><span className="intro-moon">☾</span><span><b>BAEKYA</b><small>COMMUNITY</small></span></a>
      <nav aria-label="백야 주요 메뉴">
        <a className="intro-home-link" href="#top">홈</a>
        <a href="#about">커뮤니티 소개</a>
        <button type="button" onClick={onLogin}>게임</button>
        <button type="button" onClick={onLogin}>경매</button>
        <button type="button" onClick={onLogin}>팀 편성</button>
        <a href="#schedule">롤 멸망전</a>
        <button type="button" onClick={onLogin}>내전 매칭</button>
        <button type="button" onClick={onLogin}>멤버 프로필</button>
      </nav>
      <button className="intro-login" onClick={onLogin}>Discord 로그인 <ArrowRight size={15}/></button>
    </header>

    <section className="intro-hero">
      <div className="intro-hero-glow"/>
      <div className="intro-hero-copy">
        <span className="intro-eyebrow"><Sparkles size={13}/> BAEKYA COMMUNITY · OFFICIAL LEAGUE</span>
        <h1>모든 경기를<br/><em>백야의 기록으로.</em></h1>
        <p>함께 모여 팀을 만들고, 승부를 겨루고, 그 순간을 기록합니다.<br/>백야의 게임과 대회를 하나의 공간에서 경험하세요.</p>
        <div className="intro-actions">
          <button onClick={onLogin} className="intro-primary">백야 시작하기 <ArrowRight size={16}/></button>
          <a href="#schedule" className="intro-secondary">대회 일정 보기</a>
        </div>
        <div className="intro-trust"><span><ShieldCheck size={14}/> Discord 계정 연동</span><span><Medal size={14}/> 공식 멸망전 운영</span><span><Activity size={14}/> 실시간 데이터</span></div>
      </div>
      <div className="intro-hero-art" aria-hidden="true"><div className="intro-orbit orbit-one"/><div className="intro-orbit orbit-two"/><div className="intro-big-moon">☾</div><div className="intro-hero-mark">白夜</div><div className="intro-art-caption">EVERY GAME<br/>BECOMES HISTORY</div></div>
    </section>

    <section className="intro-about" id="about">
      <div><span className="intro-section-label">ABOUT BAEKYA</span><h2>게임을 넘어,<br/>함께 쌓아가는 커뮤니티</h2></div>
      <p>백야는 다양한 게임을 함께 즐기는 커뮤니티입니다. 내전과 경매, 팀 편성, 공식 대회까지 흩어진 활동을 한곳에 모아 누구나 쉽게 참여하고 기록을 확인할 수 있도록 운영합니다.</p>
    </section>

    <section className="intro-features" id="features">
      <div className="intro-section-head"><div><span className="intro-section-label">COMMUNITY SYSTEM</span><h2>백야의 모든 활동을 한곳에서</h2></div><p>참가부터 경기 결과까지<br/>하나의 흐름으로 연결됩니다.</p></div>
      <div className="intro-feature-grid">{features.map(({icon:Icon,title,text},i)=><article className="intro-feature-card" key={title}><span className="intro-feature-index">0{i+1}</span><Icon size={22}/><h3>{title}</h3><p>{text}</p></article>)}</div>
    </section>

    <section className="intro-schedule" id="schedule">
      <div className="intro-section-head"><div><span className="intro-section-label">OFFICIAL LOL DESTRUCTION</span><h2>백야 공식 멸망전 일정</h2></div><span className="intro-bo3">BEST OF 3 · 3판 2선승</span></div>
      <div className="intro-timeline">{schedule.map(([date,title,text],i)=><article className="intro-timeline-item" key={title}><span className="intro-timeline-number">0{i+1}</span><div><small>{date}</small><h3>{title}</h3><p>{text}</p></div></article>)}</div>
      <div className="intro-prize"><div><span>BAEKYA OFFICIAL LOL DESTRUCTION</span><strong>우승 상금</strong></div><b>₩500,000</b></div>
    </section>

    <section className="intro-join">
      <span className="intro-section-label">JOIN THE COMMUNITY</span><h2>다음 승부의 주인공은<br/><em>당신일 수 있습니다.</em></h2><p>Discord 계정으로 로그인하고 백야의 활동에 참여해 보세요.</p><button onClick={onLogin} className="intro-primary">Discord로 참여하기 <ArrowRight size={16}/></button>
    </section>
    <footer className="intro-footer"><a className="intro-brand" href="/"><span className="intro-moon">☾</span><span><b>BAEKYA</b><small>COMMUNITY</small></span></a><span>함께 모여, 함께 승부하고, 함께 기록하다.</span><small>© BAEKYA COMMUNITY</small></footer>
  </main>;
}
