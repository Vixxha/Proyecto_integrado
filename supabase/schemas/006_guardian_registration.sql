begin;

alter table public.navidad_children
  drop constraint navidad_children_document_type_check,
  add constraint navidad_children_document_type_check
  check (document_type in ('RUT','IPE','PROVISORIO'));

create index navidad_registrations_guardian_territory_idx
  on public.navidad_registrations(campaign_id, tutor_run, sector_id) where tutor_run is not null;
create index navidad_observations_guardian_territory_idx
  on public.navidad_observations(campaign_id, tutor_run, territory_id) where tutor_run is not null;

create or replace function public.navidad_register_beneficiary(
  campaign text, territory text, id_type text, identity_number text, full_name text,
  birth date, guardian_name text, guardian_run text, guardian_without_run boolean, phone_number text, home_address text,
  duplicate_reason text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  normalized text;
  tutor text;
  child_key text;
  existing public.navidad_children;
  child_in_other_territory boolean;
  guardian_in_other_territory boolean;
begin
  if not public.navidad_allowed('register', territory) then raise exception 'No tienes acceso a ese territorio.' using errcode = '42501'; end if;
  if not exists (select 1 from public.navidad_sectors where id = territory and not is_demo) then
    raise exception 'Selecciona un territorio municipal.';
  end if;
  if id_type = 'RUT' then normalized := public.navidad_run(identity_number);
  elsif id_type = 'IPE' then
    normalized := regexp_replace(coalesce(identity_number, ''), '[.[:space:]-]', '', 'g');
    if normalized !~ '^[0-9]{6,12}$' then normalized := null; end if;
  elsif id_type = 'PROVISORIO' then
    normalized := upper(regexp_replace(coalesce(identity_number, ''), '[[:space:]]', '', 'g'));
    if normalized !~ '^[A-Z0-9][A-Z0-9./-]{0,39}$' then normalized := null; end if;
  end if;
  if normalized is null then raise exception 'El documento del niño no es válido.'; end if;
  if coalesce(btrim(guardian_run), '') <> '' then
    tutor := public.navidad_run(guardian_run);
    if tutor is null then raise exception 'El RUT del apoderado no es válido.'; end if;
  end if;
  if guardian_without_run is null or guardian_without_run <> (tutor is null) then
    raise exception 'Ingresa el RUT del apoderado o indica que no tiene RUN.';
  end if;
  if coalesce(length(btrim(full_name)), 0) not between 1 and 160
     or coalesce(length(btrim(guardian_name)), 0) not between 1 and 160
     or length(coalesce(phone_number,'')) > 40 or length(coalesce(home_address,'')) > 240
     or birth is null or campaign !~ '^20[0-9]{2}$'
     or birth < make_date(campaign::integer - 15, 1, 1) or birth > make_date(campaign::integer, 12, 31) then
    raise exception 'Revisa los datos de la inscripción.';
  end if;
  -- Serialize submissions for the same guardian within the campaign, even for different children.
  if tutor is not null then
    perform pg_advisory_xact_lock(hashtext(campaign), hashtext(tutor));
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
  child_in_other_territory := exists (
    select 1 from public.navidad_registrations r
    where r.campaign_id = campaign and r.child_id = child_key and r.sector_id <> territory
  ) or exists (
    select 1 from public.navidad_observations o
    where o.campaign_id = campaign and o.child_id = child_key and o.territory_id <> territory
  );
  guardian_in_other_territory := tutor is not null and (
    exists (
      select 1 from public.navidad_registrations r
      where r.campaign_id = campaign and r.tutor_run = tutor and r.sector_id <> territory
    ) or exists (
      select 1 from public.navidad_observations o
      where o.campaign_id = campaign and o.tutor_run = tutor and o.territory_id <> territory
    )
  );
  if child_in_other_territory or guardian_in_other_territory then
    if coalesce(length(btrim(duplicate_reason)), 0) not between 1 and 1000 then
      if guardian_in_other_territory then
        raise exception 'El RUT del apoderado ya figura en otro territorio de esta campaña. Ingresa una justificación.';
      end if;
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
commit;
