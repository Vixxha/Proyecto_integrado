begin;

-- The seven numbered planning territories are listed in the municipal PRC.
-- Keep the previous sector keys and all registrations as historical records.
insert into public.navidad_sectors (id, name, is_demo)
select 'territorio-' || n, 'Territorio ' || n, false
from generate_series(1, 7) as n
on conflict (id) do nothing;

create table public.navidad_roles (
  role text primary key,
  rank integer not null check (rank >= 0)
);

create table public.navidad_role_permissions (
  role text not null references public.navidad_roles(role),
  permission text not null,
  primary key (role, permission)
);

insert into public.navidad_roles values
  ('SUPER_ADMIN', 100), ('SUPERVISOR_MUNI', 50), ('REPRESENTANTE_JJVV', 10),
  ('admin', 0), ('operator', 0), ('viewer', 0);

insert into public.navidad_role_permissions
select role, unnest(case role
  when 'SUPER_ADMIN' then array['read','register','assign','deliver','review','buy','report','create_users']
  when 'SUPERVISOR_MUNI' then array['read','register','assign','deliver','review','buy','report','create_users']
  when 'REPRESENTANTE_JJVV' then array['read','register','deliver','subsidy']
  when 'viewer' then array['read']
  else array['read','register','assign','deliver']
end)
from public.navidad_roles;

alter table public.navidad_roles enable row level security;
alter table public.navidad_role_permissions enable row level security;
revoke all on public.navidad_roles, public.navidad_role_permissions from public, anon, authenticated;

alter table public.navidad_staff
  drop constraint navidad_staff_role_check,
  add foreign key (role) references public.navidad_roles(role),
  add column territory_id text references public.navidad_sectors(id),
  add column display_name text,
  add column must_change_password boolean not null default false,
  add column password_min_iat bigint,
  add check (role <> 'REPRESENTANTE_JJVV' or territory_id is not null);

create function public.navidad_allowed(permission_name text, target_territory text default null)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.navidad_staff s
    join public.navidad_role_permissions p using (role)
    where s.user_id = (select auth.uid())
      and not s.must_change_password
      and (s.password_min_iat is null or coalesce((auth.jwt()->>'iat')::bigint, 0) >= s.password_min_iat)
      and p.permission = permission_name
      and (target_territory is null or s.territory_id is null or s.territory_id = target_territory)
  )
$$;
revoke all on function public.navidad_allowed(text,text) from public, anon;
grant execute on function public.navidad_allowed(text,text) to authenticated;

create function public.navidad_current_territory() returns text
language sql stable security definer set search_path = '' as $$
  select territory_id from public.navidad_staff where user_id = (select auth.uid())
$$;
revoke all on function public.navidad_current_territory() from public, anon;
grant execute on function public.navidad_current_territory() to authenticated;

create function public.navidad_access()
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'role', s.role, 'territory', s.territory_id, 'mustChangePassword', s.must_change_password,
    'mustReauthenticate', s.password_min_iat is not null and coalesce((auth.jwt()->>'iat')::bigint, 0) < s.password_min_iat,
    'permissions', case when not public.navidad_allowed('read') then '[]'::jsonb else
      coalesce((select jsonb_agg(p.permission order by p.permission)
        from public.navidad_role_permissions p where p.role = s.role), '[]'::jsonb) end,
    'creatableRoles', case when not public.navidad_allowed('create_users') then '[]'::jsonb else
      coalesce((select jsonb_agg(r.role order by r.rank desc)
        from public.navidad_roles r
        where r.rank > 0 and (r.rank < actor.rank or (s.role = 'SUPER_ADMIN' and r.rank = actor.rank))), '[]'::jsonb) end
  )
  from public.navidad_staff s join public.navidad_roles actor using (role)
  where s.user_id = (select auth.uid())
$$;
revoke all on function public.navidad_access() from public, anon;
grant execute on function public.navidad_access() to authenticated;

create table public.navidad_audit (
  id bigint generated always as identity primary key,
  happened_at timestamptz not null default clock_timestamp(),
  actor_id uuid,
  action text not null,
  campaign_id text,
  territory_id text
);
alter table public.navidad_audit enable row level security;
revoke all on public.navidad_audit from public, anon, authenticated, service_role;
create index navidad_audit_campaign_cursor_idx on public.navidad_audit(campaign_id, id desc);

create function public.navidad_protect_audit() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'La auditoría es de solo inserción.';
end
$$;
create trigger navidad_audit_immutable before update or delete or truncate on public.navidad_audit
for each statement execute function public.navidad_protect_audit();
revoke all on function public.navidad_protect_audit() from public, anon, authenticated;

create function public.navidad_add_staff(actor uuid, new_user uuid, new_role text, new_territory text, new_name text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.navidad_staff s
    join public.navidad_role_permissions p on p.role = s.role and p.permission = 'create_users'
    join public.navidad_roles a on a.role = s.role
    join public.navidad_roles r on r.role = new_role
    where s.user_id = actor and not s.must_change_password
      and r.rank > 0 and (r.rank < a.rank or (s.role = 'SUPER_ADMIN' and r.rank = a.rank))
      and (s.territory_id is null or s.territory_id = new_territory)
  ) then raise exception 'No tienes permiso para crear ese perfil.' using errcode = '42501'; end if;
  if (new_role = 'REPRESENTANTE_JJVV') <> (new_territory is not null)
     or (new_territory is not null and not exists (
       select 1 from public.navidad_sectors t where t.id = new_territory and not t.is_demo
     ))
     or coalesce(length(btrim(new_name)), 0) not between 1 and 160 then
    raise exception 'Revisa el nombre y territorio del perfil.';
  end if;
  insert into public.navidad_staff(user_id, role, territory_id, display_name, must_change_password)
  values (new_user, new_role, new_territory, btrim(new_name), true);
  insert into public.navidad_audit(actor_id, action, territory_id) values (actor, 'USUARIO_CREADO', new_territory);
end
$$;
revoke all on function public.navidad_add_staff(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.navidad_add_staff(uuid,uuid,text,text,text) to service_role;

create function public.navidad_finish_first_password(actor uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.navidad_staff set must_change_password = false,
    password_min_iat = floor(extract(epoch from clock_timestamp()))::bigint + 1
  where user_id = actor and must_change_password;
  if found then
    insert into public.navidad_audit(actor_id, action) values (actor, 'CONTRASENA_INICIAL_CAMBIADA');
  end if;
end
$$;
revoke all on function public.navidad_finish_first_password(uuid) from public, anon, authenticated;
grant execute on function public.navidad_finish_first_password(uuid) to service_role;

-- Policies read the role from the current database using the verified JWT subject.
alter policy navidad_campaigns_staff_read on public.navidad_campaigns using ((select public.navidad_allowed('read')));
alter policy navidad_sectors_staff_read on public.navidad_sectors using ((select public.navidad_allowed('read')));
alter policy navidad_children_staff_read on public.navidad_children using (exists (
  select 1 from public.navidad_registrations r where r.child_id = id
));
alter policy navidad_registrations_staff_read on public.navidad_registrations using (
  (select public.navidad_allowed('read'))
  and ((select public.navidad_current_territory()) is null or sector_id = (select public.navidad_current_territory()))
);
alter policy navidad_gifts_staff_read on public.navidad_gifts using (
  (select public.navidad_allowed('read'))
  and ((select public.navidad_current_territory()) is null or sector_id = (select public.navidad_current_territory()))
);

commit;
