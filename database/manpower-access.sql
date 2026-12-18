-- Additive feature. Apply after manpower-planner.sql, in staging first.
-- Do not activate if another PostgREST hook is present.
begin;
create schema if not exists siteorders_manpower_private;
revoke all on schema siteorders_manpower_private from public,anon,authenticated;
create table siteorders_manpower_private.worker_access (
 worker_id uuid primary key references public.profiles(id) on delete cascade,
 access_mode text not null check(access_mode in ('schedule','materials'))
);
alter table siteorders_manpower_private.worker_access enable row level security;
revoke all on siteorders_manpower_private.worker_access from public,anon,authenticated;

create function public.get_my_workforce_access()
returns text language sql stable security definer set search_path=''
as $$
 select a.access_mode from siteorders_manpower_private.worker_access a where a.worker_id=(select auth.uid())
$$;
revoke all on function public.get_my_workforce_access() from public,anon,authenticated;
grant execute on function public.get_my_workforce_access() to authenticated;

create function public.get_workforce_access_for_owner()
returns table(worker_id uuid,access_mode text)
language plpgsql stable security definer set search_path=''
as $$
begin
 if not exists (select 1 from public.profiles where id=(select auth.uid()) and status='activo' and role='admin' and is_owner is true)
 then raise exception 'Only the owner can manage schedule access' using errcode='42501'; end if;
 return query select a.worker_id,a.access_mode from siteorders_manpower_private.worker_access a;
end
$$;
revoke all on function public.get_workforce_access_for_owner() from public,anon,authenticated;
grant execute on function public.get_workforce_access_for_owner() to authenticated;

create function public.set_workforce_access(p_worker_id uuid,p_materials boolean)
returns text language plpgsql security definer set search_path=''
as $$
declare mode text := case when p_materials then 'materials' else 'schedule' end;
begin
 if not exists (select 1 from public.profiles where id=(select auth.uid()) and status='activo' and role='admin' and is_owner is true)
 then raise exception 'Only the owner can manage schedule access' using errcode='42501'; end if;
 if p_materials is null then raise exception 'Choose an access mode' using errcode='22023'; end if;
 update public.profiles set document_authorized=false
 where id=p_worker_id and role in ('worker','encargado') and status='activo' and is_owner is not true;
 if not found then raise exception 'Select an active worker account' using errcode='22023'; end if;
 insert into siteorders_manpower_private.worker_access(worker_id,access_mode) values(p_worker_id,mode)
 on conflict(worker_id) do update set access_mode=excluded.access_mode;
 return mode;
end
$$;
revoke all on function public.set_workforce_access(uuid,boolean) from public,anon,authenticated;
grant execute on function public.set_workforce_access(uuid,boolean) to authenticated;

-- Pre-request authorization also covers RPCs and views that may bypass row policies.
-- Other accounts preserve their current access exactly.
create function public.siteorders_manpower_guard()
returns void language plpgsql stable security invoker set search_path=''
as $$
declare mode text; method text; path text;
begin
 if current_user <> 'authenticated' then return; end if;
 mode := public.get_my_workforce_access();
 if mode is null then return; end if;
 method := coalesce(current_setting('request.method',true),'');
 path := trim(leading '/' from coalesce(current_setting('request.path',true),''));
 if path='rpc/get_my_workforce_access' and method in ('GET','HEAD','POST') then return; end if;
 if method in ('GET','HEAD') and path in ('profiles','manpower_published') then return; end if;
 if mode='materials' then
   if method in ('GET','HEAD') and path in
   ('app_settings','categorias','materiales','order_activity','order_alternatives','order_dispatch_items','order_dispatches','pedido_items','pedidos','project_members','proyectos','unidades') then return; end if;
   if method in ('GET','HEAD') and path='workforce_material_proposals' then return; end if;
   if path in
   ('rpc/get_order_dashboard_v3','rpc/submit_workforce_material_proposal','rpc/confirm_dispatch_receipt_v2') then return; end if;
 end if;
 raise exception 'This account does not have access to that area of SiteOrders.' using errcode='42501';
end
$$;
revoke all on function public.siteorders_manpower_guard() from public,anon,authenticated;
grant execute on function public.siteorders_manpower_guard() to anon,authenticated;

-- Enforce the schedule-only restriction for tables even when read outside PostgREST
-- or included in a related resource. Preserve all original permissive row policies.
do $$
declare r record;
begin
 for r in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity
    and c.relname not in ('profiles','manpower_published')
 loop
  if r.relname in ('material_returns','material_return_items','material_allocations','material_allocation_items','project_material_history') then
   execute format('create policy workforce_no_document_access on public.%I as restrictive for all to authenticated using ((select public.get_my_workforce_access()) is null) with check ((select public.get_my_workforce_access()) is null)',r.relname);
  end if;
  execute format('create policy workforce_mode_gate on public.%I as restrictive for all to authenticated using ((select public.get_my_workforce_access()) is distinct from ''schedule'') with check ((select public.get_my_workforce_access()) is distinct from ''schedule'')',r.relname);
 end loop;
 if to_regclass('storage.objects') is not null then
  execute 'create policy workforce_storage_gate on storage.objects as restrictive for all to authenticated using ((select public.get_my_workforce_access()) is distinct from ''schedule'') with check ((select public.get_my_workforce_access()) is distinct from ''schedule'')';
 end if;
 if exists(select 1 from pg_db_role_setting s cross join lateral unnest(s.setconfig) cfg
   where cfg like 'pgrst.db_pre_request=%' and cfg <> 'pgrst.db_pre_request=public.siteorders_manpower_guard')
 then raise exception 'An API hook already exists. Review it before enabling this migration.'; end if;
end
$$;

alter role authenticator set pgrst.db_pre_request='public.siteorders_manpower_guard';
notify pgrst,'reload config';
commit;
