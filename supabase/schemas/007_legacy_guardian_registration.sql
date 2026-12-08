-- Additive upgrade for installations with 001 + 002, or the full municipal schema.
-- This file can also be applied on its own to the existing legacy installation.
-- Does not activate new roles, change RLS or grant table writes.
begin;

alter table public.navidad_registrations
  add column if not exists tutor_run text,
  add column if not exists tutor_demo_code text,
  add column if not exists tutor_without_run boolean not null default false;

create or replace function public.navidad_normalize_run(raw text) returns text
language plpgsql immutable strict security invoker set search_path = '' as $$
declare
  cleaned text := upper(regexp_replace(raw, '[.[:space:]-]', '', 'g'));
  digits text;
  total integer := 0;
  verifier integer;
  expected text;
  i integer;
begin
  if cleaned !~ '^[0-9]{1,8}[0-9K]$' then return null; end if;
  digits := ltrim(left(cleaned, length(cleaned) - 1), '0');
  if digits = '' then return null; end if;
  for i in 1..length(digits) loop
    total := total + substring(digits, length(digits) - i + 1, 1)::integer * (2 + (i - 1) % 6);
  end loop;
  verifier := (11 - total % 11) % 11;
  expected := case when verifier = 10 then 'K' else verifier::text end;
  if right(cleaned, 1) <> expected then return null; end if;
  return digits || '-' || expected;
end $$;
revoke all on function public.navidad_normalize_run(text) from public, anon;
grant execute on function public.navidad_normalize_run(text) to authenticated;

-- Stop for manual reconciliation rather than merging or deleting existing people.
-- Invalid RUN-like values remain opaque legacy codes, never verified identities.
create unique index if not exists navidad_children_legacy_normalized_id_idx
  on public.navidad_children ((coalesce(public.navidad_normalize_run(id), btrim(id))));
create index if not exists navidad_registrations_guardian_campaign_sector_idx
  on public.navidad_registrations(campaign_id, tutor_run, sector_id) where tutor_run is not null;
create index if not exists navidad_registrations_demo_guardian_idx
  on public.navidad_registrations(campaign_id, tutor_demo_code, sector_id) where tutor_demo_code is not null;

do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.navidad_registrations'::regclass and conname = 'navidad_guardian_identity_check') then
    alter table public.navidad_registrations add constraint navidad_guardian_identity_check
      check (tutor_run is null or (not tutor_without_run and public.navidad_normalize_run(tutor_run) is not null
        and tutor_run = public.navidad_normalize_run(tutor_run))) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.navidad_registrations'::regclass and conname = 'navidad_guardian_demo_code_check') then
    alter table public.navidad_registrations add constraint navidad_guardian_demo_code_check
      check (tutor_demo_code is null or (tutor_demo_code in ('12345678-9', '123456789-0')
        and tutor_run is null and not tutor_without_run));
  end if;
end $$;

-- Protect direct Data API inserts too: a demo code cannot be stored against real data.
create or replace function public.navidad_validate_demo_guardian() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.tutor_demo_code is not null and not exists (
    select 1 from public.navidad_campaigns campaign
    join public.navidad_sectors sector on sector.id = new.sector_id
    join public.navidad_children child on child.id = new.child_id
    where campaign.id = new.campaign_id and campaign.is_demo and sector.is_demo and child.is_demo
  ) then raise exception 'Los códigos de prueba solo se admiten en registros de demostración.'; end if;
  return new;
end $$;
revoke all on function public.navidad_validate_demo_guardian() from public, anon, authenticated;
create or replace trigger navidad_registration_demo_guardian before insert or update on public.navidad_registrations
  for each row execute function public.navidad_validate_demo_guardian();

create or replace function public.navidad_register_child_with_guardian(
  p_campaign text, p_sector text, p_child_id text, p_name text, p_birth_date date,
  p_guardian text, p_phone text default '', p_address text default '',
  p_tutor_run text default null, p_tutor_without_run boolean default false, p_tutor_demo_code text default null
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  child_key text := coalesce(public.navidad_normalize_run(p_child_id), btrim(p_child_id));
  tutor text := public.navidad_normalize_run(nullif(btrim(p_tutor_run), ''));
  demo_code text := nullif(btrim(p_tutor_demo_code), '');
  existing public.navidad_children;
begin
  if auth.uid() is null or not exists (
    select 1 from public.navidad_staff where user_id = auth.uid() and role in ('operator', 'admin')
  ) then raise exception 'No tienes permiso para inscribir.' using errcode = '42501'; end if;
  if not exists (select 1 from public.navidad_sectors where id = p_sector and is_demo)
     or position(':' in child_key) > 0 then
    raise exception 'Usa el formulario municipal para registrar este territorio.' using errcode = '42501';
  end if;
  if p_campaign is null or p_campaign !~ '^20[0-9]{2}$' then raise exception 'Campaña no válida.'; end if;
  if child_key is null or length(child_key) not between 1 and 80
     or coalesce(length(btrim(p_name)), 0) not between 1 and 160
     or coalesce(length(btrim(p_guardian)), 0) not between 1 and 160
     or length(coalesce(p_phone, '')) > 40 or length(coalesce(p_address, '')) > 240
     or p_birth_date is null or p_birth_date < make_date(p_campaign::integer - 15, 1, 1)
     or p_birth_date > make_date(p_campaign::integer, 12, 31) then
    raise exception 'Revisa los datos de la inscripción.';
  end if;
  if nullif(btrim(p_tutor_run), '') is not null and tutor is null then
    raise exception 'El RUT del apoderado no es válido.';
  end if;
  if demo_code is not null and (demo_code not in ('12345678-9', '123456789-0') or tutor is not null or not exists (
    select 1 from public.navidad_campaigns where id = p_campaign and is_demo
  )) then raise exception 'Los códigos de prueba solo se admiten en registros de demostración.'; end if;
  if p_tutor_without_run is null or (p_tutor_without_run and (tutor is not null or demo_code is not null)) then
    raise exception 'Revisa el RUT del apoderado y la opción sin RUN.';
  end if;
  -- Serialize same-guardian submissions before checking another sector.
  if tutor is not null or demo_code is not null then
    perform pg_advisory_xact_lock(hashtext(p_campaign), hashtext(coalesce(tutor, 'DEMO:' || demo_code)));
  end if;
  perform pg_advisory_xact_lock(hashtextextended(child_key, 0));
  select * into existing from public.navidad_children c
    where coalesce(public.navidad_normalize_run(c.id), btrim(c.id)) = child_key;
  if existing.id is not null then child_key := existing.id; end if;
  -- Check duplication before identity mismatch: no second row and no gift writes.
  if exists (select 1 from public.navidad_registrations where campaign_id = p_campaign and child_id = child_key) then
    raise exception 'Este niño o niña ya está inscrito en esta campaña.' using errcode = '23505';
  end if;
  if (tutor is not null or demo_code is not null) and exists (
    select 1 from public.navidad_registrations where campaign_id = p_campaign and sector_id <> p_sector
      and ((tutor is not null and tutor_run = tutor) or (demo_code is not null and tutor_demo_code = demo_code))
  ) then raise exception 'El RUT del apoderado ya figura en otro sector de esta campaña. Solicita revisión municipal.'; end if;
  if existing.id is not null then
    if existing.name is distinct from btrim(p_name) or existing.birth_date is distinct from p_birth_date then
      raise exception 'El código ya corresponde a un niño o niña con otros datos.';
    end if;
  else
    insert into public.navidad_children(id, name, birth_date)
      values (child_key, btrim(p_name), p_birth_date);
  end if;
  insert into public.navidad_registrations(campaign_id, child_id, sector_id, guardian, phone, address, tutor_run, tutor_without_run, tutor_demo_code)
    values (p_campaign, child_key, p_sector, btrim(p_guardian), btrim(coalesce(p_phone, '')), btrim(coalesce(p_address, '')),
      tutor, p_tutor_without_run or (tutor is null and demo_code is null), demo_code);
end $$;
revoke all on function public.navidad_register_child_with_guardian(text,text,text,text,date,text,text,text,text,boolean,text) from public, anon;
grant execute on function public.navidad_register_child_with_guardian(text,text,text,text,date,text,text,text,text,boolean,text) to authenticated;

notify pgrst, 'reload schema';
commit;
