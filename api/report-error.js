// api/report-error.js
//
// Privacy-safe, opt-in client error reporting. The endpoint stores nothing: it logs a minimal,
// non-identifying record to the platform logs so production bugs can be seen without collecting
// reader data. No account, book content, or reading history is ever sent or stored.
import { enforceRateLimit, clientIp } from './_lib/rate-limit.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const gate = await enforceRateLimit(req, res, {
    tier: 'error_report',
    identifiers: [{ bucket: 'ip', value: clientIp(req) }]
  });
  if (!gate.ok) return;

  const body = req.body || {};
  const message = String(body.message || '').slice(0, 500);
  const stack = String(body.stack || '').slice(0, 2000);
  const path = String(body.path || '').split('?')[0].split('#')[0].slice(0, 200);
  const version = String(body.version || '').slice(0, 50);
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 200);

  if (!message) {
    return res.status(400).json({ error: 'Missing error message.' });
  }

  // One structured line per report; no reader identifiers.
  console.error(JSON.stringify({
    type: 'client_error',
    at: new Date().toISOString(),
    message,
    stack,
    path,
    version,
    userAgent
  }));

  return res.status(204).end();
}