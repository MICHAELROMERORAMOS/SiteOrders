-- Additive: workforce scheduler delegation and project-scoped staff visibility.
begin;
alter table public.manpower_published add column project_id integer references public.proyectos(id) on delete set null;
create index manpower_published_project_day on public.manpower_published(project_id,work_day);
create table siteorders_manpower_private.schedule_editors (
 user_id uuid primary key references public.profiles(id) on delete cascade
);
alter table siteorders_manpower_private.schedule_editors enable row level security;
revoke all on siteorders_manpower_private.schedule_editors from public,anon,authenticated;

create function public.get_staff_schedule_role()
returns text language sql stable security definer set search_path=''
as $$
 select coalesce((select case
   when p.is_owner is true and p.role='admin' then 'owner'
   when p.role in ('admin','supervisor') and exists (select 1 from siteorders_manpower_private.schedule_editors e where e.user_id=p.id) then 'editor'
   when p.role in ('admin','supervisor') then 'viewer'
   else 'personal' end
 from public.profiles p where p.id=(select auth.uid()) and p.status='activo'
 and public.get_my_workforce_access() is null),'personal')
$$;

create function public.set_staff_schedule_editor(p_user_id uuid,p_enabled boolean)
returns void language plpgsql security definer set search_path=''
as $$
begin
 if public.get_staff_schedule_role()<>'owner' then raise exception 'Only the owner can change scheduling permissions.' using errcode='42501'; end if;
 if p_enabled is null or p_user_id is null then raise exception 'Select an account and permission.' using errcode='22023'; end if;
 if p_enabled then
   if not exists(select 1 from public.profiles p where p.id=p_user_id and p.status='activo' and p.role in ('admin','supervisor') and p.is_owner is not true)
   then raise exception 'Select an active admin or supervisor.' using errcode='22023'; end if;
   insert into siteorders_manpower_private.schedule_editors values(p_user_id) on conflict do nothing;
 else
   delete from siteorders_manpower_private.schedule_editors e where e.user_id=p_user_id;
 end if;
end
$$;

create function public.get_staff_schedule_setup()
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare access text := public.get_staff_schedule_role();
begin
 if access not in ('owner','editor') then raise exception 'Schedule editing is not enabled for this account.' using errcode='42501'; end if;
 return jsonb_build_object(
   'people',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'full_name',p.full_name,'role',p.role,'is_owner',p.is_owner) order by p.full_name,p.id) from public.profiles p where p.status='activo'),'[]'::jsonb),
   'projects',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'codigo',p.codigo,'nombre',p.nombre) order by p.codigo,p.id) from public.proyectos p),'[]'::jsonb),
   'editors',case when access='owner' then coalesce((select jsonb_agg(e.user_id) from siteorders_manpower_private.schedule_editors e),'[]'::jsonb) else '[]'::jsonb end);
end
$$;

create function public.get_staff_published_schedule(p_from date,p_to date)
returns table(worker_id uuid,work_day date,full_name text,project_code text,project_name text,site_address text)
language plpgsql stable security definer set search_path=''
as $$
declare access text := public.get_staff_schedule_role();
begin
 if access not in ('owner','editor','viewer') then raise exception 'Staff schedule is not available for this account.' using errcode='42501'; end if;
 if p_from is null or p_to is null or p_to < p_from or p_to-p_from>30 then
   raise exception 'Choose a date range of 1 to 31 days.' using errcode='22023';
 end if;
 return query select s.worker_id,s.work_day,p.full_name,s.project_code,s.project_name,s.site_address
 from public.manpower_published s join public.profiles p on p.id=s.worker_id
 where s.work_day between p_from and p_to
 and (access in ('owner','editor') or exists(select 1 from public.project_members m where m.user_id=(select auth.uid()) and m.project_id=s.project_id))
 order by s.work_day,p.full_name,s.worker_id;
end
$$;

revoke all on function public.get_staff_schedule_role(),public.set_staff_schedule_editor(uuid,boolean),public.get_staff_schedule_setup(),public.get_staff_published_schedule(date,date) from public,anon,authenticated;
grant execute on function public.get_staff_schedule_role(),public.set_staff_schedule_editor(uuid,boolean),public.get_staff_schedule_setup(),public.get_staff_published_schedule(date,date) to authenticated;

create policy manpower_authorised_editor_draft on public.manpower_draft for all to authenticated
using ((select public.get_staff_schedule_role())='editor')
with check ((select public.get_staff_schedule_role())='editor');

create or replace function public.publish_manpower_range(p_from date, p_to date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  draft public.manpower_draft%rowtype;
  applied integer := 0;
begin
  if public.get_staff_schedule_role() not in ('owner','editor') then
    raise exception 'Only authorised schedulers can publish.' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 30 then
    raise exception 'Choose a valid period of 31 days or less.' using errcode='22023';
  end if;
  for draft in select d.* from public.manpower_draft d where d.work_day between p_from and p_to order by d.worker_id,d.work_day for update loop
    if draft.project_id is null then
      delete from public.manpower_published p where p.worker_id=draft.worker_id and p.work_day=draft.work_day;
    else
      insert into public.manpower_published(worker_id,work_day,project_code,project_name,site_address,project_id)
        select draft.worker_id,draft.work_day,s.codigo,s.nombre,s.direccion,s.id from public.proyectos s where s.id=draft.project_id
        on conflict(worker_id,work_day) do update set
          project_id=excluded.project_id, project_code=excluded.project_code, project_name=excluded.project_name, site_address=excluded.site_address, published_at=now();
      if not found then raise exception 'Project is not accessible.' using errcode='42501'; end if;
    end if;
    delete from public.manpower_draft d where d.worker_id=draft.worker_id and d.work_day=draft.work_day;
    applied := applied + 1;
  end loop;
  return applied;
end;
$$;

commit;
