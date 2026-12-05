-- Shared accounts for the battle game and sword-forge (Supabase SQL editor).
-- Idempotent: safe to re-run. Requires the rank script (sword-forge .superpowers/rbrank-sql.md)
-- to have been run once: it creates rank_owners, rank_check_owner and the password versions of
-- submit_speedrun_rank / submit_rebirth_rank.
--
-- !! Do NOT re-run the rbrank script after this one: it drops submit_rebirth_rank(text,int,int,int),
-- !! which is the token overload created below. If you must, re-run this file afterwards.
--
-- Account = row in rank_owners (nickname, pass_hash bcrypt). Existing ranking nicknames log in with
-- their ranking password. Tokens: 30 days, random, only their sha256 hash is stored.
-- Lost password: delete from public.rank_owners where nickname = '...';  (also frees the nickname)

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.rank_owners (
  nickname text primary key,
  pass_hash text not null,
  created_at timestamptz not null default now()
);
alter table public.rank_owners enable row level security;
revoke all on public.rank_owners from anon, authenticated;

create table if not exists public.account_tokens (
  token_hash text primary key,
  nickname text not null references public.rank_owners (nickname) on update cascade on delete cascade,
  expires_at timestamptz not null
);
create index if not exists account_tokens_nickname_idx on public.account_tokens (nickname);
alter table public.account_tokens enable row level security;
revoke all on public.account_tokens from anon, authenticated;

-- internal: new token for a nickname; returns the plain token (never stored)
create or replace function public.account_issue_token(p_nickname text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_token text := encode(gen_random_bytes(32), 'hex');
begin
  delete from public.account_tokens where expires_at < now();
  insert into public.account_tokens (token_hash, nickname, expires_at)
  values (encode(digest(v_token, 'sha256'), 'hex'), p_nickname, now() + interval '30 days');
  return v_token;
end;
$$;
revoke all on function public.account_issue_token(text) from public, anon, authenticated;

-- internal: token -> nickname, or raise BAD_TOKEN
create or replace function public.account_token_nick(p_token text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_nick text;
begin
  select nickname into v_nick from public.account_tokens
   where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex') and expires_at > now();
  if v_nick is null then
    raise exception 'BAD_TOKEN' using errcode = 'P0001';
  end if;
  return v_nick;
end;
$$;
revoke all on function public.account_token_nick(text) from public, anon, authenticated;

create or replace function public.account_signup(p_nickname text, p_password text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_nick text := btrim(coalesce(p_nickname, ''));
  v_count int;
begin
  if char_length(v_nick) not between 1 and 12 then
    raise exception 'BAD_NICKNAME' using errcode = 'P0001';
  end if;
  if p_password is null or char_length(p_password) not between 4 and 32 then
    raise exception 'BAD_PASSWORD' using errcode = 'P0001';
  end if;
  insert into public.rank_owners (nickname, pass_hash)
  values (v_nick, crypt(p_password, gen_salt('bf', 10)))
  on conflict (nickname) do nothing;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    raise exception 'NICK_TAKEN' using errcode = 'P0001';
  end if;
  return public.account_issue_token(v_nick);
end;
$$;
revoke all on function public.account_signup(text, text) from public;
grant execute on function public.account_signup(text, text) to anon;

create or replace function public.account_login(p_nickname text, p_password text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_nick text := btrim(coalesce(p_nickname, ''));
  v_hash text;
begin
  if char_length(v_nick) not between 1 and 12 then
    raise exception 'BAD_NICKNAME' using errcode = 'P0001';
  end if;
  if p_password is null or char_length(p_password) not between 4 and 32 then
    raise exception 'BAD_PASSWORD' using errcode = 'P0001';
  end if;
  select pass_hash into v_hash from public.rank_owners where nickname = v_nick;
  if v_hash is null then
    raise exception 'NO_ACCOUNT' using errcode = 'P0001';
  end if;
  if v_hash <> crypt(p_password, v_hash) then
    raise exception 'WRONG_PASSWORD' using errcode = 'P0001';
  end if;
  return public.account_issue_token(v_nick);
end;
$$;
revoke all on function public.account_login(text, text) from public;
grant execute on function public.account_login(text, text) to anon;

create or replace function public.account_me(p_token text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  return public.account_token_nick(p_token);
end;
$$;
revoke all on function public.account_me(text) from public;
grant execute on function public.account_me(text) to anon;

create or replace function public.account_logout(p_token text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  delete from public.account_tokens
   where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
end;
$$;
revoke all on function public.account_logout(text) from public;
grant execute on function public.account_logout(text) to anon;

-- token overload of the 환생 ranking submit (same rules as the password version)
-- an older function with the same argument types but other parameter names blocks
-- `create or replace`, so drop that exact signature first
drop function if exists public.submit_rebirth_rank(text, int, int, int);
create or replace function public.submit_rebirth_rank(
  p_token text, p_best_stage int, p_rebirths int, p_codex int)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_nick text := public.account_token_nick(p_token);
begin
  if p_best_stage is null or p_best_stage not between 1 and 999
     or p_rebirths   is null or p_rebirths   not between 0 and 100000
     or p_codex      is null or p_codex      not between 0 and 42 then
    raise exception 'rebirth rank out of range' using errcode = '23514';
  end if;

  insert into public.rebirth_rankings as t (nickname, best_stage, rebirths, codex, updated_at)
  values (v_nick, p_best_stage, p_rebirths, p_codex, now())
  on conflict (nickname) do update
    set best_stage = case when excluded.best_stage > t.best_stage
                            or (excluded.best_stage = t.best_stage and excluded.rebirths < t.rebirths)
                          then excluded.best_stage else t.best_stage end,
        rebirths   = case when excluded.best_stage > t.best_stage
                            or (excluded.best_stage = t.best_stage and excluded.rebirths < t.rebirths)
                          then excluded.rebirths else t.rebirths end,
        codex      = greatest(t.codex, excluded.codex),
        updated_at = case when excluded.best_stage > t.best_stage
                            or (excluded.best_stage = t.best_stage and excluded.rebirths < t.rebirths)
                            or excluded.codex > t.codex
                          then now() else t.updated_at end;
end;
$$;
revoke all on function public.submit_rebirth_rank(text, int, int, int) from public;
grant execute on function public.submit_rebirth_rank(text, int, int, int) to anon;

-- token overload of the 스피드런 ranking submit
drop function if exists public.submit_speedrun_rank(text, int, int, int, text, int, text, text, int);
create or replace function public.submit_speedrun_rank(
  p_token text, p_clear_seconds int, p_destroys int, p_best_level int,
  p_best_rarity text, p_pulls int, p_clear_weapon text, p_clear_rarity text, p_clear_level int)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_nick text := public.account_token_nick(p_token);
begin
  insert into public.rankings
    (nickname, clear_seconds, destroys, best_level, best_rarity, pulls, clear_weapon, clear_rarity, clear_level)
  values
    (v_nick, p_clear_seconds, p_destroys, p_best_level, p_best_rarity, p_pulls, p_clear_weapon, p_clear_rarity, p_clear_level);
end;
$$;
revoke all on function public.submit_speedrun_rank(text, int, int, int, text, int, text, text, int) from public;
grant execute on function public.submit_speedrun_rank(text, int, int, int, text, int, text, text, int) to anon;

notify pgrst, 'reload schema';
