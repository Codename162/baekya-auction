import { createClient } from '@supabase/supabase-js';

function send(res, status, body) {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function clean(value, max = 100) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
}

export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  let allowedOrigin = '';
  try {
    const parsed = new URL(origin);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'baekya-auction.vercel.app' ||
        (parsed.hostname.endsWith('.vercel.app') && parsed.hostname.includes('baekya-auction')))
    ) {
      allowedOrigin = origin;
    }
  } catch {}

  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return send(res, 405, { error: 'POST 요청만 허용됩니다.' });
  if (!allowedOrigin) return send(res, 403, { error: '허용되지 않은 사이트에서 요청했습니다.' });

  const webhook = process.env.DISCORD_TEAM_WEBHOOK_URL;
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseAnonKey = process.���q�^