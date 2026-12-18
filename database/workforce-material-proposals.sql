-- Apply only after manpower-access.sql. Do not copy real data into tests.
begin;
create table public.workforce_material_proposals(
 id uuid primary key default gen_random_uuid(),
 worker_id uuid not null references public.profiles(id),
 worker_name text not null,
 project_id integer not null references public.proyectos(id),
 project_label text not null,
 requested_at timestamptz not null default now(),
 needed_on date,
 urgency text not null check(urgency in ('normal','urgent','critical')),
 note text,
 items jsonb not null,
 reviewed_items jsonb,
 review_status text not null default 'pending' check(review_status in ('pending','issued','rejected')),
 reviewed_at timestamptz,
 review_note text,
 official_order_id integer
);
create index workforce_proposals_worker on public.workforce_material_proposals(worker_id,requested_at desc);
create index workforce_proposals_project on public.workforce_material_proposals(project_id,review_status,requested_at desc);
alter table public.workforce_material_proposals enable row level security;
revoke all on public.workforce_material_proposals from public,anon,authenticated;
grant select on public.workforce_material_proposals to authenticated;
create policy workforce_proposals_visible on public.workforce_material_proposals for select to authenticated
using ((worker_id=(select auth.uid()) and (select public.get_my_workforce_access())='materials' and public.is_active_user())
 or ((select public.get_my_workforce_access()) is null and (public.is_active_admin() or public.supervisor_has_project(project_id))));

create function public.submit_workforce_material_proposal(p_project_id integer,p_note text,p_urgency text,p_needed_on date,p_items jsonb)
returns uuid language plpgsql security definer set search_path=''
as $$
declare worker public.profiles%rowtype; project public.proyectos%rowtype; result uuid; lines jsonb;
begin
 if public.get_my_workforce_access() is distinct from 'materials' then
   raise exception 'Materials proposal access required.' using errcode='42501';
 end if;
 select * into worker from public.profiles where id=(select auth.uid()) and status='activo' and role in ('worker','encargado');
 if not found or not exists(select 1 from public.project_members where user_id=worker.id and project_id=p_project_id) then
   raise exception 'You are not assigned to this project.' using errcode='42501';
 end if;
 select * into project from public.proyectos where id=p_project_id and estado='activo';
 if not found then raise exception 'Choose an active project.' using errcode='22023'; end if;
 if jsonb_typeof(p_items) is distinct from 'array' or coalesce(length(p_items::text),0)>40000 then
   raise exception 'Choose valid materials and quantities.' using errcode='22023';
 end if;
 if jsonb_array_length(p_items) not between 1 and 150 or exists(
    select 1 from jsonb_array_elements(p_items) a
    where coalesce(a->>'material_id','') !~ '^[0-9]{1,9}$'
       or coalesce(a->>'cantidad','') !~ '^[0-9]{1,9}(\.[0-9]{1,6})?$'
       or case when (a->>'cantidad') ~ '^[0-9]{1,9}(\.[0-9]{1,6})?$' then (a->>'cantidad')::numeric<=0 else false end
 ) then raise exception 'Choose valid materials and quantities.' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(p_items) a group by (a->>'material_id')::integer having count(*)>1)
 then raise exception 'Duplicate material.' using errcode='22023'; end if;
 select jsonb_agg(jsonb_build_object('material_id',m.id,'cantidad',(a->>'cantidad')::numeric,
  'notas',left(coalesce(a->>'notas',''),500),'code',m.id_material,'name',m.nombre,'unit',m.unidad_medida) order by n)
 into lines from jsonb_array_elements(p_items) with ordinality as x(a,n)
 join public.materiales m on m.id=(a->>'material_id')::integer;
 if coalesce(jsonb_array_length(lines),0)<>jsonb_array_length(p_items)
 then raise exception 'A material was not found.' using errcode='22023'; end if;
 insert into public.workforce_material_proposals(worker_id,worker_name,project_id,project_label,needed_on,urgency,note,items)
 values(worker.id,coalesce(worker.full_name,'Worker'),project.id,concat_ws(' · ',project.codigo,project.nombre),
 p_needed_on,coalesce(p_urgency,'normal'),left(p_note,1000),lines) returning id into result;
 return result;
end
$$;
revoke all on function public.submit_workforce_material_proposal(integer,text,text,date,jsonb) from public,anon,authenticated;
grant execute on function public.submit_workforce_material_proposal(integer,text,text,date,jsonb) to authenticated;

create function public.review_workforce_material_proposal(p_id uuid,p_issue boolean,p_items jsonb,p_note text default null)
returns integer language plpgsql security definer set search_path=''
as $$
declare proposal public.workforce_material_proposals%rowtype; doc jsonb; order_id integer;
begin
 if auth.uid() is null or public.get_my_workforce_access() is not null then
   raise exception 'Supervisor access required.' using errcode='42501';
 end if;
 select * into proposal from public.workforce_material_proposals where id=p_id for update;
 if not found or not (coalesce(public.is_active_admin(),false) or coalesce(public.supervisor_has_project(proposal.project_id),false)) then
   raise exception 'Supervisor access required.' using errcode='42501';
 end if;
 if proposal.review_status<>'pending' or p_issue is null then raise exception 'This request is not pending.' using errcode='22023'; end if;
 if p_issue then
   -- Uses the normal issuer and both existing counters, but only now and exactly once.
   -- If creation or approval fails, the transaction rolls back without consuming a number.
   doc:=public.create_material_request_v2(proposal.project_id,proposal.note,proposal.urgency,proposal.needed_on,null,null,p_items,proposal.worker_id);
   order_id:=(doc->>'id')::integer;
   if order_id is null then raise exception 'The official order was not created.'; end if;
   perform public.approve_material_request_v2(order_id);
 end if;
 update public.workforce_material_proposals
 set review_status=case when p_issue then 'issued' else 'rejected' end,
     reviewed_items=case when p_issue then p_items else null end,
     reviewed_at=now(),review_note=left(p_note,1000),official_order_id=order_id
 where id=p_id;
 return order_id;
end
$$;
revoke all on function public.review_workforce_material_proposal(uuid,boolean,jsonb,text) from public,anon,authenticated;
grant execute on function public.review_workforce_material_proposal(uuid,boolean,jsonb,text) to authenticated;
commit;
