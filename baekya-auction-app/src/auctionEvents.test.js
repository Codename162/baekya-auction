import test from 'node:test';
import assert from 'node:assert/strict';
import { isNewAuctionHistoryInsert } from './auctionEvents.js';

test('accepts an auction_history INSERT for the selected room', () => {
  assert.equal(isNewAuctionHistoryInsert({
    eventType: 'INSERT',
    new: { id: 101, room_id: 'room-1' }
  }, 'room-1'), true);
});

test('ignores an auction_history INSERT for another room', () => {
  assert.equal(isNewAuctionHistoryInsert({
    eventType: 'INSERT',
    new: { id: 101, room_id: 'room-2' }
  }, 'room-1'), false);
});

test('ignores UPDATE events', () => {
  assert.equal(isNewAuctionHistoryInsert({
    eventType: 'UPDATE',
    new: { id: 101, room_id: 'room-1' }
  }, 'room-1'), false);
});

test('ignores DELETE events', () => {
  assert.equal(isNewAuctionHistoryInsert({
    eventType: 'DELETE',
    old: { id: 101, room_id: 'room-1' }
  }, 'room-1'), false);
});

test('ignores missing payloads, IDs, or selected rooms', () => {
  assert.equal(isNewAuctionHistoryInsert(null, 'room-1'), false);
  assert.equal(isNewAuctionHistoryInsert({ eventType: 'INSERT', new: { room_id: 'room-1' } }, 'room-1'), false);
  assert.equal(isNewAuctionHistoryInsert({ eventType: 'INSERT', new: { id: 101, room_id: 'room-1' } }, ''), false);
});
