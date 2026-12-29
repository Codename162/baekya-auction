import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Bell, CalendarClock, Check, CheckCheck, ChevronRight, CircleAlert, Crown, Database, Gauge, Medal, RefreshCw, ShieldCheck, Swords, Trophy, Users, WandSparkles } from 'lucide-react';
import { buildDestructionStandings, buildPersonalActivity, buildTeamBalance, buildUpcomingSchedule } from './baekyaHubStats.js';
import './BaekyaHub.css';

const dateLabel = value => value ? new Date(value).toLocaleString('ko-KR', { month:'long', day:'numeric', hour:'2-digit', minute:'2-digit' }) : '일정 미정';
const timeAgo = value => {
  if (!value) return '시간 미상';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '시간 미상' : date.toLocaleString('ko-KR');
};
const statusLabel = value => ({ recruiting:'모집 중', closed:'모집 마감', started:'팀 배정 완료', finished:'종료', scheduled:'예정', live:'진행 중', ongoing:'진행 중', cancelled:'취소' }[value] || value || '상태 미정');

export default function BaekyaHub({ supabase, session, profile, rooms = [], isAdmin = false, onNavigate = () => {} }) {
  const [tab, setTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [matchRooms, setMatchRooms] = useState([]);
  const [members, setMembers] = useState([]);
  const [roundResults, setRoundResults] = useState([]);
  const [matchProfiles, setMatchProfiles] = useState([]);
  const [tournamentParticipants, setTournamentParticipants] = useState([]);
  const [tournamentResults, setTournamentResults] = useState([]);
  const [auctionHistory, setAuctionHistory] = useState([]);
  const [destructionEvents, setDestructionEvents] = useState([]);
  const [destructionTeams, setDestructionTeams] = useState([]);
  const [destructionMatches, setDestructionMatches] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [backups, setBackups] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [communityAuditLogs, setCommunityAuditLogs] = useState([]);
  const [waitlist, setWaitlist] = useState([]);
  const [guildSnapshots, setGuildSnapshots] = useState([]);
  const [guildActivity, setGuildActivity] = useState([]);
  const [botErrors, setBotErrors] = useState([]);
  const [pageViews, setPageViews] = useState([]);
  const [dailyCheckins, setDailyCheckins] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [leaderboardPeriod, setLeaderboardPeriod] = useState('weekly');
  const [checkinBusy, setCheckinBusy] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => new Date(new Date().getFullYear(),new Date().getMonth(),1));
  const [selectedCalendarDate, setSelectedCalendarDate] = useState(() => new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Seoul'}));
  const loadSequence = useRef(0);
  const realtimeTimer = useRef(null);
  const userId = session?.user?.id;

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!supabase || !userId) return;
    const requestId = ++loadSequence.current;
    if (silent) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      const roomResponse = await supabase.from('community_match_rooms')
        .select('id,game,title,scheduled_at,team_size,team_count,status,created_at')
        .order('created_at', { ascending:false }).limit(100);
      if (requestId !== loadSequence.current) return;
      if (roomResponse.error) throw roomResponse.error;
      const nextMatchRooms = roomResponse.data || [];
      const roomIds = nextMatchRooms.map(row => row.id);
      const [memberResponse, roundResponse, eventResponse, notificationResponse, playerResponse, participantResponse, mvpResponse, checkinResponse, leaderboardResponse, waitlistResponse] = await Promise.all([
        roomIds.length ? supabase.from('community_match_members')
          .select('id,match_room_id,user_id,member_role,status,team_number,joined_at,primary_position,secondary_position,assigned_position,attendance_status')
          .in('match_room_id', roomIds) : Promise.resolve({ data:[], error:null }),
        roomIds.length ? supabase.from('community_match_round_results')
          .select('id,match_room_id,round_number,round_label,played_at,team_a_number,team_b_number,winner_team_number,mvp_user_id,created_at')
          .in('match_room_id', roomIds).order('played_at', { ascending:false }).limit(500) : Promise.resolve({ data:[], error:null }),
        supabase.from('lol_destruction_events').select('id,title,season_label,status,check_in_opens_at,check_in_closes_at,created_at').order('created_at', { ascending:false }).limit(30),
        supabase.from('lol_destruction_notifications')
          .select('id,event_id,type,title,message,data,read_at,created_at')
          .eq('user_id', userId).order('created_at', { ascending:false }).limit(30),
        supabase.from('players').select('id,room_id,name,discord_user_id').eq('discord_user_id', userId),
        supabase.from('tournament_result_participants')
          .select('id,result_id,room_id,user_id,member_name,team_name,outcome,created_at')
          .eq('user_id', userId).order('created_at', { ascending:false }).limit(100),
        supabase.from('tournament_results')
          .select('id,title,winner,mvp,mvp_user_id,created_at')
          .eq('mvp_user_id', userId).order('created_at', { ascending:false }).limit(50),
        supabase.from('community_daily_checkins').select('checkin_date,streak_count,points_awarded').eq('user_id',userId).order('checkin_date',{ascending:false}).limit(60),
        supabase.rpc('get_baekya_activity_leaderboard',{p_period:leaderboardPeriod}),
        roomIds.length ? supabase.from('community_match_waitlist').select('id,match_room_id,user_id,status,joined_at').in('match_room_id',roomIds).eq('status','waiting').order('joined_at') : Promise.resolve({data:[],error:null})
      ]);
      if (requestId !== loadSequence.current) return;
      const softErrors = [memberResponse, roundResponse, eventResponse, notificationResponse, playerResponse, participantResponse, mvpResponse, checkinResponse, leaderboardResponse, waitlistResponse]
        .filter(result => result?.error);
      if (softErrors.length) throw softErrors[0].error;
      const nextMembers = memberResponse.data || [];
      const userIds = [...new Set(nextMembers.map(row => row.user_id).filter(Boolean))];
      const [ratingResponse, auctionResponse] = await Promise.all([
        userIds.length ? supabase.from('community_match_game_player_profiles')
          .select('user_id,game,inhouse_rating,rank_score,grade')
          .in('user_id', userIds) : Promise.resolve({ data:[], error:null }),
        playerResponse.data?.length ? supabase.from('auction_history')
          .select('id,player_id,player_name,team_name,price,created_at')
          .in('player_id', playerResponse.data.map(row => row.id))
          .order('created_at', { ascending:false }).limit(100) : Promise.resolve({ data:[], error:null })
      ]);
      if (requestId !== loadSequence.current) return;
      if (ratingResponse.error) throw ratingResponse.error;
      if (auctionResponse.error) throw auctionResponse.error;
      const eventIds = (eventResponse.data || []).map(row => row.id);
      const [teamResponse, matchResponse] = await Promise.all([
        eventIds.length ? supabase.from('lol_destruction_teams')
          .select('id,event_id,name,captain_user_id').in('event_id', eventIds) : Promise.resolve({ data:[], error:null }),
        eventIds.length ? supabase.from('lol_destruction_matches')
          .select('id,event_id,round_number,match_number,team_a_id,team_b_id,score_a,score_b,status,winner_team_id,scheduled_at,result_status')
          .in('event_id', eventIds).order('scheduled_at', { ascending:true }).limit(200) : Promise.resolve({ data:[], error:null })
      ]);
      if (requestId !== loadSequence.current) return;
      if (teamResponse.error) throw teamResponse.error;
      if (matchResponse.error) throw matchResponse.error;

      let nextBackups = [];
      let nextAudit = [];
      let nextCommunityAudit = [];
      let nextGuildSnapshots = [];
      let nextGuildActivity = [];
      let nextBotErrors = [];
      let nextPageViews = [];
      if (isAdmin) {
        const auctionRoomIds = rooms.map(row => row.id);
        {
          const [backupResponse, auditResponse, communityAuditResponse, guildResponse, guildActivityResponse, botErrorResponse, pageViewResponse] = await Promise.all([ 
            auctionRoomIds.length ? supabase.from('room_backups').select('id,room_id,label,created_at').in('room_id', auctionRoomIds).order('created_at', { ascending:false }).limit(100) : Promise.resolve({data:[],error:null}),
            auctionRoomIds.length ? supabase.from('room_audit_logs').select('id,room_id,actor_name,entity_type,action,created_at').in('room_id', auctionRoomIds).order('created_at', { ascending:false }).limit(100) : Promise.resolve({data:[],error:null}),
            supabase.from('community_match_audit_logs').select('id,match_room_id,actor_name,entity_type,action,created_at').order('created_at',{ascending:false}).limit(100),
            supabase.from('discord_guild_snapshots').select('guild_id,guild_name,member_count,human_count,bot_count,online_count,synced_at').order('synced_at',{ascending:false}).limit(10),
            supabase.from('discord_guild_daily_activity').select('guild_id,activity_date,joins,leaves').gte('activity_date',new Date(Date.now()-7*86400000).toISOString().slice(0,10)).order('activity_date',{ascending:false}).limit(100),
            supabase.from('bot_error_events').select('id,service,guild_id,error_type,message,created_at').order('created_at',{ascending:false}).limit(10),
            supabase.from('site_page_views').select('id,page_path,viewed_at').gte('viewed_at',new Date(Date.now()-7*86400000).toISOString()).order('viewed_at',{ascending:false}).limit(1000)
          ]);
          if (!backupResponse.error) nextBackups = backupResponse.data || [];
          if (!auditResponse.error) nextAudit = auditResponse.data || [];
          if (!communityAuditResponse.error) nextCommunityAudit = communityAuditResponse.data || [];
          if (!guildResponse.error) nextGuildSnapshots = guildResponse.data || [];
          if (!guildActivityResponse.error) nextGuildActivity = guildActivityResponse.data || [];
          if (!botErrorResponse.error) nextBotErrors = botErrorResponse.data || [];
          if (!pageViewResponse.error) nextPageViews = pageViewResponse.data || [];
        }
      }

      if (requestId !== loadSequence.current) return;
      setMatchRooms(nextMatchRooms);
      setMembers(nextMembers);
      setRoundResults(roundResponse.data || []);
      setMatchProfiles(ratingResponse.data || []);
      setTournamentParticipants(participantResponse.data || []);
      setTournamentResults(mvpResponse.data || []);
      setAuctionHistory(auctionResponse.data || []);
      setDestructionEvents(eventResponse.data || []);
      setDestructionTeams(teamResponse.data || []);
      setDestructionMatches(matchResponse.data || []);
      setNotifications(notificationResponse.data || []);
      setBackups(nextBackups);
      setAuditLogs(nextAudit);
      setCommunityAuditLogs(nextCommunityAudit);
      setWaitlist(waitlistResponse.data || []);
      setGuildSnapshots(nextGuildSnapshots);
      setGuildActivity(nextGuildActivity);
      setBotErrors(nextBotErrors);
      setPageViews(nextPageViews);
      setDailyCheckins(checkinResponse.data || []);
      setLeaderboard(leaderboardResponse.data || []);
    } catch (e) {
      if (requestId === loadSequence.current) setError(e?.message || '통합 데이터를 불러오지 못했습니다.');
    } finally {
      if (requestId === loadSequence.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [supabase, userId, isAdmin, rooms, leaderboardPeriod]);

  useEffect(() => {
    load();
    if (!supabase || !userId) return undefined;
    const schedule = () => {
      if (realtimeTimer.current) return;
      realtimeTimer.current = window.setTimeout(() => {
        realtimeTimer.current = null;
        load({ silent:true });
      }, 120);
    };
    const channel = supabase.channel('baekya-hub-' + userId)
      .on('postgres_changes', { event:'*', schema:'public', table:'community_match_rooms' }, schedule)
      .on('postgres_changes', { event:'*', schema:'public', table:'community_match_members' }, schedule)
      .on('postgres_changes', { event:'*', schema:'public', table:'community_match_round_results' }, schedule)
      .on('postgres_changes', { event:'*', schema:'public', table:'community_daily_checkins' }, schedule)
      .on('postgres_changes', { event:'*', schema:'public', table:'discord_guild_snapshots' }, schedule)
      .on('postgres_changes', { event:'*', schema:'public', table:'bot_error_events' }, schedule)
      .on('postgres_changes', { event:'*', schema:'public', table:'site_page_views' }, schedule)
      .on('postgres_changes', { event:'*', schema:'public', table:'community_match_audit_logs' }, schedule)
      .on('postgres_changes', { event:'*', schema:'public', table:'lol_destruction_notifications', filter:'user_id=eq.' + userId }, schedule)
      .on('postgres_changes', { event:'*', schema:'public', table:'lol_destruction_matches' }, schedule)
      .subscribe();
    return () => {
      if (realtimeTimer.current) window.clearTimeout(realtimeTimer.current);
      realtimeTimer.current = null;
      supabase.removeChannel(channel);
    };
  }, [supabase, userId, load]);

  const activity = useMemo(() => buildPersonalActivity({
    userId, members, roundResults, tournamentParticipants, tournamentResults, auctionHistory
  }), [userId, members, roundResults, tournamentParticipants, tournamentResults, auctionHistory]);
  const standings = useMemo(() => buildDestructionStandings(destructionEvents, destructionTeams, destructionMatches), [destructionEvents, destructionTeams, destructionMatches]);
  const balances = useMemo(() => buildTeamBalance(matchRooms, members, matchProfiles), [matchRooms, members, matchProfiles]);
  const schedule = useMemo(() => buildUpcomingSchedule({ matchRooms, destructionEvents, destructionMatches }), [matchRooms, destructionEvents, destructionMatches]);
  const scheduleByDate = useMemo(() => schedule.reduce((map,item) => {
    const key = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul'}).format(new Date(item.scheduled_at));
    (map[key] ||= []).push(item);
    return map;
  },{}),[schedule]);
  const calendarCells = useMemo(() => {
    const year=calendarMonth.getFullYear(),month=calendarMonth.getMonth();
    const offset=new Date(year,month,1).getDay();
    const total=new Date(year,month+1,0).getDate();
    const count=Math.ceil((offset+total)/7)*7;
    return Array.from({length:count},(_,index)=>{
      const date=new Date(year,month,index-offset+1);
      const key=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
      return {key,day:date.getDate(),inMonth:date.getMonth()===month,events:scheduleByDate[key]||[]};
    });
  },[calendarMonth,scheduleByDate]);
  const selectedDayEvents = scheduleByDate[selectedCalendarDate] || [];
  const unread = notifications.filter(item => !item.read_at).length;
  const todayKey = new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Seoul'});
  const yesterdayDate = new Date(`${todayKey}T00:00:00+09:00`);
  yesterdayDate.setUTCDate(yesterdayDate.getUTCDate()-1);
  const yesterdayKey = yesterdayDate.toLocaleDateString('en-CA',{timeZone:'Asia/Seoul'});
  const checkedInToday = dailyCheckins.some(item => item.checkin_date === todayKey);
  const currentStreak = dailyCheckins[0]?.checkin_date===todayKey || dailyCheckins[0]?.checkin_date===yesterdayKey ? dailyCheckins[0]?.streak_count || 0 : 0;
  async function claimDailyCheckin() {
    if (checkinBusy || checkedInToday) return;
    setCheckinBusy(true);
    const { error: claimError } = await supabase.rpc('claim_community_daily_checkin');
    if (claimError) setError(claimError.message || '출석 처리에 실패했습니다.');
    else await load({silent:true});
    setCheckinBusy(false);
  }
  const completedMatches = destructionMatches.filter(item => item.status === 'finished' || item.result_status === 'confirmed').length;
  const pendingResults = destructionMatches.filter(item => item.result_status === 'pending' || item.result_status === 'disputed').length;

  async function markRead(id) {
    const now = new Date().toISOString();
    const { error: updateError } = await supabase.from('lol_destruction_notifications')
      .update({ read_at: now }).eq('id', id).eq('user_id', userId).is('read_at', null);
    if (!updateError) setNotifications(current => current.map(item => item.id === id ? { ...item, read_at: now } : item));
  }

  async function markAllRead() {
    if (!unread) return;
    const now = new Date().toISOString();
    const { error: updateError } = await supabase.from('lol_destruction_notifications')
      .update({ read_at: now }).eq('user_id', userId).is('read_at', null);
    if (!updateError) setNotifications(current => current.map(item => ({ ...item, read_at: item.read_at || now })));
  }

  const tabs = [
    { id:'overview', label:'통합 현황', icon:<Activity size={16}/> },
    { id:'activity', label:'활동 기록', icon:<Trophy size={16}/> },
    { id:'leaderboard', label:'활동 랭킹', icon:<Medal size={16}/> },
    { id:'attendance', label:'출석', icon:<Check size={16}/> },
    { id:'calendar', label:'일정 달력', icon:<CalendarClock size={16}/> },
    { id:'notifications', label:'알림 센터', icon:<Bell size={16}/>, count:unread },
    { id:'league', label:'멸망전 리그', icon:<Medal size={16}/> },
    { id:'balance', label:'AI 밸런스', icon:<WandSparkles size={16}/> },
    { id:'operations', label:'자동 운영', icon:<CalendarClock size={16}/> },
    ...(isAdmin ? [{ id:'admin', label:'운영 대시보드', icon:<Gauge size={16}/> }, { id:'safety', label:'데이터 안전', icon:<ShieldCheck size={16}/> }] : [])
  ];

  const openTab = id => setTab(id);
  const go = (section, targetRoomId) => onNavigate(section, targetRoomId);

  if (loading) return <section className="baekya-hub"><div className="panel"><p className="eyebrow">BAEKYA COMMUNITY HUB</p><h3>백야 통합 데이터를 모으는 중입니다…</h3></div></section>;

  return <section className="baekya-hub">
    <div className="hub-hero panel">
      <div><p className="eyebrow">BAEKYA · CONNECTED COMMUNITY</p><h3>백야 통합 허브</h3><p className="muted">활동 기록부터 경기 일정, 팀 밸런스와 운영 안전까지 한곳에서 확인합니다.</p></div>
      <div className="hub-hero-actions"><span className="pill">{profile?.discord_username || '백야 멤버'}</span><button type="button" className="btn ghost" onClick={() => load({ silent:true })} disabled={refreshing}><RefreshCw size={15}/>{refreshing ? '갱신 중…' : '새로고침'}</button></div>
    </div>
    {error && <div className="alert">{error}<button className="btn ghost" type="button" onClick={() => load()}>다시 시도</button></div>}
    <div className="hub-tabs" role="tablist" aria-label="백야 통합 기능">{tabs.map(item => <button type="button" role="tab" aria-selected={tab===item.id} key={item.id} className={tab===item.id?'hub-tab active':'hub-tab'} onClick={() => openTab(item.id)}>{item.icon}<span>{item.label}</span>{item.count>0 && <b>{item.count}</b>}</button>)}</div>

    {tab === 'overview' && <>
      <div className="hub-metrics">
        <div className="stat"><div className="stat-icon"><Trophy/></div><small>누적 경기</small><strong>{activity.games}판</strong><span>내전 · 대회 기록</span></div>
        <div className="stat"><div className="stat-icon"><Crown/></div><small>승리 / 패배</small><strong>{activity.wins}승 {activity.losses}패</strong><span>승률 {activity.winRate}%</span></div>
        <div className="stat"><div className="stat-icon"><Medal/></div><small>MVP</small><strong>{activity.mvpCount}회</strong><span>대회 기록 기준</span></div>
        <div className="stat"><div className="stat-icon"><Bell/></div><small>읽지 않은 알림</small><strong>{unread}개</strong><span>롤 멸망전 안내</span></div>
      </div>
      <div className="panel hub-checkin-card"><div><span className="community-intro-eyebrow">DAILY CHECK-IN</span><h3>오늘도 백야에 출석했어요?</h3><p>매일 출석하면 100P와 연속 출석 기록이 쌓입니다. 현재 연속 출석 {currentStreak}일</p></div><button type="button" className="btn primary" disabled={checkinBusy || checkedInToday} onClick={claimDailyCheckin}>{checkinBusy?'처리 중…':checkedInToday?'오늘 출석 완료':'+100P 출석하기'}</button></div>
      <div className="hub-grid">
        <article className="panel hub-card"><div className="panelhead"><div><h3><Activity size={17}/> 최근 활동</h3><p className="tiny">내 계정에 연결된 경기·MVP·낙찰 기록</p></div><button className="btn ghost" type="button" onClick={() => setTab('activity')}>전체 보기</button></div>
          {activity.activity.slice(0,5).map(item => <div className="hub-list-row" key={item.id}><span className={'hub-event-dot ' + item.type}/><div className="grow"><strong>{item.title}</strong><small>{item.detail || '상세 정보 없음'}</small></div><time>{timeAgo(item.created_at)}</time></div>)}
          {!activity.activity.length && <div className="empty">아직 누적된 활동 기록이 없습니다. 첫 내전에 참여해 보세요.</div>}
        </article>
        <article className="panel hub-card"><div className="panelhead"><div><h3><CalendarClock size={17}/> 다가오는 일정</h3><p className="tiny">내전과 멸망전 체크인·경기 일정</p></div><button className="btn ghost" type="button" onClick={() => setTab('operations')}>일정 보기</button></div>
          {schedule.slice(0,5).map(item => <div className="hub-list-row" key={item.id}><span className="hub-event-dot schedule"/><div className="grow"><strong>{item.title}</strong><small>{item.type} · {item.game || '게임 미정'}</small></div><time>{dateLabel(item.scheduled_at)}</time></div>)}
          {!schedule.length && <div className="empty">예정된 일정이 없습니다.</div>}
        </article>
      </div>
      <div className="hub-shortcuts">
        <button type="button" className="panel hub-shortcut" onClick={() => go('matchmaking')}><Users/><strong>내전 모집</strong><span>파티 생성과 참가 신청</span><ChevronRight/></button>
        <button type="button" className="panel hub-shortcut" onClick={() => go('destruction')}><Swords/><strong>롤 멸망전</strong><span>참가·대진·결과 확인</span><ChevronRight/></button>
        <button type="button" className="panel hub-shortcut" onClick={() => go('balance')}><WandSparkles/><strong>팀 자동 배정</strong><span>실력·포지션 밸런스</span><ChevronRight/></button>
        <button type="button" className="panel hub-shortcut" onClick={() => go('profiles')}><Users/><strong>내 프로필</strong><span>게임별 전적과 정보</span><ChevronRight/></button>
      </div>
    </>}

    {tab === 'leaderboard' && <div className="panel hub-card"><div className="panelhead"><div><h3><Medal size={18}/> 백야 활동 랭킹</h3><p className="tiny">출석 포인트와 내전 참여·승리 기록을 합산한 기간별 활동 점수입니다.</p></div><div className="hub-leaderboard-period"><button type="button" className={leaderboardPeriod==='weekly'?'active':''} onClick={()=>setLeaderboardPeriod('weekly')}>주간</button><button type="button" className={leaderboardPeriod==='monthly'?'active':''} onClick={()=>setLeaderboardPeriod('monthly')}>월간</button></div></div>{leaderboard.map((item,index)=><div className="hub-leaderboard-row" key={item.user_id}><b>{index+1}</b><div className="grow"><strong>{item.discord_username || '백야 멤버'}</strong><small>{item.checkins}회 출석 · {item.match_wins}승 {item.match_games-item.match_wins}패 · 연속 {item.streak}일</small></div><strong>{item.activity_score.toLocaleString('ko-KR')}점</strong></div>)}{!leaderboard.length && <div className="empty">아직 집계된 활동이 없습니다. 출석하거나 내전에 참여해 보세요.</div>}</div>}

    {tab === 'calendar' && <div className="panel hub-card"><div className="panelhead"><div><h3><CalendarClock size={18}/> 백야 일정 달력</h3><p className="tiny">내전 및 멸망전의 예정된 일정을 한국 시간 기준으로 모아 보여줍니다.</p></div><div className="hub-calendar-nav"><button type="button" onClick={()=>setCalendarMonth(current=>new Date(current.getFullYear(),current.getMonth()-1,1))}>이전 달</button><strong>{calendarMonth.toLocaleDateString('ko-KR',{year:'numeric',month:'long'})}</strong><button type="button" onClick={()=>setCalendarMonth(current=>new Date(current.getFullYear(),current.getMonth()+1,1))}>다음 달</button></div></div><div className="hub-calendar-grid">{['일','월','화','수','목','금','토'].map(day=><div className="hub-calendar-weekday" key={day}>{day}</div>)}{calendarCells.map(cell=><button type="button" key={cell.key} className={'hub-calendar-day'+(!cell.inMonth?' outside':'')+(selectedCalendarDate===cell.key?' selected':'')} onClick={()=>setSelectedCalendarDate(cell.key)}><span>{cell.day}</span>{cell.events.length>0 && <i>{cell.events.length}</i>}</button>)}</div><div className="hub-calendar-selected"><div className="panelhead"><div><h3>{new Date(selectedCalendarDate+'T00:00:00+09:00').toLocaleDateString('ko-KR',{month:'long',day:'numeric',weekday:'long',timeZone:'Asia/Seoul'})}</h3><p className="tiny">선택한 날짜의 일정</p></div><span className="pill">{selectedDayEvents.length}건</span></div>{selectedDayEvents.map(item=><div className="hub-list-row" key={item.id}><span className="hub-event-dot schedule"/><div className="grow"><strong>{item.title}</strong><small>{item.type} · {item.game||'게임 미정'}</small></div><time>{new Date(item.scheduled_at).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'})}</time></div>)}{!selectedDayEvents.length && <div className="empty">이 날짜에는 예정된 일정이 없습니다.</div>}</div></div>}

    {tab === 'attendance' && <div className="panel hub-card"><div className="panelhead"><div><h3>출석 기록</h3><p className="tiny">하루 한 번 출석할 수 있으며 출석 시 100P가 적립됩니다.</p></div><span className="pill">연속 {currentStreak}일</span></div><div className="hub-checkin-summary"><strong>{dailyCheckins.length}일</strong><span>최근 60일 출석</span><span>총 {dailyCheckins.reduce((sum,item)=>sum+Number(item.points_awarded||0),0).toLocaleString('ko-KR')}P 적립</span></div><div className="hub-checkin-history">{dailyCheckins.map(item=><div className="hub-list-row" key={item.checkin_date}><span className="hub-event-dot schedule"/><div className="grow"><strong>{new Date(item.checkin_date+'T00:00:00').toLocaleDateString('ko-KR')}</strong><small>연속 {item.streak_count}일 · +{item.points_awarded}P</small></div></div>)}{!dailyCheckins.length && <div className="empty">아직 출석 기록이 없습니다.</div>}</div></div>}

    {tab === 'activity' && <div className="panel hub-card"><div className="panelhead"><div><h3>나의 활동 기록</h3><p className="tiny">기존 내전·대회·MVP·경매 기록을 통합해 표시합니다.</p></div><span className="pill">{activity.activity.length}건 표시</span></div>
      <div className="hub-metrics compact"><div className="stat"><small>경기</small><strong>{activity.games}판</strong></div><div className="stat"><small>승률</small><strong>{activity.winRate}%</strong></div><div className="stat"><small>MVP</small><strong>{activity.mvpCount}회</strong></div><div className="stat"><small>낙찰</small><strong>{activity.auctionCount}회</strong></div></div>
      {activity.activity.map(item => <div className="hub-list-row" key={item.id}><span className={'hub-event-dot ' + item.type}/><div className="grow"><strong>{item.title}</strong><small>{item.detail || '상세 정보 없음'}</small></div><time>{timeAgo(item.created_at)}</time></div>)}
      {!activity.activity.length && <div className="empty">아직 기록이 없습니다.</div>}
    </div>}

    {tab === 'notifications' && <div className="panel hub-card"><div className="panelhead"><div><h3><Bell size={18}/> 알림 센터</h3><p className="tiny">현재 저장된 멸망전 참가·파티·출석·경기 알림을 모았습니다.</p></div>{unread>0 && <button className="btn ghost" type="button" onClick={markAllRead}><CheckCheck size={15}/> 모두 읽음</button>}</div>
      {notifications.map(item => <article className={'hub-notification ' + (item.read_at?'read':'unread')} key={item.id}><span className="hub-event-dot notification"/><div className="grow"><strong>{item.title}</strong><p>{item.message}</p><small>{timeAgo(item.created_at)}</small></div>{!item.read_at && <button className="btn ghost" type="button" onClick={() => markRead(item.id)}><Check size={14}/> 읽음</button>}</article>)}
      {!notifications.length && <div className="empty">도착한 알림이 없습니다. 새로운 참가·경기 알림은 여기에 표시됩니다.</div>}
    </div>}

    {tab === 'league' && <div className="panel hub-card"><div className="panelhead"><div><h3><Medal size={18}/> 롤 멸망전 리그</h3><p className="tiny">이벤트별 확정 경기 결과를 승점으로 집계합니다. 승리 3점 기준입니다.</p></div><button className="btn ghost" type="button" onClick={() => go('destruction')}>대진·결과 관리</button></div>
      {standings.map(event => <section className="hub-league-event" key={event.id}><div className="hub-league-heading"><div><strong>{event.title}</strong><small>{event.season_label} · {statusLabel(event.status)}</small></div><span className="pill">{event.standings.length}팀</span></div>
        {event.standings.length ? <div className="hub-table-wrap"><table className="hub-table"><thead><tr><th>순위</th><th>팀</th><th>경기</th><th>승</th><th>패</th><th>승점</th></tr></thead><tbody>{event.standings.map((team,index)=><tr key={team.teamId}><td>{index+1}</td><td>{team.name}</td><td>{team.played}</td><td>{team.wins}</td><td>{team.losses}</td><td><strong>{team.points}</strong></td></tr>)}</tbody></table></div> : <div className="empty">아직 확정된 경기 결과가 없어 순위가 집계되지 않았습니다.</div>}
      </section>)}
      {!standings.length && <div className="empty">생성된 멸망전 시즌이 없습니다.</div>}
    </div>}

    {tab === 'balance' && <div className="panel hub-card"><div className="panelhead"><div><h3><WandSparkles size={18}/> AI 팀 밸런스 분석</h3><p className="tiny">내전 팀 배정 결과를 게임별 내전 평점 평균으로 비교합니다.</p></div><button className="btn primary" type="button" onClick={() => go('matchmaking')}>AI 팀 배정 열기</button></div>
      {balances.map(item => <article className="hub-balance-room" key={item.id}><div className="hub-league-heading"><div><strong>{item.title}</strong><small>{item.game} · {statusLabel(item.status)} · {item.memberCount}명</small></div><span className={'hub-gap ' + (item.ratingGap<=10?'balanced':item.ratingGap<=25?'medium':'wide')}>평균 차이 {item.ratingGap}</span></div>
        <div className="hub-balance-teams">{item.teams.map(team=><div className="hub-balance-team" key={team.teamNumber}><strong>{team.teamNumber}팀</strong><span>{team.members}명</span><b>{team.averageRating}</b></div>)}</div>
      </article>)}
      {!balances.length && <div className="empty">아직 AI 팀 배정 결과가 없습니다. 내전 모집에서 팀 배정을 완료하면 분석 결과가 표시됩니다.</div>}
      <p className="tiny">표시된 평균은 등록된 내전 평점 기준의 사후 분석이며, 팀 배정 알고리즘의 공정성을 보증하는 점수는 아닙니다.</p>
    </div>}

    {tab === 'operations' && <div className="panel hub-card"><div className="panelhead"><div><h3><CalendarClock size={18}/> 자동 운영 일정</h3><p className="tiny">등록된 일정과 기존 서버 자동화 대상 상태를 통합 표시합니다.</p></div><button className="btn ghost" type="button" onClick={() => go('ops')}>운영 점검</button></div>
      <div className="hub-automation-summary"><div><strong>{schedule.length}</strong><span>예정 일정</span></div><div><strong>{matchRooms.filter(item => item.status==='recruiting').length}</strong><span>모집 중 내전</span></div><div><strong>{pendingResults}</strong><span>결과 확인 필요</span></div><div><strong>{completedMatches}</strong><span>확정 경기</span></div></div>
      {schedule.map(item => <div className="hub-list-row" key={item.id}><span className="hub-event-dot schedule"/><div className="grow"><strong>{item.title}</strong><small>{item.type} · {item.game || '게임 미정'} · {statusLabel(item.status)}</small></div><time>{dateLabel(item.scheduled_at)}</time></div>)}
      {!schedule.length && <div className="empty">예정된 일정이 없습니다.</div>}
      <div className="hub-automation-notes"><p><Check size={14}/> 경매 입찰 타이머와 자동 낙찰은 서버 기준으로 처리됩니다.</p><p><Check size={14}/> 멸망전 체크인·경기 알림은 기존 자동화 기능을 사용합니다.</p><p><Check size={14}/> 내전 팀 배정과 경기 결과 입력은 기존 내전 매칭 화면에서 진행합니다.</p></div>
    </div>}

    {tab === 'admin' && isAdmin && <div className="panel hub-card"><div className="panelhead"><div><h3><Gauge size={18}/> 운영진 통합 대시보드</h3><p className="tiny">전체 게임 운영 상태와 확인이 필요한 항목을 한곳에서 봅니다.</p></div><button className="btn primary" type="button" onClick={() => go('ops')}>운영 센터 열기</button></div>
      <div className="hub-metrics"><div className="stat"><small>내전 방</small><strong>{matchRooms.length}개</strong><span>최근 100개</span></div><div className="stat"><small>참가 승인 대기</small><strong>{members.filter(item => item.status==='pending').length}명</strong><span>운영진 승인 필요</span></div><div className="stat"><small>멸망전 경기</small><strong>{destructionMatches.length}개</strong><span>{pendingResults}개 결과 확인 필요</span></div><div className="stat"><small>등록 시즌</small><strong>{destructionEvents.length}개</strong><span>롤 멸망전 이벤트</span></div></div>
      <div className="hub-metrics"><div className="stat"><small>Discord 서버 인원</small><strong>{guildSnapshots[0]?.member_count ?? '연동 대기'}{guildSnapshots.length?'명':''}</strong><span>{guildSnapshots[0]?.guild_name || '봇 첫 동기화 대기'}</span></div><div className="stat"><small>신규 가입 · 탈퇴 (7일)</small><strong>+{guildActivity.reduce((sum,item)=>sum+Number(item.joins||0),0)} / -{guildActivity.reduce((sum,item)=>sum+Number(item.leaves||0),0)}</strong><span>Discord 멤버 이벤트</span></div><div className="stat"><small>실제 멤버 / 봇</small><strong>{guildSnapshots[0] ? `${guildSnapshots[0].human_count} / ${guildSnapshots[0].bot_count}명` : '연동 대기'}</strong><span>{guildSnapshots[0]?.synced_at ? '최근 동기화 '+timeAgo(guildSnapshots[0].synced_at) : '봇 연결 후 표시'}</span></div><div className="stat"><small>최근 7일 페이지 조회</small><strong>{pageViews.length.toLocaleString('ko-KR')}회</strong><span>로그인 사용자 기준 · 최대 1,000건</span></div></div>
      <div className="hub-metrics compact"><div className="stat"><small>내전 노쇼</small><strong>{members.filter(item=>item.attendance_status==='no_show').length}명</strong><span>최근 100개 방</span></div><div className="stat"><small>대기 신청 인원</small><strong>{waitlist.length}명</strong><span>빈자리 자동 승격 대기</span></div><div className="stat"><small>내전 운영 이력</small><strong>{communityAuditLogs.length}건</strong><span>최근 기록</span></div><div className="stat"><small>미처리 승인 신청</small><strong>{members.filter(item=>item.status==='pending').length}건</strong><span>방장 승인 대기</span></div></div>
      <div className="hub-admin-audit"><div className="panelhead"><div><h3>최근 내전 운영 이력</h3><p className="tiny">참가 변경·팀 배정·출석·결과 변경을 기록합니다.</p></div></div>{communityAuditLogs.slice(0,8).map(item=><div className="hub-list-row" key={item.id}><ShieldCheck size={16}/><div className="grow"><strong>{item.action}</strong><small>{item.actor_name} · {item.entity_type}</small></div><time>{timeAgo(item.created_at)}</time></div>)}</div>
      <div className="hub-admin-audit"><div className="panelhead"><div><h3>봇 오류 모니터링</h3><p className="tiny">최근 10건의 Discord 봇 오류를 표시합니다.</p></div><span className="pill">{botErrors.length}건</span></div>{botErrors.map(item=><div className="hub-list-row" key={item.id}><CircleAlert size={16}/><div className="grow"><strong>{item.error_type}</strong><small>{item.message}</small></div><time>{timeAgo(item.created_at)}</time></div>)}{!botErrors.length && <div className="empty">최근 기록된 봇 오류가 없습니다.</div>}</div>
      <div className="hub-admin-actions"><button className="btn ghost" type="button" onClick={() => go('members')}>멤버 관리</button><button className="btn ghost" type="button" onClick={() => go('matchmaking')}>내전 관리</button><button className="btn ghost" type="button" onClick={() => go('destruction')}>멸망전 관리</button><button className="btn ghost" type="button" onClick={() => go('tools')}>기록·백업</button></div>
    </div>}

    {tab === 'safety' && isAdmin && <div className="panel hub-card"><div className="panelhead"><div><h3><ShieldCheck size={18}/> 데이터 안전 센터</h3><p className="tiny">기존 방별 백업·변경 이력을 모아 관리합니다. 복구는 방 관리 화면에서만 실행됩니다.</p></div><button className="btn primary" type="button" onClick={() => go('tools')}>백업·복구 관리</button></div>
      <div className="hub-metrics compact"><div className="stat"><small>저장된 백업</small><strong>{backups.length}개</strong></div><div className="stat"><small>최근 변경 이력</small><strong>{auditLogs.length}건</strong></div><div className="stat"><small>감사 로그 범위</small><strong>{rooms.length}개 방</strong></div><div className="stat"><small>복구 권한</small><strong>관리자</strong></div></div>
      <div className="hub-safety-list">{backups.slice(0,5).map(item => <div className="hub-list-row" key={item.id}><Database size={17}/><div className="grow"><strong>{item.label || '방 백업'}</strong><small>{rooms.find(room => room.id===item.room_id)?.name || '방 이름 확인 불가'}</small></div><time>{timeAgo(item.created_at)}</time></div>)}
        {!backups.length && <div className="empty">선택된 방에 저장된 백업이 없습니다. 기록·백업 메뉴에서 방을 선택해 백업을 생성할 수 있습니다.</div>}
      </div>
      <div className="hub-audit-list">{auditLogs.slice(0,8).map(item => <div className="hub-list-row" key={item.id}><ShieldCheck size={17}/><div className="grow"><strong>{item.entity_type} · {item.action}</strong><small>{item.actor_name || '시스템'} · {rooms.find(room => room.id===item.room_id)?.name || '방'}</small></div><time>{timeAgo(item.created_at)}</time></div>)}</div>
    </div>}
  </section>;
}
