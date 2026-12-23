import React from 'react';
import { Activity, ArrowRight, CalendarDays, Crown, Gamepad2, Medal, ShieldCheck, Swords, Trophy, UsersRound, UserRound, Gavel, Scale, ClipboardList, Sparkles } from 'lucide-react';
import './GameWorkspace.css';

const GAME_SPACES = {
  lol: {
    name: '리그 오브 레전드', english: 'LEAGUE OF LEGENDS', short: 'LOL', tone: 'violet',
    description: '백야의 LoL 내전과 공식 멸망전, 팀 구성 및 경기 기록을 한곳에서 관리합니다.',
    tags: ['5인 팀 플레이', '공식 멸망전', '포지션 기반 매칭'],
    actions: [
      { title: '멸망전 리그', detail: '참가 신청 · 승인 · 팀 선정 · 대진', section: 'destruction', icon: Trophy, primary: true },
      { title: '내전 매칭', detail: '멤버 모집과 파티 구성', section: 'matchmaking', icon: UsersRound },
      { title: '선수 프로필', detail: '티어 · 포지션 · 선수 정보', section: 'profiles', icon: UserRound },
      { title: '경기 기록', detail: '대회 결과와 MVP 기록', section: 'tournament', icon: Medal },
      { title: '팀 밸런스', detail: '참가자 기준 팀 구성', section: 'balance', icon: Scale },
    ],
    highlights: ['솔로랭크 티어 기반 참가자 확인', '팀 점수와 판수 어드밴티지 기준', '스크림 및 본선 일정 관리']
  },
  valorant: {
    name: '발로란트', english: 'VALORANT', short: 'VAL', tone: 'red',
    description: '발로란트 내전과 선수 경매, 멤버 프로필 및 경기 운영을 위한 전용 공간입니다.',
    tags: ['5인 팀 플레이', '내전 모집', '선수 경매'],
    actions: [
      { title: '내전 매칭', detail: '발로란트 내전 모집과 참여', section: 'matchmaking', icon: UsersRound, primary: true },
      { title: '선수 경매', detail: '팀별 선수 영입과 입찰', section: 'auction', icon: Gavel },
      { title: '팀 구성', detail: '팀 밸런스와 참가자 관리', section: 'balance', icon: Scale },
      { title: '선수 프로필', detail: '게임별 프로필 확인', section: 'profiles', icon: UserRound },
      { title: '경기 기록', detail: '대회 및 경기 결과', section: 'tournament', icon: Trophy },
    ],
    highlights: ['게임별 선수 정보 확인', '내전 참가자 및 팀 운영', '경기 결과와 활동 기록']
  },
  overwatch: {
    name: '오버워치 2', english: 'OVERWATCH 2', short: 'OW2', tone: 'gold',
    description: '오버워치 내전 참가자를 모으고 팀을 구성해 백야 멤버들과 함께 플레이합니다.',
    tags: ['팀 내전', '역할군 고려', '실시간 운영'],
    actions: [
      { title: '내전 매칭', detail: '참가 신청과 파티 모집', section: 'matchmaking', icon: UsersRound, primary: true },
      { title: '팀 구성', detail: '팀 배정 및 밸런스', section: 'balance', icon: Scale },
      { title: '선수 경매', detail: '팀별 선수 영입', section: 'auction', icon: Gavel },
      { title: '선수 프로필', detail: '멤버별 게임 정보', section: 'profiles', icon: UserRound },
      { title: '경기 기록', detail: '경기 결과와 MVP', section: 'tournament', icon: Trophy },
    ],
    highlights: ['참가자 모집 및 인원 확인', '팀 단위 내전 운영', '경기 결과 기록']
  },
  steam: {
    name: '스팀 게임', english: 'STEAM COMMUNITY', short: 'STEAM', tone: 'blue',
    description: '다양한 스팀 게임을 함께 즐길 멤버를 모으고 게임 모임을 운영하는 공간입니다.',
    tags: ['게임 모임', '친목 플레이', '자유 참여'],
    actions: [
      { title: '내전 매칭', detail: '함께할 멤버 모집 및 참여', section: 'matchmaking', icon: UsersRound, primary: true },
      { title: '멤버 프로필', detail: '백야 멤버와 게임 정보', section: 'profiles', icon: UserRound },
      { title: '커뮤니티 홈', detail: '백야 활동과 공지 확인', section: 'hub', icon: Activity },
    ],
    highlights: ['게임별 모임을 한곳에서 관리', '함께 플레이할 멤버 찾기', '백야 커뮤니티 활동 연결']
  },
  roblox: {
    name: '로블록스', english: 'ROBLOX', short: 'RBLX', tone: 'white',
    description: '로블록스에서 함께 즐길 게임을 정하고 백야 멤버들과 모임을 만드는 공간입니다.',
    tags: ['캐주얼 게임', '그룹 플레이', '친목 활동'],
    actions: [
      { title: '내전 매칭', detail: '함께 플레이할 멤버 모집', section: 'matchmaking', icon: UsersRound, primary: true },
      { title: '멤버 프로필', detail: '백야 멤버 정보 확인', section: 'profiles', icon: UserRound },
      { title: '커뮤니티 홈', detail: '백야 활동과 공지 확인', section: 'hub', icon: Activity },
    ],
    highlights: ['다양한 게임 모임 지원', '멤버 중심의 파티 구성', '커뮤니티 활동 연결']
  },
  palworld: {
    name: '팰월드', english: 'PALWORLD', short: 'PAL', tone: 'green',
    description: '백야 팰월드 서버와 함께할 멤버, 파티 활동 및 서버 소식을 모아보는 공간입니다.',
    tags: ['전용 서버', '협동 플레이', '파티 모집'],
    actions: [
      { title: '내전 매칭', detail: '함께 플레이할 멤버 모집', section: 'matchmaking', icon: UsersRound, primary: true },
      { title: '멤버 프로필', detail: '백야 멤버 정보 확인', section: 'profiles', icon: UserRound },
      { title: '커뮤니티 홈', detail: '백야 활동과 공지 확인', section: 'hub', icon: Activity },
    ],
    highlights: ['서버 참여 멤버 중심 운영', '협동 파티 모집', '백야 커뮤니티 소식 연결']
  }
};

const GAME_ROOM_NAMES = {
  lol: ['리그 오브 레전드', 'League of Legends', 'LOL'],
  valorant: ['발로란트', 'VALORANT'],
  overwatch: ['오버워치 2', '오버워치', 'Overwatch 2', 'Overwatch'],
  steam: ['스팀', 'Steam'],
  roblox: ['로블록스', 'Roblox'],
  palworld: ['팰월드', 'Palworld']
};

const roomStatusLabel = status => ({ setup: '준비', running: '진행 중', paused: '일시정지', finished: '종료' }[status] || '상태 확인');

export default function GameWorkspace({ gameKey, onNavigate, rooms = [] }) {
  const game = GAME_SPACES[gameKey] || GAME_SPACES.lol;
  const acceptedNames = GAME_ROOM_NAMES[gameKey] || [];
  const gameRooms = rooms.filter(room => acceptedNames.some(name => String(room.game || '').toLowerCase() === name.toLowerCase()));
  return <section className={`game-space game-space-${game.tone}`}>
    <section className="game-space-hero">
      <div className="game-space-orbit" aria-hidden="true"><span>☾</span><i/><b/></div>
      <div className="game-space-copy">
        <span className="game-space-eyebrow"><Sparkles size={13}/> BAEKYA GAME SPACE · {game.english}</span>
        <p className="game-space-index">{game.short} / OFFICIAL SPACE</p>
        <h1>{game.name}</h1>
        <p className="game-space-description">{game.description}</p>
        <div className="game-space-tags">{game.tags.map(tag => <span key={tag}>{tag}</span>)}</div>
      </div>
      <div className="game-space-mark"><Gamepad2 size={27}/><strong>{game.short}</strong><small>BAEKYA</small></div>
    </section>

    <section className="game-space-section">
      <div className="game-space-section-head"><div><span>QUICK ACCESS</span><h2>게임 메뉴</h2></div><p>필요한 기능을 선택해 바로 이동할 수 있습니다.</p></div>
      <div className="game-space-actions">
        {game.actions.map(({title,detail,section,icon:Icon,primary}) => <button type="button" key={title} className={primary?'game-space-action primary':'game-space-action'} onClick={() => onNavigate(section)}>
          <span className="game-space-action-icon"><Icon size={20}/></span><span className="game-space-action-copy"><strong>{title}</strong><small>{detail}</small></span><ArrowRight size={16} className="game-space-arrow"/>
        </button>)}
      </div>
    </section>

    <section className="game-space-section game-space-rooms">
      <div className="game-space-section-head">
        <div><span>LIVE GAME ROOMS</span><h2>현재 {game.name} 방</h2></div>
        <p>이 게임으로 생성된 경매방을 바로 확인하고 입장할 수 있습니다.</p>
      </div>
      {gameRooms.length ? <div className="game-space-room-list">
        {gameRooms.map(room => <article className="game-space-room" key={room.id}>
          <span className="game-space-room-icon"><Gamepad2 size={18}/></span>
          <span className="game-space-room-copy"><strong>{room.name}</strong><small>{room.room_type === 'balance' ? '팀 구성' : '선수 경매'} · {roomStatusLabel(room.status)}</small></span>
          <span className={'game-space-room-status ' + (room.status === 'running' ? 'is-live' : '')}>{roomStatusLabel(room.status)}</span>
          <button type="button" onClick={() => onNavigate(room.room_type === 'balance' ? 'balance' : 'auction', room.id)}>입장 <ArrowRight size={14}/></button>
        </article>)}
      </div> : <div className="game-space-room-empty">
        <Gamepad2 size={20}/><strong>등록된 게임 방이 없습니다.</strong>
        <span>새 방이 만들어지면 이곳에 표시됩니다. 현재 방 목록은 실시간으로 동기화됩니다.</span>
      </div>}
    </section>

    <section className="game-space-bottom">
      <article className="game-space-info">
        <span className="game-space-label"><ShieldCheck size={14}/> BAEKYA SYSTEM</span>
        <h2>이 공간에서 할 수 있는 것</h2>
        <ul>{game.highlights.map(item => <li key={item}>{item}</li>)}</ul>
      </article>
      <article className="game-space-info game-space-community">
        <span className="game-space-label"><UsersRound size={14}/> COMMUNITY</span>
        <h2>백야 멤버와 함께</h2>
        <p>게임 모임에 참여하고, 함께 플레이할 멤버를 찾아보세요. 모든 활동은 백야 커뮤니티 안에서 이어집니다.</p>
        <button type="button" onClick={() => onNavigate('hub')}>통합 허브 보기 <ArrowRight size={15}/></button>
      </article>
    </section>
  </section>;
}
