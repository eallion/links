-- EdgeOne Links schema and server-only SQL functions.
-- Idempotent: safe to apply on every deployment.

create table if not exists public.site_settings (
  id smallint primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into public.site_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.links (
  id text primary key,
  title text not null,
  author text not null default '',
  protocol text not null default 'https://',
  url text not null,
  description text not null default '',
  avatar_type text not null default 'gravatar'
    check (avatar_type in ('gravatar', 'url', 'blob')),
  avatar text not null default '',
  avatar_url text not null default '',
  favicon text not null default '',
  status text not null default 'active'
    check (status in ('active', 'hidden')),
  pinned boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists links_public_order_idx
  on public.links (status, pinned desc, sort_order);
create index if not exists links_url_key_idx
  on public.links ((rtrim(lower(regexp_replace(btrim(url), '^https?://', '')), '/')));

create table if not exists public.unions (
  id text primary key,
  name text not null,
  official_url text not null default '',
  url text not null,
  website_icon text not null default '',
  description text not null default '',
  icon_type text not null default 'url'
    check (icon_type in ('url', 'blob')),
  icon_light text not null default '',
  icon_dark text not null default '',
  status text not null default 'active'
    check (status in ('active', 'hidden')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists unions_public_order_idx
  on public.unions (status, sort_order);

create table if not exists public.link_health (
  link_id text primary key references public.links(id) on delete cascade,
  status text not null default 'unknown',
  http_alive boolean not null default false,
  http_status integer not null default 0,
  http_error text,
  http_latency_ms integer,
  ssl_valid boolean not null default false,
  ssl_days integer,
  ssl_error text,
  ssl_issuer text,
  ssl_valid_to timestamptz,
  domain_expires_at timestamptz,
  domain_days integer,
  domain_error text,
  domain_checked_at timestamptz,
  checked_at timestamptz not null default now()
);

-- Server-only access. Browser clients never receive database keys.
alter table public.site_settings enable row level security;
alter table public.links enable row level security;
alter table public.unions enable row level security;
alter table public.link_health enable row level security;

revoke all on table
  public.site_settings, public.links, public.unions, public.link_health
  from anon, authenticated, public;

grant usage on schema public to service_role;
grant select, insert, update, delete on table
  public.site_settings, public.links, public.unions, public.link_health
  to service_role;

create or replace function public.get_public_data(p_category text default 'all')
returns jsonb
language sql
stable
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'settings', (
      select jsonb_build_object(
        'siteTitle', coalesce(nullif(data->>'siteTitle', ''), '友情链接'),
        'siteDescription', coalesce(data->>'siteDescription', ''),
        'favicon', coalesce(data->>'favicon', ''),
        'gravatarMirror', coalesce(nullif(data->>'gravatarMirror', ''), 'weavatar.com'),
        'shuffleEnabled', coalesce(nullif(data->>'shuffleEnabled', '')::boolean, true),
        'updatedAt', (extract(epoch from updated_at) * 1000)::bigint
      ) from public.site_settings where id = 1
    ),
    'links', case when p_category = 'unions' then null else coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id,
        'title', l.title,
        'author', l.author,
        'protocol', l.protocol,
        'url', l.url,
        'description', l.description,
        'avatarType', l.avatar_type,
        'avatar', l.avatar,
        'avatarUrl', l.avatar_url,
        'favicon', l.favicon,
        'status', l.status,
        'pinned', l.pinned,
        'order', l.sort_order,
        'health', case when h.link_id is null then null else jsonb_build_object(
          'status', h.status,
          'httpCode', h.http_status,
          'sslValid', h.ssl_valid,
          'sslDays', h.ssl_days,
          'domainDays', h.domain_days,
          'checkedAt', (extract(epoch from h.checked_at) * 1000)::bigint
        ) end
      ) order by l.pinned desc, l.sort_order asc, l.created_at asc)
      from public.links l
      left join public.link_health h on h.link_id = l.id
      where l.status = 'active'
    ), '[]'::jsonb) end,
    'unions', case when p_category = 'links' then null else coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', u.id,
        'name', u.name,
        'officialUrl', u.official_url,
        'url', u.url,
        'websiteIcon', u.website_icon,
        'description', u.description,
        'iconType', u.icon_type,
        'iconLight', u.icon_light,
        'iconDark', u.icon_dark,
        'status', u.status,
        'order', u.sort_order
      ) order by u.sort_order asc, u.created_at asc)
      from public.unions u
      where u.status <> 'hidden'
    ), '[]'::jsonb) end
  );
$$;

create or replace function public.get_admin_stats()
returns jsonb
language sql
stable
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'links', jsonb_build_object(
      'active', (select count(*) from public.links where status = 'active'),
      'total', (select count(*) from public.links)
    ),
    'unions', (select count(*) from public.unions),
    'timestamp', (extract(epoch from now()) * 1000)::bigint
  );
$$;

create or replace function public.get_health_overview()
returns jsonb
language sql
stable
set search_path = pg_catalog, public
as $$
  with joined as (
    select l.id, l.status as link_status, h.*
    from public.links l
    left join public.link_health h on h.link_id = l.id
  )
  select jsonb_build_object(
    'stats', (
      select jsonb_build_object(
        'total', count(*),
        'healthy', count(*) filter (where status = 'healthy'),
        'warning', count(*) filter (where status = 'warning'),
        'error', count(*) filter (where status = 'error'),
        'unknown', count(*) filter (where status is null or status = 'unknown')
      ) from joined
    ),
    'health', coalesce((
      select jsonb_object_agg(id, jsonb_build_object(
        'status', coalesce(status, 'unknown'),
        'http', jsonb_build_object(
          'alive', coalesce(http_alive, false),
          'statusCode', coalesce(http_status, 0),
          'error', http_error,
          'latency', http_latency_ms
        ),
        'ssl', case when ssl_valid or ssl_error is not null then jsonb_build_object(
          'valid', coalesce(ssl_valid, false),
          'daysRemaining', coalesce(ssl_days, 0),
          'error', ssl_error,
          'issuer', ssl_issuer,
          'validTo', case when ssl_valid_to is null then null else (extract(epoch from ssl_valid_to) * 1000)::bigint end
        ) else null end,
        'domain', case when domain_expires_at is not null or domain_days is not null or domain_error is not null then jsonb_build_object(
          'expiresAt', case when domain_expires_at is null then null else (extract(epoch from domain_expires_at) * 1000)::bigint end,
          'daysRemaining', domain_days,
          'error', domain_error,
          'checkedAt', case when domain_checked_at is null then null else (extract(epoch from domain_checked_at) * 1000)::bigint end
        ) else null end,
        'checkedAt', case when checked_at is null then null else (extract(epoch from checked_at) * 1000)::bigint end
      )) from joined
    ), '{}'::jsonb)
  );
$$;

create or replace function public.list_admin_links(
  p_q text default '',
  p_status text default '',
  p_limit integer default 100,
  p_offset integer default 0
)
returns jsonb
language sql
stable
set search_path = pg_catalog, public
as $$
  with filtered as (
    select l.*
    from public.links l
    where (
      coalesce(btrim(p_q), '') = ''
      or l.title ilike '%' || btrim(p_q) || '%'
      or l.author ilike '%' || btrim(p_q) || '%'
      or l.url ilike '%' || btrim(p_q) || '%'
      or l.description ilike '%' || btrim(p_q) || '%'
    )
    and (coalesce(p_status, '') = '' or l.status = p_status)
  ),
  paged as (
    select * from filtered
    order by pinned desc, sort_order asc, created_at asc
    limit least(greatest(coalesce(p_limit, 100), 1), 500)
    offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'title', title,
        'author', author,
        'protocol', protocol,
        'url', url,
        'description', description,
        'avatarType', avatar_type,
        'avatar', avatar,
        'avatarUrl', avatar_url,
        'favicon', favicon,
        'status', status,
        'pinned', pinned,
        'order', sort_order,
        'createdAt', (extract(epoch from created_at) * 1000)::bigint,
        'updatedAt', (extract(epoch from updated_at) * 1000)::bigint
      ) order by pinned desc, sort_order asc, created_at asc)
      from paged
    ), '[]'::jsonb)
  );
$$;

create or replace function public.list_admin_unions(
  p_q text default '',
  p_limit integer default 100,
  p_offset integer default 0
)
returns jsonb
language sql
stable
set search_path = pg_catalog, public
as $$
  with filtered as (
    select u.*
    from public.unions u
    where (
      coalesce(btrim(p_q), '') = ''
      or u.name ilike '%' || btrim(p_q) || '%'
      or u.url ilike '%' || btrim(p_q) || '%'
      or u.official_url ilike '%' || btrim(p_q) || '%'
      or u.description ilike '%' || btrim(p_q) || '%'
    )
  ),
  paged as (
    select * from filtered
    order by sort_order asc, created_at asc
    limit least(greatest(coalesce(p_limit, 100), 1), 500)
    offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'unions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'name', name,
        'officialUrl', official_url,
        'url', url,
        'websiteIcon', website_icon,
        'description', description,
        'iconType', icon_type,
        'iconLight', icon_light,
        'iconDark', icon_dark,
        'status', status,
        'order', sort_order,
        'createdAt', (extract(epoch from created_at) * 1000)::bigint,
        'updatedAt', (extract(epoch from updated_at) * 1000)::bigint
      ) order by sort_order asc, created_at asc)
      from paged
    ), '[]'::jsonb)
  );
$$;

create or replace function public.upsert_health(p_items jsonb)
returns integer
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  item jsonb;
  v_link text;
  v_count integer := 0;
begin
  for item in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_link := item->>'linkId';
    if v_link is null or not exists (select 1 from public.links where id = v_link) then
      continue;
    end if;
    insert into public.link_health (
      link_id, status, http_alive, http_status, http_error, http_latency_ms,
      ssl_valid, ssl_days, ssl_error, ssl_issuer, ssl_valid_to,
      domain_expires_at, domain_days, domain_error, domain_checked_at, checked_at
    ) values (
      v_link,
      coalesce(item->>'status', 'unknown'),
      coalesce((item->>'httpAlive')::boolean, false),
      coalesce((item->>'httpStatus')::integer, 0),
      item->>'httpError',
      nullif(item->>'httpLatencyMs', '')::integer,
      coalesce((item->>'sslValid')::boolean, false),
      nullif(item->>'sslDays', '')::integer,
      item->>'sslError',
      item->>'sslIssuer',
      nullif(item->>'sslValidTo', '')::timestamptz,
      nullif(item->>'domainExpiresAt', '')::timestamptz,
      nullif(item->>'domainDays', '')::integer,
      item->>'domainError',
      nullif(item->>'domainCheckedAt', '')::timestamptz,
      coalesce(nullif(item->>'checkedAt', '')::timestamptz, now())
    )
    on conflict (link_id) do update set
      status = excluded.status,
      http_alive = excluded.http_alive,
      http_status = excluded.http_status,
      http_error = excluded.http_error,
      http_latency_ms = excluded.http_latency_ms,
      ssl_valid = excluded.ssl_valid,
      ssl_days = excluded.ssl_days,
      ssl_error = excluded.ssl_error,
      ssl_issuer = excluded.ssl_issuer,
      ssl_valid_to = excluded.ssl_valid_to,
      domain_expires_at = excluded.domain_expires_at,
      domain_days = excluded.domain_days,
      domain_error = excluded.domain_error,
      domain_checked_at = excluded.domain_checked_at,
      checked_at = excluded.checked_at;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.update_link_favicons(p_updates jsonb)
returns integer
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  item jsonb;
  v_count integer := 0;
begin
  for item in select value from jsonb_array_elements(coalesce(p_updates, '[]'::jsonb)) loop
    update public.links
      set favicon = coalesce(item->>'favicon', ''), updated_at = now()
      where id = item->>'id';
    if found then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end;
$$;

create or replace function public.update_union_icons(p_updates jsonb)
returns integer
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  item jsonb;
  v_count integer := 0;
begin
  for item in select value from jsonb_array_elements(coalesce(p_updates, '[]'::jsonb)) loop
    update public.unions
      set website_icon = coalesce(item->>'websiteIcon', website_icon), updated_at = now()
      where id = item->>'id';
    if found then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end;
$$;

create or replace function public.import_links(p_links jsonb, p_mode text default 'merge')
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  item jsonb;
  existing_id text;
  v_added integer := 0;
  v_updated integer := 0;
  v_url_key text;
begin
  if coalesce(p_mode, 'merge') = 'replace' then
    delete from public.links;
  end if;
  for item in select value from jsonb_array_elements(coalesce(p_links, '[]'::jsonb)) loop
    v_url_key := rtrim(lower(regexp_replace(btrim(coalesce(item->>'url', '')), '^https?://', '')), '/');
    existing_id := null;
    if coalesce(p_mode, 'merge') <> 'replace' then
      select l.id into existing_id
        from public.links l
        where l.id = item->>'id'
           or rtrim(lower(regexp_replace(btrim(l.url), '^https?://', '')), '/') = v_url_key
        order by case when l.id = item->>'id' then 0 else 1 end
        limit 1;
    end if;
    if existing_id is not null then
      update public.links set
        title = coalesce(item->>'title', title),
        author = coalesce(item->>'author', author),
        protocol = coalesce(item->>'protocol', protocol),
        url = coalesce(item->>'url', url),
        description = coalesce(item->>'description', description),
        avatar_type = coalesce(item->>'avatarType', avatar_type),
        avatar = coalesce(item->>'avatar', avatar),
        avatar_url = coalesce(item->>'avatarUrl', avatar_url),
        favicon = coalesce(item->>'favicon', favicon),
        status = coalesce(item->>'status', status),
        pinned = case when item ? 'pinned' then coalesce((item->>'pinned')::boolean, false) else pinned end,
        sort_order = coalesce(nullif(item->>'sortOrder', '')::integer, sort_order),
        updated_at = coalesce(nullif(item->>'updatedAt', '')::timestamptz, now())
        where id = existing_id;
      v_updated := v_updated + 1;
    else
      insert into public.links (
        id, title, author, protocol, url, description, avatar_type, avatar,
        avatar_url, favicon, status, pinned, sort_order, created_at, updated_at
      ) values (
        coalesce(nullif(item->>'id', ''), 'link-' || gen_random_uuid()::text),
        coalesce(item->>'title', ''),
        coalesce(item->>'author', ''),
        coalesce(item->>'protocol', 'https://'),
        coalesce(item->>'url', ''),
        coalesce(item->>'description', ''),
        coalesce(item->>'avatarType', 'gravatar'),
        coalesce(item->>'avatar', ''),
        coalesce(item->>'avatarUrl', ''),
        coalesce(item->>'favicon', ''),
        coalesce(item->>'status', 'active'),
        coalesce((item->>'pinned')::boolean, false),
        coalesce(nullif(item->>'sortOrder', '')::integer, 0),
        coalesce(nullif(item->>'createdAt', '')::timestamptz, now()),
        coalesce(nullif(item->>'updatedAt', '')::timestamptz, now())
      );
      v_added := v_added + 1;
    end if;
  end loop;
  return jsonb_build_object(
    'added', v_added,
    'updated', v_updated,
    'total', (select count(*) from public.links)
  );
end;
$$;

create or replace function public.import_unions(p_unions jsonb, p_mode text default 'merge')
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  item jsonb;
  existing_id text;
  v_added integer := 0;
  v_updated integer := 0;
  v_url_key text;
begin
  if coalesce(p_mode, 'merge') = 'replace' then
    delete from public.unions;
  end if;
  for item in select value from jsonb_array_elements(coalesce(p_unions, '[]'::jsonb)) loop
    v_url_key := rtrim(lower(regexp_replace(btrim(coalesce(nullif(item->>'url', ''), item->>'officialUrl', '')), '^https?://', '')), '/');
    existing_id := null;
    if coalesce(p_mode, 'merge') <> 'replace' then
      select u.id into existing_id
        from public.unions u
        where u.id = item->>'id'
           or rtrim(lower(regexp_replace(btrim(coalesce(nullif(u.url, ''), u.official_url, '')), '^https?://', '')), '/') = v_url_key
        order by case when u.id = item->>'id' then 0 else 1 end
        limit 1;
    end if;
    if existing_id is not null then
      update public.unions set
        name = coalesce(item->>'name', name),
        official_url = coalesce(item->>'officialUrl', official_url),
        url = coalesce(item->>'url', url),
        website_icon = coalesce(item->>'websiteIcon', website_icon),
        description = coalesce(item->>'description', description),
        icon_type = coalesce(item->>'iconType', icon_type),
        icon_light = coalesce(item->>'iconLight', icon_light),
        icon_dark = coalesce(item->>'iconDark', icon_dark),
        status = coalesce(item->>'status', status),
        sort_order = coalesce(nullif(item->>'sortOrder', '')::integer, sort_order),
        updated_at = coalesce(nullif(item->>'updatedAt', '')::timestamptz, now())
        where id = existing_id;
      v_updated := v_updated + 1;
    else
      insert into public.unions (
        id, name, official_url, url, website_icon, description, icon_type,
        icon_light, icon_dark, status, sort_order, created_at, updated_at
      ) values (
        coalesce(nullif(item->>'id', ''), 'union-' || gen_random_uuid()::text),
        coalesce(item->>'name', ''),
        coalesce(item->>'officialUrl', ''),
        coalesce(item->>'url', ''),
        coalesce(item->>'websiteIcon', ''),
        coalesce(item->>'description', ''),
        coalesce(item->>'iconType', 'url'),
        coalesce(item->>'iconLight', ''),
        coalesce(item->>'iconDark', ''),
        coalesce(item->>'status', 'active'),
        coalesce(nullif(item->>'sortOrder', '')::integer, 0),
        coalesce(nullif(item->>'createdAt', '')::timestamptz, now()),
        coalesce(nullif(item->>'updatedAt', '')::timestamptz, now())
      );
      v_added := v_added + 1;
    end if;
  end loop;
  return jsonb_build_object(
    'added', v_added,
    'updated', v_updated,
    'total', (select count(*) from public.unions)
  );
end;
$$;

create or replace function public.import_backup(p_payload jsonb, p_mode text default 'merge')
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_links jsonb;
  v_unions jsonb;
  v_health integer := 0;
begin
  v_links := public.import_links(coalesce(p_payload->'links', '[]'::jsonb), p_mode);
  v_unions := public.import_unions(coalesce(p_payload->'unions', '[]'::jsonb), p_mode);
  if p_payload ? 'settings' and jsonb_typeof(p_payload->'settings') = 'object' then
    update public.site_settings
      set data = coalesce(data, '{}'::jsonb) || (p_payload->'settings'),
          updated_at = now()
      where id = 1;
  end if;
  if p_payload ? 'health' and jsonb_typeof(p_payload->'health') = 'array' then
    v_health := public.upsert_health(p_payload->'health');
  end if;
  return jsonb_build_object('links', v_links, 'unions', v_unions, 'healthCount', v_health);
end;
$$;

revoke all on function public.get_public_data(text) from public, anon, authenticated;
revoke all on function public.get_admin_stats() from public, anon, authenticated;
revoke all on function public.get_health_overview() from public, anon, authenticated;
revoke all on function public.list_admin_links(text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.list_admin_unions(text, integer, integer) from public, anon, authenticated;
revoke all on function public.upsert_health(jsonb) from public, anon, authenticated;
revoke all on function public.update_link_favicons(jsonb) from public, anon, authenticated;
revoke all on function public.update_union_icons(jsonb) from public, anon, authenticated;
revoke all on function public.import_links(jsonb, text) from public, anon, authenticated;
revoke all on function public.import_unions(jsonb, text) from public, anon, authenticated;
revoke all on function public.import_backup(jsonb, text) from public, anon, authenticated;

grant execute on function public.get_public_data(text) to service_role;
grant execute on function public.get_admin_stats() to service_role;
grant execute on function public.get_health_overview() to service_role;
grant execute on function public.list_admin_links(text, text, integer, integer) to service_role;
grant execute on function public.list_admin_unions(text, integer, integer) to service_role;
grant execute on function public.upsert_health(jsonb) to service_role;
grant execute on function public.update_link_favicons(jsonb) to service_role;
grant execute on function public.update_union_icons(jsonb) to service_role;
grant execute on function public.import_links(jsonb, text) to service_role;
grant execute on function public.import_unions(jsonb, text) to service_role;
grant execute on function public.import_backup(jsonb, text) to service_role;
