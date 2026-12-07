-- Run after 001–006. Temporary accounts and writes roll back.
begin;
create temporary table municipal_test_users (kind text primary key, id uuid not null default gen_random_uuid());
insert into municipal_test_users(kind) values ('super'), ('supervisor'), ('representative'), ('other'), ('pending'), ('outsider');
insert into auth.users(id, email)
select id, 'municipal-test-' || id || '@example.invalid' from municipal_test_users;
insert into public.navidad_staff(user_id, role, territory_id, display_name, must_change_password)
select id, 'SUPER_ADMIN', null, 'Administration QA', false from municipal_test_users where kind = 'super'
union all select id, 'SUPERVISOR_MUNI', null, 'Supervision QA', false from municipal_test_users where kind = 'supervisor'
union all select id, 'REPRESENTANTE_JJVV', 'territorio-1', 'Territory QA', false from municipal_test_users where kind = 'representative'
union all select id, 'REPRESENTANTE_JJVV', 'territorio-2', 'Territory QA', false from municipal_test_users where kind = 'other'
union all select id, 'REPRESENTANTE_JJVV', 'territorio-1', 'Pending QA', true from municipal_test_users where kind = 'pending';
insert into public.navidad_campaigns(id, name, is_demo) values ('2098','Municipal QA',false);
grant select on municipal_test_users to authenticated, service_role;

set local role authenticated;
select set_config('request.jwt.claim.sub', (select id::text from municipal_test_users where kind = 'outsider'), true);
do $$ begin
  if public.navidad_access() is not null or public.navidad_municipal_overview() <> '{}' then
    raise exception 'Unassigned account has access';
  end if;
  begin
    perform public.navidad_record_purchase('2098','territorio-1','QA',date '2098-05-01',1);
    raise exception 'Unassigned account could record a purchase';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub', (select id::text from municipal_test_users where kind = 'pending'), true);
do $$ begin
  if not (public.navidad_access()->>'mustChangePassword')::boolean or public.navidad_allowed('read') then
    raise exception 'Temporary password did not lock data access';
  end if;
  begin
    perform public.navidad_finish_first_password(auth.uid());
    raise exception 'Client could bypass account provisioning';
  exception when insufficient_privilege then null; end;
end $$;

reset role;
set local role service_role;
select public.navidad_finish_first_password((select id from municipal_test_users where kind = 'pending'));
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', (select id::text from municipal_test_users where kind = 'pending'), true);
select set_config('request.jwt.claims', json_build_object('iat', 1)::text, true);
do $$ begin
  if not (public.navidad_access()->>'mustReauthenticate')::boolean or public.navidad_allowed('read') then
    raise exception 'Pre-change JWT could replay after password activation';
  end if;
end $$;
select set_config('request.jwt.claims', json_build_object('iat', floor(extract(epoch from clock_timestamp()))::bigint + 5)::text, true);
do $$ begin
  if not public.navidad_allowed('read','territorio-1') or public.navidad_allowed('read','territorio-2') then
    raise exception 'A new session is not scoped to the assigned territory';
  end if;
end $$;

select set_config('request.jwt.claim.sub', (select id::text from municipal_test_users where kind = 'representative'), true);
do $$ begin
  if public.navidad_access()->'creatableRoles' <> '[]' or public.navidad_allowed('assign') then
    raise exception 'Representative has elevated permissions';
  end if;
  begin
    perform public.navidad_register_beneficiary('2098','territorio-2','RUT','1-9','Child QA',date '2096-06-01','Guardian QA','',true,'','','');
    raise exception 'Representative registered outside territory';
  exception when insufficient_privilege then null; end;
  begin
    perform public.navidad_register_beneficiary('2098','territorio-1','RUT','1-0','Child QA',date '2096-06-01','Guardian QA','',true,'','','');
    raise exception 'Invalid RUT was accepted';
  exception when raise_exception then
    if sqlerrm <> 'El documento del niño no es válido.' then raise; end if;
  end;
  if public.navidad_register_beneficiary('2098','territorio-1','RUT','1-9','Child QA',date '2096-06-01','Guardian QA','',true,'','','') <> 'INSCRITO' then
    raise exception 'RUT registration failed';
  end if;
  if public.navidad_register_beneficiary('2098','territorio-1','IPE','100000006','Second QA',date '2092-06-01','Guardian QA','2-7',false,'','','') <> 'INSCRITO' then
    raise exception 'IPE registration failed';
  end if;
  if public.navidad_register_beneficiary('2098','territorio-1','RUT','3-5','Third QA',date '2089-06-01','Guardian QA','2-7',false,'','','') <> 'INSCRITO' then
    raise exception 'Registration for the 8–10 age group failed';
  end if;
  begin
    perform public.navidad_register_beneficiary('2098','territorio-1','RUT','1-9','Child QA',date '2096-06-01','Guardian QA','',true,'','','Same territory');
    raise exception 'Same territory duplicate was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Ya existe una inscripción para ese territorio y campaña.' then raise; end if;
  end;
end $$;

select set_config('request.jwt.claim.sub', (select id::text from municipal_test_users where kind = 'other'), true);
do $$ begin
  if exists (select 1 from public.navidad_children where id = 'RUT:1-9') then raise exception 'Cross-territory disclosure'; end if;
  begin
    perform public.navidad_register_beneficiary('2098','territorio-2','RUT','1-9','Child QA',date '2096-06-01','Guardian QA','',true,'','','');
    raise exception 'A cross-territory duplicate bypassed justification';
  exception when raise_exception then
    if sqlerrm <> 'Ya existe una inscripción en otro territorio. Ingresa una justificación.' then raise; end if;
  end;
  if public.navidad_register_beneficiary('2098','territorio-2','RUT','1-9','Child QA',date '2096-06-01','Guardian QA','',true,'','','Field visit') <> 'OBSERVADO' then
    raise exception 'Cross-territory duplicate did not become OBSERVADO';
  end if;
  if (public.navidad_observations_page('2098',null,0,false)->>'total')::integer <> 1 then
    raise exception 'Observed record is absent in the territory queue';
  end if;
  begin
    perform public.navidad_register_beneficiary('2098','territorio-2','PROVISORIO','PX-0308','Fourth QA',
      date '2095-06-01','Guardian QA','00000002-7',false,'','','');
    raise exception 'A guardian registered another child in a different territory without justification';
  exception when raise_exception then
    if sqlerrm not like 'El RUT del apoderado ya figura en otro territorio%' then raise; end if;
  end;
  if public.navidad_register_beneficiary('2098','territorio-2','PROVISORIO','PX-0308','Fourth QA',
    date '2095-06-01','Guardian QA','2-7',false,'','','Field visit') <> 'OBSERVADO' then
    raise exception 'Guardian with a different child was not observed across territories';
  end if;
  if (public.navidad_observations_page('2098',null,0,false)->>'total')::integer <> 2 then
    raise exception 'Guardian match is absent in the territory queue';
  end if;
end $$;

select set_config('request.jwt.claim.sub', (select id::text from municipal_test_users where kind = 'supervisor'), true);
do $$ declare observation bigint;
begin
  if public.navidad_access()->'creatableRoles' <> '["REPRESENTANTE_JJVV"]' then raise exception 'Supervisor role hierarchy mismatch'; end if;
  select id into observation from public.navidad_observations where campaign_id = '2098' and child_id = 'RUT:1-9';
  perform public.navidad_review_observation(observation, 'QA review complete');
  perform public.navidad_record_purchase('2098','territorio-1','QA Order',date '2098-01-01',15);
  perform public.navidad_assign_gift('2098','RUT:1-9','QA gift');
  perform public.navidad_assign_gift('2098','IPE:100000006','QA gift');
  begin
    perform public.navidad_deliver('2098-RUT:1-9',null,date '2098-12-20',true,'Without a RUN');
    raise exception 'A supervisor performed a representative-only withdrawal';
  exception when raise_exception then
    if sqlerrm not like 'El retiro subsidiario requiere%' then raise; end if;
  end;
end $$;

select set_config('request.jwt.claim.sub', (select id::text from municipal_test_users where kind = 'representative'), true);
do $$ begin
  if (public.navidad_observations_page('2098',null,0,true)->>'total')::integer <> 0 then raise exception 'Observation leaked across territories'; end if;
  begin
    perform public.navidad_deliver('2098-IPE:100000006',null,date '2098-12-20',true,'Has RUN');
    raise exception 'Subsidiary withdrawal was allowed for a tutor with a RUN';
  exception when raise_exception then
    if sqlerrm not like 'El retiro subsidiario requiere%' then raise; end if;
  end;
  begin
    perform public.navidad_deliver('2098-RUT:1-9',null,date '2098-12-20',true,'');
    raise exception 'Subsidiary withdrawal was allowed without justification';
  exception when raise_exception then
    if sqlerrm not like 'El retiro subsidiario requiere%' then raise; end if;
  end;
  if not public.navidad_deliver('2098-RUT:1-9',null,date '2098-12-20',true,'Collection justified') then raise exception 'Valid subsidiary failed'; end if;
  if public.navidad_deliver('2098-RUT:1-9',null,date '2098-12-20',true,'Replay') then raise exception 'Delivery replay was counted'; end if;
  begin
    perform public.navidad_contraloria('2098',null);
    raise exception 'Representative exported audit history';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub', (select id::text from municipal_test_users where kind = 'supervisor'), true);
do $$ declare territory jsonb; result jsonb;
begin
  territory := public.navidad_municipal_overview()->'2098'->'sectors'->0;
  if jsonb_array_length(public.navidad_municipal_overview()->'2098'->'sectors') <> 7
     or (territory->>'purchased')::integer <> 15 or (territory->>'assigned')::integer <> 2
     or (territory->>'delivered')::integer <> 1 or (territory->>'pending')::integer <> 1
     or (territory->'ages'->>'age03')::integer <> 1 or (territory->'ages'->>'age47')::integer <> 1
     or (territory->'ages'->>'age810')::integer <> 1 or (territory->>'enrolled')::integer <> 3 then
    raise exception 'Municipal totals and ages are inconsistent: %', territory;
  end if;
  result := public.navidad_contraloria('2098','territorio-1');
  if jsonb_array_length(result->'purchases') <> 1 or not (result->'audit' @> '[{"action":"RETIRO_SUBSIDIARIO"}]') then
    raise exception 'Audit export is missing municipal events';
  end if;
  begin
    update public.navidad_audit set action = 'changed';
    raise exception 'A client could write audit history';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  begin
    delete from public.navidad_audit;
    raise exception 'Audit table accepted a delete';
  exception when raise_exception then
    if sqlerrm <> 'La auditoría es de solo inserción.' then raise; end if;
  end;
end $$;
rollback;
