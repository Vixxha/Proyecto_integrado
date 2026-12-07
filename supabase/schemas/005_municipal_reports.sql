begin;

create function public.navidad_municipal_overview() returns jsonb
language sql stable security definer set search_path = '' as $$
  with territories as materialized (
    select s.id, s.name from public.navidad_sectors s
    where not s.is_demo and public.navidad_allowed('read', s.id)
  ), registrations as materialized (
    select r.campaign_id, r.sector_id, g.id as gift, g.delivered_at,
      extract(year from age(make_date(r.campaign_id::integer, 12, 31)::timestamp, c.birth_date::timestamp))::integer as age
    from public.navidad_registrations r
    join territories t on t.id = r.sector_id
    join public.navidad_children c on c.id = r.child_id
    left join public.navidad_gifts g on g.campaign_id = r.campaign_id and g.child_id = r.child_id
  ), metrics as (
    select campaign_id, sector_id, count(*) as enrolled, count(gift) as assigned,
      count(delivered_at) as delivered,
      count(*) filter (where age between 0 and 3) as age03,
      count(*) filter (where age between 4 and 7) as age47,
      count(*) filter (where age between 8 and 10) as age810,
      count(*) filter (where age not between 0 and 10) as other_age
    from registrations group by campaign_id, sector_id
  ), purchases as (
    select p.campaign_id, p.territory_id, sum(p.quantity) as purchased
    from public.navidad_purchases p join territories t on t.id = p.territory_id
    group by p.campaign_id, p.territory_id
  ), deliveries as (
    select campaign_id, sector_id,
      date_bin(interval '7 days', delivered_at::timestamp, make_date(campaign_id::integer, 11, 9)::timestamp)::date as week,
      count(*) as delivered
    from registrations where delivered_at is not null group by campaign_id, sector_id, week
  )
  select coalesce(jsonb_object_agg(c.id, jsonb_build_object(
    'municipal', true,
    'sectors', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id, 'name', t.name,
      'enrolled', coalesce(m.enrolled, 0), 'assigned', coalesce(m.assigned, 0),
      'delivered', coalesce(m.delivered, 0), 'pending', coalesce(m.assigned - m.delivered, 0),
      'purchased', p.purchased,
      'ages', jsonb_build_object('age03', coalesce(m.age03, 0), 'age47', coalesce(m.age47, 0),
        'age810', coalesce(m.age810, 0), 'other', coalesce(m.other_age, 0))
    ) order by t.id), '[]') from territories t
      left join metrics m on m.campaign_id = c.id and m.sector_id = t.id
      left join purchases p on p.campaign_id = c.id and p.territory_id = t.id),
    'deliveries', (select coalesce(jsonb_agg(jsonb_build_object('sector',d.sector_id,'date',d.week,'delivered',d.delivered)
      order by d.week,d.sector_id), '[]') from deliveries d where d.campaign_id = c.id)
  )), '{}') from public.navidad_campaigns c where (select public.navidad_allowed('read'))
$$;
revoke all on function public.navidad_municipal_overview() from public, anon;
grant execute on function public.navidad_municipal_overview() to authenticated;

create function public.navidad_audit_page(campaign text, territory text, earlier_than bigint, snapshot timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(v order by v.id desc), '[]')
  from (
    select a.id,a.happened_at,a.actor_id,a.action,a.territory_id
    from public.navidad_audit a
    join public.navidad_sectors s on s.id = a.territory_id and not s.is_demo
    where a.campaign_id = campaign and (territory is null or a.territory_id = territory)
      and (earlier_than is null or a.id < earlier_than) and a.happened_at <= snapshot
      and public.navidad_allowed('report',a.territory_id)
    order by a.id desc limit 1000
  ) v
$$;
revoke all on function public.navidad_audit_page(text,text,bigint,timestamptz) from public, anon;
grant execute on function public.navidad_audit_page(text,text,bigint,timestamptz) to authenticated;

create function public.navidad_contraloria(campaign text, territory text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare generated timestamptz := clock_timestamp();
  purchases jsonb;
  events jsonb;
  event_count bigint;
begin
  if not public.navidad_allowed('report',territory) then raise exception 'No tienes permiso para exportar este informe.' using errcode = '42501'; end if;
  if not exists (select 1 from public.navidad_campaigns where id = campaign) then raise exception 'La campaña no existe.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('territory', p.territory_id, 'reference', p.reference,
    'date', p.purchased_on, 'quantity', p.quantity) order by p.purchased_on,p.id), '[]')
  into purchases from public.navidad_purchases p where p.campaign_id = campaign
    and (territory is null or p.territory_id = territory) and public.navidad_allowed('report',p.territory_id);
  select count(*) into event_count from public.navidad_audit a
    join public.navidad_sectors s on s.id = a.territory_id and not s.is_demo
    where a.campaign_id = campaign and (territory is null or a.territory_id = territory)
      and a.happened_at <= generated and public.navidad_allowed('report',a.territory_id);
  events := public.navidad_audit_page(campaign, territory, null, generated);
  insert into public.navidad_audit(actor_id,action,campaign_id,territory_id)
    values (auth.uid(),'INFORME_CONTRALORIA_GENERADO',campaign,territory);
  return jsonb_build_object('generatedAt',generated,'purchases',purchases,'audit',events,'auditTotal',event_count,
    'overview', public.navidad_municipal_overview()->campaign);
end
$$;
revoke all on function public.navidad_contraloria(text,text) from public, anon;
grant execute on function public.navidad_contraloria(text,text) to authenticated;

drop function public.navidad_records_page(text,text,text,text,boolean,integer,integer);

create function public.navidad_records_page(
  p_campaign text, p_sector text default null, p_query text default '',
  p_status text default 'todos', p_assigned_only boolean default false,
  p_limit integer default 15, p_offset integer default 0, p_municipal boolean default false
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset not between 0 and 1000000 then
    raise exception 'Página fuera del rango permitido.' using errcode='22023';
  end if;
  if p_status is null or p_status not in ('todos','sin-asignar','pendientes','entregados') or length(coalesce(p_query,''))>120 then
    raise exception 'Filtro no válido.' using errcode='22023';
  end if;
  with filtered as materialized (
    select r.child_id
    from public.navidad_registrations r
    left join public.navidad_gifts g on g.campaign_id=r.campaign_id and g.child_id=r.child_id
    where r.campaign_id=p_campaign and (p_sector is null or r.sector_id=p_sector)
      and (not p_municipal or exists (select 1 from public.navidad_sectors s where s.id = r.sector_id and not s.is_demo))
      and (not p_assigned_only or g.id is not null)
      and (p_status='todos' or (p_status='sin-asignar' and g.id is null)
        or (p_status='pendientes' and g.id is not null and g.delivered_at is null)
        or (p_status='entregados' and g.delivered_at is not null))
      and (coalesce(btrim(p_query),'')=''
        or strpos(lower(r.child_id),lower(btrim(p_query)))>0
        or strpos(lower(r.guardian),lower(btrim(p_query)))>0
        or exists (select 1 from public.navidad_children c where c.id=r.child_id and strpos(lower(c.name),lower(btrim(p_query)))>0))
  ), page_ids as materialized (
    select child_id from filtered order by child_id limit p_limit offset p_offset
  ), details as (
    select r.campaign_id,r.child_id,r.sector_id,r.guardian,r.phone,r.address,r.tutor_without_run,c.name,c.birth_date,
      g.id as gift_id,g.gift_name,g.delivered_at,g.recipient
    from page_ids p
    join public.navidad_registrations r on r.campaign_id=p_campaign and r.child_id=p.child_id
    join public.navidad_children c on c.id=r.child_id
    left join public.navidad_gifts g on g.campaign_id=r.campaign_id and g.child_id=r.child_id
  )
  select jsonb_build_object('total',(select count(*) from filtered),
    'records',(select coalesce(jsonb_agg(jsonb_build_object(
      'registration',jsonb_build_object('campaign',p.campaign_id,'childId',p.child_id,'sector',p.sector_id,
        'name',p.name,'birthDate',p.birth_date,'guardian',p.guardian,'tutorWithoutRun',p.tutor_without_run,'phone',p.phone,'address',p.address),
      'gift',case when p.gift_id is null then null else jsonb_build_object('id',p.gift_id,'campaign',p.campaign_id,
        'childId',p.child_id,'sector',p.sector_id,'giftName',p.gift_name,'deliveredAt',p.delivered_at,'recipient',p.recipient) end
    ) order by p.child_id),'[]'::jsonb) from details p)
  ) into result;
  return result;
end $$;
revoke all on function public.navidad_records_page(text,text,text,text,boolean,integer,integer,boolean) from public, anon;
grant execute on function public.navidad_records_page(text,text,text,text,boolean,integer,integer,boolean) to authenticated;

commit;
