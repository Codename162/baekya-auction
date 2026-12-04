export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  const webhook = process.env.DISCORD_WEBHOOK_URL;
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!supabaseUrl || !anonKey)
    return res.status(503).json({ error: 'Supabase server configuration is missing.' });
  if (!token) return res.status(401).json({ error: 'Authentication required.' });
  if (!webhook) return res.status(503).json({ error: 'Discord webhook is not configured.' });
  try {
    const userResponse = await fetch(supabaseUrl.replace(/\/$/, '') + '/auth/v1/user', {
      headers: { apikey: anonKey, Authorization: 'Bearer ' + token },
    });
    if (!userResponse.ok) return res.status(401).json({ error: 'Invalid session.' });
    const user = await userResponse.json();
    const profileResponse = await fetch(
      supabaseUrl.replace(/\/$/, '') +
        '/rest/v1/profiles?id=eq.' +
        encodeURIComponent(user.id) +
        '&select=role',
      {
        headers: { apikey: anonKey, Authorization: 'Bearer ' + token },
      },
    );
    if (!profileResponse.ok)
      return res.status(403).json({ error: 'Could not verify administrator permissions.' });
    const profile¶»§q«^