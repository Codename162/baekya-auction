import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyRoomPlayers, countApplicants, formatRoomSummary } from './participants.js';

const players = [
  { id: 'admin', name: '관리자', status: 'available', discord_user_id: 'u-admin', game_profiles: [{ game: '리그 오브 레전드' }] },
  ...[1, 2, 3].map(n => ({ id: `captain-${n}`, status: 'available', discord_user_id: `captain-user-${n}`, game_profiles: [{ game: '리그 오브 레전드' }] })),
  ...Array.from({ length: 8 }, (_, n) => ({ id: `eligible-${n}`, status: 'available', discord_user_id: `eligible-user-${n}`, game_profiles: [{ game: '리그 오브 레전드' }] })),
  ...[1, 2].map(n => ({ id: `missing-${n}`, status: 'available', discord_user_id: `missing-user-${n}`, game_profiles: [] }))
];
const captainUserIds = ['captain-user-1', 'captain-user-2', 'captain-user-3'];

test('14 player rows classify into 3 captains, 9 eligible, and 2 missing profiles', () => {
  const result = classifyRoomPlayers(players, { game: '리그 오브 레전드', captainUserIds });
  assert.equal(result.total, 14);
  assert.equal(result.registered, 14);
  assert.equal(result.captains.length, 3);
  assert.equal(result.eligible.length, 9);
  assert.equal(result.missingProfile.length, 2);
  assert.equal(result.tempParticipant.length, 0);
  assert.equal(new Set([
    ...result.withdrawn, ...result.captains, ...result.tempParticipant, ...result.missingProfile, ...result.eligible
  ]).size, players.length);
  assert.match(formatRoomSummary(result), /등록 선수 14명 \(팀장 3 · 경매 대상 9 · 프로필 미등록 2\)/);
});

test('balance rooms label eligible players as assignment targets', () => {
  const result = classifyRoomPlayers([
    { id: 'captain', status: 'available', is_captain: true },
    { id: 'player-1', status: 'available', game_profiles: [] },
    { id: 'player-2', status: 'available', game_profiles: [] }
  ], { game: null });
  const summary = formatRoomSummary(
    result,
    { pendingCount: 0 },
    { targetLabel: '배정 대상' }
  );
  assert.match(summary, /배정 대상 2/);
  assert.doesNotMatch(summary, /경매 대상/);
});

test('applicant counts include unique pending and approved users, excluding rejected', () => {
  const requests = [
    { room_id: 'r1', user_id: 'a', status: 'pending' },
    { room_id: 'r1', user_id: 'a', status: 'approved' },
    { room_id: 'r1', user_id: 'b', status: 'approved' },
    { room_id: 'r1', user_id: 'c', status: 'rejected' },
    { room_id: 'r1', user_id: 'd', status: 'pending' },
    { room_id: 'r2', user_id: 'z', status: 'approved' }
  ];
  assert.deepEqual(countApplicants(requests, 'r1'), { totalCount: 3, pendingCount: 2 });
  assert.deepEqual(countApplicants(requests), { totalCount: 4, pendingCount: 2 });
});

test('temporary participant without a matching game profile is separated; matching profile is eligible', () => {
  const result = classifyRoomPlayers([
    { id: 'temp-no-profile', status: 'available', discord_user_id: null, game_profiles: [] },
    { id: 'temp-with-profile', status: 'available', discord_user_id: null, game_profiles: [{ game: '리그 오브 레전드' }] }
  ], { game: '리그 오브 레전드' });
  assert.deepEqual(result.tempParticipant.map(p => p.id), ['temp-no-profile']);
  assert.deepEqual(result.eligible.map(p => p.id), ['temp-with-profile']);
});

test('game-unset rooms preserve legacy eligibility, including temporary participants', () => {
  const sample = [
    { id: 'regular', status: 'available', discord_user_id: 'u1', game_profiles: [] },
    { id: 'temporary', status: 'available', discord_user_id: null, game_profiles: [] },
    { id: 'captain', status: 'available', is_captain: true },
    { id: 'withdrawn', status: 'withdrawn', discord_user_id: 'u2' }
  ];
  const game = null;
  const result = classifyRoomPlayers(sample, { game });
  const legacy = sample.filter(p =>
    !p.is_captain && p.status !== 'withdrawn' &&
    (!game || (Array.isArray(p.game_profiles) && p.game_profiles.some(g => g?.game === game)))
  );
  assert.deepEqual(result.eligible.map(p => p.id), legacy.map(p => p.id));
  assert.equal(result.missingProfile.length, 0);
  assert.deepEqual(result.tempParticipant, []);
});

test('withdrawn players are classified only as withdrawn, even if captain', () => {
  const result = classifyRoomPlayers([
    { id: 'withdrawn-captain', status: 'withdrawn', is_captain: true }
  ], { game: '리그 오브 레전드' });
  assert.deepEqual(result.withdrawn.map(p => p.id), ['withdrawn-captain']);
  assert.equal(result.captains.length, 0);
  assert.equal(result.eligible.length, 0);
});

test('captainUserIds alone is sufficient to classify a captain', () => {
  const result = classifyRoomPlayers([
    { id: 'captain', status: 'available', discord_user_id: 'team-lead', game_profiles: [] }
  ], { game: '리그 오브 레전드', captainUserIds: ['team-lead'] });
  assert.equal(result.captains.length, 1);
  assert.equal(result.missingProfile.length, 0);
});

test('eligible list matches the existing auction eligibility predicate', () => {
  const sample = [
    ...players,
    { id: 'temporary-no-profile', status: 'available', discord_user_id: null, game_profiles: [] },
    { id: 'withdrawn', status: 'withdrawn', discord_user_id: 'withdrawn-user', game_profiles: [{ game: '리그 오브 레전드' }] }
  ];
  const game = '리그 오브 레전드';
  const ids = ['captain-user-1', 'captain-user-2', 'captain-user-3'];
  const result = classifyRoomPlayers(sample, { game, captainUserIds: ids });
  const legacy = sample.filter(p =>
    !p.is_captain && p.status !== 'withdrawn' &&
    !(p.discord_user_id && ids.includes(p.discord_user_id)) &&
    (!game || (Array.isArray(p.game_profiles) && p.game_profiles.some(g => g?.game === game)))
  );
  assert.deepEqual(result.eligible.map(p => p.id), legacy.map(p => p.id));
});
