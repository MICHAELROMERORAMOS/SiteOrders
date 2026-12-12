begin;
-- Owner is a protected identity, not an assignable staff member.
create function public.is_protected_owner(p_user_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles where id=p_user_id and is_owner);
$$;
revoke all on function public.is_protected_owner(uuid) from public,anon;
grant execute on function public.is_protected_owner(uuid) to authenticated;
-- The owner may read their own profile; no other account can read it via the profiles API.
drop policy profiles_select_self_or_admin on public.profiles;
create policy profiles_select_self_or_admin on public.profiles for select to authenticated using(
 id=(select auth.uid()) or ((select public.is_active_admin()) and not is_owner));
drop policy project_members_select on public.project_members;
create policy project_members_select on public.project_members for select to authenticated using(
 not public.is_protected_owner(user_id) and (user_id=(select auth.uid()) or (select public.is_active_admin())));
-- Restore any missing links and automatically attach the owner to every new project.
insert into public.project_members(project_id,user_id)
select s.id,p.id from public.proyectos s cross join public.profiles p where p.is_owner
on conflict do nothing;
create function material_request_private.attach_owner_to_project() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.project_members(project_id,user_id) select new.id,id from public.profiles where is_owner on conflict do nothing;
 return new;
end $$;
revoke all on function material_request_private.attach_owner_to_project() from public,anon,authenticated;
create trigger so_attach_owner after insert on public.proyectos for each row execute function material_request_private.attach_owner_to_project();
-- Reject membership removals or changes regardless of who calls the API.
-- A deleted project may cascade its own links; the owner keeps all surviving projects.
create function material_request_private.protect_owner_membership() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if public.is_protected_owner(old.user_id) and exists(select 1 from public.proyectos where id=old.project_id) then
  raise exception using errcode='42501',message='Owner project membership is permanent.';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function material_request_private.protect_owner_membership() from public,anon,authenticated;
create trigger so_protect_owner_membership before delete or update on public.project_members for each row execute function material_request_private.protect_owner_membership();
CREATE OR REPLACE FUNCTION public.admin_project_team(p_project_id integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required.'; end if;
 if not exists(select 1 from public.proyectos where id=p_project_id) then raise exception 'Unknown project.'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name,'role',p.role,'owner',p.is_owner,'status',p.status,'assigned',pm.user_id is not null) order by p.role,p.full_name),'[]'::jsonb)
 from public.profiles p left join public.project_members pm on pm.user_id=p.id and pm.project_id=p_project_id
 where not p.is_owner and p.role in ('admin','supervisor','encargado','worker') and (p.status='activo' or pm.user_id is not null));
end $function$
;
CREATE OR REPLACE FUNCTION public.admin_set_project_team(p_project_id integer, p_user_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required.'; end if;
 if p_user_ids is null then raise exception 'Team required.'; end if;
 perform 1 from public.proyectos where id=p_project_id for update;
 if not found then raise exception 'Unknown project.'; end if;
 if exists(select 1 from unnest(p_user_ids) x(id) left join public.profiles p on p.id=x.id where p.id is null or p.role not in ('admin','supervisor','encargado','worker') or (p.status<>'activo' and not exists(select 1 from public.project_members pm where pm.user_id=p.id and pm.project_id=p_project_id))) then raise exception 'Invalid team member.'; end if;
 delete from public.project_members pm where pm.project_id=p_project_id and not(pm.user_id=any(p_user_ids)) and not public.is_protected_owner(pm.user_id);
 insert into public.project_members(project_id,user_id) select p_project_id,x from unnest(p_user_ids) x where not public.is_protected_owner(x) on conflict do nothing;
end $function$
;
CREATE OR REPLACE FUNCTION public.admin_set_user_projects(p_user_id uuid, p_project_ids integer[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required.'; end if;
 if public.is_protected_owner(p_user_id) then raise exception using errcode='42501',message='Owner has permanent access to every project.'; end if;
 if p_project_ids is null then raise exception 'Project list required.'; end if;
 perform 1 from public.profiles where id=p_user_id and role in ('admin','supervisor','encargado','worker') and status='activo';
 if not found then raise exception 'Active team member required.'; end if;
 -- Lock projects in consistent order to serialize changes from either editor.
 perform 1 from public.proyectos where id in (select project_id from public.project_members where user_id=p_user_id union select unnest(p_project_ids)) order by id for update;
 if exists(select 1 from unnest(p_project_ids) x(id) left join public.proyectos p on p.id=x.id where p.id is null) then raise exception 'Unknown project.'; end if;
 delete from public.project_members where user_id=p_user_id and not(project_id=any(p_project_ids));
 insert into public.project_members(project_id,user_id) select x,p_user_id from unnest(p_project_ids) x on conflict do nothing;
end $function$
;
CREATE OR REPLACE FUNCTION public.admin_get_shared_document_sequences()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required.'; end if;
  return jsonb_build_object('projects',(select coalesce(jsonb_agg(jsonb_build_object('project_id',p.id,'project_code',p.codigo,'project_name',p.nombre,'next_number',coalesce(c.next_number,1)) order by p.codigo),'[]'::jsonb)
  from public.proyectos p left join material_request_private.project_document_counters c on c.project_id=p.id),
  'people',(select coalesce(jsonb_agg(jsonb_build_object('user_id',p.id,'name',p.full_name,'initials',p.document_initials,'next_number',coalesce(c.next_number,1)) order by p.full_name),'[]'::jsonb)
  from public.profiles p left join material_request_private.personal_document_counters c on c.user_id=p.id where p.document_initials is not null and not p.is_owner),
  'own_next_number',(select coalesce(c.next_number,1) from public.profiles p left join material_request_private.personal_document_counters c on c.user_id=p.id where p.id=auth.uid() and p.is_owner));
end $function$
;
CREATE OR REPLACE FUNCTION public.admin_advance_document_sequence(p_project_id integer, p_user_id uuid, p_next_number integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required.'; end if;
  if p_user_id is not null and public.is_protected_owner(p_user_id) and p_user_id is distinct from auth.uid() then raise exception using errcode='42501',message='Protected personal sequence.'; end if;
  if (p_project_id is null)=(p_user_id is null) or p_next_number is null or p_next_number<1 then raise exception 'Choose exactly one counter and a positive number.'; end if;
  if p_project_id is not null then
    if not exists(select 1 from public.proyectos where id=p_project_id) then raise exception 'Unknown project.'; end if;
    insert into material_request_private.project_document_counters(project_id,next_number) values(p_project_id,p_next_number)
    on conflict(project_id) do update set next_number=excluded.next_number where material_request_private.project_document_counters.next_number<=excluded.next_number;
  else
    if not exists(select 1 from public.profiles where id=p_user_id) then raise exception 'Unknown user.'; end if;
    insert into material_request_private.personal_document_counters(user_id,next_number) values(p_user_id,p_next_number)
    on conflict(user_id) do update set next_number=excluded.next_number where material_request_private.personal_document_counters.next_number<=excluded.next_number;
  end if;
  if not found then raise exception 'Counters can only move forward.'; end if;
end $function$
;
CREATE OR REPLACE FUNCTION public.list_request_receivers_v2(p_project_id integer)
 RETURNS TABLE(id uuid, full_name text, "position" text, department text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_active_user() then
    raise exception using errcode='42501', message='Active user required.';
  end if;

  if public.is_active_supervisor() and not public.supervisor_has_project(p_project_id) then
    raise exception using errcode='42501', message='You are not assigned to this project.';
  end if;

  if not (public.is_active_supervisor() or public.is_active_admin()) then
    raise exception using errcode='42501', message='Only supervisors or administrators can select another receiver.';
  end if;

  return query
  select p.id, p.full_name, p.position, p.department
  from public.profiles p
  where p.status='activo' and not p.is_owner
    and p.role in ('encargado','worker','supervisor','admin')
    and (p.role='admin' or exists(select 1 from public.project_members pm where pm.user_id=p.id and pm.project_id=p_project_id))
  order by case when p.id = auth.uid() then 0 else 1 end,
           p.full_name nulls last;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.create_material_request_v2(p_project_id integer, p_notes text DEFAULT NULL::text, p_urgency text DEFAULT 'normal'::text, p_delivery_date date DEFAULT NULL::date, p_supplier text DEFAULT NULL::text, p_delivery_location text DEFAULT NULL::text, p_items jsonb DEFAULT '[]'::jsonb, p_requested_for uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor_id uuid:=auth.uid();
  v_actor public.profiles%rowtype;
  v_receiver public.profiles%rowtype;
  v_project public.proyectos%rowtype;
  v_settings public.app_settings%rowtype;
  v_receiver_id uuid;
  v_requester_sequence integer;
  v_project_sequence integer;
  v_order_number text;
  v_document_name text;
  v_supplier text;
  v_delivery_location text;
  v_order_id integer;
  v_item_count integer;
  v_reserved jsonb;
begin
  if v_actor_id is null then raise exception using errcode='42501',message='Authentication required.'; end if;
  select * into v_actor from public.profiles where id=v_actor_id;
  if not found or not public.can_issue_documents() then
    raise exception using errcode='42501',message='This user cannot create material requests.';
  end if;

  if v_actor.role='encargado' then v_receiver_id:=v_actor_id;
  else v_receiver_id:=coalesce(p_requested_for,v_actor_id); end if;

  select * into v_receiver from public.profiles where id=v_receiver_id and status='activo';
  if not found or v_receiver.role='store' or (v_receiver.is_owner and v_receiver.id<>v_actor_id) then raise exception using errcode='22023',message='Invalid receiver.'; end if;
  select * into v_project from public.proyectos where id=p_project_id and estado='activo';
  if not found then raise exception using errcode='22023',message='The selected project is not active.'; end if;
  if v_receiver.role<>'admin' and not exists(select 1 from public.project_members pm where pm.user_id=v_receiver_id and pm.project_id=p_project_id) then raise exception using errcode='42501',message='The receiver is not assigned to this project.'; end if;
  if v_actor.role='supervisor' and not public.supervisor_has_project(p_project_id) then
    raise exception using errcode='42501',message='You are not assigned to this project.';
  end if;
  if v_actor.document_initials is null or btrim(v_actor.document_initials)='' then
    raise exception using errcode='22023',message='Document identifier is not configured for the issuer.';
  end if;
  select * into v_settings from public.app_settings where id=1;
  if not found then raise exception using errcode='55000',message='Application settings are missing.'; end if;

  p_urgency:=lower(coalesce(nullif(btrim(p_urgency),''),'normal'));
  if p_urgency not in ('normal','urgent','critical') then raise exception using errcode='22023',message='Invalid urgency.'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then
    raise exception using errcode='22023',message='At least one material is required.';
  end if;
  if exists(select 1 from jsonb_array_elements(p_items) x
    where not(x?'material_id') or not(x?'cantidad')
      or coalesce(x->>'material_id','')!~'^[0-9]+$'
      or coalesce(x->>'cantidad','')!~'^[0-9]+([.][0-9]+)?$'
      or (x->>'cantidad')::numeric<=0) then
    raise exception using errcode='22023',message='One or more material lines are invalid.';
  end if;
  if exists(select 1 from jsonb_array_elements(p_items) x group by (x->>'material_id')::integer having count(*)>1) then
    raise exception using errcode='22023',message='The same material cannot be added twice.';
  end if;
  select count(*) into v_item_count from jsonb_array_elements(p_items) x
    join public.materiales m on m.id=(x->>'material_id')::integer;
  if v_item_count<>jsonb_array_length(p_items) then
    raise exception using errcode='23503',message='One or more materials no longer exist.';
  end if;

  v_reserved:=material_request_private.reserve_document_number(p_project_id,'request');
  v_requester_sequence:=(v_reserved->>'personal_sequence')::integer;
  v_project_sequence:=(v_reserved->>'project_sequence')::integer;
  v_order_number:=v_reserved->>'order_number';
  v_document_name:=v_reserved->>'document_name';

  v_supplier:=coalesce(nullif(btrim(p_supplier),''),nullif(btrim(v_project.default_supplier),''),nullif(btrim(v_settings.default_supplier),''));
  v_delivery_location:=coalesce(nullif(btrim(p_delivery_location),''),nullif(btrim(v_project.default_delivery_location),''),nullif(btrim(v_settings.default_delivery_location),''));

  insert into public.pedidos(
    user_id,requested_for,created_by,created_by_name_snapshot,project_id,status,urgencia,delivery_date,notas,
    order_number,requester_sequence,document_name,project_sequence,company_initials_snapshot,requester_initials_snapshot,numbering_version,
    project_name_snapshot,project_code_snapshot,requested_by_name,requested_by_email,requested_by_position,
    requested_by_department,requested_by_employee_code,supplier,delivery_location
  ) values(
    v_receiver_id,v_receiver_id,v_actor_id,v_actor.full_name,p_project_id,'pending',p_urgency,p_delivery_date,nullif(btrim(p_notes),''),
    v_order_number,v_requester_sequence,v_document_name,v_project_sequence,v_reserved->>'company_initials',v_reserved->>'issuer_initials',2,
    v_project.nombre,v_project.codigo,v_receiver.full_name,v_receiver.email,v_receiver.position,v_receiver.department,v_receiver.employee_code,
    v_supplier,v_delivery_location
  ) returning id into v_order_id;

  insert into public.pedido_items(
    pedido_id,material_id,cantidad,notas,line_number,material_code_snapshot,material_name_snapshot,description_snapshot,
    unit_snapshot,supplier,quantity_delivered,quantity_received,required_date,observation
  )
  select v_order_id,m.id,(x.value->>'cantidad')::numeric,coalesce(x.value->>'notas',''),x.ordinality::integer,
    m.id_material,m.nombre,m.descripcion,m.unidad_medida,
    coalesce(nullif(btrim(x.value->>'supplier'),''),v_supplier),0,0,
    coalesce(nullif(x.value->>'required_date','')::date,p_delivery_date),
    coalesce(nullif(btrim(x.value->>'observation'),''),nullif(btrim(x.value->>'notas'),''))
  from jsonb_array_elements(p_items) with ordinality x(value,ordinality)
  join public.materiales m on m.id=(x.value->>'material_id')::integer;

  insert into public.order_activity(pedido_id,actor_id,action,details)
  values(v_order_id,v_actor_id,'created',jsonb_build_object('actor_name',v_actor.full_name,'message',coalesce(v_actor.full_name,'User')||' created the material request.'));

  return jsonb_build_object('id',v_order_id,'order_number',v_order_number,'document_name',v_document_name,'status','pending');
end;
$function$
;
commit;
