export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  const webhook = process.env.DISCORD_WEBHOOK_URL;
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (Number(req.headers['content-length'] || 0) > 8192) return res.status(413).json({ error: '요청 내용이 너무 큽니다.' });
  if (!supabaseUrl || !anonKey) return res.status(503).json({ error: '서버의 Supabase 설정이 누락되었습니다.' });
  if (!token) return res.status(401).json({ error: '로그인이 필요합니다.' });
  if (!webhook) return res.status(503).json({ error: '디스코드 웹훅이 설정되지 않았습니다.' });
  try {
    const userResponse = await fetch(supabaseUrl.replace(/\/$/, '') + '/auth/v1/user', {
      headers: { apikey: anonKey, Authorization: 'Bearer ' + token }
    });
    if (!userResponse.ok) return res.status(401).json({ error: '로그인 세션이 유효하지 않습니다.' });
    const user = await userResponse.json();
    const profileResponse = await fetch(supabaseUrl.replace(/\/$/, '') + '/rest/v1/profiles?id=eq.' + encodeURIComponent(user.id) + '&select=role', {
      headers: { apikey: anonKey, Authorization: 'Bearer ' + token }
    });
    if (!profileResponse.ok) return res.status(403).json({ error: '관리자 권한을 확인하지 못했습니다.' });
    const profiles = await profileResponse.json();
    if (!profiles.some(profile => profile.role === 'admin')) return res.status(403).json({ error: '관리자 권한이 필요합니다.' });

    const rateLimitResponse = await fetch(supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/consume_discord_api_rate_limit', {
      method: 'POST',
      headers: { apikey: anonKey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_endpoint: 'discord-notify' })
    });
    if (!rateLimitResponse.ok) return res.status(503).json({ error: '알림 전송 제한 상태를 확인하지 못했습니다.' });
    if (await rateLimitResponse.json() !== true) return res.status(429).json({ error: '알림 전송 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });

    const { title, content, kind } = req.body || {};
    const safeTitle = String(title || '').trim().slice(0, 180);
    const safeContent = String(content || '').trim().slice(0, 1500);
    if (!safeTitle || !safeContent) return res.status(400).json({ error: '제목과 내용을 입력해 주세요.' });
    const discordResponse = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        allowed_mentions: { parse: [] },
        embeds: [{
          title: safeTitle,
          description: safeContent,
          color: kind === 'match' ? 0x8174ff : 0x6d5ce8,
          footer: { text: 'BAEKYA · 공식 대회 알림' },
          timestamp: new Date().toISOString()
        }]
      })
    });
    if (!discordResponse.ok) return res.status(502).json({ error: '디스코드에서 알림 전송을 거부했습니다.' });
    return res.status(200).json({ ok: true });
  } catch {
    return res.status(500).json({ error: '알림 전송에 실패했습니다.' });
  }
}
