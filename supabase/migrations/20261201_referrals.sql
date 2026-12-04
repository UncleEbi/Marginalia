-- 20261201_referrals.sql
--
-- The referral loop: each account gets one code, and each successful redemption is recorded here so
-- the credit can never be granted twice.
--
--   profiles.referral_code  the inviter's code, minted on first request. Unique where present, so a
--                           code can only ever point at one account.
--   referrals               one row per successful redemption. invitee_id is unique: an account can
--                           redeem exactly one code, ever. The rows are the audit trail the caps are
--                           counted from (5 credited referrals per inviter, enforced in the route).
--
-- Both are server-only. The browser never reads or writes either one: /api/referral connects with
-- SUPABASE_SERVICE_ROLE_KEY and returns only the numbers a reader needs. As with study_packs
-- (20261127), the privileges are revoked as well as RLS enabled, because privileges are checked
-- before RLS — a policy that is merely absent is not the same as a table that cannot be reached.
--
-- Run this ONCE in the Supabase SQL editor (or via the Supabase CLI). Safe to re-run.

alter table public.profiles
  add column if not exists referral_code text;

comment on column public.profiles.referral_code is
  'This account''s referral code (8 chars, no O/0/I/1). Minted by /api/referral on first request.';

create unique index if not exists profiles_referral_code_key
  on public.profiles (referral_code)
  where referral_code is not null;

create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  inviter_id uuid not null references auth.users (id) on delete cascade,
  invitee_id uuid not null references auth.users (id) on delete cascade,
  chars_granted integer not null default 0,
  redeemed_at timestamptz not null default now()
);

-- One redemption per invitee, and the cap is counted per inviter.
create unique index if not exists referrals_invitee_key on public.referrals (invitee_id);
create index if not exists referrals_inviter_idx on public.referrals (inviter_id, redeemed_at desc);

alter table public.referrals enable row level security;

drop policy if exists "Allow public read of referrals" on public.referrals;
drop policy if exists "Allow insert of referrals" on public.referrals;

revoke all on table public.referrals from public, anon, authenticated;
