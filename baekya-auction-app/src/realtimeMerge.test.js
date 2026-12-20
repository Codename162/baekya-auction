import test from 'node:test';
import assert from 'node:assert/strict';
import { isNewRealtimeInsert, mergeRealtimeRows, withRosterCounts } from './realtimeMerge.js';

test('INSERT appends a new row and avoids duplicate IDs', () => {
  const initial = [{ id: 'a', value: 1 }];
  const payload = { eventType: 'INSERT', new: { id: 'b', value: 2 } };
  assert.deepEqual(mergeRealtimeRows(initial, payload), [...initial, payload.new]);
  assert.equal(isNewRealtimeInsert(initial, payload), true);
  assert.equal(isNewRealtimeInsert([...initial, payload.new], payload), false);
});

test('UPDATE merges only the changed row and preserves untouched fields', () => {
  const rows = [{ id: 'a', name: 'old', keep: true }, { id: 'b', name: 'B' }];
  assert.deepEqual(
    mergeRealtimeRows(rows, { eventType: 'UPDATE', new: { id: 'a', name: 'new' } }),
    [{ id: 'a', name: 'new', keep: true }, rows[1]]
  );
});

test('DELETE removes the old row and unknown events are ignored', () => {
  const rows = [{ id: 'a' }, { id: 'b' }];
  assert.deepEqual(mergeRealtimeRows(rows, { eventType: 'DELETE', old: { id: 'a' } }), [{ id: 'b' }]);
  assert.equal(mergeRealtimeRows(rows, { eventType: 'TRUNCATE', old: { id: 'a' } }), rows);
});

test('sort and limit are applied after merging', () => {
  const rows = [{ id: 'a', created_at: '2026-01-01' }, { id: 'b', created_at: '2026-01-03' }];
  const result = mergeRealtimeRows(rows, { eventType: 'INSERT', new: { id: 'c', created_at: '2026-01-02' } }, {
    sortBy: 'created_at', descending: true, limit: 2
  });
  assert.deepEqual(result.map(row => row.id), ['b', 'c']);
});

test('team roster counts include assigned players and captains', () => {
  const teams = [{ id: 't1' }, { id: 't2' }];
  const players = [{ team_id: 't1' }, { captain_team_id: 't1' }, { team_id: 't2' }];
  assert.deepEqual(withRosterCounts(teams, players).map(team => team.roster_count), [2, 1]);
});
