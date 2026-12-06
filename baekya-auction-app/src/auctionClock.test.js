import test from 'node:test';
import assert from 'node:assert/strict';
import { getAuctionDeadline, getAuctionSecondsLeft } from './auctionClock.js';

test('first bid deadline uses the room-configured first bid duration', () => {
  const room = {
    status: 'running',
    current_player_id: 'player-1',
    auction_started_at: '2026-12-06T10:00:00.000Z',
    first_bid_seconds: 50
  };

  assert.equal(getAuctionDeadline(room), Date.parse('2026-12-06T10:00:50.000Z'));
  assert.equal(getAuctionSecondsLeft(room, Date.parse('2026-12-06T10:00:35.000Z')), 15);
});

test('subsequent bid deadline uses the room-configured rebid duration', () => {
  const room = {
    status: 'running',
    current_player_id: 'player-1',
    highest_team_id: 'team-1',
    last_bid_at: '2026-12-06T10:00:20.000Z',
    rebid_seconds: 35
  };

  assert.equal(getAuctionDeadline(room), Date.parse('2026-12-06T10:00:55.000Z'));
  assert.equal(getAuctionSecondsLeft(room, Date.parse('2026-12-06T10:00:40.000Z')), 15);
});

test('paused timer preserves the saved remaining seconds', () => {
  const room = {
    status: 'paused',
    current_player_id: 'player-1',
    paused_remaining_seconds: 12
  };

  assert.equal(getAuctionSecondsLeft(room, Date.parse('2026-12-06T10:00:40.000Z')), 12);
});

test('legacy rows without duration columns fall back to 50 and 35 seconds', () => {
  const firstBid = {
    status: 'running',
    current_player_id: 'player-1',
    auction_started_at: '2026-12-06T10:00:00.000Z'
  };
  const rebid = {
    status: 'running',
    current_player_id: 'player-1',
    highest_team_id: 'team-1',
    last_bid_at: '2026-12-06T10:00:00.000Z'
  };

  assert.equal(getAuctionDeadline(firstBid), Date.parse('2026-12-06T10:00:50.000Z'));
  assert.equal(getAuctionDeadline(rebid), Date.parse('2026-12-06T10:00:35.000Z'));
});

test('no current player or invalid timestamp has no active deadline', () => {
  assert.equal(getAuctionDeadline({ status: 'running' }), null);
  assert.equal(getAuctionDeadline({
    current_player_id: 'player-1',
    auction_started_at: 'not-a-date'
  }), null);
});
