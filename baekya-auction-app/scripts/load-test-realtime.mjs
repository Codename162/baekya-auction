import { createClient } from '@supabase/supabase-js';

const required = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_TEST_USER_JWT', 'SUPABASE_TEST_ROOM_ID'];
for (const key of required) {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
}
const endpoint = new URL(process.env.SUPABASE_URL);
const projectRef = endpoint.hostname.split('.')[0];
const isLocal = ['localhost', '127.0.0.1', 'host.docker.internal'].includes(endpoint.hostname);
const isExplicitStaging = process.env.LOAD_TEST_ENV === 'staging'
  && process.env.SUPABASE_STAGING_PROJECT_REF === projectRef;
if (!isLocal && !isExplicitStaging) {
  throw new Error('Safety stop: target must be local Supabase or an explicitly identified staging project.');
}
if (projectRef === 'azcjdwmkwrvhkdefznrr') {
  throw new Error('Safety stop: the production Supabase project is forbidden for this test.');
}

const vus = Math.min(50, Math.max(1, Number(process.env.LOAD_TEST_VUS || 30)));
const durationMs = Math.min(120_000, Math.max(10_000, Number(process.env.LOAD_TEST_DURATION_MS || 30_000)));
const roomId = process.env.SUPABASE_TEST_ROOM_ID;
const clients = [];
const channels = [];
const metrics = { connected: 0, errors: 0, reads: 0, readErrors: 0, startedAt: Date.now() };

function makeClient() {
  return createClient(endpoint.toString(), process.env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${process.env.SUPABASE_TEST_USER_JWT}` } },
    realtime: { params: { eventsPerSecond: 5 } }
  });
}

async function subscribe(client, index) {
  return new Promise(resolve => {
    let timeout;
    const finish = channel => { if (timeout) clearTimeout(timeout); resolve(channel); };
    const channel = client.channel(`load-test-room-${index}-${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` }, () => {})
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teams', filter: `room_id=eq.${roomId}` }, () => {})
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players', filter: `room_id=eq.${roomId}` }, () => {})
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bids', filter: `room_id=eq.${roomId}` }, () => {})
      .subscribe(status => {
        if (status === 'SUBSCRIBED') { metrics.connected += 1; finish(channel); }
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          metrics.errors += 1;
          finish(channel);
        }
      });
    channels.push({ client, channel });
    timeout = setTimeout(() => finish(channel), 15000);
  });
}

try {
  for (let i = 0; i < vus; i += 1) clients.push(makeClient());
  await Promise.all(clients.map((client, index) => subscribe(client, index)));

  const endAt = Date.now() + durationMs;
  await Promise.all(clients.map(async client => {
    while (Date.now() < endAt) {
      const { error } = await client.from('rooms')
        .select('id,status,current_player_id,current_bid,highest_team_id,auction_started_at,last_bid_at')
        .eq('id', roomId).maybeSingle();
      metrics.reads += 1;
      if (error) metrics.readErrors += 1;
      await new Promise(resolve => setTimeout(resolve, 500 + Math.random() * 500));
    }
  }));
} finally {
  await Promise.all(channels.map(({ client, channel }) => client.removeChannel(channel)));
  metrics.durationMs = Date.now() - metrics.startedAt;
  console.log(JSON.stringify({ target: isLocal ? 'local' : 'staging', vus, ...metrics }, null, 2));
}
