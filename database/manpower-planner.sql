-- SiteOrders manpower planner. Test in isolation before applying to production.
begin;

create table public.manpower_draft (
  worker_id uuid not null references public.profiles(id) on delete cascade,
  work_day date not null,
  project_id integer references public.proyectos(id) on delete restrict,
  primary key (worker_id, work_day)
);
create index manpower_draft_by_day on public.manpower_draft(work_day);

create table public.manpower_published (
  worker_id uuid not null references public.profiles(id) on delete cascade,
  work_day date not null,
  project_code text,
  project_name text not null,
  site_address text,
  published_at timestamptz not null default now(),
  primary key (worker_id, work_day)
);
create index manpower_published_by_day on public.manpower_published(work_day);

alter table public.manpower_draft enable row level security;
alter table public.manpower_published enable row level security;
revoke all on public.manpower_draft, public.manpower_published from public, anon, authenticated;
grant select,insert,update,delete on public.manpower_draft, public.manpower_published to authenticated;

create policy manpower_owner_draft on public.manpower_draft for all to authenticated
using (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.status='activo' and p.role='admin' and p.is_owner is true))
with check (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.status='activo' and p.role='admin' and p.is_owner is true));

create policy manpower_owner_published on public.manpower_published for all to authenticated
using (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.status='activo' and p.role='admin' and p.is_owner is true))
with check (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.status='activo' and p.role='admin' and p.is_owner is true));

create policy manpower_self_published on public.manpower_published for select to authenticated
using (worker_id=(select auth.uid()) and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.status='activo'));

create function public.publish_manpower_range(p_from date, p_to date)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  draft public.manpower_draft%rowtype;
  applied integer := 0;
begin
  if not exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.status='activo' and p.role='admin' and p.is_owner is true) then
    raise exception 'Only the SiteOrders owner can publish.' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 30 then
    raise exception 'Choose a valid period of 31 days or less.' using errcode='22023';
  end if;
  for draft in select d.* from public.manpower_draft d where d.work_day between p_from and p_to order by d.worker_id,d.work_day for update loop
    if draft.project_id is null then
      delete from public.manpower_published p where p.worker_id=draft.worker_id and p.work_day=draft.work_day;
    else
      insert into public.manpower_published(worker_id,work_day,project_code,project_name,site_address)
        select draft.worker_id,draft.work_day,s.codigo,s.nombre,s.direccion from public.proyectos s where s.id=draft.project_id
        on conflict(worker_id,work_day) do update set
          project_code=excluded.project_code, project_name=excluded.project_name, site_address=excluded.site_address, published_at=now();
      if not found then raise exception 'Project is not accessible.' using errcode='42501'; end if;
    end if;
    delete from public.manpower_draft d where d.worker_id=draft.worker_id and d.work_day=draft.work_day;
    applied := applied + 1;
  end loop;
  return applied;
end;
$$;
revoke execute on function public.publish_manpower_range(date,date) from public, anon, authenticated;
grant execute on function public.publish_manpower_range(date,date) to authenticated;
commit;
