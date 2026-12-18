-- Account system: multi-account login, roles, TOTP 2FA, passkeys.
-- Idempotent: safe to apply on every deployment.

create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(),
  username text not null,
  password_hash text not null default '',
  role text not null default 'user' check (role in ('admin', 'user')),
  auth_version integer not null default 1,
  totp_secret text not null default '',
  totp_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists accounts_username_lower_idx
  on public.accounts (lower(username));

create table if not exists public.passkeys (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  credential_id text not null unique,
  public_key text not null,
  counter bigint not null default 0,
  transports jsonb not null default '[]'::jsonb,
  device_type text not null default 'singleDevice',
  backed_up boolean not null default false,
  name text not null default 'Passkey',
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index if not exists passkeys_account_id_idx
  on public.passkeys (account_id);

alter table public.accounts enable row level security;
alter table public.passkeys enable row level security;

revoke all on table public.accounts, public.passkeys
  from anon, authenticated, public;

grant usage on schema public to service_role;
grant select, insert, update, delete on table public.accounts, public.passkeys
  to service_role;

create or replace function public.get_account_by_username(p_username text)
returns jsonb
language sql
stable
set search_path = pg_catalog, public
as $$
  select to_jsonb(a)
  from public.accounts a
  where lower(a.username) = lower(btrim(coalesce(p_username, '')))
  limit 1;
$$;

create or replace function public.register_account(
  p_username text,
  p_password_hash text,
  p_registration_enabled boolean default false
)
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_count integer;
  v_role text;
  v_id uuid;
  v_username text := btrim(coalesce(p_username, ''));
begin
  perform pg_advisory_xact_lock(731984);
  select count(*) into v_count from public.accounts;
  if v_count > 0 and not coalesce(p_registration_enabled, false) then
    return jsonb_build_object('ok', false, 'error', 'REGISTRATION_CLOSED');
  end if;
  if exists (select 1 from public.accounts where lower(username) = lower(v_username)) then
    return jsonb_build_object('ok', false, 'error', 'USERNAME_TAKEN');
  end if;
  v_role := case when v_count = 0 then 'admin' else 'user' end;
  insert into public.accounts (username, password_hash, role)
    values (v_username, p_password_hash, v_role)
    returning id into v_id;
  return jsonb_build_object(
    'ok', true,
    'account', jsonb_build_object(
      'id', v_id,
      'username', v_username,
      'role', v_role,
      'auth_version', 1,
      'totp_enabled', false
    )
  );
end;
$$;

revoke all on function public.get_account_by_username(text) from public, anon, authenticated;
revoke all on function public.register_account(text, text, boolean) from public, anon, authenticated;
grant execute on function public.get_account_by_username(text) to service_role;
grant execute on function public.register_account(text, text, boolean) to service_role;

-- Migrate the legacy single administrator hash into the first account.
insert into public.accounts (username, password_hash, role)
select 'admin', data->>'adminPasswordHash', 'admin'
from public.site_settings
where id = 1
  and coalesce(data->>'adminPasswordHash', '') <> ''
  and not exists (select 1 from public.accounts)
on conflict do nothing;

update public.site_settings
set data = data - 'adminPasswordHash', updated_at = now()
where id = 1 and data ? 'adminPasswordHash';
