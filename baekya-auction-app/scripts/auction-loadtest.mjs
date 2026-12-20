import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const required = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_TEST_JWTS', 'AUCTION_ROOM_ID', 'LOAD_TEST_ENV'];
for (const key of required) {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
}
if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('Do not run this test with SUPABASE_SERVICE_ROLE_KEY set. Use anon key + test-user JWTs only.');
}

const supabaseUrl = new URL(process.env.SUPABASE_URL);
const targetEnv = process.env.LOAD_TEST_ENV;
const productionRef = 'azcjdwmkwrvhkdefznrr';
const isLocal = ['localhost', '127.0.0.1', '::1'].includes(supabaseUrl.hostname);
const projectRef = supabaseUrl.hostname.endsWith('.supabase.co')
  ? supabaseUrl.hostname.split('.')[0]
  : null;

if (!['staging', 'local'].includes(targetEnv)) {
  throw new Error('LOAD_TEST_ENV must be staging or local.');
}
if (projectRef === productionRef || supabaseUrl.hostname.includes(productionRef)) {
  throw new Error('Production Supabase project is blocked by this load-test script.');
}
if (targetEnv === 'local' && !isLocal) {
  throw new Error('LOAD_TEST_ENV=local requires a localhost Supabase URL.');
}
if (targetEnv === 'staging' && (!projectRef || isLocal)) {
  throw new Error('LOAD_TEST_ENV=staging requires a non-production *.supabase.co URL.');
}

const vus = Number(process.env.VUS ?? 30);
const durationSeconds = Number(process.env.DURATION_SECONDS ?? 60);
const broadcastIntervalMs = Number(process.env.BROADCAST_INTERVAL_MS ?? 15000);
const roomId = process.env.AUCTION_ROOM_ID;
const tokens = process.env.SUPABASE_TEST_JWTS.split(',').map(value => value.trim()).filter(Boolean);
const runId = randomUUID();

if (!Number.isInteger(vus) || vus < 30 || vus > 50) {
  throw new Error('VUS must be an integer from 30 to 50.');
}
if (!Number.isInteger(durationSeconds) || durationSeconds < 15 || durationSeconds > 300) {
  throw new Error('DURATION_SECONDS must be from 15 to 300.');
}
if (!tokens.length) throw new Error('SUPABASE_TEST_JWTS must contain at least one test-user access token.');

const metrics = {
  requests: 0,
  failures: 0,
  realtimeEvents: 0,
  broadcasts: 0,
  latencies: [],
  errors: new Map()
};
const clients = [];
const channels = [];
const intervals = [];
let stopping = false;

function recordError(error) {
  const message = String(error?.message ?? error ?? 'Unknown error').slice(0, 180);
  metrics.errors.set(message, (metrics.errors.get(message) ?? 0) + 1);
}

async function tracked(name, operation) {
  metrics.requests += 1;
  const started = performance.now();
  try {
    const result = await operation();
    if (result?.error) {
      metrics.failures += 1;
      recordError(result.error);
    }
    return result;
  } catch (error) {
    metrics.failures += 1;
    recordError(error);
    return null;
  } finally {
    metrics.latencies.push(performance.now() - started);
  }
}

async function readCurrentAuction(client) {
  if (stopping) return;
  const [room, teams, players, bids, bidCount, history] = await Promise.all([
    tracked('rooms', () => client.from('rooms').select('*').eq('id', roomId).maybeSingle()),
    tracked('teams', () => client.from('teams').select('*').eq('room_id', roomId).order('team_number')),
    tracked('players', () => client.from('players').select('*').eq('room_id', roomId).order('created_at')),
    tracked('bids', () => client.from('bids').select('*').eq('room_id', roomId).order('created_at', { ascending: false }).limit(100)),
    tracked('bid_count', () => client.from('bids').select('id', { count: 'exact', head: true }).eq('room_id', roomId)),
    tracked('auction_history', () => client.from('auction_history').select('*').eq('room_id', roomId).order('created_at', { ascending: false }).limit(100))
  ]);

  const playerIds = [...new Set((players?.data ?? []).map(player => player.discord_user_id).filter(Boolean))];
  const profileIds = playerIds.length ? playerIds : ['00000000-0000-0000-0000-000000000000'];
  await Promise.all([
    tracked('profiles', () => client.from('profiles').select('id,discord_username,avatar_url,role,created_at').in('id', profileIds)),
    tracked('get_auction_stats', () => client.rpc('get_auction_stats', { p_room_id: roomId }))
  ]);
  return { room, teams, players, bids, bidCount, history };
}

function percentile(values, pct) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((pct / 100) * sorted.length) - 1)];
}

async function subscribe(client, channel) {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Realtime subscribe timed out after 15s')), 15000);
    channel.subscribe(status => {
      if (status === 'SUBSCRIBED') {
        clearTimeout(timer);
        resolve();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        clearTimeout(timer);
        reject(new Error(`Realtime subscription status: ${status}`));
      }
    });
  });
}

console.log(`Starting read-only auction load test: env=${targetEnv}, host=${supabaseUrl.host}, VUs=${vus}, duration=${durationSeconds}s, run=${runId}`);
console.log('Each VU uses one Realtime channel (5 filtered Postgres Changes listeners + one temporary Broadcast trigger). No database writes are performed.');

try {
  for (let i = 0; i < vus; i += 1) {
    const jwt = tokens[i % tokens.length];
    const client = createClient(supabaseUrl.toString(), process.env.SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${jwt}` } },
      realtime: { params: { eventsPerSecond: 5 } }
    });
    client.realtime.setAuth(jwt);
    clients.push(client);

    const channel = client.channel(`auction-loadtest-${runId}`, {
      config: { broadcast: { self: true, ack: false }, private: false }
    });
    channel
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` }, () => { metrics.realtimeEvents += 1; })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teams', filter: `room_id=eq.${roomId}` }, () => { metrics.realtimeEvents += 1; })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players', filter: `room_id=eq.${roomId}` }, () => { metrics.realtimeEvents += 1; })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bids', filter: `room_id=eq.${roomId}` }, () => { metrics.realtimeEvents += 1; })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'auction_history', filter: `room_id=eq.${roomId}` }, () => { metrics.realtimeEvents += 1; })
      .on('broadcast', { event: 'refresh' }, () => { void readCurrentAuction(client); });
    channels.push(channel);
    await subscribe(client, channel);

    // Baseline: initial loadAll-equivalent, staggered to avoid a single artificial startup spike.
    await new Promise(resolve => setTimeout(resolve, Math.floor(Math.random() * 300)));
    await readCurrentAuction(client);

    // Existing app behavior also polls the room row every 8 seconds while an auction is running.
    const poll = setInterval(() => {
      if (!stopping) void tracked('room_poll', () => client.from('rooms').select('*').eq('id', roomId).maybeSingle());
    }, 8000);
    intervals.push(poll);
  }

  console.log(`All ${channels.length} VUs subscribed. Triggering a synthetic Realtime Broadcast every ${broadcastIntervalMs}ms.`);
  const deadline = Date.now() + durationSeconds * 1000;
  while (Date.now() < deadline) {
    if (stopping) break;
    const result = await channels[0].send({
      type: 'broadcast',
      event: 'refresh',
      payload: { runId, sentAt: new Date().toISOString() }
    });
    metrics.broadcasts += 1;
    if (result !== 'ok' && result?.status !== 'ok') recordError(`Broadcast send result: ${JSON.stringify(result)}`);
    await new Promise(resolve => setTimeout(resolve, broadcastIntervalMs));
  }
} finally {
  stopping = true;
  for (const interval of intervals) clearInterval(interval);
  await Promise.allSettled(channels.map(channel => channel.unsubscribe()));
  await Promise.allSettled(clients.map(client => client.removeAllChannels()));
}

const latencies = metrics.latencies;
console.log('\n=== Auction load-test results ===');
console.log(`Target: ${targetEnv} / ${supabaseUrl.host}`);
console.log(`Virtual users: ${vus}`);
console.log(`Broadcast triggers sent: ${metrics.broadcasts}`);
console.log(`Realtime Postgres events received: ${metrics.realtimeEvents}`);
console.log(`REST/RPC requests: ${metrics.requests}`);
console.log(`Request failures: ${metrics.failures}`);
console.log(`Latency ms: p50=${percentile(latencies, 50).toFixed(1)}, p95=${percentile(latencies, 95).toFixed(1)}, p99=${percentile(latencies, 99).toFixed(1)}`);
if (metrics.errors.size) {
  console.log('Errors:');
  for (const [message, count] of metrics.errors) console.log(`  ${count}x ${message}`);
}
console.log('\nNote: this test creates no table writes. Broadcast fan-out triggers the current 8-read loadAll pattern; it does not simulate a real Postgres row change or validate production capacity.');
