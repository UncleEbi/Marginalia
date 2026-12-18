// lib/quota-ops.js
//
// Two-bucket quota arithmetic shared by the quota-checking endpoints.
//
// Each account has two independent neural buckets and two independent AI-ops buckets:
//   - monthly allowance     (resets every 30 days)
//   - one-time refill top-up (never expires, never reset by the monthly cycle)
//
// TTS consumes from the neural pair; summaries, OCR, and Describe-Image consume from the
// AI-ops pair. The monthly balance is what the plan bought; the top-up balance is what a
// refill pack added. A request is allowed only when the COMBINED balance is enough, and the
// charge is split between the two buckets with the monthly allowance always coming off first.

import { PRICING } from './pricing.js';

export const NEURAL_TOPUP_COL = 'topup_neural_chars';
export const AI_OPS_TOPUP_COL = 'topup_ai_ops';
export const NEURAL_MONTHLY_COL = 'neural_chars_remaining';
export const AI_OPS_MONTHLY_COL = 'summary_credits_remaining';

/**
 * Resolve the monthly allowance for a profile.
 *
 * Active Pro accounts get the Pro allowance; everyone else gets the free defaults.
 * Returns { neural, ops } so callers do not have to remember which column maps to which
 * allowance for free vs paid rows.
 */
export function monthlyAllowance(profile) {
  const paid = profile?.tier === 'pro';
  return {
    neural: paid ? PRICING.pro.neuralCharsPerMonth : PRICING.free.neuralCharsTrial,
    ops: paid ? PRICING.pro.summariesPerMonth : PRICING.free.summaryTotal
  };
}

/**
 * Split a requested charge against the two buckets.
 *
 * Returns { monthlyTaken, topupTaken, monthlyRemaining, topupRemaining } for the requested
 * amount, assuming the monthly bucket is drained first. The caller is responsible for deciding
 * whether the request is allowed; this is only the accounting.
 */
export function splitCharge({ monthlyRemaining, topupRemaining, requested }) {
  const m = Math.max(0, monthlyRemaining);
  const t = Math.max(0, topupRemaining);
  const fromMonthly = Math.min(m, requested);
  const fromTopup = Math.min(t, requested - fromMonthly);

  return {
    monthlyTaken: fromMonthly,
    topupTaken: fromTopup,
    monthlyRemaining: m - fromMonthly,
    topupRemaining: t - fromTopup
  };
}

/**
 * True when both buckets for a given resource are empty.
 */
export function bothBucketsEmpty({ monthlyRemaining, topupRemaining }) {
  return Math.max(0, monthlyRemaining) === 0 && Math.max(0, topupRemaining) === 0;
}

// ----------------------------------------------------------------
// AI-op deduction (monthly allowance first, then top-up)
//
// Shared by /api/summarize, /api/ocr and /api/describe-image, so a single paid operation is
// charged the same way whichever route served it.
// ----------------------------------------------------------------

// A single paid AI operation — one summary, one OCR page, one described image — costs exactly 1 op.
export const OPS_PER_SUMMARY = 1;

/**
 * Read both AI-ops columns for a user.
 */
async function readAiOps(supabase, userId) {
  const { data: row, error } = await supabase
    .from('profiles')
    .select(`${AI_OPS_MONTHLY_COL}, ${AI_OPS_TOPUP_COL}`)
    .eq('id', userId)
    .single();
  if (error || !row) return null;
  return {
    monthly: row[AI_OPS_MONTHLY_COL] ?? null,
    topup: row[AI_OPS_TOPUP_COL] ?? null
  };
}

/**
 * Drain 1 AI op against the two-bucket model, retrying on conflict.
 */
export async function deductAiOp(supabase, userId, monthlyRemaining, topupRemaining) {
  const monthCol = AI_OPS_MONTHLY_COL;
  const topupCol = AI_OPS_TOPUP_COL;

  for (let attempt = 0; attempt < 5; attempt++) {
    const m = typeof monthlyRemaining === 'number' ? monthlyRemaining : null;
    const t = typeof topupRemaining === 'number' ? topupRemaining : null;

    const { monthlyRemaining: afterMonth, topupRemaining: afterTopup } =
      reduceAiOp({ monthlyRemaining: m, topupRemaining: t, requested: OPS_PER_SUMMARY });

    let q = supabase
      .from('profiles')
      .update({
        [monthCol]: afterMonth,
        [topupCol]: afterTopup
      })
      .eq('id', userId);

    if (monthlyRemaining != null) q = q.eq(monthCol, monthlyRemaining);
    if (topupRemaining != null) q = q.eq(topupCol, topupRemaining);

    const { data, error } = await q.select(`${monthCol}, ${topupCol}`);
    if (error) return reduceAiOp({ monthlyRemaining, topupRemaining, requested: OPS_PER_SUMMARY });
    if (data && data.length) {
      return {
        monthlyRemaining: data[0][monthCol],
        topupRemaining: data[0][topupCol]
      };
    }
    // conflict again: re-read and retry
    const fresh = await readAiOps(supabase, userId);
    if (!fresh) return reduceAiOp({ monthlyRemaining, topupRemaining, requested: OPS_PER_SUMMARY });
    monthlyRemaining = fresh.monthly;
    topupRemaining = fresh.topup;
  }

  // Exhausted retries: use the snapshot rather than failing a summary the user already requested.
  return reduceAiOp({ monthlyRemaining, topupRemaining, requested: OPS_PER_SUMMARY });
}

/**
 * Pure arithmetic: deduct one AI op, monthly bucket first, then top-up.
 */
function reduceAiOp({ monthlyRemaining, topupRemaining, requested }) {
  return splitCharge({
    monthlyRemaining: typeof monthlyRemaining === 'number' ? monthlyRemaining : 0,
    topupRemaining: typeof topupRemaining === 'number' ? topupRemaining : 0,
    requested
  });
}
