import { Resend } from 'resend';

const resend = new Resend(process.env.RESEND_API_KEY);
const SECRET = process.env.QMS_WEBHOOK_SECRET;
const FROM = process.env.FROM_EMAIL || 'onboarding@resend.dev';
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';

let sentToday = 0;
let windowStart = Date.now();
const DAILY_CAP = 95; 

function resetWindowIfNeeded() {
  if (Date.now() - windowStart > 24 * 60 * 60 * 1000) {
    sentToday = 0;
    windowStart = Date.now();
  }
}

async function sendWithRetry(payload, retries = 3) {
  let lastErr;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const { data, error } = await resend.emails.send(payload);
      if (error) throw error;
      return data;
    } catch (err) {
      lastErr = err;
      const code = err?.statusCode || err?.response?.status || 0;
      if (code >= 400 && code < 500 && code !== 429) break;
      await new Promise((r) => setTimeout(r, 2 ** attempt * 500)); 
    }
  }
  throw lastErr;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-qms-secret');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  if (req.headers['x-qms-secret'] !== SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { to, subject, html, text } = req.body || {};
  if (!to || !subject) {
    return res.status(400).json({ error: 'to and subject are required' });
  }

  resetWindowIfNeeded();
  if (sentToday >= DAILY_CAP) {
    return res.status(429).json({ error: 'Daily free-tier send cap reached' });
  }

  try {
    const data = await sendWithRetry({
      from: FROM,
      to,                 
      subject,
      html,
      text: text || subject,
      tags: [{ name: 'source', value: 'qms-calendar' }],
    });
    sentToday++;
    return res.status(200).json({ ok: true, id: data?.id });
  } catch (err) {
    console.error('send-qms error', err);
    return res.status(502).json({ error: 'Send failed', detail: err?.message });
  }
}
