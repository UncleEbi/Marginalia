// lib/referrals.js
//
// The referral loop: one reader's link is worth REFERRAL_CHARS to them and to whoever redeems it.
//
// The credit lands in the one-time top-up bucket (profiles.topup_neural_chars) — the same bucket a
// refill pack fills. That is deliberate: hosted neural narration is the only real per-character
// cost, and the bucket is never wiped by the monthly reset that refills a paid allowance.
//
// What stops it being farmed:
//   - one redemption per invitee, enforced by a unique index on referrals.invitee_id;
//   - a lifetime cap of REFERRAL_CAP credited referrals per inviter, checked before the insert;
//   - no self-referral, and a code can never credit the same account twice;
//   - the credit is only ever granted server-side, with the service role, to a signed-in account.
// Collecting N x REFERRAL_CHARS therefore requires N accounts that passed sign-in.
import crypto from 'crypto';

export const REFERRAL_CHARS = 5000;
export const REFERRAL_CAP = 5;

// The alphabet a code is drawn from: no O/0 and no I/1, because these get read out loud, written on
// a board and typed by hand.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;
const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

export function generateReferralCode() {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return code;
}

/** Upper-cased, with the spaces and dashes people add when copying a code by hand removed. */
export function normalizeReferralCode(value) {
  return String(value || '').toUpperCase().replace(/[\s-]/g, '');
}

export function isReferralCode(value) {
  return CODE_PATTERN.test(normalizeReferralCode(value));
}

export function referralLink(origin, code) {
  return `${String(origin || '').replace(/\/+$/, '')}/?ref=${encodeURIComponent(code)}`;
}

/**
 * Why this redemption is refused, or null when it may proceed. The database still has the final say
 * (the unique index on invitee_id), but every refusal a person can cause is decided here first so
 * they get a message instead of a constraint error.
 */
export function redemptionProblem({ inviterId, inviteeId, creditedForInviter, cap = REFERRAL_CAP }) {
  if (!inviterId || !inviteeId) return 'unknown';
  if (inviterId === inviteeId) return 'self';
  if ((Number(creditedForInviter) || 0) >= cap) return 'cap';
  return null;
}

/**
 * Add to the never-expiring top-up bucket.
 *
 * Read-modify-write guarded on the value that was read (the same pattern the TTS refund uses): two
 * credits landing at once on one account cannot lose each other, because the second update simply
 * matches nothing and retries from a fresh read.
 */
export async function creditReferralChars(db, userId, amount = REFERRAL_CHARS) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { data, error } = await db
      .from('profiles')
      .select('topup_neural_chars')
      .eq('id', userId)
      .maybeSingle();
    if (error || !data) return false;

    const raw = data.topup_neural_chars;
    const current = Number(raw ?? 0) || 0;

    let update = db
      .from('profiles')
      .update({ topup_neural_chars: current + amount })
      .eq('id', userId);
    update = raw == null ? update.is('topup_neural_chars', null) : update.eq('topup_neural_chars', current);

    const { data: updated, error: updateError } = await update.select('topup_neural_chars');
    if (updateError) return false;
    if (updated && updated.length) return true;
    // Nothing matched: the row moved under us. Re-read and try again.
  }
  return false;
}
