// api/delete-test-users.js (temporary)
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (req.headers['x-delete-key'] !== 'delete-test-users-now') {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return res.status(500).json({ error: 'Missing Supabase config' });
  }

  const patterns = [/^paystack-test-/i, /^browsertest-/i, /^apitest-/i, /^finalcheck-/i];

  // List all users (paginated)
  const users = [];
  let page = 1;
  while (true) {
    const r = await fetch(`${url}/auth/v1/admin/users?page=${page}&per_page=100`, {
      headers: { Authorization: `Bearer ${key}`, apikey: key }
    });
    const data = await r.json();
    const list = data?.users || data || [];
    if (!Array.isArray(list) || list.length === 0) break;
    users.push(...list);
    if (list.length < 100) break;
    page++;
  }

  const toDelete = users.filter(u => patterns.some(p => p.test(u.email || '')));

  const deleted = [];
  for (const u of toDelete) {
    const r = await fetch(`${url}/auth/v1/admin/users/${u.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${key}`, apikey: key }
    });
    if (r.ok) deleted.push(u.email);
  }

  return res.status(200).json({ found: toDelete.length, deleted });
}
