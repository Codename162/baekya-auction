function send(res, status, body) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(body);
}

function clean(value, max = 1500) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

async function updateOutboxRow(baseUrl, serviceKey, id, payload) {
  const response = await fetch(
    baseUrl + '/rest/v1/lol_destruction_discord_outbox?id=eq.' + encodeURIComponent(id) + '&status=eq.processing',
    {
      method: 'PATCH',
      headers: {
        apikey: serviceKey,
        Authorization: 'Bearer ' + serviceKey,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal'
      },
      body: JSON.stringify(payload)
    }
  );
  if (!response.ok) throw new Error('Could not update Discord outbox state.');
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return send(res, 405, { error: 'Method not allowed.' });
  }

  const cronSecret = process.env.CRON_SECRET;
  const authorization = req.headers.authorization || '';
  if (!cronSecret || authorization !== 'Bearer ' + cronSecret) {
    return send(res, 401, { error: 'Unauthorized.' });
  }

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const webhook = process.env.DISCORD_EVENT_WEBHOOK_URL;
  if (!supabaseUrl || !serviceKey || !webhook) {
    return send(res, 503, {
      error: 'Discord event delivery is not configured.',
      required: ['SUPABASE_SERVICE_ROLE_KEY', 'DISCORD_EVENT_WEBHOOK_URL']
    });
  }

  try {
    const claimResponse = await fetch(supabaseUrl + '/rest/v1/rpc/claim_lol_destruction_discord_notifications', {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: 'Bearer ' + serviceKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ p_limit: 10 })
    });
    if (!claimResponse.ok) return send(res, 502, { error: 'Could not claim queued Discord notifications.' });

    const queue = await claimResponse.json();
    let sent = 0;
    let retried = 0;
    let failed = 0;

    for (const item of Array.isArray(queue) ? queue : []) {
      const title = clean(item.title, 180);
      const content = clean(item.content, 1500);
      const kind = item.kind === 'match' ? 'match' : 'event';
      const discordResponse = await fetch(webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          allowed_mentions: { parse: [] },
          embeds: [{
            title,
            description: content,
            color: kind === 'match' ? 0x8174ff : 0x6d5ce8,
            footer: { text: 'BAEKYA · 공식 멸망전 알림' },
            timestamp: new Date().toISOString()
          }]
        })
      });

      if (discordResponse.ok || discordResponse.status === 204) {
        await updateOutboxRow(supabaseUrl, serviceKey, item.id, {
          status: 'sent',
          sent_at: new Date().toISOString(),
          locked_at: null,
          last_error: null
        });
        sent += 1;
        continue;
      }

      const retryAfter = Number(discordResponse.headers.get('retry-after') || 0);
      const delaySeconds = Math.max(retryAfter, Math.min(3600, 30 * (2 ** Math.min(Number(item.attempts) || 1, 7))));
      const exhausted = Number(item.attempts) >= 8;
      await updateOutboxRow(supabaseUrl, serviceKey, item.id, {
        status: exhausted ? 'failed' : 'queued',
        next_attempt_at: new Date(Date.now() + delaySeconds * 1000).toISOString(),
        locked_at: null,
        last_error: 'Discord HTTP ' + discordResponse.status
      });
      if (exhausted) failed += 1;
      else retried += 1;
    }

    return send(res, 200, { ok: true, processed: queue.length, sent, retried, failed });
  } catch (error) {
    return send(res, 500, { error: 'Discord notification worker failed.' });
  }
}
