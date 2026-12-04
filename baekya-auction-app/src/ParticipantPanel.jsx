import React from 'react';
import { AlertCircle, UserRound, UsersRound } from 'lucide-react';
import { formatRoomSummary } from './participants.js';
import './Participants.css';

export default function ParticipantPanel({
  classification,
  applicantSummary,
  sessionUserId,
  onNavigate,
  compact = false
}) {
  if (!classification) return null;
  const mineNeedsProfile = classification.missingProfile.some(
    player => player.discord_user_id === sessionUserId
  );
  const excluded = [
    ...classification.missingProfile.map(player => ({
      ...player,
      reason: '이 방에서 사용하는 게임 프로필이 없습니다.',
      kind: 'profile'
    })),
    ...classification.tempParticipant.map(player => ({
      ...player,
      reason: 'Discord 미연동 임시 참가자입니다. 관리자에게 게임 정보를 요청해 주세요.',
      kind: 'temporary'
    }))
  ];

  return (
    <section className={`participant-panel panel ${compact ? 'participant-panel-compact' : ''}`}>
      <div className="participant-panel-heading">
        <div>
          <p className="eyebrow">ROOM PARTICIPANTS</p>
          <h3><UsersRound size={17}/> 참가자 현황</h3>
        </div>
        <span className="participant-panel-count">{classification.registered}명 등록</span>
      </div>
      <p className="participant-panel-summary">
        {formatRoomSummary(classification, applicantSummary)}
      </p>
      {mineNeedsProfile && !compact && (
        <div className="participant-profile-notice" role="status">
          <AlertCircle size={17}/>
          <span>이 방의 게임 프로필이 없어 경매 대상에서 제외되어 있습니다.</span>
          <button type="button" className="btn ghost" onClick={() => onNavigate?.('profiles')}>
            <UserRound size={14}/> 내 프로필
          </button>
        </div>
      )}
      {!compact && excluded.length > 0 && (
        <div className="participant-excluded-list">
          <strong>경매 대상 제외 인원</strong>
          {excluded.map(player => (
            <div className="participant-excluded-row" key={player.id}>
              <span className={`participant-excluded-icon ${player.kind}`}>
                {player.kind === 'profile' ? <AlertCircle size={15}/> : <UserRound size={15}/>}
              </span>
              <div>
                <strong>{player.name || '이름 없는 참가자'}</strong>
                <small>{player.reason}</small>
              </div>
              <span className="participant-excluded-tag">
                {player.kind === 'profile' ? '프로필 필요' : '관리자 설정'}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
