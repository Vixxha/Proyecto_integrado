begin;

alter table public.navidad_children
  add column document_type text check (document_type in ('RUT','IPE')),
  add column document_number text,
  add unique (document_type, document_number),
  add check ((document_type is null) = (document_number is null));

alter table public.navidad_registrations
  add column if not exists tutor_run text,
  add column if not exists tutor_without_run boolean not null default false,
  add check (not tutor_without_run or tutor_run is null);
alter table public.navidad_gifts add column subsidiary_reason text;

create table public.navidad_observations (
  id bigint generated always as identity primary key,
  campaign_id text not null references public.navidad_campaigns(id),
  child_id text not null references public.navidad_children(id),
  territory_id text not null references public.navidad_sectors(id),
  guardian text not null,
  tutor_run text,
  tutor_without_run boolean not null,
  phone text not null default '',
  address text not null default '',
  reason text not null check (length(btrim(reason)) between 1 and 1000),
  status text not null default 'OBSERVADO' check (status in ('OBSERVADO','REVISADO')),
  created_at timestamptz not null default now(),
  created_by uuid not null,
  review_note text,
  reviewed_at timestamptz,
  reviewed_by uuid,
  unique (campaign_id, child_id, territory_id)
);
create index navidad_observations_queue_idx on public.navidad_observations(campaign_id, territory_id, id desc);

create table public.navidad_purchases (
  id bigint generated always as identity primary key,
  campaign_id text not null references public.navidad_campaigns(id),
  territory_id text not null references public.navidad_sectors(id),
  reference text not null check (length(btrim(reference)) between 1 and 120),
  purchased_on date not null,
  quantity integer not null check (quantity > 0),
  created_by uuid not null,
  unique (campaign_id, territory_id, reference)
);

create table public.navidad_municipal_changes (
  campaign_id text not null references public.navidad_campaigns(id),
  territory_id text not null references public.navidad_sectors(id),
  changed_at timestamptz not null default clock_timestamp(),
  primary key (campaign_id, territory_id)
);

alter table public.navidad_observations enable row level security;
alter table public.navidad_purchases enable row level security;
alter table public.navidad_municipal_changes enable row level security;
revoke all on public.navidad_observations, public.navidad_purchases, public.navidad_municipal_changes from public, anon, authenticated;
grant select on public.navidad_observations, public.navidad_purchases, public.navidad_municipal_changes to authenticated;
create policy navidad_observations_read on public.navidad_observations for select to authenticated
  using (public.navidad_allowed('read', territory_id));
create policy navidad_purchases_read on public.navidad_purchases for select to authenticated
  using (public.navidad_allowed('read', territory_id));
create policy navidad_municipal_changes_read on public.navidad_municipal_changes for select to authenticated
  using (public.navidad_allowed('read', territory_id));
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables) then
    alter publication supabase_realtime add table public.navidad_municipal_changes;
  end if;
end $$;

create function public.navidad_event(event_name text, campaign text, territory text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.navidad_audit(actor_id, action, campaign_id, territory_id)
  values ((select auth.uid()), event_name, campaign, territory);
  if campaign is not null and territory is not null then
    insert into public.navidad_municipal_changes(campaign_id, territory_id)
    values (campaign, territory)
    on conflict (campaign_id, territory_id) do update set changed_at = clock_timestamp();
  end if;
end
$$;
revoke all on function public.navidad_event(text,text,text) from public, anon, authenticated;

create function public.navidad_run(raw text) returns text
language plpgsql immutable set search_path = '' as $$
declare cleaned text := upper(regexp_replace(coalesce(raw, ''), '[.[:space:]-]', '', 'g'));
  digits text;
  result integer;
begin
  if cleaned !~ '^[0-9]{1,8}[0-9K]$' then return null; end if;
  digits := ltrim(left(cleaned, -1), '0');
  if digits = '' then return null; end if;
  select (11 - sum(substring(reverse(digits), i, 1)::integer * (2 + (i - 1) % 6))::integer % 11) % 11
  into result from generate_series(1, length(digits)) i;
  if right(cleaned, 1) <> (case when result = 10 then 'K' else result::text end) then return null; end if;
  return digits || '-' || right(cleaned, 1);
end
$$;
revoke all on function public.navidad_run(text) from public, anon, authenticated;

create function public.navidad_register_beneficiary(
  campaign text, territory text, id_type text, identity_number text, full_name text,
  birth date, guardian_name text, guardian_run text, guardian_without_run boolean, phone_number text, home_address text,
  duplicate_reason text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  normalized text;
  tutor text;
  child_key text;
  existing public.navidad_children;
begin
  if not public.navidad_allowed('register', territory) then raise exception 'No tienes acceso a ese territorio.' using errcode = '42501'; end if;
  if not exists (select 1 from public.navidad_sectors where id = territory and not is_demo) then
    raise exception 'Selecciona un territorio municipal.';
  end if;
  if id_type = 'RUT' then normalized := public.navidad_run(identity_number);
  elsif id_type = 'IPE' then
    normalized := regexp_replace(coalesce(identity_number, ''), '[.[:space:]-]', '', 'g');
    if normalized !~ '^[0-9]{6,12}$' then normalized := null; end if;
  end if;
  if normalized is null then raise exception 'El RUT o IPE no es válido.'; end if;
  if coalesce(btrim(guardian_run), '') <> '' then
    tutor := public.navidad_run(guardian_run);
    if tutor is null then raise exception 'El RUN del tutor no es válido.'; end if;
  end if;
  if guardian_without_run is null or guardian_without_run <> (tutor is null) then
    raise exception 'Ingresa el RUN del tutor o confirma que el tutor no tiene RUN.';
  end if;
  if coalesce(length(btrim(full_name)), 0) not between 1 and 160
     or coalesce(length(btrim(guardian_name)), 0) not between 1 and 160
     or length(coalesce(phone_number,'')) > 40 or length(coalesce(home_address,'')) > 240
     or birth is null or campaign !~ '^20[0-9]{2}$'
     or birth < make_date(campaign::integer - 15, 1, 1) or birth > make_date(campaign::integer, 12, 31) then
    raise exception 'Revisa los datos de la inscripción.';
  end if;
  child_key := id_type || ':' || normalized;
  perform pg_advisory_xact_lock(hashtextextended(child_key, 0));

  select * into existing from public.navidad_children c
  where (c.document_type = id_type and c.document_number = normalized) or c.id = child_key;
  if not found and id_type = 'RUT' then
    select * into existing from public.navidad_children c
    where c.document_type is null and c.id in (normalized, replace(normalized, '-', ''));
  end if;
  if existing.id is not null then
    if lower(existing.name) is distinct from lower(btrim(full_name)) or existing.birth_date is distinct from birth then
      raise exception 'La identidad ya fue registrada con otros datos. Solicita revisión municipal.';
    end if;
    child_key := existing.id;
    update public.navidad_children set document_type = id_type, document_number = normalized where id = child_key and document_type is null;
  else
    insert into public.navidad_children(id, name, birth_date, is_demo, document_type, document_number)
    values (child_key, btrim(full_name), birth, false, id_type, normalized);
  end if;

  if exists (select 1 from public.navidad_registrations where campaign_id = campaign and child_id = child_key and sector_id = territory)
     or exists (select 1 from public.navidad_observations where campaign_id = campaign and child_id = child_key and territory_id = territory) then
    raise exception 'Ya existe una inscripción para ese territorio y campaña.';
  end if;
  if exists (select 1 from public.navidad_registrations where campaign_id = campaign and child_id = child_key) then
    if coalesce(length(btrim(duplicate_reason)), 0) not between 1 and 1000 then
      raise exception 'Ya existe una inscripción en otro territorio. Ingresa una justificación.';
    end if;
    insert into public.navidad_observations(campaign_id, child_id, territory_id, guardian, tutor_run, tutor_without_run, phone, address, reason, created_by)
    values (campaign, child_key, territory, btrim(guardian_name), tutor, guardian_without_run, btrim(coalesce(phone_number,'')),
      btrim(coalesce(home_address,'')), btrim(duplicate_reason), auth.uid());
    perform public.navidad_event('INSCRIPCION_OBSERVADA', campaign, territory);
    return 'OBSERVADO';
  end if;

  insert into public.navidad_registrations(campaign_id, child_id, sector_id, guardian, tutor_run, tutor_without_run, phone, address)
  values (campaign, child_key, territory, btrim(guardian_name), tutor, guardian_without_run, btrim(coalesce(phone_number,'')), btrim(coalesce(home_address,'')));
  perform public.navidad_event('INSCRIPCION_REGISTRADA', campaign, territory);
  return 'INSCRITO';
end
$$;
revoke all on function public.navidad_register_beneficiary(text,text,text,text,text,date,text,text,boolean,text,text,text) from public, anon;
grant execute on function public.navidad_register_beneficiary(text,text,text,text,text,date,text,text,boolean,text,text,text) to authenticated;

create function public.navidad_observations_page(campaign text, territory text, page_index integer, reviewed boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  with visible as materialized (
    select o.id, c.name as beneficiary, o.territory_id as territory, o.reason, o.status,
      o.created_at as created, o.review_note as "reviewNote"
    from public.navidad_observations o join public.navidad_children c on c.id = o.child_id
    where o.campaign_id = campaign and (territory is null or o.territory_id = territory)
      and o.status = case when reviewed then 'REVISADO' else 'OBSERVADO' end
      and public.navidad_allowed('read', o.territory_id)
  )
  select jsonb_build_object('total', (select count(*) from visible), 'records',
    coalesce((select jsonb_agg(p order by p.id desc) from (
      select * from visible order by id desc limit 15 offset greatest(0, least(page_index, 10000)) * 15
    ) p), '[]'))
$$;
revoke all on function public.navidad_observations_page(text,text,integer,boolean) from public, anon;
grant execute on function public.navidad_observations_page(text,text,integer,boolean) to authenticated;

create function public.navidad_review_observation(observation_id bigint, note text)
returns void language plpgsql security definer set search_path = '' as $$
declare reviewed public.navidad_observations;
begin
  if coalesce(length(btrim(note)), 0) not between 1 and 1000 then raise exception 'Ingresa el resultado de la revisión.'; end if;
  update public.navidad_observations set status = 'REVISADO', review_note = btrim(note), reviewed_at = now(), reviewed_by = auth.uid()
  where id = observation_id and status = 'OBSERVADO' and public.navidad_allowed('review', territory_id)
  returning * into reviewed;
  if not found then raise exception 'La observación no está disponible para revisión.' using errcode = '42501'; end if;
  perform public.navidad_event('OBSERVACION_REVISADA', reviewed.campaign_id, reviewed.territory_id);
end
$$;
revoke all on function public.navidad_review_observation(bigint,text) from public, anon;
grant execute on function public.navidad_review_observation(bigint,text) to authenticated;

create function public.navidad_record_purchase(campaign text, territory text, order_reference text, purchase_date date, units integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.navidad_allowed('buy', territory) then raise exception 'No puedes registrar compras en este territorio.' using errcode = '42501'; end if;
  if purchase_date is null or units is null or units < 1 or coalesce(length(btrim(order_reference)),0) not between 1 and 120
     or not exists (select 1 from public.navidad_sectors where id = territory and not is_demo) then
    raise exception 'Revisa la fecha, referencia, territorio y cantidad de la compra.';
  end if;
  insert into public.navidad_purchases(campaign_id, territory_id, reference, purchased_on, quantity, created_by)
  values (campaign, territory, btrim(order_reference), purchase_date, units, auth.uid());
  perform public.navidad_event('COMPRA_REGISTRADA', campaign, territory);
end
$$;
revoke all on function public.navidad_record_purchase(text,text,text,date,integer) from public, anon;
grant execute on function public.navidad_record_purchase(text,text,text,date,integer) to authenticated;

-- Preserve the original RPC contracts for existing callers while blocking direct writes.
alter function public.navidad_register_child(text,text,text,text,date,text,text,text) rename to navidad_register_legacy;
alter function public.navidad_assign_gift(text,text,text) rename to navidad_assign_internal;
alter function public.navidad_deliver_gift(text,text,date) rename to navidad_deliver_internal;
revoke all on function public.navidad_register_legacy(text,text,text,text,date,text,text,text) from authenticated;
revoke all on function public.navidad_assign_internal(text,text,text) from authenticated;
revoke all on function public.navidad_deliver_internal(text,text,date) from authenticated;
revoke insert on public.navidad_children, public.navidad_registrations, public.navidad_gifts from authenticated;
revoke update (delivered_at, recipient, delivered_by) on public.navidad_gifts from authenticated;

create function public.navidad_register_child(p_campaign text,p_sector text,p_child_id text,p_name text,p_birth_date date,p_guardian text,p_phone text default '',p_address text default '')
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.navidad_allowed('register', p_sector) or not exists (
    select 1 from public.navidad_staff s join public.navidad_roles r using (role) where s.user_id = auth.uid() and r.rank = 0
  ) or not exists (select 1 from public.navidad_sectors where id = p_sector and is_demo)
     or position(':' in p_child_id) > 0 then
    raise exception 'Usa el formulario municipal con RUT o IPE.' using errcode = '42501';
  end if;
  perform public.navidad_register_legacy(p_campaign,p_sector,p_child_id,p_name,p_birth_date,p_guardian,p_phone,p_address);
  perform public.navidad_event('INSCRIPCION_LEGADA',p_campaign,p_sector);
end
$$;
revoke all on function public.navidad_register_child(text,text,text,text,date,text,text,text) from public, anon;
grant execute on function public.navidad_register_child(text,text,text,text,date,text,text,text) to authenticated;

create function public.navidad_assign_gift(p_campaign text,p_child_id text,p_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare territory text;
begin
  select sector_id into territory from public.navidad_registrations where campaign_id = p_campaign and child_id = p_child_id;
  if territory is null or not public.navidad_allowed('assign', territory) then
    raise exception 'No puedes asignar regalos a esta inscripción.' using errcode = '42501';
  end if;
  perform public.navidad_assign_internal(p_campaign, p_child_id, p_name);
  perform public.navidad_event('REGALO_ASIGNADO',p_campaign,territory);
end
$$;
revoke all on function public.navidad_assign_gift(text,text,text) from public, anon;
grant execute on function public.navidad_assign_gift(text,text,text) to authenticated;

create function public.navidad_deliver(p_gift_id text, p_recipient text, p_date date, p_subsidiary boolean, p_reason text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare gift public.navidad_gifts;
  tutor text;
  tutor_is_without_run boolean;
  official boolean;
  recipient_name text := p_recipient;
  updated boolean;
begin
  select * into gift from public.navidad_gifts where id = p_gift_id for update;
  if not found or not public.navidad_allowed('deliver', gift.sector_id) then
    raise exception 'No puedes registrar esta entrega.' using errcode = '42501';
  end if;
  if gift.delivered_at is not null then return false; end if;
  select r.tutor_run, r.tutor_without_run, not s.is_demo into tutor, tutor_is_without_run, official
  from public.navidad_registrations r join public.navidad_sectors s on s.id = r.sector_id
  where r.campaign_id = gift.campaign_id and r.child_id = gift.child_id;
  if p_subsidiary then
    if not official or not tutor_is_without_run or tutor is not null or not public.navidad_allowed('subsidy', gift.sector_id)
       or coalesce(length(btrim(p_reason)),0) not between 1 and 1000 then
      raise exception 'El retiro subsidiario requiere un representante del territorio, tutor sin RUN y justificación.';
    end if;
    select display_name into recipient_name from public.navidad_staff where user_id = auth.uid();
  elsif official and tutor is null then
    raise exception 'El tutor no tiene RUN. Un representante de JJVV debe registrar el retiro subsidiario.';
  end if;
  updated := public.navidad_deliver_internal(p_gift_id, recipient_name, p_date);
  if updated then
    if p_subsidiary then update public.navidad_gifts set subsidiary_reason = btrim(p_reason) where id = p_gift_id; end if;
    perform public.navidad_event(case when p_subsidiary then 'RETIRO_SUBSIDIARIO' else 'REGALO_ENTREGADO' end, gift.campaign_id, gift.sector_id);
  end if;
  return updated;
end
$$;
revoke all on function public.navidad_deliver(text,text,date,boolean,text) from public, anon;
grant execute on function public.navidad_deliver(text,text,date,boolean,text) to authenticated;

create function public.navidad_deliver_gift(p_gift_id text,p_recipient text,p_date date)
returns boolean language sql security invoker set search_path = '' as $$
  select public.navidad_deliver(p_gift_id,p_recipient,p_date,false,null)
$$;
revoke all on function public.navidad_deliver_gift(text,text,date) from public, anon;
grant execute on function public.navidad_deliver_gift(text,text,date) to authenticated;

commit;
