-- Run against a development database after 001, 002 and 007.
-- Every fixture is rolled back; this does not certify concurrent sessions.
begin;
create temporary table guardian_check_users(kind text primary key, id uuid not null default gen_random_uuid());
insert into guardian_check_users(kind) values ('operator'), ('viewer'), ('outsider');
insert into auth.users(id, email) select id, 'guardian-qa-' || id || '@example.invalid' from guardian_check_users;
insert into public.navidad_staff(user_id, role) select id, kind from guardian_check_users where kind <> 'outsider';
insert into public.navidad_campaigns(id, name) values ('2026', 'Campaña QA') on conflict do nothing;
insert into public.navidad_campaigns(id, name, is_demo) values ('2099', 'Campaña real QA', false) on conflict do nothing;
insert into public.navidad_sectors(id, name) values ('centro', 'Centro'), ('norte', 'Norte') on conflict do nothing;
grant select on guardian_check_users to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub', (select id::text from guardian_check_users where kind = 'operator'), true);
do $$
declare
  child text := 'QA-GUARDIAN-' || (select id from guardian_check_users where kind = 'operator');
  before_gifts bigint := (select count(*) from public.navidad_gifts);
begin
  if public.navidad_normalize_run('12.345.678-5') <> '12345678-5'
    or public.navidad_normalize_run('12345678-9') is not null
    or public.navidad_normalize_run('123456789-0') is not null then raise exception 'FAIL: RUN normalization'; end if;
  perform public.navidad_register_child_with_guardian('2026', 'centro', child, 'Niña ficticia QA', '2019-04-12', 'Tutor ficticio QA', '', 'Domicilio QA 1', '12.345.678-5', false);
  if not exists (select 1 from public.navidad_registrations where child_id = child and tutor_run = '12345678-5' and not tutor_without_run) then
    raise exception 'FAIL: guardian was not persisted';
  end if;
  begin
    perform public.navidad_register_child_with_guardian('2026', 'centro', child, 'Otro nombre QA', '2019-04-12', 'Tutor ficticio QA', '', '', '12345678-5', false);
    raise exception 'FAIL: duplicate was accepted';
  exception when unique_violation then null;
  end;
  perform public.navidad_register_child_with_guardian('2026', 'centro', child || '-S', 'Hermano ficticio QA', '2020-04-12', 'Tutor ficticio QA', '', 'Domicilio QA 1', '12345678-5', false);
  perform public.navidad_register_child_with_guardian('2026', 'centro', child || '-D', 'Niño demo QA', '2020-04-12', 'Apoderado demo QA', '', '', null, false, '12345678-9');
  if not exists (select 1 from public.navidad_registrations where child_id = child || '-D' and tutor_run is null and tutor_demo_code = '12345678-9' and not tutor_without_run) then
    raise exception 'FAIL: demo guardian not stored separately';
  end if;
  begin
    perform public.navidad_register_child_with_guardian('2099', 'centro', child || '-REAL', 'Niño QA', '2090-04-12', 'Apoderado demo QA', '', '', null, false, '12345678-9');
    raise exception 'FAIL: demo identity accepted for real campaign';
  exception when raise_exception then if sqlerrm not like '%solo se admiten%' then raise; end if;
  end;
  begin
    perform public.navidad_register_child_with_guardian('2026', 'norte', child || '-N', 'Otro beneficiario QA', '2020-04-12', 'Tutor ficticio QA', '', '', '12345678-5', false);
    raise exception 'FAIL: cross-sector guardian was accepted';
  exception when raise_exception then if sqlerrm not like '%otro sector%' then raise; end if;
  end;
  begin
    perform public.navidad_register_child_with_guardian('2026', 'centro', child || '-I', 'Otro beneficiario QA', '2020-04-12', 'Tutor ficticio QA', '', '', '12345678-9', false);
    raise exception 'FAIL: invalid guardian was accepted';
  exception when raise_exception then if sqlerrm not like '%no es válido%' then raise; end if;
  end;
  if (select count(*) from public.navidad_registrations where child_id in (child, child || '-S')) <> 2
    or exists (select 1 from public.navidad_children where id in (child || '-N', child || '-I'))
    or (select count(*) from public.navidad_gifts) <> before_gifts then raise exception 'FAIL: counts or rollback'; end if;
end $$;
select set_config('request.jwt.claim.sub', (select id::text from guardian_check_users where kind = 'viewer'), true);
do $$ begin
  begin
    perform public.navidad_register_child_with_guardian('2026', 'centro', 'QA-FORBIDDEN', 'Ficticio', '2019-04-12', 'Tutor QA');
    raise exception 'FAIL: viewer could write';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', (select id::text from guardian_check_users where kind = 'outsider'), true);
do $$ begin
  begin
    perform public.navidad_register_child_with_guardian('2026', 'centro', 'QA-FORBIDDEN', 'Ficticio', '2019-04-12', 'Tutor QA');
    raise exception 'FAIL: outsider could write';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set local role anon;
do $$ begin
  if has_function_privilege(current_user, 'public.navidad_register_child_with_guardian(text,text,text,text,date,text,text,text,text,boolean,text)', 'execute') then
    raise exception 'FAIL: anonymous RPC execution';
  end if;
end $$;
reset role;
select 'PASS: persisted guardian, siblings, duplicates, rollback, viewer, outsider and anon' as result;
rollback;
