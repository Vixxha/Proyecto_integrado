-- OPTIONAL: development/demo project only, after 007. Never imported by the UI.
-- Seed the duplicate scenario; leave the new-child code unused for manual entry.
-- The requested values can be used for the child and guardian in demo only.
-- They are stored separately from verified guardian RUNs.
begin;
do $$ begin
  if not exists (select 1 from public.navidad_sectors where id = 'centro' and is_demo)
    or not exists (select 1 from public.navidad_campaigns where id = '2026' and is_demo) then
    raise exception 'These fixtures require the designated demo campaign and sector.';
  end if;
  if exists (select 1 from public.navidad_children where id = '123456789-0' and (not is_demo or name <> 'Beneficiario ficticio para duplicados')) then
    raise exception 'The demo code is already in use. No records were changed.';
  end if;
end $$;
insert into public.navidad_children(id, name, birth_date, is_demo)
values ('123456789-0', 'Beneficiario ficticio para duplicados', '2019-04-12', true)
on conflict (id) do nothing;
insert into public.navidad_registrations(campaign_id, child_id, sector_id, guardian, tutor_without_run, tutor_demo_code)
values ('2026', '123456789-0', 'centro', 'Apoderado ficticio para duplicados', false, '123456789-0')
on conflict (campaign_id, child_id) do nothing;
-- No gifts are inserted, and no existing registration is overwritten.
commit;
