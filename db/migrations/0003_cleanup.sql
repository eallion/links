-- Storage cleanup helpers and legacy default mirror normalization.
-- Idempotent: safe to apply on every deployment.

update public.site_settings
set data = jsonb_set(data, '{gravatarMirror}', '"weavatar.com"'::jsonb),
    updated_at = now()
where id = 1
  and data->>'gravatarMirror' = 'gravatar.bluecdn.com';

create or replace function public.cleanup_orphans(p_execute boolean default false)
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_health_count integer;
  v_passkey_count integer;
  v_health_removed integer := 0;
  v_passkey_removed integer := 0;
begin
  select count(*) into v_health_count
    from public.link_health h
    where not exists (select 1 from public.links l where l.id = h.link_id);
  select count(*) into v_passkey_count
    from public.passkeys p
    where not exists (select 1 from public.accounts a where a.id = p.account_id);

  if coalesce(p_execute, false) then
    delete from public.link_health h
      where not exists (select 1 from public.links l where l.id = h.link_id);
    get diagnostics v_health_removed = row_count;
    delete from public.passkeys p
      where not exists (select 1 from public.accounts a where a.id = p.account_id);
    get diagnostics v_passkey_removed = row_count;
  end if;

  return jsonb_build_object(
    'health', case when coalesce(p_execute, false) then v_health_removed else v_health_count end,
    'passkeys', case when coalesce(p_execute, false) then v_passkey_removed else v_passkey_count end
  );
end;
$$;

revoke all on function public.cleanup_orphans(boolean) from public, anon, authenticated;
grant execute on function public.cleanup_orphans(boolean) to service_role;
