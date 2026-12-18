// api/referral.js
//
// The server half of the referral loop. Both sides get REFERRAL_CHARS of hosted characters, and the
// redemption is recorded in public.referrals — the ledger the per-account cap is counted from.
//
//   GET  -> 200 { code, link, credited, cap, remaining, chars }
//            Your own code, minted on first request, plus how many friends have joined with it.
//   POST { code } -> 200 { ok: true, chars, inviterCredited, cap }
//            Redeems someone else's code for the signed-in account.
//         -> 409 { error, reason: 'already-redeemed' | 'cap-reached' }
//
// Why every rule lives here rather than in the browser: a referral credit is real money (hosted
// narration is billed per character), so the decision cannot be something the client could skip or
// repeat. The unique index on referrals.invitee_id is the backstop if two requests race.
import { createClient } from '@supabase/supabase-js';
import { enforceRateLimit, clientIp } from './_lib/rate-limit.js';
import { supabaseConfig } from './_lib/supabase.js';
import { appOrigin } from './_lib/app-origin.js';
import {
  REFERRAL_CHARS,
  REFERRAL_CAP,
  generateReferralCode,
  isReferralCode,
  normalizeReferralCode,
  referralLink,
  redemptionProblem,
  creditReferralChars
} from '../lib/referrals.js';

const UNIQUE_VIOLATION = '23505';

async function callerId(supabase, req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  try {
    const { data } = await supabase.auth.getUser(token);
    return data?.user?.id || null;
  } catch {
    return null;
  }
}

/** The caller's code, minted and stored the first time it is asked for. */
async function ensureCode(supabase, userId) {
  const { data, error } = await supabase
    .from('profiles')
    .select('referral_code')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw new Error(`could not read referral code: ${error.message}`);
  if (data?.referral_code) return data.referral_code;

  // Two writers can collide on the unique index; the loser simply reads the winner's code.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const code = generateReferralCode();
    const { data: written, error: writeError } = await supabase
      .from('profiles')
      .update({ referral_code: code })
      .eq('id', userId)
      .select('referral_code');
    if (!writeError && written?.length) return written[0].referral_code;
    if (writeError && writeError.code !== UNIQUE_VIOLATION) {
      throw new Error(`could not mint referral code: ${writeError.message}`);
    }
    const again = await supabase.from('profiles').select('referral_code').eq('id', userId).maybeSingle();
    if (again.data?.referral_code) return again.data.referral_code;
  }
  throw new Error('could not mint referral code');
}

async function creditedCount(supabase, inviterId) {
  const { count, error } = await supabase
    .from('referrals')
    .select('id', { count: 'exact', head: true })
    .eq('inviter_id', inviterId);
  if (error) throw new Error(`could not count referrals: ${error.message}`);
  return Number(count) || 0;
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { url, key } = supabaseConfig();
  if (!url || !key) {
    return res.status(503).json({ error: 'Referrals are temporarily unavailable.' });
  }

  const supabase = createClient(url, key);
  const userId = await callerId(supabase, req);
  if (!userId) {
    return res.status(401).json({ error: 'Sign in to use referrals.' });
  }

  const gate = await enforceRateLimit(req, res, {
    tier: 'referral',
    identifiers: [{ bucket: 'user', value: userId }, { bucket: 'ip', value: clientIp(req) }]
  });
  if (!gate.ok) return;
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    try {
      const code = await ensureCode(supabase, userId);
      const credited = await creditedCount(supabase, userId);
      return res.status(200).json({
        ok: true,
        code,
        link: referralLink(appOrigin(req), code),
        credited,
        cap: REFERRAL_CAP,
        remaining: Math.max(0, REFERRAL_CAP - credited),
        chars: REFERRAL_CHARS
      });
    } catch (err) {
      console.error('Referral lookup failed:', err.message);
      return res.status(500).json({ error: 'Could not load your invite link. Please try again.' });
    }
  }

  // ---- POST: redeem someone else's code ----
  const body = req.body || {};
  const code = normalizeReferralCode(body.code);
  if (!isReferralCode(code)) {
    return res.status(400).json({ error: 'That invite code does not look right.' });
  }

  const already = await supabase
    .from('referrals')
    .select('inviter_id')
    .eq('invitee_id', userId)
    .maybeSingle();
  if (already.error && already.error.code !== 'PGRST116') {
    console.error('Referral check failed:', already.error.message);
    return res.status(500).json({ error: 'Could not check your invites. Please try again.' });
  }
  if (already.data) {
    return res.status(409).json({ error: 'You have already used an invite code.', reason: 'already-redeemed' });
  }

  const { data: inviter, error: inviterError } = await supabase
    .from('profiles')
    .select('id')
    .eq('referral_code', code)
    .maybeSingle();
  if (inviterError) {
    console.error('Referral code lookup failed:', inviterError.message);
    return res.status(500).json({ error: 'Could not check that code. Please try again.' });
  }
  if (!inviter) {
    return res.status(404).json({ error: 'No account owns that invite code.' });
  }

  let credited;
  try {
    credited = await creditedCount(supabase, inviter.id);
  } catch (err) {
    console.error(err.message);
    return res.status(500).json({ error: 'Could not check that code. Please try again.' });
  }

  const problem = redemptionProblem({
    inviterId: inviter.id,
    inviteeId: userId,
    creditedForInviter: credited
  });
  if (problem === 'self') {
    return res.status(400).json({ error: 'That is your own invite code.' });
  }
  if (problem === 'cap') {
    return res.status(409).json({
      error: 'That account has already invited as many friends as it can credit.',
      reason: 'cap-reached'
    });
  }

  const { error: insertError } = await supabase.from('referrals').insert({
    code,
    inviter_id: inviter.id,
    invitee_id: userId,
    chars_granted: REFERRAL_CHARS
  });
  if (insertError) {
    // Lost a race against the same invitee redeeming twice: the unique index is the answer, not an
    // error the reader should see.
    if (insertError.code === UNIQUE_VIOLATION) {
      return res.status(409).json({ error: 'You have already used an invite code.', reason: 'already-redeemed' });
    }
    console.error('Referral insert failed:', insertError.message);
    return res.status(500).json({ error: 'Could not record the invite. Please try again.' });
  }

  // The ledger row exists first, so a retry can never double-credit; if a grant then fails, the row
  // is removed so the reader can try again rather than losing the code.
  const inviteeCredited = await creditReferralChars(supabase, userId);
  const inviterCredited = inviteeCredited && await creditReferralChars(supabase, inviter.id);
  if (!inviteeCredited || !inviterCredited) {
    console.error('Referral credit failed; rolling back the ledger row.');
    await supabase.from('referrals').delete().eq('invitee_id', userId).eq('code', code);
    return res.status(500).json({ error: 'Could not add the characters. Please try again.' });
  }

  return res.status(200).json({
    ok: true,
    chars: REFERRAL_CHARS,
    inviterCredited: credited + 1,
    cap: REFERRAL_CAP
  });
}
